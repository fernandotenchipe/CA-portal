import { HttpError } from "../../errors.js";
import { validateUuid } from "../../validations/index.js";

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "El cuerpo debe ser un objeto JSON.", "invalid_body");
  return value as JsonObject;
}

function keys(value: JsonObject, allowed: string[]): void {
  const invalid = Object.keys(value).find((key) => !allowed.includes(key));
  if (invalid) throw new HttpError(400, `Campo no permitido: ${invalid}.`, "unknown_field");
}

function text(value: unknown, field: string, max = 160): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new HttpError(422, `${field} es obligatorio y debe tener hasta ${max} caracteres.`, "invalid_field");
  return value.trim();
}

function number(value: unknown, field: string, min: number, max: number, optional = false): number | null {
  if (optional && (value === undefined || value === null || value === "")) return null;
  const result = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(result) || result < min || result > max) throw new HttpError(422, `${field} está fuera del rango permitido.`, "invalid_field");
  return result;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new HttpError(422, `${field} debe ser booleano.`, "invalid_field");
  return value;
}

export function validateCatalogFamily(value: unknown) {
  const input = object(value); keys(input, ["codigo", "nombre"]);
  return { codigo: text(input.codigo, "codigo", 40).toUpperCase(), nombre: text(input.nombre, "nombre") };
}

export function validateCatalogModel(value: unknown) {
  const input = object(value); keys(input, ["familia_id", "marca", "modelo", "anio_desde", "anio_hasta"]);
  return {
    familia_id: validateUuid(String(input.familia_id ?? ""), "familia_id"),
    marca: text(input.marca, "marca"), modelo: text(input.modelo, "modelo"),
    anio_desde: number(input.anio_desde, "anio_desde", 1886, 2200, true),
    anio_hasta: number(input.anio_hasta, "anio_hasta", 1886, 2200, true),
  };
}

export function validateCatalogBody(value: unknown) {
  const input = object(value); keys(input, ["codigo", "nombre"]);
  return { codigo: text(input.codigo, "codigo", 40).toUpperCase(), nombre: text(input.nombre, "nombre") };
}

export function validateConfiguration(value: unknown) {
  const input = object(value); keys(input, ["familia_id", "tipo_carroceria_id", "largo_exterior_pies", "ancho_exterior_pies", "altura_exterior_m", "alargado_chasis_pies"]);
  return {
    familia_id: validateUuid(String(input.familia_id ?? ""), "familia_id"),
    tipo_carroceria_id: validateUuid(String(input.tipo_carroceria_id ?? ""), "tipo_carroceria_id"),
    largo_exterior_pies: number(input.largo_exterior_pies, "largo_exterior_pies", 0.1, 100)!,
    ancho_exterior_pies: number(input.ancho_exterior_pies, "ancho_exterior_pies", 0.1, 50)!,
    altura_exterior_m: number(input.altura_exterior_m, "altura_exterior_m", 0.1, 20)!,
    alargado_chasis_pies: number(input.alargado_chasis_pies ?? 0, "alargado_chasis_pies", 0, 50)!,
  };
}

export function validateModelRule(value: unknown) {
  const input = object(value); keys(input, ["modelo_id", "tipo_carroceria_id", "compatible", "largo_min_pies", "largo_max_pies", "ancho_min_pies", "ancho_max_pies", "altura_min_m", "altura_max_m", "alargado_permitido", "nota_tecnica"]);
  const optionalRange = (key: string, max: number) => number(input[key], key, 0, max, true);
  return {
    modelo_id: validateUuid(String(input.modelo_id ?? ""), "modelo_id"),
    tipo_carroceria_id: validateUuid(String(input.tipo_carroceria_id ?? ""), "tipo_carroceria_id"),
    compatible: bool(input.compatible, "compatible"),
    largo_min_pies: optionalRange("largo_min_pies", 100), largo_max_pies: optionalRange("largo_max_pies", 100),
    ancho_min_pies: optionalRange("ancho_min_pies", 50), ancho_max_pies: optionalRange("ancho_max_pies", 50),
    altura_min_m: optionalRange("altura_min_m", 20), altura_max_m: optionalRange("altura_max_m", 20),
    alargado_permitido: input.alargado_permitido === null || input.alargado_permitido === undefined ? null : bool(input.alargado_permitido, "alargado_permitido"),
    nota_tecnica: input.nota_tecnica === null || input.nota_tecnica === undefined ? null : text(input.nota_tecnica, "nota_tecnica", 500),
  };
}

export function validateAccessory(value: unknown) {
  const input = object(value); keys(input, ["codigo", "nombre", "clase", "permite_precio_manual", "tasa_iva_manual"]);
  const clase = input.clase;
  if (clase !== "ACCESORIO" && clase !== "CARGO_ESPECIAL") throw new HttpError(422, "clase no es válida.", "invalid_field");
  return {
    codigo: text(input.codigo, "codigo", 40).toUpperCase(), nombre: text(input.nombre, "nombre"), clase,
    permite_precio_manual: input.permite_precio_manual === undefined ? false : bool(input.permite_precio_manual, "permite_precio_manual"),
    tasa_iva_manual: number(input.tasa_iva_manual, "tasa_iva_manual", 0, 1, true),
  };
}

export function validateAccessoryAssignment(value: unknown) {
  const input = object(value); keys(input, ["configuracion_id", "modelo_id", "accesorio_id", "tratamiento", "unidad_medida", "cantidad"]);
  const tratamiento = input.tratamiento;
  if (!(["INCLUIDO", "OPCIONAL", "OBLIGATORIO"] as unknown[]).includes(tratamiento)) throw new HttpError(422, "tratamiento no es válido.", "invalid_field");
  const unidad = input.unidad_medida;
  if (!(["PIEZA", "PIE_LINEAL", "FIJO"] as unknown[]).includes(unidad)) throw new HttpError(422, "unidad_medida no es válida.", "invalid_field");
  return {
    configuracion_id: validateUuid(String(input.configuracion_id ?? ""), "configuracion_id"),
    modelo_id: input.modelo_id ? validateUuid(String(input.modelo_id), "modelo_id") : null,
    accesorio_id: validateUuid(String(input.accesorio_id ?? ""), "accesorio_id"),
    tratamiento, unidad_medida: unidad, cantidad: number(input.cantidad ?? 1, "cantidad", 0.001, 100000)!,
  };
}

export function validateBaseTariff(value: unknown) {
  const input = object(value); keys(input, ["configuracion_id", "vigente_desde", "modo_vigencia", "estado", "base_bruta", "modalidad", "tasa_iva", "motivo"]);
  const mode = input.modo_vigencia ?? "PROGRAMADA";
  if (mode !== "INMEDIATA" && mode !== "PROGRAMADA") throw new HttpError(422, "modo_vigencia no es válido.", "invalid_field");
  const date = mode === "PROGRAMADA" ? text(input.vigente_desde, "vigente_desde", 40) : null;
  if (date !== null && !Number.isFinite(Date.parse(date))) throw new HttpError(422, "vigente_desde debe ser fecha ISO válida.", "invalid_field");
  if (date !== null && Date.parse(date) <= Date.now()) throw new HttpError(422, "La fecha de vigencia programada debe ser futura.", "invalid_tariff_effective_at");
  const estado = input.estado;
  if (estado !== "CON_PRECIO" && estado !== "SIN_PRECIO" && estado !== "RETIRADA") throw new HttpError(422, "estado de tarifa no es válido.", "invalid_field");
  const modalidad = input.modalidad;
  if (modalidad !== null && modalidad !== undefined && modalidad !== "FIJO" && modalidad !== "PIEZA" && modalidad !== "PIE_LINEAL") throw new HttpError(422, "modalidad no es válida.", "invalid_field");
  return {
    configuracion_id: validateUuid(String(input.configuracion_id ?? ""), "configuracion_id"), modo_vigencia: mode, vigente_desde: date,
    estado, base_bruta: number(input.base_bruta, "base_bruta", 0, 100000000, estado !== "CON_PRECIO"),
    modalidad: modalidad ?? null, tasa_iva: number(input.tasa_iva, "tasa_iva", 0, 1, estado !== "CON_PRECIO"),
    motivo: text(input.motivo, "motivo", 500),
  };
}

export function validateAccessoryTariff(value: unknown) {
  const input = object(value); keys(input, ["configuracion_accesorio_id", "vigente_desde", "modo_vigencia", "estado", "precio_bruto", "tasa_iva", "motivo"]);
  const mode = input.modo_vigencia ?? "PROGRAMADA";
  if (mode !== "INMEDIATA" && mode !== "PROGRAMADA") throw new HttpError(422, "modo_vigencia no es válido.", "invalid_field");
  const date = mode === "PROGRAMADA" ? text(input.vigente_desde, "vigente_desde", 40) : null;
  if (date !== null && !Number.isFinite(Date.parse(date))) throw new HttpError(422, "vigente_desde debe ser fecha ISO válida.", "invalid_field");
  if (date !== null && Date.parse(date) <= Date.now()) throw new HttpError(422, "La fecha de vigencia programada debe ser futura.", "invalid_tariff_effective_at");
  const estado = input.estado;
  if (estado !== "CON_PRECIO" && estado !== "SIN_PRECIO" && estado !== "RETIRADA") throw new HttpError(422, "estado de tarifa no es válido.", "invalid_field");
  return {
    configuracion_accesorio_id: validateUuid(String(input.configuracion_accesorio_id ?? ""), "configuracion_accesorio_id"),
    modo_vigencia: mode, vigente_desde: date, estado, precio_bruto: number(input.precio_bruto, "precio_bruto", 0, 100000000, estado !== "CON_PRECIO"),
    tasa_iva: number(input.tasa_iva, "tasa_iva", 0, 1, estado !== "CON_PRECIO"), motivo: text(input.motivo, "motivo", 500),
  };
}

export function validateQuoteCreate(value: unknown) {
  const input = object(value); keys(input, ["unidad_id", "cliente_id", "modelo_catalogo_id", "configuracion_id", "vigencia_dias", "clave_idempotencia", "destinatario_nombre", "destinatario_telefono", "destinatario_correo", "destinatario_empresa", "cotizacion_origen_id"]);
  const optionalUuid = (field: string) => input[field] === undefined || input[field] === null || input[field] === "" ? null : validateUuid(String(input[field]), field);
  const optionalText = (field: string, max: number) => {
    const value = input[field];
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" || value.trim().length > max) throw new HttpError(422, `${field} debe tener hasta ${max} caracteres.`, "invalid_field");
    return value.trim() || null;
  };
  const vigencia = number(input.vigencia_dias, "vigencia_dias", 1, 365)!;
  if (!Number.isInteger(vigencia)) throw new HttpError(422, "vigencia_dias debe ser entero.", "invalid_field");
  const destinatario = input.destinatario_nombre === undefined || input.destinatario_nombre === null || input.destinatario_nombre === "" ? null : text(input.destinatario_nombre, "destinatario_nombre", 160);
  const modelo = optionalUuid("modelo_catalogo_id"), configuracion = optionalUuid("configuracion_id");
  if (modelo !== null && configuracion === null) throw new HttpError(422, "La configuración de carrocería es obligatoria cuando se selecciona un modelo.", "invalid_field");
  return {
    unidad_id: optionalUuid("unidad_id"), cliente_id: optionalUuid("cliente_id"),
    modelo_catalogo_id: modelo, configuracion_id: configuracion,
    vigencia_dias: vigencia, clave_idempotencia: validateUuid(String(input.clave_idempotencia ?? ""), "clave_idempotencia"),
    destinatario_nombre: destinatario, destinatario_telefono: optionalText("destinatario_telefono", 40),
    destinatario_correo: optionalText("destinatario_correo", 254), destinatario_empresa: optionalText("destinatario_empresa", 200),
    cotizacion_origen_id: optionalUuid("cotizacion_origen_id"),
  };
}

export function validateDraft(value: unknown) {
  const input = object(value); keys(input, ["version_borrador", "observaciones", "accesorios", "trabajos"]);
  const version = number(input.version_borrador, "version_borrador", 1, 2147483647)!;
  if (!Number.isInteger(version)) throw new HttpError(422, "version_borrador debe ser entero.", "invalid_revision");
  const accesoriosInput = input.accesorios ?? [];
  if (!Array.isArray(accesoriosInput) || accesoriosInput.length > 80) throw new HttpError(422, "accesorios debe ser una lista de hasta 80 elementos.", "invalid_field");
  const ids = new Set<string>();
  const accesorios = accesoriosInput.map((value) => {
    const item = object(value); keys(item, ["id", "cantidad", "precio_unitario_bruto", "motivo"]);
    const id = validateUuid(String(item.id ?? ""), "accesorio_id");
    if (ids.has(id)) throw new HttpError(422, "No repitas el mismo accesorio en una revisión.", "duplicate_accessory");
    ids.add(id);
    const precio = item.precio_unitario_bruto === undefined ? undefined : number(item.precio_unitario_bruto, "precio_unitario_bruto", 0, 100000000)!;
    return { id, ...(item.cantidad === undefined ? {} : { cantidad: number(item.cantidad, "cantidad", 0.001, 100000)! }), ...(precio === undefined ? {} : { precio_unitario_bruto: precio }), ...(item.motivo === undefined ? {} : { motivo: text(item.motivo, "motivo", 500) }) };
  });
  const observaciones = input.observaciones === null || input.observaciones === undefined ? null : text(input.observaciones, "observaciones", 4000);
  const trabajosInput = input.trabajos ?? [];
  if (!Array.isArray(trabajosInput) || trabajosInput.length > 120) throw new HttpError(422, "trabajos debe ser una lista de hasta 120 elementos.", "invalid_field");
  const trabajos = trabajosInput.map((raw) => {
    const item = object(raw);
    keys(item, ["tipo", "descripcion", "cantidad", "modalidad", "precio_unitario_capturado", "precio_unitario_bruto", "modo_captura_precio", "tasa_iva", "motivo", "accesorio_id", "accion_alcance", "concepto_referencia_id", "motivo_ajuste"]);
    const tipo = typeof item.tipo === "string" ? item.tipo.toUpperCase() : "";
    if (!["REPARACION", "MODIFICACION", "INSTALACION"].includes(tipo)) throw new HttpError(422, "tipo de trabajo manual no es válido.", "invalid_field");
    const modalidad = item.modalidad;
    if (!["FIJO", "PIEZA", "PIE_LINEAL"].includes(String(modalidad))) throw new HttpError(422, "modalidad no es válida.", "invalid_field");
    const modo = item.modo_captura_precio ?? "INCLUYE_IVA";
    if (modo !== "INCLUYE_IVA" && modo !== "MAS_IVA") throw new HttpError(422, "modo_captura_precio no es válido.", "invalid_field");
    const accion = item.accion_alcance ?? "AUTORIZAR";
    if (!["AUTORIZAR", "AJUSTAR", "RETIRAR", "REEMPLAZAR"].includes(String(accion))) throw new HttpError(422, "accion_alcance no es válida.", "invalid_field");
    const optionalUuid = (key: string) => item[key] === undefined || item[key] === null || item[key] === "" ? null : validateUuid(String(item[key]), key);
    const reason = (key: string) => item[key] === undefined || item[key] === null ? null : text(item[key], key, 1000);
    const precio = item.precio_unitario_capturado ?? item.precio_unitario_bruto;
    const referencia = optionalUuid("concepto_referencia_id");
    const motivoAjuste = reason("motivo_ajuste");
    const motivo = reason("motivo");
    if (accion === "AUTORIZAR" && (referencia !== null || !motivo)) throw new HttpError(422,"Un trabajo nuevo requiere motivo y no debe referenciar otro concepto.","invalid_scope_change");
    if (accion !== "AUTORIZAR" && (!referencia || !motivoAjuste)) throw new HttpError(422,"Un ajuste, retiro o reemplazo requiere concepto de origen y motivo.","invalid_scope_change");
    return {
      tipo, descripcion: text(item.descripcion, "descripcion", 1000),
      cantidad: number(item.cantidad, "cantidad", 0.001, 100000)!, modalidad,
      precio_unitario_capturado: number(precio, "precio_unitario_capturado", 0, 100000000)!,
      modo_captura_precio: modo, tasa_iva: number(item.tasa_iva, "tasa_iva", 0, 1)!,
      motivo, accesorio_id: optionalUuid("accesorio_id"), accion_alcance: accion,
      concepto_referencia_id: referencia, motivo_ajuste: motivoAjuste,
    };
  });
  return { version_borrador: version, observaciones, accesorios, trabajos };
}

export function validateReason(value: unknown) {
  const input = object(value); keys(input, ["motivo"]);
  return { motivo: text(input.motivo, "motivo", 1000) };
}

export function parseQuoteListQuery(params: URLSearchParams) {
  const q = params.get("q")?.trim() ?? "";
  const limit = Number(params.get("limit") ?? 50), offset = Number(params.get("offset") ?? 0);
  if (q.length > 120 || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new HttpError(400, "Filtros de consulta inválidos.", "invalid_query");
  const estado = params.get("estado");
  if (estado && !["BORRADOR", "EMITIDA", "ACEPTADA", "RECHAZADA", "CANCELADA", "SUSTITUIDA", "VENCIDA"].includes(estado)) throw new HttpError(400, "estado no es válido.", "invalid_query");
  return { q: q || null, estado, limit, offset };
}
