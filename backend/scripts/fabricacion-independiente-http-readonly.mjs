import {readFileSync} from 'node:fs';import {Pool} from 'pg';
import {createApp} from '../dist/app.js';import {FabricacionModule} from '../dist/modules/fabricacion/index.js';import {FabricacionRepository} from '../dist/modules/fabricacion/repository.js';
const url=new URL(process.env.DATABASE_URL);for(const k of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:2,options:'-c default_transaction_read_only=on',application_name:'fabricacion-http-readonly'});
const user={id:'00000000-0000-0000-0000-000000000001',nombre:'Perfil simulado',rol:{codigo:'LOGISTICA',nombre:'Logística'},permisos:['ordenes_fabricacion.consultar']};
const app=createApp({authenticate:async(token)=>token==='test-only'?{status:'authenticated',user}:{status:'invalid_token'}},{fabricacion:new FabricacionModule(new FabricacionRepository(pool))});
await new Promise(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.address().port}`;
try{const list=await fetch(base+'/api/ordenes-fabricacion',{headers:{authorization:'Bearer test-only'}});const page=await list.json();const id=page.data?.[0]?.id;const detail=id?await fetch(base+'/api/ordenes-fabricacion/'+id,{headers:{authorization:'Bearer test-only'}}):null;const body=detail?await detail.json():null;const scope=body?.data?.alcance_autorizado_actual;const safe=!/(precio|importe|iva|destinatario)/i.test(JSON.stringify(scope??{}));const denied=(await fetch(base+'/api/ordenes-fabricacion')).status===401;const commercialDenied=(await fetch(base+'/api/cotizaciones',{headers:{authorization:'Bearer test-only'}})).status===403;
console.log(JSON.stringify({listStatus:list.status,listCount:page.total,detailStatus:detail?.status??null,scopeWithoutPrices:safe,anonymousDenied:denied,commercialDenied,auth:'injected_profile_not_real_jwt'}));if(list.status!==200||detail?.status!==200||!safe||!denied||!commercialDenied)process.exitCode=1;
}finally{await new Promise(r=>app.close(r));await pool.end()}
