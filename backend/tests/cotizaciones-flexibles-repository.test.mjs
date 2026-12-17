import assert from "node:assert/strict";
import test from "node:test";
import { CatalogoCotizacionesRepository } from "../dist/modules/catalogo-cotizaciones/repository.js";

const actor = { id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca", nombre: "Ventas QA", rol: { codigo: "VENTAS", nombre: "Ventas" }, permisos: [] };
const quoteId = "e1e96de7-4821-4527-9ff8-6776793a91db";
const revisionId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";
const sheetId = "a7801736-5fd1-469e-ae8a-14d1fa6901b2";

function createPool(responses = []) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql: String(sql), params });
      const next = responses.shift();
      return next ?? { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return { calls, pool: { async query(sql, params) { return client.query(sql, params); }, async connect() { return client; } } };
}

test("repository creates prospect-only quotes through the flexible RPC", async () => {
  const { pool, calls } = createPool([{ rows: [], rowCount: 0 }, { rows: [], rowCount: 1 }, { rows: [{ cotizacion_id: quoteId, revision_id: revisionId, folio_formateado: "COT-000123" }], rowCount: 1 }]);
  const repository = new CatalogoCotizacionesRepository(pool);
  const result = await repository.createQuote({ vigencia_dias: 30, clave_idempotencia: quoteId, destinatario_nombre: "Prospecto QA" }, actor);
  const rpc = calls.find((call) => call.sql.includes("cotizacion_crear_flexible"));
  assert.ok(rpc);
  assert.equal(rpc.params[0], null);
  assert.equal(rpc.params[1], null);
  assert.equal(rpc.params[6], "Prospecto QA");
  assert.equal(result.cotizacion_id, quoteId);
});

test("quote detail exposes historical commercial and vehicle snapshots on every revision", async () => {
  const snapshot = { id: revisionId, numero_revision: 1, estado: "EMITIDA", destinatario_nombre_snapshot: "Destinatario histórico", destinatario_empresa_snapshot: "Empresa histórica", numero_serie_snapshot: "SERIE-HISTORICA", marca_snapshot: "Marca histórica", modelo_snapshot: "Modelo histórico", anio_snapshot: 2019, configuracion_id: null, modelo_catalogo_id: null };
  const { pool, calls } = createPool([
    { rows: [{ id: quoteId, folio_formateado: "COT-000123", revision_id: revisionId, estado: "EMITIDA" }] },
    { rows: [snapshot] }, { rows: [] }, { rows: [] },
  ]);
  const result = await new CatalogoCotizacionesRepository(pool).getQuote(quoteId);
  assert.equal(result.revisiones[0].destinatario_nombre_snapshot, "Destinatario histórico");
  assert.equal(result.revisiones[0].numero_serie_snapshot, "SERIE-HISTORICA");
  const revisionsSql = calls.find((call) => call.sql.includes("FROM public.cotizacion_revisiones WHERE cotizacion_id=$1"));
  assert.ok(revisionsSql);
  for (const snapshotColumn of ["cliente_nombre_snapshot", "numero_serie_snapshot", "marca_snapshot", "modelo_snapshot", "anio_snapshot", "destinatario_nombre_snapshot", "destinatario_telefono_snapshot", "destinatario_correo_snapshot", "destinatario_empresa_snapshot"]) {
    assert.match(revisionsSql.sql, new RegExp(snapshotColumn));
  }
});

test("repository passes a selected configuration with a null model to the flexible RPC", async () => {
  const configurationId = "91aab89f-6a0c-47f4-a1f5-3f04c4e91b91";
  const { pool, calls } = createPool([{ rows: [], rowCount: 0 }, { rows: [], rowCount: 1 }, { rows: [{ cotizacion_id: quoteId, revision_id: revisionId, folio_formateado: "COT-000124" }], rowCount: 1 }]);
  const repository = new CatalogoCotizacionesRepository(pool);
  await repository.createQuote({ vigencia_dias: 30, clave_idempotencia: quoteId, destinatario_nombre: "Prospecto QA", modelo_catalogo_id: null, configuracion_id: configurationId }, actor);
  const rpc = calls.find((call) => call.sql.includes("cotizacion_crear_flexible"));
  assert.ok(rpc);
  assert.equal(rpc.params[2], null);
  assert.equal(rpc.params[3], configurationId);
});

test("repository sends manual service concepts to the flexible draft RPC", async () => {
  const { pool, calls } = createPool([{ rows: [], rowCount: 0 }, { rows: [], rowCount: 1 }, { rows: [{ id: revisionId }], rowCount: 1 }, { rows: [{ version_borrador: 4 }], rowCount: 1 }]);
  const repository = new CatalogoCotizacionesRepository(pool);
  const draft = { version_borrador: 3, observaciones: "Prueba", accesorios: [], trabajos: [{ tipo: "REPARACION", descripcion: "Trabajo QA", cantidad: 1, modalidad: "FIJO", precio_unitario_capturado: 116, modo_captura_precio: "INCLUYE_IVA", tasa_iva: 0.16, motivo: "Prueba" }] };
  const result = await repository.saveDraft(quoteId, revisionId, draft, actor);
  const rpc = calls.find((call) => call.sql.includes("cotizacion_guardar_borrador_flexible"));
  assert.ok(rpc);
  assert.equal(JSON.parse(rpc.params[4])[0].modo_captura_precio, "INCLUYE_IVA");
  assert.equal(result.version_borrador, 4);
});

test("acceptance and Hoja link execute through audited RPCs in one transaction", async () => {
  const { pool, calls } = createPool([
    { rows: [], rowCount: 0 },
    { rows: [], rowCount: 1 },
    { rows: [{ id: revisionId }], rowCount: 1 },
    { rows: [{ aceptacion_id: "f1e5122c-5983-4a50-959a-b29262ac0bd4" }], rowCount: 1 },
    { rows: [], rowCount: 0 },
  ]);
  const repository = new CatalogoCotizacionesRepository(pool);
  const result = await repository.acceptQuote(quoteId, revisionId, { documento_corto_id: sheetId }, actor);
  const rpcCalls = calls.filter((call) => call.sql.includes("cotizacion_aceptar(") || call.sql.includes("cotizacion_aceptacion_vincular_hoja"));
  assert.equal(rpcCalls.length, 2);
  assert.match(rpcCalls[0].sql, /cotizacion_aceptar\(/);
  assert.match(rpcCalls[1].sql, /cotizacion_aceptacion_vincular_hoja/);
  assert.equal(calls.at(-1).sql, "COMMIT");
  assert.ok(result.aceptacion_id);
});

test("sheet quote lookup separates existing links and vehicle-compatible unlinked quotes", async () => {
  const accepted = { id: quoteId, folio_formateado: "COT-000123", estado: "ACEPTADA", destinatario_nombre: "Prospecto", total_bruto: "100.00", vinculo_tipo: "aceptacion", aceptacion_id: revisionId };
  const candidate = { id: revisionId, folio_formateado: "COT-000124", estado: "EMITIDA", destinatario_nombre: "Otro prospecto", puede_vincularse: true, vinculo_tipo: "cotizacion" };
  const acceptedCandidate = { id: "f1e5122c-5983-4a50-959a-b29262ac0bd4", folio_formateado: "COT-000125", estado: "ACEPTADA", destinatario_nombre: "Tercer prospecto", puede_vincularse: true, vinculo_tipo: "aceptacion", aceptacion_id: "a1e5122c-5983-4a50-959a-b29262ac0bd4" };
  const { pool, calls } = createPool([
    { rows: [{ id: sheetId, unidad_id: quoteId, folio_fisico: "HI-1", numero_serie: "SERIE" }] },
    { rows: [accepted] }, { rows: [candidate, acceptedCandidate] }, { rows: [{ total: "1" }] },
  ]);
  const result = await new CatalogoCotizacionesRepository(pool).listSheetQuotes(sheetId);
  assert.equal(result.hoja.numero_serie, "SERIE");
  assert.equal(result.relacionadas[0].vinculo_tipo, "aceptacion");
  assert.equal(result.elegibles[0].puede_vincularse, true);
  assert.equal(result.elegibles[1].estado, "ACEPTADA");
  assert.equal(result.elegibles[1].puede_vincularse, true);
  assert.match(calls[1].sql, /SELECT related\./);
  assert.match(calls[1].sql, /q\.folio AS orden_folio/);
  assert.match(calls[1].sql, /ORDER BY related\.numero_revision DESC,related\.orden_folio DESC/);
  assert.match(calls[2].sql, /q\.unidad_id IS NULL OR q\.unidad_id=\$2/);
  assert.match(calls[2].sql, /documento_corto_id IS NULL/);
  assert.match(calls[2].sql, /a\.documento_corto_id IS NULL/);
  assert.doesNotMatch(calls[2].sql, /(?:q\.|a\.|d\.)cliente_id\s*=/);
});

test("unit commercial history includes all quote revisions but excludes synthetic QA rows", async () => {
  const row = { id: quoteId, folio_formateado: "COT-000123", revision_id: revisionId, numero_revision: 2, estado: "ACEPTADA", destinatario_nombre: "Prospecto" };
  const { pool, calls } = createPool([
    { rows: [{ numero_serie: "SERIE-1", marca: null, modelo: null, anio: null }] },
    { rows: [{ total: "1" }] }, { rows: [{ id: quoteId }] },
    { rows: [row] }, { rows: [{ id: revisionId, numero_revision: 2, estado: "ACEPTADA" }] }, { rows: [{ id: "concept-1", revision_id: revisionId, descripcion_snapshot: "Reparación", tipo: "REPARACION", importe_bruto: "10.00" }] }, { rows: [] },
  ]);
  const result = await new CatalogoCotizacionesRepository(pool).getUnitCommercialHistory(quoteId, { limit: 20, offset: 0 });
  assert.equal(result.unidad.numero_serie, "SERIE-1");
  assert.equal(result.data[0].conceptos[0].descripcion_snapshot, "Reparación");
  assert.match(calls[1].sql, /QA F9\.7\.3/);
  assert.match(calls[1].sql, /cotizacion_aceptaciones/);
});

test("quote list binds state as a SQL parameter and keeps search, count and pagination indexes aligned", async () => {
  const { pool, calls } = createPool([
    { rows: [{ total: "31" }] }, { rows: [{ id: quoteId }], rowCount: 1 },
    { rows: [{ total: "7" }] }, { rows: [{ id: revisionId }], rowCount: 1 },
  ]);
  const repository = new CatalogoCotizacionesRepository(pool);
  const stateOnly = await repository.listQuotes({ q: null, estado: "BORRADOR", limit: 25, offset: 0 });
  const combined = await repository.listQuotes({ q: "COT-", estado: "EMITIDA", limit: 10, offset: 20 });

  assert.equal(stateOnly.total, 31);
  assert.equal(stateOnly.data.length, 1);
  assert.match(calls[0].sql, /\)\s*=\s*\$1/);
  assert.deepEqual(calls[0].params, ["BORRADOR"]);
  assert.match(calls[1].sql, /\)\s*=\s*\$1[\s\S]*LIMIT \$2 OFFSET \$3/);
  assert.deepEqual(calls[1].params, ["BORRADOR", 25, 0]);

  assert.equal(combined.total, 7);
  assert.equal(combined.data.length, 1);
  assert.match(calls[2].sql, /position\(lower\(\$1\)/);
  assert.match(calls[2].sql, /'COT-'\|\|CASE WHEN length\(q\.folio::text\)/);
  assert.match(calls[2].sql, /\)\s*=\s*\$2/);
  assert.match(calls[3].sql, /position\(lower\(\$1\)/);
  assert.match(calls[3].sql, /'COT-'\|\|CASE WHEN length\(q\.folio::text\)/);
  assert.match(calls[3].sql, /\)\s*=\s*\$2[\s\S]*LIMIT \$3 OFFSET \$4/);
  assert.deepEqual(calls[3].params, ["COT-", "EMITIDA", 10, 20]);
});
