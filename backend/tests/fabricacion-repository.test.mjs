import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FabricacionRepository } from "../dist/modules/fabricacion/repository.js";

const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Usuario QA", rol: { codigo: "LOGISTICA", nombre: "Logística" }, permisos: [] };
const sheetId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";
const orderId = "a0b673b0-c76b-4ca1-96c2-b053fce62eca";

function fakePool(handler) {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const normalized = String(sql).replace(/\s+/gu, " ").trim();
      calls.push([normalized, values]);
      return handler(normalized, values);
    },
    release(error) { calls.push(["RELEASE", error]); },
  };
  return { calls, pool: { async connect() { return client; }, async query(sql, values) { return client.query(sql, values); } } };
}

describe("FabricacionRepository actor transactions and RPC usage", () => {
  it("creates one linked order under the Hoja lock without creating an empty V1", async () => {
    const fake = fakePool((sql) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("SELECT set_config")) return { rows: [] };
      if (sql.startsWith("SELECT estado_trabajo,cancelado_en FROM public.documentos_cortos")) return { rows: [{ estado_trabajo: "en_construccion", cancelado_en: null }] };
      if (sql.startsWith("SELECT 1 FROM public.documentos_cortos_tipos_servicio")) return { rows: [{}] };
      if (sql.startsWith("SELECT id FROM public.ordenes_fabricacion WHERE documento_corto_id")) return { rows: [] };
      if (sql.startsWith("INSERT INTO public.ordenes_fabricacion")) return { rows: [{ id: orderId }] };
      if (sql.startsWith("SELECT o.id,o.documento_corto_id")) return { rows: [{ id: orderId, documento_corto_id: sheetId, folio_digital: "1" }] };
      if (sql.startsWith("SELECT tipo_servicio FROM public.documentos_cortos_tipos_servicio")) return { rows: [{ tipo_servicio: "fabricacion_nueva" }] };
      if (sql.startsWith("SELECT id,categoria,nombre_archivo")) return { rows: [] };
      if (sql.startsWith("SELECT id,numero_version")) return { rows: [] };
      throw new Error(`Unexpected query in isolated mock: ${sql}`);
    });
    const repo = new FabricacionRepository(fake.pool);
    const result = await repo.createFromDocument(sheetId, actor);
    assert.equal(result.id, orderId);
    const sql = fake.calls.map(([query]) => query).join("\n");
    assert.match(sql, /set_config\('app.actor_tipo', 'usuario'/u);
    assert.match(sql, /FOR UPDATE/u);
    assert.match(sql, /INSERT INTO public.ordenes_fabricacion/u);
    assert.doesNotMatch(sql, /crear_version_inicial_orden/u);
    assert.doesNotMatch(sql, /crear_version_fabricacion\(/u);
    assert.ok(fake.calls.some(([query]) => query === "COMMIT"));
  });

  it("delegates stale draft detection to the new persisted-draft RPC and rolls back", async () => {
    const fake = fakePool((sql) => {
      if (sql === "BEGIN" || sql === "ROLLBACK" || sql.startsWith("SELECT set_config")) return { rows: [] };
      if (sql.startsWith("SELECT public.guardar_borrador_orden_fabricacion")) throw Object.assign(new Error("stale revision"), { code: "40001" });
      throw new Error(`Unexpected query in isolated mock: ${sql}`);
    });
    const repo = new FabricacionRepository(fake.pool);
    await assert.rejects(repo.saveDraft(orderId, 4, {}, actor), { code: "40001" });
    const sql = fake.calls.map(([query]) => query).join("\n");
    assert.match(sql, /guardar_borrador_orden_fabricacion/u);
    assert.doesNotMatch(sql, /UPDATE public\.ordenes_fabricacion/u);
    assert.doesNotMatch(sql, /crear_version_fabricacion\(/u);
    assert.ok(fake.calls.some(([query]) => query === "ROLLBACK"));
    assert.ok(!fake.calls.some(([query]) => query === "COMMIT"));
  });

  it("returns the current confirmer name for each version, including inactive and missing profiles, without exposing actor ids", async () => {
    const rows = [
      { id: "version-3", numero_version: 3, creada_por_nombre: "Ana Taller", archivos: [] },
      { id: "version-2", numero_version: 2, creada_por_nombre: "Luis Usuario Inactivo", archivos: [] },
      { id: "version-1", numero_version: 1, creada_por_nombre: null, archivos: [] },
    ];
    const fake = fakePool((sql) => {
      if (sql.startsWith("SELECT 1 FROM public.ordenes_fabricacion")) return { rows: [{ id: orderId }] };
      if (sql.startsWith("SELECT v.id")) return { rows };
      throw new Error(`Unexpected query in isolated mock: ${sql}`);
    });
    const repo = new FabricacionRepository(fake.pool);
    const result = await repo.listVersions(orderId);
    const query = fake.calls.find(([sql]) => sql.startsWith("SELECT v.id"))?.[0] ?? "";
    const selectClause = query.split(" FROM ")[0] ?? "";
    assert.match(query, /LEFT JOIN public\.usuarios u ON u\.id=v\.creada_por/u);
    assert.match(query, /nullif\(btrim\(u\.nombre\),''\)/u);
    assert.doesNotMatch(selectClause, /v\.creada_por(?:,|\s|$)|u\.id|u\.correo|u\.email/u);
    assert.doesNotMatch(query, /u\.activo|u\.correo|u\.email|SELECT\s+u\.id/u);
    assert.deepEqual(result.map((version) => [version.numero_version, version.creada_por_nombre]), [
      [3, "Ana Taller"], [2, "Luis Usuario Inactivo"], [1, null],
    ]);
    assert.ok(result.every((version) => !Object.hasOwn(version, "creada_por") && !Object.hasOwn(version, "creada_por_id")));
  });
});
