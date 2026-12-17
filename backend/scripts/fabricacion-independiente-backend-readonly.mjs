import {readFileSync} from 'node:fs';import {Pool} from 'pg';
import {FabricacionRepository} from '../dist/modules/fabricacion/repository.js';
const url=new URL(process.env.DATABASE_URL);for(const k of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,application_name:'fabricacion-backend-readonly'});
const c=await pool.connect();try{await c.query('BEGIN READ ONLY');
const repo=new FabricacionRepository({query:(...args)=>c.query(...args),connect:()=>{throw Error('read only')}});
const page=await repo.list({q:null,estado:null,cancelada:null,limit:20,offset:0});
const first=page.data[0];const detail=first?await repo.getById(first.id):null;
console.log(JSON.stringify({listTotal:page.total,listed:page.data.length,detailFound:!!detail,scopeHasPrice:detail?/(precio|importe|iva|destinatario)/i.test(JSON.stringify(detail.alcance_autorizado_actual)):false}));
await c.query('ROLLBACK');}catch(e){await c.query('ROLLBACK');console.error(e.code??e.message);process.exitCode=1}finally{c.release();await pool.end()}
