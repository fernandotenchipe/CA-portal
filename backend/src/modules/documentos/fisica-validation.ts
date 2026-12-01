import { HttpError } from "../../errors.js";
import { validateUuid } from "../../validations/index.js";

export type JsonObject = Record<string, unknown>;

function obj(value: unknown, name = "cuerpo"): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, `${name} debe ser un objeto JSON.`, "invalid_body");
  return value as JsonObject;
}
function keys(value: JsonObject, allowed: string[]): void {
  const key = Object.keys(value).find((name) => !allowed.includes(name));
  if (key) throw new HttpError(400, `Campo no permitido: ${key}.`, "unknown_field");
}
function text(value: unknown, name: string, nullable = true): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || (!nullable && !value.trim())) throw new HttpError(422, `${name} debe ser texto${nullable ? " o null" : " no vacío"}.`, "invalid_field");
  const result = value.trim();
  return result || null;
}
function person(value: unknown, name: string): { usuario_id?: string | null; nombre?: string | null } {
  const input = obj(value, name); keys(input, ["usuario_id", "nombre"]);
  const result: { usuario_id?: string | null; nombre?: string | null } = {};
  if (Object.hasOwn(input, "usuario_id")) result.usuario_id = input.usuario_id === null ? null : validateUuid(String(input.usuario_id), `${name}.usuario_id`);
  if (Object.hasOwn(input, "nombre")) result.nombre = text(input.nombre, `${name}.nombre`);
  return result;
}
export interface ReceptionInput extends JsonObject {
  agencia?: string | null; vendedor?: string | null; tipo_combustible?: string | null;
  nivel_combustible_porcentaje?: number | null; condiciones_ingreso?: string | null;
  observaciones_recepcion?: string | null; recibido_por?: { usuario_id?: string | null; nombre?: string | null };
}
export function validateReception(value: unknown): ReceptionInput {
  const input = obj(value, "recepcion");
  keys(input, ["agencia", "vendedor", "combustible", "condiciones_ingreso", "observaciones", "recibido_por"]);
  const result: ReceptionInput = {};
  if (Object.hasOwn(input, "agencia")) result.agencia = text(input.agencia, "recepcion.agencia");
  if (Object.hasOwn(input, "vendedor")) result.vendedor = text(input.vendedor, "recepcion.vendedor");
  if (Object.hasOwn(input, "condiciones_ingreso")) result.condiciones_ingreso = text(input.condiciones_ingreso, "recepcion.condiciones_ingreso");
  if (Object.hasOwn(input, "observaciones")) result.observaciones_recepcion = text(input.observaciones, "recepcion.observaciones");
  if (Object.hasOwn(input, "recibido_por")) result.recibido_por = person(input.recibido_por, "recibido_por");
  if (Object.hasOwn(input, "combustible")) {
    const fuel = obj(input.combustible, "recepcion.combustible"); keys(fuel, ["tipo", "nivel_combustible_porcentaje"]);
    if (Object.hasOwn(fuel, "tipo")) result.tipo_combustible = text(fuel.tipo, "combustible.tipo");
    if (Object.hasOwn(fuel, "nivel_combustible_porcentaje")) {
      const level = fuel.nivel_combustible_porcentaje;
      if (level !== null && (!Number.isInteger(level) || (level as number) < 0 || (level as number) > 100)) {
        throw new HttpError(422, "nivel_combustible_porcentaje debe ser entero entre 0 y 100, o null.", "invalid_fuel_level");
      }
      result.nivel_combustible_porcentaje = level as number | null;
    }
  }
  return result;
}
export interface HandoffInput extends JsonObject {
  persona_entrega?: { usuario_id?: string | null; nombre?: string | null };
  persona_recibe_vehiculo?: { usuario_id?: string | null; nombre?: string | null };
  observaciones?: string | null;
}
export function validateHandoff(value: unknown): HandoffInput {
  const input = obj(value, "entrega"); keys(input, ["persona_entrega", "persona_recibe_vehiculo", "observaciones"]);
  const result: HandoffInput = {};
  if (Object.hasOwn(input, "persona_entrega")) result.persona_entrega = person(input.persona_entrega, "persona_entrega");
  if (Object.hasOwn(input, "persona_recibe_vehiculo")) result.persona_recibe_vehiculo = person(input.persona_recibe_vehiculo, "persona_recibe_vehiculo");
  if (Object.hasOwn(input, "observaciones")) result.observaciones = text(input.observaciones, "entrega.observaciones");
  return result;
}
export function validateFinalizeInput(value: unknown): HandoffInput | undefined {
  const input = obj(value); keys(input, ["entrega"]);
  return Object.hasOwn(input, "entrega") ? validateHandoff(input.entrega) : undefined;
}
export interface InventoryElementInput {
  checklist_elemento_id?: string; elemento_adicional?: { codigo: string; etiqueta: string };
  estado_codigo?: "presente" | "ausente" | "no_aplica" | null; observaciones?: string | null;
}
export interface InventoryCreateInput { checklist_version_id: string; elementos: InventoryElementInput[]; }
export type InventoryElementOperation = "create" | "update" | "additional";
export function validateInventoryElement(value: unknown, operation: InventoryElementOperation): InventoryElementInput {
  const input = obj(value);
  if (operation !== "create" && Object.hasOwn(input, "checklist_elemento_id")) {
    throw new HttpError(400, "No se permite cambiar un elemento del checklist por esta operación.", "unknown_field");
  }
  const allowedKeys = operation === "create"
    ? ["checklist_elemento_id", "elemento_adicional", "estado_codigo", "observaciones"]
    : operation === "additional"
      ? ["elemento_adicional", "estado_codigo", "observaciones"]
      : ["estado_codigo", "observaciones"];
  keys(input, allowedKeys);
  const result: InventoryElementInput = {};
  if (Object.hasOwn(input, "checklist_elemento_id")) result.checklist_elemento_id = validateUuid(String(input.checklist_elemento_id), "checklist_elemento_id");
  if (Object.hasOwn(input, "elemento_adicional")) {
    if (operation === "update") throw new HttpError(400, "elemento_adicional solo se admite al agregar un elemento.", "unknown_field");
    const element = obj(input.elemento_adicional, "elemento_adicional"); keys(element, ["codigo", "etiqueta"]);
    const code = text(element.codigo, "elemento_adicional.codigo", false)!;
    const label = text(element.etiqueta, "elemento_adicional.etiqueta", false)!;
    result.elemento_adicional = { codigo: code, etiqueta: label };
  }
  if (operation === "create" && Boolean(result.elemento_adicional) === Boolean(result.checklist_elemento_id)) {
    throw new HttpError(422, "Indica exactamente un elemento del checklist o un elemento adicional.", "invalid_inventory_element_source");
  }
  if (operation === "additional" && !result.elemento_adicional) throw new HttpError(422, "elemento_adicional es obligatorio.", "required_field");
  if (Object.hasOwn(input, "estado_codigo")) {
    const state = input.estado_codigo;
    if (state !== null && !["presente", "ausente", "no_aplica"].includes(String(state))) throw new HttpError(422, "estado_codigo debe ser presente, ausente, no_aplica o null.", "invalid_inventory_state");
    result.estado_codigo = state as InventoryElementInput["estado_codigo"];
  }
  if (Object.hasOwn(input, "observaciones")) result.observaciones = text(input.observaciones, "observaciones");
  if (operation === "update" && !Object.hasOwn(input, "estado_codigo") && !Object.hasOwn(input, "observaciones")) throw new HttpError(400, "Envía al menos un campo para actualizar.", "empty_update");
  return result;
}
export function validateInventoryCreate(value: unknown): InventoryCreateInput {
  const input = obj(value, "inventario"); keys(input, ["checklist_version_id", "elementos"]);
  if (!Array.isArray(input.elementos)) throw new HttpError(422, "inventario.elementos debe ser una lista.", "invalid_field");
  const elementos = input.elementos.map((element) => validateInventoryElement(element, "create"));
  const catalogIds = elementos.flatMap((element) => element.checklist_elemento_id ? [element.checklist_elemento_id] : []);
  if (new Set(catalogIds).size !== catalogIds.length) throw new HttpError(422, "Un elemento del checklist no puede repetirse en la captura.", "duplicate_inventory_element");
  return { checklist_version_id: validateUuid(String(input.checklist_version_id ?? ""), "checklist_version_id"), elementos };
}
export function validateAcceptance(value: unknown): { version_texto: string; texto_aceptado: string; aceptante_nombre?: string | null; aceptante_tipo?: string | null; firma_archivo_id?: string | null } {
  const input = obj(value); keys(input, ["version_texto", "texto_aceptado", "aceptante_nombre", "aceptante_tipo", "firma_archivo_id"]);
  const version = text(input.version_texto, "version_texto", false)!;
  const body = text(input.texto_aceptado, "texto_aceptado", false)!;
  if (version.length > 100 || body.length > 20_000) throw new HttpError(422, "Texto o versión excede el tamaño permitido.", "field_too_long");
  const result: ReturnType<typeof validateAcceptance> = { version_texto: version, texto_aceptado: body };
  if (Object.hasOwn(input, "aceptante_nombre")) result.aceptante_nombre = text(input.aceptante_nombre, "aceptante_nombre");
  if (Object.hasOwn(input, "aceptante_tipo")) result.aceptante_tipo = text(input.aceptante_tipo, "aceptante_tipo");
  if (Object.hasOwn(input, "firma_archivo_id")) result.firma_archivo_id = input.firma_archivo_id === null ? null : validateUuid(String(input.firma_archivo_id), "firma_archivo_id");
  return result;
}
export interface EvidenceUploadInput { categoria: "fotografia" | "firma" | "documento"; nombre_archivo: string; tipo_contenido: string; }
export function validateEvidenceUpload(value: unknown): EvidenceUploadInput {
  const input = obj(value); keys(input, ["categoria", "nombre_archivo", "tipo_contenido"]);
  if (!["fotografia", "firma", "documento"].includes(String(input.categoria))) throw new HttpError(422, "categoria debe ser fotografia, firma o documento.", "invalid_evidence_category");
  const name = text(input.nombre_archivo, "nombre_archivo", false)!;
  const type = text(input.tipo_contenido, "tipo_contenido", false)!.toLowerCase();
  if (name.length > 255 || /[\\/\u0000-\u001f]/.test(name)) throw new HttpError(422, "nombre_archivo no es válido.", "invalid_filename");
  return { categoria: input.categoria as EvidenceUploadInput["categoria"], nombre_archivo: name, tipo_contenido: type };
}
export function emptyObjectBody(value: unknown): JsonObject { const input = obj(value); keys(input, []); return input; }
