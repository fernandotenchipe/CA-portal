import type { DocumentoCorto, Trabajo } from "./api";

export function buildHojaPrintData(documento: DocumentoCorto, trabajos: Trabajo[]) {
  const recepcion = documento.recepcion ?? null;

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
    solicitud: documento.observaciones,
    trabajos: trabajos.map((trabajo) => ({
      numero: trabajo.numero_orden,
      descripcion: trabajo.descripcion,
      observaciones: trabajo.observaciones,
      estado: trabajo.estado === "finalizado" ? "Finalizado" : "En construcción",
    })),
    recepcion: {
      combustible: recepcion?.tipo_combustible ?? null,
      nivelCombustible: recepcion?.nivel_combustible_porcentaje ?? null,
      condiciones: recepcion?.condiciones_ingreso ?? null,
      observaciones: recepcion?.observaciones_recepcion ?? null,
      recibidoPor: recepcion?.recibido_por_nombre ?? null,
    },
    inventario: (documento.inventario?.elementos ?? []).map((item) => ({
      etiqueta: item.etiqueta_snapshot,
      estado: item.estado_etiqueta_snapshot ?? "Sin capturar",
      observaciones: item.observaciones,
    })),
    inventarioVersion: documento.inventario?.checklist_version_id ?? null,
    entrega: {
      personaEntrega: recepcion?.persona_entrega_nombre ?? null,
      personaRecibe: recepcion?.persona_recibe_vehiculo_nombre ?? null,
      fechaHora: documento.finalizado_en,
      observaciones: recepcion?.observaciones_entrega ?? null,
    },
  };
}
