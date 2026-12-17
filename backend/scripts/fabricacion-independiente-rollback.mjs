import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
const url=new URL(process.env.DATABASE_URL);
for(const k of ['sslmode','sslrootcert','sslcert','sslkey']) url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,connectionTimeoutMillis:15000,application_name:'fabricacion-independiente-rollback'});
const raw=readFileSync('../supabase/proposals/202612150002_fabricacion_independiente_propuesta.sql','utf8');
if(!/^--[^\n]*\n--[^\n]*\nBEGIN;\s/i.test(raw)||!/\nCOMMIT;\s*$/i.test(raw)||((raw.match(/\bCOMMIT\s*;/gi)||[]).length!==1))throw Error('Límites transaccionales inesperados');
const migration=raw.replace(/\nCOMMIT;\s*$/i,'');
const ids={unit:randomUUID(),sheet:randomUUID(),sheet2:randomUUID(),order:randomUUID(),other:randomUUID(),cancel:randomUUID()};
const folio='QA-OF-INDEP-'+Date.now();const serial='QAOF'+Date.now();
const results=[];const c=await pool.connect();let began=false;
const ok=(name,pass,info='')=>{results.push({name,pass,info});if(!pass)throw Error('FAIL '+name+' '+info)};
const q=(sql,params=[])=>c.query(sql,params);
const reject=async(name,fn,match)=>{await q('SAVEPOINT case_guard');try{await fn();ok(name,false,'accepted unexpectedly')}catch(e){await q('ROLLBACK TO SAVEPOINT case_guard');ok(name,match.test(e.message),e.code??'')}finally{await q('RELEASE SAVEPOINT case_guard')}};
try{
 const before=(await q('SELECT count(*) orders,(SELECT count(*) FROM public.versiones_fabricacion) versions FROM public.ordenes_fabricacion')).rows[0];
 await q('BEGIN');began=true;await q("SET LOCAL statement_timeout='45s'");
 const actor=(await q("SELECT u.id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id JOIN public.rol_permisos rp ON rp.rol_id=r.id JOIN public.permisos p ON p.id=rp.permiso_id WHERE u.activo AND r.activo AND p.modulo='ordenes_fabricacion' AND p.operacion='editar' AND r.codigo IN ('ADMINISTRACION','VENTAS','LOGISTICA') LIMIT 1")).rows[0];
 if(!actor)throw Error('No active permitted actor');
 await q("SELECT set_config('app.actor_tipo','usuario',true),set_config('app.actor_id',$1,true)",[actor.id]);
 await q(migration);
 ok('migración temporal',true);
 ok('columna nullable',(await q("SELECT NOT attnotnull AS valid FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id'")).rows[0].valid);
 await q('INSERT INTO public.ordenes_fabricacion(id,creado_por) VALUES($1,$2)',[ids.order,actor.id]);
 ok('crear sin Hoja',(await q('SELECT documento_corto_id IS NULL AS valid FROM public.ordenes_fabricacion WHERE id=$1',[ids.order])).rows[0].valid);
 const spec={tipo_carroceria:'plataforma',dimensiones:{largo_pies:20,ancho_pies:8,alto_metros:2.2},componentes:{piso_1_pulgada:'incluido'},observaciones:'QA independiente'};
 const rev=(await q('SELECT public.guardar_borrador_orden_fabricacion($1,0,$2::jsonb) rev',[ids.order,JSON.stringify(spec)])).rows[0].rev;
 ok('guardar especificaciones',Number(rev)===1);
 await reject('confirmación sin Hoja',()=>q('SELECT public.confirmar_version_fabricacion($1,1)',[ids.order]),/sin Hoja|vincule una Hoja/i);
 await reject('finalización sin Hoja',()=>q('SELECT public.finalizar_orden_fabricacion($1)',[ids.order]),/vincular una Hoja/i);
 await q('INSERT INTO public.unidades(id,numero_serie) VALUES($1,$2)',[ids.unit,serial]);
 await q('INSERT INTO public.documentos_cortos(id,folio_fisico,unidad_id) VALUES($1,$2,$3)',[ids.sheet,folio,ids.unit]);
 await q('INSERT INTO public.documentos_cortos(id,folio_fisico,unidad_id) VALUES($1,$2,$3)',[ids.sheet2,folio+'-B',ids.unit]);
 await q("INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) VALUES($1,'fabricacion_nueva')",[ids.sheet]);
 await q("INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) VALUES($1,'fabricacion_nueva')",[ids.sheet2]);
 const linked=(await q('SELECT public.vincular_hoja_orden_fabricacion($1,$2,1) rev',[ids.order,ids.sheet])).rows[0];
 const saved=(await q('SELECT documento_corto_id,folio_digital,revision_borrador,especificaciones_borrador FROM public.ordenes_fabricacion WHERE id=$1',[ids.order])).rows[0];
 ok('vinculación y conservación',saved.documento_corto_id===ids.sheet&&Number(linked.rev)===2&&Number(saved.revision_borrador)===2&&(await q('SELECT especificaciones_borrador=$2::jsonb AS valid FROM public.ordenes_fabricacion WHERE id=$1',[ids.order,JSON.stringify(spec)])).rows[0].valid);
 ok('vínculo idempotente',Number((await q('SELECT public.vincular_hoja_orden_fabricacion($1,$2,1) rev',[ids.order,ids.sheet])).rows[0].rev)===2);
 await reject('Hoja ocupada',async()=>{await q('INSERT INTO public.ordenes_fabricacion(id,creado_por) VALUES($1,$2)',[ids.other,actor.id]);await q('SELECT public.vincular_hoja_orden_fabricacion($1,$2,0)',[ids.other,ids.sheet])},/otra Orden|duplicate|unique/i);
 await reject('desvinculación',()=>q('UPDATE public.ordenes_fabricacion SET documento_corto_id=NULL WHERE id=$1',[ids.order]),/desvincular/i);
 await reject('reasignación',()=>q('UPDATE public.ordenes_fabricacion SET documento_corto_id=$2 WHERE id=$1',[ids.order,ids.sheet2]),/reasignar/i);
 ok('permisos RPC',(await q("SELECT NOT has_function_privilege('anon','public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)','EXECUTE') AND NOT has_function_privilege('authenticated','public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)','EXECUTE') AS valid")).rows[0].valid);
 ok('alcance cotizado tras vínculo',(await q("SELECT jsonb_typeof(public.snapshot_trabajos_autorizados_orden_fabricacion($1))='object' AS valid",[ids.order])).rows[0].valid);
 await q('INSERT INTO public.ordenes_fabricacion(id,creado_por) VALUES($1,$2)',[ids.cancel,actor.id]);
 await q('SELECT public.cancelar_orden_fabricacion($1,$2)',[ids.cancel,'QA cancelación']);
 ok('cancelación independiente',(await q('SELECT cancelado_en IS NOT NULL AS valid FROM public.ordenes_fabricacion WHERE id=$1',[ids.cancel])).rows[0].valid);
 ok('auditoría',(await q("SELECT count(*)::int n FROM public.auditoria WHERE entidad='public.ordenes_fabricacion' AND entidad_id=$1",[ids.order])).rows[0].n>=2);
 ok('histórico intacto',Number((await q('SELECT count(*) n FROM public.versiones_fabricacion')).rows[0].n)===Number(before.versions));
}catch(e){results.push({name:'runner',pass:false,info:e.message.slice(0,180)})}
finally{
 if(began)try{await q('ROLLBACK')}catch(e){results.push({name:'ROLLBACK',pass:false,info:e.code})}
 try{const post=(await q('SELECT count(*) orders,(SELECT count(*) FROM public.versiones_fabricacion) versions FROM public.ordenes_fabricacion')).rows[0];results.push({name:'post rollback schema',pass:(await q("SELECT attnotnull AS valid FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id'")).rows[0].valid&&!(await q("SELECT to_regprocedure('public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)') IS NOT NULL AS present")).rows[0].present});results.push({name:'post rollback synthetic',pass:Number((await q('SELECT count(*) n FROM public.ordenes_fabricacion WHERE id=ANY($1::uuid[])',[Object.values(ids)])).rows[0].n)===0&&Number((await q('SELECT count(*) n FROM public.documentos_cortos WHERE id=ANY($1::uuid[])',[[ids.sheet,ids.sheet2]])).rows[0].n)===0&&Number((await q('SELECT count(*) n FROM public.unidades WHERE id=$1',[ids.unit])).rows[0].n)===0});results.push({name:'post rollback counts',pass:Number(post.orders)===5&&Number(post.versions)===2});}catch(e){results.push({name:'post rollback',pass:false,info:e.code??e.message.slice(0,90)})}
 c.release();await pool.end();console.log(JSON.stringify(results));if(results.some(x=>!x.pass))process.exitCode=1;
}
