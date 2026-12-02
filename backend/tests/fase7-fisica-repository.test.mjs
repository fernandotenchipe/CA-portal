import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-only-secret";
const { FisicaRepository } = await import("../dist/modules/documentos/fisica-repository.js");
const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Operador", rol: { codigo: "LOGISTICA", nombre: "Logística" }, permisos: [] };
const documentId = "e1e96de7-4821-4527-9ff8-6776793a91db";
const versionId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";
const evidenceId = "d7d0f55e-1bc8-4cb8-a937-44eac9eb6594";

function pool(handler) {
  const log = [];
  const client = { async query(sql, values = []) { log.push({ sql: String(sql), values }); return handler(String(sql), values); }, release() {} };
  return { log, async connect() { return client; }, async query(sql, values = []) { log.push({ sql: String(sql), values }); return handler(String(sql), values); } };
}

describe("Repositorio de datos físicos de Fase 7", () => {
  it("serializa BIGINT tamano_bytes como número en el listado de evidencias", async () => {
    const db = pool((sql) => {
      if (sql.includes("FROM public.documentos_cortos_archivos a JOIN public.evidencias e")) {
        return { rows: [
          { archivo_id: "file-synthetic", evidencia_id: evidenceId, categoria: "fotografia", descripcion: null, nombre_archivo: "storage-smoke-1x1.png", tipo_contenido: "image/png", tamano_bytes: "68", sha256: "49de3ddf16d6e7782676fe7e84eeece4d5a77d1941a7890c00cdf841f60a2da8", subida_en: "2026-12-01T12:00:00.000Z" },
          { archivo_id: "file-historical", evidencia_id: "historic-evidence", categoria: "documento", descripcion: null, nombre_archivo: "historico.pdf", tipo_contenido: "application/pdf", tamano_bytes: null, sha256: null, subida_en: "2026-11-01T12:00:00.000Z" },
        ] };
      }
      return { rows: [] };
    });
    const rows = await new FisicaRepository(db).listEvidence(documentId);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].tamano_bytes, 68);
    assert.equal(typeof rows[0].tamano_bytes, "number");
    assert.equal(rows[1].tamano_bytes, null, "se conservan metadatos históricos aún no capturados");
  });

  it("rechaza una versión de checklist no publicada antes de crear inventario", async () => {
    const db = pool((sql) => {
      if (sql.includes("SELECT estado_trabajo,cancelado_en")) return { rows: [{ estado_trabajo: "en_construccion", cancelado_en: null }] };
      if (sql.includes("estado='publicada'")) return { rows: [] };
      return { rows: [] };
    });
    const repo = new FisicaRepository(db);
    await assert.rejects(repo.createInventory(documentId, { checklist_version_id: versionId, elementos: [] }, actor), (error) => error.code === "checklist_not_published");
    assert.equal(db.log.some(({ sql }) => sql.includes("INSERT INTO public.documentos_cortos_inventarios")), false);
    assert.equal(db.log.at(-1).sql, "ROLLBACK");
  });

  it("solo captura accesorios contra una versión publicada y deja la auditoría al trigger", async () => {
    const db = pool((sql) => {
      if (sql.includes("SELECT estado_trabajo,cancelado_en")) return { rows: [{ estado_trabajo: "en_construccion", cancelado_en: null }] };
      if (sql.includes("estado='publicada'")) return { rows: [{ id: versionId }] };
      if (sql.includes("INSERT INTO public.documentos_cortos_inventarios")) return { rows: [{ id: evidenceId }] };
      if (sql.includes("INSERT INTO public.documentos_cortos_inventario_elementos")) return { rows: [] };
      if (sql.includes("SELECT id,documento_corto_id,checklist_version_id")) return { rows: [{ id: evidenceId, documento_corto_id: documentId, checklist_version_id: versionId }] };
      if (sql.includes("SELECT id,checklist_elemento_id,codigo_snapshot")) return { rows: [{ id: "element", estado_codigo: null }] };
      return { rows: [] };
    });
    const result = await new FisicaRepository(db).createInventory(documentId, {
      checklist_version_id: versionId,
      elementos: [{ elemento_adicional: { codigo: "CAPTURADO", etiqueta: "Elemento adicional" }, estado_codigo: null }],
    }, actor);
    assert.equal(result.elementos.length, 1);
    assert.ok(db.log.some(({ sql }) => sql.includes("estado='publicada'")));
    assert.ok(db.log.some(({ sql }) => sql.includes("SELECT $1::uuid,$2::uuid,id,codigo,etiqueta FROM public.inventario_checklist_elementos")));
    assert.equal(db.log.some(({ sql }) => sql.includes("INSERT INTO public.auditoria")), false);
    assert.equal(db.log.at(-1).sql, "COMMIT");
  });

  it("confirma evidencia privada con firma temporal, tipo/tamaño/hash comprobados y actor auditado", async () => {
    let upload;
    const pdf = Buffer.from("%PDF-1.7\nunit test");
    const storageCalls = [];
    const storage = {
      async createSignedUploadUrl(path, options) { storageCalls.push(["sign-upload", path, options]); return { data: { signedUrl: "https://storage.invalid/private-signed-upload", token: "opaque-upload-token", path }, error: null }; },
      async info(path) { storageCalls.push(["info", path]); return { data: { contentType: "application/pdf", size: pdf.length }, error: null }; },
      async download(path) { storageCalls.push(["download", path]); return { data: new Blob([pdf]), error: null }; },
      async createSignedUrl(path, expires, options) { storageCalls.push(["sign-download", path, expires, options]); return { data: { signedUrl: "https://storage.invalid/private-signed-download" }, error: null }; },
      async remove(paths) { storageCalls.push(["remove", paths]); return { data: paths, error: null }; },
    };
    const db = pool((sql, values) => {
      if (sql.includes("SELECT estado_trabajo,cancelado_en")) return { rows: [{ estado_trabajo: "en_construccion", cancelado_en: null }] };
      if (sql.includes("SELECT id FROM public.documentos_cortos WHERE id=")) return { rows: [{ id: documentId }] };
      if (sql.includes("FROM public.evidencias e LEFT JOIN public.documentos_cortos_archivos")) return { rows: [] };
      if (sql.includes("SELECT id FROM public.evidencias WHERE id=")) return { rows: [{ id: evidenceId }] };
      if (sql.includes("INSERT INTO public.evidencias")) { upload = { id: values[0], path: values[2] }; return { rows: [] }; }
      if (sql.includes("INSERT INTO public.documentos_cortos_archivos")) return { rows: [{ id: "archivo-fake" }] };
      if (sql.includes("SELECT e.ruta_storage,e.nombre_archivo")) return { rows: [{ ruta_storage: upload.path, nombre_archivo: "recepcion.pdf" }] };
      return { rows: [] };
    });
    const repo = new FisicaRepository(db, storage);
    const requested = await repo.requestEvidenceUpload(documentId, { categoria: "documento", nombre_archivo: "recepcion.pdf", tipo_contenido: "application/pdf" }, actor);
    upload = { id: requested.evidencia_id, path: storageCalls[0][1] };
    assert.match(requested.upload_url, /private-signed-upload/);
    assert.equal(JSON.stringify(requested).includes("unit-test-only-secret"), false);
    assert.equal(storageCalls[0][2].upsert, false);
    const confirmed = await repo.confirmEvidence(documentId, requested.evidencia_id, requested.upload_ticket, actor);
    assert.equal(confirmed.archivo_id, "archivo-fake");
    assert.equal(confirmed.tamano_bytes, pdf.length);
    assert.match(confirmed.sha256, /^[a-f0-9]{64}$/);
    assert.equal(db.log.some(({ sql }) => sql.includes("set_config('app.actor_tipo'")), true);
    assert.equal(db.log.some(({ sql }) => sql.includes("INSERT INTO public.documentos_cortos_archivos")), true);
    await repo.createEvidenceDownload(documentId, requested.evidencia_id);
    assert.equal(storageCalls.some(([name]) => name === "sign-download"), true);
    assert.equal(storageCalls.some(([name]) => name === "getPublicUrl"), false);
    assert.equal(db.log.some(({ sql }) => sql.includes("UPDATE public.evidencias SET tamano_bytes")), false, "los metadatos inmutables se insertan completos");
  });

  it("rechaza MIME no permitido antes de crear un objeto o fila", async () => {
    const db = pool(() => ({ rows: [] }));
    const storage = { async createSignedUploadUrl() { throw new Error("no debe llamarse"); } };
    await assert.rejects(new FisicaRepository(db, storage).requestEvidenceUpload(documentId, {
      categoria: "documento", nombre_archivo: "active.svg", tipo_contenido: "image/svg+xml",
    }, actor), (error) => error.code === "unsupported_file_type");
    assert.equal(db.log.length, 0);
  });

  it("reporta si falla la limpieza de un objeto rechazado por Storage", async () => {
    const db = pool((sql) => {
      if (sql.includes("SELECT id FROM public.documentos_cortos WHERE id=")) return { rows: [{ id: documentId }] };
      return { rows: [] };
    });
    const removed = [];
    const storage = {
      async createSignedUploadUrl(path) { return { data: { signedUrl: "https://storage.invalid/upload", token: "temporary" }, error: null }; },
      async info() { return { data: { contentType: "application/pdf", size: 20 }, error: null }; },
      async remove(paths) { removed.push(...paths); return { data: null, error: { message: "private storage detail" } }; },
    };
    const repo = new FisicaRepository(db, storage);
    const requested = await repo.requestEvidenceUpload(documentId, {
      categoria: "fotografia", nombre_archivo: "test.png", tipo_contenido: "image/png",
    }, actor);
    await assert.rejects(
      repo.confirmEvidence(documentId, requested.evidencia_id, requested.upload_ticket, actor),
      (error) => error.code === "storage_cleanup_failed" && error.status === 502,
    );
    assert.equal(removed.length, 1);
    assert.equal(removed[0].startsWith(`${documentId}/`), true);
    assert.equal(db.log.some(({ sql }) => sql.includes("INSERT INTO public.evidencias")), false);
  });
});
