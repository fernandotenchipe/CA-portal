import type { ChecklistItem, ChecklistVersion, DocumentoCorto, Trabajo } from "./api";
import { formatEstadoVehiculoObservaciones } from "./hojas-form.ts";
import type { TrabajoCotizadoAutorizado } from "./cotizaciones-flexibles";

const serviceLabels: Record<string, string> = {
  fabricacion_nueva: "Fabricación nueva",
  reparacion: "Reparación",
  modificacion: "Modificación",
};

const inventoryStates: Record<string, string> = {
  presente: "Presente",
  ausente: "Ausente",
  no_aplica: "No aplica",
};

export function buildHojaPrintData(documento: DocumentoCorto, trabajos: Trabajo[], checklist?: ChecklistVersion | null, trabajosCotizados: TrabajoCotizadoAutorizado[] = []) {
  const recepcion = documento.recepcion ?? null;
  const orderByChecklistId = new Map((checklist?.elementos ?? []).map((item: ChecklistItem) => [item.id, item.orden]));
  const inventory = (documento.inventario?.elementos ?? []).map((item, index) => ({
    etiqueta: item.etiqueta_snapshot,
    estado: item.estado_codigo ? inventoryStates[item.estado_codigo] ?? "Sin capturar" : "Sin capturar",
    observaciones: item.observaciones,
    order: item.checklist_elemento_id ? orderByChecklistId.get(item.checklist_elemento_id) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER,
    index,
    additional: !item.checklist_elemento_id,
  })).sort((left, right) => left.order - right.order || Number(left.additional) - Number(right.additional) || left.etiqueta.localeCompare(right.etiqueta, "es") || left.index - right.index);

  return {
    folio: documento.folio_fisico,
    fecha: documento.fecha_documento,
    estado: documento.cancelado_en ? "Cancelada" : documento.estado_trabajo === "finalizado" ? "Finalizada" : "En construcción",
    general: {
      agencia: recepcion?.agencia ?? null,
      vendedor: recepcion?.vendedor ?? null,
      cliente: recepcion?.cliente_nombre_snapshot ?? null,
      telefono: recepcion?.cliente_telefono_snapshot ?? null,
      correo: recepcion?.cliente_correo_snapshot ?? null,
    },
    camion: {
      tipo: recepcion?.tipo_camion_snapshot ?? null,
      marca: recepcion?.marca_snapshot ?? null,
      modelo: recepcion?.modelo_snapshot ?? null,
      anio: recepcion?.anio_snapshot ?? null,
      serie: recepcion?.numero_serie_snapshot ?? null,
      placas: recepcion?.placas_snapshot ?? null,
      color: recepcion?.color_snapshot ?? null,
      chasis: recepcion?.chasis_snapshot ?? null,
    },
    servicios: (documento.tipos_servicio ?? []).map((type) => serviceLabels[type] ?? type),
    solicitud: documento.observaciones,
    trabajos: trabajos.map((trabajo) => ({
      numero: trabajo.numero_orden,
      descripcion: trabajo.descripcion,
      cantidad: trabajo.cantidad,
      unidadMedida: trabajo.unidad_medida,
      observaciones: trabajo.observaciones,
      estado: trabajo.estado === "finalizado" ? "Finalizado" : "En construcción",
    })),
    trabajosCotizados,
    recepcion: {
      combustible: recepcion?.tipo_combustible ?? null,
      nivelCombustible: recepcion?.nivel_combustible_porcentaje ?? null,
      condiciones: recepcion?.condiciones_ingreso ?? null,
      observaciones: recepcion?.observaciones_recepcion ?? null,
      estadoVehiculoObservaciones: formatEstadoVehiculoObservaciones(recepcion?.condiciones_ingreso, recepcion?.observaciones_recepcion) || null,
      recibidoPor: recepcion?.recibido_por_nombre ?? null,
    },
    inventario: inventory.map(({ etiqueta, estado, observaciones }) => ({
      etiqueta,
      estado,
      observaciones,
    })),
    inventarioVersion: checklist?.nombre ?? null,
    entrega: {
      personaEntrega: recepcion?.persona_entrega_nombre ?? null,
      personaRecibe: recepcion?.persona_recibe_vehiculo_nombre ?? null,
      fechaHora: documento.finalizado_en,
      observaciones: recepcion?.observaciones_entrega ?? null,
    },
  };
}
