import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Pool } from 'pg';
const url = new URL(process.env.DATABASE_URL);
for (const k of ['sslmode','sslrootcert','sslcert','sslkey']) url.searchParams.delete(k);
const ca = process.env.DATABASE_SSL_CA_PATH ? readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8') : undefined;
const pool = new Pool({connectionString:url.toString(), ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,connectionTimeoutMillis:15000,application_name:'fabricacion-independiente-readonly'});
const c = await pool.connect();
try {
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 await c.query("SET LOCAL statement_timeout='30s'");
 const out={};
 out.identity=(await c.query("SELECT current_setting('server_version') version,current_setting('transaction_read_only') read_only")).rows;
 out.functions=(await c.query("SELECT p.proname, p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,p.proacl::text acl,pg_get_userbyid(p.proowner) owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' ORDER BY p.proname")).rows;
 out.columns=(await c.query("SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('ordenes_fabricacion','versiones_fabricacion','documentos_cortos','confirmaciones_fabricacion','ordenes_fabricacion_archivos','usuarios','roles','permisos','rol_permisos') ORDER BY table_name,ordinal_position")).rows;
 out.constraints=(await c.query("SELECT conrelid::regclass::text relation,conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='public'::regnamespace AND (conrelid::regclass::text LIKE '%fabricacion%' OR confrelid='public.ordenes_fabricacion'::regclass) ORDER BY conname")).rows;
 out.triggers=(await c.query("SELECT tgrelid::regclass::text relation,tgname,tgenabled,pg_get_triggerdef(oid) definition FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass,'public.documentos_cortos'::regclass,'public.ordenes_fabricacion_archivos'::regclass) ORDER BY tgname")).rows;
 out.security=(await c.query("SELECT c.relname,c.relrowsecurity,c.relacl::text FROM pg_class c WHERE c.oid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass)")).rows;
 out.policies=(await c.query("SELECT * FROM pg_policies WHERE schemaname='public' AND tablename IN ('ordenes_fabricacion','versiones_fabricacion')")).rows;
 out.counts=(await c.query("SELECT (SELECT count(*) FROM public.ordenes_fabricacion) orders,(SELECT count(*) FROM public.versiones_fabricacion) versions,(SELECT count(*) FROM public.ordenes_fabricacion WHERE documento_corto_id IS NULL) unlinked")).rows;
 await c.query('ROLLBACK');
 mkdirSync('../output/fabricacion-independiente',{recursive:true});
 writeFileSync('../output/fabricacion-independiente/esquema-vivo.json',JSON.stringify(out,null,2));
 console.log(JSON.stringify({identity:out.identity,counts:out.counts,functions:out.functions.length,columns:out.columns.length,triggers:out.triggers.length}));
} catch(e) { await c.query('ROLLBACK'); console.error('Consulta no completada:',e.code ?? e.name); process.exitCode=1; }
finally {c.release();await pool.end();}
