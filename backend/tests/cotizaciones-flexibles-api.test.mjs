import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../dist/app.js";

const user = {
  id: "b0d673b0-c76b-4ca1-96c2-b053fce62eca",
  nombre: "Ventas QA",
  rol: { codigo: "VENTAS", nombre: "Ventas" },
  permisos: ["cotizaciones.consultar", "cotizaciones.crear", "cotizaciones.editar_borrador", "cotizaciones.emitir_revision", "cotizaciones.aceptar", "cotizaciones.rechazar", "cotizaciones.cancelar", "documentos_cortos.consultar", "unidades.consultar"],
};
const quoteId = "e1e96de7-4821-4527-9ff8-6776793a91db";
const sheetId = "c19c8143-d70a-4f2b-a07b-fb7a4b7bb021";

async function withApp(app, callback) {
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const port = app.address().port;
  try { await callback(`http://127.0.0.1:${port}`); }
  finally { await new Promise((resolve, reject) => app.close((error) => error ? reject(error) : resolve())); }
}

async function request(url, method, body) {
  return fetch(url, { method, headers: { authorization: "Bearer valid", "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

test("flexible quote HTTP endpoints accept prospect-only payload and route sheet linking", async () => {
  const calls = [];
  const commercial = {
    async createQuote(input, actor) { calls.push(["create", input, actor.id]); return { cotizacion_id: quoteId, folio_formateado: "COT-000001" }; },
    async listEligibleSheets(filters) { calls.push(["eligible", filters]); return { data: [{ documento_corto_id: sheetId }], total: 1 }; },
    async linkQuoteToSheet(id, input, actor) { calls.push(["link", id, input, actor.id]); return { cotizacion_id: id, documento_corto_id: input.documento_corto_id }; },
  };
  const auth = { async authenticate(token) { return token === "valid" ? { status: "authenticated", user } : { status: "invalid_token" }; } };
  const app = createApp(auth, { comercial: commercial });
  await withApp(app, async (base) => {
    const created = await request(`${base}/api/cotizaciones`, "POST", { vigencia_dias: 30, clave_idempotencia: quoteId, destinatario_nombre: "Prospecto sintético" });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).data.cotizacion_id, quoteId);
    const eligible = await request(`${base}/api/cotizaciones/hojas-elegibles?unidad_id=${sheetId}`, "GET");
    assert.equal(eligible.status, 200);
    assert.equal((await eligible.json()).data[0].documento_corto_id, sheetId);
    const linked = await request(`${base}/api/cotizaciones/${quoteId}/vincular-hoja`, "POST", { documento_corto_id: sheetId });
    assert.equal(linked.status, 200);
    assert.deepEqual(calls.map((call) => call[0]), ["create", "eligible", "link"]);
    assert.equal(calls[0][1].cliente_id, undefined);
  });
});

test("flexible quote routes retain permission enforcement", async () => {
  const auth = { async authenticate() { return { status: "authenticated", user: { ...user, permisos: ["cotizaciones.consultar"] } }; } };
  const commercial = { async createQuote() { assert.fail("create must be blocked before dispatch"); } };
  const app = createApp(auth, { comercial: commercial });
  await withApp(app, async (base) => {
    const response = await request(`${base}/api/cotizaciones`, "POST", { destinatario_nombre: "Prospecto", vigencia_dias: 30, clave_idempotencia: quoteId });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "permission_denied");
  });
});

test("quote detail documents remain protected by commercial consultation permission", async () => {
  const revision = { id: sheetId, numero_revision: 1, estado: "EMITIDA", destinatario_nombre_snapshot: "Destinatario histórico", numero_serie_snapshot: null };
  const detail = { id: quoteId, folio_formateado: "COT-000158", revision_id: sheetId, estado: "EMITIDA", revisiones: [revision], conceptos: [], aceptaciones: [] };
  const permitted = createApp({ async authenticate() { return { status: "authenticated", user }; } }, { comercial: { async getQuote(id) { assert.equal(id, quoteId); return detail; } } });
  await withApp(permitted, async (base) => {
    const response = await request(`${base}/api/cotizaciones/${quoteId}`, "GET");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.revisiones[0].destinatario_nombre_snapshot, "Destinatario histórico");
  });
  const denied = createApp({ async authenticate() { return { status: "authenticated", user: { ...user, permisos: [] } }; } }, { comercial: { async getQuote() { assert.fail("GET must be blocked without consultation permission"); } } });
  await withApp(denied, async (base) => {
    const response = await request(`${base}/api/cotizaciones/${quoteId}`, "GET");
    assert.equal(response.status, 403);
  });
});

test("emission rejects an invalid bearer with HTTP 401 before reaching the protected operation", async () => {
  const auth = { async authenticate() { return { status: "invalid_token" }; } };
  const commercial = { async emitQuote() { assert.fail("an invalid token must never reach the emission repository"); } };
  const app = createApp(auth, { comercial: commercial });
  await withApp(app, async (base) => {
    const response = await fetch(`${base}/api/cotizaciones/${quoteId}/revisiones/${sheetId}/emitir`, {
      method: "POST", headers: { authorization: "Bearer expired-token", "content-type": "application/json" },
      body: JSON.stringify({ version_borrador: 2 }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Autenticación requerida." });
  });
});

test("Hoja and unit commercial history reads require existing quote consultation permission", async () => {
  const calls = [];
  const commercial = {
    async listSheetQuotes(id) { calls.push(["sheet", id]); return { hoja: { folio_fisico: "HI-1", numero_serie: "SERIE" }, relacionadas: [], elegibles: [], orden_cerrada: false, total_relacionadas: 0 }; },
    async getUnitCommercialHistory(id, filters) { calls.push(["unit", id, filters]); return { unidad: { numero_serie: "SERIE" }, data: [], total: 0, ...filters }; },
  };
  const auth = { async authenticate() { return { status: "authenticated", user }; } };
  const app = createApp(auth, { comercial: commercial });
  await withApp(app, async (base) => {
    const sheet = await request(`${base}/api/documentos-cortos/${sheetId}/cotizaciones`, "GET");
    assert.equal(sheet.status, 200);
    assert.deepEqual((await sheet.json()).data.elegibles, []);
    const history = await request(`${base}/api/unidades/${sheetId}/historial-comercial?limit=20&offset=40`, "GET");
    assert.equal(history.status, 200);
    assert.equal((await history.json()).data.unidad.numero_serie, "SERIE");
    assert.deepEqual(calls.map(([name]) => name), ["sheet", "unit"]);
    assert.deepEqual(calls[1][2], { limit: 20, offset: 40 });
  });
});

test("commercial relationship reads are not granted by operational directory permissions alone", async () => {
  const auth = { async authenticate() { return { status: "authenticated", user: { ...user, permisos: ["documentos_cortos.consultar", "unidades.consultar"] } }; } };
  const commercial = { async listSheetQuotes() { assert.fail("must be blocked before commercial read"); }, async getUnitCommercialHistory() { assert.fail("must be blocked before commercial read"); } };
  const app = createApp(auth, { comercial: commercial });
  await withApp(app, async (base) => {
    for (const path of [`/api/documentos-cortos/${sheetId}/cotizaciones`, `/api/unidades/${sheetId}/historial-comercial`]) {
      const response = await request(`${base}${path}`, "GET");
      assert.equal(response.status, 403);
    }
  });
});
