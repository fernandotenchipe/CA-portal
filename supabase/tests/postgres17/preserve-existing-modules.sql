CREATE SCHEMA fase972_test;
CREATE TABLE fase972_test.tables_before AS
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f');
CREATE TABLE fase972_test.routines_before AS
SELECT p.oid::regprocedure::text signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public';
CREATE FUNCTION fase972_test.modules_shape_fragments() RETURNS TABLE(fragment text) LANGUAGE sql STABLE AS $$
WITH fragments AS (
 SELECT 'C|'||t.relname||'|'||a.attnum||'|'||a.attname||'|'||format_type(a.atttypid,a.atttypmod)||'|'||a.attnotnull||'|'||coalesce(pg_get_expr(d.adbin,d.adrelid),'') fragment
 FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
 JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
 UNION ALL
 SELECT 'R|'||t.relname||'|'||c.relrowsecurity::text||'|'||c.relforcerowsecurity::text
 FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
 UNION ALL
 SELECT 'P|'||p.tablename||'|'||p.policyname||'|'||p.permissive||'|'||p.roles::text||'|'||p.cmd||'|'||coalesce(p.qual,'')||'|'||coalesce(p.with_check,'')
 FROM pg_policies p JOIN fase972_test.tables_before t ON t.relname=p.tablename WHERE p.schemaname='public'
 UNION ALL
 SELECT 'A|'||c.relname||'|'||coalesce(gr.rolname,'PUBLIC')||'|'||acl.privilege_type||'|'||acl.is_grantable::text
 FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
 CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
 LEFT JOIN pg_roles gr ON gr.oid=acl.grantee
 UNION ALL
 SELECT 'CA|'||cp.table_name||'|'||cp.column_name||'|'||cp.grantee||'|'||cp.privilege_type||'|'||cp.is_grantable
 FROM information_schema.column_privileges cp JOIN fase972_test.tables_before t ON t.relname=cp.table_name WHERE cp.table_schema='public'
 UNION ALL
 SELECT 'S|'||c.relname||'|'||seq.seqtypid::regtype::text||'|'||seq.seqstart::text||'|'||seq.seqincrement::text||'|'||seq.seqmin::text||'|'||seq.seqmax::text||'|'||seq.seqcache::text||'|'||seq.seqcycle::text||'|'||c.relowner::regrole::text||'|'||coalesce(c.relacl::text,'')
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_sequence seq ON seq.seqrelid=c.oid
  JOIN fase972_test.tables_before t ON t.relname=c.relname WHERE n.nspname='public'
 UNION ALL
 SELECT 'K|'||t.relname||'|'||con.conname||'|'||pg_get_constraintdef(con.oid) FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public' JOIN pg_constraint con ON con.conrelid=c.oid
 UNION ALL
 SELECT 'I|'||i.tablename||'|'||i.indexname||'|'||i.indexdef FROM pg_indexes i JOIN fase972_test.tables_before t ON t.relname=i.tablename WHERE i.schemaname='public'
 UNION ALL
 SELECT 'T|'||t.relname||'|'||tr.tgname||'|'||pg_get_triggerdef(tr.oid) FROM fase972_test.tables_before t JOIN pg_class c ON c.relname=t.relname JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public' JOIN pg_trigger tr ON tr.tgrelid=c.oid AND NOT tr.tgisinternal AND tr.tgname<>'auditoria_generar_notificacion'
 UNION ALL
 SELECT 'F|'||rb.signature||'|'||pg_get_functiondef(p.oid)||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') FROM fase972_test.routines_before rb JOIN pg_proc p ON p.oid::regprocedure::text=rb.signature
)
SELECT fragment FROM fragments
$$;
CREATE FUNCTION fase972_test.modules_shape_hash() RETURNS text LANGUAGE sql STABLE AS $$
SELECT md5(coalesce(string_agg(fragment,E'\n' ORDER BY fragment),'')) FROM fase972_test.modules_shape_fragments()
$$;
CREATE TABLE fase972_test.fragments_before AS SELECT * FROM fase972_test.modules_shape_fragments();
CREATE TABLE fase972_test.snapshot AS SELECT fase972_test.modules_shape_hash() shape_hash;
CREATE TABLE fase972_test.row_counts(table_name text PRIMARY KEY,row_count bigint NOT NULL);
DO $$ DECLARE t record; n bigint; BEGIN
 FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
          WHERE ns.nspname='public' AND c.relkind IN ('r','p')
            AND c.relname NOT IN ('auditoria','permisos','rol_permisos','usuarios','clientes','unidades')
            AND c.relname NOT LIKE 'notificacion%'
            AND c.relname NOT LIKE 'catalogo_%'
            AND c.relname NOT LIKE 'cotizacion%' LOOP
  EXECUTE format('SELECT count(*) FROM public.%I',t.relname) INTO n;
  INSERT INTO fase972_test.row_counts VALUES(t.relname,n);
 END LOOP;
END $$;

CREATE TABLE fase972_test.notifications_before AS SELECT count(*)::bigint notification_count FROM public.notificaciones;
