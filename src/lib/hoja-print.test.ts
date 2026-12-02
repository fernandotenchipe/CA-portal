import assert from "node:assert/strict";
import test from "node:test";
import type { ChecklistVersion, DocumentoCorto, Trabajo } from "./api.ts";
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
  assert.equal(data.trabajos[0].cantidad, null);
  assert.equal(data.inventarioVersion, null);
});

test("imprime los accesorios en orden publicado, con estados legibles y sin identificadores técnicos", () => {
  const items = [
    { id: "e-2", codigo: "TAPETES", etiqueta: "Tapetes", orden: 2 },
    { id: "e-1", codigo: "VESTIDURAS", etiqueta: "Vestiduras", orden: 1 },
    { id: "e-3", codigo: "HERRAMIENTA", etiqueta: "Herramienta", orden: 3 },
  ];
  const checklist: ChecklistVersion = { id: "version-uuid", codigo: "CA_GENERAL", version: 1, nombre: "Inventario general de accesorios", publicada_en: "2026-12-01T00:00:00Z", elementos: items };
  const withInventory: DocumentoCorto = {
    ...documento,
    inventario: { id: "inventory-uuid", documento_corto_id: documento.id, checklist_version_id: checklist.id, creado_en: "2026-11-30T10:00:00Z", elementos: [
      { id: "i-2", checklist_elemento_id: "e-2", codigo_snapshot: "TAPETES", etiqueta_snapshot: "Tapetes", estado_codigo: "ausente", estado_etiqueta_snapshot: "Ausente", observaciones: null },
      { id: "i-3", checklist_elemento_id: "e-3", codigo_snapshot: "HERRAMIENTA", etiqueta_snapshot: "Herramienta", estado_codigo: "no_aplica", estado_etiqueta_snapshot: "No aplica", observaciones: "No corresponde" },
      { id: "i-1", checklist_elemento_id: "e-1", codigo_snapshot: "VESTIDURAS", etiqueta_snapshot: "Vestiduras", estado_codigo: "presente", estado_etiqueta_snapshot: "Presente", observaciones: null },
      { id: "i-extra", checklist_elemento_id: null, codigo_snapshot: "OTRO", etiqueta_snapshot: "Cinta reflejante", estado_codigo: null, estado_etiqueta_snapshot: null, observaciones: "Adicional" },
    ] },
  };
  const data = buildHojaPrintData(withInventory, [], checklist);
  assert.deepEqual(data.inventario.map(({ etiqueta }) => etiqueta), ["Vestiduras", "Tapetes", "Herramienta", "Cinta reflejante"]);
  assert.deepEqual(data.inventario.map(({ estado }) => estado), ["Presente", "Ausente", "No aplica", "Sin capturar"]);
  assert.equal(data.inventario[2].observaciones, "No corresponde");
  assert.equal(data.inventarioVersion, "Inventario general de accesorios");
  assert.equal(JSON.stringify(data).includes("version-uuid"), false);
  assert.equal(JSON.stringify(data).includes("VESTIDURAS"), false);
  assert.equal("evidencias" in data, false);
});

test("conserva los importes y observaciones de cada trabajo para impresión", () => {
  const work: Trabajo = { id: "work-1", documento_corto_id: documento.id, numero_orden: 2, descripcion: "Trabajo largo", estado: "finalizado", finalizado_en: "2026-11-30T12:00:00Z", cantidad: "2.500", unidad_medida: "piezas", precio_unitario: "120.00", importe: "300.00", observaciones: "Detalle del trabajo", creado_en: "2026-11-30T10:00:00Z", actualizado_en: "2026-11-30T12:00:00Z" };
  const data = buildHojaPrintData(documento, [work]);
  assert.deepEqual(data.trabajos[0], { numero: 2, descripcion: "Trabajo largo", cantidad: "2.500", unidadMedida: "piezas", precioUnitario: "120.00", importe: "300.00", observaciones: "Detalle del trabajo", estado: "Finalizado" });
});
