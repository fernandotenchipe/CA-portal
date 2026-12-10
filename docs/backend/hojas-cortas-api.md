# API de hojas cortas y trabajos

La API usa el esquema existente `public.documentos_cortos`, `public.folios_fisicos_reservados` y `public.trabajos`. Todas las rutas requieren bearer JWT válido, perfil activo y el permiso indicado. Las claves de permisos se prepararon en el backend; no se asignaron a roles ni se ejecutó SQL en Supabase.

## Hojas

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/documentos-cortos` | `documentos_cortos.consultar` |
| POST | `/api/documentos-cortos` | `documentos_cortos.crear` |
| GET | `/api/documentos-cortos/:id` | `documentos_cortos.consultar` |
| PATCH | `/api/documentos-cortos/:id` | `documentos_cortos.editar` |
| POST | `/api/documentos-cortos/:id/finalizar` | `documentos_cortos.editar` |
| GET/PATCH | `/api/documentos-cortos/:id/recepcion` | `documentos_cortos.consultar` / `documentos_cortos.editar` |
| GET/POST | `/api/documentos-cortos/:id/inventario` | `documentos_cortos.consultar` / `documentos_cortos.editar` |
| PATCH/POST | `/api/documentos-cortos/:id/inventario/elementos[/:elementoId]` | `documentos_cortos.editar` |
| GET | `/api/inventarios/checklists`, `/api/inventarios/estados` | `documentos_cortos.consultar` |
| GET/POST | `/api/documentos-cortos/:id/aceptaciones` | `documentos_cortos.consultar` / `documentos_cortos.editar` |
| GET/POST | `/api/documentos-cortos/:id/evidencias` y subrutas | `documentos_cortos.consultar` / `documentos_cortos.editar` |
| GET | `/api/documentos-cortos/:id/trabajos` | `trabajos.consultar` |
| POST | `/api/documentos-cortos/:id/trabajos` | `trabajos.crear` |

### Crear hoja

`POST /api/documentos-cortos` conserva el contrato anterior por `unidad_id` y acepta el nuevo modo de ingreso por serie:

```json
{
  "folio_fisico": "AB - 001",
  "numero_serie": "1HGBH41JXMN109186",
  "numero_serie_confirmacion": "1HGBH41JXMN109186",
  "unidad": { "tipo_camion": "Torton", "marca": null, "modelo": null, "anio": null, "placas": null, "color": null, "chasis": null },
  "observaciones": "Reparación de caja",
  "fecha_documento": "2026-11-25",
  "tipos_servicio": ["reparacion"],
  "recepcion": { "vendedor": "", "recibido_por": { "nombre": "Recepción" } }
}
```

En el modo nuevo son obligatorios `folio_fisico`, `numero_serie` y `numero_serie_confirmacion`. Ambos campos de serie deben contener manualmente el mismo valor alfanumérico (la API valida la coincidencia y normaliza a mayúsculas). No se permite combinar la captura por serie con `unidad_id`. El servidor busca la unidad bajo bloqueo transaccional: si existe, reutiliza el maestro sin reemplazar sus datos; si no, registra una unidad nueva con los datos descriptivos opcionales. El número de serie conserva su restricción de unicidad.

El cliente es opcional. Puede enviarse `cliente_id` o `cliente_nuevo` (no ambos). Si la unidad existente ya tiene cliente, la relación se conserva y cualquier intento de reasignación se rechaza. Si no tiene cliente, el envío de uno requiere `asociar_cliente_a_unidad: true` y permiso `unidades.editar`; también puede omitirse y asociarse más adelante desde el directorio unificado. Clientes y unidades nuevos solo se registran mediante este endpoint, con permisos `clientes.crear`/`unidades.crear`; los endpoints de alta directa responden `403 intake_only_creation`. Consultar una unidad por serie requiere `unidades.consultar`; seleccionar un cliente existente requiere `clientes.consultar`. Una unidad inactiva requiere `reactivar_unidad: true` y `unidades.editar`.

Unidad nueva, cliente nuevo (si se solicitó), Hoja de Ingreso, snapshot de recepción, inventario y clasificación de servicios se procesan en una sola transacción con el actor autenticado. Un error revierte la operación completa. `recepcion`, `inventario`, `tipos_servicio`, `observaciones` y `fecha_documento` son opcionales. La ruta anterior por `unidad_id` continúa disponible para integraciones existentes.

El folio se valida con el formato de la tabla, se convierte a mayúsculas y se guarda con sus espacios internos de captura. La comparación se hace con `folio_fisico_normalizado` de PostgreSQL: elimina espacios y mantiene guiones. El trigger existente crea la reserva inicial. No se inserta directamente en `folios_fisicos_reservados`.

### Listado y búsqueda

`GET /api/documentos-cortos` devuelve `{ data, limit, offset, total }`. Parámetros:

- `folio_fisico`: búsqueda exacta normalizada; también encuentra hojas cuyo folio consultado ahora es histórico.
- `q`: búsqueda parcial en folio actual, serie, cliente, marca o modelo.
- `cliente_id`, `unidad_id`: filtros UUID.
- `estado_trabajo`: `en_construccion` o `finalizado`.
- `cancelada`: `true` o `false` (la cancelación sigue siendo un metadato aparte del estado productivo).
- `limit` (1–100; predeterminado 50), `offset` (predeterminado 0).

No existe filtro `activo` para hojas y se rechaza si se envía. No se exponen datos de contacto de clientes ni IDs/nombres de creadores o finalizadores.

### Editar y finalizar hoja

`PATCH /api/documentos-cortos/:id` admite `folio_fisico`, `unidad_id`, `observaciones` y `fecha_documento`. No acepta estado ni campos de actor. Si se manda `cliente_id`, se comprueba contra la unidad efectiva y no se persiste.

Una hoja en construcción admite esos cambios. Una hoja finalizada o cancelada admite únicamente una corrección de folio; PostgreSQL actualiza la reserva anterior a histórica, reserva el nuevo folio y audita el cambio dentro de la transacción. Un folio histórico o cancelado no puede reutilizarse.

`POST /api/documentos-cortos/:id/finalizar` conserva la llamada sin cuerpo y admite opcionalmente `{ "entrega": { "persona_entrega": { "usuario_id": null, "nombre": "..." }, "persona_recibe_vehiculo": { "usuario_id": null, "nombre": "..." }, "observaciones": "..." } }`. Los campos se guardan y la hoja se finaliza en la misma transacción; no admite fecha manual. PostgreSQL establece actor y fecha oficial. La operación rechaza hojas canceladas y no consulta ni exige que todos los trabajos estén finalizados. Reintentar sin cuerpo es idempotente; después del cierre, un cuerpo con datos de entrega solo se acepta si sus valores explícitos coinciden con los guardados.

## Trabajos

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/documentos-cortos/:id/trabajos` | `trabajos.consultar` |
| POST | `/api/documentos-cortos/:id/trabajos` | `trabajos.crear` |
| PATCH | `/api/trabajos/:id` | `trabajos.editar` |
| POST | `/api/trabajos/:id/finalizar` | `trabajos.editar` |

La lista devuelve `{ data: [...] }` y omite trabajos dados de baja lógica. El servidor asigna `numero_orden` incremental bajo bloqueo de la hoja y respeta la unicidad `(documento_corto_id, numero_orden)`.

La creación acepta `descripcion` (obligatoria), `cantidad`, `unidad_medida`, `precio_unitario` y `observaciones` (opcionales, admiten `null`). Estado inicial y `importe` generado los determina PostgreSQL. PATCH admite esos mismos campos salvo que estado, finalización, orden y baja lógica son exclusivos del servidor. No hay borrado físico ni endpoint de baja lógica en esta fase.

`POST /api/trabajos/:id/finalizar` no lleva cuerpo. PostgreSQL fija `estado`, `finalizado_por` y `finalizado_en`. En una hoja finalizada se permite solo finalizar un trabajo pendiente y activo; no se pueden agregar trabajos ni editar otros datos. Las hojas canceladas bloquean mutaciones de sus trabajos.

## Respuestas y errores

Las respuestas de hoja incluyen folio capturado y normalizado, unidad, cliente asociado (nombre), serie de unidad, estado, fechas, observaciones y cancelación. Las respuestas de trabajo incluyen orden, descripción, valores de cantidad/precio/importe y estado/fechas; no incluyen IDs de actor ni datos personales de clientes.

- `400`: cuerpo/campo/filtro inválido o campo no permitido.
- `401`: JWT ausente o inválido.
- `403`: perfil inactivo o permiso insuficiente.
- `404`: hoja, trabajo o unidad inexistente.
- `409`: folio ya reservado, relación cliente-unidad inconsistente o mutación incompatible con el estado.
- `422`: folio, fecha, cantidad, precio o estado de entrada inválido.
- `500`: error interno no clasificable.

Las mutaciones utilizan `withActorTransaction`. Los triggers ya existentes hacen reservas, validación de estados, finalización, auditoría y notificaciones. El backend no implementa un segundo mecanismo de auditoría ni modifica triggers.

## Datos físicos (Fase 7)

- Las rutas actuales de `/api/unidades` admiten los campos maestros opcionales `tipo_camion`, `color` y `chasis` en POST/PATCH y los devuelven en consultas. No se alteran los datos del cliente/camión al registrar una recepción.
- `POST /api/documentos-cortos` puede incluir `recepcion` e `inventario`. La recepción contiene `agencia`, `vendedor`, `combustible: { tipo, nivel_combustible_porcentaje }`, `condiciones_ingreso`, `observaciones` y `recibido_por: { usuario_id, nombre }`. Todos son opcionales. El nivel acepta entero de 0 a 100 o `null`. Los snapshots de cliente y unidad los crea el servidor bajo la unidad/cliente validados; no acepta snapshots corregidos por el cliente ni modifica los maestros.
- `GET /api/documentos-cortos/:id` incluye snapshots de recepción, inventario, aceptaciones y metadatos de archivos activos. `GET/PATCH /recepcion` permite consultar y editar recepción solo mientras la hoja está en construcción. Las consultas de hojas antiguas devuelven `recepcion: null`; no hay backfill.
- `POST /api/documentos-cortos/:id/inventario` fija una versión publicada, crea un snapshot de todos sus elementos (inicialmente `NULL`) y aplica los estados enviados; también admite elementos adicionales. `PATCH /api/documentos-cortos/:id/inventario/elementos/:elementoId` actualiza estado/observación; `POST /api/documentos-cortos/:id/inventario/elementos` agrega un adicional. Estados: `presente`, `ausente`, `no_aplica`; `null` es no capturado. `GET /api/inventarios/checklists` solo devuelve versiones publicadas; `GET /api/inventarios/estados` lista los tres estados. No se incluyen checklists hasta su publicación fuera de esta API.
- Aceptación: `POST /api/documentos-cortos/:id/aceptaciones` exige `version_texto` y `texto_aceptado` explícitos; admite `aceptante_nombre`, `aceptante_tipo` y `firma_archivo_id` opcionales. No hay texto predeterminado ni endpoint para modificar o borrar eventos.
- Archivos: `POST /api/documentos-cortos/:id/evidencias/cargas` recibe categoría (`fotografia`, `firma`, `documento`), nombre y MIME declarado. Devuelve `evidencia_id`, URL/token temporal y `upload_ticket` firmado por servidor. El cliente completa la carga con el token de Storage; luego `POST /api/documentos-cortos/:id/evidencias/:evidenciaId/confirmar` con `{ "upload_ticket": "..." }` verifica objeto, MIME, tamaño configurable y firma binaria permitida, calcula SHA-256 y crea el vínculo auditado. La respuesta incluye `archivo_id`, necesario para asociar una firma a una aceptación. `GET .../evidencias` expone metadatos sin ruta; `POST .../:evidenciaId/descarga` genera URL temporal autorizada; `POST .../:evidenciaId/eliminar` aplica baja lógica. Los binarios no se hacen públicos y la clave administrativa solo existe en el backend.
- Las nuevas escrituras usan permisos existentes y `withActorTransaction`; el actor siempre procede del JWT autenticado. Los triggers siguen siendo la autoridad final para estados, relaciones históricas y auditoría. Hojas finalizadas/canceladas bloquean recepción, inventario, aceptación y cambios de archivos. La excepción de terminar trabajos pendientes tras el cierre no cambia.

**Límite operativo de Storage:** la carga directa con URL firmada se valida por tipo/tamaño cuando se confirma el objeto, porque el bucket privado aplicado no tiene un límite de tamaño por objeto. Un archivo sobredimensionado se intenta retirar; un fallo de Storage puede dejar un objeto temporal. La confirmación crea `evidencias` y el vínculo tipado con metadatos completos en una transacción auditada, ya que los metadatos existentes son inmutables tras INSERT. La URL temporal se firma sin crear fila pendiente; la solicitud de URL no queda como evento en `public.auditoria` porque el esquema no tiene tabla de cargas temporales. La reconciliación debe revisar objetos bajo prefijos de UUID de hoja que no tengan fila activa y cargas incompletas, y retirarlos según política operativa. No ejecutar cargas contra Storage real en pruebas automatizadas.

## Integración de fabricación (Fase 8.5)

Las respuestas de listado y detalle incluyen `tipos_servicio` y `orden_fabricacion` (resumen o `null`). La clasificación se consulta o reemplaza mediante `GET/PUT /api/documentos-cortos/:id/servicios`; permite `fabricacion_nueva`, `reparacion` y `modificacion` combinados. No se retira `fabricacion_nueva` si existe una Orden vinculada. No se clasifican automáticamente Hojas anteriores.

Los cambios de unidad y el cierre prematuro siguen protegidos por PostgreSQL; el backend traduce los rechazos conocidos a 409 (`unit_linked_to_fabrication`, `fabrication_pending`). Los contratos de Órdenes, borradores, versiones, evidencias privadas e impresión están en [ordenes-fabricacion-api.md](./ordenes-fabricacion-api.md).

La matriz de ocho permisos de fabricación ya estaba aplicada antes de implementar estas rutas. Esta implementación no modificó Supabase. Las pruebas de backend ejecutadas fueron automatizadas y locales; no representan una prueba de integración contra Storage o PostgreSQL real.
