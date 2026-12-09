export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = "request_error",
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function publicDatabaseError(error: unknown): HttpError {
  const databaseError = error as { code?: string; constraint?: string; message?: string };
  const databaseMessage = databaseError?.message ?? "";
  if (databaseError?.code === "23505") {
    if (databaseError.constraint === "unidades_numero_serie_uq") {
      return new HttpError(409, "El número de serie ya está registrado.", "duplicate_serial");
    }
    if (databaseError.constraint === "folios_reservados_normalizado_uq") {
      return new HttpError(409, "El folio físico ya fue utilizado y permanece reservado.", "physical_folio_reserved");
    }
    if (databaseError.constraint === "trabajos_orden_documento_uq") {
      return new HttpError(409, "No se pudo asignar el orden del trabajo por un conflicto concurrente. Inténtalo nuevamente.", "work_order_conflict");
    }
    if (databaseError.constraint === "ordenes_fabricacion_documento_corto_id_key") {
      return new HttpError(409, "La Hoja de Trabajo ya tiene una Orden de Fabricación.", "fabrication_order_exists");
    }
    return new HttpError(409, "El registro entra en conflicto con datos existentes.", "duplicate_record");
  }
  if (databaseError?.code === "23503") {
    return new HttpError(409, "La relación solicitada ya no existe o está en uso.", "foreign_key_conflict");
  }
  if (databaseError?.code === "23514" || databaseError?.code === "22P02") {
    return new HttpError(422, "Los datos no cumplen las reglas del esquema.", "constraint_violation");
  }
  if (databaseError?.code === "P0001") {
    if (databaseMessage.includes("No hay regla explícita vigente de compatibilidad")) {
      return new HttpError(409, "No existe una regla técnica vigente que autorice este modelo y tipo de carrocería. Solicita a Administración revisar la compatibilidad en el catálogo.", "model_compatibility_rule_missing");
    }
    if (databaseMessage.includes("Vigencia futura y motivo son obligatorios")) {
      return new HttpError(422, "La fecha de vigencia debe ser futura y el motivo es obligatorio.", "invalid_tariff_effective_at");
    }
    if (databaseMessage.includes("No se cambia el camion mientras exista una Orden")) {
      return new HttpError(409, "No se puede cambiar la unidad porque tiene una Orden de Fabricación vinculada.", "unit_linked_to_fabrication");
    }
    if (databaseMessage.includes("Hoja no finalizable mientras la fabricacion esta pendiente")) {
      return new HttpError(409, "No se puede finalizar la Hoja mientras la fabricación siga pendiente.", "fabrication_pending");
    }
    if (databaseMessage.includes("No se elimina fabricacion_nueva si existe orden vinculada")) {
      return new HttpError(409, "No se puede quitar la clasificación de fabricación mientras exista una Orden vinculada.", "fabrication_classification_in_use");
    }
    if (databaseMessage.includes("Un archivo de una version confirmada no se da de baja")) {
      return new HttpError(409, "El archivo forma parte de una versión confirmada y no puede darse de baja.", "fabrication_evidence_version_locked");
    }
    return new HttpError(409, "La operación no está permitida por el estado actual del registro.", "business_rule_conflict");
  }
  if (databaseError?.code === "P0002") {
    return new HttpError(404, "No existe el registro indicado.", "record_not_found");
  }
  if (databaseError?.code === "40001") {
    return new HttpError(409, "El borrador cambió en otra operación. Consulta la versión actual antes de reintentar.", "draft_revision_conflict");
  }
  if (databaseError?.code === "55P03") {
    return new HttpError(409, "El registro está ocupado por otra operación. Inténtalo nuevamente.", "concurrent_operation");
  }
  return new HttpError(500, "No se pudo completar la operación.", "internal_error");
}
