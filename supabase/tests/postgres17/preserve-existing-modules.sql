CREATE SCHEMA fase972_test;
CREATE TABLE fase972_test.tables_before AS
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p');
CREATE TABLE fase972_test.routines_before AS
SELECT p.oid::regprocedure::text signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname<>'notificar_evento_auditado';
CREATE FUNCTION fase972_test.modules_shape_hash() RETURNS text LANGUAGE sql STABLE AS $$
WITH fragments AS (
 SELECT 'C|'||t.relname||'|'||a.attnum||'|'||a.attname||'|'||format_type(a.atttypid,a.atttypmod)||'|'||a.attnotnull||'|'||coalesce(pg_get_expr(d.adbin,d.adrelid),'') fragment
 FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
 JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
 UNION ALL
 SELECT 'K|'||t.relname||'|'||con.conname||'|'||pg_get_constraintdef(con.oid) FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public' JOIN pg_constraint con ON con.conrelid=c.oid
 UNION ALL
 SELECT 'I|'||i.tablename||'|'||i.indexname||'|'||i.indexdef FROM pg_indexes i JOIN fase972_test.tables_before t ON t.relname=i.tablename WHERE i.schemaname='public'
 UNION ALL
 SELECT 'T|'||t.relname||'|'||tr.tgname||'|'||pg_get_triggerdef(tr.oid) FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public' JOIN pg_trigger tr ON tr.tgrelid=c.oid AND NOT tr.tgisinternal
 UNION ALL
 SELECT 'F|'||rb.signature||'|'||pg_get_functiondef(p.oid) FROM fase972_test.routines_before rb JOIN pg_proc p ON p.oid::regprocedure::text=rb.signature
)
SELECT md5(coalesce(string_agg(fragment,E'\n' ORDER BY fragment),'')) FROM fragments
$$;
CREATE TABLE fase972_test.snapshot AS SELECT fase972_test.modules_shape_hash() shape_hash;
CREATE TABLE fase972_test.row_counts(table_name text PRIMARY KEY,row_count bigint NOT NULL);
DO $$ DECLARE t text; n bigint; BEGIN
 FOREACH t IN ARRAY ARRAY['documentos_cortos','folios_fisicos_reservados','trabajos','ordenes_fabricacion','versiones_fabricacion','impresiones','evidencias','documentos_cortos_recepcion','documentos_cortos_inventarios','documentos_cortos_aceptaciones'] LOOP
  IF to_regclass('public.'||t) IS NOT NULL THEN EXECUTE format('SELECT count(*) FROM public.%I',t) INTO n; INSERT INTO fase972_test.row_counts VALUES(t,n); END IF;
 END LOOP;
END $$;

CREATE TABLE fase972_test.notifications_before AS SELECT count(*)::bigint notification_count FROM public.notificaciones;
