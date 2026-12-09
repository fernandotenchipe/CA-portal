import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { createApp } from '../dist/app.js';
import { closeDatabasePool, getDatabasePool } from '../dist/services/database.js';
import { PostgresAuthUserRepository } from '../dist/repositories/auth-user-repository.js';

const pool=getDatabasePool();
const userRepository=new PostgresAuthUserRepository(pool);
let actorId;let familyId;let server;
async function transaction(operation){const client=await pool.connect();try{await client.query('BEGIN');await client.query("SELECT set_config('app.actor_tipo','sistema',true),set_config('app.actor_id','',true)");const result=await operation(client);await client.query('COMMIT');return result}catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}}
try{
 const found=await pool.query("SELECT u.id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id WHERE r.codigo='ADMINISTRACION' AND u.nombre ILIKE 'QA F9.7.3%' ORDER BY u.id LIMIT 1");
 actorId=found.rows[0]?.id;if(!actorId)throw new Error('No existe perfil sintético QA para probar permisos.');
 await transaction(c=>c.query('UPDATE public.usuarios SET activo=true WHERE id=$1',[actorId]));
 const actor=await userRepository.findActiveByAuthId(actorId);if(!actor)throw new Error('No fue posible activar temporalmente el actor QA.');
 const sales={...actor,rol:{codigo:'VENTAS',nombre:'Ventas'},permisos:[...actor.permisos,'catalogo.administrar']};
 const app=createApp({async authenticate(token){return token==='admin-test'?{status:'authenticated',user:actor}:token==='sales-test'?{status:'authenticated',user:sales}:{status:'invalid_token'}}});
 server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject)});
 const address=server.address();if(!address||typeof address==='string')throw new Error('No se obtuvo puerto de prueba.');const root=`http://127.0.0.1:${address.port}/api`;
 async function call(path,token,method='GET',body){const response=await fetch(root+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,json:await response.json()}}
 const catalog=await call('/catalogo','admin-test');if(catalog.status!==200)throw new Error('GET catálogo: '+catalog.status);
 for(const expected of ['PICKUPS','CAMIONES_3_5T'])if(!catalog.json.data.familias.some(row=>row.codigo===expected))throw new Error('Falta familia aprobada: '+expected);
 const prices=await call('/catalogo/historial-precios','admin-test');if(prices.status!==200)throw new Error('GET historial: '+prices.status);if(prices.json.data.some(row=>String(row.motivo??'').toUpperCase().startsWith('QA ')))throw new Error('Se expuso tarifa QA en historial.');
 const quotes=await call('/cotizaciones?limit=100','admin-test');if(quotes.status!==200)throw new Error('GET cotizaciones: '+quotes.status);if(quotes.json.data.some(row=>String(row.numero_serie_snapshot??'').startsWith('QAF973')))throw new Error('Se expuso una cotización QA.');
 const stamp=Date.now(),created=await call('/catalogo/familias','admin-test','POST',{codigo:`QA_CQ_${stamp}`,nombre:`QA F9.7.3 API ${stamp}`});if(created.status!==201)throw new Error('POST familia QA auditada: '+created.status+' '+created.json.error);familyId=created.json.data.id;
 const filtered=await call('/catalogo','admin-test');if(filtered.json.data.familias.some(row=>row.id===familyId))throw new Error('La respuesta del catálogo no excluyó familia QA.');
 const forbidden=await call('/catalogo/familias','sales-test','POST',{codigo:`QA_SALES_${stamp}`,nombre:`QA Sales ${stamp}`});if(forbidden.status!==403)throw new Error('El rol Ventas pudo administrar catálogo.');
 const invalid=await call('/cotizaciones','admin-test','POST',{cliente_id:'not-a-uuid'});if(invalid.status!==422)throw new Error('POST cotización no validó entrada: '+invalid.status);
 await transaction(async c=>{await c.query("SELECT set_config('app.actor_tipo','usuario',true),set_config('app.actor_id',$1,true)",[actorId]);if(familyId)await c.query('UPDATE public.catalogo_familias_vehiculo SET activo=false WHERE id=$1',[familyId]);await c.query("SELECT set_config('app.actor_tipo','sistema',true),set_config('app.actor_id','',true)");await c.query('UPDATE public.usuarios SET activo=false WHERE id=$1',[actorId])});
 console.log(JSON.stringify({api_catalog_read:'passed',approved_families_visible:true,qa_prices_and_quotes_excluded:true,qa_catalog_write_audited:'passed',sales_catalog_write_forbidden:'passed',quote_input_validation:'passed',synthetic_profile_inactive:true}));
}catch(error){
 try{if(familyId)await transaction(async c=>{await c.query("SELECT set_config('app.actor_tipo','usuario',true),set_config('app.actor_id',$1,true)",[actorId]);await c.query('UPDATE public.catalogo_familias_vehiculo SET activo=false WHERE id=$1',[familyId]);await c.query("SELECT set_config('app.actor_tipo','sistema',true),set_config('app.actor_id','',true)");if(actorId)await c.query('UPDATE public.usuarios SET activo=false WHERE id=$1',[actorId])})}catch{}
 console.error(error instanceof Error?error.message:'API smoke failed');process.exitCode=1;
}finally{if(server)await new Promise(resolve=>server.close(resolve));await closeDatabasePool()}
