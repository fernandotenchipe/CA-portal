import { compareConfirmedFabricationVersions, type FabricationVersionChange, type FabricationVersionDiff } from "../../../../shared/fabrication-version-diff.mjs";
import { PLATFORM_COMPONENTS } from "../../../../shared/fabrication-platform-components.mjs";
import type { FabricationDailyChangeRow, FabricationDailyRepository, FabricationDailyWindow } from "./fabricacion-daily-repository.js";

export const FABRICATION_DIGEST_TIME_ZONE = "America/Monterrey";
export const FABRICATION_DIGEST_LOCAL_TIME = "19:00";

export interface FabricationDailyVersionChange {
  folioFabricacion: string;
  folioHojaTrabajo: string | null;
  numeroSerie: string | null;
  tipoCarroceria: string | null;
  previousVersion: number | null;
  currentVersion: number;
  confirmedAt: string;
  responsible: string | null;
  comparisonAvailable: boolean;
  diff: FabricationVersionDiff;
}

export interface FabricationDailyDigest {
  timeZone: string;
  periodFrom: string;
  periodUntil: string;
  orderCount: number;
  versionCount: number;
  modificationCount: number;
  orders: Array<{ folioFabricacion: string; versions: FabricationDailyVersionChange[] }>;
}

export interface FabricationDailyEmailContent { html: string; text: string }

export function buildFabricationDailyDigest(rows: FabricationDailyChangeRow[], window: FabricationDailyWindow): FabricationDailyDigest {
  if (!(window.from instanceof Date) || !(window.until instanceof Date) || window.from >= window.until) {
    throw new RangeError("El periodo del resumen debe ser válido y semiabierto.");
  }
  const changes = rows
    .filter((row) => Number(row.version_actual.numero_version) >= 2)
    .map((row): FabricationDailyVersionChange => {
      const current = { ...row.version_actual, creada_por_nombre: row.responsable_nombre };
      const previous = row.version_anterior;
      const diff = compareConfirmedFabricationVersions(previous, current);
      const specifications = current.especificaciones as Record<string, unknown>;
      return {
        folioFabricacion: publicText(row.folio_fabricacion, "No disponible"),
        folioHojaTrabajo: row.folio_hoja_trabajo ? publicText(row.folio_hoja_trabajo, "No disponible") : null,
        numeroSerie: row.numero_serie ? publicText(row.numero_serie, "No disponible") : null,
        tipoCarroceria: bodyTypeLabel(specifications.tipo_carroceria),
        previousVersion: previous?.numero_version ?? null,
        currentVersion: Number(current.numero_version),
        confirmedAt: current.creada_en,
        responsible: row.responsable_nombre ? publicText(row.responsable_nombre, "Usuario responsable no disponible") : null,
        comparisonAvailable: previous !== null,
        diff,
      };
    })
    .sort((left, right) => left.confirmedAt.localeCompare(right.confirmedAt)
      || left.folioFabricacion.localeCompare(right.folioFabricacion) || left.currentVersion - right.currentVersion);

  const seen = new Set<string>();
  const grouped = new Map<string, FabricationDailyVersionChange[]>();
  for (const change of changes) {
    const key = `${change.folioFabricacion}:${change.currentVersion}`;
    if (seen.has(key)) throw new Error("La consulta devolvió una versión confirmada duplicada.");
    seen.add(key);
    const versions = grouped.get(change.folioFabricacion) ?? [];
    versions.push(change);
    grouped.set(change.folioFabricacion, versions);
  }
  const orders = [...grouped.entries()].map(([folioFabricacion, versions]) => ({ folioFabricacion, versions }));
  return {
    timeZone: FABRICATION_DIGEST_TIME_ZONE,
    periodFrom: window.from.toISOString(),
    periodUntil: window.until.toISOString(),
    orderCount: orders.length,
    versionCount: changes.length,
    modificationCount: changes.reduce((total, change) => total + change.diff.changes.length, 0),
    orders,
  };
}

export class FabricationDailyDigestService {
  constructor(private readonly repository: Pick<FabricationDailyRepository, "listConfirmedChanges">) {}

  /** Preview de solo lectura: no reclama lotes, escribe estados ni contacta un proveedor. */
  async preview(window: FabricationDailyWindow): Promise<FabricationDailyDigest> {
    return buildFabricationDailyDigest(await this.repository.listConfirmedChanges(window), window);
  }
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function displayDate(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
}

function publicText(value: string, fallback: string): string {
  if (!value || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/iu.test(value.trim())) return fallback;
  return value;
}

function bodyTypeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const labels: Record<string, string> = { plataforma: "Plataforma" };
  return labels[value] ?? null;
}

const componentLabels = new Map<string, string>(PLATFORM_COMPONENTS.map((component) => [component.key, component.label]));
const dimensionLabels: Record<string, string> = {
  "dimension:largo_pies": "Largo exterior",
  "dimension:ancho_pies": "Ancho exterior",
  "dimension:alto_metros": "Alto exterior",
};

type MailChange = Pick<FabricationVersionChange, "kind"> & { label: string; previousValue: string; currentValue: string };

function privacySafeChange(change: FabricationVersionChange): MailChange {
  const kindLabel: Record<FabricationVersionChange["kind"], string> = { added: "Agregado", removed: "Retirado", modified: "Modificado" };
  if (change.key === "observaciones" || change.key === "especificaciones_especiales") {
    const label = change.key === "observaciones" ? "Observaciones" : "Especificaciones especiales";
    return { kind: change.kind, label, previousValue: "Contenido anterior omitido por privacidad", currentValue: "Contenido nuevo omitido por privacidad" };
  }
  if (change.key.startsWith("file:")) {
    const action = kindLabel[change.kind].toLowerCase();
    return { kind: change.kind, label: "Archivo técnico", previousValue: change.kind === "added" ? "No incluido" : "Incluido",
      currentValue: change.kind === "removed" ? "Retirado" : `Archivo ${action}; nombre omitido por privacidad` };
  }
  const componentKey = change.key.startsWith("component:") ? change.key.slice("component:".length) : null;
  if (componentKey) {
    const safeLabel = componentLabels.get(componentKey);
    const safeState = (value: string) => /^(Estado: (Incluido|No aplica|Pendiente|Sin capturar))( · Cantidad: (Sin capturar|\d{1,5}))?$/u.test(value)
      ? value : "Cambio registrado";
    return { kind: change.kind, label: safeLabel ?? "Componente", previousValue: safeState(change.previousValue), currentValue: safeState(change.currentValue) };
  }
  const dimensionLabel = dimensionLabels[change.key];
  if (dimensionLabel) {
    const safeMeasure = (value: string) => /^(Sin capturar|\d{1,4}(\.\d{1,3})? (pies|metros))$/u.test(value) ? value : "Cambio registrado";
    return { kind: change.kind, label: dimensionLabel, previousValue: safeMeasure(change.previousValue), currentValue: safeMeasure(change.currentValue) };
  }
  if (change.key === "tipo_carroceria") {
    const safeType = (value: string) => value === "plataforma" ? "Plataforma" : value === "Sin capturar" ? value : "Tipo actualizado";
    return { kind: change.kind, label: "Tipo de carrocería", previousValue: safeType(change.previousValue), currentValue: safeType(change.currentValue) };
  }
  return { kind: change.kind, label: "Especificación técnica", previousValue: "Cambio registrado", currentValue: "Cambio registrado" };
}

function kindLabel(kind: FabricationVersionChange["kind"]): string {
  return ({ added: "Agregado", removed: "Retirado", modified: "Modificado" })[kind];
}

function textChange(change: FabricationVersionChange): string {
  const safe = privacySafeChange(change);
  return `  ${kindLabel(safe.kind)} · ${safe.label}: ${safe.previousValue} → ${safe.currentValue}`;
}

/** Devuelve null cuando no hay versiones con modificaciones: no se debe crear un correo enviable. */
export function createFabricationDailyEmailContent(digest: FabricationDailyDigest): FabricationDailyEmailContent | null {
  if (digest.versionCount === 0 || digest.modificationCount === 0) return null;
  return { html: renderFabricationDailyDigestHtml(digest), text: renderFabricationDailyDigestText(digest) };
}

export function renderFabricationDailyDigestText(digest: FabricationDailyDigest): string {
  const indicators = `${digest.orderCount} ${digest.orderCount === 1 ? "orden modificada" : "órdenes modificadas"} · ${digest.versionCount} ${digest.versionCount === 1 ? "versión confirmada" : "versiones confirmadas"} · ${digest.modificationCount} ${digest.modificationCount === 1 ? "modificación" : "modificaciones"}`;
  const lines = [
    "CARROCERÍAS AGUIRRE",
    "Resumen diario de modificaciones de fabricación",
    `Periodo: ${displayDate(digest.periodFrom, digest.timeZone)} – ${displayDate(digest.periodUntil, digest.timeZone)} (hora de Monterrey)`,
    indicators,
  ];
  if (digest.modificationCount === 0) {
    lines.push("", "No se genera correo para envío: no hay modificaciones confirmadas en este periodo.");
    return lines.join("\n");
  }
  for (const order of digest.orders) {
    lines.push("", `ORDEN DE FABRICACIÓN #${order.folioFabricacion}`);
    for (const version of order.versions) {
      lines.push(`  Hoja de Trabajo #${version.folioHojaTrabajo ?? "No disponible"} · Serie ${version.numeroSerie ?? "No disponible"} · Carrocería ${version.tipoCarroceria ?? "No disponible"}`);
      lines.push(`  V${version.previousVersion ?? "?"} → V${version.currentVersion} · ${displayDate(version.confirmedAt, digest.timeZone)} · Confirmada por: ${version.responsible ?? "Usuario responsable no disponible"}`);
      if (!version.comparisonAvailable) lines.push("  No se encontró la versión anterior para comparar; consulta el historial en CA-portal.");
      for (const change of version.diff.changes) lines.push(textChange(change));
    }
  }
  lines.push("", "Para consultar el historial y los detalles completos, ingresa al portal CA-portal.");
  return lines.join("\n");
}

const kindStyles: Record<FabricationVersionChange["kind"], { color: string; background: string; border: string }> = {
  added: { color: "#26734d", background: "#edf7f0", border: "#48a06a" },
  removed: { color: "#a53f3f", background: "#fbefee", border: "#cc6262" },
  modified: { color: "#8b5a10", background: "#fff6e7", border: "#e0a43a" },
};

function renderHtmlChange(change: FabricationVersionChange): string {
  const safe = privacySafeChange(change);
  const style = kindStyles[safe.kind];
  return `<tr><td style="padding:0 0 9px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td width="4" bgcolor="${style.border}" style="width:4px;background:${style.border};font-size:1px;line-height:1px">&nbsp;</td><td bgcolor="${style.background}" style="background:${style.background};padding:11px 13px;border:1px solid #e7ebee;border-left:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td style="font-family:Arial,sans-serif;font-size:13px;line-height:18px;color:#243b4b;font-weight:bold">${escapeHtml(safe.label)}</td><td align="right" style="font-family:Arial,sans-serif;font-size:10px;line-height:15px;color:${style.color};font-weight:bold;white-space:nowrap">${kindLabel(safe.kind).toUpperCase()}</td></tr><tr><td colspan="2" style="padding-top:7px;font-family:Arial,sans-serif;font-size:11px;line-height:17px;color:#697984"><strong style="color:#8a969e">Antes:</strong> ${escapeHtml(safe.previousValue)}<br><strong style="color:#526672">Ahora:</strong> ${escapeHtml(safe.currentValue)}</td></tr></table></td></tr></table></td></tr>`;
}

function renderHtmlVersion(version: FabricationDailyVersionChange, timeZone: string): string {
  const versionTitle = `V${version.previousVersion ?? "?"} → V${version.currentVersion}`;
  const changes = version.diff.changes.map(renderHtmlChange).join("");
  const compareNotice = version.comparisonAvailable ? "" : `<tr><td style="padding:7px 0 10px;font:11px/16px Arial,sans-serif;color:#735d35">No se encontró la versión anterior para comparar; consulta el historial en CA-portal.</td></tr>`;
  return `<tr><td style="padding:17px 20px 18px;border-top:1px solid #e8edf0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr><td style="font:700 15px/20px Arial,sans-serif;color:#18384b">${versionTitle}</td><td align="right" style="font:11px/17px Arial,sans-serif;color:#536875">${version.diff.changes.length} ${version.diff.changes.length === 1 ? "modificación" : "modificaciones"}</td></tr><tr><td colspan="2" style="padding:7px 0 2px;font:11px/17px Arial,sans-serif;color:#62737d"><strong>Confirmada:</strong> ${escapeHtml(displayDate(version.confirmedAt, timeZone))} · <strong>Responsable:</strong> ${escapeHtml(version.responsible ?? "Usuario responsable no disponible")}</td></tr>${compareNotice}<tr><td colspan="2" style="padding-top:9px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${changes}</table></td></tr></table></td></tr>`;
}

export function renderFabricationDailyDigestHtml(digest: FabricationDailyDigest): string {
  const period = `${displayDate(digest.periodFrom, digest.timeZone)} – ${displayDate(digest.periodUntil, digest.timeZone)} (hora de Monterrey)`;
  const orderIndicator = `${digest.orderCount} ${digest.orderCount === 1 ? "orden modificada" : "órdenes modificadas"}`;
  const versionIndicator = `${digest.versionCount} ${digest.versionCount === 1 ? "versión confirmada" : "versiones confirmadas"}`;
  const modificationIndicator = `${digest.modificationCount} ${digest.modificationCount === 1 ? "modificación" : "modificaciones"}`;
  const previewSummary = `${orderIndicator} · ${versionIndicator} · ${modificationIndicator}`;
  const orderSections = digest.orders.map((order) => {
    const first = order.versions[0];
    const metadata = first
      ? `Hoja de Trabajo #${first.folioHojaTrabajo ?? "No disponible"} · Serie ${first.numeroSerie ?? "No disponible"} · ${first.tipoCarroceria ?? "Carrocería no disponible"}`
      : "";
    return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;border-collapse:collapse;background:#ffffff;border:1px solid #e2e9ed"><tr><td bgcolor="#f5f8fa" style="padding:15px 20px;background:#f5f8fa;border-bottom:1px solid #e2e9ed"><div style="font:700 16px/21px Arial,sans-serif;color:#17384b">Orden de Fabricación #${escapeHtml(order.folioFabricacion)}</div><div style="padding-top:5px;font:11px/17px Arial,sans-serif;color:#61737e">${escapeHtml(metadata)}</div></td></tr>${order.versions.map((version) => renderHtmlVersion(version, digest.timeZone)).join("")}</table></td></tr>`;
  }).join("");
  const empty = digest.modificationCount === 0
    ? `<tr><td style="padding:22px;background:#ffffff;border:1px solid #e2e9ed;font:13px/20px Arial,sans-serif;color:#526672">No se genera correo para envío: no hay modificaciones confirmadas en este periodo.</td></tr>`
    : orderSections;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>Resumen diario de modificaciones de fabricación</title><style>@media only screen and (max-width:600px){.mail-shell{width:100%!important}.mail-pad{padding-left:14px!important;padding-right:14px!important}.metric-cell{display:block!important;width:100%!important;padding:0 0 8px!important}.metric-last{padding-bottom:0!important}.mail-title{font-size:21px!important;line-height:27px!important}}</style></head><body style="margin:0;padding:0;background:#f1f4f6"><div style="display:none;font-size:1px;color:#f1f4f6;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden">${escapeHtml(previewSummary)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f4f6" style="width:100%;border-collapse:collapse;background:#f1f4f6"><tr><td align="center" style="padding:24px 10px"><table role="presentation" class="mail-shell" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;border-collapse:collapse"><tr><td bgcolor="#102a3a" style="padding:23px 26px;background:#102a3a;border-bottom:4px solid #e88643"><div style="font:700 12px/16px Arial,sans-serif;letter-spacing:1.5px;color:#dce7ed">CARROCERÍAS AGUIRRE</div><h1 class="mail-title" style="margin:10px 0 0;font:700 25px/32px Arial,sans-serif;color:#ffffff">Resumen diario de modificaciones de fabricación</h1><p style="margin:9px 0 0;font:12px/18px Arial,sans-serif;color:#c4d2da">${escapeHtml(period)}</p></td></tr><tr><td class="mail-pad" style="padding:19px 20px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse"><tr><td class="metric-cell" width="33.33%" style="width:33.33%;padding:0 6px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e9ed"><tr><td style="padding:12px 13px"><div style="font:700 22px/26px Arial,sans-serif;color:#17384b">${digest.orderCount}</div><div style="padding-top:3px;font:11px/15px Arial,sans-serif;color:#526672">${escapeHtml(orderIndicator)}</div></td></tr></table></td><td class="metric-cell" width="33.33%" style="width:33.33%;padding:0 3px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e9ed"><tr><td style="padding:12px 13px"><div style="font:700 22px/26px Arial,sans-serif;color:#17384b">${digest.versionCount}</div><div style="padding-top:3px;font:11px/15px Arial,sans-serif;color:#526672">${escapeHtml(versionIndicator)}</div></td></tr></table></td><td class="metric-cell metric-last" width="33.33%" style="width:33.33%;padding:0 0 0 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e9ed"><tr><td style="padding:12px 13px"><div style="font:700 22px/26px Arial,sans-serif;color:#17384b">${digest.modificationCount}</div><div style="padding-top:3px;font:11px/15px Arial,sans-serif;color:#526672">${escapeHtml(modificationIndicator)} ${digest.modificationCount === 1 ? "realizada" : "realizadas"}</div></td></tr></table></td></tr></table></td></tr><tr><td class="mail-pad" style="padding:19px 20px 5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">${empty}</table></td></tr><tr><td class="mail-pad" style="padding:7px 20px 23px"><p style="margin:0;font:12px/18px Arial,sans-serif;color:#526672">Para consultar el historial y los detalles completos, ingresa al portal CA-portal.</p><p style="margin:9px 0 0;font:11px/16px Arial,sans-serif;color:#667680">Este resumen contiene únicamente cambios de fabricación; no incluye datos del cliente ni archivos adjuntos.</p></td></tr></table></td></tr></table></body></html>`;
}

/** Página de ejemplo, no correo: deja explícito que un periodo vacío no genera envío. */
export function renderFabricationDailyNoChangesPreviewHtml(digest: FabricationDailyDigest): string {
  const period = `${displayDate(digest.periodFrom, digest.timeZone)} – ${displayDate(digest.periodUntil, digest.timeZone)} (hora de Monterrey)`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ejemplo sin modificaciones · CA-portal</title></head><body style="margin:0;padding:32px 16px;background:#f1f4f6;font-family:Arial,sans-serif;color:#243b4b"><main style="box-sizing:border-box;max-width:640px;margin:0 auto;padding:26px;background:#fff;border-top:4px solid #e88643"><p style="margin:0;color:#2476a6;font-weight:bold;letter-spacing:1px;font-size:12px">CARROCERÍAS AGUIRRE · EJEMPLO SINTÉTICO</p><h1 style="font-size:22px;margin:18px 0 8px">Día sin modificaciones</h1><p style="font-size:13px;color:#647680">Periodo: ${escapeHtml(period)}</p><div role="status" style="margin-top:20px;padding:16px;background:#f5f8fa;border:1px solid #e2e9ed;line-height:1.6">No se genera correo para envío porque no hay modificaciones confirmadas en el periodo.</div><p style="margin:18px 0 0;color:#74838d;font-size:11px">Esta página es una vista de validación; no representa un correo enviado.</p></main></body></html>`;
}
