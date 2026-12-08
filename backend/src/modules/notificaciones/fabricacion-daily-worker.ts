import { randomUUID } from "node:crypto";
import type { FabricationDailyConfig } from "./fabricacion-daily-config.js";
import type { FabricationDailyRepository, FabricationDailyWindow } from "./fabricacion-daily-repository.js";
import { buildFabricationDailyDigest, createFabricationDailyEmailContent } from "./fabricacion-daily.js";
import { FabricationMailRejectedError, FabricationMailUncertainError, type FabricationMailTransport } from "./fabricacion-mail-transport.js";

export type FabricationDailyRunResult =
  | { status: "disabled" | "simulation" | "before_cutoff" | "not_due" | "blocked"; preview?: ReturnType<typeof buildFabricationDailyDigest> }
  | { status: "no_changes"; batchDate: string }
  | { status: "busy" | "backoff" | "exhausted"; batchDate: string }
  | { status: "accepted"; delivery: "unconfirmed"; batchDate: string; versionCount: number; attempt: number }
  | { status: "failed"; failure: "temporary" | "permanent"; batchDate: string; attempt: number; retryAtMayBeScheduled: boolean }
  | { status: "uncertain"; batchDate: string; reason: "provider_outcome_unknown" };

export { FabricationMailRejectedError } from "./fabricacion-mail-transport.js";

function localParts(value: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

function localDateTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const shown = localParts(new Date(guess), timeZone);
    const [shownYear, shownMonth, shownDay] = shown.date.split("-").map(Number);
    const [shownHour, shownMinute] = shown.time.split(":").map(Number);
    const represented = Date.UTC(shownYear, shownMonth - 1, shownDay, shownHour, shownMinute);
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    guess += wanted - represented;
    if (wanted === represented) break;
  }
  return new Date(guess);
}

function retryDelaySeconds(attempt: number, base: number, max: number): number {
  return Math.min(max, base * (2 ** Math.min(20, Math.max(0, attempt - 1))));
}

/**
 * Worker invocable por un scheduler externo. No se programa automáticamente.
 * La simulación solo lee; el modo de entrega requiere configuración activa y un transporte inyectado.
 */
export class FabricationDailyWorker {
  constructor(private readonly dependencies: {
    config: FabricationDailyConfig;
    repository: Pick<FabricationDailyRepository,
      "listConfirmedChanges" | "reserveNextBatch" | "listBatchChanges" | "recordBatchSummary" | "startBatchAttempt" | "finishBatchAttempt">;
    transport?: FabricationMailTransport;
    now?: () => Date;
    workerId?: string;
  }) {}

  async runOnce(): Promise<FabricationDailyRunResult> {
    const { config, repository } = this.dependencies;
    if (!config.enabled) return { status: "disabled" };
    if (!config.eligibleSince) return { status: "blocked" };
    const now = (this.dependencies.now ?? (() => new Date()))();
    const local = localParts(now, config.timeZone);
    if (local.time < config.localTime) return { status: "before_cutoff" };
    const cutoff = localDateTimeToUtc(local.date, config.localTime, config.timeZone);
    const cutoffDate = local.date;
    const previewWindow: FabricationDailyWindow = {
      from: localDateTimeToUtc(new Date(Date.parse(`${cutoffDate}T12:00:00Z`) - 24 * 60 * 60_000).toISOString().slice(0, 10), config.localTime, config.timeZone),
      until: cutoff,
      eligibleSince: config.eligibleSince,
    };
    if (config.simulateOnly) {
      return { status: "simulation", preview: buildFabricationDailyDigest(await repository.listConfirmedChanges(previewWindow), previewWindow) };
    }
    if (!this.dependencies.transport || !config.from || !config.recipients.length || config.provider === "none" || !config.providerApiKey) {
      return { status: "blocked" };
    }

    const leaseId = randomUUID();
    const reservation = await repository.reserveNextBatch({
      cutoffDate, eligibleSince: config.eligibleSince, leaseId, leaseSeconds: config.leaseSeconds,
      maxAttempts: config.maxAttempts, worker: this.dependencies.workerId ?? "ca-portal-daily-worker",
    });
    if (!reservation) return { status: "not_due" };
    if (reservation.estado === "sin_cambios") return { status: "no_changes", batchDate: reservation.fecha_corte_local };
    if (reservation.estado === "resultado_incierto") return { status: "uncertain", batchDate: reservation.fecha_corte_local, reason: "provider_outcome_unknown" };
    if (!reservation.reservado) {
      if (reservation.estado === "procesando" || reservation.estado === "pendiente") return { status: "busy", batchDate: reservation.fecha_corte_local };
      if (reservation.estado === "fallido") {
        return { status: reservation.total_versiones === 0 ? "exhausted" : "backoff", batchDate: reservation.fecha_corte_local };
      }
      return { status: "blocked" };
    }

    const rows = await repository.listBatchChanges(reservation.lote_id);
    const window: FabricationDailyWindow = {
      from: new Date(reservation.periodo_desde), until: new Date(reservation.periodo_hasta), eligibleSince: config.eligibleSince,
    };
    const digest = buildFabricationDailyDigest(rows, window);
    if (digest.versionCount === 0) throw new Error("El lote reservado contiene versiones pero no pudo reconstruir el resumen.");
    const emailContent = createFabricationDailyEmailContent(digest);
    if (!emailContent) throw new Error("No se genera un correo cuando no hay modificaciones detectadas.");
    await repository.recordBatchSummary({
      batchId: reservation.lote_id, leaseId, orderCount: digest.orderCount, versionCount: digest.versionCount,
      modificationCount: digest.modificationCount, worker: this.dependencies.workerId ?? "ca-portal-daily-worker",
    });
    const attempt = await repository.startBatchAttempt(reservation.lote_id, leaseId, this.dependencies.workerId ?? "ca-portal-daily-worker");
    try {
      const acceptance = await this.dependencies.transport.send({
        from: config.from, recipients: config.recipients,
        subject: `Resumen diario de fabricación · ${reservation.fecha_corte_local}`,
        html: emailContent.html, text: emailContent.text,
        idempotencyKey: reservation.clave_idempotencia,
      });
      if (!acceptance.accepted || !acceptance.providerMessageId) {
        await repository.finishBatchAttempt({ batchId: reservation.lote_id, leaseId, attemptId: attempt.intento_id,
          result: "resultado_incierto", providerId: null, errorCode: "acceptance_unconfirmed", retrySeconds: 0,
          worker: this.dependencies.workerId ?? "ca-portal-daily-worker" });
        return { status: "uncertain", batchDate: reservation.fecha_corte_local, reason: "provider_outcome_unknown" };
      }
      await repository.finishBatchAttempt({ batchId: reservation.lote_id, leaseId, attemptId: attempt.intento_id,
        result: "enviado", providerId: acceptance.providerMessageId, errorCode: null, retrySeconds: 0,
        worker: this.dependencies.workerId ?? "ca-portal-daily-worker" });
      return { status: "accepted", delivery: "unconfirmed", batchDate: reservation.fecha_corte_local, versionCount: digest.versionCount, attempt: attempt.numero_intento };
    } catch (error) {
      if (error instanceof FabricationMailRejectedError) {
        const delay = Math.min(config.retryMaxSeconds, error.retryAfterSeconds ?? retryDelaySeconds(attempt.numero_intento, config.retryBaseSeconds, config.retryMaxSeconds));
        await repository.finishBatchAttempt({ batchId: reservation.lote_id, leaseId, attemptId: attempt.intento_id,
          result: "fallido", providerId: null, errorCode: /^[A-Za-z0-9_.:-]{1,100}$/u.test(error.safeCode) ? error.safeCode : "provider_rejected",
          retrySeconds: delay, worker: this.dependencies.workerId ?? "ca-portal-daily-worker" });
        return { status: "failed", failure: error.category, batchDate: reservation.fecha_corte_local, attempt: attempt.numero_intento,
          retryAtMayBeScheduled: attempt.numero_intento < config.maxAttempts };
      }
      // Un timeout/excepción no demuestra que el proveedor no aceptó el mensaje.
      // El lote queda en conciliación manual; nunca se reenvía automáticamente.
      await repository.finishBatchAttempt({ batchId: reservation.lote_id, leaseId, attemptId: attempt.intento_id,
        result: "resultado_incierto", providerId: null,
        errorCode: error instanceof FabricationMailUncertainError ? error.safeCode : "provider_result_unknown", retrySeconds: 0,
        worker: this.dependencies.workerId ?? "ca-portal-daily-worker" });
      return { status: "uncertain", batchDate: reservation.fecha_corte_local, reason: "provider_outcome_unknown" };
    }
  }
}
