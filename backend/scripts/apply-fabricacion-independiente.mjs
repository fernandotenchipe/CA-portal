import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Pool} from 'pg';
const path='../supabase/migrations/202612150002_fabricacion_independiente.sql';
const sql=readFileSync(path,'utf8');
const hash=createHash('sha256').update(sql).digest('hex').toUpperCase();
if(hash!=='BA3A725277B3C84DCCA889CFE66097B0534492AD3B6F36902855C838B62E01C4')throw Error('El SQL difiere de la propuesta validada');
if((sql.match(/^COMMIT;$/gm)||[]).length!==1||!sql.trimEnd().endsWith('COMMIT;'))throw Error('Final de transacción inesperado');
const url=new URL(process.env.DATABASE_URL);for(const k of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,connectionTimeoutMillis:15000,application_name:'ca-portal-fabricacion-independiente-apply'});
const c=await pool.connect();
try{
 const pre=(await c.query("SELECT current_setting('server_version') version, attnotnull FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id'")).rows[0];
 if(!pre.attnotnull||Number(pre.version.split('.')[0])!==17)throw Error('Preflight no coincide');
 await c.query(sql);
 console.log(JSON.stringify({applied:true,sha256:hash}));
}catch(e){try{await c.query('ROLLBACK')}catch{}console.error(JSON.stringify({applied:false,error:e.code??e.message.slice(0,150)}));process.exitCode=1}
finally{c.release();await pool.end()}
