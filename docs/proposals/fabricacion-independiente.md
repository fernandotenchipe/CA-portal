# Órdenes de Fabricación independientes — diseño y aplicación en desarrollo

> **Estado actual: IMPLEMENTADO — PENDIENTE DE ACEPTACIÓN OPERATIVA.** Las secciones de implementación y validación más abajo sustituyen los planes y pendientes de las fases de diseño que ya quedaron completados. El registro general está en [registro-cambios.md](../database/registro-cambios.md); la prueba operativa está en [cierre-prueba-operativa-fabricacion-independiente.md](../backend/cierre-prueba-operativa-fabricacion-independiente.md).

## Estado tras autorización del 16 de diciembre de 2026

La propuesta exacta (SHA-256 `BA3A725277B3C84DCCA889CFE66097B0534492AD3B6F36902855C838B62E01C4`) se copió a `supabase/migrations/202612150002_fabricacion_independiente.sql` y se aplicó en Supabase de desarrollo. Postflight de solo lectura: PostgreSQL 17.12; columna nullable, RPC y guardias presentes; RLS y auditoría activos; anon/authenticated sin EXECUTE en la RPC; cinco órdenes y dos versiones históricas intactas, cero órdenes sin Hoja y cero cierres inválidos.

El SQL se aplicó mediante conexión PostgreSQL directa, no mediante Supabase CLI. Por ello el archivo quedó registrado en el repositorio, pero **no se insertó una fila adicional en `supabase_migrations.schema_migrations`**: esa escritura no forma parte del SQL exactamente autorizado. Antes de usar `db push`, reconciliar el historial bajo autorización específica; el preflight de la migración rechaza una segunda ejecución.

La fase de concurrencia quedó detenida. Las órdenes, Hojas y versiones tienen protección de borrado histórico. Para demostrar que la segunda transacción recibe el rechazo tras el éxito de la primera, esta última debe hacer COMMIT; una orden/Hoja sintética confirmada no podría eliminarse bajo las reglas actuales. Si la primera hace ROLLBACK, la segunda podrá continuar y no prueba el conflicto. La misma orden sintética tampoco es visible desde otra conexión mientras siga sin confirmar. No se creó ningún fixture persistente. Backend y frontend de esta fase permanecen pendientes conforme a la condición del propietario.

### Recuperación

Con cero órdenes independientes (comprobar `SELECT count(*) FROM public.ordenes_fabricacion WHERE documento_corto_id IS NULL`), se puede preparar una reversión transaccional específica. Antes, comprobar que no se hayan creado versiones o vínculos con las nuevas reglas. En una transacción con `lock_timeout` corto, bloquear `documentos_cortos`, `ordenes_fabricacion` y `versiones_fabricacion`; revocar y eliminar la RPC de vinculación; eliminar el trigger `versiones_fabricacion_hoja_requerida` y su función; eliminar `ordenes_fabricacion_finalizada_requiere_hoja`; restaurar las seis funciones de `output/fabricacion-independiente/funciones-originales.sql` mediante `CREATE OR REPLACE` (conserva ACL), y finalmente restaurar `NOT NULL` en `documento_corto_id`. Comprobar conteos, RLS, ACL y hashes originales antes del COMMIT. Si existe alguna orden independiente, **no ejecutar esta reversión**: primero requerir una decisión explícita de tratamiento histórico. La reversión no se ejecutó.

## Evidencia real

Lectura del 15 de diciembre de 2026, conexión configurada en backend/.env: PostgreSQL 17.12. Transacción `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, comprobada con `transaction_read_only=on`, terminada con ROLLBACK. Cinco órdenes, dos versiones, ninguna orden sin Hoja. No se consultaron nombres de clientes ni contenidos de especificaciones.

Se recuperaron definiciones de funciones, columnas, restricciones, triggers, ACL y RLS. `ordenes_fabricacion.documento_corto_id` es NOT NULL, FK RESTRICT y UNIQUE. RLS activo en órdenes y versiones. Las RPC de guardar, confirmar y finalizar pertenecen a postgres y conceden EXECUTE solo a postgres y service_role. Los triggers de auditoría están habilitados. La confirmación desplegada conserva compatibilidad de unidad, alcance autorizado/retirado, idempotencia y contexto histórico de Cotizaciones.

Respaldo: `output/fabricacion-independiente/esquema-vivo.json` y `funciones-originales.sql`. El primero contiene metadatos estructurales y conteos; el segundo las seis definiciones reemplazadas, propietario y ACL. No es un respaldo de datos.

## SQL completo

`supabase/proposals/202612150002_fabricacion_independiente_propuesta.sql`.

- Una transacción y un único COMMIT final; sin DML sobre registros existentes ni cambios de secuencias.
- Preflight compara hashes de las seis funciones y restricciones de órdenes contra el esquema leído, y rechaza aplicación parcial. Bloqueos con timeout; un error aborta toda la transacción.
- Conserva FK y UNIQUE; permite NULL en la Hoja. CHECK prohíbe finalizar sin Hoja.
- Reemplaza proteger_orden_documento, validar_orden_servicio_fabricacion, guardar_borrador_orden_fabricacion, confirmar_version_fabricacion, finalizar_orden_fabricacion y cancelar_orden_fabricacion mediante CREATE OR REPLACE; conserva sus ACL y propietario.
- Añade RPC vincular_hoja_orden_fabricacion(uuid,uuid,bigint), con actor activo, rol activo y permiso existente ordenes_fabricacion.editar. EXECUTE solo service_role y propietario, nunca anon/authenticated.
- Vinculación Hoja -> Orden, primera asociación únicamente, Hoja abierta y fabricación nueva; UNIQUE evita duplicados incluso frente a rutas alternativas. Reintentar la misma asociación no escribe. Revisión obsoleta produce 40001. El trigger incrementa la revisión y conserva especificaciones y demás datos.
- Añade guardia de inserción de versiones sin Hoja. **Es una protección provisional**, no una decisión comercial definitiva. Confirmación/inicio previo al ingreso permanece pendiente. No se crea estado ni configuración para decidirlo implícitamente.
- No cambia funciones de Cotizaciones ni snapshot_contexto_orden_fabricacion. No cambia RLS, permisos de roles de aplicación, tablas de auditoría ni evidencias. Los archivos siguen requiriendo Hoja abierta: cargarlos antes del ingreso no forma parte del requisito autorizado.

## Cardinalidades

Orden -> Hoja: 0..1 (1 al finalizar). Hoja -> Orden: 0..1, incluso si la orden está cancelada. Orden -> versiones: 0..N; borrador en la orden existente. Hoja -> cotizaciones: 0..N, sin nuevas relaciones comerciales directas desde orden.

## Backend implementado

- `POST /api/ordenes-fabricacion` admite creación desde Hoja o creación independiente con `solicitud_id`; los cuerpos que contienen ambos identificadores se rechazan con 422. La creación independiente conserva la misma clave de solicitud durante la recuperación de resultados inciertos.
- Listado y detalle admiten Hoja, cliente y camión ausentes; vincular llama a la RPC desplegada mediante una transacción con actor. Las rutas de borrador, confirmación, finalización, cancelación, versiones, evidencias e integración con alcance autorizado de Cotizaciones conservan sus contratos y controles.
- Hojas elegibles admiten búsqueda y paginación; el contrato vigente está en [API de Órdenes de Fabricación](../backend/ordenes-fabricacion-api.md).

## Frontend implementado

- La pantalla de nueva Orden permite iniciar desde una Hoja o sin Hoja. El detalle identifica órdenes pendientes de vincular y conserva el borrador; el selector de Hojas elegibles ahora busca y pagina.
- La confirmación y finalización siguen bloqueadas sin Hoja. El alcance cotizado se integra después de vincular, sin exponer importes comerciales en las instrucciones de Fabricación.

## Validación, pendientes y restricciones vigentes

- Estado desplegado conocido: la migración `202612150002_fabricacion_independiente.sql` está aplicada en Supabase de desarrollo. El postflight documentado confirmó restricciones/RPC, RLS y auditoría; la última lectura registró cinco órdenes, dos versiones y cero órdenes independientes. No se crearon datos para esta validación de cierre.
- Pruebas dirigidas de esta corrección: frontend Fabricación 29/29; API backend 10/10 con dependencias simuladas. También pasaron typecheck de frontend, build de backend, ESLint dirigido y `git diff --check`. No se ejecutaron las suites completas ni una escritura HTTP real en esta tarea.
- **Aceptación operativa pendiente:** no se encontró un perfil LOGISTICA activo en la lectura reportada. La primera prueba debe realizarse con una operación legítima y un perfil operativo existente habilitado mediante el procedimiento administrativo autorizado; ver la [guía de cierre operativo](../backend/cierre-prueba-operativa-fabricacion-independiente.md).
- **Concurrencia real pendiente:** no se probó entre transacciones concurrentes. Se conservan UNIQUE, bloqueos y validaciones; no se relajaron restricciones.
- **Restricción provisional:** no se puede confirmar especificaciones ni finalizar una Orden sin Hoja vinculada. La posibilidad comercial de iniciar fabricación antes del ingreso sigue pendiente de decisión.
- **Alcance vigente:** solo plataformas; archivos privados de la Orden aún requieren una Hoja abierta para cargarse. No se incorporan costos, empleados ni tiempos de producción.
- **Deuda transversal:** falta `supabase_migrations.schema_migrations`; la reconciliación exacta de versiones de todo el ERP sigue pendiente y no se ejecutó.
