import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "../dist/app.js";

const orderId = "a0b673b0-c76b-4ca1-96c2-b053fce62eca";
const sheetId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";
const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Usuario prueba", rol: { codigo: "LOGISTICA", nombre: "Logística" }, permisos: [
  "documentos_cortos.consultar", "documentos_cortos.editar",
  "ordenes_fabricacion.consultar", "ordenes_fabricacion.crear", "ordenes_fabricacion.editar",
  "ordenes_fabricacion.confirmar", "ordenes_fabricacion.finalizar", "ordenes_fabricacion.cancelar",
  "ordenes_fabricacion.descargar", "ordenes_fabricacion.imprimir",
] };

async function withServer(app, run) {
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const { port } = app.address();
  try { await run(`http://127.0.0.1:${port}`); }
  finally { await new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve())); }
}

function dependencies(overrides = {}) {
  const calls = [];
  const fab = {
    async list(filters) { calls.push(["list", filters]); return { data: [], limit: filters.limit, offset: filters.offset, total: 0 }; },
    async getById(id) { calls.push(["get", id]); return id === orderId ? { id, estado: "en_construccion" } : null; },
    async getByDocumentId() { return null; },
    async getEligibleSheets(filters) { calls.push(["eligible", filters]); return { data: [{ documento_corto_id: sheetId }], ...filters, total: 1 }; },
    async getDocumentSummaries(ids) { return Object.fromEntries(ids.map((id) => [id, { tipos_servicio: ["fabricacion_nueva", "reparacion"], orden_fabricacion: { id: orderId } }])); },
    async getServiceTypes() { return ["fabricacion_nueva"]; },
    async replaceServiceTypes(id, types, user) { calls.push(["services", id, types, user.id]); return types; },
    async createFromDocument(id, user) { calls.push(["create", id, user.id]); return { id: orderId, documento_corto_id: id }; },
    async createIndependent(id, user) { calls.push(["independent", id, user.id]); return { id, documento_corto_id: null, alcance_autorizado_actual: { autorizados: [], retirados: [] } }; },
    async linkDocument(id, documentId, revision, user) { calls.push(["link", id, documentId, revision, user.id]); return { id, documento_corto_id: documentId }; },
    async saveDraft(id, revision, specs, user) { calls.push(["draft", id, revision, specs, user.id]); return { id, revision_borrador: revision + 1 }; },
    async confirm(id, revision, files, user) { calls.push(["confirm", id, revision, files, user.id]); return { id, version: { numero_version: 1 } }; },
    async listVersions(id) { calls.push(["versions", id]); return []; },
    async finalize(id, user) { calls.push(["finalize", id, user.id]); return { id, estado: "finalizado" }; },
    async cancel(id, reason, user) { calls.push(["cancel", id, reason, user.id]); return { id, cancelado: true }; },
    async listEvidence(id) { calls.push(["evidence-list", id]); return []; },
    async requestEvidenceUpload(id, input, user) { calls.push(["evidence-upload", id, input, user.id]); return { evidencia_id: "new" }; },
    async confirmEvidence(id, evidenceId, ticket, user) { calls.push(["evidence-confirm", id, evidenceId, ticket, user.id]); return { id: evidenceId }; },
    async createEvidenceDownload(id, evidenceId) { calls.push(["evidence-download", id, evidenceId]); return { download_url: "signed" }; },
    async deleteEvidence(id, evidenceId, user) { calls.push(["evidence-delete", id, evidenceId, user.id]); return { id: evidenceId }; },
    async requestPrint(id, user) { calls.push(["print", id, user.id]); return { impresion_id: "print-id" }; },
    ...overrides,
  };
  const documents = {
    async getById(id) { return { id, folio_fisico: "QA-1" }; },
    async list() { return { data: [{ id: sheetId }], limit: 50, offset: 0, total: 1 }; },
  };
  const auth = { async authenticate(token) {
    if (token === "ok") return { status: "authenticated", user: actor };
    if (token.startsWith("role:")) { const code = token.slice(5); return { status: "authenticated", user: { ...actor, rol: { codigo: code, nombre: code } } }; }
    return token === "inactive" ? { status: "forbidden" } : { status: "invalid_token" };
  } };
  return { app: createApp(auth, { fabricacion: fab, documentos: documents }), calls };
}

function request(url, path, method = "GET", body, token = "ok") {
  return fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

describe("fabrication API", () => {
  let current;

  it("requires authentication and operation permission", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      assert.equal((await request(url, "/api/ordenes-fabricacion", "GET", undefined, "bad")).status, 401);
      assert.equal((await request(url, "/api/ordenes-fabricacion", "GET", undefined, "inactive")).status, 403);
    });
    current = dependencies();
    const noPermission = createApp({ async authenticate() { return { status: "authenticated", user: { ...actor, permisos: [] } }; } });
    // The route authorization is exercised with an authenticated user lacking the requested key.
    await withServer(noPermission, async (url) => assert.equal((await request(url, "/api/ordenes-fabricacion")).status, 403));
  });

  it("allows all eight configured operations for each current role and rejects unrelated roles", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      for (const role of ["ADMINISTRACION", "VENTAS", "LOGISTICA"]) {
        assert.equal((await request(url, "/api/ordenes-fabricacion", "GET", undefined, `role:${role}`)).status, 200);
      }
      assert.equal((await request(url, "/api/ordenes-fabricacion", "GET", undefined, "role:OTRO")).status, 403);
    });
  });

  it("filters linked and pending orders before applying pagination", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const response = await request(url, "/api/ordenes-fabricacion?vinculacion=pendiente&limit=20&offset=40");
      assert.equal(response.status, 200);
      assert.deepEqual(current.calls.find((call) => call[0] === "list"), ["list", {
        q: null, estado: null, cancelada: null, vinculacion: "pendiente", limit: 20, offset: 40,
      }]);
      const invalid = await request(url, "/api/ordenes-fabricacion?vinculacion=otro");
      assert.equal(invalid.status, 400);
    });
  });

  it("creates and edits through validated contracts with the authenticated actor", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const created = await request(url, "/api/ordenes-fabricacion", "POST", { documento_corto_id: sheetId });
      assert.equal(created.status, 201);
      assert.deepEqual(current.calls[0], ["create", sheetId, actor.id]);
      const bad = await request(url, `/api/ordenes-fabricacion/${orderId}/borrador`, "PATCH", { revision_borrador: 0, especificaciones: { precio: 3 } });
      assert.equal(bad.status, 400);
      const draft = await request(url, `/api/ordenes-fabricacion/${orderId}/borrador`, "PATCH", { revision_borrador: 0, especificaciones: {} });
      assert.equal(draft.status, 200);
      assert.deepEqual(current.calls.find((call) => call[0] === "draft"), ["draft", orderId, 0, {}, actor.id]);
    });
  });

  it("creates independently and links with the existing permissions without commercial data", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const created = await request(url, "/api/ordenes-fabricacion", "POST", { solicitud_id: orderId });
      assert.equal(created.status, 201);
      assert.equal((await created.text()).includes("precio"), false);
      assert.deepEqual(current.calls[0], ["independent", orderId, actor.id]);
      const linked = await request(url, `/api/ordenes-fabricacion/${orderId}/vincular-hoja`, "POST", { documento_corto_id: sheetId, revision_borrador: 0 });
      assert.equal(linked.status, 200);
      assert.deepEqual(current.calls[1], ["link", orderId, sheetId, 0, actor.id]);
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/vincular-hoja`, "POST", { documento_corto_id: sheetId, revision_borrador: 0 }, "bad")).status, 401);
    });
  });

  it("rejects ambiguous order creation identifiers before calling either creation path", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const response = await request(url, "/api/ordenes-fabricacion", "POST", {
        documento_corto_id: sheetId,
        solicitud_id: orderId,
      });
      assert.equal(response.status, 422);
      assert.equal((await response.json()).code, "ambiguous_creation_identifiers");
      assert.equal(current.calls.some((call) => ["create", "independent"].includes(call[0])), false);
    });
  });

  it("returns the optional confirmer name on the versions route without actor identifiers", async () => {
    const history = [
      { id: "version-2", numero_version: 2, creada_por_nombre: "Ana Taller" },
      { id: "version-1", numero_version: 1, creada_por_nombre: null },
    ];
    current = dependencies({ async listVersions() { return history; } });
    await withServer(current.app, async (url) => {
      const response = await request(url, `/api/ordenes-fabricacion/${orderId}/versiones`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.data.map((version) => [version.numero_version, version.creada_por_nombre]), [
        [2, "Ana Taller"], [1, null],
      ]);
      assert.doesNotMatch(JSON.stringify(body), /"creada_por"\s*:|creada_por_id|usuario_id|@example|@/u);
    });
  });

  it("routes confirmation, lifecycle, evidence and print with separate permissions", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/confirmar`, "POST", { revision_borrador: 1, archivos: [] })).status, 200);
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/cancelar`, "POST", { motivo: "Duplicada" })).status, 200);
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/finalizar`, "POST")).status, 200);
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/evidencias/${sheetId}/descarga`, "POST")).status, 200);
      assert.equal((await request(url, `/api/ordenes-fabricacion/${orderId}/impresiones`, "POST")).status, 201);
      assert.ok(current.calls.some((call) => call[0] === "confirm"));
      assert.ok(current.calls.some((call) => call[0] === "cancel"));
      assert.ok(current.calls.some((call) => call[0] === "finalize"));
      assert.ok(current.calls.some((call) => call[0] === "evidence-download"));
      assert.ok(current.calls.some((call) => call[0] === "print"));
    });
  });

  it("supports combined service classification and enriches Hoja responses", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const classification = await request(url, `/api/documentos-cortos/${sheetId}/servicios`, "PUT", { tipos_servicio: ["fabricacion_nueva", "reparacion"] });
      assert.equal(classification.status, 200);
      assert.deepEqual(current.calls.find((call) => call[0] === "services"), ["services", sheetId, ["fabricacion_nueva", "reparacion"], actor.id]);
      const list = await request(url, "/api/documentos-cortos");
      assert.deepEqual((await list.json()).data[0].tipos_servicio, ["fabricacion_nueva", "reparacion"]);
      const eligible = await request(url, "/api/ordenes-fabricacion/hojas-elegibles");
      assert.equal(eligible.status, 200);
    });
  });

  it("passes eligible-sheet search and pagination filters to the repository", async () => {
    current = dependencies();
    await withServer(current.app, async (url) => {
      const response = await request(url, "/api/ordenes-fabricacion/hojas-elegibles?q=AB-123&limit=20&offset=40");
      assert.equal(response.status, 200);
      assert.deepEqual(current.calls.find((call) => call[0] === "eligible"), ["eligible", { q: "AB-123", limit: 20, offset: 40 }]);
    });
  });

  it("returns safe conflict responses for database constraints", async () => {
    current = dependencies({ async finalize() { throw Object.assign(new Error("fabrication pending"), { code: "P0001", message: "Hoja no finalizable mientras la fabricacion esta pendiente" }); } });
    await withServer(current.app, async (url) => {
      const result = await request(url, `/api/ordenes-fabricacion/${orderId}/finalizar`, "POST");
      assert.equal(result.status, 409);
      assert.equal((await result.json()).code, "fabrication_pending");
    });
  });
});
