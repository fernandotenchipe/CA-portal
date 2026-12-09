> **Continuidad del proyecto (2026-12-09):** La propuesta Fase 9.7.3 fue validada y aplicada al Supabase de desarrollo; las decisiones y resultados vigentes están en [registro-cambios.md](database/registro-cambios.md) y [API de Catálogo y Cotizaciones](backend-catalogo-cotizaciones-api.md). Los dictámenes NO-GO que aparecen abajo corresponden al estado histórico de las revisiones 9.7.1/9.7.2 y fueron sustituidos por la autorización posterior del usuario y la validación registrada.

# PostgreSQL 17 aislado en Windows — CA-portal Fase 9.7.2

Este procedimiento **no instala ni inicia nada automáticamente**. Ejecútelo manualmente. Se recomienda PostgreSQL Community 17 x64; la página oficial de PostgreSQL Windows enlaza al instalador mantenido por EDB, y su guía documenta el instalador gráfico. No use la conexión de Supabase ni una base de trabajo compartida.

## Requisitos

- Windows x64 y permisos para instalar un servicio local.
- PostgreSQL 17.x (el instalador incluye `psql.exe`, `initdb.exe`, `pg_ctl.exe`).
- PowerShell 7 o Windows PowerShell 5.1.
- Espacio local para un clúster y dos bases de prueba.
- El servidor enlazado a loopback, puerto `55432`; el script rechaza cualquier host no local.

Descarga desde [la página oficial de PostgreSQL para Windows](https://www.postgresql.org/download/windows/) (redirige al instalador certificado por EDB) y consulta [la guía de instalación para Windows](https://www.enterprisedb.com/docs/supported-open-source/postgresql/installing/windows/).

## Instalación manual recomendada

1. Descargue el instalador **PostgreSQL 17 x64** desde la página oficial enlazada arriba.
2. En el asistente seleccione PostgreSQL Server y Command Line Tools. PgAdmin es opcional.
3. Use un directorio de datos independiente, por ejemplo `C:\pgdata\ca-portal-pg17`.
4. Configure el puerto `55432`, encoding UTF-8 y una contraseña local exclusiva para el usuario `postgres`. No reutilice credenciales de Supabase ni del portal.
5. Mantenga el servicio solo para pruebas locales. En `postgresql.conf`, establezca `listen_addresses = '127.0.0.1'` y el puerto 55432; reinicie el servicio manualmente desde Servicios de Windows.
6. Verifique el binario y servidor:

```powershell
& 'C:\Program Files\PostgreSQL\17\bin\psql.exe' --version
& 'C:\Program Files\PostgreSQL\17\bin\psql.exe' -h 127.0.0.1 -p 55432 -U postgres -d postgres -c 'select version();'
```

El resultado debe indicar PostgreSQL 17.x.

### Evitar ingresar la contraseña en comandos

Configure el archivo estándar `%APPDATA%\postgresql\pgpass.conf` manualmente (cree el directorio si hace falta) con una línea para la instancia local:

```text
127.0.0.1:55432:*:postgres:CONTRASEÑA_LOCAL
```

Restrinja los permisos NTFS del archivo a su usuario de Windows. Si la contraseña incluye `:` o `\`, escápelos como `\:` y `\\`. El harness usa `psql -w`, así que no imprimirá ni solicitará contraseñas. También puede definir `PGPASSFILE` hacia un archivo local protegido.

## Ejecutar el harness

Desde la raíz del repositorio, con una instancia local vacía en `127.0.0.1:55432`:

```powershell
& '.\supabase\tests\postgres17\run-tests.ps1' -PsqlPath 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
```

El script crea únicamente las bases locales `ca_portal_fase972_test` y `ca_portal_fase972_rollback`; **se detiene si ya existen**, nunca las elimina y nunca acepta hosts remotos. En ambas instala los stubs locales mínimos de `auth.users` y `storage.buckets`, aplica las siete migraciones históricas solo a esas bases, después aplica la propuesta. La base principal ejecuta fixtures sintéticos y pruebas de integración; la secundaria inyecta una excepción con marcador antes del `COMMIT` y comprueba que no queden tablas ni permisos parciales. Al final se lanzan pares de conexiones para probar idempotencia/folio y control optimista.

Si una ejecución termina a mitad, inspeccione el error y las bases. Para volver a correr, elimine **manualmente y solo si confirmó que son estas bases locales descartables**:

```sql
DROP DATABASE ca_portal_fase972_test;
DROP DATABASE ca_portal_fase972_rollback;
```

Los scripts no borran bases ni clústeres. Mantenga las dos bases si desea inspeccionar los resultados. Para una limpieza posterior, use PgAdmin o conéctese a `postgres` y ejecute los `DROP DATABASE` anteriores solo en el clúster local.

## Cobertura automatizada

`integration.sql` valida integridad/FKs, tarifa base y de accesorio, regla explícita de compatibilidad, límites de dimensiones/alargado, accesorios incluidos, precios sintéticos, precio manual con motivo/actor y sin tarifa vigente, cálculo de bruto/IVA (16% sintético), emisión, fecha local de expiración, bloqueo de edición emitida, rechazo, aceptación, revisión nueva, cancelación, idempotencia, permisos, auditoría y estructura/conteos de módulos históricos. Incluye casos específicos para el cargo de alargado Chevrolet C36: aplicación automática solo en la configuración alargada, rechazo si se intenta omitir al emitir, unicidad por accesorio/revisión y conservación del importe en una revisión posterior. El precio de $116 del fixture es sintético. También comprueba que un camión admite cotizaciones con claves idempotentes distintas. `run-tests.ps1` agrega rollback real y dos sesiones paralelas.

El entorno de prueba crea notificaciones de base de datos por los triggers existentes de auditoría, si el esquema histórico las genera. Esas filas quedan exclusivamente en las bases descartables; no se activa ningún proveedor ni envío por correo. No se toca Storage real: el esquema `storage.buckets` es solo un stub local para poder reproducir la migración histórica.


## Estado de esta entrega y pendientes

La propuesta contiene 14 tablas y 19 funciones nuevas, funciones transaccionales de cotización, emisión/revisión/aceptación/rechazo/cancelación y de tarifas, protecciones de inmutabilidad, permisos por actor y un filtro acotado de notificaciones del módulo. La función compartida `notificar_evento_auditado()` se conserva sin reemplazo; solo se cambia el `WHEN` de su trigger para filtrar las 14 entidades nuevas y la siembra local de permisos. El harness verifica que el cuerpo de esa función y los demás objetos históricos no cambien, que el módulo no genere notificaciones y que una entidad sintética de otro módulo siga notificándose con el fan-out original. El harness queda listo para ejecutarse, pero **no fue ejecutado** porque esta computadora todavía no tiene `psql`, `pg_ctl`, `initdb`, Docker/Podman ni WSL. La gramática PowerShell del runner sí puede revisarse localmente; eso no equivale a probar SQL.

**Dictamen actual: NO-GO para aplicar.** Una vez instalada manualmente la instancia local, el runner debe finalizar con todos los mensajes PASS. Si falla, conservar el error y no aplicar en Supabase. No usar `supabase db push`. El uso de identity permite folios únicos concurrentes; como es habitual, puede haber huecos por reintentos idempotentes o rollback, por lo que no garantiza numeración sin saltos. La hora límite se calcula en America/Monterrey al mismo horario local tras N días calendario; confirmar con Comercial antes de uso. El servicio API deberá validar permiso de consulta en cada lectura: `service_role` es confianza backend y el SQL no añade endpoints.

Para mantener intacta la lógica compartida, la propuesta no reemplaza `notificar_evento_auditado()`. Reconfigura su trigger con una condición `WHEN` que excluye únicamente las entidades nuevas y, durante la transacción de la propuesta, el contexto `app.suprimir_notificaciones` usado por las semillas de permisos. La condición no filtra eventos de otras entidades; el test de módulos compara la función y los objetos históricos y comprueba además el comportamiento de notificación para una entidad sintética ajena al módulo. No se activa correo.
