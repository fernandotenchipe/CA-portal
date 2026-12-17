import { HttpError } from "../../errors.js";
import { validateUuid } from "../../validations/index.js";

export type FabricationStatus = "en_construccion" | "finalizado";
export type FabricationLinkFilter = "vinculada" | "pendiente";
export type ServiceType = "fabricacion_nueva" | "reparacion" | "modificacion";
export type JsonObject = Record<string, unknown>;

const serviceTypes = new Set<ServiceType>(["fabricacion_nueva", "reparacion", "modificacion"]);
const simpleComponents = new Set([
  "piso_1_pulgada", "piso_1_5_pulgadas", "piso_con_omega", "lamina_antiderrapante", "lamina_lisa",
  "redila_claro_abierto", "redila_claro_cerrado", "redila_materialista",
  "puerta_libro", "puertas_desmontables", "puertas_ganaderas",
  "protector_frontal_materialista", "protector_tipo_laredo", "luces_led", "luces_normal",
  "portaplaca", "kit_dot", "estribo_normal_40_pulgadas", "estribo_ancho_80_pulgadas",
  "estribo_aluminio_toda_defensa", "lamina_aluminio_estribo", "banderolas", "sirena_reversa",
  "caja_herramientas", "cajonera", "topes_hule", "loderas", "estribo_cabina", "tanques",
  "muelles", "portallantas", "portarombos",
]);
const componentStates = new Set(["pendiente", "incluido", "no_aplica"]);
const mimeExtensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
};

function object(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HttpError(400, `${label} debe ser un objeto JSON.`, "invalid_body");
  }
  return value as JsonObject;
}

function allowKeys(value: JsonObject, allowed: string[]): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new HttpError(400, `Campo no permitido: ${unknown}.`, "unknown_field");
}

function revision(value: unknown, allowZero = true): number {
  if (!Number.isSafeInteger(value) || (value as number) < (allowZero ? 0 : 1)) {
    throw new HttpError(422, "revision_borrador debe ser un entero válido.", "invalid_revision");
  }
  return value as number;
}

export interface FabricationListFilters {
  q: string | null;
  estado: FabricationStatus | null;
  cancelada: boolean | null;
  vinculacion: FabricationLinkFilter | null;
  limit: number;
  offset: number;
}

export function parseFabricationListQuery(params: URLSearchParams): FabricationListFilters {
  const rawLimit = params.get("limit");
  const rawOffset = params.get("offset");
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  const offset = rawOffset === null ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, "limit debe ser un entero entre 1 y 100.", "invalid_limit");
  if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, "offset debe ser un entero no negativo.", "invalid_offset");
  const rawState = params.get("estado");
  if (rawState !== null && rawState !== "en_construccion" && rawState !== "finalizado") {
    throw new HttpError(400, "estado debe ser en_construccion o finalizado.", "invalid_fabrication_state");
  }
  const rawCanceled = params.get("cancelada");
  if (rawCanceled !== null && rawCanceled !== "true" && rawCanceled !== "false") {
    throw new HttpError(400, "cancelada debe ser true o false.", "invalid_canceled_filter");
  }
  const rawLink = params.get("vinculacion");
  if (rawLink !== null && rawLink !== "vinculada" && rawLink !== "pendiente") {
    throw new HttpError(400, "vinculacion debe ser vinculada o pendiente.", "invalid_link_filter");
  }
  const q = params.get("q")?.trim() ?? "";
  if (q.length > 120) throw new HttpError(400, "q no puede exceder 120 caracteres.", "invalid_search");
  return { q: q || null, estado: rawState, cancelada: rawCanceled === null ? null : rawCanceled === "true", vinculacion: rawLink, limit, offset };
}

export function validateCreateOrder(value: unknown): { documento_corto_id?: string; solicitud_id?: string } {
  const input = object(value, "cuerpo");
  allowKeys(input, ["documento_corto_id", "solicitud_id"]);
  if (input.documento_corto_id != null && input.solicitud_id != null) {
    throw new HttpError(422, "Envía documento_corto_id para crear desde una Hoja o solicitud_id para crear sin Hoja, pero no ambos.", "ambiguous_creation_identifiers");
  }
  if (input.documento_corto_id != null) return { documento_corto_id: validateUuid(String(input.documento_corto_id), "documento_corto_id") };
  if (input.solicitud_id == null) throw new HttpError(422, "solicitud_id es obligatorio para crear una Orden sin Hoja.", "required_field");
  return { solicitud_id: validateUuid(String(input.solicitud_id), "solicitud_id") };
}

export function validateLinkOrder(value: unknown): { documento_corto_id: string; revision_borrador: number } {
  const input = object(value, "cuerpo"); allowKeys(input, ["documento_corto_id", "revision_borrador"]);
  return { documento_corto_id: validateUuid(String(input.documento_corto_id), "documento_corto_id"), revision_borrador: revision(input.revision_borrador) };
}

export function validateServiceTypes(value: unknown): ServiceType[] {
  const input = object(value, "cuerpo");
  allowKeys(input, ["tipos_servicio"]);
  if (!Array.isArray(input.tipos_servicio)) throw new HttpError(422, "tipos_servicio debe ser una lista.", "invalid_service_types");
  const unique = new Set<string>();
  for (const type of input.tipos_servicio) {
    if (typeof type !== "string" || !serviceTypes.has(type as ServiceType)) {
      throw new HttpError(422, "tipo de servicio no válido.", "invalid_service_type");
    }
    if (unique.has(type)) throw new HttpError(422, "tipos_servicio no admite duplicados.", "duplicate_service_type");
    unique.add(type);
  }
  return [...unique] as ServiceType[];
}

export interface DraftInput { revision_borrador: number; especificaciones: JsonObject; }

export function validateDraft(value: unknown): DraftInput {
  const input = object(value, "borrador");
  allowKeys(input, ["revision_borrador", "especificaciones"]);
  if (!Object.hasOwn(input, "revision_borrador") || !Object.hasOwn(input, "especificaciones")) {
    throw new HttpError(422, "revision_borrador y especificaciones son obligatorios.", "required_field");
  }
  const specs = validateSpecifications(input.especificaciones, false);
  return { revision_borrador: revision(input.revision_borrador), especificaciones: specs };
}

export function validateConfirm(value: unknown): { revision_borrador: number; archivos: string[] } {
  const input = object(value, "cuerpo");
  allowKeys(input, ["revision_borrador", "archivos"]);
  if (!Object.hasOwn(input, "revision_borrador")) throw new HttpError(422, "revision_borrador es obligatorio.", "required_field");
  const files = input.archivos ?? [];
  if (!Array.isArray(files)) throw new HttpError(422, "archivos debe ser una lista de UUID.", "invalid_files");
  const ids = files.map((id, index) => validateUuid(String(id), `archivos[${index}]`));
  if (new Set(ids).size !== ids.length) throw new HttpError(422, "archivos no admite UUID duplicados.", "duplicate_file");
  return { revision_borrador: revision(input.revision_borrador, false), archivos: ids };
}

export function validateCancellation(value: unknown): { motivo: string } {
  const input = object(value, "cuerpo");
  allowKeys(input, ["motivo"]);
  if (typeof input.motivo !== "string" || !input.motivo.trim()) throw new HttpError(422, "motivo es obligatorio para cancelar.", "required_cancel_reason");
  const motivo = input.motivo.trim();
  if (motivo.length > 1000) throw new HttpError(422, "motivo no puede exceder 1000 caracteres.", "invalid_cancel_reason");
  return { motivo };
}

export interface EvidenceUploadInput {
  categoria: "fotografia" | "plano" | "documento_tecnico";
  nombre_archivo: string;
  tipo_contenido: string;
}

export function validateEvidenceUpload(value: unknown, allowedMimeTypes: ReadonlySet<string>): EvidenceUploadInput {
  const input = object(value, "cuerpo");
  allowKeys(input, ["categoria", "nombre_archivo", "tipo_contenido"]);
  const categories = new Set(["fotografia", "plano", "documento_tecnico"]);
  if (typeof input.categoria !== "string" || !categories.has(input.categoria)) throw new HttpError(422, "categoria no válida.", "invalid_evidence_category");
  if (typeof input.nombre_archivo !== "string" || !input.nombre_archivo.trim() || input.nombre_archivo.trim().length > 240) {
    throw new HttpError(422, "nombre_archivo es obligatorio y admite hasta 240 caracteres.", "invalid_file_name");
  }
  const mime = typeof input.tipo_contenido === "string" ? input.tipo_contenido.trim().toLowerCase() : "";
  if (!allowedMimeTypes.has(mime) || !mimeExtensions[mime]) throw new HttpError(415, "El tipo de archivo no está permitido.", "unsupported_file_type");
  return { categoria: input.categoria as EvidenceUploadInput["categoria"], nombre_archivo: input.nombre_archivo.trim(), tipo_contenido: mime };
}

export function evidenceExtension(mime: string): string | undefined { return mimeExtensions[mime]; }

export function validateSpecifications(value: unknown, complete: boolean): JsonObject {
  const input = object(value, "especificaciones");
  allowKeys(input, ["tipo_carroceria", "dimensiones", "componentes", "observaciones", "especificaciones_especiales"]);
  if (complete && input.tipo_carroceria !== "plataforma") throw new HttpError(422, "tipo_carroceria debe ser plataforma para confirmar.", "required_body_type");
  if (Object.hasOwn(input, "tipo_carroceria") && input.tipo_carroceria !== "plataforma") throw new HttpError(422, "El tipo de carrocería aún no está habilitado.", "unsupported_body_type");

  if (Object.hasOwn(input, "dimensiones")) {
    const dimensions = object(input.dimensiones, "dimensiones");
    allowKeys(dimensions, ["largo_pies", "ancho_pies", "alto_metros"]);
    for (const [key, raw] of Object.entries(dimensions)) {
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) throw new HttpError(422, `${key} debe ser un número positivo.`, "invalid_dimension");
    }
  }
  if (complete) {
    const dimensions = input.dimensiones as JsonObject | undefined;
    if (!dimensions || !["largo_pies", "ancho_pies", "alto_metros"].every((key) => Object.hasOwn(dimensions, key))) {
      throw new HttpError(422, "largo_pies, ancho_pies y alto_metros son obligatorios para confirmar.", "required_dimensions");
    }
  }

  if (Object.hasOwn(input, "componentes")) {
    const components = object(input.componentes, "componentes");
    for (const [key, raw] of Object.entries(components)) {
      if (key === "focos_laterales") {
        const lateralLights = object(raw, "componentes.focos_laterales");
        allowKeys(lateralLights, ["estado", "cantidad"]);
        if (!componentStates.has(String(lateralLights.estado))) throw new HttpError(422, "Estado de focos laterales no válido.", "invalid_component_state");
        if (lateralLights.estado === "incluido") {
          if (!Number.isSafeInteger(lateralLights.cantidad) || (lateralLights.cantidad as number) < 1) throw new HttpError(422, "cantidad de focos laterales debe ser entero positivo cuando se incluyen.", "invalid_component_quantity");
        } else if (Object.hasOwn(lateralLights, "cantidad") && lateralLights.cantidad !== null) {
          throw new HttpError(422, "cantidad solo se captura cuando los focos se incluyen.", "invalid_component_quantity");
        }
      } else if (simpleComponents.has(key)) {
        if (typeof raw !== "string" || !componentStates.has(raw)) throw new HttpError(422, `Estado no válido para ${key}.`, "invalid_component_state");
      } else {
        throw new HttpError(422, `Componente no permitido: ${key}.`, "unknown_component");
      }
    }
  }
  for (const key of ["observaciones", "especificaciones_especiales"]) {
    if (Object.hasOwn(input, key) && input[key] !== null && typeof input[key] !== "string") {
      throw new HttpError(422, `${key} debe ser texto o null.`, "invalid_specification_text");
    }
  }
  return input;
}
