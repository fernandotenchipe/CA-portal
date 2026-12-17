# Registro de cambios de consolidación V4

## Corrección de orden de triggers de reportes

- Se movieron `reportes_destinatarios_validar` y `reportes_destinatario_resultado_proteger` para crearlos después de `public.reportes_diarios_destinatarios` y sus índices, dentro de `202611180005_audit_notifications_reports.sql`. No cambian las reglas de negocio ni las funciones asociadas.
- Se revisó el orden de las seis migraciones: no se encontraron otras referencias prematuras en `CREATE TRIGGER`, `ALTER TABLE`, claves foráneas, políticas o concesiones; las demás dependencias se crean previamente o pertenecen a migraciones anteriores.
- Como hubo intentos manuales en Supabase, el estado remoto es desconocido. Se añadió `docs/database/recuperacion-ejecucion-manual.md` con consultas de solo lectura y rutas de recuperación no destructivas. No se conectó ni ejecutó SQL remoto y no se recomienda reaplicar hasta revisar los resultados.
- La corrección es estática; no se validó ejecutando PostgreSQL porque el entorno local no dispone de servidor/cliente y Docker no está accesible.

Fecha de consolidación: 2026-11-19. Cambios solo en diseño SQL y documentación; no se ejecutaron.

## Ajuste previo a validación técnica

- Se eliminó del trigger de estado la condición que obligaba a finalizar todos los trabajos y la orden antes de finalizar una hoja corta. La hoja conserva solo los estados `en_construccion` y `finalizado`; la agregación queda como opción futura sujeta a aprobación del negocio.
- Se permitió finalizar únicamente el estado de trabajos/órdenes pendientes bajo una hoja finalizada. El trigger compara la fila completa excluyendo estado, metadatos de finalización y `actualizado_en`; cambios adicionales y trabajos con baja lógica se rechazan. Actor y auditoría se mantienen obligatorios.
- La revisión estática confirmó seis migraciones iniciales ordenadas, 18 tablas y referencias a tablas públicas existentes; facturación sigue fuera del orden inicial. No fue posible levantar PostgreSQL: no hay servidor/cliente instalado y Docker Desktop no logró iniciar su daemon. Por ello no se ejecutaron migraciones ni pruebas funcionales.
- Se añadió la guía de ejecución local compatible con Supabase CLI; utiliza el destino local sin `supabase link` ni opciones remotas.
- Se añadió `bootstrap_first_admin`, invocable solo por el propietario de la base y de un solo uso mientras `public.usuarios` está vacío. Crea el perfil con rol Administración y registra auditoría como sistema para resolver el ciclo de identidad inicial sin habilitarlo al backend `service_role`.
- Se añadió una suite pgTAP de integridad y seguridad en `supabase/tests/database/v4_integrity.test.sql`, más escenarios manuales de concurrencia. La suite no se ejecutó porque PostgreSQL/Docker no está disponible.

## Decisiones de negocio incorporadas

- Se agregaron roles iniciales Administración, Ventas y Logística, el permiso `auditoria.consultar` reservado a Administración y la marca de destinatario del reporte diario.
- La serie ahora es una única columna `A-Z0-9`, mayúscula y única; normalizará el servidor antes de persistir.
- Los folios conservan guiones, comparan sin espacios y en mayúsculas. Se permite corrección mediante tabla histórica `folios_fisicos_reservados`, con UNIQUE global y trigger transaccional; se retiró la regla que prohibía corregir folios.
- Se sustituyeron estados de fabricación previos por `en_construccion/finalizado`; finalización registra actor/fecha y los cambios ordinarios posteriores fallan.
- Se genera V1 al crear orden; versiones consecutivas se crean con bloqueo y no se actualizan/eliminan. El RPC de corrección excepcional requiere motivo y actor.
- Evidencias quedaron en migración inicial separada; se conserva metadata y la eliminación es lógica, sin purga del objeto Storage.
- Se endureció el contexto de auditoría a usuario o sistema y no se acepta auditor nulo silencioso. Una modificación auditada también crea un resumen y destinatarios activos.
- Se documentó el horario diario fijo y el periodo anterior en `America/Monterrey`, con deduplicación por día y destinatario.
- Facturación se retiró de migraciones iniciales y se movió a un borrador SQL futuro fuera de `supabase/migrations/`; se mantiene tentativa la relación uno-a-uno.

## Archivos

- Reescritos: `modelo-er-v4.md`, `diccionario-datos.md`, `reglas-integridad.md`, `decisiones-pendientes.md`, `revision-tecnica.md`.
- Añadida: `guia-pruebas-local-supabase.md` con pasos para aplicar el conjunto inicial sin vincular a remoto.
- Añadida: `supabase/tests/database/v4_integrity.test.sql` con pruebas pgTAP de esquema, restricciones, auditoría, permisos y operaciones negativas.
- Añadido: este registro.
- Ajustados: migraciones iniciales `001` a `006`; `004_billing_evidence.sql` se reemplazó por `004_evidences.sql`.
- Añadido fuera del orden inicial: `supabase/future_migrations/202611180007_billing_external_draft.sql`.
- Se eliminaron marcadores `.gitkeep` de `docs/` y `supabase/migrations/` porque ahora contienen documentos/migraciones reales.

## Corrección del cierre de reservas de folio

- Causa: `validar_cierre_reserva_folio()` comparaba `to_jsonb(NEW)` con `to_jsonb(OLD)` en un trigger `BEFORE UPDATE`. La reserva incluye `folio_normalizado`, columna generada cuyo valor nuevo todavía no está calculado en ese punto; la comparación completa difería aunque solo cambiara `es_actual`.
- Corrección: la función de corrección de la hoja establece temporalmente `ca.folio_correction_document_id` para la reserva asociada, restaura el contexto al terminar, y el trigger valida ese documento y compara explícitamente las columnas base inmutables. Se conserva la reserva histórica y su índice UNIQUE; solo la ruta auditada de corrección puede marcar la reserva actual como histórica.
- Regresión: se comprueba que la corrección legítima pasa, que la reserva anterior permanece, que el nuevo folio queda actual y que una actualización directa `es_actual = false` se rechaza. El total de la suite pasa a 68 asertos.
- Se actualizaron las migraciones originales 002 y 005 para instalaciones nuevas y se creó `supabase/patches/202611200001_fix_folio_reservation_guard.sql` para la base de desarrollo que ya ejecutó manualmente las migraciones. El parche solo reemplaza funciones y conserva/revoca los permisos previstos; no modifica filas ni elimina objetos.
- No se ejecutó el parche ni la suite en Supabase. La aplicación del parche y la repetición de pgTAP quedan pendientes en desarrollo.

## Corrección del trigger de estados de fabricación

- El resultado reportado de 61/68 mostró accesos dinámicos a columnas ausentes: `trabajos` no tiene `cancelado_en` (sí tiene `eliminado_en`), y `ordenes_fabricacion` tiene `cancelado_en` pero no `eliminado_en`. Las condiciones combinadas con `TG_TABLE_NAME AND/OR NEW/OLD.columna` no separaban de forma segura los registros; se reemplazaron por ramas explícitas por tabla.
- `trabajos.importe` es generada. El comparador genérico de la excepción leía `to_jsonb(NEW)` antes de calcularla, haciendo fallar la finalización válida y explicando las comprobaciones de actor/auditoría dependientes de ese cambio. Ahora las columnas de negocio se comparan explícitamente por tabla, excluyendo solo estado, metadatos de finalización y `actualizado_en`; los demás datos no pueden cambiar durante la excepción.
- El flujo distingue el intento de finalizar un hijo pendiente con datos adicionales (error `Bajo una hoja finalizada no se modifican datos del hijo`) de la edición posterior de un hijo ya finalizado (error `El registro finalizado es de consulta; use la operación excepcional autorizada`). La atribución de actor y auditoría sigue obligatoria.
- Se corrigió `validar_estado_trabajo()` en la migración 005 y se preparó `supabase/patches/202611200002_fix_validar_estado_trabajo.sql` para la base existente. Las pruebas existentes ya cubren la finalización válida, los cambios combinados, la edición posterior y la auditoría; sus expectativas corresponden a las reglas aprobadas y no se cambiaron.
- El usuario reportó 61 pruebas aprobadas y 7 fallidas antes de esta corrección. El parche y las 68 pruebas posteriores no se ejecutaron; queda pendiente verificar en PostgreSQL.

## Decisiones aún abiertas

Saltos de folio digital, reactivación de cancelados, operaciones excepcionales tras finalizar, retención/restauración de objetos, modelo fiscal futuro, campos JSONB definitivos, matriz de permisos, forma de conexión PostgreSQL para contexto de actor y semántica de reintentos del proveedor de correo. Ver `decisiones-pendientes.md`. Una regla agregada para finalizar hojas puede considerarse en el futuro, pero no es una dependencia actual.

## Validación

Solo inspección estática y revisión textual; no se encontró PostgreSQL local ni parser SQL. No se conectó ni ejecutó nada en Supabase. Pendiente prueba de creación de esquema, triggers, grants y RLS en entorno local/aislado.

## CA-portal Fase 9.7.3 — aplicación real en Supabase de desarrollo

- El 2026-12-09 se confirmó el destino de desarrollo por `backend/.env`, conexión PostgreSQL 17.12 con TLS verificado y 34 tablas públicas antes de aplicar la propuesta. No había esquema parcial.
- La propuesta se aplicó transaccionalmente al Supabase de desarrollo y se ejecutaron las pruebas preparadas con rollback. Las 14 tablas quedaron con RLS y sin políticas directas para `anon`/`authenticated`; las operaciones se canalizan por backend y RPC autorizados. La función heredada `notificar_evento_auditado()` no se reemplazó.
- El esquema propuesto está versionado en `supabase/migrations/202612090001_fase97_catalogo_cotizaciones.sql`. El ledger `supabase_migrations.schema_migrations` no existía en el proyecto, por lo que la aplicación original fue manual; no volver a aplicar 001 en la misma base.
- El hotfix 002 serializa mutaciones de catálogo contra emisión, fue aplicado como `CREATE OR REPLACE` y probado con dos sesiones: la emisión quedó esperando al cambio de configuración y, al confirmarse la desactivación, rechazó la emisión. El escenario terminó con cotización sintética cancelada y configuración/actor inactivos.
- Al 2026-12-09 el backend/frontend se conectan a las funciones implementadas. Los datos iniciales aprobados de familias y carrocerías están registrados por la migración 003. No hay modelos, configuraciones dimensionales ni precios comerciales cargados porque no se proporcionaron esos datos.
- QA: una cotización de prueba abierta se canceló; conteo posterior 0 abiertas / 6 canceladas. Un registro de tarifa QA inmutable permanece con motivo QA y se excluye de catálogo e historial. El perfil sintético queda inactivo. No se borraron auditorías.
- La ejecución previa de QA anotó cuatro cotizaciones canceladas; una prueba posterior de concurrencia produjo una más y esta limpieza la sexta. Los eventos y revisiones siguen retenidos para trazabilidad.
- Respaldo previo recuperable de objetos tocados: `supabase/backups/fase973_preflight_20261209.sql`. Se probó restauración aislada del trigger modificado antes de aplicar.
- Estado final: 48 tablas públicas, sin migraciones remotas repetidas, Storage intacto, notificaciones de correo pausadas. El repositorio conserva migraciones 001–003 como fuente sincronizada; no usar `supabase db push` sobre el ledger no inicializado.

## Cierre de implementación Fase 9.7.3.2 — 2026-12-09

- Backend y frontend de catálogo/cotizaciones implementados. API y contrato técnico: [docs/backend-catalogo-cotizaciones-api.md](../backend-catalogo-cotizaciones-api.md). Las migraciones 001–003 registran DDL, coordinación de concurrencia y datos base aprobados.
- Verificaciones finales: TypeScript frontend/backend, ESLint dirigido y build de Next.js 16.4.6 completados correctamente. Ocho suites frontend pasaron. Backend: 111 aprobadas de 113, 2 saltadas por requerir PostgreSQL local; además, las 4 pruebas nuevas del módulo pasaron por separado.
- Smoke HTTP recién compilado contra PostgreSQL 17.12/Supabase de desarrollo: pasó lectura del catálogo/historial, exclusión QA, escritura auditada con actor sintético, denegación a Ventas para mutar catálogo y validación de entrada. El actor sintético quedó inactivo.
- Prueba específica anterior de dos sesiones para mutación de catálogo y emisión: pasó; la emisión esperó el bloqueo y validó la nueva configuración después del commit de la mutación.
- Estado consultado al cierre: 48 tablas públicas; dos familias aprobadas y tres tipos de carrocería activos; cero configuraciones dimensionales y cero tarifas comerciales; cero cotizaciones QA abiertas, seis canceladas y una tarifa QA inmutable excluida de consultas comerciales. No se agregaron modelos, dimensiones, tasas ni precios.
- No se ejecutó supabase db push; el proyecto no tenía ledger supabase_migrations.schema_migrations, así que el historial local de migraciones documenta la aplicación manual, sin crear ni reconstruir el ledger. Respaldo focalizado recuperable: supabase/backups/fase973_preflight_20261209.sql.
- No se modificó Storage ni se activaron correos/Resend. La aceptación puede registrarse sin comprobante; PDF definitivo y carga del comprobante permanecen fuera de esta fase.
- Pendiente para una prueba HTTP completa de crear/emitir/aceptar: Administración debe cargar modelos, dimensiones/configuraciones y tarifas comerciales aprobadas. El frontend no precarga ni estima esos datos.

## Cierre técnico de Órdenes de Fabricación independientes — 2026-12-16

**Estado: IMPLEMENTADO — PENDIENTE DE ACEPTACIÓN OPERATIVA.** Se completó la creación de Órdenes sin Hoja, el guardado de borradores y la vinculación posterior; se conserva el flujo anterior de creación desde una Hoja. La migración autorizada `202612150002_fabricacion_independiente.sql` ya estaba aplicada en Supabase de desarrollo y no se volvió a ejecutar en esta fase.

- Backend y frontend implementados con autenticación, actor, auditoría, RPC, clave idempotente de creación independiente y control de revisión. El selector de vinculación ofrece búsqueda/paginación; se limpian candidatos tras errores de lectura; el resultado incierto de una escritura se diferencia de un rechazo confirmado; el backend rechaza el envío simultáneo de los dos identificadores de creación.
- Verificaciones dirigidas del cierre: 29/29 pruebas frontend de Fabricación; 10/10 pruebas HTTP de API con dependencias simuladas; typecheck frontend, build backend, ESLint dirigido y `git diff --check` aprobados. Estas pruebas no son una escritura HTTP real contra Supabase.
- La última lectura disponible del esquema de desarrollo encontró cinco órdenes, dos versiones y cero órdenes sin Hoja. No se crearon registros sintéticos para esta tarea.
- Aceptación operativa pendiente: la lectura de perfiles encontró el rol `LOGISTICA` activo pero ningún perfil de usuario activo con ese rol. No se creó ni habilitó una cuenta. La guía documenta la habilitación autorizada de una identidad existente y una prueba integral con una operación legítima: [guía de cierre operativo](../backend/cierre-prueba-operativa-fabricacion-independiente.md).
- Concurrencia real entre transacciones sigue pendiente. No se debilitaron bloqueos, UNIQUE, auditoría ni controles de estado.
- Restricciones provisionales: la Orden requiere Hoja para confirmar o finalizar; el flujo solo contempla plataformas; las evidencias requieren Hoja abierta para carga. La posibilidad de confirmar/iniciar fabricación antes del ingreso sigue pendiente de decisión comercial.
- No se ejecutaron nuevas pruebas integrales, SQL, cambios en Supabase, migraciones ni despliegues. El historial de migraciones ausente continúa como deuda técnica transversal del ERP: [reconciliación pendiente](regularizacion-historial-migraciones-fabricacion.md).
