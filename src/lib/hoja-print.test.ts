import assert from "node:assert/strict";
import test from "node:test";
import type { DocumentoCorto, Trabajo } from "./api.ts";
import { buildHojaPrintData } from "./hoja-print.ts";

const documento: DocumentoCorto = {
  id: "hoja-1", folio_fisico: "CA-10", folio_fisico_normalizado: "CA-10", unidad_id: "unidad-1", cliente_id: "cliente-1",
  cliente_nombre: "Cliente actual", numero_serie: "Serie actual", estado_trabajo: "en_construccion", finalizado_en: null,
  observaciones: "Solicitud original", fecha_documento: "2026-11-30", creado_en: "2026-11-30T10:00:00Z", actualizado_en: "2026-11-30T10:00:00Z", cancelado_en: null,
  recepcion: null,
};

test("imprime la solicitud sin presentar maestros actuales como snapshots históricos", () => {
  const data = buildHojaPrintData(documento, []);
  assert.equal(data.solicitud, "Solicitud original");
  assert.equal(data.general.cliente, null);
  assert.equal(data.camion.serie, null);
});

test("conserva los datos capturados y el estado no capturado del inventario", () => {
  const withInventory: DocumentoCorto = {
    ...documento,
    recepcion: {
      agencia: "Sucursal", vendedor: "Vendedor", tipo_combustible: "Diesel", nivel_combustible_porcentaje: 50,
      condiciones_ingreso: "Sin nota", observaciones_recepcion: null, recibido_por_nombre: "Recepción",
      cliente_nombre_snapshot: "Cliente histórico", cliente_telefono_snapshot: null, cliente_correo_snapshot: null,
      tipo_camion_snapshot: "Tractocamión", marca_snapshot: "Marca", modelo_snapshot: "Modelo", anio_snapshot: 2024,
      numero_serie_snapshot: "Serie histórica", placas_snapshot: null, color_snapshot: "Blanco", chasis_snapshot: null,
      persona_entrega_nombre: null, persona_recibe_vehiculo_nombre: null, fecha_hora_entrega_efectiva: null, observaciones_entrega: null,
    },
    inventario: { id: "inv-1", documento_corto_id: documento.id, checklist_version_id: "v1", creado_en: "2026-11-30T10:00:00Z", elementos: [
      { id: "item-1", checklist_elemento_id: "check-1", codigo_snapshot: "A", etiqueta_snapshot: "Accesorio", estado_codigo: null, estado_etiqueta_snapshot: null, observaciones: null },
    ] },
  };
  const work: Trabajo = { id: "work-1", documento_corto_id: documento.id, numero_orden: 1, descripcion: "Reparación", estado: "en_construccion", finalizado_en: null, cantidad: null, unidad_medida: null, precio_unitario: null, importe: null, observaciones: null, creado_en: "2026-11-30T10:00:00Z", actualizado_en: "2026-11-30T10:00:00Z" };
  const data = buildHojaPrintData(withInventory, [work]);
  assert.equal(data.general.cliente, "Cliente histórico");
  assert.equal(data.camion.serie, "Serie histórica");
  assert.equal(data.recepcion.nivelCombustible, 50);
  assert.equal(data.inventario[0].estado, "Sin capturar");
  assert.equal(data.trabajos[0].descripcion, "Reparación");
});
