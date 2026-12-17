# Deuda técnica transversal: historial de migraciones de Supabase

La ausencia de `supabase_migrations.schema_migrations` afecta la trazabilidad de **todo el ERP**, no solo de Fabricación. Las migraciones locales se aplicaron manualmente en distintas fases; el esquema efectivo sirve para comprobar objetos, pero no permite atribuir con certeza cada definición desplegada a un archivo o checksum local.

No ejecutar `supabase db push` ni marcar versiones como aplicadas por aproximación. La regularización requiere cotejar, en orden, todas las migraciones locales y parches/manuales documentados, y autorización específica antes de escribir el ledger.

Consulta de solo lectura del 16 de diciembre de 2026: `to_regclass('supabase_migrations.schema_migrations')` devolvió NULL. La migración `202612150002_fabricacion_independiente.sql` está aplicada en el esquema y registrada en `supabase/migrations/`, pero no hay ledger de Supabase CLI en esta base. No se ejecutó reparación.

La regularización no consiste en marcar solo la última migración: eso dejaría trece archivos locales anteriores como pendientes y permitiría que `db push` intentara ejecutarlos de nuevo. Antes de cualquier comando de reparación, cotejar individualmente los postflights y el registro de aplicación manual de **todos** los archivos locales en orden:

```text
202611180001  202611180002  202611180003  202611180004
202611180005  202611180006  202611260001  202612090001
202612090002  202612090003  202612100001  202612110001
202612150001  202612150002
```

Procedimiento a realizar solo bajo autorización posterior específica:

1. Comprobar con la conexión de solo lectura el proyecto de desarrollo, `to_regclass('supabase_migrations.schema_migrations')`, los objetos de cada migración y los postflights documentados. No marcar una versión sin evidencia de aplicación completa.
2. Instalar o utilizar una versión conocida de Supabase CLI y vincular **solo** el proyecto de desarrollo: `supabase link --project-ref <REF_DESARROLLO>`. Verificar el proyecto mostrado por `supabase migration list --remote` antes de cualquier escritura. No incluir el ref ni credenciales en reportes.
3. Si la CLI confirma que puede inicializar/reparar el ledger vacío de este proyecto, ejecutar, en orden, `supabase migration repair --status applied <VERSION> --remote` para cada una de las catorce versiones comprobadas. Cada invocación cambia el historial; pedir autorización expresa para este bloque antes de iniciarlo. Si la CLI no puede reparar un ledger inexistente, detenerse: no crear manualmente el esquema ni insertar filas inventando su formato.
4. Comprobar con `supabase migration list --remote` que las catorce versiones aparecen aplicadas y con SQL de solo lectura que los objetos funcionales no cambiaron. Nunca usar `supabase db push` como prueba de regularización.

Referencia de la sintaxis vigente de la CLI: https://supabase.com/docs/reference/cli/supabase-migration-repair . El flag actual para proyecto remoto es `--remote`; `--linked` figura como obsoleto.
