import type { Cotizacion, CotizacionConcepto } from "./cotizaciones-flexibles.ts";

export interface CotizacionPdfLinea {
  descripcion: string;
  detalle: string[];
  cantidad: string;
  precioUnitarioAntesIva: number | null;
  importeAntesIva: number | null;
  iva: number | null;
  tasaIva: number | null;
  accion: "AUTORIZAR" | "AJUSTAR" | "RETIRAR" | "REEMPLAZAR";
}

export interface CotizacionPdfDocument {
  folio: string;
  nombreArchivo: string;
  numeroRevision: number;
  estado: string;
  borrador: boolean;
  fechaEmision: string | null;
  fechaVencimiento: string | null;
  moneda: string;
  destinatario: { nombre: string; empresa: string | null; telefono: string | null; correo: string | null };
  vehiculo: { serie: string | null; marca: string | null; modelo: string | null; anio: number | null } | null;
  lineas: CotizacionPdfLinea[];
  subtotal: number | null;
  iva: number | null;
  total: number | null;
  ivaDesglosado: Array<{ tasa: number; importe: number }>;
  observaciones: string | null;
}

const statusLabels: Record<string, string> = {
  BORRADOR: "Borrador", EMITIDA: "Emitida", ACEPTADA: "Aceptada", RECHAZADA: "Rechazada",
  CANCELADA: "Cancelada", SUSTITUIDA: "Sustituida", VENCIDA: "Vencida",
};
const actionLabels: Record<CotizacionPdfLinea["accion"], string> = {
  AUTORIZAR: "", AJUSTAR: "Ajuste de trabajo autorizado", RETIRAR: "Retiro de trabajo autorizado", REEMPLAZAR: "Reemplazo de trabajo autorizado",
};
const modalityLabels: Record<string, string> = { FIJO: "Servicio", PIEZA: "por pieza", PIE_LINEAL: "por pie lineal" };

function amount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function moneyCents(value: unknown): number {
  const parsed = amount(value);
  return parsed === null ? 0 : Math.round(parsed * 100);
}

function displayNumber(value: unknown): string {
  const parsed = amount(value);
  return parsed === null ? "—" : new Intl.NumberFormat("es-MX", { maximumFractionDigits: 3 }).format(parsed);
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("es-MX", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "America/Monterrey",
  }).format(date);
}

function lineFor(concept: CotizacionConcepto, currency: string): CotizacionPdfLinea {
  const action = concept.accion_alcance ?? "AUTORIZAR";
  const safeAction = action in actionLabels ? action as CotizacionPdfLinea["accion"] : "AUTORIZAR";
  const quantity = amount(concept.cantidad) ?? 0;
  const net = amount(concept.neto);
  const details: string[] = [];
  const modality = modalityLabels[concept.modalidad];
  if (modality) details.push(modality);
  if (safeAction !== "AUTORIZAR" && net !== null) {
    const formattedNet = (() => { try { return new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(net); } catch { return `${currency} ${net.toFixed(2)}`; } })();
    details.push(safeAction === "RETIRAR"
      ? `Importe autorizado que se retira: ${formattedNet} antes de IVA`
      : `Nuevo importe del concepto: ${formattedNet} antes de IVA`);
  }
  if (concept.motivo_ajuste) details.push(`Motivo: ${concept.motivo_ajuste}`);
  const prefix = actionLabels[safeAction];
  const description = [prefix, concept.descripcion_snapshot].filter(Boolean).join(" · ");
  const netCents = moneyCents(concept.neto);
  const unitPrice = quantity > 0 && net !== null ? Math.round(netCents / quantity) / 100 : null;

  return {
    descripcion: description,
    detalle: details,
    cantidad: `${displayNumber(concept.cantidad)}${modality ? ` ${modality}` : ""}`,
    precioUnitarioAntesIva: unitPrice,
    importeAntesIva: amount(concept.impacto_neto) ?? net,
    iva: amount(concept.impacto_iva) ?? amount(concept.iva),
    tasaIva: amount(concept.tasa_iva),
    accion: safeAction,
  };
}

export function buildCotizacionPdfDocument(quote: Cotizacion, revisionId: string): CotizacionPdfDocument {
  const revision = quote.revisiones.find((item) => item.id === revisionId);
  if (!revision) throw new Error("La revisión seleccionada no pertenece a esta cotización.");
  const status = quote.cancelada_en ? "CANCELADA" : revision.id === quote.revision_id ? quote.estado : revision.estado;
  const recipientName = revision.destinatario_nombre_snapshot ?? revision.cliente_nombre_snapshot ?? "Destinatario";
  const hasVehicle = Boolean(revision.numero_serie_snapshot || revision.marca_snapshot || revision.modelo_snapshot || revision.anio_snapshot);
  const taxByRate = new Map<number, number>();
  const concepts = quote.conceptos.filter((concept) => concept.revision_id === revision.id);
  const lines = concepts.map((concept) => lineFor(concept, revision.moneda));
  for (const line of lines) {
    const rate = line.tasaIva ?? 0;
    taxByRate.set(rate, (taxByRate.get(rate) ?? 0) + moneyCents(line.iva));
  }
  const folio = quote.folio_formateado;
  return {
    folio,
    nombreArchivo: `CA-${folio}-R${String(revision.numero_revision).padStart(2, "0")}.pdf`,
    numeroRevision: revision.numero_revision,
    estado: statusLabels[status] ?? status,
    borrador: status === "BORRADOR",
    fechaEmision: formatDate(revision.emitida_en ?? (status === "BORRADOR" ? null : revision.creada_en)),
    fechaVencimiento: formatDate(revision.vence_en),
    moneda: revision.moneda,
    destinatario: {
      nombre: recipientName,
      empresa: revision.destinatario_empresa_snapshot,
      telefono: revision.destinatario_telefono_snapshot,
      correo: revision.destinatario_correo_snapshot,
    },
    vehiculo: hasVehicle ? {
      serie: revision.numero_serie_snapshot, marca: revision.marca_snapshot,
      modelo: revision.modelo_snapshot, anio: revision.anio_snapshot,
    } : null,
    lineas: lines,
    subtotal: amount(revision.neto),
    iva: amount(revision.iva),
    total: amount(revision.total_bruto),
    ivaDesglosado: [...taxByRate.entries()].sort(([a], [b]) => a - b).map(([tasa, cents]) => ({ tasa, importe: cents / 100 })),
    observaciones: revision.observaciones,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character] ?? character);
}

function money(value: number | null, currency: string): string {
  if (value === null) return "—";
  try { return new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(value); }
  catch { return `${currency} ${value.toFixed(2)}`; }
}

function vehicleLabel(document: CotizacionPdfDocument): string {
  const vehicle = document.vehiculo;
  return vehicle ? [vehicle.serie, vehicle.marca, vehicle.modelo, vehicle.anio].filter(Boolean).join(" · ") : "";
}

export function renderCotizacionPdfHtml(document: CotizacionPdfDocument): string {
  const vehicle = vehicleLabel(document);
  const lines = document.lineas.length ? document.lineas.map((line) => `<tr>
    <td class="description"><strong>${escapeHtml(line.descripcion)}</strong>${line.detalle.map((detail) => `<small>${escapeHtml(detail)}</small>`).join("")}</td>
    <td class="quantity">${escapeHtml(line.cantidad)}</td>
    <td class="numeric">${money(line.precioUnitarioAntesIva, document.moneda)}</td>
    <td class="numeric">${money(line.importeAntesIva, document.moneda)}</td>
  </tr>`).join("") : `<tr><td class="empty" colspan="4">Esta revisión no contiene conceptos cotizados.</td></tr>`;
  const taxes = document.ivaDesglosado.length
    ? document.ivaDesglosado.map((tax) => `<div class="total-row"><span>IVA ${(tax.tasa * 100).toFixed(0)}%</span><strong>${money(tax.importe, document.moneda)}</strong></div>`).join("")
    : `<div class="total-row"><span>IVA</span><strong>${money(document.iva, document.moneda)}</strong></div>`;
  const vehicleSection = vehicle ? `<section class="customer-vehicle"><h2>Vehículo</h2><p>${escapeHtml(vehicle)}</p></section>` : "";
  const statusMark = document.borrador ? `<span class="status-badge">BORRADOR</span>` : `<span class="status-badge">${escapeHtml(document.estado)}</span>`;
  const expiry = document.fechaVencimiento ? escapeHtml(document.fechaVencimiento) : "—";
  const contact = [document.destinatario.telefono, document.destinatario.correo].filter(Boolean).map((value) => `<span>${escapeHtml(value!)}</span>`).join("");
  const rows = lines;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(document.nombreArchivo.replace(/\.pdf$/i, ""))}</title><style>
    @page{size:letter;margin:14mm 13mm 16mm}
    :root{--brand-primary:#173864;--brand-dark:#102744;--brand-red:#e83639;--brand-soft:#edf3fa;--text-primary:#182637;--text-secondary:#64748b;--border:#e2e8f0}
    *{box-sizing:border-box}html,body{margin:0;padding:0;background:#f4f6f8;color:var(--text-primary);font-family:Arial,Helvetica,sans-serif}
    body{font-size:10pt;line-height:1.4}.pdf-page{background:#fff;margin:20px auto;max-width:8.5in;min-height:11in;padding:14mm 13mm 16mm;position:relative;box-shadow:0 3px 20px #10274420}
    .header{align-items:center;border-bottom:2px solid var(--brand-red);display:flex;gap:20px;justify-content:space-between;padding-bottom:13px}
    .brand-lockup{align-items:center;display:flex;gap:12px}.brand-logo-frame{background:#fff;border:1px solid var(--border);border-radius:6px;padding:4px}.brand-logo{display:block;height:70px;object-fit:contain;width:86px}.document-label{color:var(--text-secondary);font-size:8pt;letter-spacing:1.2px;text-transform:uppercase}
    .folio-block{text-align:right}.folio{color:var(--brand-primary);font-size:18pt;font-weight:700;line-height:1.15}.revision{color:var(--text-secondary);font-size:9pt;margin-top:4px}
    .status-badge{border:1px solid var(--border);border-radius:20px;color:var(--text-secondary);display:inline-block;font-size:8pt;margin-top:6px;padding:3px 10px}
    .draft-watermark{border:3px solid #ad5a44;color:#ad5a44;font-size:20pt;font-weight:800;letter-spacing:3px;margin:18px auto 3px;opacity:.85;padding:4px 20px;text-align:center;transform:rotate(-2deg);width:max-content}
    .date-strip{color:var(--text-secondary);display:flex;flex-wrap:wrap;gap:10px 28px;padding:10px 0 14px}.date-strip strong{color:var(--text-primary)}
    section{margin:14px 0}.section-title{align-items:center;border-bottom:1px solid var(--border);color:var(--brand-dark);display:flex;font-size:9pt;font-weight:700;gap:8px;letter-spacing:.6px;margin:0 0 8px;padding-bottom:5px;text-transform:uppercase}
    .customer-grid{display:grid;gap:4px 16px;grid-template-columns:1fr 1fr}.field-label{color:var(--text-secondary);display:block;font-size:7.5pt;margin-bottom:1px}.field-value{color:var(--text-primary);font-size:9.5pt;overflow-wrap:anywhere}.contact{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:8px}.contact span{color:var(--text-secondary);font-size:8.5pt;overflow-wrap:anywhere}
    .customer-vehicle p,.observations{background:#f6f8f9;border-left:3px solid #b7c7cf;margin:0;padding:8px 10px;overflow-wrap:anywhere;white-space:pre-wrap}
    table{border-collapse:collapse;table-layout:fixed;width:100%}thead{display:table-header-group}th{background:var(--brand-primary);color:#fff;font-size:7.5pt;font-weight:700;padding:7px 6px;text-align:left;text-transform:uppercase}
    td{border-bottom:1px solid var(--border);color:var(--text-primary);font-size:8.5pt;padding:8px 6px;vertical-align:top}th:first-child,td:first-child{width:49%}th:nth-child(2),td:nth-child(2){width:14%}th:nth-child(3),td:nth-child(3),th:nth-child(4),td:nth-child(4){width:18.5%}
    .description{overflow-wrap:anywhere;white-space:pre-wrap}.description strong{display:block;font-size:8.7pt;font-weight:600}.description small{color:var(--text-secondary);display:block;font-size:7.3pt;margin-top:3px;overflow-wrap:anywhere;white-space:pre-wrap}
    .quantity{color:var(--text-secondary)}.numeric{text-align:right;white-space:normal;overflow-wrap:anywhere}.empty{color:var(--text-secondary);padding:14px 7px;text-align:center}
    .commercial-summary{break-inside:avoid;display:flex;justify-content:flex-end;margin-top:16px}.totals{max-width:310px;width:100%}.total-row{align-items:center;border-bottom:1px solid var(--border);display:flex;font-size:9pt;justify-content:space-between;padding:6px 2px}.total-row span{color:var(--text-secondary)}.total-row strong{color:var(--text-primary);font-weight:600}.grand-total{border-bottom:0;border-top:2px solid var(--brand-primary);font-size:13pt;margin-top:5px;padding-top:9px}.grand-total span,.grand-total strong{color:var(--brand-primary);font-weight:700}
    .observations{font-size:8.5pt;line-height:1.5}.footer{border-top:1px solid var(--border);color:var(--text-secondary);font-size:7pt;margin-top:18px;padding-top:7px;text-align:center}
    @media print{html,body{background:#fff!important}.pdf-page{box-shadow:none;margin:0;max-width:none;min-height:0;padding:0;width:auto}.draft-watermark{print-color-adjust:exact;-webkit-print-color-adjust:exact}.section-title,th,.customer-vehicle p,.observations{print-color-adjust:exact;-webkit-print-color-adjust:exact}thead{display:table-header-group}tr{break-inside:auto;page-break-inside:auto}.commercial-summary,.footer{break-inside:avoid;page-break-inside:avoid}}
    @media screen and (max-width:640px){.pdf-page{margin:0;min-height:100vh;padding:20px 16px}.header{gap:10px}.brand{font-size:15pt}.folio{font-size:14pt}.customer-grid{grid-template-columns:1fr}.date-strip{gap:6px 14px}td,th{font-size:7.5pt;padding:6px 4px}th:first-child,td:first-child{width:43%}th:nth-child(2),td:nth-child(2){width:15%}th:nth-child(3),td:nth-child(3),th:nth-child(4),td:nth-child(4){width:21%}}
    </style></head><body><main class="pdf-page">
    <header class="header"><div class="brand-lockup"><div class="brand-logo-frame"><img class="brand-logo" src="/carrocerias-aguirre-logo.png" alt="Carrocerías Aguirre"></div><div class="document-label">Cotización comercial</div></div><div class="folio-block"><div class="folio">${escapeHtml(document.folio)}</div><div class="revision">Revisión ${document.numeroRevision}</div>${statusMark}</div></header>
    ${document.borrador ? `<div class="draft-watermark">BORRADOR</div>` : ""}
    <div class="date-strip"><span><strong>Fecha de emisión:</strong> ${escapeHtml(document.fechaEmision ?? "Pendiente de emisión")}</span><span><strong>Vigencia hasta:</strong> ${expiry}</span></div>
    <section><h2 class="section-title">Datos comerciales</h2><div class="customer-grid"><div><span class="field-label">Destinatario</span><span class="field-value">${escapeHtml(document.destinatario.nombre)}</span></div>${document.destinatario.empresa ? `<div><span class="field-label">Empresa</span><span class="field-value">${escapeHtml(document.destinatario.empresa)}</span></div>` : ""}</div>${contact ? `<div class="contact">${contact}</div>` : ""}</section>
    ${vehicleSection}
    <section><h2 class="section-title">Conceptos cotizados</h2><table><thead><tr><th>Trabajo o producto</th><th>Cantidad</th><th>Precio unitario antes de IVA</th><th>Importe / ajuste antes de IVA</th></tr></thead><tbody>${rows}</tbody></table></section>
    <section class="commercial-summary"><div class="totals"><div class="total-row"><span>Subtotal antes de IVA</span><strong>${money(document.subtotal, document.moneda)}</strong></div>${taxes}<div class="total-row grand-total"><span>Total ${escapeHtml(document.moneda)}</span><strong>${money(document.total, document.moneda)}</strong></div></div></section>
    ${document.observaciones ? `<section><h2 class="section-title">Observaciones comerciales</h2><p class="observations">${escapeHtml(document.observaciones)}</p></section>` : ""}
    <footer class="footer">${escapeHtml(document.folio)} · Revisión ${document.numeroRevision}</footer>
    </main></body></html>`;
}
