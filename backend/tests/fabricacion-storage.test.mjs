import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { env } from "../dist/config/env.js";
import { FabricacionRepository } from "../dist/modules/fabricacion/repository.js";

const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Usuario QA", rol: { codigo: "LOGISTICA", nombre: "Logística" }, permisos: [] };
const orderId = "a0b673b0-c76b-4ca1-96c2-b053fce62eca";
const png = Buffer.from([137,80,78,71,13,10,26,10]);

function poolForEvidence() {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/gu, " ").trim();
      calls.push([query, values]);
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(query) || query.startsWith("SELECT set_config")) return { rows: [] };
      if (query.startsWith("SELECT o.id FROM public.ordenes_fabricacion")) return { rows: [{ id: orderId }] };
      if (query.startsWith("SELECT id,categoria,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_por FROM public.ordenes_fabricacion_archivos")) return { rows: [] };
      if (query.startsWith("INSERT INTO public.ordenes_fabricacion_archivos")) return { rows: [{ id: values[0], categoria: values[2], nombre_archivo: values[4], tipo_contenido: values[5], tamano_bytes: values[6], sha256: values[7], subida_en: new Date(0) }] };
      throw new Error(`Unexpected evidence test SQL: ${query}`);
    },
    release() {},
  };
  return { calls, pool: { async connect() { return client; }, async query(sql, values) { return client.query(sql, values); } } };
}

describe("fabrication private Storage flow (mocked Storage adapter)", () => {
  it("issues a scoped ticket and confirms a synthetic private object with hash metadata", async () => {
    const previousKey = env.supabaseStorageKey;
    env.supabaseStorageKey = "unit-test-only-key";
    const calls = [];
    const storage = {
      async createSignedUploadUrl(path, options) { calls.push(["sign-upload", path, options]); return { data: { signedUrl: "https://private.test/upload", token: "opaque-upload-token" }, error: null }; },
      async info(path) { calls.push(["info", path]); return { data: { contentType: "image/png", size: png.length }, error: null }; },
      async download(path) { calls.push(["download", path]); return { data: new Blob([png]), error: null }; },
    };
    const fake = poolForEvidence();
    try {
      const repo = new FabricacionRepository(fake.pool, storage);
      const upload = await repo.requestEvidenceUpload(orderId, { categoria: "fotografia", nombre_archivo: "sintetica.png", tipo_contenido: "image/png" }, actor);
      assert.equal(upload.categoria, "fotografia");
      assert.ok(typeof upload.upload_ticket === "string");
      const confirmed = await repo.confirmEvidence(orderId, upload.evidencia_id, upload.upload_ticket, actor);
      assert.equal(confirmed.tipo_contenido, "image/png");
      assert.equal(confirmed.tamano_bytes, png.length);
      assert.equal(confirmed.sha256, createHash("sha256").update(png).digest("hex"));
      assert.equal(confirmed.id, upload.evidencia_id);
      assert.equal(Object.hasOwn(confirmed, "ruta_storage"), false);
      assert.equal(calls.filter(([name]) => name === "info").length, 1);
      assert.ok(fake.calls.some(([query]) => query.includes("INSERT INTO public.ordenes_fabricacion_archivos")));
    } finally { env.supabaseStorageKey = previousKey; }
  });

  it("rejects a ticket scoped to another order before Storage access", async () => {
    const previousKey = env.supabaseStorageKey;
    env.supabaseStorageKey = "unit-test-only-key";
    const storage = { async info() { throw new Error("must not access storage"); } };
    const repo = new FabricacionRepository(poolForEvidence().pool, storage);
    try {
      await assert.rejects(repo.confirmEvidence(orderId, "d0b673b0-c76b-4ca1-96c2-b053fce62eca", "tampered.ticket", actor), { code: "invalid_upload_ticket" });
    } finally { env.supabaseStorageKey = previousKey; }
  });
});
