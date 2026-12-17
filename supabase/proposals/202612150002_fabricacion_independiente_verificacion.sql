-- SOLO LECTURA. Ejecutar antes/después y comparar con el respaldo.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT current_setting('transaction_read_only'),current_setting('server_version');
SELECT attname,attnotnull FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id';
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass ORDER BY conname;
SELECT tgrelid::regclass,tgname,tgenabled,pg_get_triggerdef(oid) FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass) ORDER BY tgname;
SELECT proname,proacl,pg_get_userbyid(proowner) FROM pg_proc WHERE pronamespace='public'::regnamespace
AND proname IN ('vincular_hoja_orden_fabricacion','validar_version_fabricacion_con_hoja','guardar_borrador_orden_fabricacion','confirmar_version_fabricacion','finalizar_orden_fabricacion','cancelar_orden_fabricacion');
SELECT relname,relrowsecurity,relacl FROM pg_class WHERE oid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass);
SELECT count(*) total,count(*) FILTER(WHERE documento_corto_id IS NULL) sin_hoja,
count(*) FILTER(WHERE estado='finalizado' AND documento_corto_id IS NULL) cierres_invalidos FROM public.ordenes_fabricacion;
SELECT count(*) versiones FROM public.versiones_fabricacion;
SELECT count(*) hojas_duplicadas FROM (SELECT documento_corto_id FROM public.ordenes_fabricacion WHERE documento_corto_id IS NOT NULL GROUP BY documento_corto_id HAVING count(*)>1) q;
ROLLBACK;
