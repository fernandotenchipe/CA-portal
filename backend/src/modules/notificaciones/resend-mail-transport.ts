import {
  FabricationMailRejectedError,
  FabricationMailUncertainError,
  type FabricationDailyMailMessage,
  type FabricationMailAcceptance,
  type FabricationMailTransport,
} from "./fabricacion-mail-transport.js";
import type { FabricationDailyConfig } from "./fabricacion-daily-config.js";

const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";
const RESEND_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1_000;
const RESEND_TIMEOUT_MS = 10_000;
const MAX_RECIPIENTS = 50;
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;

type FetchLike = typeof fetch;

function safeRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(604_800, Math.max(1, Math.ceil(seconds)));
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  return Math.min(604_800, Math.max(1, Math.ceil((date - now) / 1_000)));
}

/**
 * Adaptador Resend. La llamada de red es inyectable para que las pruebas no contacten al proveedor.
 * Una clave de idempotencia debe permanecer estable para cada lote lógico.
 */
export class ResendFabricationMailTransport implements FabricationMailTransport {
  constructor(private readonly options: { apiKey: string; fetchImpl?: FetchLike; now?: () => number; timeoutMs?: number }) {
    if (!options.apiKey.trim()) throw new Error("La API Key de Resend no está configurada.");
  }

  async send(message: FabricationDailyMailMessage): Promise<FabricationMailAcceptance> {
    const apiKey = this.options.apiKey.trim();
    if (!message.idempotencyKey || message.idempotencyKey.length > 256) {
      throw new Error("La clave idempotente del envío no es válida.");
    }
    const recipients = [...new Set(message.recipients.map((value) => value.trim().toLowerCase()))];
    if (recipients.length === 0 || recipients.length > MAX_RECIPIENTS || recipients.some((address) => !EMAIL_PATTERN.test(address))) {
      throw new Error("La lista de destinatarios no es válida.");
    }
    if (!EMAIL_PATTERN.test(message.from) || !message.subject.trim() || !message.html || !message.text) {
      throw new Error("El mensaje de correo está incompleto.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? RESEND_TIMEOUT_MS);
    const requestStartedAt = (this.options.now ?? Date.now)();
    try {
      const response = await (this.options.fetchImpl ?? fetch)(RESEND_EMAILS_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.idempotencyKey,
        },
        body: JSON.stringify({
          from: message.from,
          to: [recipients[0]],
          ...(recipients.length > 1 ? { bcc: recipients.slice(1) } : {}),
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
        signal: controller.signal,
      });

      let body: unknown = null;
      try { body = await response.json(); } catch { /* cuerpo opaco: nunca se devuelve al cliente */ }
      if (response.ok) {
        const id = body && typeof body === "object" ? (body as Record<string, unknown>).id : null;
        if (typeof id !== "string" || !id.trim() || id.length > 200) {
          throw new FabricationMailUncertainError("provider_acceptance_unconfirmed");
        }
        return { accepted: true, providerMessageId: id };
      }

      if (response.status === 408 || response.status === 409 || response.status >= 500) {
        throw new FabricationMailUncertainError(`resend_http_${response.status}`);
      }
      if (response.status === 429) {
        throw new FabricationMailRejectedError("resend_rate_limited", "Resend rechazó temporalmente la solicitud por límite de uso.",
          "temporary", safeRetryAfter(response.headers.get("retry-after"), requestStartedAt));
      }
      if (response.status >= 400 && response.status < 500) {
        const code = response.status === 401 || response.status === 403 ? "resend_auth_rejected"
          : response.status === 400 || response.status === 422 ? "resend_request_rejected" : `resend_http_${response.status}`;
        throw new FabricationMailRejectedError(code,
          "Resend rechazó la solicitud. Revisa la configuración sin registrar la respuesta del proveedor.", "permanent");
      }
      throw new FabricationMailUncertainError("resend_unexpected_response");
    } catch (error) {
      if (error instanceof FabricationMailRejectedError || error instanceof FabricationMailUncertainError) throw error;
      // Abort, errores de red y respuestas no interpretables no prueban que Resend no aceptara el mensaje.
      const isAbort = error instanceof Error && error.name === "AbortError";
      throw new FabricationMailUncertainError(isAbort ? "resend_timeout" : "resend_network_error");
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** Devuelve transporte solo para una configuración explícita de envío real. */
export function createFabricationDailyTransport(
  config: FabricationDailyConfig,
  options: { fetchImpl?: FetchLike; now?: () => number; timeoutMs?: number } = {},
): FabricationMailTransport | null {
  if (!config.enabled || config.simulateOnly || config.provider !== "resend" || !config.providerApiKey) return null;
  return new ResendFabricationMailTransport({ apiKey: config.providerApiKey, ...options });
}

export const resendIdempotencyWindowMs = RESEND_IDEMPOTENCY_WINDOW_MS;
