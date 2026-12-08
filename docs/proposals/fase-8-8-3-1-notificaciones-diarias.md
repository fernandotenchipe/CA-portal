# Fase 8.8.3.2 — Infraestructura del resumen diario de fabricación

**Estado:** propuesta técnica revisada en PostgreSQL 17.12 aislado. No aplicada a Supabase. Envío y programación real siguen deshabilitados.

## Modelo persistente

La propuesta SQL está en [`202612070001_notificaciones_fabricacion_diarias_propuesta.sql`](../../supabase/proposals/202612070001_notificaciones_fabricacion_diarias_propuesta.sql). Usa tablas nuevas y no toca `reportes_diarios` ni migra datos de fabricación:

| Tabla | Función |
|---|---|
| `notificaciones_fabricacion_lotes` | Un registro por fecha de corte Monterrey, con periodo semiabierto, fecha de elegibilidad congelada, clave idempotente, estado, lease, política de reintentos y conteos. |
| `notificaciones_fabricacion_lote_versiones` | Vínculo append-only entre lote y snapshot confirmado. Una restricción UNIQUE global impide asignar la misma versión a dos lotes. |
| `notificaciones_fabricacion_intentos` | Cada llamada al proveedor, su aceptación, rechazo o resultado incierto, tiempos, clave idempotente estable y código de error sanitizado. |
| `notificaciones_fabricacion_eventos` | Bitácora append-only de creación/reserva, recuperación, cálculo de resumen, inicio y cierre de intentos, incertidumbre y conciliación. |

Se toman únicamente `versiones_fabricacion` V2+ con fila relacionada en `confirmaciones_fabricacion`. El corte usa `creada_en` y una ventana `[19:00 local anterior, 19:00 local del corte)`; `V1` y borradores quedan fuera. Una transacción visible tarde o una ejecución omitida se captura en el siguiente lote vencido. Cada lote conserva su elegibilidad inicial y sus miembros aunque el transporte falle.

RLS queda habilitado sin políticas para `anon` ni `authenticated`. Se revocan DML/TRUNCATE directos de roles de aplicación; el backend obtiene escrituras mediante RPC `SECURITY DEFINER` con `search_path` fijo. El rol backend conserva lectura de las tablas para reconstruir los miembros del lote. Las tablas fuente, snapshots y confirmaciones no se actualizan.

## Reserva, envío y recuperación

1. `reservar_siguiente_lote_notificacion_fabricacion` crea fechas de corte vencidas desde `FABRICATION_DAILY_ELIGIBLE_SINCE`, serializa al coordinador con advisory lock, reclama el lote con bloqueo de fila y lease, y asigna versiones confirmadas aún no incluidas.
2. Un lote sin versiones se cierra como `sin_cambios`; no se crea intento ni se llama al proveedor.
3. Para un lote reservado, el worker lee sus snapshots, reconstruye el resumen con el comparador compartido, registra conteos y crea un intento. La entrega se hace fuera de una transacción SQL.
4. Solo la aceptación confirmada con ID del proveedor permite el estado `enviado`. Un rechazo explícito deja estado `fallido` y fecha de reintento exponencial acotada; la clave de idempotencia permanece igual entre intentos.
5. Un timeout, respuesta incompleta o caída tras abrir el intento se marca `resultado_incierto`; el worker no lo reenvía. Un operador debe conciliarlo con el proveedor. Solo al confirmar que el proveedor no aceptó puede regresar a `fallido` para reintentar.
6. Un lease vencido antes de abrir el intento se recupera automáticamente y mantiene los miembros; con un intento abierto se clasifica como incierto. El proceso no adelanta un checkpoint por encima de un lote fallido.

No existe “exactamente una vez” distribuido entre PostgreSQL y correo. La protección contra duplicados requiere que el proveedor futuro honre la misma clave idempotente por lote. Mientras no exista proveedor con esa garantía, `resultado_incierto` requiere conciliación manual y no se reintenta automáticamente.

## Worker y programación

`FabricationDailyWorker.runOnce()` quedó como punto invocable, sin ruta HTTP ni temporizador. Si la configuración está apagada devuelve `disabled`; con simulación devuelve un preview de solo lectura; sin fecha de elegibilidad o sin transporte configurado no procesa. No se configuró ni activó una tarea.

Programación recomendada para una fase posterior: job externo de una sola ejecución iniciado después de las 19:00 `America/Monterrey`, repetido periódicamente para drenar cortes omitidos/reintentos vencidos. Cada invocación procesa a lo sumo un lote. Evitar timers dentro de cada réplica HTTP. El job debe alertar por `fallido` agotado y `resultado_incierto`, usar el mismo `DATABASE_URL` backend protegido y no depender de una sesión del portal.

No se seleccionó proveedor, destinatario, remitente ni plataforma de scheduler. El transporte es una interfaz inyectable para pruebas, no un adaptador real.

## Configuración y datos libres

Defaults: `FABRICATION_DAILY_NOTIFICATIONS_ENABLED=false`, `FABRICATION_DAILY_SIMULATE_ONLY=true`, proveedor `none`, destinatarios/remitente/clave vacíos, elegibilidad no establecida. La fecha de inicio es obligatoria antes de reservar lotes y evita acumular automáticamente todas las versiones históricas. Parámetros propuestos: máximo 5 intentos, backoff inicial 60 s, máximo 3600 s y lease 300 s; límites se validan y no son reglas de negocio permanentes.

El HTML escapa todo texto libre. Aun así, observaciones, especificaciones especiales, nombres de responsables y nombres de archivos podrían contener datos personales o comerciales. No se redactan ni eliminan automáticamente. Antes de activar correos deben aprobarse destinatarios y política de privacidad. Enviar un mismo mensaje a múltiples destinatarios puede revelar sus direcciones; falta decidir entrega individual o canal BCC.

## Pruebas

`backend/tests/notificaciones-fabricacion-diarias.test.mjs` prueba presentación/escape, filtros V2+, simulación sin escrituras, ausencia de intento sin cambios, aceptación, rechazo reintentable e incertidumbre. La suite normal no envía correos. El test de integración opcional `backend/tests/notificaciones-fabricacion-postgres.integration.test.mjs` exige `CA_NOTIFICATIONS_PG_URL` y bloquea salvo DB `ca_notifications_fase8832`, PostgreSQL 17+ y loopback. Crea fixtures sintéticos persistentes en esa base descartable; nunca debe apuntarse a Supabase.

Ejecución aislada ya realizada en PostgreSQL 17.12 con migraciones core/V4, parches, Fase 7 y Fase 8.4 aplicados localmente. La RPC y la reserva concurrente se probaron contra PostgreSQL real, no mocks. Se encontraron y corrigieron tres defectos en la primera ejecución: una referencia ambigua en `ON CONFLICT`, una transición de `procesando` a `sin_cambios` que el trigger no permitía, y columnas ambiguas al insertar intentos. La propuesta corregida se volvió a aplicar en una base aislada recién reconstruida. También se provocó un conflicto de índice después de las primeras DDL; las cuatro tablas y la RPC no quedaron creadas parcialmente, comprobando el rollback transaccional, y después se aplicó la propuesta completa.

La prueba comprueba día sin cambios, V1 excluida, varios cambios para una orden y varias órdenes, límite exacto 19:00, elegibilidad inicial, una sola reserva ganadora de dos workers concurrentes, unicidad de pertenencia, reanudación con lease expirado antes del intento, respuesta incierta después de iniciar, conciliación negativa, reintento/backoff, auditoría, RLS y permisos. La versión creada exactamente a las 19:00 se confirma sin asignar y queda elegible para la siguiente ventana. Como el reloj real de la instancia aislada estaba antes de las 19:00 locales, la RPC de esa siguiente fecha (que todavía no estaba vencida) no se invocó; se verificó su elegibilidad temporal con una consulta SQL. Resultado final: integración PostgreSQL **1/1 aprobada**; backend **99 aprobadas, 0 fallidas y 2 omitidas** (histórica conectada y PG opt-in, ejecutada por separado); frontend **114/114 aprobadas**.

El test integrado usa el mismo nombre fijo de base como guard de seguridad. Para repetirlo, crear primero una base descartable nueva y aplicar migraciones más propuesta; no borrar fixtures en una base compartida. Ejemplo local:

```powershell
$env:CA_NOTIFICATIONS_PG_URL = 'postgresql://postgres@127.0.0.1:55439/ca_notifications_fase8832'
node --test tests/notificaciones-fabricacion-postgres.integration.test.mjs
```

## Consultas preflight de solo lectura

Ejecutar antes de una futura aplicación:

```sql
BEGIN TRANSACTION READ ONLY;
SELECT current_setting('server_version') AS postgres_version;
SELECT to_regclass('public.ordenes_fabricacion') AS ordenes,
       to_regclass('public.versiones_fabricacion') AS versiones,
       to_regclass('public.confirmaciones_fabricacion') AS confirmaciones,
       to_regclass('public.usuarios') AS usuarios;
SELECT table_name FROM information_schema.tables
 WHERE table_schema='public' AND table_name IN (
   'notificaciones_fabricacion_lotes','notificaciones_fabricacion_lote_versiones',
   'notificaciones_fabricacion_intentos','notificaciones_fabricacion_eventos');
SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname='versiones_fabricacion_resumen_diario_idx';
SELECT proname, pg_get_function_identity_arguments(p.oid) AS argumentos
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND proname LIKE '%notificacion_fabricacion%';
ROLLBACK;
```

Antes de usar el SQL, si cualquiera de los cuatro nombres de tabla o una función objetivo ya existe, detenerse y comparar sus definiciones; no re-ejecutar ni asumir aplicación parcial inocua.

## Verificación postflight de solo lectura

```sql
BEGIN TRANSACTION READ ONLY;
SELECT c.relname AS tabla, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN (
   'notificaciones_fabricacion_lotes','notificaciones_fabricacion_lote_versiones',
   'notificaciones_fabricacion_intentos','notificaciones_fabricacion_eventos')
 ORDER BY c.relname;
SELECT c.relname AS tabla, t.tgname AS trigger, p.proname AS funcion
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_proc p ON p.oid=t.tgfoid
 WHERE n.nspname='public' AND NOT t.tgisinternal AND c.relname LIKE 'notificaciones_fabricacion_%'
 ORDER BY c.relname,t.tgname;
SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
 WHERE table_schema='public' AND table_name LIKE 'notificaciones_fabricacion_%'
 ORDER BY table_name,grantee,privilege_type;
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS argumentos,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role_ejecuta,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_ejecuta,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_ejecuta
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname LIKE '%notificacion_fabricacion%'
 ORDER BY p.proname;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND indexname LIKE 'notificaciones_fabricacion_%';
ROLLBACK;
```

Una primera ejecución productiva posterior deberá corroborar además: lote único por fecha, eventos de reserva/resultado, miembros V2+ confirmados sin repeticiones, `sin_cambios` sin intento, proveedor aceptó antes de `enviado`, y ningún cambio en `reportes_diarios` ni tablas existentes de Hojas/Órdenes.

## Decisiones pendientes antes de activar

1. Proveedor con soporte idempotente documentado y transporte backend correspondiente.
2. Fecha/hora exacta de inicio de elegibilidad; confirmar que no se enviará backlog anterior.
3. Destinatarios, remitente verificado y envío individual o BCC.
4. Política de datos personales en observaciones, especificaciones y nombres de archivo.
5. Operador responsable de conciliar resultados inciertos y alertas de intentos agotados.
6. Scheduler/hosting, zona horaria operativa y frecuencia de drenado.

**Dictamen:** el SQL y los estados de persistencia superaron pruebas reales PostgreSQL 17.12 aislado tras correcciones; la propuesta está lista para revisión técnica previa, no para activación. No fue ejecutada en Supabase, no se enviaron correos ni se programó tarea real.
