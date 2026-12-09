> **Continuidad del proyecto (2026-12-09):** La propuesta Fase 9.7.3 fue validada y aplicada al Supabase de desarrollo; las decisiones y resultados vigentes están en [registro-cambios.md](database/registro-cambios.md) y [API de Catálogo y Cotizaciones](backend-catalogo-cotizaciones-api.md). Los dictámenes NO-GO que aparecen abajo corresponden al estado histórico de las revisiones 9.7.1/9.7.2 y fueron sustituidos por la autorización posterior del usuario y la validación registrada.

> **Actualización de continuidad:** Este archivo conserva el diagnóstico de Fase 9.7.1. La propuesta funcional y el harness local de Fase 9.7.2 están en [fase972_postgres17_windows_y_pruebas.md](fase972_postgres17_windows_y_pruebas.md) y `supabase/proposals/202612090001_fase97_catalogo_cotizaciones_propuesta.sql`. El estado final sigue siendo NO-GO hasta ejecutar PostgreSQL 17 real.

# CA-portal Fase 9.7.1 — ER refinado y revisión de la propuesta

**Estado:** propuesta técnica no validada en PostgreSQL. No ejecutar en Supabase real. No contiene precios comerciales ni cambia el esquema de producción.

## Modelo ER propuesto (14 tablas nuevas)

```mermaid
erDiagram
  CLIENTES ||--o{ UNIDADES : posee
  UNIDADES ||--o{ COTIZACIONES : identifica
  COTIZACIONES ||--o{ REVISIONES : versiona
  REVISIONES ||--o{ CONCEPTOS : congela
  REVISIONES ||--o{ ARCHIVOS : adjunta
  REVISIONES ||--o| ACEPTACIONES : acepta
  DOCUMENTOS_CORTOS o|--o| ACEPTACIONES : vinculo_futuro
  FAMILIAS ||--o{ MODELOS : agrupa
  FAMILIAS ||--o{ CONFIGURACIONES : ofrece
  CARROCERIAS ||--o{ CONFIGURACIONES : tipifica
  CONFIGURACIONES ||--o{ TARIFAS_CARROCERIA : historiza
  MODELOS ||--o{ REGLAS_COMPATIBILIDAD : restringe
  CARROCERIAS ||--o{ REGLAS_COMPATIBILIDAD : valida
  CONFIGURACIONES ||--o{ CONFIG_ACCESORIOS : aplica
  MODELOS o|--o{ CONFIG_ACCESORIOS : particulariza
  ACCESORIOS ||--o{ CONFIG_ACCESORIOS : incluye
  CONFIG_ACCESORIOS ||--o{ TARIFAS_ACCESORIO : historiza
```

Entidades existentes reutilizadas: `clientes`, `unidades`, `usuarios`, `roles`, `permisos`, `rol_permisos`, `auditoria`, `documentos_cortos`. La unidad conserva su cliente actual; la cotización guarda ambos FK y el backend debe comprobar que coincidan, además de tomar instantáneas del cliente y número de serie. No se introduce un requisito de recepción física. `ordenes_fabricacion` no se toca: la aceptación guarda un enlace opcional a Hoja, únicamente como punto futuro de integración.

## Diccionario resumido

| Tabla nueva | Uso y claves | Restricciones relevantes |
|---|---|---|
| `catalogo_familias_vehiculo` | Familias comerciales (PK UUID) | Código/nombre únicos |
| `catalogo_modelos_vehiculo` | Marca, modelo, intervalo de años y familia | FK familia; UNIQUE compuesto; la familia debe ser la de la configuración al emitir |
| `catalogo_tipos_carroceria` | Catálogo de tipos de carrocería | Código/nombre únicos |
| `catalogo_configuraciones` | Tarifa base por familia, carrocería, dimensiones exteriores y alargado | UNIQUE exacto de dimensiones; sin excepción por modelo/unidad; pies para largo/ancho, metros para altura |
| `catalogo_tarifas_fabricacion` | Eventos de precio con fecha efectiva, estado, modalidad, IVA incluido y tasa | UNIQUE (configuración, vigencia); historia append-only; vigencia efectiva hasta el siguiente evento |
| `catalogo_reglas_modelo` | Compatibilidad explícita y límites técnicos por modelo/carrocería | Sin regla vigente compatible, la emisión debe fallar; rangos deben ser coherentes |
| `catalogo_accesorios` | Accesorios y cargos especiales | Permite precio manual solo si se habilitó explícitamente |
| `catalogo_configuracion_accesorios` | Accesorio incluido/opcional/obligatorio por configuración y opcionalmente modelo | UNIQUE NULLS NOT DISTINCT previene duplicados genérico/modelo; se debe definir prioridad para no cobrar ambas reglas |
| `catalogo_tarifas_accesorio` | Historia de precio por pieza, pie lineal o fijo | Eventos append-only; vigencia por fecha |
| `cotizaciones` | Folio identity, unidad, cliente y creador | Folio concurrente; no impone unicidad de unidad, permitiendo cotizaciones distintas para un mismo VIN |
| `cotizacion_revisiones` | Borrador o snapshot emitido, vigencia, estado y totales | UNIQUE (cotización, número); índice parcial permite máximo un borrador; `version_borrador` para concurrencia |
| `cotizacion_conceptos` | Conceptos congelados y desglose por concepto | Un concepto de carrocería por revisión; un accesorio por revisión; precio manual requiere motivo y actor |
| `cotizacion_archivos` | Referencias a objetos privados, no administra Storage | PDF/JPEG/PNG/WebP, hasta 20 MiB; soft-delete |
| `cotizacion_aceptaciones` | Aceptación inmutable de una revisión, prueba opcional, enlace futuro a Hoja | UNIQUE por revisión; FK compuesta impide asociar evidencia de otra revisión |

No se añade tabla de eventos ni de auditoría: se reutiliza `public.auditoria`. Toda nueva tabla tiene `id` UUID para que el trigger existente pueda identificar el sujeto auditado.

## Reglas de integridad que requieren funciones/triggers

La propuesta SQL incluye DDL, audit triggers para las nuevas tablas, bloqueo de actualización/borrado de eventos de tarifa, RLS sin políticas cliente, permisos de aplicación y transacción. Quedan como **bloqueantes antes de aplicación** las funciones transaccionales del ciclo de cotización. Deben implementarse y probarse para garantizar:

1. Validación del actor y permiso desde `usuarios/roles/rol_permisos`; Administración solamente mantiene catálogo y tarifas; Ventas solo consulta catálogo y opera cotizaciones; Logística no recibe permisos comerciales.
2. Crear revisión consecutiva bajo `FOR UPDATE`, con un borrador máximo, comprobación del `version_borrador` y snapshots consistentes de cliente/unidad.
3. Emisión bajo lock: regla explícita de compatibilidad vigente, familia-modelo coincidente, dimensiones/alargado dentro de límites, tarifa vigente, cargos obligatorios automáticos, incluidos en cero, prevención de duplicidad y precio manual solo sin tarifa y con motivo.
4. Cálculo por concepto con IVA extraído del bruto y redondeado a 2 decimales. No hay tasa definitiva precargada. La prueba deberá usar una tasa sintética.
5. Una vez emitida, contenido y conceptos inmutables. Las modificaciones crean nueva revisión. Aceptar solo una revisión emitida vigente, no cancelada ni sustituida; conservar la aceptación previa.
6. Cancelación de cotización por Ventas o Administración con razón/actor. Las transiciones y cambios de vigencia quedan auditados.
7. Zona de vencimiento `America/Monterrey` y regla de día calendario inclusivo a confirmar. La propuesta guarda `vence_en` explícito; no debe depender del timezone del servidor.
8. Al vincular una aceptación a Hoja, impedir cambiar esa referencia o alterar instrucciones técnicas vigentes. Política para revisiones posteriores a una aceptación ya convertida en trabajo sigue pendiente.

El folio es identity y por tanto seguro concurrentemente; pueden existir saltos si una transacción revierte. La presentación debe ser `COT-` más al menos seis dígitos. Los eventos de tarifa se modelan por `vigente_desde` y el rango termina al siguiente evento, evitando una extensión de exclusión adicional.

## Matriz de permisos prevista

| Operación | Administración | Ventas | Logística |
|---|---:|---:|---:|
| Consultar catálogo y precio de venta | Sí | Sí | No |
| Administrar familias/modelos/compatibilidad/accesorios | Sí | No | No |
| Crear vigencias de precios | Sí | No | No |
| Consultar/crear/editar borrador/emitir cotización | Sí | Sí | No |
| Aceptar/cancelar cotización | Sí | Sí | No |
| Descargar comprobante | Sí | Sí | No |

La propuesta mantiene el modelo backend-only: RLS habilitado, sin políticas `anon`/`authenticated`, tablas concedidas a `service_role` para el backend autorizado. Como `service_role` elude RLS, la autorización por rol de aplicación debe ocurrir en las funciones/endpoints backend. No se concede acceso directo desde el navegador.

## Preflight / postflight sugeridos

Ejecutar **solo en una base descartable**, primero aplicando el esquema histórico a la misma versión/estado que la BD objetivo. No lanzar contra Supabase real.

```sql
-- Preflight
SELECT current_setting('server_version_num')::int >= 170000 AS postgres_17;
SELECT to_regclass('public.roles'), to_regclass('public.permisos'), to_regclass('public.rol_permisos'),
       to_regclass('public.usuarios'), to_regclass('public.clientes'), to_regclass('public.unidades'),
       to_regclass('public.documentos_cortos'), to_regclass('public.auditoria');

-- Postflight estructural
SELECT count(*) AS tablas_nuevas FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN (
 'catalogo_familias_vehiculo','catalogo_modelos_vehiculo','catalogo_tipos_carroceria','catalogo_configuraciones',
 'catalogo_tarifas_fabricacion','catalogo_reglas_modelo','catalogo_accesorios','catalogo_configuracion_accesorios',
 'catalogo_tarifas_accesorio','cotizaciones','cotizacion_revisiones','cotizacion_conceptos','cotizacion_archivos','cotizacion_aceptaciones');
SELECT relname, relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND relname LIKE 'catalogo_%' OR relname LIKE 'cotizacion%';
-- Comparar inventario/hash de tablas, constraints y triggers de los módulos existentes antes/después.
```

## Aclaraciones de Fase 9.7.3.1

- `cotizaciones.unidad_id` no es único: un camión puede tener cotizaciones separadas por solicitud. `clave_idempotencia` sigue siendo única para que reintentos de la misma operación devuelvan la cotización ya creada.
- Un cargo especial se configura únicamente en las combinaciones técnicas/comerciales donde aplica y debe tener tratamiento `OBLIGATORIO`. PostgreSQL lo selecciona automáticamente, impide cambiarlo a opcional/incluido, valida su presencia al emitir y evita repetirlo en una revisión. El importe queda en el concepto histórico de la revisión.
- El caso Chevrolet C36 alargado se prueba con fixture sintético asociado solo a la configuración extendida. No se agrega ese cargo ni una tarifa comercial a la propuesta de catálogo.
- La función compartida `notificar_evento_auditado()` no se reemplaza. La propuesta filtra en el `WHEN` de su trigger las entidades nuevas y el contexto temporal de la siembra de permisos; los demás eventos siguen ejecutando la función vigente.
- La redefinición del trigger compartido debe validarse con rollback antes de aplicación y ejecutarse en una ventana de baja actividad; el DDL puede bloquear escrituras concurrentes a `auditoria` hasta cerrar la transacción.
- Si la regla técnica de un cargo cambia después de guardar un borrador, la emisión se rechaza y el borrador debe guardarse de nuevo para recalcular conceptos. No se carga precio C36 en la propuesta; sin una tarifa configurada, no se puede emitir ese cargo con precio de catálogo.

## Estado de las verificaciones

| Prueba solicitada | Estado en esta computadora |
|---|---|
| Motor PostgreSQL 17 aislado | No disponible: no se encontró `psql`, `pg_ctl`, `initdb`, Docker/Podman ni una distribución WSL instalada |
| Descarga de motor alternativo | No realizada: el gestor Node local falla al acceder al perfil de usuario fuera del área permitida |
| Aplicación / rollback SQL | No ejecutados; no afirmar validación sintáctica ni transaccional |
| Reglas, IVA, revisión, aceptación, cancelación, RLS y auditoría | Pendientes de pruebas reales en PG17 |
| Folios concurrentes | No probado; requiere dos sesiones concurrentes |
| Efectos en Hojas/Fabricación | No se modificaron; comparación pre/post aún no ejecutada |

## Riesgos y decisiones pendientes

- Completar las funciones de autorización y ciclo transaccional antes de usar el DDL; el SQL actual no constituye todavía una migración lista para desplegar.
- Definir prioridad de accesorios aplicables genéricamente y por modelo, y cómo se expresa el alargado cuando el largo exterior ya lo incluye.
- Confirmar política de vigencia en el último día calendario, particularmente hora límite e inclusividad.
- Confirmar si Administración/Ventas pueden rechazar una cotización y cómo se documenta el rechazo.
- Definir límites máximos de tamaño/dimensiones/cantidades y escalas comerciales.
- Confirmar base fiscal aplicable y redondeo con Finanzas; no fijar tasa fiscal en el esquema ni importar precios del mock.
- Definir política de revisión si una aceptación ya generó Hoja de Trabajo u Orden de Fabricación.
- El límite SQL de tamaño y MIME no sustituye validación de contenido, antivirus y permisos del bucket privado.

## Dictamen

**No lista para aplicar (NO-GO).** El artefacto es una propuesta estructural revisable, no una migración probada. Para un GO hacen falta completar las funciones bloqueantes, aplicar/rollback en una instancia PostgreSQL 17 descartable con el esquema real replicado, ejecutar pruebas unitarias y concurrencia, y revisar el diff de privilegios/RLS antes de presentar la versión final.
