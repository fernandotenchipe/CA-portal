# Fase 7 — Propuesta técnica para digitalizar la Hoja Corta física

**Estado: propuesta para revisión. No implementada.** El SQL asociado está en `supabase/proposals/20261126_fase7_hoja_corta_fisica_propuesta.sql`, fuera de `supabase/migrations/`, y no se ejecutó.

## Revisión del esquema

Se revisaron `AGENTS.md`, el modelo ER V4, el diccionario de datos, las reglas de integridad, el contrato de hojas cortas y las migraciones/parches locales. También se consultó Supabase con PostgreSQL 17.12 usando una conexión `BEGIN READ ONLY`; se leyeron solo metadatos de esquema, restricciones, RLS y triggers, no filas operativas.

La instancia expuso las tablas y columnas relevantes definidas localmente: clientes, unidades, documentos_cortos, trabajos, evidencias y auditoria. La revisión anterior observó restricciones de serie, folio, estados y referencias y confirmó RLS habilitado en las tablas comprobadas. No consultó `pg_policies` ni privilegios efectivos, por lo que no afirmo aquí el estado de sus policies/grants. También se observaron nombres de triggers de reserva/corrección de folios, estado/finalización, evidencias, protección de borrado y auditoría. La tabla `supabase_migrations.schema_migrations` no existía en esa conexión, así que no se probó qué migraciones/versiones exactas se aplicaron ni se compararon en esa revisión todas las definiciones de funciones. No se consultó Supabase de nuevo durante esta corrección.

Las reglas que se deben preservar son: el folio se asigna/reserva mediante el trigger existente y no se reutiliza; la finalización conserva actor/fecha asignados por PostgreSQL; una hoja finalizada o cancelada no admite cambios de sus datos salvo la corrección de folio prevista; evidencias se agregan/eliminan lógicamente solo mientras la hoja está en construcción; las mutaciones usan el contexto local `app.actor_*` y el trigger `registrar_auditoria()`.

## Esquema propuesto

### Reutilización y separación histórica

- Se conservan `documentos_cortos` (folio, unidad, estado, fecha y observación general), `folios_fisicos_reservados`, `trabajos` y `evidencias`.
- Se agregan a `unidades` solo `tipo_camion`, `color` y `chasis`, nullable, para datos maestros opcionales del vehículo. No se sobrescriben serie, marca, modelo, año ni placas existentes.
- Una fila 1:1 en `documentos_cortos_recepcion` conserva la instantánea de identidad/contacto del cliente y vehículo de esa recepción, agencia, vendedor, combustible, condiciones, observaciones específicas y participantes/fecha de entrega. Tiene `id` propio para que `registrar_auditoria()` pueda identificar la fila. El identificador de cliente es snapshot sin FK; esos valores no se vuelven a derivar del maestro para mostrar un documento histórico.
- Una hoja anterior puede carecer de esa fila y sigue siendo válida. No se backfillea desde los datos maestros actuales, porque eso atribuiría valores actuales a una recepción histórica sin evidencia.

### Inventario versionado

- `inventario_checklist_versiones` publica una lista inmutable identificada por código y número de versión.
- `inventario_checklist_elementos` define elementos y orden para esa versión. La propuesta bloquea agregar elementos después de que la versión ya se usó y bloquea actualizar/eliminar elementos/versiones; el proceso de alta inicial debe insertar la versión y su contenido completo antes de habilitarla para captura.
- `documentos_cortos_inventarios` fija la versión utilizada por una hoja.
- `documentos_cortos_inventario_elementos` guarda un registro por elemento con clave/etiqueta snapshot, estado referenciado a `inventario_estados` y etiqueta snapshot del estado, además de observación individual. Un elemento adicional no tiene referencia a plantilla, pero conserva su propia clave/etiqueta snapshot.
- `inventario_estados` contiene solo `presente`, `ausente` y `no_aplica`, con `id` propio compatible con el trigger genérico de auditoría. El estado SQL `NULL` significa “no capturado”; nunca se interpreta como `ausente`. Los daños se registran en `observaciones`.

### Aceptación y evidencia

- `documentos_cortos_archivos` clasifica una fila existente de `evidencias` como fotografía, firma o documento, y valida que la evidencia pertenezca a la misma hoja y siga activa.
- `documentos_cortos_aceptaciones` guarda el texto y versión exactos aceptados y opcionalmente referencia una firma clasificada para esa misma hoja. La firma es opcional. La evidencia vinculada a una aceptación no se puede dar de baja lógicamente ni reclasificar; las aceptaciones son eventos inmutables.
- Los binarios continúan en Storage privado. PostgreSQL conserva ruta, metadatos y SHA-256 en `evidencias`, nunca URL pública ni contenido binario. El backend debe autorizar y emitir cargas/descargas temporales; la fila y Storage requieren compensación/reconciliación ante fallos parciales.

### Integridad

- Las filas nuevas de recepción, inventario, archivos y aceptación exigen que la hoja esté en construcción y no cancelada para insertar/actualizar. En cada operación se bloquea y valida la hoja original y, si se intenta cambiar la relación, también la hoja destino antes de rechazar el cambio de vínculo. No se permite cambiar los IDs ni reasignar relaciones de estas filas.
- La comprobación toma locks de fila en orden determinista y usa `FOR SHARE` sobre la hoja. Finalizar toma `FOR UPDATE` sobre la misma fila, serializando una edición concurrente frente al cierre.
- No se permite borrado físico de datos operativos nuevos. Las versiones de checklist y eventos de aceptación son inmutables. Las filas nuevas generan auditoría con el `registrar_auditoria()` existente.
- Las nuevas tablas proponen RLS habilitado, grants solo al backend y sin políticas para `anon`/`authenticated`; además, revocan `TRUNCATE` incluso a `service_role`. Los grants/policies existentes deberán verificarse en la instancia antes de generar la migración formal. El backend mantiene `withActorTransaction`, JWT validado y `app.actor_*`; el navegador nunca recibe credenciales de `service_role`.
- La propuesta no altera la matriz de permisos existente. El contrato usa provisionalmente las claves actuales de consultar/crear/editar; si se aprueba separación de permisos, será una decisión y cambio posterior, con autorización explícita.
- Los estados aprobados se cargan como catálogo inmutable. La plantilla tiene estados `preparacion` y `publicada`: solo una versión publicada puede asociarse a una recepción; las versiones publicadas y sus elementos no admiten modificación o eliminación. Los elementos de una versión solo se editan mientras está en preparación.

### Finalizar y entregar

La finalización de `documentos_cortos` ya representa el cierre operativo. La entrega física se captura en la misma llamada `POST /api/documentos-cortos/:id/finalizar`; no se agrega otro estado ni se cambia el significado de `en_construccion`/`finalizado`. En una transacción, el backend bloquea la hoja con `FOR UPDATE`, guarda los datos de entrega suministrados en `documentos_cortos_recepcion` y actualiza `documentos_cortos.estado_trabajo`. Si alguna parte falla, se revierte todo. El trigger actual sigue fijando `finalizado_por` y `finalizado_en`.

La llamada actual sin cuerpo sigue válida para compatibilidad y no exige completar datos de entrega. Una llamada posterior a una hoja ya finalizada conserva la idempotencia: si trae datos, solo se acepta como repetición idéntica; no puede corregir la entrega cerrada. No se exige que los trabajos estén finalizados, y se conserva la excepción actual para finalizar trabajos pendientes después del cierre de la hoja.

## Contrato API propuesto (sin implementar)

Se conserva el contrato actual de hojas y trabajos. Los campos nuevos se añaden como propiedades opcionales a la creación para compatibilidad; si se omiten, el recurso sigue siendo una hoja básica heredada. La UI completa deberá crear los recursos relacionados en la misma transacción del backend o usar borrador por etapas, según la decisión de obligatoriedad.

### Crear hoja completa

`POST /api/documentos-cortos` — `documentos_cortos.crear`

```json
{
  "folio_fisico": "AB - 001",
  "unidad_id": "uuid",
  "cliente_id": "uuid",
  "fecha_documento": "2026-11-26",
  "observaciones": "Observación general",
  "recepcion": {
    "agencia": "Sucursal",
    "vendedor": "Nombre capturado",
    "cliente": {
      "nombre_snapshot": "Cliente al recibir",
      "telefono_snapshot": "5550000000",
      "correo_snapshot": "contacto@example.test"
    },
    "vehiculo": {
      "tipo_camion": "Tipo capturado",
      "marca": "Marca capturada",
      "modelo": "Modelo capturado",
      "anio": 2024,
      "numero_serie": "SERIE123",
      "placas": "ABC123",
      "color": "Blanco",
      "chasis": null
    },
    "combustible": { "tipo": "Diesel", "nivel_combustible_porcentaje": 45 },
    "condiciones_ingreso": "Descripción",
    "observaciones": "Daño o nota específica",
    "recibido_por": { "usuario_id": "uuid", "nombre": "Nombre" }
  },
  "inventario": {
    "checklist_version_id": "uuid",
    "elementos": [
      {
        "checklist_elemento_id": "uuid",
        "estado_codigo": "presente",
        "observaciones": null
      },
      {
        "elemento_adicional": { "codigo": "OTRO", "etiqueta": "Elemento adicional" },
        "estado_codigo": "no_aplica",
        "observaciones": "Detalle"
      }
    ]
  }
}
```

El servidor obtiene y confirma la relación real entre unidad y cliente; no acepta IDs de actor como prueba de autenticidad. Los snapshots deben derivarse de los maestros validados, permitiendo correcciones explícitas de los campos que el negocio confirme que se capturan manualmente. `nivel_combustible_porcentaje` acepta solo entero de 0 a 100 o `null`; `0` es un valor válido. Los estados del inventario son exactamente `presente`, `ausente` y `no_aplica`. `null` significa sin captura, nunca ausente. Los daños se describen en `observaciones`. La firma en la aceptación es opcional. La API devuelve `{ "data": { ...hoja, "recepcion": {...}, "inventario": {...}, "trabajos": [...] } }` o mantiene recursos separados con la misma semántica.

### Consultar y editar recepción

- `GET /api/documentos-cortos/:id` agrega `recepcion`, `entrega`, `inventario`, `aceptaciones` y metadatos de `evidencias` disponibles para `documentos_cortos.consultar`. Los datos personales se filtran según los permisos existentes.
- `PATCH /api/documentos-cortos/:id/recepcion` (`documentos_cortos.editar`) actualiza datos de recepción solo mientras la hoja está en construcción. No acepta estado, actor, fechas de auditoría ni campos de finalización.
- `GET /api/documentos-cortos/:id/inventario` devuelve versión del checklist y registros ordenados, incluidos elementos adicionales.
- `PATCH /api/documentos-cortos/:id/inventario/elementos/:elementoId` (`documentos_cortos.editar`) cambia estado u observación; `POST /api/documentos-cortos/:id/inventario/elementos` (`documentos_cortos.editar`) agrega elemento adicional. No hay DELETE físico.
- `GET /api/inventarios/checklists` devuelve solo versiones `publicada` y sus elementos; `GET /api/inventarios/estados` devuelve solo `presente`, `ausente`, `no_aplica`. Ambos usan `documentos_cortos.consultar`. Una versión en `preparacion` nunca se ofrece para captura.

### Entregar y finalizar

`POST /api/documentos-cortos/:id/finalizar` conserva `documentos_cortos.editar` y acepta el cuerpo opcional siguiente. La llamada actual sin cuerpo permanece válida.

```json
{
  "entrega": {
    "persona_entrega": { "usuario_id": null, "nombre": "Nombre" },
    "persona_recibe_vehiculo": { "usuario_id": null, "nombre": "Nombre" },
    "fecha_hora_entrega_efectiva": "2026-11-26T16:30:00-06:00",
    "observaciones": "Se entrega con dos llaves"
  }
}
```

Al recibir el cuerpo, el backend bloquea la hoja, verifica que no esté cancelada/finalizada, guarda los campos presentes de entrega (sin borrar los otros datos de recepción), y finaliza la hoja en la misma `withActorTransaction`. PostgreSQL fija `finalizado_por/en`; la auditoría de la hoja y de la fila de recepción se confirma o revierte junto con la operación. No se valida que los trabajos estén finalizados. No se exige inventario completo, aceptación ni firma para finalizar.

La fecha efectiva se acepta como RFC 3339 con zona/offset solo si el cliente la conoce y el negocio aprueba capturarla; si no se envía, la respuesta usa `documentos_cortos.finalizado_en` como hora registrada del acto de entrega. Esa hora se genera por PostgreSQL. Esta semántica de captura/backdating sigue pendiente de aprobación. Los campos de personas y observaciones también quedan opcionales hasta acordar responsabilidades y obligatoriedad. Si la hoja ya está finalizada, una repetición con campos presentes idénticos es idempotente; un cuerpo que intentaría cambiar los datos cerrados devuelve `409`.

### Aceptación y archivos

- `POST /api/documentos-cortos/:id/aceptaciones` (`documentos_cortos.editar`) guarda el texto/versión mostrados, la identidad declarada del aceptante y referencia opcional a firma; crea evento append-only y audita actor/fecha del sistema. La ausencia de firma es válida y no bloquea finalización.
- `GET /api/documentos-cortos/:id/aceptaciones` devuelve eventos y sus evidencias permitidas.
- `POST /api/documentos-cortos/:id/evidencias/cargas` solicita una carga privada y temporal con categoría, nombre y tipo declarado; el servidor crea la clave en Storage y valida límite/tipo.
- `POST /api/documentos-cortos/:id/evidencias/:evidenciaId/confirmar` verifica existencia, tamaño, checksum y pertenencia antes de persistir metadatos/link tipado.
- `GET /api/documentos-cortos/:id/evidencias` lista metadatos activos sin ruta privada ni URL permanente; `POST /api/documentos-cortos/:id/evidencias/:evidenciaId/descarga` devuelve una URL de descarga temporal autorizada; `POST .../:evidenciaId/eliminar` aplica baja lógica y conserva el objeto según política aprobada.
- Las operaciones de carga/confirmación/baja usan `documentos_cortos.editar`; consulta/descarga usa `documentos_cortos.consultar`. La firma es opcional y no se puede dar de baja después de que la use una aceptación.
- Todos los cambios requieren JWT, perfil activo, permiso por operación y transacción con actor. Las nuevas capturas usan permisos ya existentes: `crear` para creación, `editar` para cambios/cierre/archivos y `consultar` para lecturas. No se añaden ni asignan claves en esta propuesta. La administración/publicación de plantillas no tiene endpoint expuesto hasta que se apruebe quién puede publicarlas.
- Validaciones: porcentaje JSON entero en rango o `null`; códigos de estado enumerados exactamente; versión de checklist publicada; claves foráneas existentes, evidencia de la misma hoja y elemento de la versión correcta; actor derivado de JWT en `app.actor_*`, nunca del cuerpo; hora RFC 3339 con offset si se acepta fecha efectiva capturada. Errores: 400/422 validación, 401 autenticación, 403 permiso, 404 recurso, 409 estado incompatible, 413 archivo excedido, 415 formato no admitido.

## Decisiones que requieren aprobación

1. **Obligatoriedad de datos de entrega:** ¿persona que entrega, persona que recibe el vehículo y observaciones deben capturarse en la nueva UI, o pueden quedar vacías? El cierre actual sin cuerpo seguirá funcionando; la propuesta no introduce requisitos de cierre.
2. **Fecha efectiva:** ¿la hora efectiva debe ser siempre `finalizado_en` generado por PostgreSQL o se permite una hora capturada distinta (por ejemplo, entrega offline/anterior)? Si se permite, definir quién puede suministrarla, zona/offset y backdating permitido.
3. **Combustible:** el porcentaje queda aprobado como entero de 0–100 o NULL y se valida en PostgreSQL. Falta definir si `tipo_combustible` usa texto libre o un catálogo aprobado.
4. **Lista y versiones del checklist:** contenido final, códigos, orden y cuáles filas deben mostrarse/requerirse. La propuesta congela el contenido al publicar y solo permite capturar contra una versión publicada. Falta decidir quién puede publicar; no se agregan permisos nuevos ahora.
5. **Datos del cliente/camión:** qué snapshots deben aparecer en la representación imprimible; si tipo, color y chasis también se exigen en los maestros; cómo resolver diferencias entre maestro y observación física.
6. **Personas responsables:** significado operativo de “persona que recibe” en la recepción y “persona que entrega” al cliente; si se restringen a `usuarios` o admiten nombres externos; si se valida que el perfil asociado esté activo y la correspondencia entre UUID y nombre. La misma decisión se aplica a quien recibe el camión al finalizar.
7. **Aceptación:** texto legal exacto/versionado, identidad y rol del aceptante, y si se captura en todos los formatos. Una firma nunca es obligatoria; aceptación y firma no son requisitos de cierre en esta propuesta.
8. **Archivos:** tamaño/tipos permitidos, retención y purga, restauración de bajas lógicas, duración de URL temporal y acceso después del cierre. Las firmas son opcionales y no condicionan finalizar.
9. **Después de finalizar:** la propuesta bloquea recepción/inventario/aceptación/archivos al cierre y conserva la excepción actual de corregir folio. ¿Se requiere corrección administrativa como evento adicional, sin sobrescribir la captura original?

## Compatibilidad y riesgos

- No se cambia ni renombra ninguna columna histórica, ni se actualizan hojas/unidades existentes. Las columnas maestras nuevas son nullable; hojas históricas no requieren filas nuevas.
- La API actual rechaza campos desconocidos. La app debe desplegar backend antes de enviar propiedades nuevas; durante transición, llamadas antiguas deben seguir creando hojas básicas.
- El backend actual deriva cliente/unidad de maestros vigentes. La instantánea debe generarse en la transacción de creación desde filas bloqueadas/consistentes, para evitar una instantánea parcial frente a una edición concurrente.
- La regla actual de finalización se implementa en `validar_estado_trabajo()`. La propuesta deja intacto el estado y agrega triggers hijos con locks de fila. Los cambios de relación son inmutables; el guard verifica y bloquea la hoja original y la destino antes de rechazar una reasignación. Esto evita mover un hijo desde una hoja cerrada hacia otra abierta para evadir la restricción.
- Las hojas anteriores no tienen fila de recepción ni inventario; se preservan sin backfill ni valores inventados. El nuevo contrato es aditivo y mantiene el POST de finalización sin cuerpo.
- La carga de checklists debe crear elementos mientras la versión está en preparación y publicarla con actor. Un lock compartido en los elementos serializa la edición contra la transición de publicación; después, versión y elementos son inmutables. Las capturas solo aceptan versión publicada.
- El porcentaje es `smallint` con `CHECK (nivel_combustible_porcentaje BETWEEN 0 AND 100)`; el `CHECK` permite NULL. Estados inventario son FK al catálogo inmutable de exactamente tres valores. NULL queda como no capturado, no como ausente.
- La hora de finalización y la instantánea de entrega se registran en una sola transacción y generan auditoría. La firma enlazada a una aceptación no se puede reclasificar ni dar de baja lógicamente; su fila y el archivo privado conservan la relación.
- Alta de archivo en Storage y alta de metadatos SQL no son una transacción distribuida. Se necesitan cargas pendientes, verificación de objeto, compensación/reconciliación y registros auditados; nunca dejar objetos públicos para evitar esa complejidad.
- La migración final debe comprobar primero los nombres, triggers, constraints, grants y estados reales de RLS. No se pudo leer historial de migraciones desde `supabase_migrations.schema_migrations` porque esa relación no existe.

## Plan de pruebas (propuesta, sin ejecutar)

1. Crear una hoja completa y comprobar atomicidad de hoja, reserva única de folio, snapshots, checklist y trabajos; si cualquier paso falla, comprobar rollback completo.
2. Rechazar combustible menor a 0, mayor a 100, decimal y tipos no numéricos; aceptar 0, 100 y NULL.
3. Rechazar cualquier estado de inventario fuera de `presente`, `ausente`, `no_aplica`; aceptar NULL como no capturado y comprobar que no se representa como ausente.
4. Capturar todos los ítems/observaciones y adicionales; validar unicidad por ítem de plantilla y conservación de la versión usada.
5. No permitir usar versión `preparacion`; permitir publicar una versión no vacía con actor; bloquear modificaciones/eliminación de versión y elementos publicados. Probar simultaneidad entre edición/publicación y captura.
6. Modificar cliente/unidad después y confirmar que la recepción histórica devuelve snapshots originales, sin alterar maestros ni hoja.
7. Editar recepción/inventario mientras está en construcción y comprobar auditoría; después del cierre, rechazar cambios, reasignación de ID, cambio de hoja/inventario/versión o movimiento de fila entre hojas. Probar hoja origen cerrada/destino abierta, origen abierta/destino cerrada y ambas abiertas (relación inmutable).
8. Probar que edición y finalización simultáneas se serializan: si edición gana, queda auditada y luego cierra; si finalización gana, edición falla al releer el estado bloqueado.
9. Finalizar sin firmas y comprobar éxito; finalizar con una firma opcional y comprobar vínculo, privacidad y auditoría.
10. Finalizar con y sin cuerpo de entrega; verificar idempotencia del POST existente y atomicidad de los datos de entrega con el estado finalizado. Si falla la actualización del padre, comprobar que no queda entrega parcial.
11. Confirmar que no se exige finalizar trabajos: hoja puede finalizar con trabajos pendientes y estos conservan la excepción actual de finalizar después.
12. Intentar dar de baja la firma aceptada, cambiar su categoría o evidencia asociada; debe rechazarse. Verificar baja lógica ordinaria de evidencia no aceptada y retención del objeto privado.
13. Probar permiso insuficiente, perfil inactivo, JWT inválido, campos de actor falsificados y acceso/descarga no autorizados.
14. Verificar auditoría de creación/edición/publicación, inventario, aceptación, entrega/finalización, evidencias y baja; validar actor y snapshots old/new.
15. Ejecutar regresión de folio/reserva, cancelación, estados existentes, RLS y hojas históricas sin datos de Fase 7; probar compatibilidad con llamadas actuales.

Al redactar esta propuesta inicial no se crearon datos de prueba reales ni se ejecutaron pruebas; el estado de validación posterior aparece en la sección «Preparación de migración».

## Orden recomendado

1. Resolver decisiones pendientes, conciliar nuevamente esquema, triggers, roles y grants reales y revisar el SQL como artefacto de migración.
2. Preparar una migración incremental aditiva; crear catálogo aprobado y checklist en preparación, cargar elementos aprobados, y publicar la primera versión con actor auditado.
3. Validar con base aislada los triggers de estado, locks, relaciones, ciclo de publicación, aceptación/firma, auditoría y Storage privado.
4. Extender repositorios, validaciones y API, manteniendo los endpoints anteriores y el permiso actual `documentos_cortos.editar` para finalizar. No cambiar permisos existentes en esta fase.
5. Ejecutar suite de migración/regresión y revisar diferencias de esquema; desplegar backend compatible.
6. Implementar el frontend contra los contratos validados y realizar pruebas de flujo de captura, firma, entrega y consulta.

## Estado original antes de ejecutar pruebas PostgreSQL

**En ese momento todavía no.** Faltaban pruebas aisladas y lectura del esquema real. La lista de decisiones de negocio sigue registrada arriba; no exige crear una plantilla inicial ni hace obligatorios los datos opcionales de cierre.

La validación realizada después se documenta en el apartado de resultados siguiente. El historial remoto de migraciones continúa sin estar disponible para conciliación.

## Preparación de migración — 26 de noviembre de 2026

Se preparó [202611260001_hoja_corta_fisica.sql](../../supabase/migrations/202611260001_hoja_corta_fisica.sql) como migración incremental. La propuesta anterior se conserva como antecedente y no fue editada. La migración nueva no actualiza registros existentes, no altera la lógica de folios, no modifica las órdenes largas ni añade estados productivos.

### Esquema vivo consultado

La conexión a Supabase se usó exclusivamente dentro de una transacción `READ ONLY`, con `transaction_read_only = on`; la versión observada fue PostgreSQL 17.12. Se inspeccionaron columnas, constraints, índices, funciones, triggers, RLS, políticas y privilegios de las tablas del flujo. El esquema desplegado contiene las tablas V4 esperadas y las columnas nuevas de unidades aún no estaban presentes. Las tablas relevantes tienen RLS habilitado, sin políticas directas; `anon` y `authenticated` no tienen privilegios directos sobre las tablas operativas. `service_role` sí tiene privilegios CRUD y `TRUNCATE` en algunas tablas existentes. La propuesta conserva esos grants históricos; agrega triggers `BEFORE TRUNCATE` en las tablas del flujo para que un `TRUNCATE` accidental no omita las protecciones por fila.

No se encontró `supabase_migrations.schema_migrations`, por lo que no se pudo confirmar desde la base el historial aplicado. Storage no tenía buckets. La migración preparada crea `ca-portal-evidencias` como privado solo si no existe; si el identificador ya existe con `public = true`, falla para evitar cambiarlo silenciosamente. El nombre del bucket es una decisión técnica propuesta que debe confirmarse antes de ejecutar. No se crean políticas públicas ni se exponen rutas permanentes; el backend deberá firmar accesos temporales desde el servidor.

### Diferencias y controles añadidos

- Fuel se conserva como `smallint`, un tipo entero PostgreSQL que cubre exactamente el rango y `CHECK` aprobados (0–100 o `NULL`). No hay regla extra sobre el año del vehículo.
- La migración empieza con preflight de PostgreSQL 17, dependencias V4 y columnas parcialmente desplegadas; cualquier discrepancia aborta en vez de continuar sobre un esquema inesperado.
- En nuevas tablas, el privilegio `service_role` se limita por operación. No se cambian grants de tablas existentes. `TRUNCATE` se bloquea con triggers en hojas, reservas, trabajos, evidencias y tablas nuevas para preservar historial, sin revocar permisos históricos.
- Se incluyen guardas de relación e identificador, bloqueo ordenado de hoja origen/destino, y `FOR SHARE` para serializar ediciones hijas con la finalización que toma `FOR UPDATE`. Se conserva el validador de estado existente y la excepción para completar trabajos pendientes.
- No se crea ni publica una plantilla inicial. El catálogo aprobado de estados sí se inicializa con `presente`, `ausente` y `no_aplica`. El checklist real requiere una versión `preparacion`, la lista aprobada de elementos, revisión y publicación auditada por un usuario.
- Las aceptaciones son eventos append-only y opcionales. La firma enlazada no puede desvincularse ni darse de baja lógicamente. Los registros históricos no reciben valores sintéticos ni backfill.

### Pruebas aisladas

Se preparó `supabase/tests/database/fase7_hoja_corta_fisica.test.sql`, una suite pgTAP transaccional que revierte sus fixtures al final. Incluye controles para rango de combustible, catálogo de inventario, ciclo de publicación, snapshots, reasignación histórica, edición luego de finalizar, ausencia de firma requerida, protección de firma aceptada, privacidad del bucket, permisos directos y auditoría. El elemento del checklist en la prueba tiene código sintético `TEST_ONLY`, solo para fixture temporal; no propone un accesorio físico.

Se ejecutó la suite en una instancia local aislada PostgreSQL 17.12, puerto `127.0.0.1:55439`, con pgTAP 1.3.4 (SQL oficial cargado solo en las bases temporales). **24/24 aserciones pasaron**. También se aplicaron las seis migraciones V4 y los cuatro parches en orden: folio, estado de trabajos, permisos de clientes/unidades y permisos de documentos/trabajos. La suite V4 original pasó 68/68 antes de Fase 7; después de Fase 7 se ejecutó una copia temporal con sus expectativas de esquema ajustadas a las 26 tablas y volvió a pasar 68/68. No se modificó la suite V4 del repositorio.

Se probaron carreras reales en dos conexiones: edición primero permite guardar y después finalizar; finalización primero bloquea la edición hasta que esta despierta y la rechaza por estado finalizado. Una hoja previa a Fase 7 conservó folio, estado, observaciones y reserva, sin recibir filas de recepción o inventario. Las pruebas y fixtures corrieron únicamente en las bases temporales y se revirtieron o retiraron con el clúster. No hubo SQL de escritura contra Supabase.

El primer intento de pgTAP detectó un error en el trigger genérico: referenciaba campos `NEW` que no pertenecían a la tabla que se estaba actualizando. Se corrigió mediante ramas por tabla y se repitieron las suites con éxito. También se ajustó el número de serie sintético del test a la regla V4 de mayúsculas y dígitos. La suite de Fase 7 incluye ahora una prueba explícita de bloqueo de `TRUNCATE`.

El servidor PostgreSQL 17 ya estaba instalado y registrado como servicio; `psql` existía dentro de `Program Files` aunque no estaba en `PATH`. Docker no tenía motor accesible y WSL devolvió acceso denegado, por lo que se inicializó el clúster con los binarios existentes en `%TEMP%`, escuchando solo en loopback. Para el andamiaje local se usaron tablas mínimas `auth.users` y `storage.buckets`, no el stack completo de Supabase Auth/Storage. El clúster y archivos temporales se retiraron; el servicio PostgreSQL preexistente permaneció en ejecución. El SQL de Fase 7 solo se ejecutó en estas bases locales.

### Impacto backend (sin implementar)

El backend actual rechaza propiedades desconocidas y `POST /api/documentos-cortos/:id/finalizar` no recibe cuerpo. Para compatibilidad, mantener los endpoints actuales y ampliar el parser/DTO de forma aditiva. En el cierre, bloquear la hoja con `FOR UPDATE`, guardar los campos opcionales de entrega y cambiar a `finalizado` en la misma `withActorTransaction`; seguir admitiendo llamada sin cuerpo, atribución automática del trigger, cierre con trabajos pendientes e idempotencia existente. Si ya finalizó, impedir modificaciones de entrega. Añadir lecturas/escrituras de recepción e inventario bajo los permisos actuales; publicar checklists solo mediante operación auditada aún por definir; adjuntos requieren carga privada, verificación de objeto y URL temporal emitida por backend. Desplegar backend compatible antes de enviar los nuevos campos desde clientes.

### Estado para revisión

La migración está **lista para revisión final**: se aplicó sobre PostgreSQL 17.12 local y pasaron las suites y carreras indicadas. Esto valida el SQL en PostgreSQL, no la integración con el servicio real de Storage ni el despliegue de backend. Antes de ejecutar en Supabase hay que revisar el identificador `ca-portal-evidencias`, confirmar el estado/historial de migraciones por una vía disponible y revisar el diff final. El checklist real, responsables y fecha capturada, catálogo de combustible, texto de aceptación y correcciones postcierre siguen decisiones pendientes; no bloquean las filas opcionales ni el cierre aprobado.
