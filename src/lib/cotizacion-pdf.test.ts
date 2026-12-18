import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Cotizacion, CotizacionConcepto, CotizacionRevision } from "./cotizaciones-flexibles.ts";
import { buildCotizacionPdfDocument, renderCotizacionPdfHtml } from "./cotizacion-pdf.ts";

const revision = (values: Partial<CotizacionRevision> & Pick<CotizacionRevision, "id" | "numero_revision" | "estado">): CotizacionRevision => {
  const { id, numero_revision, estado, ...rest } = values;
  return {
  id, numero_revision, estado, version_borrador: 1,
  cliente_nombre_snapshot: null, numero_serie_snapshot: null, marca_snapshot: null, modelo_snapshot: null, anio_snapshot: null,
  modelo_catalogo_id: null, configuracion_id: null, destinatario_nombre_snapshot: null, destinatario_telefono_snapshot: null,
  destinatario_correo_snapshot: null, destinatario_empresa_snapshot: null, vigencia_dias: 30, moneda: "MXN", emitida_en: null,
  vence_en: null, subtotal_bruto: "0", neto: "0", iva: "0", total_bruto: "0", observaciones: null,
  creada_en: "2026-12-12T16:00:00.000Z", ...rest,
}; };

const concept = (values: Partial<CotizacionConcepto> & Pick<CotizacionConcepto, "id" | "revision_id" | "descripcion_snapshot">): CotizacionConcepto => {
  const { id, revision_id, descripcion_snapshot, ...rest } = values;
  return {
  id, revision_id, tipo: "TRABAJO", accesorio_id: null, descripcion_snapshot,
  modalidad: "FIJO", cantidad: "1", precio_unitario_bruto: "116", precio_unitario_capturado: "116", modo_captura_precio: "INCLUYE_IVA",
  importe_bruto: "116", tasa_iva: "0.16", neto: "100", iva: "16", motivo_precio_manual: null, accion_alcance: "AUTORIZAR",
  concepto_referencia_id: null, motivo_ajuste: null, impacto_bruto: "116", impacto_neto: "100", impacto_iva: "16", cantidad_origen_afectada: null,
  ...rest,
}; };

function quote(revisions: CotizacionRevision[], concepts: CotizacionConcepto[] = []): Cotizacion {
  const current = revisions[0];
  return {
    id: "internal-quote-uuid", folio_formateado: "COT-000158", unidad_id: null, cliente_id: null, cotizacion_origen_id: null,
    documento_corto_id: null, creada_en: "2026-12-12T16:00:00.000Z", cancelada_en: null, motivo_cancelacion: null,
    revision_id: current.id, numero_revision: current.numero_revision, estado: current.estado, version_borrador: current.version_borrador,
    destinatario_nombre: current.destinatario_nombre_snapshot ?? "Destinatario vigente", destinatario_telefono: current.destinatario_telefono_snapshot,
    destinatario_correo: current.destinatario_correo_snapshot, destinatario_empresa: current.destinatario_empresa_snapshot,
    cliente_nombre_snapshot: current.cliente_nombre_snapshot, numero_serie_snapshot: current.numero_serie_snapshot,
    marca_snapshot: current.marca_snapshot, modelo_snapshot: current.modelo_snapshot, anio_snapshot: current.anio_snapshot,
    modelo_catalogo_id: current.modelo_catalogo_id, configuracion_id: current.configuracion_id, vigencia_dias: current.vigencia_dias,
    moneda: current.moneda, emitida_en: current.emitida_en, vence_en: current.vence_en, subtotal_bruto: current.subtotal_bruto,
    neto: current.neto, iva: current.iva, total_bruto: current.total_bruto, observaciones: current.observaciones,
    revision_creada_en: current.creada_en, revisiones: revisions, conceptos: concepts, aceptaciones: [],
  };
}

describe("documento PDF comercial de cotización", () => {
  it("usa el logotipo original recortado con transparencia y la paleta corporativa en la vista impresa", () => {
    const current = revision({ id: "revision", numero_revision: 1, estado: "EMITIDA" });
    const html = renderCotizacionPdfHtml(buildCotizacionPdfDocument(quote([current]), current.id));
    assert.match(html, /src="\/carrocerias-aguirre-logo\.png"/);
    assert.match(html, /brand-logo-frame/);
    assert.match(html, /--brand-primary:#173864/);
    assert.match(html, /--brand-red:#e83639/);
    assert.match(html, /border-bottom:2px solid var\(--brand-red\)/);
    assert.doesNotMatch(html, /#333438|background:#333438/);
  });

  it("usa snapshots de la revisión histórica seleccionada, no los valores vigentes de la cotización", () => {
    const old = revision({ id: "revision-old", numero_revision: 1, estado: "SUSTITUIDA", destinatario_nombre_snapshot: "Destinatario histórico", destinatario_empresa_snapshot: "Empresa anterior", numero_serie_snapshot: "SERIE-HISTORICA", marca_snapshot: "Marca anterior", modelo_snapshot: "Modelo anterior", anio_snapshot: 2018, emitida_en: "2026-12-01T16:00:00.000Z", vence_en: "2026-12-31T23:59:00.000Z", neto: "100", iva: "16", total_bruto: "116" });
    const current = revision({ id: "revision-current", numero_revision: 2, estado: "EMITIDA", destinatario_nombre_snapshot: "Destinatario actual", numero_serie_snapshot: "SERIE-ACTUAL", marca_snapshot: "Marca actual", neto: "900", iva: "144", total_bruto: "1044" });
    const q = quote([current, old], [concept({ id: "concept-old", revision_id: old.id, descripcion_snapshot: "Caja seca histórica" }), concept({ id: "concept-current", revision_id: current.id, descripcion_snapshot: "Trabajo actual", neto: "900" })]);
    const doc = buildCotizacionPdfDocument(q, old.id);
    assert.equal(doc.destinatario.nombre, "Destinatario histórico");
    assert.equal(doc.destinatario.empresa, "Empresa anterior");
    assert.equal(doc.vehiculo?.serie, "SERIE-HISTORICA");
    assert.equal(doc.lineas.length, 1);
    assert.equal(doc.lineas[0].descripcion, "Caja seca histórica");
    assert.equal(doc.subtotal, 100);
    assert.equal(doc.iva, 16);
    assert.equal(doc.total, 116);
    assert.equal(doc.estado, "Sustituida");
  });

  it("mantiene los importes persistidos y representa ajustes, retiros y reemplazos como impactos comerciales", () => {
    const current = revision({ id: "revision-adjustment", numero_revision: 3, estado: "EMITIDA", neto: "160", iva: "25.60", total_bruto: "185.60" });
    const q = quote([current], [
      concept({ id: "base", revision_id: current.id, descripcion_snapshot: "Trabajo autorizado", neto: "200", iva: "32", impacto_neto: "200", impacto_iva: "32", tasa_iva: "0.16" }),
      concept({ id: "adjustment", revision_id: current.id, descripcion_snapshot: "Trabajo modificado", cantidad: "1", neto: "50", iva: "8", impacto_neto: "-40", impacto_iva: "-6.40", accion_alcance: "AJUSTAR", motivo_ajuste: "Cambio solicitado", tasa_iva: "0.16" }),
    ]);
    const doc = buildCotizacionPdfDocument(q, current.id);
    assert.equal(doc.subtotal, 160);
    assert.equal(doc.iva, 25.6);
    assert.equal(doc.total, 185.6);
    assert.equal(doc.lineas[1].importeAntesIva, -40);
    assert.match(doc.lineas[1].descripcion, /Ajuste de trabajo autorizado/);
    assert.ok(doc.lineas[1].detalle.some((value) => value.includes("Cambio solicitado")));
    assert.equal(doc.ivaDesglosado[0].importe, 25.6);
  });

  it("marca borradores y comunica los estados de las revisiones emitidas", () => {
    const draft = revision({ id: "draft", numero_revision: 1, estado: "BORRADOR" });
    const draftDocument = buildCotizacionPdfDocument(quote([draft]), draft.id);
    assert.equal(draftDocument.borrador, true);
    assert.equal(draftDocument.estado, "Borrador");
    const rejected = revision({ id: "rejected", numero_revision: 2, estado: "RECHAZADA" });
    assert.equal(buildCotizacionPdfDocument(quote([rejected]), rejected.id).estado, "Rechazada");
  });

  it("omite vehículo desconocido, muestra destinatario comercial y prepara el nombre solicitado", () => {
    const current = revision({ id: "revision", numero_revision: 1, estado: "ACEPTADA", destinatario_nombre_snapshot: "Prospecto", destinatario_telefono_snapshot: "555 000 0101", destinatario_correo_snapshot: "prospecto@example.test" });
    const doc = buildCotizacionPdfDocument(quote([current]), current.id);
    assert.equal(doc.vehiculo, null);
    assert.equal(doc.nombreArchivo, "CA-COT-000158-R01.pdf");
    assert.equal(doc.destinatario.nombre, "Prospecto");
  });

  it("escapa texto libre, omite UUID y deja que descripciones largas se ajusten y paginen", () => {
    const current = revision({ id: "revision", numero_revision: 1, estado: "EMITIDA", destinatario_nombre_snapshot: "Comercial <Cliente>", observaciones: "Nota & detalle con <script>alert(1)</script>" });
    const long = "Instrucción extensa y segura. ".repeat(260);
    const html = renderCotizacionPdfHtml(buildCotizacionPdfDocument(quote([current], [concept({ id: "concept", revision_id: current.id, descripcion_snapshot: long })]), current.id));
    assert.match(html, /&lt;Cliente&gt;/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /internal-quote-uuid/);
    assert.match(html, /overflow-wrap:anywhere/);
    assert.doesNotMatch(html, /position:fixed|counter\(page\)/);
    assert.ok(html.length > 8000);
  });

  it("rechaza una revisión que no forma parte de la cotización", () => {
    assert.throws(() => buildCotizacionPdfDocument(quote([revision({ id: "revision", numero_revision: 1, estado: "EMITIDA" })]), "other-revision"), /no pertenece/i);
  });
});
