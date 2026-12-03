import { ApiError, type ApiPage } from "./api.ts";

export type ServiceType = "fabricacion_nueva" | "reparacion" | "modificacion";
export type ComponentState = "pendiente" | "incluido" | "no_aplica";
export type ComponentKey = "piso_1_pulgada" | "piso_1_5_pulgadas" | "piso_con_omega" | "lamina_antiderrapante" | "lamina_lisa"
  | "redila_claro_abierto" | "redila_claro_cerrado" | "redila_materialista" | "puerta_libro" | "puertas_desmontables"
  | "puertas_ganaderas" | "protector_frontal_materialista" | "protector_tipo_laredo" | "luces_led" | "luces_normal"
  | "focos_laterales" | "portaplaca" | "kit_dot" | "estribo_normal_40_pulgadas" | "estribo_ancho_80_pulgadas"
  | "estribo_aluminio_toda_defensa" | "lamina_aluminio_estribo" | "banderolas" | "sirena_reversa" | "caja_herramientas"
  | "cajonera" | "topes_hule" | "loderas" | "estribo_cabina" | "tanques" | "muelles" | "portallantas" | "portarombos";

export interface FabricationSpecs {
  tipo_carroceria?: "plataforma";
  dimensiones?: { largo_pies?: number; ancho_pies?: number; alto_metros?: number };
  componentes?: Partial<Record<Exclude<ComponentKey, "focos_laterales">, ComponentState>> & { focos_laterales?: { estado: ComponentState; cantidad?: number | null } };
  observaciones?: string | null;
  especificaciones_especiales?: string | null;
}

export interface FabricationListRow {
  id: string; documento_corto_id: string; folio_digital: string; estado: "en_construccion" | "finalizado"; cancelada: boolean;
  creado_en: string; actualizado_en: string; revision_borrador: number; folio_fisico: string; estado_hoja: string;
  unidad_id: string; numero_serie: string; tipo_camion: string | null; marca: string | null; modelo: string | null;
  anio: number | null; placas: string | null; color: string | null; chasis: string | null; cliente_id: string; cliente_nombre: string;
  ultima_version: number | null;
}

export interface EligibleSheet {
  documento_corto_id: string; folio_fisico: string; fecha_documento: string | null; unidad_id: string; cliente_id: string;
  cliente_nombre: string; numero_serie: string; tipo_camion: string | null; marca: string | null; modelo: string | null;
  anio: number | null; placas: string | null; color: string | null; chasis: string | null;
}

export interface FabricationEvidence {
  id: string; categoria: "fotografia" | "plano" | "documento_tecnico"; nombre_archivo: string; tipo_contenido: string;
  tamano_bytes: number | null; sha256: string; descripcion: string | null; subida_en: string; eliminada_en: string | null;
  vinculada_a_version?: boolean;
}

export interface FabricationOrder extends FabricationListRow {
  especificaciones_borrador: FabricationSpecs; finalizado_en: string | null; cancelado_en: string | null; motivo_cancelacion: string | null;
  hoja: { id: string; folio_fisico: string; fecha_documento: string | null; estado: string };
  cliente: { id: string; nombre: string; razon_social: string | null };
  camion: { id: string; numero_serie: string; tipo_camion: string | null; marca: string | null; modelo: string | null; anio: number | null; placas: string | null; color: string | null; chasis: string | null };
  tipos_servicio: ServiceType[]; evidencias: FabricationEvidence[];
  ultima_version_detalle: { id: string; numero_version: number; revision_borrador: number; creada_en: string } | null;
}

export interface FabricationVersion {
  id: string; numero_version: number; version_esquema: number; especificaciones: FabricationSpecs; revision_borrador: number;
  contexto_snapshot: Record<string, unknown>; creada_en: string; es_excepcional: boolean; archivos: FabricationEvidence[];
}

export interface FabricationPrintDocument {
  folio: string;
  folioHoja: string;
  version: number;
  fecha: string;
  cliente: string;
  razonSocial: string;
  camion: Array<{ label: string; value: string }>;
  dimensiones: Array<{ label: string; value: string }>;
  componentes: Array<{ group: string; label: string; state: string; quantity?: number }>;
  observaciones: string;
  especificacionesEspeciales: string;
}

function snapshotRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function textValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function buildFabricationPrintDocument(version: FabricationVersion): FabricationPrintDocument {
  const context = version.contexto_snapshot ?? {};
  const sheet = snapshotRecord(context.hoja_trabajo);
  const client = snapshotRecord(context.cliente);
  const truck = snapshotRecord(context.camion);
  const specs = version.especificaciones ?? {};
  const dimensions = specs.dimensiones ?? {};
  const componentSpecs = specs.componentes ?? {};
  const components = PLATFORM_COMPONENTS.flatMap((item) => {
    const raw = componentSpecs[item.key];
    const state = typeof raw === "string" ? raw : raw && typeof raw === "object" && "estado" in raw ? raw.estado : null;
    if (state !== "incluido" && state !== "no_aplica") return [];
    const quantity = raw && typeof raw === "object" && "cantidad" in raw && typeof raw.cantidad === "number" ? raw.cantidad : undefined;
    return [{ group: item.group, label: item.label, state: state === "incluido" ? "Incluido" : "No aplica", ...(quantity === undefined ? {} : { quantity }) }];
  });
  const folio = textValue(context.folio_fabricacion);
  return {
    folio: folio.startsWith("#") ? folio : `#${folio}`,
    folioHoja: textValue(sheet.folio),
    version: version.numero_version,
    fecha: version.creada_en,
    cliente: textValue(client.nombre),
    razonSocial: textValue(client.razon_social),
    camion: [
      { label: "Número de serie", value: textValue(truck.numero_serie) },
      { label: "Tipo", value: textValue(truck.tipo) },
      { label: "Marca", value: textValue(truck.marca) },
      { label: "Modelo", value: textValue(truck.modelo) },
      { label: "Año", value: textValue(truck.anio) },
      { label: "Placas", value: textValue(truck.placas) },
      { label: "Color", value: textValue(truck.color) },
      { label: "Chasis", value: textValue(truck.chasis) },
    ].filter((item) => item.value),
    dimensiones: [
      { label: "Largo exterior", value: dimensions.largo_pies === undefined ? "" : `${dimensions.largo_pies} pies` },
      { label: "Ancho exterior", value: dimensions.ancho_pies === undefined ? "" : `${dimensions.ancho_pies} pies` },
      { label: "Alto exterior", value: dimensions.alto_metros === undefined ? "" : `${dimensions.alto_metros} metros` },
    ].filter((item) => item.value),
    componentes: components,
    observaciones: specs.observaciones ?? "",
    especificacionesEspeciales: specs.especificaciones_especiales ?? "",
  };
}

export function isFabricationVersion(value: unknown): value is FabricationVersion {
  if (!value || typeof value !== "object") return false;
  const version = value as Partial<FabricationVersion>;
  return typeof version.id === "string" && typeof version.numero_version === "number"
    && typeof version.creada_en === "string" && Boolean(version.especificaciones && typeof version.especificaciones === "object")
    && Boolean(version.contexto_snapshot && typeof version.contexto_snapshot === "object");
}

export interface EvidenceUploadRequest {
  evidencia_id: string; categoria: FabricationEvidence["categoria"]; upload_url: string; token: string; upload_ticket: string; expires_in_seconds: number;
}

export const MAX_FABRICATION_EVIDENCE_BYTES = 20 * 1024 * 1024;
const fabricationEvidenceMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export function validateFabricationEvidenceFile(file: Pick<File, "name" | "type" | "size">): string | null {
  if (!file.name.trim() || file.name.trim().length > 240) return "El nombre del archivo debe tener entre 1 y 240 caracteres.";
  if (!Number.isSafeInteger(file.size) || file.size < 1) return "El archivo está vacío o su tamaño no es válido.";
  if (!fabricationEvidenceMimeTypes.has(file.type.trim().toLowerCase())) return "Formato no permitido. Selecciona JPG, PNG, WebP o PDF.";
  if (file.size > MAX_FABRICATION_EVIDENCE_BYTES) return "El archivo supera el límite predeterminado de 20 MiB. El servidor puede aplicar un límite menor.";
  return null;
}

export function canUploadFabricationEvidence(args: { canEdit: boolean; closed: boolean; busy: boolean; pending: boolean; file: Pick<File, "name" | "type" | "size"> | null }): boolean {
  return args.canEdit && !args.closed && !args.busy && !args.pending && args.file !== null && validateFabricationEvidenceFile(args.file) === null;
}

const permissions = {
  consultar: "ordenes_fabricacion.consultar", crear: "ordenes_fabricacion.crear", editar: "ordenes_fabricacion.editar",
  confirmar: "ordenes_fabricacion.confirmar", finalizar: "ordenes_fabricacion.finalizar", cancelar: "ordenes_fabricacion.cancelar",
  descargar: "ordenes_fabricacion.descargar", imprimir: "ordenes_fabricacion.imprimir",
} as const;
export type FabricationOperation = keyof typeof permissions;
export function canUseFabrication(values: readonly string[], action: FabricationOperation): boolean { return values.includes(permissions[action]); }

export const SERVICE_OPTIONS: Array<{ value: ServiceType; label: string }> = [
  { value: "fabricacion_nueva", label: "Fabricación nueva" }, { value: "reparacion", label: "Reparación" }, { value: "modificacion", label: "Modificación" },
];

export const PLATFORM_COMPONENTS: Array<{ key: ComponentKey; label: string; group: string }> = [
  { key: "piso_1_pulgada", label: 'Piso de 1"', group: "Piso" },
  { key: "piso_1_5_pulgadas", label: 'Piso de 1½"', group: "Piso" },
  { key: "piso_con_omega", label: "Piso con Omega", group: "Piso" },
  { key: "lamina_antiderrapante", label: "Lámina antiderrapante", group: "Piso" },
  { key: "lamina_lisa", label: "Lámina lisa", group: "Piso" },
  { key: "redila_claro_abierto", label: "Claro abierto", group: "Redilas" },
  { key: "redila_claro_cerrado", label: "Claro cerrado", group: "Redilas" },
  { key: "redila_materialista", label: "Materialista", group: "Redilas" },
  { key: "puerta_libro", label: "Libro", group: "Tipo de puertas" },
  { key: "puertas_desmontables", label: "Desmontables", group: "Tipo de puertas" },
  { key: "puertas_ganaderas", label: "Ganaderas", group: "Tipo de puertas" },
  { key: "protector_frontal_materialista", label: "Materialista", group: "Protectores frontales" },
  { key: "protector_tipo_laredo", label: "Protector tipo Laredo", group: "Protectores frontales" },
  { key: "luces_led", label: "LED", group: "Luces" }, { key: "luces_normal", label: "Normal", group: "Luces" },
  { key: "focos_laterales", label: "Focos laterales", group: "Luces" }, { key: "portaplaca", label: "Portaplaca", group: "Luces" },
  { key: "kit_dot", label: "Kit D.O.T.", group: "Luces" },
  { key: "estribo_normal_40_pulgadas", label: 'Estribo normal de 40"', group: "Defensa" },
  { key: "estribo_ancho_80_pulgadas", label: 'Estribo ancho de 80"', group: "Defensa" },
  { key: "estribo_aluminio_toda_defensa", label: "Estribo de aluminio en toda la defensa", group: "Defensa" },
  { key: "lamina_aluminio_estribo", label: "Lámina de aluminio en el estribo", group: "Defensa" },
  { key: "banderolas", label: "Banderolas", group: "Accesorios" }, { key: "sirena_reversa", label: "Sirena de reversa", group: "Accesorios" },
  { key: "caja_herramientas", label: "Caja de herramientas", group: "Accesorios" }, { key: "cajonera", label: "Cajonera", group: "Accesorios" },
  { key: "topes_hule", label: "Topes de hule", group: "Accesorios" }, { key: "loderas", label: "Loderas", group: "Accesorios" },
  { key: "estribo_cabina", label: "Estribo en cabina", group: "Accesorios" }, { key: "tanques", label: "Tanques", group: "Accesorios" },
  { key: "muelles", label: "Muelles", group: "Accesorios" }, { key: "portallantas", label: "Portallantas", group: "Accesorios" },
  { key: "portarombos", label: "Portarombos", group: "Accesorios" },
];

export function validateServiceSelection(values: readonly string[]): string | null {
  return new Set(values).size !== values.length || values.some((value) => !SERVICE_OPTIONS.some((item) => item.value === value))
    ? "La clasificación contiene un servicio no válido." : null;
}

export function updateServiceTypes(current: readonly ServiceType[], value: ServiceType, checked: boolean): ServiceType[] {
  return checked
    ? current.includes(value) ? [...current] : [...current, value]
    : current.filter((item) => item !== value);
}

export function updateSelectedId(current: readonly string[], id: string, checked: boolean): string[] {
  return checked
    ? current.includes(id) ? [...current] : [...current, id]
    : current.filter((item) => item !== id);
}

function comparableDraft(specifications: FabricationSpecs): FabricationSpecs {
  const result: FabricationSpecs = { ...specifications };
  if (result.tipo_carroceria === "plataforma") delete result.tipo_carroceria;
  if (!result.observaciones) delete result.observaciones;
  if (!result.especificaciones_especiales) delete result.especificaciones_especiales;
  if (result.dimensiones) {
    const dimensions = Object.fromEntries(Object.entries(result.dimensiones).filter(([, value]) => value !== undefined));
    if (Object.keys(dimensions).length) result.dimensiones = dimensions as NonNullable<FabricationSpecs["dimensiones"]>;
    else delete result.dimensiones;
  }
  if (result.componentes) {
    const components = Object.fromEntries(Object.entries(result.componentes).filter(([, value]) => value !== undefined && value !== "pendiente" && !(value && typeof value === "object" && value.estado === "pendiente")));
    if (Object.keys(components).length) result.componentes = components as NonNullable<FabricationSpecs["componentes"]>;
    else delete result.componentes;
  }
  return result;
}

export function sameFabricationDraft(left: FabricationSpecs, right: FabricationSpecs): boolean {
  const canonicalJson = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonicalJson)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)).map(([key, item]) => [key, canonicalJson(item)]))
      : value;
  return JSON.stringify(canonicalJson(comparableDraft(left))) === JSON.stringify(canonicalJson(comparableDraft(right)));
}

export function validatePlatformDraft(specs: FabricationSpecs): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const key of ["largo_pies", "ancho_pies", "alto_metros"] as const) {
    const value = specs.dimensiones?.[key];
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) errors[key] = "Captura una dimensión mayor que cero.";
  }
  const lights = specs.componentes?.focos_laterales;
  if (lights?.estado === "incluido" && (!Number.isSafeInteger(lights.cantidad) || (lights.cantidad ?? 0) < 1)) errors.focos_laterales = "Indica una cantidad entera positiva de focos laterales.";
  return errors;
}

export function completePlatformSpecifications(specs: FabricationSpecs): boolean {
  const dimensions = specs.dimensiones;
  return specs.tipo_carroceria === "plataforma"
    && ["largo_pies", "ancho_pies", "alto_metros"].every((key) => {
      const value = dimensions?.[key as keyof typeof dimensions];
      return typeof value === "number" && Number.isFinite(value) && value > 0;
    })
    && Object.keys(validatePlatformDraft(specs)).length === 0;
}

export function fabricationErrorMessage(error: unknown, fallback = "No se pudo completar la operación."): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 401) return "La sesión venció. Inicia sesión nuevamente.";
  if (error.status === 403) return "Tu perfil no tiene permiso para esta operación.";
  if (error.status === 404) return "La Hoja, Orden o archivo ya no está disponible.";
  if (error.code === "fabrication_order_exists") return "Esta Hoja ya tiene una Orden de Fabricación.";
  if (error.code === "draft_revision_conflict" || error.code === "concurrent_operation") return "El borrador cambió en otra operación. Actualiza para revisar la versión del servidor antes de guardar.";
  if (error.code === "fabrication_pending") return "No se puede finalizar la Hoja mientras la fabricación siga pendiente.";
  if (error.code === "unit_linked_to_fabrication") return "No se puede cambiar la unidad porque ya existe una Orden de Fabricación vinculada.";
  if (error.code === "fabrication_classification_in_use") return "No se puede quitar Fabricación nueva mientras la Orden siga vinculada.";
  if (error.code === "fabrication_evidence_version_locked") return "Este archivo forma parte de una versión confirmada y no puede darse de baja.";
  if (error.code === "fabrication_version_required") return "Primero confirma una versión de las especificaciones.";
  if (error.status === 413) return "El archivo excede el tamaño máximo permitido.";
  if (error.status === 415) return "El formato o contenido del archivo no está permitido.";
  if ([400, 409, 422].includes(error.status)) return error.message;
  if (error.status === 0 || error.status >= 500) return "No se pudo confirmar la respuesta. Actualiza la información antes de repetir la operación.";
  return error.message || fallback;
}

async function apiRequest<T>(path: string, accessToken: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/backend-api" + path, {
      method: init.method ?? "GET", cache: "no-store",
      headers: { Authorization: "Bearer " + accessToken, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }), signal: init.signal,
    });
  } catch {
    throw new ApiError("No se pudo conectar con el backend. Actualiza la información antes de repetir una escritura.", 0);
  }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const parsed = typeof body === "object" && body !== null ? body as { error?: unknown; code?: unknown } : {};
    const statusError = new ApiError("", response.status, typeof parsed.code === "string" ? parsed.code : undefined);
    throw new ApiError(typeof parsed.error === "string" ? parsed.error : fabricationErrorMessage(statusError), response.status, statusError.code);
  }
  return body as T;
}

function requireData<T>(result: { data?: T }, message: string): T {
  if (result.data === undefined || result.data === null) throw new ApiError(message, 502);
  return result.data;
}

function queryString(args: { q?: string; limit: number; offset: number; estado?: string; cancelada?: boolean | "" }): string {
  const params = new URLSearchParams({ limit: String(args.limit), offset: String(args.offset) });
  if (args.q) params.set("q", args.q);
  if (args.estado) params.set("estado", args.estado);
  if (args.cancelada !== undefined && args.cancelada !== "") params.set("cancelada", String(args.cancelada));
  return "?" + params.toString();
}

export function getFabricationList(args: { accessToken: string; q?: string; estado?: string; cancelada?: boolean | ""; limit: number; offset: number; signal?: AbortSignal }): Promise<ApiPage<FabricationListRow>> {
  return apiRequest("/ordenes-fabricacion" + queryString(args), args.accessToken, { signal: args.signal });
}

export function getEligibleSheets(args: { accessToken: string; q?: string; limit: number; offset: number; signal?: AbortSignal }): Promise<ApiPage<EligibleSheet>> {
  return apiRequest("/ordenes-fabricacion/hojas-elegibles" + queryString(args), args.accessToken, { signal: args.signal });
}

export async function getFabricationOrder(args: { accessToken: string; orderId: string; signal?: AbortSignal }): Promise<FabricationOrder> {
  return requireData(await apiRequest<{ data?: FabricationOrder }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId), args.accessToken, { signal: args.signal }), "No se pudo leer la Orden.");
}

export async function createFabricationOrder(args: { accessToken: string; sheetId: string }): Promise<FabricationOrder> {
  return requireData(await apiRequest<{ data?: FabricationOrder }>("/ordenes-fabricacion", args.accessToken, { method: "POST", body: { documento_corto_id: args.sheetId } }), "No se pudo confirmar la creación de la Orden.");
}

export async function saveFabricationDraft(args: { accessToken: string; orderId: string; revision: number; specifications: FabricationSpecs }): Promise<FabricationOrder> {
  return requireData(await apiRequest<{ data?: FabricationOrder }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/borrador", args.accessToken, { method: "PATCH", body: { revision_borrador: args.revision, especificaciones: args.specifications } }), "No se pudo confirmar el borrador.");
}

export async function confirmFabrication(args: { accessToken: string; orderId: string; revision: number; fileIds?: string[] }): Promise<{ version: FabricationVersion; orden: FabricationOrder }> {
  return requireData(await apiRequest<{ data?: { version: FabricationVersion; orden: FabricationOrder } }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/confirmar", args.accessToken, { method: "POST", body: { revision_borrador: args.revision, archivos: args.fileIds ?? [] } }), "No se pudo confirmar la versión.");
}

export async function getFabricationVersions(args: { accessToken: string; orderId: string; signal?: AbortSignal }): Promise<FabricationVersion[]> {
  return requireData(await apiRequest<{ data?: FabricationVersion[] }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/versiones", args.accessToken, { signal: args.signal }), "No se pudo leer el historial.");
}

export async function finalizeFabrication(args: { accessToken: string; orderId: string }): Promise<FabricationOrder> {
  return requireData(await apiRequest<{ data?: FabricationOrder }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/finalizar", args.accessToken, { method: "POST" }), "No se pudo finalizar la fabricación.");
}

export async function cancelFabrication(args: { accessToken: string; orderId: string; reason: string }): Promise<FabricationOrder> {
  return requireData(await apiRequest<{ data?: FabricationOrder }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/cancelar", args.accessToken, { method: "POST", body: { motivo: args.reason } }), "No se pudo cancelar la fabricación.");
}

export async function getFabricationEvidence(args: { accessToken: string; orderId: string; signal?: AbortSignal }): Promise<FabricationEvidence[]> {
  return requireData(await apiRequest<{ data?: FabricationEvidence[] }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/evidencias", args.accessToken, { signal: args.signal }), "No se pudo consultar los archivos.");
}

export async function requestFabricationEvidenceUpload(args: { accessToken: string; orderId: string; category: FabricationEvidence["categoria"]; file: Pick<File, "name" | "type"> }): Promise<EvidenceUploadRequest> {
  return requireData(await apiRequest<{ data?: EvidenceUploadRequest }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/evidencias/cargas", args.accessToken, { method: "POST", body: { categoria: args.category, nombre_archivo: args.file.name, tipo_contenido: args.file.type } }), "No se pudo solicitar la carga.");
}

export async function confirmFabricationEvidence(args: { accessToken: string; orderId: string; evidenceId: string; ticket: string }): Promise<Record<string, unknown>> {
  return requireData(await apiRequest<{ data?: Record<string, unknown> }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/evidencias/" + encodeURIComponent(args.evidenceId) + "/confirmar", args.accessToken, { method: "POST", body: { upload_ticket: args.ticket } }), "No se pudo confirmar el archivo.");
}

export async function downloadFabricationEvidence(args: { accessToken: string; orderId: string; evidenceId: string }): Promise<string> {
  const result = requireData(await apiRequest<{ data?: { download_url?: string } }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/evidencias/" + encodeURIComponent(args.evidenceId) + "/descarga", args.accessToken, { method: "POST" }), "No se pudo preparar la descarga.");
  if (!result.download_url) throw new ApiError("No se recibió una descarga temporal.", 502);
  return result.download_url;
}

export async function deleteFabricationEvidence(args: { accessToken: string; orderId: string; evidenceId: string }): Promise<void> {
  await apiRequest("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/evidencias/" + encodeURIComponent(args.evidenceId) + "/eliminar", args.accessToken, { method: "POST" });
}

export async function logFabricationPrint(args: { accessToken: string; orderId: string }): Promise<Record<string, unknown>> {
  return requireData(await apiRequest<{ data?: Record<string, unknown> }>("/ordenes-fabricacion/" + encodeURIComponent(args.orderId) + "/impresiones", args.accessToken, { method: "POST" }), "No se pudo registrar la solicitud de impresión.");
}

export async function getSheetServiceTypes(args: { accessToken: string; sheetId: string; signal?: AbortSignal }): Promise<ServiceType[]> {
  return requireData(await apiRequest<{ data?: ServiceType[] }>("/documentos-cortos/" + encodeURIComponent(args.sheetId) + "/servicios", args.accessToken, { signal: args.signal }), "No se pudo leer la clasificación.");
}

export async function replaceSheetServiceTypes(args: { accessToken: string; sheetId: string; types: ServiceType[] }): Promise<ServiceType[]> {
  const invalid = validateServiceSelection(args.types);
  if (invalid) throw new ApiError(invalid, 422, "invalid_service_types");
  return requireData(await apiRequest<{ data?: ServiceType[] }>("/documentos-cortos/" + encodeURIComponent(args.sheetId) + "/servicios", args.accessToken, { method: "PUT", body: { tipos_servicio: args.types } }), "No se pudo guardar la clasificación.");
}

export async function uploadFabricationEvidence(upload: EvidenceUploadRequest, file: File): Promise<void> {
  const { getSupabaseBrowserClient } = await import("@/lib/supabase-browser");
  const supabase = getSupabaseBrowserClient();
  const configuredUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabase || !configuredUrl) throw new ApiError("La carga privada no está configurada en este navegador.", 0);
  let path: string;
  try {
    const signed = new URL(upload.upload_url);
    const expected = new URL(configuredUrl);
    const prefix = "/storage/v1/object/upload/sign/ca-portal-evidencias/";
    if (signed.origin !== expected.origin || !signed.pathname.startsWith(prefix)) throw new Error("origin");
    path = signed.pathname.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
    if (!path.startsWith("ordenes-fabricacion/") || path.split("/").some((part) => !part || part === "." || part === "..")) throw new Error("path");
  } catch {
    throw new ApiError("El servidor devolvió una ruta de carga no válida.", 502);
  }
  const { error } = await supabase.storage.from("ca-portal-evidencias").uploadToSignedUrl(path, upload.token, file, { contentType: file.type, upsert: false });
  if (error) throw new ApiError("No se pudo transferir el archivo privado.", 0);
}
