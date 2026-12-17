import {readFileSync} from 'node:fs';import {Pool} from 'pg';
const url=new URL(process.env.DATABASE_URL);for(const k of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,application_name:'ca-portal-fabricacion-independiente-postflight'});
const c=await pool.connect();try{await c.query('BEGIN READ ONLY');
const x={};x.version=(await c.query("SELECT current_setting('server_version') v,current_setting('transaction_read_only') ro")).rows[0];
x.counts=(await c.query("SELECT (SELECT count(*) FROM public.ordenes_fabricacion) orders,(SELECT count(*) FROM public.versiones_fabricacion) versions,(SELECT count(*) FROM public.ordenes_fabricacion WHERE documento_corto_id IS NULL) unlinked,(SELECT count(*) FROM public.ordenes_fabricacion WHERE estado='finalizado' AND documento_corto_id IS NULL) invalid_closed")).rows[0];
x.column=(await c.query("SELECT NOT attnotnull AS nullable FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id'")).rows[0];
x.objects=(await c.query("SELECT to_regprocedure('public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)') IS NOT NULL rpc, EXISTS(SELECT 1 FROM pg_constraint WHERE conname='ordenes_fabricacion_finalizada_requiere_hoja') close_check,EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='versiones_fabricacion_hoja_requerida' AND tgenabled='O') version_guard")).rows[0];
x.security=(await c.query("SELECT (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass)) rls,NOT has_function_privilege('anon','public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)','EXECUTE') anon_denied,NOT has_function_privilege('authenticated','public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)','EXECUTE') authenticated_denied")).rows[0];
x.audit=(await c.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname IN ('ordenes_fabricacion_auditoria','versiones_fabricacion_auditoria') AND tgenabled='O'")).rows[0].n;
x.history=(await c.query("SELECT count(*)::int n FROM public.ordenes_fabricacion o LEFT JOIN public.documentos_cortos d ON d.id=o.documento_corto_id WHERE o.documento_corto_id IS NOT NULL AND d.id IS NULL")).rows[0].n;
x.migrationColumns=(await c.query("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='supabase_migrations' AND table_name='schema_migrations' ORDER BY ordinal_position")).rows;
x.migrationHistory=(await c.query("SELECT to_regclass('supabase_migrations.schema_migrations')::text AS relation")).rows[0];
console.log(JSON.stringify(x));await c.query('ROLLBACK');}catch(e){await c.query('ROLLBACK');console.error(e.code??e.message);process.exitCode=1}finally{c.release();await pool.end()}
