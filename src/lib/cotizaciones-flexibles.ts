import { ApiError, type ApiPage } from "./api.ts";

export interface CotizacionConcepto {
  id: string; revision_id: string; tipo: string; accesorio_id: string | null; descripcion_snapshot: string;
  modalidad: string; cantidad: number | string; precio_unitario_bruto: number | string | null;
  precio_unitario_capturado: number | string | null; modo_captura_precio: "INCLUYE_IVA" | "MAS_IVA" | null;
  importe_bruto: number | string | null; tasa_iva: number | string | null; neto: number | string | null; iva: number | string | null;
  motivo_precio_manual: string | null; accion_alcance: "AUTORIZAR" | "AJUSTAR" | "RETIRAR" | "REEMPLAZAR" | null;
  concepto_referencia_id: string | null; motivo_ajuste: string | null; impacto_bruto: number | string | null;
  impacto_neto: number | string | null; impacto_iva: number | string | null; cantidad_origen_afectada: number | string | null;
}

export interface CotizacionRevision {
  id: string; numero_revision: number; estado: string; version_borrador: number; vigencia_dias: number;
  moneda: string; emitida_en: string | null; vence_en: string | null; subtotal_bruto: number | string | null;
  neto: number | string | null; iva: number | string | null; total_bruto: number | string | null; observaciones: string | null;
  creada_en: string; cliente_nombre_snapshot: string | null; numero_serie_snapshot: string | null;
  marca_snapshot: string | null; modelo_snapshot: string | null; anio_snapshot: number | null;
  modelo_catalogo_id: string | null; configuracion_id: string | null;
  destinatario_nombre_snapshot: string | null; destinatario_telefono_snapshot: string | null;
  destinatario_correo_snapshot: string | null; destinatario_empresa_snapshot: string | null;
}

export interface Cotizacion {
  id: string; folio_formateado: string; unidad_id: string | null; cliente_id: string | null;
  cotizacion_origen_id: string | null; documento_corto_id: string | null; creada_en: string; cancelada_en: string | null;
  motivo_cancelacion: string | null; revision_id: string; numero_revision: number; estado: string;
  version_borrador: number; destinatario_nombre: string; destinatario_telefono: string | null;
  destinatario_correo: string | null; destinatario_empresa: string | null; cliente_nombre_snapshot: string | null;
  numero_serie_snapshot: string | null; marca_snapshot: string | null; modelo_snapshot: string | null; anio_snapshot: number | null;
  modelo_catalogo_id: string | null; configuracion_id: string | null; vigencia_dias: number; moneda: string;
  emitida_en: string | null; vence_en: string | null; subtotal_bruto: number | string | null; neto: number | string | null;
  iva: number | string | null; total_bruto: number | string | null; observaciones: string | null; revision_creada_en: string;
  revisiones: CotizacionRevision[]; conceptos: CotizacionConcepto[];
  aceptaciones: Array<{ id: string; revision_id: string; documento_corto_id: string | null; aceptada_en: string; nombre_aceptante: string | null }>;
}

export function canCreateQuoteRevision(state: string, cancelled: boolean): boolean {
  return !cancelled && ["EMITIDA", "RECHAZADA", "SUSTITUIDA", "VENCIDA"].includes(state);
}

export function canCancelQuote(state: string, cancelled: boolean): boolean {
  return !cancelled && state !== "ACEPTADA" && state !== "CANCELADA";
}

/** A detail-page emission enters the same persisted-draft flow as the editor. */
export function cotizacionPuedeEmitirRevision(conceptos: readonly Pick<CotizacionConcepto, "revision_id">[], revisionId: string): boolean {
  return conceptos.some((concept) => concept.revision_id === revisionId);
}

export function versionBorradorGuardada(value: unknown): number {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new ApiError("El servidor no devolvió la versión guardada del borrador; no se intentó emitir.", 502, "quote_draft_version_missing");
  }
  return version;
}

/** POST /cotizaciones returns the creation RPC row, not the expanded GET detail. */
export interface CotizacionCreada {
  id: string;
  cotizacion_id: string;
  revision_id: string;
  folio_formateado: string;
}

export interface CotizacionResumen {
  id: string; folio_formateado: string; unidad_id: string | null; cliente_id: string | null; revision_id: string;
  numero_revision: number; estado: string; destinatario_nombre: string; destinatario_telefono?: string | null;
  destinatario_correo?: string | null; destinatario_empresa: string | null; numero_serie_snapshot: string | null;
  marca_snapshot: string | null; modelo_snapshot: string | null; anio_snapshot: number | null; vigencia_dias: number;
  vence_en: string | null; total_bruto: number | string | null; moneda: string; creada_en: string; cancelada_en: string | null;
  carroceria: string | null;
}

export interface CotizacionesHoja {
  hoja: { folio_fisico: string; numero_serie: string };
  relacionadas: Array<{ id: string; folio_formateado: string; estado: string; destinatario_nombre: string; destinatario_empresa: string | null; total_bruto: number | string | null; moneda: string; numero_revision: number; vence_en: string | null; vinculo_tipo: "cotizacion" | "aceptacion"; aceptacion_id: string | null; aceptada_en: string | null }>;
  elegibles: Array<{ id: string; folio_formateado: string; estado: string; destinatario_nombre: string; destinatario_empresa: string | null; total_bruto: number | string | null; moneda: string; numero_revision: number; vence_en: string | null; vinculo_tipo: "cotizacion" | "aceptacion"; aceptacion_id: string | null; aceptada_en: string | null; puede_vincularse: boolean; motivo_bloqueo: string | null }>;
  orden_cerrada: boolean; total_relacionadas: number;
}

export function shouldShowNoLinkedQuotes(data: CotizacionesHoja | null, loading: boolean, error: string): boolean {
  return Boolean(data && !loading && !error && data.relacionadas.length === 0);
}

export interface HistorialComercialUnidad { unidad: { numero_serie: string; marca: string | null; modelo: string | null; anio: number | null }; data: Cotizacion[]; total: number; limit: number; offset: number }

export interface TrabajoCotizadoAutorizado {
  folioCotizacion: string;
  revision: number;
  descripcion: string;
  cantidad: string;
  modalidad: string;
  estado: "Autorizado" | "Ajuste autorizado" | "Reemplazo autorizado" | "Retirado";
}

/** Construye solo referencias operativas con aceptación registrada para esta hoja; nunca devuelve importes. */
export function trabajosCotizadosAutorizados(cotizaciones: readonly Cotizacion[], documentoId: string): TrabajoCotizadoAutorizado[] {
  return cotizaciones.flatMap((quote) => {
    const acceptedRevisionIds = [...new Set(quote.aceptaciones.filter((row) => row.documento_corto_id === documentoId).map((row) => row.revision_id))];
    return acceptedRevisionIds.flatMap((revisionId) => {
      const revision = quote.revisiones.find((row) => row.id === revisionId && row.estado === "ACEPTADA");
      if (!revision) return [];
      return quote.conceptos.filter((concept) => concept.revision_id === revision.id).map((concept) => ({
        folioCotizacion: quote.folio_formateado,
        revision: revision.numero_revision,
        descripcion: concept.descripcion_snapshot,
        cantidad: String(concept.cantidad),
        modalidad: concept.modalidad,
        estado: concept.accion_alcance === "RETIRAR" ? "Retirado" as const
          : concept.accion_alcance === "AJUSTAR" ? "Ajuste autorizado" as const
            : concept.accion_alcance === "REEMPLAZAR" ? "Reemplazo autorizado" as const : "Autorizado" as const,
      }));
    });
  });
}

async function request<T>(path: string, accessToken: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/backend-api${path}`, { method: init.method ?? "GET", cache: "no-store", headers: { Authorization: `Bearer ${accessToken}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }), signal: init.signal });
  } catch { throw new ApiError("No se pudo conectar con el backend.", 0); }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const error = body && typeof body === "object" ? body as { error?: unknown; code?: unknown } : {};
    throw new ApiError(typeof error.error === "string" ? error.error : "No se pudo completar la operación.", response.status, typeof error.code === "string" ? error.code : undefined);
  }
  return body as T;
}

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(key, String(value));
  return params.size ? `?${params.toString()}` : "";
}

export async function getCotizaciones(args: { accessToken: string; q?: string; estado?: string; limit?: number; offset?: number; signal?: AbortSignal }): Promise<ApiPage<CotizacionResumen>> {
  const response = await request<ApiPage<CotizacionResumen>>(`/cotizaciones${queryString({ q: args.q, estado: args.estado, limit: args.limit ?? 50, offset: args.offset ?? 0 })}`, args.accessToken, { signal: args.signal });
  return response;
}
export async function getCotizacion(args: { accessToken: string; cotizacionId: string; signal?: AbortSignal }): Promise<Cotizacion> {
  const result = await request<{ data: Cotizacion }>(`/cotizaciones/${encodeURIComponent(args.cotizacionId)}`, args.accessToken, { signal: args.signal });
  if (!isCotizacionDetail(result.data)) throw new ApiError("El detalle recibido no contiene revisiones, conceptos y aceptaciones; no se guardó el borrador.", 502, "invalid_quote_detail_response");
  return result.data;
}
function isCotizacionDetail(value: unknown): value is Cotizacion {
  if (!value || typeof value !== "object") return false;
  const quote = value as Partial<Cotizacion>;
  return typeof quote.id === "string" && typeof quote.revision_id === "string"
    && Array.isArray(quote.revisiones) && Array.isArray(quote.conceptos) && Array.isArray(quote.aceptaciones);
}
export async function createCotizacion(args: { accessToken: string; payload: Record<string, unknown> }): Promise<CotizacionCreada> {
  const result = await request<{ data: CotizacionCreada }>("/cotizaciones", args.accessToken, { method: "POST", body: args.payload });
  const created = result.data;
  if (!created || typeof created.cotizacion_id !== "string" || typeof created.revision_id !== "string" || typeof created.folio_formateado !== "string") {
    throw new ApiError("El servidor no devolvió los identificadores de la cotización creada.", 502, "invalid_quote_create_response");
  }
  return created;
}
export async function createCotizacionAndLoad(args: { accessToken: string; payload: Record<string, unknown> }): Promise<Cotizacion> {
  const created = await createCotizacion(args);
  const detail = await getCotizacion({ accessToken: args.accessToken, cotizacionId: created.cotizacion_id });
  if (detail.id !== created.cotizacion_id || !detail.revisiones.some((revision) => revision.id === created.revision_id)) {
    throw new ApiError("El detalle recibido no corresponde a la revisión que se acaba de crear; reintenta con la misma clave de idempotencia.", 502, "quote_create_detail_mismatch");
  }
  return detail;
}
export async function saveCotizacionDraft(args: { accessToken: string; cotizacionId: string; revisionId: string; payload: Record<string, unknown> }) {
  return (await request<{ data: Record<string, unknown> }>(`/cotizaciones/${encodeURIComponent(args.cotizacionId)}/revisiones/${encodeURIComponent(args.revisionId)}/borrador`, args.accessToken, { method: "PATCH", body: args.payload })).data;
}
export async function postCotizacionAction(args: { accessToken: string; path: string; body?: unknown }) { return (await request<{ data?: Record<string, unknown> }>(args.path, args.accessToken, { method: "POST", body: args.body })).data; }
export async function emitirRevisionCotizacion(args: { accessToken: string; cotizacionId: string; revisionId: string; versionBorrador: number }) {
  if (!Number.isSafeInteger(args.versionBorrador) || args.versionBorrador < 1) {
    throw new ApiError("La versión persistida del borrador no es válida; vuelve a cargar la cotización.", 409, "quote_draft_version_invalid");
  }
  return postCotizacionAction({
    accessToken: args.accessToken,
    path: `/cotizaciones/${encodeURIComponent(args.cotizacionId)}/revisiones/${encodeURIComponent(args.revisionId)}/emitir`,
    body: { version_borrador: args.versionBorrador },
  });
}
export async function getCotizacionesHoja(args: { accessToken: string; documentoId: string; signal?: AbortSignal }): Promise<CotizacionesHoja> {
  return (await request<{ data: CotizacionesHoja }>(`/documentos-cortos/${encodeURIComponent(args.documentoId)}/cotizaciones`, args.accessToken, { signal: args.signal })).data;
}
export async function getHistorialComercialUnidad(args: { accessToken: string; unidadId: string; limit?: number; offset?: number; signal?: AbortSignal }): Promise<HistorialComercialUnidad> {
  return (await request<{ data: HistorialComercialUnidad }>(`/unidades/${encodeURIComponent(args.unidadId)}/historial-comercial${queryString({ limit: args.limit ?? 50, offset: args.offset ?? 0 })}`, args.accessToken, { signal: args.signal })).data;
}

export function formatCotizacionEstado(status: string | null | undefined) {
  const labels: Record<string, string> = { BORRADOR: "Borrador", EMITIDA: "Emitida", ACEPTADA: "Aceptada", RECHAZADA: "Rechazada", CANCELADA: "Cancelada", SUSTITUIDA: "Sustituida", VENCIDA: "Vencida" };
  return status ? labels[status] ?? status : "Sin estado";
}

export function formatCotizacionMoney(value: number | string | null | undefined, currency = "MXN") {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(amount) : "—";
}
