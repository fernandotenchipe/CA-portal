import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
const url=new URL(process.env.DATABASE_URL);for(const k of ['sslmode','sslrootcert','sslkey','sslcert'])url.searchParams.delete(k);
const ca=process.env.DATABASE_SSL_CA_PATH?readFileSync(process.env.DATABASE_SSL_CA_PATH,'utf8'):undefined;
const pool=new Pool({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca}:{})},max:1,connectionTimeoutMillis:15000,application_name:'fabricacion-quote-rollback'});
const raw=readFileSync('../supabase/proposals/202612150002_fabricacion_independiente_propuesta.sql','utf8');
if(!/^--[^\n]*\n--[^\n]*\nBEGIN;\s/i.test(raw)||!/\nCOMMIT;\s*$/i.test(raw)||(raw.match(/\bCOMMIT\s*;/gi)||[]).length!==1)throw Error('Transaction boundary');
const sql=raw.replace(/\nCOMMIT;\s*$/i,'');const ids={unit:randomUUID(),sheet:randomUUID(),order:randomUUID(),quote:randomUUID()};
const results=[];const c=await pool.connect();let began=false;const q=(s,p=[])=>c.query(s,p);const check=(name,pass)=>{results.push({name,pass});if(!pass)throw Error(name)};
try{
const before=(await q('SELECT count(*) n FROM public.cotizaciones')).rows[0].n;
await q('BEGIN');began=true;await q("SET LOCAL statement_timeout='45s'");
const actor=(await q("SELECT u.id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id JOIN public.rol_permisos rp ON rp.rol_id=r.id JOIN public.permisos p ON p.id=rp.permiso_id WHERE u.activo AND r.activo AND r.codigo IN ('ADMINISTRACION','VENTAS') AND p.modulo='cotizaciones' AND p.operacion='aceptar' LIMIT 1")).rows[0];if(!actor)throw Error('No commercial actor');
await q("SELECT set_config('app.actor_tipo','usuario',true),set_config('app.actor_id',$1,true)",[actor.id]);await q(sql);
const spec={tipo_carroceria:'plataforma',dimensiones:{largo_pies:20,ancho_pies:8,alto_metros:2.2},componentes:{piso_1_pulgada:'incluido'},observaciones:'QA técnica'};
await q('INSERT INTO public.ordenes_fabricacion(id,creado_por) VALUES($1,$2)',[ids.order,actor.id]);await q('SELECT public.guardar_borrador_orden_fabricacion($1,0,$2::jsonb)',[ids.order,JSON.stringify(spec)]);
const created=(await q("SELECT * FROM public.cotizacion_crear_flexible(NULL,NULL,NULL,NULL,30,$1,'QA Cotización Fabricación')",[ids.quote])).rows[0];
const work=[{tipo:'REPARACION',descripcion:'QA trabajo autorizado',cantidad:1,modalidad:'FIJO',precio_unitario_capturado:116,modo_captura_precio:'INCLUYE_IVA',tasa_iva:0.16,motivo:'QA'}];
const version=(await q('SELECT public.cotizacion_guardar_borrador_flexible($1,1,$2,$3::jsonb,$4::jsonb) v',[created.revision_id,'QA',JSON.stringify([]),JSON.stringify(work)])).rows[0].v;
await q('SELECT public.cotizacion_emitir_flexible($1,$2)',[created.revision_id,version]);
const acceptance=(await q("SELECT public.cotizacion_aceptar($1,NULL,'QA aceptante') id",[created.revision_id])).rows[0].id;
check('cotización aceptada',(await q("SELECT estado='ACEPTADA' AS valid FROM public.cotizacion_revisiones WHERE id=$1",[created.revision_id])).rows[0].valid);
const stamp=Date.now();await q('INSERT INTO public.unidades(id,numero_serie) VALUES($1,$2)',[ids.unit,'QAOFQ'+stamp]);
await q('INSERT INTO public.documentos_cortos(id,folio_fisico,unidad_id) VALUES($1,$2,$3)',[ids.sheet,'QA-OFQ-'+stamp,ids.unit]);
await q("INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) VALUES($1,'fabricacion_nueva')",[ids.sheet]);
await q('SELECT public.cotizacion_aceptacion_vincular_hoja($1,$2)',[acceptance,ids.sheet]);
await q('SELECT public.vincular_hoja_orden_fabricacion($1,$2,1)',[ids.order,ids.sheet]);
const scope=(await q('SELECT public.snapshot_trabajos_autorizados_orden_fabricacion($1) v',[ids.order])).rows[0].v;
check('alcance sin duplicidad',scope.autorizados.length===1&&scope.autorizados[0].descripcion==='QA trabajo autorizado');
check('sin precios en alcance',!JSON.stringify(scope).match(/116|precio|importe|iva/i));
check('especificaciones conservadas',(await q('SELECT especificaciones_borrador=$2::jsonb AS valid FROM public.ordenes_fabricacion WHERE id=$1',[ids.order,JSON.stringify(spec)])).rows[0].valid);
check('cotización asociada',(await q('SELECT documento_corto_id=$2 AS valid FROM public.cotizacion_aceptaciones WHERE id=$1',[acceptance,ids.sheet])).rows[0].valid);
}catch(e){results.push({name:'runner',pass:false,code:e.code??null,detail:e.message.slice(0,150)})}
finally{if(began)try{await q('ROLLBACK')}catch(e){results.push({name:'rollback',pass:false,code:e.code})}
try{check('esquema restaurado',(await q("SELECT attnotnull AS valid FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id'")).rows[0].valid);check('sintéticos ausentes',Number((await q('SELECT count(*) n FROM public.ordenes_fabricacion WHERE id=$1',[ids.order])).rows[0].n)===0&&Number((await q('SELECT count(*) n FROM public.documentos_cortos WHERE id=$1',[ids.sheet])).rows[0].n)===0&&Number((await q('SELECT count(*) n FROM public.cotizaciones WHERE clave_idempotencia=$1',[ids.quote])).rows[0].n)===0)}catch(e){results.push({name:'post rollback',pass:false,code:e.code??null})}
c.release();await pool.end();console.log(JSON.stringify(results));if(results.some(x=>!x.pass))process.exitCode=1}
