const parsedPort = Number(process.env.PORT ?? 3001);

if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
  throw new Error("PORT debe ser un número entre 1 y 65535.");
}

export const env = {
  port: parsedPort,
  databaseUrl: process.env.DATABASE_URL,
  databaseSslCaPath: process.env.DATABASE_SSL_CA_PATH,
  supabaseUrl: process.env.SUPABASE_URL,
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY?.trim(),
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  supabaseStorageKey: process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  evidenceMaxBytes: Number(process.env.EVIDENCE_MAX_BYTES ?? 20 * 1024 * 1024),
  evidenceAllowedMimeTypes: (process.env.EVIDENCE_ALLOWED_MIME_TYPES ?? "image/jpeg,image/png,image/webp,application/pdf").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean),
  evidenceSignedUrlSeconds: Number(process.env.EVIDENCE_SIGNED_URL_SECONDS ?? 120),
  supabaseJwtAudience: process.env.SUPABASE_JWT_AUDIENCE || "authenticated",
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX ?? 5),
  databaseConnectionTimeoutMs: Number(process.env.DATABASE_CONNECTION_TIMEOUT_MS ?? 10_000),
};

const safeEvidenceMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
if (env.evidenceAllowedMimeTypes.length === 0 || env.evidenceAllowedMimeTypes.some((mime) => !safeEvidenceMimeTypes.has(mime))) {
  throw new Error("EVIDENCE_ALLOWED_MIME_TYPES solo admite image/jpeg,image/png,image/webp,application/pdf.");
}

if (!Number.isSafeInteger(env.evidenceMaxBytes) || env.evidenceMaxBytes < 1 || env.evidenceMaxBytes > 100 * 1024 * 1024) {
  throw new Error("EVIDENCE_MAX_BYTES debe ser un entero entre 1 y 104857600.");
}
if (!Number.isInteger(env.evidenceSignedUrlSeconds) || env.evidenceSignedUrlSeconds < 30 || env.evidenceSignedUrlSeconds > 600) {
  throw new Error("EVIDENCE_SIGNED_URL_SECONDS debe estar entre 30 y 600.");
}

if (!Number.isInteger(env.databasePoolMax) || env.databasePoolMax < 1 || env.databasePoolMax > 20) {
  throw new Error("DATABASE_POOL_MAX debe ser un entero entre 1 y 20.");
}

if (!Number.isInteger(env.databaseConnectionTimeoutMs) || env.databaseConnectionTimeoutMs < 1) {
  throw new Error("DATABASE_CONNECTION_TIMEOUT_MS debe ser un entero positivo.");
}
