import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  createStorageSmokeRunGuard,
  extractStorageSmokeDownloadPath,
  extractStorageSmokeUploadPath,
  getStorageSmokePermissionError,
  isStorageSmokeDevelopmentOnly,
  isStorageSmokeLocalHost,
  normalizeStorageSmokeSize,
  runStorageSmoke,
  resumeStorageSmokeFromMetadata,
  validateExistingStorageSmokeRecords,
  STORAGE_SMOKE_BUCKET,
  STORAGE_SMOKE_PNG_BASE64,
  STORAGE_SMOKE_PNG_SHA256,
  STORAGE_SMOKE_PNG_SIZE,
  StorageSmokeConflict,
  StorageSmokeFailure,
  type StorageSmokeDependencies,
} from "./storage-smoke.ts";

function successfulDependencies(overrides: Partial<StorageSmokeDependencies> = {}): StorageSmokeDependencies {
  const bytes = Buffer.from(STORAGE_SMOKE_PNG_BASE64, "base64");
  return {
    async preflight() { return { conflicts: [] }; },
    async createClient() { return { id: "client-synthetic" }; },
    async createUnit() { return { id: "unit-synthetic" }; },
    async createDocument() { return { id: "document-synthetic" }; },
    async createPng() { return new Blob([bytes], { type: "image/png" }); },
    async requestUpload() { return { evidenceId: "evidence-synthetic", uploadUrl: "https://project.supabase.co/storage/v1/object/upload/sign/ca-portal-evidencias/doc/file.png?token=private", storageToken: "storage-secret", uploadTicket: "ticket-secret" }; },
    async upload() {},
    async confirm() { return { fileId: "file-synthetic", size: bytes.length, sha256: STORAGE_SMOKE_PNG_SHA256 }; },
    async getMetadata() { return { evidenceId: "evidence-synthetic", fileId: "file-synthetic", category: "fotografia", contentType: "image/png", size: bytes.length, sha256: STORAGE_SMOKE_PNG_SHA256 }; },
    async requestDownload() { return "https://project.supabase.co/storage/v1/object/sign/private"; },
    async download() { return { size: bytes.length, sha256: STORAGE_SMOKE_PNG_SHA256 }; },
    async isPubliclyAccessible() { return false; },
    ...overrides,
  };
}

describe("prueba temporal de Supabase Storage", () => {
  it("permite la ruta solo con NODE_ENV de desarrollo", () => {
    assert.equal(isStorageSmokeDevelopmentOnly("development"), true);
    assert.equal(isStorageSmokeDevelopmentOnly("production"), false);
    assert.equal(isStorageSmokeDevelopmentOnly(undefined), false);
  });

  it("permite operar únicamente desde localhost", () => {
    assert.equal(isStorageSmokeLocalHost("localhost"), true);
    assert.equal(isStorageSmokeLocalHost("127.0.0.1"), true);
    assert.equal(isStorageSmokeLocalHost("::1"), true);
    assert.equal(isStorageSmokeLocalHost("ca-portal.example.com"), false);
  });

  it("normaliza BIGINT de PostgreSQL serializado como texto sin inventar tamaños", () => {
    assert.equal(normalizeStorageSmokeSize("68"), 68);
    assert.equal(normalizeStorageSmokeSize(68), 68);
    assert.equal(normalizeStorageSmokeSize(null), null);
    assert.equal(normalizeStorageSmokeSize("68 bytes"), null);
    assert.equal(normalizeStorageSmokeSize("9007199254740993"), null);
  });

  it("requiere rol LOGISTICA y permisos completos antes de habilitar la prueba", () => {
    assert.match(getStorageSmokePermissionError(null) ?? "", /perfil activo/);
    assert.match(getStorageSmokePermissionError({ roleCode: "VENTAS", permissions: [] }) ?? "", /LOGISTICA/);
    assert.equal(getStorageSmokePermissionError({ roleCode: "LOGISTICA", permissions: [
      "clientes.consultar", "clientes.crear", "unidades.consultar", "unidades.crear",
      "documentos_cortos.consultar", "documentos_cortos.crear", "documentos_cortos.editar",
    ] }), null);
  });

  it("no ejecuta preflight ni escrituras si falta la confirmación", async () => {
    let calls = 0;
    const dependencies = successfulDependencies({
      async preflight() { calls++; return { conflicts: [] }; },
      async createClient() { calls++; return { id: "client" }; },
    });
    await assert.rejects(runStorageSmoke(false, dependencies), /Confirma explícitamente/);
    assert.equal(calls, 0);
  });

  it("detiene la creación si el preflight detecta cualquier identificador ocupado", async () => {
    let creations = 0;
    const dependencies = successfulDependencies({
      async preflight() { return { conflicts: ["folio/hoja"] }; },
      async createClient() { creations++; return { id: "client" }; },
    });
    await assert.rejects(runStorageSmoke(true, dependencies), (error) => error instanceof StorageSmokeConflict && error.conflicts[0] === "folio/hoja");
    assert.equal(creations, 0);
  });

  it("completa carga, metadatos, descarga con hash y bloqueo de ruta pública", async () => {
    const bytes = Buffer.from(STORAGE_SMOKE_PNG_BASE64, "base64");
    assert.equal(bytes.length, STORAGE_SMOKE_PNG_SIZE);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), STORAGE_SMOKE_PNG_SHA256);
    const stages: string[] = [];
    const result = await runStorageSmoke(true, successfulDependencies(), (stage, status) => stages.push(`${stage}:${status}`));
    assert.equal(result.sha256, STORAGE_SMOKE_PNG_SHA256);
    assert.equal(result.size, STORAGE_SMOKE_PNG_SIZE);
    assert.equal(stages.at(-1), "privacy:passed");
    assert.equal(result.ids.documentId, "document-synthetic");
    const visibleResult = JSON.stringify(result);
    assert.equal(visibleResult.includes("project.supabase.co"), false);
    assert.equal(visibleResult.includes("storage-secret"), false);
    assert.equal(visibleResult.includes("ticket-secret"), false);
  });

  it("reporta un fallo parcial sin filtrar errores que contengan URL o token", async () => {
    const dependencies = successfulDependencies({
      async createUnit() { throw new Error("https://host.invalid/?token=very-secret"); },
    });
    await assert.rejects(runStorageSmoke(true, dependencies), (error) => {
      assert.ok(error instanceof StorageSmokeFailure);
      assert.equal(error.failedStage, "unit");
      assert.deepEqual(error.completedStages, ["preflight", "client"]);
      assert.equal(error.ids.clientId, "client-synthetic");
      assert.equal(error.mayHaveWritten, true);
      assert.equal(error.message.includes("very-secret"), false);
      assert.equal(error.message.includes("host.invalid"), false);
      return true;
    });
  });

  it("bloquea solicitudes duplicadas concurrentes durante una ejecución", () => {
    const guard = createStorageSmokeRunGuard();
    assert.equal(guard.tryStart(), true);
    assert.equal(guard.tryStart(), false);
    guard.finish();
    assert.equal(guard.tryStart(), true);
  });

  it("extrae únicamente el path de la URL temporal y rechaza otro origen", () => {
    const path = extractStorageSmokeUploadPath(
      `https://project.supabase.co/storage/v1/object/upload/sign/${STORAGE_SMOKE_BUCKET}/doc-1/evidence.png?token=not-for-display`,
      "https://project.supabase.co",
    );
    assert.equal(path, "doc-1/evidence.png");
    assert.equal(path.includes("token"), false);
    assert.throws(() => extractStorageSmokeUploadPath("https://other.invalid/storage/v1/object/upload/sign/ca-portal-evidencias/doc/file.png?token=private", "https://project.supabase.co"));
  });

  it("reanuda solo desde relaciones y metadatos existentes, sin operaciones de creación o carga", async () => {
    const sequence: string[] = [];
    const target = { clientId: "client-existing", unitId: "unit-existing", documentId: "document-existing", evidenceId: "evidence-existing", fileId: "file-existing" };
    const result = await resumeStorageSmokeFromMetadata(true, {
      async verifyOwnership() { sequence.push("ownership"); return target; },
      async getMetadata(documentId, evidenceId) {
        sequence.push("metadata");
        assert.equal(documentId, target.documentId);
        assert.equal(evidenceId, target.evidenceId);
        return { evidenceId, fileId: target.fileId, category: "fotografia", contentType: "image/png", size: 68, sha256: STORAGE_SMOKE_PNG_SHA256 };
      },
      async requestDownload() { sequence.push("download-url"); return "https://project.supabase.co/storage/v1/object/sign/ca-portal-evidencias/doc/evidence.png?token=private"; },
      async download() { sequence.push("download"); return { size: 68, sha256: STORAGE_SMOKE_PNG_SHA256 }; },
      async isPubliclyAccessible(_documentId, _evidenceId, url) { sequence.push("privacy"); assert.equal(url.includes("token=private"), true); return false; },
    });
    assert.deepEqual(sequence, ["ownership", "metadata", "download-url", "download", "privacy"]);
    assert.deepEqual(result.ids, target);
    assert.equal(result.sha256, STORAGE_SMOKE_PNG_SHA256);
    assert.equal(JSON.stringify(result).includes("token=private"), false);
  });

  it("solo acepta reanudación cuando los registros tienen las relaciones y metadatos sintéticos exactos", () => {
    const records = {
      clients: [{ id: "client-1", nombre: "QA Storage Integration 20261201" }],
      units: [{ id: "unit-1", cliente_id: "client-1", numero_serie: "CAQASTORAGE2026120101" }],
      documents: [{ id: "doc-1", folio_fisico: "QA-STORAGE-20261201-01", folio_fisico_normalizado: "QA-STORAGE-20261201-01", unidad_id: "unit-1", cliente_id: "client-1", estado_trabajo: "en_construccion", cancelado_en: null }],
      evidences: [{ evidencia_id: "evidence-1", archivo_id: "file-1", categoria: "fotografia", nombre_archivo: "storage-smoke-1x1.png", tipo_contenido: "image/png", tamano_bytes: "68", sha256: STORAGE_SMOKE_PNG_SHA256 }],
    };
    assert.deepEqual(validateExistingStorageSmokeRecords(records), { clientId: "client-1", unitId: "unit-1", documentId: "doc-1", evidenceId: "evidence-1", fileId: "file-1" });
    assert.throws(() => validateExistingStorageSmokeRecords({ ...records, units: [{ ...records.units[0], cliente_id: "other-client" }] }), /target_relationship_mismatch/);
    assert.throws(() => validateExistingStorageSmokeRecords({ ...records, evidences: [{ ...records.evidences[0], sha256: "wrong" }] }), /target_evidence_mismatch/);
    assert.throws(() => validateExistingStorageSmokeRecords({ ...records, evidences: [records.evidences[0], records.evidences[0]] }), /target_evidence_ambiguous/);
  });

  it("rechaza reanudar sin confirmación y no consulta ni descarga", async () => {
    let calls = 0;
    const dependencies = {
      async verifyOwnership() { calls++; return { clientId: "c", unitId: "u", documentId: "d", evidenceId: "e", fileId: "f" }; },
      async getMetadata() { calls++; return null; },
      async requestDownload() { calls++; return ""; },
      async download() { calls++; return { size: 0, sha256: "" }; },
      async isPubliclyAccessible() { calls++; return true; },
    };
    await assert.rejects(resumeStorageSmokeFromMetadata(false, dependencies), /Confirma explícitamente/);
    assert.equal(calls, 0);
  });

  it("extrae el path de descarga sin conservar el token firmado", () => {
    const path = extractStorageSmokeDownloadPath(
      `https://project.supabase.co/storage/v1/object/sign/${STORAGE_SMOKE_BUCKET}/doc-1/evidence.png?token=not-for-display`,
      "https://project.supabase.co",
    );
    assert.equal(path, "doc-1/evidence.png");
    assert.equal(path.includes("token"), false);
    assert.throws(() => extractStorageSmokeDownloadPath("https://other.invalid/storage/v1/object/sign/ca-portal-evidencias/doc/file.png?token=private", "https://project.supabase.co"));
  });
});
