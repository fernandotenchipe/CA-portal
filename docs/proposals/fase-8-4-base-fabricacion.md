# Fase 8.4 — Propuesta de base de datos para Órdenes de Fabricación

**Estado:** propuesta local completada y ejecutada en PostgreSQL 17.12 aislado para validar su aplicación y pruebas. No se ejecutó en Supabase y no se modificaron datos reales. El archivo sigue fuera de `supabase/migrations/`; su ejecución real requiere autorización expresa y un preflight contra el esquema vivo.

## Hallazgos heredados de la auditoría

La migración V4 ya contiene `ordenes_fabricacion`, `versiones_fabricacion` e `impresiones`. La orden tiene FK `NOT NULL` y `UNIQUE` hacia `documentos_cortos`, por lo que la cardinalidad requerida 1:0..1 ya está cubierta. `folio_digital` es identidad generada; no se debe capturar ni reservar mediante el folio físico. Las versiones son inmutables y su inserción está canalizada por RPC. Hoy se genera una V1 `{}` automáticamente al crear cada orden.

La Hoja reutiliza `unidad_id`; la unidad se relaciona con el cliente. `trabajos` son renglones libres y no clasifican de manera confiable el tipo de servicio. El trigger V4 de estado no impide todavía finalizar una Hoja con una orden de fabricación pendiente. La auditoría previa también constató RLS habilitada y acceso de datos a través del backend con `service_role`; el estado vivo debe volver a comprobarse antes de convertir esta propuesta en migración real.

## Modelo propuesto

```mermaid
erDiagram
  CLIENTES ||--o{ UNIDADES : posee
  UNIDADES ||--o{ DOCUMENTOS_CORTOS : ingresa
  DOCUMENTOS_CORTOS ||--o{ DOCUMENTOS_CORTOS_TIPOS_SERVICIO : clasifica
  DOCUMENTOS_CORTOS ||--o| ORDENES_FABRICACION : origina
  ORDENES_FABRICACION ||--o{ VERSIONES_FABRICACION : confirma
  VERSIONES_FABRICACION ||--o{ IMPRESIONES : imprime
  ORDENES_FABRICACION ||--o{ ORDENES_FABRICACION_ARCHIVOS : evidencia
```

- Se reutilizan las tablas maestras y la relación de orden existente. No se duplican cliente, camión, chasis, Hoja ni folio digital en las versiones.
- `documentos_cortos_tipos_servicio` permite clasificar una hoja como combinación de fabricación nueva, reparación y modificación. Esos códigos solo orientan la clasificación; los trabajos y orden no se infieren del texto libre.
- `ordenes_fabricacion.especificaciones_borrador` guarda el borrador editable; `revision_borrador` soporta control optimista. `versiones_fabricacion` mantiene snapshots confirmados e inmutables.
- `ordenes_fabricacion_archivos` separa metadatos y pertenencia de evidencias del modelo de Hojas de Trabajo. Los binarios siguen privados en Storage, usando un prefijo separado. No hay URLs públicas ni contenido binario en PostgreSQL.
- `versiones_fabricacion_archivos` conserva qué archivos formaron parte de cada snapshot y sus FKs compuestas impiden cruzar órdenes. `confirmaciones_fabricacion` hace idempotente el reintento por revisión, incluso si el contenido confirmado no cambió; en ese caso referencia la versión vigente y no crea una versión redundante.
- No se alteran `impresiones` ni su referencia inmutable a una versión concreta.

## JSONB de plataforma, esquema 1

El documento físico define los nombres funcionales; los identificadores JSON propuestos son códigos internos estables. La orden, cliente, Hoja, unidad, número de serie y chasis se consultan desde sus relaciones maestras. Una versión confirmada puede guardar snapshots de solo esos valores si se aprueba que la impresión histórica requiera reproducirlos; no se duplican como campos editables del formulario.

```json
{
  "tipo_carroceria": "plataforma",
  "dimensiones": {
    "largo_pies": null,
    "ancho_pies": null,
    "alto_metros": null
  },
  "componentes": {
    "piso_1_pulgada": "pendiente",
    "piso_1_5_pulgadas": "pendiente",
    "piso_con_omega": "pendiente",
    "lamina_antiderrapante": "pendiente",
    "lamina_lisa": "pendiente",
    "redila_claro_abierto": "pendiente",
    "redila_claro_cerrado": "pendiente",
    "redila_materialista": "pendiente",
    "puerta_libro": "pendiente",
    "puertas_desmontables": "pendiente",
    "puertas_ganaderas": "pendiente",
    "protector_frontal_materialista": "pendiente",
    "protector_tipo_laredo": "pendiente",
    "luces_led": "pendiente",
    "luces_normal": "pendiente",
    "focos_laterales": { "estado": "pendiente", "cantidad": null },
    "portaplaca": "pendiente",
    "kit_dot": "pendiente",
    "estribo_normal_40_pulgadas": "pendiente",
    "estribo_ancho_80_pulgadas": "pendiente",
    "estribo_aluminio_toda_defensa": "pendiente",
    "lamina_aluminio_estribo": "pendiente",
    "banderolas": "pendiente",
    "sirena_reversa": "pendiente",
    "caja_herramientas": "pendiente",
    "cajonera": "pendiente",
    "topes_hule": "pendiente",
    "loderas": "pendiente",
    "estribo_cabina": "pendiente",
    "tanques": "pendiente",
    "muelles": "pendiente",
    "portallantas": "pendiente",
    "portarombos": "pendiente"
  },
  "observaciones": null,
  "especificaciones_especiales": null
}
```

Cada opción de componente usa `pendiente`, `incluido` o `no_aplica`; “pendiente” representa falta de decisión/captura, no una ausencia. `focos_laterales.cantidad` será entero positivo cuando estado sea `incluido`; en los otros estados, cantidad nula. No se agregan incompatibilidades, límites dimensionales ni componentes fuera del formulario. Fotos, planos y documentos se registran como archivos relacionados, no dentro del JSON.

## Campos para confirmar

**Obligatorios propuestos:** Hoja existente con clasificación `fabricacion_nueva`, orden/folio generados por el sistema, `tipo_carroceria=plataforma` y las tres dimensiones exteriores positivas: largo en pies, ancho en pies y alto en metros. No se propone máximo dimensional. `focos_laterales.cantidad` se exige solo si se marca incluido.

**Opcionales:** todos los componentes enumerados, sus estados (pueden seguir pendientes), observaciones, especificaciones especiales y evidencias. No se exige escoger puerta, redila, protector ni accesorio. El borrador puede ser `{}` o estar incompleto; confirmar debe validar esenciales sin completar accesorios.

## Borrador y versionado

1. Crear orden sin versión inicial. Se elimina el trigger que sembraba V1 vacía únicamente para órdenes nuevas.
2. Guardar borrador con revisión esperada; la actualización incrementa revisión en una unidad. Revisión obsoleta devuelve conflicto y no escribe.
3. Confirmar versión bloquea primero Hoja y luego orden, valida la revisión del borrador persistido y genera `max(numero_version)+1`. En orden nueva resulta V1. El payload no se acepta como argumento editable de la RPC.
4. Confirmar cambios posteriores crea V2, V3, etc. Guardar no crea versión; confirmar un borrador idéntico registra el reintento/confirmación sin crear versión redundante.
5. Versiones históricas vacías o no conformes conservan su número y contenido; no se migran ni reescriben.

## Restricciones, auditoría y seguridad

- Mantener FK/UNIQUE de orden, la secuencia `folio_digital`, estados actuales, cancelación por columnas existentes y triggers de auditoría.
- Una orden exige clasificación `fabricacion_nueva`; una Hoja puede incluir también reparación y/o modificación, conservando una sola orden.
- Trigger de unidad impide cambiar `documentos_cortos.unidad_id` tras vincular orden.
- Gate de finalización de Hoja bloquea cierre mientras una orden no cancelada siga pendiente. La implementación debe conservar finalización de trabajos pendientes y el resto del cierre V4.
- Borrador solo cambia si Hoja y orden siguen en construcción/no canceladas. IDs, `documento_corto_id` y folio son inmutables. Conflicto de revisión, no overwrite silencioso.
- RLS sigue sin políticas directas para `anon`/`authenticated`; backend verifica permisos y usa `app.actor_tipo`/`app.actor_id` transaccionales. Las tablas nuevas auditan cambios y dan acceso de tabla solo al backend.
- Archivos relacionados a versiones confirmadas no admiten baja lógica ni cambio de metadatos. El SQL no crea/modifica buckets ni Storage policies; backend debe validar objeto privado, ruta y permisos antes de firmar URL temporal.
- Se revoca al `service_role` el UPDATE directo de órdenes y el INSERT directo de versiones. Guardado, confirmación, finalización y cancelación usan RPCs que adquieren locks en orden Hoja→Orden. La RPC excepcional preexistente queda revocada para evitar saltarse el borrador validado; reactivarla requiere diseñar su validación antes de usarla.
- Cancelar exige motivo no vacío y actor usuario; el trigger V4 establece actor/fecha, y el trigger adicional verifica el motivo.

## Matriz de permisos

| Operación | Administración | Ventas | Logística | Estado |
|---|---:|---:|---:|---|
| Consultar | Sí | Sí | Sí | Aprobado |
| Crear | Sí | Sí | Sí | Aprobado |
| Editar borradores | Sí | Sí | Sí | Aprobado |
| Confirmar | Sí | Sí | Sí | Aprobado; Vendedor confirma directamente sin segunda autorización |
| Finalizar | Sí | Sí | Sí | Aprobado |
| Cancelar | Sí | Sí | Sí | Aprobado; exige motivo, actor y fecha |
| Descargar | Sí | Sí | Sí | Aprobado; condicionado a permiso de consulta y validación de archivo/orden |
| Imprimir | Sí | Sí | Sí | Aprobado |

El SQL asigna las ocho operaciones a los tres roles actuales. No crea rol Producción; las asignaciones se pueden reducir en una fase posterior.

## Propuesta SQL y estado de preparación

Archivo: `supabase/proposals/202612020001_fase84_fabricacion_propuesta.sql`. Es transaccional, tiene preflight, RPCs, guards, permisos, auditoría y no conserva el bloqueo intencional. Fue aplicado solamente en una base aislada de prueba. **No equivale a autorización para ejecutarlo en Supabase.** Antes de incorporarlo a la secuencia de migraciones, volver a verificar el esquema vivo y revisar con backend la revocación de RPCs/DML.

## Verificaciones antes y después

**Preflight solo lectura** (ejecutar únicamente tras autorizar revisión del ambiente):

```sql
SELECT current_setting('server_version') AS postgres_version,
       to_regclass('public.ordenes_fabricacion') AS ordenes,
       to_regclass('public.versiones_fabricacion') AS versiones,
       to_regclass('public.documentos_cortos') AS hojas,
       to_regprocedure('public.crear_version_fabricacion(uuid,integer,jsonb)') AS rpc_version_legacy,
       to_regprocedure('public.validar_estado_trabajo()') AS guard_estado,
       to_regprocedure('public.registrar_auditoria()') AS auditoria;

SELECT table_name,column_name,data_type,is_nullable,column_default
  FROM information_schema.columns
 WHERE table_schema='public'
   AND table_name IN ('ordenes_fabricacion','versiones_fabricacion','documentos_cortos')
 ORDER BY table_name,ordinal_position;

SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public'
   AND c.relname IN ('ordenes_fabricacion','versiones_fabricacion','documentos_cortos');

SELECT t.tgrelid::regclass AS tabla,t.tgname,pg_get_triggerdef(t.oid) AS definicion
  FROM pg_trigger t WHERE NOT t.tgisinternal
   AND t.tgrelid IN ('public.ordenes_fabricacion'::regclass,
                     'public.versiones_fabricacion'::regclass,
                     'public.documentos_cortos'::regclass)
 ORDER BY 1,2;

SELECT column_name,is_identity,identity_generation,column_default
  FROM information_schema.columns
 WHERE table_schema='public' AND table_name='ordenes_fabricacion'
   AND column_name='folio_digital';

SELECT r.codigo,p.modulo,p.operacion
  FROM public.roles r CROSS JOIN public.permisos p
 WHERE r.codigo IN ('ADMINISTRACION','VENTAS','LOGISTICA')
   AND p.modulo='ordenes_fabricacion' ORDER BY 1,3;
```

Abortar si el proyecto/ambiente no es el autorizado, si ya existe alguna columna/tabla propuesta, si hay despliegue parcial, si roles/RPCs/guards difieren o si los triggers de folio, estado y auditoría no coinciden.

**Postflight solo lectura:**

```sql
SELECT to_regclass('public.documentos_cortos_tipos_servicio') AS clasificacion,
       to_regclass('public.ordenes_fabricacion_archivos') AS archivos,
       to_regclass('public.versiones_fabricacion_archivos') AS version_archivos,
       to_regclass('public.confirmaciones_fabricacion') AS confirmaciones;

SELECT table_name,column_name,data_type,is_nullable
  FROM information_schema.columns
 WHERE table_schema='public'
   AND (table_name='ordenes_fabricacion' AND column_name IN ('especificaciones_borrador','revision_borrador')
     OR table_name='versiones_fabricacion' AND column_name='revision_borrador')
 ORDER BY table_name,column_name;

SELECT c.relname,c.relrowsecurity,
       count(t.oid) FILTER (WHERE NOT t.tgisinternal) AS triggers
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_trigger t ON t.tgrelid=c.oid
 WHERE n.nspname='public' AND c.relname IN (
   'ordenes_fabricacion','versiones_fabricacion','documentos_cortos_tipos_servicio',
   'ordenes_fabricacion_archivos','versiones_fabricacion_archivos','confirmaciones_fabricacion')
 GROUP BY c.relname,c.relrowsecurity ORDER BY c.relname;

SELECT t.tgrelid::regclass AS tabla,t.tgname
  FROM pg_trigger t WHERE NOT t.tgisinternal
   AND t.tgname IN ('orden_crear_version_inicial','documentos_cortos_fabricacion_cierre_gate',
     'documentos_cortos_unidad_orden_fabricacion','ordenes_fabricacion_cancelacion_motivo',
     'documentos_cortos_tipos_servicio_auditoria','ordenes_fabricacion_archivos_auditoria',
     'versiones_fabricacion_archivos_auditoria','confirmaciones_fabricacion_auditoria')
 ORDER BY 1,2;

SELECT r.codigo,count(*) AS permisos_ordenes
  FROM public.roles r JOIN public.rol_permisos rp ON rp.rol_id=r.id
  JOIN public.permisos p ON p.id=rp.permiso_id
 WHERE r.codigo IN ('ADMINISTRACION','VENTAS','LOGISTICA') AND p.modulo='ordenes_fabricacion'
 GROUP BY r.codigo ORDER BY r.codigo;

SELECT has_table_privilege('service_role','public.ordenes_fabricacion','UPDATE') AS update_directo_orden,
       has_table_privilege('service_role','public.versiones_fabricacion','INSERT') AS insert_directo_version,
       has_table_privilege('anon','public.ordenes_fabricacion_archivos','SELECT') AS anon_archivos,
       has_table_privilege('authenticated','public.ordenes_fabricacion_archivos','SELECT') AS auth_archivos;

SELECT id,public,file_size_limit,allowed_mime_types
  FROM storage.buckets WHERE id='ca-portal-evidencias';
```

Además comparar los conteos/resumen de órdenes y versiones capturados en preflight, verificar folio `GENERATED ALWAYS AS IDENTITY`, ausencia del trigger de V1 inicial, bucket privado sin cambios y cero evidencia/órdenes de prueba persistentes. No consultar ni reportar información personal.

## Pruebas propuestas

`supabase/tests/database/fase84_fabricacion.test.sql` usa assertions PL/pgSQL ejecutables porque PostgreSQL 17 local no incluye pgTAP. Se ejecutó con `psql -v ON_ERROR_STOP=1` dentro de transacción revertida en PostgreSQL 17.12, con salida `DO` seguida de `ROLLBACK` y código 0. Pasó: FK/UNIQUE, servicios combinados/no clasificados, hoja inexistente, borrador incompleto, revisión obsoleta, confirmación incompleta, V1, idempotencia con/sin cambios, V2, JSON/componentes, snapshots de cliente/unidad, archivos enlazados y baja protegida, unidad, cierre pendiente/finalizado/cancelado, permisos, RLS, auditoría, folio y trabajos pendientes bajo hoja finalizada.

También se ejecutaron dos sesiones PostgreSQL concurrentes: una edición mantuvo lock sobre Hoja/orden mientras otra sesión intentaba cerrar la Hoja; el cierre esperó y luego fue rechazado (`P0001`) porque la fabricación seguía pendiente. Una escritura simultánea con revisión anterior devolvió SQLSTATE `40001`. Las fixtures de pruebas transaccionales se revirtieron; fixtures de carrera permanecieron únicamente en la base aislada y se eliminaron junto con el cluster temporal.

La integración real con Storage/API no se probó: la base aislada solo simuló el catálogo `storage.buckets` que usa Fase 7. El test local verificó que el bucket creado por la migración Fase 7 fuera privado, pero esto no valida acceso HTTP, carga ni URLs firmadas. La suite pgTAP V4 completa tampoco se ejecutó porque el paquete/extensión pgTAP no está instalado; se probaron las migraciones V4/parches/Fase 7 aplicándolas en limpio y regresiones dirigidas de folio físico y trabajos.

## Riesgos pendientes antes de aplicación

1. La revisión local no sustituye el preflight del esquema vivo de desarrollo ni verifica que los grants/RPCs remotos sigan iguales.
2. La RPC excepcional anterior se revoca para service_role; cualquier necesidad de correcciones post-finalización requiere contrato y validación propios antes de habilitarse.
3. Falta probar endpoints y Storage real cuando se implemente el backend; la migración no habilita cargas por sí sola.
4. La clasificación de servicio no migra ni infiere hojas anteriores. La asignación de `fabricacion_nueva` a una Hoja debe ser explícita.
5. Los metadatos de archivo no prueban que el objeto exista en Storage; la confirmación corresponde al backend.
6. pgTAP está ausente, por lo que no se ejecutó la suite histórica V4/pgTAP completa; sí se aplicaron sus migraciones y se corrieron regresiones dirigidas en el SQL nuevo.

## Orden recomendado

1. Revisar el diff y ejecutar los queries preflight solo lectura en Supabase de desarrollo autorizado.
2. Revisar el efecto de revocar RPC excepcional/direct UPDATE, y luego autorizar o ajustar la migración.
3. Solo tras autorización expresa, copiar la propuesta revisada a una nueva migración y aplicarla en el ambiente aprobado.
4. Implementar backend adaptado a las cuatro RPC, transacciones con contexto de actor, permisos, concurrencia, archivos privados, descarga e impresión.
5. Implementar frontend de órdenes, borradores, confirmación, versiones, adjuntos e impresión.
6. Ejecutar suites históricas pgTAP con pgTAP instalado, regresión de Hojas/Trabajos y pruebas de Storage/API aisladas antes de habilitar.
