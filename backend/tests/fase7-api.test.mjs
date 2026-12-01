import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../dist/app.js";
import { validateAcceptance, validateEvidenceUpload, validateFinalizeInput, validateInventoryCreate, validateInventoryElement, validateReception } from "../dist/modules/documentos/fisica-validation.js";
import { validateDocumentoCreate } from "../dist/validations/index.js";

const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Operador", rol: { codigo: "LOGISTICA", nombre: "Logística" }, permisos: [
  "documentos_cortos.consultar", "documentos_cortos.crear", "documentos_cortos.editar",
] };
const id = "e1e96de7-4821-4527-9ff8-6776793a91db";
const unitId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";

function modules() {
  const calls = [];
  const documents = {
    async getById(documentId) { calls.push(["get", documentId]); return { id: documentId, estado_trabajo: "en_construccion" }; },
    async create(input, user) { const validated = validateDocumentoCreate(input); calls.push(["create", validated, user.id]); return { id, ...validated }; },
    async finalize(documentId, user, handoff) { calls.push(["finalize", documentId, user.id, handoff]); return { id: documentId, estado_trabajo: "finalizado" }; },
  };
  const fisica = {
    parseFinalizeInput(input) { calls.push(["parseFinalize", input]); return validateFinalizeInput(input); },
    async getReception(documentId) { calls.push(["reception.get", documentId]); return { agencia: "Sucursal" }; },
    async updateReception(documentId, input, user) { const validated = validateReception(input); calls.push(["reception.update", documentId, validated, user.id]); return validated; },
    async getInventory(documentId) { calls.push(["inventory.get", documentId]); return null; },
    async createInventory(documentId, input, user) { const validated = validateInventoryCreate(input); calls.push(["inventory.create", documentId, validated, user.id]); return validated; },
    async getChecklists() { calls.push(["checklists"]); return []; },
    async getInventoryStates() { return [{ codigo: "presente" }, { codigo: "ausente" }, { codigo: "no_aplica" }]; },
    async updateInventoryElement(documentId, elementId, input, user) { const validated = validateInventoryElement(input, "update"); calls.push(["inventory.update", documentId, elementId, validated, user.id]); return validated; },
    async addInventoryElement(documentId, input, user) { const validated = validateInventoryElement(input, "additional"); calls.push(["inventory.add", documentId, validated, user.id]); return validated; },
    async listAcceptances(documentId) { return []; },
    async createAcceptance(documentId, input, user) { const validated = validateAcceptance(input); calls.push(["acceptance.create", documentId, validated, user.id]); return validated; },
    async listEvidence(documentId) { return []; },
    async requestEvidenceUpload(documentId, input, user) { const validated = validateEvidenceUpload(input); calls.push(["evidence.upload", documentId, validated, user.id]); return { upload_url: "https://storage.invalid/signed" }; },
    async confirmEvidence(documentId, evidenceId, ticket, user) { calls.push(["evidence.confirm", documentId, evidenceId, ticket, user.id]); return { evidencia_id: evidenceId }; },
    async createEvidenceDownload(documentId, evidenceId) { return { download_url: "https://storage.invalid/signed-download" }; },
    async deleteEvidence(documentId, evidenceId, user) { calls.push(["evidence.delete", documentId, evidenceId, user.id]); return { evidencia_id: evidenceId }; },
    parseHandoff(input) { return input; },
  };
  return { calls, documents, fisica };
}
function authService() {
  return { async authenticate(token) {
    if (token === "valid") return { status: "authenticated", user: actor };
    if (token === "no-permissions") return { status: "authenticated", user: { ...actor, permisos: [] } };
    if (token === "invalid") return { status: "invalid_token" };
    return { status: "forbidden" };
  } };
}
async function withApp(dependencies, callback) {
  const app = createApp(authService(), { documentos: dependencies.documents, fisica: dependencies.fisica });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  try { await callback(`http://127.0.0.1:${app.address().port}`); }
  finally { await new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve())); }
}
function req(url, method = "GET", body, token = "valid") {
  return fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

describe("API Fase 7: recepción, inventario y aceptación", () => {
  it("mantiene POST de hoja y acepta campos de recepción con snapshots a cargo del servidor", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      const response = await req(`${base}/api/documentos-cortos`, "POST", {
        folio_fisico: "A-7", unidad_id: unitId,
        recepcion: { agencia: "Norte", vendedor: "Vendedor", combustible: { tipo: "Diesel", nivel_combustible_porcentaje: 0 }, recibido_por: { nombre: "Recepcionista" } },
      });
      assert.equal(response.status, 201);
      const payload = deps.calls.find(([name]) => name === "create")[1];
      assert.equal(payload.recepcion.nivel_combustible_porcentaje, 0);
      assert.equal(payload.recepcion.cliente, undefined, "no se aceptan snapshots de maestro enviados por el cliente");
    });
  });
  it("rechaza combustible fuera de rango antes de invocar el repositorio", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      for (const level of [-1, 101, 1.5]) {
        const response = await req(`${base}/api/documentos-cortos`, "POST", { folio_fisico: "A-8", unidad_id: unitId, recepcion: { combustible: { nivel_combustible_porcentaje: level } } });
        assert.equal(response.status, 422);
      }
      assert.equal(deps.calls.some(([name]) => name === "create"), false);
    });
  });
  it("expone catálogos de checklist y rechaza estados no aprobados", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      const list = await req(`${base}/api/inventarios/checklists`);
      assert.equal(list.status, 200);
      assert.deepEqual((await list.json()).data, []);
      const invalid = await req(`${base}/api/documentos-cortos/${id}/inventario`, "POST", {
        checklist_version_id: unitId, elementos: [{ elemento_adicional: { codigo: "X", etiqueta: "Otro" }, estado_codigo: "dañado" }],
      });
      assert.equal(invalid.status, 422);
      assert.equal(deps.calls.some(([name]) => name === "inventory.create"), false);
    });
  });
  it("acepta elementos del checklist al crear la hoja y conserva capturas opcionales", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      const elements = Array.from({ length: 20 }, (_, index) => ({
        checklist_elemento_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        estado_codigo: ["presente", "ausente", "no_aplica", null][index % 4],
        observaciones: index === 4 ? "Cristal estrellado" : null,
      }));
      const response = await req(`${base}/api/documentos-cortos`, "POST", {
        folio_fisico: "INVENTARIO-20", unidad_id: unitId,
        recepcion: { condiciones_ingreso: "Sin observaciones iniciales" },
        inventario: { checklist_version_id: id, elementos: elements },
      });
      assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
      const created = deps.calls.find(([name]) => name === "create")[1];
      assert.equal(created.inventario.elementos.length, 20);
      assert.deepEqual(created.inventario.elementos.map(({ estado_codigo }) => estado_codigo), elements.map(({ estado_codigo }) => estado_codigo));
      assert.equal(created.inventario.elementos[4].observaciones, "Cristal estrellado");
    });
  });
  it("permite omitir accesorios y rechaza un estado inválido antes de crear la hoja", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      const withoutItems = await req(`${base}/api/documentos-cortos`, "POST", {
        folio_fisico: "INVENTARIO-VACIO", unidad_id: unitId,
        inventario: { checklist_version_id: id, elementos: [] },
      });
      assert.equal(withoutItems.status, 201);
      assert.deepEqual(deps.calls.find(([name, payload]) => name === "create" && payload.folio_fisico === "INVENTARIO-VACIO")[1].inventario.elementos, []);

      const invalid = await req(`${base}/api/documentos-cortos`, "POST", {
        folio_fisico: "INVENTARIO-INVALIDO", unidad_id: unitId,
        inventario: { checklist_version_id: id, elementos: [{ checklist_elemento_id: "00000000-0000-4000-8000-000000000001", estado_codigo: "dañado" }] },
      });
      assert.equal(invalid.status, 422);
      assert.equal(deps.calls.some(([name, payload]) => name === "create" && payload.folio_fisico === "INVENTARIO-INVALIDO"), false);
    });
  });
  it("acepta relaciones del checklist solo en creación y las protege en agregar/actualizar", async () => {
    const deps = modules();
    const elementId = "00000000-0000-4000-8000-000000000001";
    await withApp(deps, async (base) => {
      const create = await req(`${base}/api/documentos-cortos`, "POST", {
        folio_fisico: "INVENTARIO-RELACION", unidad_id: unitId,
        inventario: { checklist_version_id: id, elementos: [{ checklist_elemento_id: elementId, estado_codigo: "presente", observaciones: null }] },
      });
      assert.equal(create.status, 201);

      const add = await req(`${base}/api/documentos-cortos/${id}/inventario/elementos`, "POST", {
        checklist_elemento_id: elementId, estado_codigo: "presente",
      });
      assert.equal(add.status, 400);
      assert.equal((await add.json()).error, "No se permite cambiar un elemento del checklist por esta operación.");

      const update = await req(`${base}/api/documentos-cortos/${id}/inventario/elementos/${elementId}`, "PATCH", {
        checklist_elemento_id: elementId, estado_codigo: "ausente",
      });
      assert.equal(update.status, 400);
      assert.equal((await update.json()).error, "No se permite cambiar un elemento del checklist por esta operación.");
      assert.equal(deps.calls.some(([name]) => name === "inventory.add" || name === "inventory.update"), false);
    });
  });
  it("captura y consulta recepción usando permisos existentes", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/recepcion`)).status, 200);
      const updated = await req(`${base}/api/documentos-cortos/${id}/recepcion`, "PATCH", { agencia: "Centro" });
      assert.equal(updated.status, 200);
      assert.deepEqual(deps.calls.find(([name]) => name === "reception.update").slice(1), [id, { agencia: "Centro" }, actor.id]);
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/recepcion`, "GET", undefined, "no-permissions")).status, 403);
    });
  });
  it("requiere texto y versión explícitos para crear aceptación", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/aceptaciones`, "POST", { aceptante_nombre: "Cliente" })).status, 422);
      const valid = await req(`${base}/api/documentos-cortos/${id}/aceptaciones`, "POST", { version_texto: "2026-01", texto_aceptado: "Texto presentado", aceptante_nombre: "Cliente" });
      assert.equal(valid.status, 201);
      assert.equal(Object.hasOwn(deps.calls.find(([name]) => name === "acceptance.create")[2], "firma_archivo_id"), false);
      assert.equal(deps.calls.find(([name]) => name === "acceptance.create")[1], id);
    });
  });
  it("finaliza con llamada sin cuerpo o con datos opcionales, y conserva permisos/JWT", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/finalizar`, "POST")).status, 200);
      assert.equal(deps.calls.find(([name]) => name === "finalize")[3], undefined);
      const body = { entrega: { persona_entrega: { nombre: "Operador" }, observaciones: "Entregado" } };
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/finalizar`, "POST", body)).status, 200);
      assert.deepEqual(deps.calls.filter(([name]) => name === "finalize")[1].slice(1), [id, actor.id, body.entrega]);
      assert.equal((await req(`${base}/api/documentos-cortos/${id}/finalizar`, "POST", undefined, "invalid")).status, 401);
    });
  });
  it("autoriza evidencias por la clave existente y nunca devuelve credencial de Storage", async () => {
    const deps = modules();
    await withApp(deps, async (base) => {
      const denied = await req(`${base}/api/documentos-cortos/${id}/evidencias/cargas`, "POST", { categoria: "firma", nombre_archivo: "firma.png", tipo_contenido: "image/png" }, "no-permissions");
      assert.equal(denied.status, 403);
      const allowed = await req(`${base}/api/documentos-cortos/${id}/evidencias/cargas`, "POST", { categoria: "firma", nombre_archivo: "firma.png", tipo_contenido: "image/png" });
      const serialized = JSON.stringify(await allowed.json());
      assert.equal(allowed.status, 201);
      assert.equal(serialized.includes("service_role"), false);
      assert.equal(serialized.includes("SUPABASE_SERVICE_ROLE_KEY"), false);
    });
  });
});
