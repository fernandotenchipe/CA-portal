import { FABRICATION_DIGEST_LOCAL_TIME, FABRICATION_DIGEST_TIME_ZONE } from "./fabricacion-daily.js";

export interface FabricationDailyConfig {
  enabled: boolean;
  simulateOnly: boolean;
  from: string | null;
  recipients: string[];
  provider: string;
  providerApiKey: string | null;
  localTime: typeof FABRICATION_DIGEST_LOCAL_TIME;
  timeZone: typeof FABRICATION_DIGEST_TIME_ZONE;
  eligibleSince: Date | null;
  maxAttempts: number;
  retryBaseSeconds: number;
  retryMaxSeconds: number;
  leaseSeconds: number;
}

/** Lee configuración cerrada por defecto; nunca escribe, envía ni registra secretos. */
export function readFabricationDailyConfig(environment: NodeJS.ProcessEnv = process.env): FabricationDailyConfig {
  const enabled = environment.FABRICATION_DAILY_NOTIFICATIONS_ENABLED === "true";
  const simulateOnly = environment.FABRICATION_DAILY_SIMULATE_ONLY !== "false";
  const provider = (environment.FABRICATION_DAILY_PROVIDER ?? "none").trim().toLowerCase();
  const from = environment.FABRICATION_DAILY_FROM?.trim() || null;
  const recipients = [...new Set((environment.FABRICATION_DAILY_TO ?? "").split(",").map((address) => address.trim().toLowerCase()).filter(Boolean))];
  const providerApiKey = environment.FABRICATION_DAILY_PROVIDER_API_KEY?.trim() || null;
  const eligibleRaw = environment.FABRICATION_DAILY_ELIGIBLE_SINCE?.trim();
  const eligibleDate = eligibleRaw ? new Date(eligibleRaw) : null;
  if (eligibleRaw && (!eligibleDate || Number.isNaN(eligibleDate.getTime()))) {
    throw new Error("FABRICATION_DAILY_ELIGIBLE_SINCE debe ser una fecha/hora ISO válida.");
  }
  const localTime = environment.FABRICATION_DAILY_LOCAL_TIME || FABRICATION_DIGEST_LOCAL_TIME;
  const timeZone = environment.FABRICATION_DAILY_TIME_ZONE || FABRICATION_DIGEST_TIME_ZONE;
  const integerSetting = (name: string, fallback: number, min: number, max: number): number => {
    const raw = environment[name]?.trim();
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`${name} debe ser un entero entre ${min} y ${max}.`);
    return parsed;
  };
  const maxAttempts = integerSetting("FABRICATION_DAILY_MAX_ATTEMPTS", 5, 1, 20);
  const retryBaseSeconds = integerSetting("FABRICATION_DAILY_RETRY_BASE_SECONDS", 60, 1, 86400);
  const retryMaxSeconds = integerSetting("FABRICATION_DAILY_RETRY_MAX_SECONDS", 3600, retryBaseSeconds, 604800);
  const leaseSeconds = integerSetting("FABRICATION_DAILY_LEASE_SECONDS", 300, 10, 3600);
  if (localTime !== FABRICATION_DIGEST_LOCAL_TIME || timeZone !== FABRICATION_DIGEST_TIME_ZONE) {
    throw new Error("El resumen de fabricación usa el corte aprobado de 19:00 America/Monterrey.");
  }
  if (enabled && !simulateOnly) {
    if (!from || recipients.length === 0 || !providerApiKey) {
      throw new Error("El envío real requiere remitente, destinatarios, proveedor y credencial configurados.");
    }
    if (provider !== "resend") throw new Error("El único proveedor real disponible actualmente es Resend.");
    const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;
    if (!emailPattern.test(from) || recipients.length > 50 || recipients.some((address) => !emailPattern.test(address))) {
      throw new Error("La configuración de correo contiene remitente o destinatarios inválidos.");
    }
  }
  return { enabled, simulateOnly, from, recipients, provider, providerApiKey, localTime, timeZone, eligibleSince: eligibleDate,
    maxAttempts, retryBaseSeconds, retryMaxSeconds, leaseSeconds };
}
