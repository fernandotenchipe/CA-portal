import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFabricationDailyDigest,
  createFabricationDailyEmailContent,
  FabricationDailyDigestService,
  renderFabricationDailyDigestHtml,
  renderFabricationDailyNoChangesPreviewHtml,
  renderFabricationDailyDigestText,
} from "../dist/modules/notificaciones/fabricacion-daily.js";
import { readFabricationDailyConfig } from "../dist/modules/notificaciones/fabricacion-daily-config.js";
import { createFabricationMailPreview } from "../dist/modules/notificaciones/fabricacion-mail-transport.js";
import { FabricationMailRejectedError as TransportRejectedError, FabricationMailUncertainError } from "../dist/modules/notificaciones/fabricacion-mail-transport.js";
import { ResendFabricationMailTransport, createFabricationDailyTransport, resendIdempotencyWindowMs } from "../dist/modules/notificaciones/resend-mail-transport.js";
import { FabricationDailyRepository } from "../dist/modules/notificaciones/fabricacion-daily-repository.js";
import { FabricationDailyWorker, FabricationMailRejectedError } from "../dist/modules/notificaciones/fabricacion-daily-worker.js";

const window = {
  from: new Date("2026-12-06T01:00:00.000Z"),
  until: new Date("2026-12-07T01:00:00.000Z"),
  eligibleSince: new Date("2026-12-01T00:00:00.000Z"),
};
const version = (numero_version, creada_en, especificaciones, archivos = []) => ({
  id: `version-${numero_version}`, numero_version, creada_en, especificaciones, archivos,
});
const row = (folio, current, previous, overrides = {}) => ({
  folio_fabricacion: folio,
  folio_hoja_trabajo: `HT-${folio}`,
  numero_serie: `SERIE-${folio}`,
  responsable_nombre: "Responsable QA",
  version_actual: current,
  version_anterior: previous,
  ...overrides,
});

describe("resumen diario de fabricación", () => {
  it("produce cero órdenes/versiones/modificaciones sin emitir contenido de cambios", () => {
    const digest = buildFabricationDailyDigest([], window);
    assert.deepEqual([digest.orderCount, digest.versionCount, digest.modificationCount], [0, 0, 0]);
    assert.match(renderFabricationDailyDigestText(digest), /no hay modificaciones/u);
    assert.equal(createFabricationDailyEmailContent(digest), null);
    assert.match(renderFabricationDailyNoChangesPreviewHtml(digest), /no hay modificaciones confirmadas/u);
  });

  it("excluye V1 y conserva cada cambio confirmado V2+ agrupado cronológicamente", () => {
    const specs1 = { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 10, ancho_pies: 8, alto_metros: 2 } };
    const specs2 = { ...specs1, dimensiones: { ...specs1.dimensiones, largo_pies: 12 }, componentes: { banderolas: "incluido" } };
    const specs3 = { ...specs2, observaciones: "Revisar ajuste final" };
    const digest = buildFabricationDailyDigest([
      row("0007", version(1, "2026-12-06T18:00:00.000Z", {}), null),
      row("0007", version(3, "2026-12-06T22:00:00.000Z", specs3), version(2, "2026-12-06T20:00:00.000Z", specs2)),
      row("0007", version(2, "2026-12-06T20:00:00.000Z", specs2), version(1, "2026-12-06T18:00:00.000Z", specs1)),
      row("0008", version(2, "2026-12-06T21:00:00.000Z", specs2), version(1, "2026-12-06T18:00:00.000Z", specs1)),
    ], window);
    assert.deepEqual([digest.orderCount, digest.versionCount], [2, 3]);
    assert.deepEqual(digest.orders[0]?.versions.map((item) => item.currentVersion), [2, 3]);
    assert.ok(digest.modificationCount >= 4);
    assert.deepEqual(digest.orders.map((item) => item.folioFabricacion), ["0007", "0008"]);
    assert.ok(digest.orders[0]?.versions[0]?.diff.changes.some((change) => change.label === "Largo exterior"));
    assert.ok(digest.orders[0]?.versions[0]?.diff.changes.some((change) => change.label === "Banderolas"));
    assert.ok(digest.orders[0]?.versions[1]?.diff.changes.some((change) => change.label === "Observaciones"));
  });

  it("mantiene registro de archivos agregados/retirados sin revelar rutas ni UUID en el correo", () => {
    const prior = version(1, "2026-12-06T18:00:00.000Z", {}, [{ id: "file-uuid-old", nombre_archivo: "plano-v1.pdf", categoria: "plano" }]);
    const current = version(2, "2026-12-06T20:00:00.000Z", {}, [{ id: "file-uuid-new", nombre_archivo: "plano-v2.pdf", categoria: "plano" }]);
    const digest = buildFabricationDailyDigest([row("0010", current, prior)], window);
    const text = renderFabricationDailyDigestText(digest);
    assert.match(text, /Archivo técnico/u);
    assert.doesNotMatch(text, /plano-v1|plano-v2/u);
    assert.doesNotMatch(text, /file-uuid|ruta_storage|https?:\/\//u);
    assert.doesNotMatch(renderFabricationDailyDigestHtml(digest), /plano-v1|plano-v2|file-uuid/u);
  });

  it("escapa observaciones libres para HTML y mantiene versión/actor sin identificadores", () => {
    const prior = version(1, "2026-12-06T18:00:00.000Z", { observaciones: "normal" });
    const current = version(2, "2026-12-06T20:00:00.000Z", { observaciones: "<script>alert('x')</script>" });
    const digest = buildFabricationDailyDigest([row("0011", current, prior, { responsable_nombre: "Operador & Taller" })], window);
    const html = renderFabricationDailyDigestHtml(digest);
    assert.ok(html.includes("Contenido nuevo omitido por privacidad"));
    assert.ok(html.includes("Operador &amp; Taller"));
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("version-2"));
    assert.ok(!html.includes("&lt;script&gt;"));
    assert.match(html, /V1 → V2/u);
    assert.doesNotMatch(html, /alert\('x'\)|normal/u);
  });

  it("renderiza correo compatible con tablas e inline styles, con datos de orden, versión y valores seguros", () => {
    const specs1 = { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 10, ancho_pies: 8, alto_metros: 2 }, componentes: { banderolas: "pendiente" } };
    const specs2 = { ...specs1, dimensiones: { ...specs1.dimensiones, largo_pies: 12 }, componentes: { banderolas: "incluido" }, observaciones: "No publicar este texto confidencial" };
    const digest = buildFabricationDailyDigest([row("OF-0042", version(2, "2026-12-06T20:00:00.000Z", specs2), version(1, "2026-12-06T18:00:00.000Z", specs1), {
      folio_hoja_trabajo: "HT-0190", numero_serie: "SERIE-SINTETICA-0042", responsable_nombre: "Responsable Sintético",
    })], window);
    const content = createFabricationDailyEmailContent(digest);
    assert.ok(content);
    assert.match(content.html, /CARROCERÍAS AGUIRRE/u);
    assert.match(content.html, /Resumen diario de modificaciones de fabricación/u);
    assert.match(content.html, /1 orden modificada/u);
    assert.match(content.html, /1 versión confirmada/u);
    assert.match(content.html, /3 modificaciones realizadas/u);
    assert.match(content.html, /OF-0042/u);
    assert.match(content.html, /HT-0190/u);
    assert.match(content.html, /SERIE-SINTETICA-0042/u);
    assert.match(content.html, /Plataforma/u);
    assert.match(content.html, /Responsable Sintético/u);
    assert.match(content.html, /12 pies/u);
    assert.match(content.html, /Estado: Pendiente/u);
    assert.match(content.html, /Estado: Incluido/u);
    assert.match(content.html, /border-collapse:collapse/u);
    assert.match(content.html, /@media only screen and \(max-width:600px\)/u);
    assert.doesNotMatch(content.html, /No publicar este texto confidencial|version-2|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b|\{"tipo_carroceria"/iu);
    assert.doesNotMatch(content.text, /No publicar este texto confidencial|version-2/u);
  });

  it("distingue agregado, retirado y modificado con los colores aprobados y no filtra UUID como dato visible", () => {
    const prior = { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 10 }, componentes: { banderolas: "incluido", piso_con_omega: "pendiente" } };
    const current = { ...prior, dimensiones: { largo_pies: 11 }, componentes: { banderolas: "pendiente", piso_con_omega: "incluido" } };
    const digest = buildFabricationDailyDigest([row("0007", version(2, "2026-12-06T20:00:00.000Z", current), version(1, "2026-12-06T18:00:00.000Z", prior), {
      folio_hoja_trabajo: "123e4567-e89b-12d3-a456-426614174000",
      numero_serie: "123e4567-e89b-12d3-a456-426614174000",
      responsable_nombre: "123e4567-e89b-12d3-a456-426614174000",
    })], window);
    const html = createFabricationDailyEmailContent(digest)?.html ?? "";
    assert.match(html, /#edf7f0/u);
    assert.match(html, /#fbefee/u);
    assert.match(html, /#fff6e7/u);
    assert.match(html, /Banderolas/u);
    assert.match(html, /Piso con Omega/u);
    assert.match(html, /No disponible|Usuario responsable no disponible/u);
    assert.doesNotMatch(html, /123e4567-e89b-12d3-a456-426614174000/u);
  });

  it("reporta V2 sin predecessor como comparación no disponible y rechaza duplicados", () => {
    const current = version(2, "2026-12-06T20:00:00.000Z", {});
    const digest = buildFabricationDailyDigest([row("0012", current, null)], window);
    assert.equal(digest.orders[0]?.versions[0]?.comparisonAvailable, false);
    assert.throws(() => buildFabricationDailyDigest([row("0012", current, null), row("0012", current, null)], window), /duplicada/u);
  });

  it("consulta el preview sin requerir el ledger y permite filtrar versiones ya asignadas", async () => {
    const calls = [];
    const repo = new FabricationDailyRepository({ async query(sql, params) { calls.push([sql, params]); return { rows: [] }; } });
    assert.deepEqual(await repo.listConfirmedChanges(window), []);
    assert.deepEqual(await repo.listConfirmedChanges(window, { onlyUnassigned: true }), []);
    assert.match(calls[0][0], /v\.numero_version>=2/u);
    assert.match(calls[0][0], /v\.creada_en < \$2::timestamptz/u);
    assert.match(calls[0][0], /EXISTS \(SELECT 1 FROM public\.confirmaciones_fabricacion/u);
    assert.doesNotMatch(calls[0][0], /notificaciones_fabricacion_lote_versiones/u);
    assert.match(calls[1][0], /notificaciones_fabricacion_lote_versiones/u);
    assert.doesNotMatch(calls[0][0], /especificaciones_borrador|clientes|correo|ruta_storage/u);
    assert.deepEqual(calls[0][1], [window.eligibleSince.toISOString(), window.until.toISOString()]);
    await assert.rejects(repo.listConfirmedChanges({ ...window, until: window.from }), RangeError);
  });

  it("mantiene notificaciones apagadas y simulación segura por defecto", () => {
    const config = readFabricationDailyConfig({});
    assert.equal(config.enabled, false);
    assert.equal(config.simulateOnly, true);
    assert.equal(config.provider, "none");
    assert.equal(config.providerApiKey, null);
    assert.deepEqual(config.recipients, []);
    assert.deepEqual([config.maxAttempts, config.retryBaseSeconds, config.retryMaxSeconds, config.leaseSeconds], [5, 60, 3600, 300]);
    assert.throws(() => readFabricationDailyConfig({ FABRICATION_DAILY_MAX_ATTEMPTS: "21" }), /entero/u);
    assert.throws(() => readFabricationDailyConfig({ FABRICATION_DAILY_RETRY_MAX_SECONDS: "10", FABRICATION_DAILY_RETRY_BASE_SECONDS: "60" }), /entero/u);
  });

  it("preview de simulación no llama RPC de reserva ni escribe", async () => {
    const called = [];
    const config = { ...readFabricationDailyConfig({ FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true", FABRICATION_DAILY_ELIGIBLE_SINCE: "2026-12-01T00:00:00Z" }),
      eligibleSince: new Date("2026-12-01T00:00:00Z") };
    const repository = {
      async listConfirmedChanges() { called.push("read"); return []; },
      async reserveNextBatch() { called.push("reserve"); throw new Error("no debe reservar"); },
    };
    const worker = new FabricationDailyWorker({ config, repository, now: () => new Date("2026-12-08T02:00:00Z") });
    const result = await worker.runOnce();
    assert.equal(result.status, "simulation");
    assert.deepEqual(called, ["read"]);
  });

  it("sin cambios no inicia un intento ni llama al transporte", async () => {
    const calls = [];
    const config = { ...readFabricationDailyConfig({ FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true", FABRICATION_DAILY_SIMULATE_ONLY: "false",
      FABRICATION_DAILY_PROVIDER: "resend", FABRICATION_DAILY_PROVIDER_API_KEY: "configured", FABRICATION_DAILY_FROM: "noreply@example.test",
      FABRICATION_DAILY_TO: "qa@example.test", FABRICATION_DAILY_ELIGIBLE_SINCE: "2026-12-01T00:00:00Z" }),
      eligibleSince: new Date("2026-12-01T00:00:00Z") };
    const repository = { async reserveNextBatch(input) { calls.push(input); return { estado: "sin_cambios", reservado: false, fecha_corte_local: "2026-12-07" }; } };
    const worker = new FabricationDailyWorker({ config, repository,
      transport: { async send() { throw new Error("no debe enviar"); } }, now: () => new Date("2026-12-08T02:00:00Z") });
    const result = await worker.runOnce();
    assert.deepEqual(result, { status: "no_changes", batchDate: "2026-12-07" });
    assert.equal(calls.length, 1);
  });

  it("envía tras aceptación y reusa la clave idempotente del lote", async () => {
    const calls = [];
    const eligibleSince = new Date("2026-12-01T00:00:00Z");
    const specs = { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 10, ancho_pies: 8, alto_metros: 2 } };
    const repository = {
      async reserveNextBatch() { return { lote_id: "batch", fecha_corte_local: "2026-12-07", estado: "procesando", reservado: true,
        clave_idempotencia: "stable-key", periodo_desde: new Date("2026-12-07T01:00:00Z"), periodo_hasta: new Date("2026-12-08T01:00:00Z"), total_ordenes: 1, total_versiones: 1 }; },
      async listBatchChanges() { return [row("1", version(2, "2026-12-07T18:00:00Z", { ...specs, dimensiones: { ...specs.dimensiones, largo_pies: 11 } }), version(1, "2026-12-06T18:00:00Z", specs))]; },
      async recordBatchSummary() { calls.push("summary"); },
      async startBatchAttempt() { calls.push("attempt"); return { intento_id: "attempt", numero_intento: 1, clave_idempotencia: "stable-key" }; },
      async finishBatchAttempt(value) { calls.push(value.result); },
    };
    const config = { ...readFabricationDailyConfig({ FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true", FABRICATION_DAILY_SIMULATE_ONLY: "false",
      FABRICATION_DAILY_PROVIDER: "resend", FABRICATION_DAILY_PROVIDER_API_KEY: "configured", FABRICATION_DAILY_FROM: "noreply@example.test",
      FABRICATION_DAILY_TO: "qa@example.test" }), eligibleSince };
    const worker = new FabricationDailyWorker({ config, repository,
      transport: { async send(message) { calls.push(message.idempotencyKey); return { accepted: true, providerMessageId: "provider-accepted" }; } },
      now: () => new Date("2026-12-08T02:00:00Z") });
    const result = await worker.runOnce();
    assert.equal(result.status, "accepted");
    assert.equal(result.delivery, "unconfirmed");
    assert.deepEqual(calls, ["summary", "attempt", "stable-key", "enviado"]);
  });

  it("clasifica rechazo explícito como reintentable e incertidumbre como no reintentable", async () => {
    const makeRepo = () => ({
      async reserveNextBatch() { return { lote_id: "batch", fecha_corte_local: "2026-12-07", estado: "procesando", reservado: true,
        clave_idempotencia: "stable", periodo_desde: new Date("2026-12-07T01:00Z"), periodo_hasta: new Date("2026-12-08T01:00Z"), total_ordenes: 1, total_versiones: 1 }; },
      async listBatchChanges() { return [row("1", version(2, "2026-12-07T18:00Z", { dimensiones: { largo_pies: 11 } }), version(1, "2026-12-06T18:00Z", { dimensiones: { largo_pies: 10 } }))]; },
      async recordBatchSummary() {}, async startBatchAttempt() { return { intento_id: "attempt", numero_intento: 1, clave_idempotencia: "stable" }; },
      async finishBatchAttempt(value) { this.lastResult = value.result; },
    });
    const config = { ...readFabricationDailyConfig({ FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true", FABRICATION_DAILY_SIMULATE_ONLY: "false",
      FABRICATION_DAILY_PROVIDER: "resend", FABRICATION_DAILY_PROVIDER_API_KEY: "configured", FABRICATION_DAILY_FROM: "noreply@example.test",
      FABRICATION_DAILY_TO: "qa@example.test" }), eligibleSince: new Date("2026-12-01T00:00Z") };
    const rejectedRepo = makeRepo();
    const rejected = await new FabricationDailyWorker({ config, repository: rejectedRepo,
      transport: { async send() { throw new FabricationMailRejectedError("rate_limited"); } }, now: () => new Date("2026-12-08T02:00Z") }).runOnce();
    assert.equal(rejected.status, "failed");
    assert.equal(rejectedRepo.lastResult, "fallido");
    const uncertainRepo = makeRepo();
    const uncertain = await new FabricationDailyWorker({ config, repository: uncertainRepo,
      transport: { async send() { throw new Error("socket timeout"); } }, now: () => new Date("2026-12-08T02:00Z") }).runOnce();
    assert.equal(uncertain.status, "uncertain");
    assert.equal(uncertainRepo.lastResult, "resultado_incierto");
  });

  it("expone preview de lectura que delega una consulta y no transporta correo", async () => {
    let reads = 0;
    const service = new FabricationDailyDigestService({
      async listConfirmedChanges(requestedWindow) { reads += 1; assert.equal(requestedWindow, window); return []; },
    });
    const digest = await service.preview(window);
    assert.equal(reads, 1);
    assert.equal(digest.versionCount, 0);
    assert.equal(digest.timeZone, "America/Monterrey");
  });

  it("impide configuración incompleta de envío real y genera preview sin destinatarios ni envío", () => {
    assert.throws(() => readFabricationDailyConfig({
      FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true",
      FABRICATION_DAILY_SIMULATE_ONLY: "false",
      FABRICATION_DAILY_PROVIDER: "future-provider",
    }), /requiere remitente/u);
    const preview = createFabricationMailPreview({ subject: "Preview sintético", html: "<p>QA</p>", text: "QA" });
    assert.deepEqual(preview, { mode: "simulacion", subject: "Preview sintético", html: "<p>QA</p>", text: "QA" });
    assert.equal(Object.hasOwn(preview, "recipients"), false);
  });

  it("adapta una aceptación simulada, conserva clave idempotente y oculta destinatarios con BCC", async () => {
    const requests = [];
    const transport = new ResendFabricationMailTransport({ apiKey: "re_test_secret", fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ id: "resend-message-123" }), { status: 200, headers: { "content-type": "application/json" } });
    } });
    const message = { from: "avisos@example.test", recipients: ["uno@example.test", "dos@example.test", "uno@example.test"],
      subject: "Digest", html: "<p>safe</p>", text: "safe", idempotencyKey: "stable-batch-key" };
    assert.deepEqual(await transport.send(message), { accepted: true, providerMessageId: "resend-message-123" });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    assert.equal(requests[0].init.headers.Authorization, "Bearer re_test_secret");
    assert.equal(requests[0].init.headers["Idempotency-Key"], "stable-batch-key");
    const body = JSON.parse(requests[0].init.body);
    assert.deepEqual(body.to, ["uno@example.test"]);
    assert.deepEqual(body.bcc, ["dos@example.test"]);
    assert.equal(body.html, "<p>safe</p>");
    await transport.send(message); // retry simulado del mismo envío lógico
    assert.equal(requests.length, 2);
    assert.equal(requests[1].init.headers["Idempotency-Key"], requests[0].init.headers["Idempotency-Key"]);
    assert.equal(requests[1].init.body, requests[0].init.body);
    assert.equal(resendIdempotencyWindowMs, 24 * 60 * 60 * 1000);
  });

  it("clasifica credenciales inválidas y errores permanentes sin filtrar detalles del proveedor", async () => {
    const sensitive = "credential-or-recipient-must-not-leak";
    const transport = new ResendFabricationMailTransport({ apiKey: "re_secret", fetchImpl: async () =>
      new Response(JSON.stringify({ name: "invalid_api_key", message: sensitive }), { status: 401 }) });
    await assert.rejects(transport.send({ from: "a@example.test", recipients: ["b@example.test"], subject: "x", html: "x", text: "x", idempotencyKey: "k" }),
      (error) => error instanceof TransportRejectedError && error.category === "permanent" && error.safeCode === "resend_auth_rejected"
        && !error.message.includes(sensitive) && !error.message.includes("re_secret"));
    for (const status of [400, 403, 422]) {
      const malformed = new ResendFabricationMailTransport({ apiKey: "re_secret", fetchImpl: async () => new Response("{}", { status }) });
      await assert.rejects(malformed.send({ from: "a@example.test", recipients: ["b@example.test"], subject: "x", html: "x", text: "x", idempotencyKey: "k" }),
        (error) => error instanceof TransportRejectedError && error.category === "permanent");
    }
  });

  it("clasifica 429 como temporal y respeta Retry-After acotado", async () => {
    const transport = new ResendFabricationMailTransport({ apiKey: "re_test", fetchImpl: async () =>
      new Response(JSON.stringify({ message: "private provider detail" }), { status: 429, headers: { "retry-after": "75" } }) });
    await assert.rejects(transport.send({ from: "a@example.test", recipients: ["b@example.test"], subject: "x", html: "x", text: "x", idempotencyKey: "k" }),
      (error) => error instanceof TransportRejectedError && error.category === "temporary" && error.retryAfterSeconds === 75
        && !error.message.includes("private provider detail"));
  });

  it("trata conflicto concurrente, 5xx, timeout y aceptación sin ID como inciertos", async () => {
    const message = { from: "a@example.test", recipients: ["b@example.test"], subject: "x", html: "x", text: "x", idempotencyKey: "stable" };
    for (const status of [408, 409, 500, 503]) {
      const transport = new ResendFabricationMailTransport({ apiKey: "re_test", fetchImpl: async () => new Response("{}", { status }) });
      await assert.rejects(transport.send(message), (error) => error instanceof FabricationMailUncertainError);
    }
    const timeoutTransport = new ResendFabricationMailTransport({ apiKey: "re_test", timeoutMs: 1, fetchImpl: async (_url, init) => {
      assert.ok(init.signal);
      const error = new Error("timeout"); error.name = "AbortError"; throw error;
    } });
    await assert.rejects(timeoutTransport.send(message), (error) => error instanceof FabricationMailUncertainError && error.safeCode === "resend_timeout");
    const noId = new ResendFabricationMailTransport({ apiKey: "re_test", fetchImpl: async () => new Response("{}", { status: 200 }) });
    await assert.rejects(noId.send(message), (error) => error instanceof FabricationMailUncertainError);
  });

  it("mantiene simulación sin transporte y valida límites antes de llamar al proveedor", async () => {
    const config = readFabricationDailyConfig({});
    assert.equal(createFabricationDailyTransport(config), null);
    let calls = 0;
    const transport = new ResendFabricationMailTransport({ apiKey: "re_test", fetchImpl: async () => { calls += 1; return new Response("{}", { status: 200 }); } });
    await assert.rejects(transport.send({ from: "a@example.test", recipients: Array.from({ length: 51 }, (_, i) => `u${i}@example.test`),
      subject: "x", html: "x", text: "x", idempotencyKey: "k" }), /destinatarios/u);
    assert.equal(calls, 0);
  });

  it("no reintenta lotes inciertos después de la ventana de 24 horas de Resend", async () => {
    let sends = 0;
    const config = { ...readFabricationDailyConfig({ FABRICATION_DAILY_NOTIFICATIONS_ENABLED: "true", FABRICATION_DAILY_SIMULATE_ONLY: "false",
      FABRICATION_DAILY_PROVIDER: "resend", FABRICATION_DAILY_PROVIDER_API_KEY: "re_test", FABRICATION_DAILY_FROM: "a@example.test",
      FABRICATION_DAILY_TO: "b@example.test", FABRICATION_DAILY_ELIGIBLE_SINCE: "2026-12-01T00:00:00Z" }),
      eligibleSince: new Date("2026-12-01T00:00:00Z") };
    const repository = { async reserveNextBatch() { return { estado: "resultado_incierto", reservado: false,
      fecha_corte_local: "2026-12-06", total_versiones: 2 }; } };
    const result = await new FabricationDailyWorker({ config, repository,
      transport: { async send() { sends += 1; return { accepted: true, providerMessageId: "unexpected" }; } },
      now: () => new Date("2026-12-08T02:00:00Z") }).runOnce();
    assert.equal(result.status, "uncertain");
    assert.equal(sends, 0);
  });
});
