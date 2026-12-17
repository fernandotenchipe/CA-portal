# API de Órdenes de Fabricación

Esta API opera sobre el esquema de Fase 8.4 ya desplegado. Todas las rutas requieren JWT válido de Supabase Auth, perfil CA-portal activo y el permiso indicado. Las mutaciones auditadas establecen `app.actor_*` mediante `withActorTransaction`; el backend no acepta actor, folio digital ni versión desde campos libres.

## Hojas y clasificación de servicios

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/documentos-cortos/:id/servicios` | `documentos_cortos.consultar` |
| PUT | `/api/documentos-cortos/:id/servicios` | `documentos_cortos.editar` |

Solicitud PUT:

```json
{ "tipos_servicio": ["fabricacion_nueva", "reparacion", "modificacion"] }
```

La lista puede combinar los tres valores y no admite repetidos. Se reemplaza dentro de una transacción auditada, bloqueando primero la Hoja. Solo se modifica en una Hoja abierta. Si existe una Orden, `fabricacion_nueva` debe permanecer. Las rutas existentes de listado y detalle de Hojas incluyen `tipos_servicio` y `orden_fabricacion` (resumen o `null`). No se clasifica automáticamente ninguna Hoja histórica.

## Órdenes

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/ordenes-fabricacion` | `ordenes_fabricacion.consultar` |
| GET | `/api/ordenes-fabricacion/hojas-elegibles` | `ordenes_fabricacion.consultar` |
| POST | `/api/ordenes-fabricacion` | `ordenes_fabricacion.crear` |
| POST | `/api/ordenes-fabricacion/:id/vincular-hoja` | `ordenes_fabricacion.editar` |
| GET | `/api/ordenes-fabricacion/:id` | `ordenes_fabricacion.consultar` |
| PATCH | `/api/ordenes-fabricacion/:id/borrador` | `ordenes_fabricacion.editar` |
| POST | `/api/ordenes-fabricacion/:id/confirmar` | `ordenes_fabricacion.confirmar` |
| GET | `/api/ordenes-fabricacion/:id/versiones` | `ordenes_fabricacion.consultar` |
| POST | `/api/ordenes-fabricacion/:id/finalizar` | `ordenes_fabricacion.finalizar` |
| POST | `/api/ordenes-fabricacion/:id/cancelar` | `ordenes_fabricacion.cancelar` |
| POST | `/api/ordenes-fabricacion/:id/impresiones` | `ordenes_fabricacion.imprimir` |

`GET /api/ordenes-fabricacion` acepta `q`, `estado` (`en_construccion` o `finalizado`), `cancelada`, `limit` (1–100, predeterminado 50) y `offset` (predeterminado 0). `GET /api/ordenes-fabricacion/hojas-elegibles` acepta `q`, `limit` y `offset`; la interfaz de vinculación consulta en páginas de 20. Las hojas elegibles requieren estar abiertas, tener la clasificación explícita `fabricacion_nueva` y no tener una orden.

Para crear desde una Hoja, `POST /api/ordenes-fabricacion` conserva `{ "documento_corto_id": "uuid" }`. Para comenzar sin Hoja acepta `{ "solicitud_id": "uuid" }`: el cliente genera este UUID una vez y lo reutiliza ante respuestas inciertas. La solicitud debe usar exactamente una de esas formas; enviar ambos identificadores devuelve HTTP 422 `ambiguous_creation_identifiers` sin ejecutar la creación. La orden se crea en construcción, con `documento_corto_id`, `hoja`, `cliente` y `camion` nulos. El listado incluye las órdenes pendientes. El borrador sigue usando la revisión optimista existente.

`POST /api/ordenes-fabricacion/:id/vincular-hoja` recibe `{ "documento_corto_id": "uuid", "revision_borrador": 1 }`. Vincula una sola vez a una Hoja abierta, clasificada para fabricación nueva y sin otra orden; devuelve el detalle actualizado y una revisión incrementada. Una vinculación idéntica repetida es idempotente. Reasignar o desvincular permanece prohibido. Guardar el borrador sigue disponible antes de vincular; confirmar y finalizar exigen Hoja mientras se define la regla comercial pendiente. El alcance cotizado se consulta a través de la Hoja después de vincular, sin importes comerciales en la respuesta de fabricación.

Crear una Orden:

```json
{ "documento_corto_id": "uuid-de-hoja" }
```

La creación bloquea la Hoja, comprueba estado y clasificación, y crea una sola orden. PostgreSQL impone la relación única y el trigger de servicio. No se crea versión vacía: la primera confirmación válida será V1.

Guardar borrador usa revisión optimista:

```json
{
  "revision_borrador": 0,
  "especificaciones": {
    "tipo_carroceria": "plataforma",
    "dimensiones": { "largo_pies": 20, "ancho_pies": 8, "alto_metros": 2.5 },
    "componentes": { "luces_led": "pendiente", "focos_laterales": { "estado": "pendiente", "cantidad": null } },
    "observaciones": null,
    "especificaciones_especiales": null
  }
}
```

Se devuelve la Orden con la revisión incrementada. Se permite `{}` y componentes opcionales en borrador. El esquema admite solo las claves aprobadas por PostgreSQL; `pendiente`, `incluido` y `no_aplica` se conservan como valores distintos. Focos laterales admiten cantidad entera positiva solo si su estado es `incluido`.

Confirmar:

```json
{ "revision_borrador": 1, "archivos": ["uuid-de-archivo"] }
```

`archivos` es opcional (predeterminado `[]`). La RPC valida el borrador persistido, dimensiones positivas y tipo `plataforma`; genera la versión desde el contenido persistido y registra la confirmación idempotente. La primera versión confirmada es V1. Una revisión obsoleta devuelve 409. Las llamadas de repetición para una revisión confirmada devuelven la misma versión cuando los archivos coinciden.

`GET .../:id/versiones` devuelve las especificaciones y snapshots históricos con metadatos de adjuntos, sin rutas privadas ni IDs de actor. Cada versión agrega el campo opcional y nullable `creada_por_nombre`, obtenido de `usuarios.nombre` mediante la relación `versiones_fabricacion.creada_por`. El campo será `null` si el perfil o su nombre no están disponibles; los usuarios inactivos siguen resolviéndose por nombre. No se devuelven UUID ni otros datos del perfil. Clientes que ignoren este campo conservan compatibilidad.

Desde la migración de Cotizaciones Flexibles, el `contexto_snapshot` de una nueva versión confirmada puede contener `alcance_cotizado`, `trabajos_autorizados` y `trabajos_retirados`. Los objetos describen folio de cotización, revisión, tipo de trabajo, descripción, cantidad, modalidad y estado; los retirados también indican acción/motivo. Es un snapshot histórico derivado de aceptaciones vinculadas a la Hoja. No contiene precios, IVA ni importes. El alcance operativo se congela solo al confirmar una versión; las cotizaciones pendientes no se presentan como instrucciones aprobadas.

`GET /api/ordenes-fabricacion/{id}` agrega `alcance_autorizado_actual` (autorizados y retirados, sin importes) y `alcance_pendiente_confirmar`. Este último compara el alcance aceptado actual con el del snapshot confirmado vigente para advertir que hace falta confirmar una versión nueva. El cálculo reutiliza `snapshot_trabajos_autorizados_orden_fabricacion` y no requiere permiso comercial ni devuelve datos de destinatario, precios o IVA.

La misma consulta agrega `especificaciones_cotizadas`: geometría y tipo de carrocería de conceptos `CARROCERIA` aceptados y vinculados a la Hoja, junto con folio/revisión y descripción snapshot. No incluye precios, cliente ni destinatario. El frontend precarga campos vacíos únicamente cuando el tipo es `PLATAFORMA`; conserva los valores capturados y advierte diferencias. Para otros tipos muestra la referencia y la advertencia, sin copiarla al formulario de plataforma.

`POST .../:id/finalizar` no admite cuerpo. `POST .../:id/cancelar` exige `{ "motivo": "..." }`. Finalizar y cancelar se delegan a sus RPC; no se escriben estados directamente desde el backend.

## Evidencias privadas

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/ordenes-fabricacion/:id/evidencias` | `ordenes_fabricacion.consultar` |
| POST | `/api/ordenes-fabricacion/:id/evidencias/cargas` | `ordenes_fabricacion.editar` |
| POST | `/api/ordenes-fabricacion/:id/evidencias/:archivoId/confirmar` | `ordenes_fabricacion.editar` |
| POST | `/api/ordenes-fabricacion/:id/evidencias/:archivoId/descarga` | `ordenes_fabricacion.descargar` |
| POST | `/api/ordenes-fabricacion/:id/evidencias/:archivoId/eliminar` | `ordenes_fabricacion.editar` |

Carga:

```json
{ "categoria": "fotografia", "nombre_archivo": "detalle.png", "tipo_contenido": "image/png" }
```

Las categorías son `fotografia`, `plano` y `documento_tecnico`. La solicitud devuelve URL y token temporal de carga, además de un ticket firmado para confirmar. Los objetos usan el prefijo privado `ordenes-fabricacion/:ordenId/`; no se devuelve la ruta Storage en consultas. La confirmación valida vínculo con la Orden, ticket/actor, MIME, tamaño máximo configurado, firma binaria y SHA-256 antes de insertar metadatos auditados. La tabla de archivos es independiente de las evidencias de Hojas Cortas. El borrado es lógico; un adjunto enlazado a versión confirmada no puede darse de baja. Las URLs de descarga son temporales y solo se firman después de comprobar pertenencia y estado activo.

Los objetos rechazados se intentan retirar. Si falla la compensación o una carga nunca se confirma, puede quedar un objeto temporal en Storage; la limpieza/reconciliación sigue siendo una operación de mantenimiento, no una eliminación automática de registros históricos.

## Registro de impresión

`POST /api/ordenes-fabricacion/:id/impresiones` no lleva cuerpo. Inserta un evento de solicitud en `public.impresiones` para la versión vigente; el trigger asigna actor/fecha y audita. Devuelve `impresion_id`, fecha y datos de la versión que el cliente podrá imprimir. La API no crea ni sube un PDF al Storage.

## Errores

- `400`: JSON, campos o ruta inválidos.
- `401`: JWT ausente o inválido.
- `403`: perfil no autorizado o permiso insuficiente.
- `404`: Hoja, Orden, versión o evidencia inexistente.
- `409`: orden duplicada, hoja no abierta, fabricación pendiente al finalizar Hoja, archivo ligado a versión o revisión concurrente obsoleta.
- `413` / `415`: evidencia excede tamaño o MIME/firma no permitidos.
- `422`: JSONB, dimensión, estado, tipo o motivo inválido.
- `502` / `503`: Storage o configuración no disponible.

No se usa ninguna RPC antigua de versiones ni se hace `UPDATE` directo a `ordenes_fabricacion`. Los roles actuales reciben estas ocho operaciones conforme a los permisos ya asignados en la base.

## Estado de validación

El 2026-12-12 se validaron en Supabase de desarrollo, dentro de una transacción exterior revertida, la creación y confirmación de cotizaciones sintéticas, importes e IVA, vínculo de aceptación y Hoja, cotización complementaria, ajuste/retiro y snapshot operativo sin datos monetarios. La Hoja y la Orden sintéticas se revirtieron; no quedaron filas de negocio ni auditoría de esa prueba. La suite backend aprobó 121 pruebas; dos pruebas opcionales de integración ajenas a este flujo se omitieron por requerir sus propios entornos. La prueba concurrente real de idempotencia dejó dos cotizaciones de borrador QA sintéticas (una por ejecución de verificación) con una revisión y auditoría cada una; están excluidas de listados ordinarios y se conservan como evidencia auditada, sin borrar historia. Storage no se probó en esta tarea.
