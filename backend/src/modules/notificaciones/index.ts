// Punto de entrada para previews y adaptadores del módulo de notificaciones.
// No registra rutas, tareas programadas ni transportes de correo.
export { FabricationDailyRepository } from "./fabricacion-daily-repository.js";
export { FabricationDailyDigestService, buildFabricationDailyDigest,
  createFabricationDailyEmailContent, renderFabricationDailyDigestHtml, renderFabricationDailyDigestText,
  renderFabricationDailyNoChangesPreviewHtml } from "./fabricacion-daily.js";
export { readFabricationDailyConfig } from "./fabricacion-daily-config.js";
export { FabricationDailyWorker, FabricationMailRejectedError } from "./fabricacion-daily-worker.js";
export type { FabricationDailyRunResult } from "./fabricacion-daily-worker.js";
export { createFabricationMailPreview } from "./fabricacion-mail-transport.js";
export { FabricationMailUncertainError } from "./fabricacion-mail-transport.js";
export type { FabricationMailTransport, FabricationDailyMailMessage, FabricationMailAcceptance, FabricationMailPreview } from "./fabricacion-mail-transport.js";
export { ResendFabricationMailTransport, createFabricationDailyTransport, resendIdempotencyWindowMs } from "./resend-mail-transport.js";
