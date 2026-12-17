import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { canCancelQuote, canCreateQuoteRevision, cotizacionPuedeEmitirRevision, createCotizacionAndLoad, emitirRevisionCotizacion, formatCotizacionEstado, formatCotizacionMoney, getCotizacion, getCotizaciones, getCotizacionesHoja, getHistorialComercialUnidad, saveCotizacionDraft, shouldShowNoLinkedQuotes, trabajosCotizadosAutorizados, versionBorradorGuardada, type Cotizacion } from "./cotizaciones-flexibles.ts";

describe("Cotizaciones Flexibles frontend API", () => {
  it("expone solo conceptos de revisiones aceptadas vinculadas a la Hoja y sin datos monetarios", () => {
    const quotes = [{
      folio_formateado: "COT-000001",
      revisiones: [{ id: "r-accepted", numero_revision: 1, estado: "ACEPTADA" }, { id: "r-draft", numero_revision: 2, estado: "BORRADOR" }],
      aceptaciones: [{ revision_id: "r-accepted", documento_corto_id: "sheet-1" }, { revision_id: "r-draft", documento_corto_id: "sheet-1" }],
      conceptos: [
        { revision_id: "r-accepted", descripcion_snapshot: "Instalar estribo", cantidad: 1, modalidad: "FIJO", accion_alcance: "AUTORIZAR", motivo_ajuste: null },
        { revision_id: "r-draft", descripcion_snapshot: "Borrador pendiente", cantidad: 2, modalidad: "PIEZA", accion_alcance: "AUTORIZAR", motivo_ajuste: null },
      ],
    }] as unknown as Cotizacion[];
    const work = trabajosCotizadosAutorizados(quotes, "sheet-1");
    assert.deepEqual(work, [{ folioCotizacion: "COT-000001", revision: 1, descripcion: "Instalar estribo", cantidad: "1", modalidad: "FIJO", estado: "Autorizado" }]);
    assert.equal(JSON.stringify(work).includes("precio"), false);
  });
  it("oculta acciones no permitidas para cotizaciones aceptadas y conserva revisiones de emitidas", () => {
    assert.equal(canCreateQuoteRevision("ACEPTADA", false), false);
    assert.equal(canCancelQuote("ACEPTADA", false), false);
    assert.equal(canCreateQuoteRevision("EMITIDA", false), true);
    assert.equal(canCancelQuote("EMITIDA", false), true);
    assert.equal(canCancelQuote("CANCELADA", false), false);
    assert.equal(canCreateQuoteRevision("EMITIDA", true), false);
  });
  it("no presenta el estado vacío de cotizaciones cuando la consulta falló", () => {
    assert.equal(shouldShowNoLinkedQuotes(null, false, "No se pudo completar la operación."), false);
    assert.equal(shouldShowNoLinkedQuotes({ hoja: { folio_fisico: "HI-1", numero_serie: "SERIE" }, relacionadas: [], elegibles: [], orden_cerrada: false, total_relacionadas: 0 }, false, ""), true);
  });
  it("pasa filtros de listado y mantiene el wrapper paginado", async () => {
    let called = "";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      called = String(input);
      return new Response(JSON.stringify({ data: [{ id: "internal", folio_formateado: "COT-1" }], total: 1, limit: 25, offset: 0 }), { status: 200 });
    };
    try {
      const result = await getCotizaciones({ accessToken: "opaque-test-token", q: "serie", estado: "ACEPTADA", limit: 25, offset: 0 });
      assert.equal(new URL(called, "http://local").pathname, "/backend-api/cotizaciones");
      assert.equal(new URL(called, "http://local").searchParams.get("estado"), "ACEPTADA");
      assert.equal(result.total, 1);
      assert.equal(result.data[0].folio_formateado, "COT-1");
    } finally { globalThis.fetch = originalFetch; }
  });

  it("consulta relaciones de Hoja e historial por unidad mediante las rutas autorizadas", async () => {
    const originalFetch = globalThis.fetch; const paths: string[] = [];
    globalThis.fetch = async (input) => {
      paths.push(String(input));
      const data = String(input).includes("historial-comercial")
        ? { unidad: { numero_serie: "SERIE" }, data: [], total: 0, limit: 50, offset: 0 }
        : { hoja: { folio_fisico: "HI-1", numero_serie: "SERIE" }, relacionadas: [], elegibles: [], orden_cerrada: false, total_relacionadas: 0 };
      return new Response(JSON.stringify({ data }), { status: 200 });
    };
    try {
      const sheet = await getCotizacionesHoja({ accessToken: "opaque-test-token", documentoId: "sheet-id" });
      const history = await getHistorialComercialUnidad({ accessToken: "opaque-test-token", unidadId: "unit-id" });
      assert.equal(sheet.hoja.folio_fisico, "HI-1");
      assert.equal(history.unidad.numero_serie, "SERIE");
      assert.ok(paths.some((path) => path.includes("/documentos-cortos/sheet-id/cotizaciones")));
      assert.ok(paths.some((path) => path.includes("/unidades/unit-id/historial-comercial")));
    } finally { globalThis.fetch = originalFetch; }
  });

  it("presenta estados y monedas de forma legible", () => {
    assert.equal(formatCotizacionEstado("ACEPTADA"), "Aceptada");
    assert.equal(formatCotizacionEstado("EMITIDA"), "Emitida");
    assert.match(formatCotizacionMoney("116.00"), /116/);
    assert.equal(formatCotizacionMoney(null), "—");
  });

  it("envía la configuración seleccionada sin modelo y la conserva en detalle", async () => {
    const originalFetch = globalThis.fetch; const calls: Array<{ path: string; body: unknown }> = [];
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input), "http://local").pathname;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === "/backend-api/cotizaciones") return new Response(JSON.stringify({ data: { id: "quote-1", cotizacion_id: "quote-1", revision_id: "revision-1", folio_formateado: "COT-TEST" } }), { status: 201 });
      return new Response(JSON.stringify({ data: { id: "quote-1", revision_id: "revision-1", revisiones: [{ id: "revision-1" }], conceptos: [], aceptaciones: [], modelo_catalogo_id: null, configuracion_id: "config-1" } }), { status: 200 });
    };
    try {
      const quote = await createCotizacionAndLoad({ accessToken: "opaque-test-token", payload: { cliente_id: null, unidad_id: null, modelo_catalogo_id: null, configuracion_id: "config-1", clave_idempotencia: "stable-key" } });
      assert.equal((calls[0].body as Record<string, unknown>).modelo_catalogo_id, null);
      assert.equal((calls[0].body as Record<string, unknown>).configuracion_id, "config-1");
      assert.equal(quote.configuracion_id, "config-1");
      assert.equal(quote.modelo_catalogo_id, null);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("deja seleccionar configuración sin modelo, muestra tarifa y advierte compatibilidad pendiente", async () => {
    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    const form = source.slice(source.indexOf("export function QuoteFormPage"), source.indexOf("export function QuoteDetailPage"));
    assert.match(form, /modelo_catalogo_id: modelId \|\| null, configuracion_id: configId \|\| null/);
    assert.doesNotMatch(form, /<select disabled=\{!modelId\}/);
    assert.match(form, /item\.tarifa_estado === "CON_PRECIO"/);
    assert.match(form, /Compatibilidad técnica pendiente: se validará al identificar el camión y antes de confirmar la fabricación/);
    assert.match(source, /quote\.configuracion_id && !quote\.modelo_catalogo_id/);
  });

  it("hidrata la respuesta parcial real de POST antes de exponer la cotización al formulario", async () => {
    const originalFetch = globalThis.fetch; const calls: Array<{ path: string; method: string }> = [];
    const detail = { id: "quote-1", revision_id: "revision-1", revisiones: [{ id: "revision-1", numero_revision: 1 }], conceptos: [], aceptaciones: [] };
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input), "http://local").pathname; const method = init?.method ?? "GET"; calls.push({ path, method });
      const data = method === "POST"
        ? { id: "quote-1", cotizacion_id: "quote-1", revision_id: "revision-1", folio_formateado: "COT-000081" }
        : { data: detail };
      return new Response(JSON.stringify(method === "POST" ? { data } : data), { status: method === "POST" ? 201 : 200 });
    };
    try {
      const result = await createCotizacionAndLoad({ accessToken: "opaque-test-token", payload: { clave_idempotencia: "stable-key" } });
      assert.equal(result.id, "quote-1");
      assert.deepEqual(result.revisiones, detail.revisiones);
      assert.deepEqual(result.conceptos, []);
      assert.deepEqual(result.aceptaciones, []);
      assert.deepEqual(calls, [
        { path: "/backend-api/cotizaciones", method: "POST" },
        { path: "/backend-api/cotizaciones/quote-1", method: "GET" },
      ]);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("rechaza un GET de detalle parcial en lugar de permitir fallos posteriores en revisiones/conceptos/aceptaciones", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ data: { id: "quote-1", revision_id: "revision-1" } }), { status: 200 });
    try {
      await assert.rejects(getCotizacion({ accessToken: "opaque-test-token", cotizacionId: "quote-1" }), /no contiene revisiones, conceptos y aceptaciones/i);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("guarda el borrador y, si se solicita, emite usando los identificadores de la revisión hidratada", async () => {
    const originalFetch = globalThis.fetch; const calls: Array<{ path: string; method: string; body: string; authorization: string | null }> = [];
    const detail = { id: "quote-1", revision_id: "revision-1", revisiones: [{ id: "revision-1", numero_revision: 1 }], conceptos: [], aceptaciones: [] };
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input), "http://local").pathname; const method = init?.method ?? "GET"; const body = String(init?.body ?? ""); const authorization = new Headers(init?.headers).get("Authorization"); calls.push({ path, method, body, authorization });
      if (method === "POST") return new Response(JSON.stringify({ data: { cotizacion_id: "quote-1", revision_id: "revision-1", folio_formateado: "COT-000081" } }), { status: 201 });
      if (method === "GET") return new Response(JSON.stringify({ data: detail }), { status: 200 });
      if (path.endsWith("/borrador")) return new Response(JSON.stringify({ data: { version_borrador: 2 } }), { status: 200 });
      return new Response(JSON.stringify({ data: { estado: "EMITIDA" } }), { status: 200 });
    };
    try {
      const quote = await createCotizacionAndLoad({ accessToken: "opaque-test-token", payload: { clave_idempotencia: "stable-key" } });
      const saved = await saveCotizacionDraft({ accessToken: "fresh-draft-token", cotizacionId: quote.id, revisionId: quote.revision_id, payload: { version_borrador: 1, trabajos: [], accesorios: [] } });
      await emitirRevisionCotizacion({ accessToken: "fresh-emission-token", cotizacionId: quote.id, revisionId: quote.revision_id, versionBorrador: Number(saved.version_borrador) });
      assert.equal(calls[2].path, "/backend-api/cotizaciones/quote-1/revisiones/revision-1/borrador");
      assert.equal(JSON.parse(calls[2].body).version_borrador, 1);
      assert.equal(calls[3].path, "/backend-api/cotizaciones/quote-1/revisiones/revision-1/emitir");
      assert.equal(JSON.parse(calls[3].body).version_borrador, 2);
      assert.equal(calls[2].authorization, "Bearer fresh-draft-token");
      assert.equal(calls[3].authorization, "Bearer fresh-emission-token");
    } finally { globalThis.fetch = originalFetch; }
  });

  it("emite directamente desde el detalle con la versión persistida, sin guardar ni navegar", async () => {
    const originalFetch = globalThis.fetch; const calls: Array<{ path: string; method: string; body: string }> = [];
    globalThis.fetch = async (input, init) => {
      calls.push({ path: new URL(String(input), "http://local").pathname, method: init?.method ?? "GET", body: String(init?.body ?? "") });
      return new Response(JSON.stringify({ data: { emitida_en: "2026-12-14T10:00:00.000Z" } }), { status: 200 });
    };
    try {
      await emitirRevisionCotizacion({ accessToken: "fresh-detail-token", cotizacionId: "quote-16", revisionId: "revision-1", versionBorrador: 3 });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].path, "/backend-api/cotizaciones/quote-16/revisiones/revision-1/emitir");
      assert.equal(calls[0].method, "POST");
      assert.equal(JSON.parse(calls[0].body).version_borrador, 3);
    } finally { globalThis.fetch = originalFetch; }
    const concepts = [{ revision_id: "rev-1" }];
    assert.equal(cotizacionPuedeEmitirRevision(concepts, "rev-1"), true);
    assert.equal(cotizacionPuedeEmitirRevision(concepts, "rev-2"), false);
    assert.equal(cotizacionPuedeEmitirRevision([], "rev-1"), false);
    assert.equal(versionBorradorGuardada("4"), 4);
    assert.throws(() => versionBorradorGuardada(undefined), /no devolvió la versión guardada/i);

    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    const detail = source.slice(source.indexOf("export function QuoteDetailPage"));
    assert.match(detail, /disabled=\{busy \|\| !hasCurrentConcepts\}/);
    assert.match(detail, /Agrega y guarda al menos un concepto antes de emitir/);
    assert.match(detail, /onClick=\{\(\) => void emitRevision\(\)\}/);
    const emitter = detail.slice(detail.indexOf("async function emitRevision"), detail.indexOf("async function createRevision"));
    assert.match(emitter, /revisionId: activeRevision\.id, versionBorrador: activeRevision\.version_borrador/);
    assert.match(emitter, /setQuote\(\(previous\)/);
    assert.match(emitter, /setNotice\("La revisión fue emitida\."\)/);
    assert.match(emitter, /getCotizacion\(/);
    assert.doesNotMatch(emitter, /router\.push|saveCotizacionDraft|cotizacionEditorEmitirHref/);
  });

  it("conserva la clave idempotente y reutiliza la cotización hidratada en reintentos del borrador", async () => {
    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    assert.match(source, /if \(!idempotency\.current\) idempotency\.current = crypto\.randomUUID\(\)/);
    assert.match(source, /if \(!activeQuote\)\s*\{[\s\S]*?createCotizacionAndLoad/);
    assert.match(source, /setQuote\(activeQuote\)/);
    assert.doesNotMatch(source, /as Cotizacion/);
  });

  it("obtiene una sesión vigente para cada operación de creación, borrador y emisión; reporta la etapa y HTTP", async () => {
    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    const save = source.slice(source.indexOf("const save = useCallback"), source.indexOf("function submit(event"));
    assert.match(save, /const createToken = await accessToken\(\)/);
    assert.match(save, /const draftToken = await accessToken\(\)/);
    assert.match(save, /const emissionToken = await accessToken\(\)/);
    assert.doesNotMatch(save, /accessToken:\s*token/);
    assert.match(save, /requestStage = "guardar el borrador"/);
    assert.match(save, /requestStage = "emitir la revisión"/);
    assert.match(save, /HTTP \$\{cause\.status\}/);
    assert.match(save, /if \(emit && !configId && readyWorks\.length === 0\)/);
  });

  it("mantiene el alcance de fabricación separado del panel comercial y sus importes", async () => {
    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    const panel = source.slice(source.indexOf("export function AuthorizedWorkPanel"), source.indexOf("export function UnitCommercialHistory"));
    assert.match(panel, /alcance_autorizado_actual/);
    assert.match(panel, /alcance_pendiente_confirmar/);
    assert.match(panel, /sin precios ni datos del destinatario/i);
    assert.doesNotMatch(panel, /total_bruto|precio_unitario|tasa_iva|destinatario_nombre/);
  });

  it("limpia filas y contador al cambiar filtros y al iniciar solicitudes para no presentar resultados obsoletos", async () => {
    const source = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    const listing = source.slice(source.indexOf("export function QuoteHistoryPage"), source.indexOf("export function QuoteFormPage"));
    assert.match(listing, /setLoading\(true\); setError\(""\); setRows\(\[\]\); setTotal\(0\)/);
    assert.match(listing, /setStatus\(e\.currentTarget\.value\); setOffset\(0\); setRows\(\[\]\); setTotal\(0\)/);
    assert.match(listing, /setQuery\(e\.currentTarget\.value\); setOffset\(0\); setRows\(\[\]\); setTotal\(0\)/);
  });
});
