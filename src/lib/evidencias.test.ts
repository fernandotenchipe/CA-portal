import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
  createEvidenceOperationGuard,
  evidenceCategoryForMime,
  extractEvidenceUploadPath,
  formatEvidenceSize,
  isEvidenceEditable,
  runEvidenceUploadFlow,
  validateEvidenceUploadFile,
  EvidenceUploadFailure,
} from "./evidencias.ts";
import type { ConfirmacionEvidencia, SolicitudCargaEvidencia } from "./api.ts";
import { confirmEvidenceUpload, getEvidenciasHoja, requestEvidenceDownload, requestEvidenceUpload } from "./api.ts";

const uploadRequest: SolicitudCargaEvidencia = {
  evidencia_id: "evidence-id", categoria: "fotografia", upload_url: "https://project.supabase.co/storage/v1/object/upload/sign/ca-portal-evidencias/doc/file.png?token=private",
  token: "secret-token", upload_ticket: "secret-ticket", expires_in_seconds: 300,
};
const confirmation: ConfirmacionEvidencia = {
  archivo_id: "file-id", evidencia_id: "evidence-id", categoria: "fotografia", nombre_archivo: "truck.png", tipo_contenido: "image/png", tamano_bytes: 68, sha256: "a".repeat(64),
};

describe("evidencias de Hoja de Trabajo", () => {
  it("admite únicamente JPG, PNG, WebP y PDF según MIME, no solo extensión", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "application/pdf"]) assert.equal(validateEvidenceUploadFile({ name: "file", type, size: 10 }), null);
    assert.match(validateEvidenceUploadFile({ name: "foto.jpg", type: "text/html", size: 10 }) ?? "", /Formato no permitido/);
    assert.match(validateEvidenceUploadFile({ name: "vacío.pdf", type: "application/pdf", size: 0 }) ?? "", /vacío/);
    assert.equal(evidenceCategoryForMime("image/webp"), "fotografia");
    assert.equal(evidenceCategoryForMime("application/pdf"), "documento");
  });

  it("formatea tamaños y extrae solo la ruta de carga del origen y bucket esperados", () => {
    assert.equal(formatEvidenceSize(1024), "1.0 KB");
    assert.equal(formatEvidenceSize(null), "Tamaño no disponible");
    assert.equal(extractEvidenceUploadPath(uploadRequest.upload_url, "https://project.supabase.co"), "doc/file.png");
    assert.throws(() => extractEvidenceUploadPath(uploadRequest.upload_url, "https://other.supabase.co"));
    assert.throws(() => extractEvidenceUploadPath("https://project.supabase.co/storage/v1/object/upload/sign/ca-portal-evidencias/%2e%2e/secret?token=x", "https://project.supabase.co"));
  });

  it("solicita carga, transfiere y confirma en ese orden", async () => {
    const calls: string[] = [];
    const stages: string[] = [];
    const result = await runEvidenceUploadFlow({ name: "truck.png", type: "image/png", size: 68 }, {
      async request(_file, category) { calls.push(`request:${category}`); return uploadRequest; },
      async upload(request) { calls.push(`upload:${request.evidencia_id}`); },
      async confirm(request) { calls.push(`confirm:${request.evidencia_id}`); return confirmation; },
    }, (stage) => stages.push(stage));
    assert.deepEqual(calls, ["request:fotografia", "upload:evidence-id", "confirm:evidence-id"]);
    assert.deepEqual(stages, ["request", "upload", "confirm"]);
    assert.equal(result.confirmation.evidencia_id, uploadRequest.evidencia_id);
  });

  it("no hace solicitudes si la selección no es válida", async () => {
    let calls = 0;
    await assert.rejects(runEvidenceUploadFlow({ name: "bad.svg", type: "image/svg+xml", size: 30 }, {
      async request() { calls++; return uploadRequest; }, async upload() { calls++; }, async confirm() { calls++; return confirmation; },
    }), /invalid_evidence_file/);
    assert.equal(calls, 0);
  });

  it("distingue fallo de transferencia de fallo de confirmación y conserva el ticket solo para reintentar confirmar", async () => {
    await assert.rejects(runEvidenceUploadFlow({ name: "truck.png", type: "image/png", size: 68 }, {
      async request() { return uploadRequest; }, async upload() { throw new Error("network"); }, async confirm() { return confirmation; },
    }), (error) => error instanceof EvidenceUploadFailure && error.stage === "upload" && error.objectMayExist && !error.request);
    await assert.rejects(runEvidenceUploadFlow({ name: "truck.png", type: "image/png", size: 68 }, {
      async request() { return uploadRequest; }, async upload() {}, async confirm() { throw new Error("network"); },
    }), (error) => error instanceof EvidenceUploadFailure && error.stage === "confirm" && error.objectMayExist && error.request?.upload_ticket === "secret-ticket" && !error.message.includes("secret-ticket"));
  });

  it("bloquea solicitudes simultáneas para evitar doble carga", () => {
    const guard = createEvidenceOperationGuard();
    assert.equal(guard.acquire(), true);
    assert.equal(guard.acquire(), false);
    guard.release();
    assert.equal(guard.acquire(), true);
  });

  it("mantiene la carga bloqueada sin permiso o con Hoja Corta finalizada/cancelada", () => {
    assert.equal(isEvidenceEditable(true, false), true);
    assert.equal(isEvidenceEditable(false, false), false);
    assert.equal(isEvidenceEditable(true, true), false);
  });

  it("define miniaturas responsive para escritorio y móvil", async () => {
    const css = await readFile("src/app/globals.css", "utf8");
    assert.match(css, /\.evidence-photo-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill/);
    assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.evidence-photo-grid\s*\{\s*grid-template-columns:\s*repeat\(3/);
    assert.match(css, /@media\s*\(max-width:\s*430px\)[\s\S]*?\.evidence-photo-grid\s*\{\s*grid-template-columns:\s*repeat\(2/);
  });

  it("usa los endpoints existentes con autenticación para listar, solicitar, confirmar y descargar", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; bearer: string | null; body?: Record<string, unknown> }> = [];
    const responses = [
      { data: [{ archivo_id: "file-id", evidencia_id: "evidence-id", categoria: "fotografia", descripcion: null, nombre_archivo: "truck.png", tipo_contenido: "image/png", tamano_bytes: 68, sha256: "a".repeat(64), subida_en: "2026-12-01T12:00:00Z" }] },
      { data: uploadRequest },
      { data: confirmation },
      { data: { download_url: "https://signed.invalid/private", expires_in_seconds: 60 } },
    ];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", bearer: new Headers(init?.headers).get("Authorization"), body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined });
      return new Response(JSON.stringify(responses.shift()), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    try {
      const listed = await getEvidenciasHoja({ accessToken: "jwt-private", documentoId: "doc/1" });
      assert.equal(listed[0].evidencia_id, "evidence-id");
      await requestEvidenceUpload({ accessToken: "jwt-private", documentoId: "doc/1", payload: { categoria: "fotografia", nombre_archivo: "truck.png", tipo_contenido: "image/png" } });
      await confirmEvidenceUpload({ accessToken: "jwt-private", documentoId: "doc/1", evidenciaId: "evidence-id", uploadTicket: "ticket-private" });
      assert.equal(await requestEvidenceDownload({ accessToken: "jwt-private", documentoId: "doc/1", evidenciaId: "evidence-id" }), "https://signed.invalid/private");
      assert.deepEqual(calls.map(({ url, method }) => [url, method]), [
        ["/backend-api/documentos-cortos/doc%2F1/evidencias", "GET"],
        ["/backend-api/documentos-cortos/doc%2F1/evidencias/cargas", "POST"],
        ["/backend-api/documentos-cortos/doc%2F1/evidencias/evidence-id/confirmar", "POST"],
        ["/backend-api/documentos-cortos/doc%2F1/evidencias/evidence-id/descarga", "POST"],
      ]);
      assert.deepEqual(calls.map(({ body }) => body), [undefined, { categoria: "fotografia", nombre_archivo: "truck.png", tipo_contenido: "image/png" }, { upload_ticket: "ticket-private" }, undefined]);
      assert.ok(calls.every(({ bearer }) => bearer === "Bearer jwt-private"));
      assert.ok(calls.every(({ body }) => body === undefined || !JSON.stringify(body).includes("jwt-private")));
    } finally { globalThis.fetch = originalFetch; }
  });
});
