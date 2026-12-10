export interface AuthProfile {
  id: string;
  nombre: string;
  rol: { codigo: string; nombre: string };
  permisos: string[];
}

export interface Cliente {
  id: string;
  nombre: string;
  razon_social: string | null;
  rfc: string | null;
  correo: string | null;
  telefono: string | null;
  activo: boolean;
  creado_en: string;
  actualizado_en: string;
}

export interface Unidad {
  id: string;
  cliente_id: string | null;
  cliente_nombre: string | null;
  numero_serie: string;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  placas: string | null;
  tipo_camion?: string | null;
  color?: string | null;
  chasis?: string | null;
  activo: boolean;
  creado_en: string;
  actualizado_en: string;
}

export type EstadoTrabajo = "en_construccion" | "finalizado";

export interface RecepcionHoja {
  agencia: string | null;
  vendedor: string | null;
  tipo_combustible: string | null;
  nivel_combustible_porcentaje: number | null;
  condiciones_ingreso: string | null;
  observaciones_recepcion: string | null;
  recibido_por_nombre: string | null;
  cliente_nombre_snapshot: string | null;
  cliente_telefono_snapshot: string | null;
  cliente_correo_snapshot: string | null;
  tipo_camion_snapshot: string | null;
  marca_snapshot: string | null;
  modelo_snapshot: string | null;
  anio_snapshot: number | null;
  numero_serie_snapshot: string | null;
  placas_snapshot: string | null;
  color_snapshot: string | null;
  chasis_snapshot: string | null;
  persona_entrega_nombre: string | null;
  persona_recibe_vehiculo_nombre: string | null;
  fecha_hora_entrega_efectiva: string | null;
  observaciones_entrega: string | null;
}

export interface ChecklistItem {
  id: string;
  codigo: string;
  etiqueta: string;
  orden: number;
}

export interface ChecklistVersion {
  id: string;
  codigo: string;
  version: number;
  nombre: string;
  publicada_en: string;
  elementos: ChecklistItem[];
}

export type EstadoInventario = "presente" | "ausente" | "no_aplica";

export interface InventarioItem {
  id: string;
  checklist_elemento_id: string | null;
  codigo_snapshot: string;
  etiqueta_snapshot: string;
  estado_codigo: EstadoInventario | null;
  estado_etiqueta_snapshot: string | null;
  observaciones: string | null;
}

export interface InventarioHoja {
  id: string;
  documento_corto_id: string;
  checklist_version_id: string;
  creado_en: string;
  elementos: InventarioItem[];
}

export interface AceptacionHoja {
  id: string;
  version_texto: string;
  texto_aceptado: string;
  aceptante_nombre: string | null;
  aceptante_tipo: string | null;
  firma_archivo_id: string | null;
  aceptado_en: string;
}

export interface EvidenciaHoja {
  archivo_id: string;
  evidencia_id: string;
  categoria: "fotografia" | "firma" | "documento";
  descripcion: string | null;
  nombre_archivo: string;
  tipo_contenido: string;
  tamano_bytes: number | null;
  sha256: string;
  subida_en: string;
}

export type CategoriaEvidencia = "fotografia" | "firma" | "documento";

export interface SolicitudCargaEvidencia {
  evidencia_id: string;
  categoria: CategoriaEvidencia;
  upload_url: string;
  token: string;
  upload_ticket: string;
  expires_in_seconds: number;
}

export interface ConfirmacionEvidencia {
  archivo_id: string;
  evidencia_id: string;
  categoria: CategoriaEvidencia;
  nombre_archivo: string;
  tipo_contenido: string;
  tamano_bytes: number;
  sha256: string;
}

export interface DocumentoCorto {
  id: string;
  folio_fisico: string;
  folio_fisico_normalizado: string;
  unidad_id: string;
  cliente_id: string | null;
  cliente_nombre: string | null;
  numero_serie: string;
  estado_trabajo: EstadoTrabajo;
  finalizado_en: string | null;
  observaciones: string | null;
  fecha_documento: string | null;
  creado_en: string;
  actualizado_en: string;
  cancelado_en: string | null;
  tipos_servicio?: Array<"fabricacion_nueva" | "reparacion" | "modificacion">;
  orden_fabricacion?: { id: string; folio_digital: string; estado: "en_construccion" | "finalizado"; cancelada: boolean; revision_borrador: number; ultima_version: number | null } | null;
  recepcion?: RecepcionHoja | null;
  inventario?: InventarioHoja | null;
  aceptaciones?: AceptacionHoja[];
  evidencias?: EvidenciaHoja[];
}

export interface Trabajo {
  id: string;
  documento_corto_id: string;
  numero_orden: number;
  descripcion: string;
  estado: EstadoTrabajo;
  finalizado_en: string | null;
  cantidad: string | null;
  unidad_medida: string | null;
  precio_unitario: string | null;
  importe: string | null;
  observaciones: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface ApiPage<T> {
  data: T[];
  limit: number;
  offset: number;
  total: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function responseError(
  response: Response,
  options: { forbiddenMessage?: string; notFoundMessage?: string } = {},
): Promise<ApiError> {
  let body: unknown = {};
  try {
    body = await response.json();
  } catch {
    // A proxy error may not include a JSON body.
  }

  const errorBody = typeof body === "object" && body !== null && !Array.isArray(body)
    ? body as { error?: unknown; code?: unknown }
    : {};
  const code = typeof errorBody.code === "string" ? errorBody.code : undefined;
  const serverMessage = typeof errorBody.error === "string" ? errorBody.error : undefined;
  const messages: Record<number, string> = {
    400: serverMessage ?? "Revisa la información e inténtalo de nuevo.",
    401: "La sesión venció. Inicia sesión nuevamente.",
    403: options.forbiddenMessage ?? "No tienes permiso para realizar esta operación.",
    404: options.notFoundMessage ?? "El cliente ya no existe o dejó de estar disponible.",
    409: serverMessage ?? "El registro entra en conflicto con información existente.",
    422: serverMessage ?? "Revisa los campos marcados e inténtalo de nuevo.",
    502: "El backend no está disponible temporalmente. Inténtalo de nuevo.",
    503: "El backend no está disponible temporalmente. Inténtalo de nuevo.",
    504: "El backend tardó demasiado en responder. Inténtalo de nuevo.",
  };
  return new ApiError(messages[response.status] ?? "No se pudo completar la operación.", response.status, code);
}

export function getUnidades({
  accessToken,
  query,
  clienteId,
  sinCliente,
  limit,
  offset,
  signal,
}: {
  accessToken: string;
  query: string;
  clienteId: string;
  sinCliente?: boolean;
  limit: number;
  offset: number;
  signal?: AbortSignal;
}): Promise<ApiPage<Unidad>> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (query) params.set("q", query);
  if (clienteId) params.set("cliente_id", clienteId);
  if (sinCliente) params.set("sin_cliente", "true");
  return authenticatedGet<ApiPage<Unidad>>(`/unidades?${params.toString()}`, accessToken, {
    signal,
    forbiddenMessage: "Tu cuenta no tiene permiso para consultar unidades.",
    notFoundMessage: "No se encontró el directorio solicitado.",
  });
}

export async function getUnidadByNumeroSerie({ accessToken, numeroSerie, signal }: {
  accessToken: string;
  numeroSerie: string;
  signal?: AbortSignal;
}): Promise<Unidad | null> {
  const params = new URLSearchParams({ numero_serie: numeroSerie.toLocaleUpperCase("es-MX"), limit: "2", offset: "0" });
  const result = await authenticatedGet<ApiPage<Unidad>>(`/unidades?${params.toString()}`, accessToken, {
    signal,
    forbiddenMessage: "Tu cuenta no tiene permiso para consultar unidades.",
  });
  if (result.data.length > 1) throw new ApiError("El número de serie aparece más de una vez en el directorio. Solicita revisión antes de registrar el ingreso.", 409, "duplicate_serial_data");
  return result.data[0] ?? null;
}

export interface CreateUnidadPayload {
  cliente_id: string;
  numero_serie: string;
  numero_serie_confirmacion: string;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  placas: string | null;
  activo: boolean;
}

export type UpdateUnidadPayload = Partial<Omit<CreateUnidadPayload, "cliente_id">> & { cliente_id?: string };

async function writeUnidad<T extends Unidad>({
  path,
  method,
  accessToken,
  payload,
  signal,
}: {
  path: string;
  method: "POST" | "PATCH";
  accessToken: string;
  payload: CreateUnidadPayload | UpdateUnidadPayload;
  signal?: AbortSignal;
}): Promise<Unidad> {
  let response: Response;
  try {
    response = await fetch(`/backend-api${path}`, {
      method,
      cache: "no-store",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    throw new ApiError("No se pudo conectar con el backend. No fue posible confirmar los cambios; vuelve a cargar la unidad antes de reintentar.", 0);
  }

  if (!response.ok) {
    throw await responseError(response, {
      forbiddenMessage: method === "POST"
        ? "Tu cuenta no tiene permiso para registrar unidades."
        : "Tu cuenta no tiene permiso para editar unidades.",
      notFoundMessage: "La unidad o el cliente ya no existe o dejó de estar disponible.",
    });
  }

  try {
    const result = await response.json() as { data?: T };
    if (!result.data?.id) throw new Error("Missing unit");
    return result.data;
  } catch {
    throw new ApiError("El backend respondió, pero no se pudieron confirmar los cambios de la unidad.", response.status);
  }
}

export function createUnidad({
  accessToken,
  payload,
  signal,
}: {
  accessToken: string;
  payload: CreateUnidadPayload;
  signal?: AbortSignal;
}): Promise<Unidad> {
  return writeUnidad({ path: "/unidades", method: "POST", accessToken, payload, signal });
}

export function updateUnidad({
  accessToken,
  unidadId,
  payload,
  signal,
}: {
  accessToken: string;
  unidadId: string;
  payload: UpdateUnidadPayload;
  signal?: AbortSignal;
}): Promise<Unidad> {
  return writeUnidad({ path: `/unidades/${encodeURIComponent(unidadId)}`, method: "PATCH", accessToken, payload, signal });
}

async function authenticatedGet<T>(
  path: string,
  accessToken: string,
  options: { forbiddenMessage?: string; notFoundMessage?: string; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/backend-api${path}`, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: options.signal,
    });
  } catch {
    throw new ApiError("No se pudo conectar con el backend. Verifica que el servicio esté disponible e inténtalo de nuevo.", 0);
  }

  if (!response.ok) {
    throw await responseError(response, options);
  }

  try {
    return await response.json() as T;
  } catch {
    throw new ApiError("El backend devolvió una respuesta que no se pudo leer.", response.status);
  }
}

export async function verifyAccessToken(accessToken: string): Promise<AuthProfile> {
  const [check, profile] = await Promise.all([
    authenticatedGet<{ authenticated: boolean; active: boolean }>("/auth/check", accessToken, {
      forbiddenMessage: "Tu cuenta no tiene un perfil activo en el portal.",
    }),
    authenticatedGet<AuthProfile>("/auth/me", accessToken, {
      forbiddenMessage: "Tu cuenta no tiene un perfil activo en el portal.",
    }),
  ]);
  if (!check.authenticated || !check.active) throw new ApiError("La sesión no está activa.", 403);
  return profile;
}

export function getClientes({
  accessToken,
  query,
  limit,
  offset,
  signal,
}: {
  accessToken: string;
  query: string;
  limit: number;
  offset: number;
  signal?: AbortSignal;
}): Promise<ApiPage<Cliente>> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (query) params.set("q", query);
  return authenticatedGet<ApiPage<Cliente>>(`/clientes?${params.toString()}`, accessToken, { signal });
}

export async function getAllClientes({ accessToken, signal }: { accessToken: string; signal?: AbortSignal }): Promise<Cliente[]> {
  const first = await getClientes({ accessToken, query: "", limit: 100, offset: 0, signal });
  const rows = [...first.data];
  while (rows.length < first.total) {
    const next = await getClientes({ accessToken, query: "", limit: 100, offset: rows.length, signal });
    if (!next.data.length) break;
    rows.push(...next.data);
  }
  return rows;
}

export async function getAllUnidadesForCliente({ accessToken, clienteId, signal }: { accessToken: string; clienteId: string; signal?: AbortSignal }): Promise<Unidad[]> {
  const first = await getUnidades({ accessToken, query: "", clienteId, limit: 100, offset: 0, signal });
  const rows = [...first.data];
  while (rows.length < first.total) {
    const next = await getUnidades({ accessToken, query: "", clienteId, limit: 100, offset: rows.length, signal });
    if (!next.data.length) break;
    rows.push(...next.data);
  }
  return rows;
}

export interface CreateClientePayload {
  nombre: string;
  razon_social: string | null;
  rfc: string | null;
  correo: string | null;
  telefono: string | null;
  activo: boolean;
}

export type UpdateClientePayload = Partial<CreateClientePayload>;

export async function createCliente({
  accessToken,
  payload,
  signal,
}: {
  accessToken: string;
  payload: CreateClientePayload;
  signal?: AbortSignal;
}): Promise<Cliente> {
  let response: Response;
  try {
    response = await fetch("/backend-api/clientes", {
      method: "POST",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    throw new ApiError(
      "No se pudo conectar con el backend. No fue posible confirmar el registro; revisa el directorio antes de volver a enviarlo.",
      0,
    );
  }

  if (!response.ok) {
    throw await responseError(response, {
      forbiddenMessage: "Tu cuenta no tiene permiso para registrar clientes.",
    });
  }

  try {
    const result = await response.json() as { data?: Cliente };
    if (!result.data?.id) throw new Error("Missing created client");
    return result.data;
  } catch {
    throw new ApiError("El backend respondió, pero no se pudo confirmar el cliente registrado.", response.status);
  }
}

export async function updateCliente({
  accessToken,
  clienteId,
  payload,
  signal,
}: {
  accessToken: string;
  clienteId: string;
  payload: UpdateClientePayload;
  signal?: AbortSignal;
}): Promise<Cliente> {
  let response: Response;
  try {
    response = await fetch(`/backend-api/clientes/${encodeURIComponent(clienteId)}`, {
      method: "PATCH",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    throw new ApiError(
      "No se pudo conectar con el backend. No fue posible confirmar los cambios; vuelve a cargar el cliente antes de reintentar.",
      0,
    );
  }

  if (!response.ok) {
    throw await responseError(response, {
      forbiddenMessage: "Tu cuenta no tiene permiso para editar clientes.",
    });
  }

  try {
    const result = await response.json() as { data?: Cliente };
    if (!result.data?.id) throw new Error("Missing updated client");
    return result.data;
  } catch {
    throw new ApiError("El backend respondió, pero no se pudieron confirmar los cambios.", response.status);
  }
}

export interface DocumentoFilters {
  q?: string;
  folioFisico?: string;
  clienteId?: string;
  unidadId?: string;
  estado?: EstadoTrabajo | "";
  cancelada?: boolean | "";
  limit: number;
  offset: number;
  signal?: AbortSignal;
}

export interface CreateDocumentoPayload {
  folio_fisico: string;
  unidad_id?: string;
  numero_serie?: string;
  numero_serie_confirmacion?: string;
  unidad?: {
    tipo_camion?: string | null;
    marca?: string | null;
    modelo?: string | null;
    anio?: number | null;
    placas?: string | null;
    color?: string | null;
    chasis?: string | null;
  };
  cliente_id?: string;
  cliente_nuevo?: Omit<CreateClientePayload, "activo">;
  asociar_cliente_a_unidad?: boolean;
  reactivar_unidad?: boolean;
  tipos_servicio?: Array<"fabricacion_nueva" | "reparacion" | "modificacion">;
  observaciones: string | null;
  fecha_documento: string | null;
  recepcion?: {
    agencia?: string | null;
    vendedor?: string | null;
    combustible?: { tipo?: string | null; nivel_combustible_porcentaje?: number | null };
    condiciones_ingreso?: string | null;
    observaciones?: string | null;
    recibido_por?: { nombre?: string | null };
  };
  inventario?: { checklist_version_id: string; elementos: Array<{ checklist_elemento_id?: string; elemento_adicional?: { codigo: string; etiqueta: string }; estado_codigo: EstadoInventario | null; observaciones: string | null }> };
}

export interface RecepcionPayload {
  agencia?: string | null;
  vendedor?: string | null;
  combustible?: { tipo?: string | null; nivel_combustible_porcentaje?: number | null };
  condiciones_ingreso?: string | null;
  observaciones?: string | null;
  recibido_por?: { nombre?: string | null };
}

export interface DatosEntregaPayload {
  persona_entrega?: { nombre?: string | null };
  persona_recibe_vehiculo?: { nombre?: string | null };
  observaciones?: string | null;
}

export type UpdateDocumentoPayload = Partial<Omit<CreateDocumentoPayload, "cliente_id">> & { cliente_id?: string };

export interface TrabajoPayload {
  descripcion: string;
  cantidad: number | null;
  unidad_medida: string | null;
  precio_unitario: number | null;
  observaciones: string | null;
}

export function getDocumentosCortos({ accessToken, ...filters }: { accessToken: string } & DocumentoFilters): Promise<ApiPage<DocumentoCorto>> {
  const params = new URLSearchParams({ limit: String(filters.limit), offset: String(filters.offset) });
  if (filters.q) params.set("q", filters.q);
  if (filters.folioFisico) params.set("folio_fisico", filters.folioFisico);
  if (filters.clienteId) params.set("cliente_id", filters.clienteId);
  if (filters.unidadId) params.set("unidad_id", filters.unidadId);
  if (filters.estado) params.set("estado_trabajo", filters.estado);
  if (filters.cancelada !== undefined && filters.cancelada !== "") params.set("cancelada", String(filters.cancelada));
  return authenticatedGet<ApiPage<DocumentoCorto>>(`/documentos-cortos?${params}`, accessToken, {
    signal: filters.signal,
    forbiddenMessage: "Tu cuenta no tiene permiso para consultar Hojas de Ingreso.",
    notFoundMessage: "No se encontró el listado de Hojas de Ingreso.",
  });
}

export async function getDocumentoCorto({ accessToken, documentoId, signal }: { accessToken: string; documentoId: string; signal?: AbortSignal }): Promise<DocumentoCorto> {
  const result = await authenticatedGet<{ data?: DocumentoCorto }>(`/documentos-cortos/${encodeURIComponent(documentoId)}`, accessToken, {
    signal, forbiddenMessage: "Tu cuenta no tiene permiso para consultar Hojas de Ingreso.", notFoundMessage: "La Hoja de Ingreso ya no existe o dejó de estar disponible.",
  });
  if (!result.data?.id) throw new ApiError("El backend devolvió una hoja que no se pudo leer.", 502);
  return result.data;
}

export async function getEvidenciasHoja({ accessToken, documentoId, signal }: { accessToken: string; documentoId: string; signal?: AbortSignal }): Promise<EvidenciaHoja[]> {
  const result = await authenticatedGet<{ data?: EvidenciaHoja[] }>(`/documentos-cortos/${encodeURIComponent(documentoId)}/evidencias`, accessToken, {
    signal, forbiddenMessage: "Tu cuenta no tiene permiso para consultar archivos de esta hoja.", notFoundMessage: "La hoja ya no existe o dejó de estar disponible.",
  });
  if (!Array.isArray(result.data)) throw new ApiError("El backend devolvió una lista de archivos que no se pudo leer.", 502);
  return result.data;
}

export async function requestEvidenceUpload({ accessToken, documentoId, payload }: { accessToken: string; documentoId: string; payload: { categoria: "fotografia" | "documento"; nombre_archivo: string; tipo_contenido: string } }): Promise<SolicitudCargaEvidencia> {
  const result = await writePortal<{ data?: SolicitudCargaEvidencia }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/evidencias/cargas`, method: "POST", accessToken, payload, permission: "adjuntar archivos" });
  if (!result.data?.evidencia_id || !result.data.upload_url || !result.data.token || !result.data.upload_ticket) throw new ApiError("El backend no autorizó correctamente la carga del archivo.", 502);
  return result.data;
}

export async function confirmEvidenceUpload({ accessToken, documentoId, evidenciaId, uploadTicket }: { accessToken: string; documentoId: string; evidenciaId: string; uploadTicket: string }): Promise<ConfirmacionEvidencia> {
  const result = await writePortal<{ data?: ConfirmacionEvidencia }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/evidencias/${encodeURIComponent(evidenciaId)}/confirmar`, method: "POST", accessToken, payload: { upload_ticket: uploadTicket }, permission: "confirmar archivos" });
  if (!result.data?.archivo_id || result.data.evidencia_id !== evidenciaId) throw new ApiError("El backend no confirmó el registro del archivo.", 502);
  return result.data;
}

export async function requestEvidenceDownload({ accessToken, documentoId, evidenciaId }: { accessToken: string; documentoId: string; evidenciaId: string }): Promise<string> {
  const result = await writePortal<{ data?: { download_url?: string } }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/evidencias/${encodeURIComponent(evidenciaId)}/descarga`, method: "POST", accessToken, permission: "descargar archivos" });
  if (!result.data?.download_url) throw new ApiError("El backend no generó una descarga temporal.", 502);
  return result.data.download_url;
}

async function writePortal<T>({ path, method, accessToken, payload, permission, signal }: {
  path: string; method: "POST" | "PATCH"; accessToken: string; payload?: unknown; permission: string; signal?: AbortSignal;
}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/backend-api${path}`, {
      method, cache: "no-store", headers: { Authorization: `Bearer ${accessToken}`, ...(payload === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }), signal,
    });
  } catch {
    throw new ApiError("No se pudo conectar con el backend. No fue posible confirmar los cambios; vuelve a cargar la información antes de reintentar.", 0);
  }
  if (!response.ok) throw await responseError(response, { forbiddenMessage: `Tu cuenta no tiene permiso para ${permission}.`, notFoundMessage: "La hoja o el trabajo ya no existe o dejó de estar disponible." });
  if (response.status === 204) return undefined as T;
  try { return await response.json() as T; }
  catch { throw new ApiError("El backend respondió, pero no se pudo leer el resultado.", response.status); }
}

export async function createDocumentoCorto({ accessToken, payload }: { accessToken: string; payload: CreateDocumentoPayload }): Promise<DocumentoCorto> {
  const result = await writePortal<{ data?: DocumentoCorto }>({ path: "/documentos-cortos", method: "POST", accessToken, payload, permission: "registrar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar el registro de la hoja.", 502);
  return result.data;
}

export async function updateDocumentoCorto({ accessToken, documentoId, payload }: { accessToken: string; documentoId: string; payload: UpdateDocumentoPayload }): Promise<DocumentoCorto> {
  const result = await writePortal<{ data?: DocumentoCorto }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}`, method: "PATCH", accessToken, payload, permission: "editar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar la actualización de la hoja.", 502);
  return result.data;
}

export async function finalizeDocumentoCorto({ accessToken, documentoId, entrega }: { accessToken: string; documentoId: string; entrega?: DatosEntregaPayload }): Promise<DocumentoCorto> {
  const payload = entrega && Object.keys(entrega).length ? { entrega } : undefined;
  const result = await writePortal<{ data?: DocumentoCorto }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/finalizar`, method: "POST", accessToken, payload, permission: "finalizar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar la finalización de la hoja.", 502);
  return result.data;
}

export async function getInventarioChecklists({ accessToken, signal }: { accessToken: string; signal?: AbortSignal }): Promise<ChecklistVersion[]> {
  const result = await authenticatedGet<{ data?: ChecklistVersion[] }>("/inventarios/checklists", accessToken, { signal, forbiddenMessage: "Tu cuenta no tiene permiso para consultar los checklists." });
  if (!Array.isArray(result.data)) throw new ApiError("El backend devolvió una lista de checklists que no se pudo leer.", 502);
  return result.data;
}

export async function updateRecepcionHoja({ accessToken, documentoId, payload }: { accessToken: string; documentoId: string; payload: RecepcionPayload }): Promise<RecepcionHoja> {
  const result = await writePortal<{ data?: RecepcionHoja }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/recepcion`, method: "PATCH", accessToken, payload, permission: "editar hojas" });
  if (!result.data) throw new ApiError("No se pudo confirmar la recepción de la hoja.", 502);
  return result.data;
}

export async function createInventarioHoja({ accessToken, documentoId, checklistVersionId }: { accessToken: string; documentoId: string; checklistVersionId: string }): Promise<InventarioHoja> {
  const result = await writePortal<{ data?: InventarioHoja }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/inventario`, method: "POST", accessToken, payload: { checklist_version_id: checklistVersionId, elementos: [] }, permission: "editar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo inicializar el inventario.", 502);
  return result.data;
}

export async function updateInventarioItem({ accessToken, documentoId, itemId, payload }: { accessToken: string; documentoId: string; itemId: string; payload: { estado_codigo?: EstadoInventario | null; observaciones?: string | null } }): Promise<InventarioItem> {
  const result = await writePortal<{ data?: InventarioItem }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/inventario/elementos/${encodeURIComponent(itemId)}`, method: "PATCH", accessToken, payload, permission: "editar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar el cambio del elemento.", 502);
  return result.data;
}

export async function addInventarioItem({ accessToken, documentoId, payload }: { accessToken: string; documentoId: string; payload: { elemento_adicional: { codigo: string; etiqueta: string }; estado_codigo?: EstadoInventario | null; observaciones?: string | null } }): Promise<InventarioItem> {
  const result = await writePortal<{ data?: InventarioItem }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/inventario/elementos`, method: "POST", accessToken, payload, permission: "editar hojas" });
  if (!result.data?.id) throw new ApiError("No se pudo agregar el elemento adicional.", 502);
  return result.data;
}

export async function getTrabajos({ accessToken, documentoId, signal }: { accessToken: string; documentoId: string; signal?: AbortSignal }): Promise<Trabajo[]> {
  const result = await authenticatedGet<{ data?: Trabajo[] }>(`/documentos-cortos/${encodeURIComponent(documentoId)}/trabajos`, accessToken, {
    signal, forbiddenMessage: "Tu cuenta no tiene permiso para consultar los trabajos.", notFoundMessage: "La hoja ya no existe o dejó de estar disponible.",
  });
  if (!Array.isArray(result.data)) throw new ApiError("El backend devolvió una lista de trabajos que no se pudo leer.", 502);
  return result.data;
}

export async function createTrabajo({ accessToken, documentoId, payload }: { accessToken: string; documentoId: string; payload: TrabajoPayload }): Promise<Trabajo> {
  const result = await writePortal<{ data?: Trabajo }>({ path: `/documentos-cortos/${encodeURIComponent(documentoId)}/trabajos`, method: "POST", accessToken, payload, permission: "agregar trabajos" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar el trabajo agregado.", 502);
  return result.data;
}

export async function updateTrabajo({ accessToken, trabajoId, payload }: { accessToken: string; trabajoId: string; payload: Partial<TrabajoPayload> }): Promise<Trabajo> {
  const result = await writePortal<{ data?: Trabajo }>({ path: `/trabajos/${encodeURIComponent(trabajoId)}`, method: "PATCH", accessToken, payload, permission: "editar trabajos" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar la actualización del trabajo.", 502);
  return result.data;
}

export async function finalizeTrabajo({ accessToken, trabajoId }: { accessToken: string; trabajoId: string }): Promise<Trabajo> {
  const result = await writePortal<{ data?: Trabajo }>({ path: `/trabajos/${encodeURIComponent(trabajoId)}/finalizar`, method: "POST", accessToken, permission: "finalizar trabajos" });
  if (!result.data?.id) throw new ApiError("No se pudo confirmar la finalización del trabajo.", 502);
  return result.data;
}
