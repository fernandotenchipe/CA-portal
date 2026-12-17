import fs from 'node:fs';
import crypto from 'node:crypto';
const base='output/fabricacion-independiente/';
const live=JSON.parse(fs.readFileSync(base+'esquema-vivo.json','utf8'));
const names=['proteger_orden_documento','validar_orden_servicio_fabricacion','guardar_borrador_orden_fabricacion','confirmar_version_fabricacion','finalizar_orden_fabricacion','cancelar_orden_fabricacion'];
const originals=names.map(n=>{const x=live.functions.filter(f=>f.proname===n);if(x.length!==1)throw Error(n);return x[0];});
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Replacement not unique: '+a);return s.replace(a,b);};
const defs=new Map(originals.map(x=>[x.proname,x.definition]));
const body=(name,sql)=>{const s=defs.get(name);defs.set(name,s.slice(0,s.indexOf('AS $function$'))+'AS $function$\n'+sql+'\n$function$\n');};
body('proteger_orden_documento',`DECLARE ds text; dc timestamptz; actor uuid;
BEGIN
 IF NEW.documento_corto_id IS NOT DISTINCT FROM OLD.documento_corto_id THEN RETURN NEW; END IF;
 IF OLD.documento_corto_id IS NOT NULL OR NEW.documento_corto_id IS NULL THEN
   RAISE EXCEPTION 'No se permite reasignar ni desvincular la Hoja de una Orden';
 END IF;
 IF OLD.estado <> 'en_construccion' OR OLD.cancelado_en IS NOT NULL THEN
   RAISE EXCEPTION 'La Orden no admite vinculación';
 END IF;
 SELECT c.usuario_id INTO actor FROM public.validar_contexto_actor() c WHERE c.tipo_actor='usuario';
 IF actor IS NULL THEN RAISE EXCEPTION 'Vincular requiere actor usuario'; END IF;
 IF (to_jsonb(NEW)-ARRAY['documento_corto_id','revision_borrador','actualizado_en'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['documento_corto_id','revision_borrador','actualizado_en']) THEN
   RAISE EXCEPTION 'La vinculación no puede cambiar especificaciones ni otros datos de la Orden';
 END IF;
 SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d
 WHERE d.id=NEW.documento_corto_id FOR SHARE;
 IF NOT FOUND OR ds IS DISTINCT FROM 'en_construccion' OR dc IS NOT NULL THEN
   RAISE EXCEPTION 'La Hoja debe existir y estar abierta';
 END IF;
 NEW.revision_borrador:=OLD.revision_borrador+1;
 NEW.actualizado_en:=clock_timestamp();
 RETURN NEW;
END;`);
body('validar_orden_servicio_fabricacion',`BEGIN
 IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.folio_digital IS DISTINCT FROM OLD.folio_digital
    OR NEW.creado_por IS DISTINCT FROM OLD.creado_por OR NEW.creado_en IS DISTINCT FROM OLD.creado_en) THEN
   RAISE EXCEPTION 'La identidad y origen de la Orden son inmutables';
 END IF;
 IF NEW.documento_corto_id IS NULL THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_cortos d WHERE d.id=NEW.documento_corto_id) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_cortos_tipos_servicio s
   WHERE s.documento_corto_id=NEW.documento_corto_id AND s.tipo_servicio='fabricacion_nueva') THEN
   RAISE EXCEPTION 'La Hoja debe incluir fabricacion_nueva';
 END IF;
 RETURN NEW;
END;`);
for(const name of ['guardar_borrador_orden_fabricacion','confirmar_version_fabricacion','finalizar_orden_fabricacion','cancelar_orden_fabricacion']) {
 let s=defs.get(name);
 const lock='SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;';
 s=replace(s,lock,lock+`\n  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF ord.documento_corto_id IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'La vinculación cambió; recargue la Orden' USING ERRCODE='40001';
  END IF;`);
 if(name==='guardar_borrador_orden_fabricacion') s=replace(s,"IF ds<>'en_construccion' OR dc IS NOT NULL OR ord.estado<>'en_construccion'", "IF (doc IS NOT NULL AND ds IS DISTINCT FROM 'en_construccion') OR dc IS NOT NULL OR ord.estado<>'en_construccion'");
 if(['confirmar_version_fabricacion','finalizar_orden_fabricacion'].includes(name)) {
   const marker="IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;";
   const pos=s.indexOf(marker)+marker.length;
   s=s.slice(0,pos)+`\n  IF doc IS NULL THEN RAISE EXCEPTION '${name.startsWith('confirmar')?'Confirmación sin Hoja pendiente de definición comercial; vincule una Hoja para confirmar':'Debe vincular una Hoja de Ingreso antes de finalizar'}'; END IF;`+s.slice(pos);
 }
 defs.set(name,s);
}
const link=`CREATE FUNCTION public.vincular_hoja_orden_fabricacion(p_orden uuid,p_documento uuid,p_revision_esperada bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE ord public.ordenes_fabricacion%ROWTYPE; ds text; dc timestamptz; actor uuid; result bigint;
BEGIN
 SELECT c.usuario_id INTO actor FROM public.validar_contexto_actor() c WHERE c.tipo_actor='usuario';
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id
   JOIN public.rol_permisos rp ON rp.rol_id=r.id JOIN public.permisos p ON p.id=rp.permiso_id
   WHERE u.id=actor AND u.activo AND r.activo AND r.codigo IN ('ADMINISTRACION','VENTAS','LOGISTICA')
   AND p.modulo='ordenes_fabricacion' AND p.operacion='editar') THEN
   RAISE EXCEPTION 'Sin permiso para vincular la Orden' USING ERRCODE='42501';
 END IF;
 IF p_documento IS NULL OR p_revision_esperada IS NULL THEN RAISE EXCEPTION 'Hoja y revisión requeridas'; END IF;
 -- Mismo orden global: Hoja -> Orden. No invertir desde el backend.
 SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=p_documento FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Hoja no encontrada' USING ERRCODE='P0002'; END IF;
 SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
 -- Reintento de la misma asociación, sin escritura ni modificación de revisión.
 IF ord.documento_corto_id=p_documento THEN RETURN ord.revision_borrador; END IF;
 IF ord.documento_corto_id IS NOT NULL THEN RAISE EXCEPTION 'La Orden ya tiene una Hoja vinculada'; END IF;
 IF ord.revision_borrador<>p_revision_esperada THEN RAISE EXCEPTION 'Revisión obsoleta' USING ERRCODE='40001'; END IF;
 IF ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL OR ds<>'en_construccion' OR dc IS NOT NULL THEN
   RAISE EXCEPTION 'La Orden y la Hoja deben estar abiertas';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=p_documento AND tipo_servicio='fabricacion_nueva') THEN
   RAISE EXCEPTION 'La Hoja debe incluir fabricacion_nueva';
 END IF;
 IF EXISTS(SELECT 1 FROM public.ordenes_fabricacion WHERE documento_corto_id=p_documento) THEN
   RAISE EXCEPTION 'La Hoja ya tiene otra Orden de Fabricación' USING ERRCODE='23505';
 END IF;
 UPDATE public.ordenes_fabricacion SET documento_corto_id=p_documento WHERE id=p_orden
 RETURNING revision_borrador INTO result;
 RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint) TO service_role;
`;
const versionGuard=`-- Cautela transitoria: no habilita la decisión comercial pendiente.
CREATE FUNCTION public.validar_version_fabricacion_con_hoja()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE doc uuid;
BEGIN
 SELECT documento_corto_id INTO doc FROM public.ordenes_fabricacion WHERE id=NEW.orden_fabricacion_id FOR SHARE;
 IF NOT FOUND OR doc IS NULL THEN RAISE EXCEPTION 'Confirmación sin Hoja pendiente de definición comercial'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.validar_version_fabricacion_con_hoja() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER versiones_fabricacion_hoja_requerida BEFORE INSERT ON public.versiones_fabricacion
 FOR EACH ROW EXECUTE FUNCTION public.validar_version_fabricacion_con_hoja();
`;
const hashes=originals.map(f=>` IF md5(pg_get_functiondef('public.${f.signature}'::regprocedure)) <> '${crypto.createHash('md5').update(f.definition).digest('hex')}' THEN RAISE EXCEPTION 'Definición cambió: ${f.proname}; repetir preflight'; END IF;`).join('\n');
const constraintChecks=live.constraints.filter(c=>c.relation==='ordenes_fabricacion').map(c=>` IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='${c.conname}' AND md5(pg_get_constraintdef(oid))='${crypto.createHash('md5').update(c.definition).digest('hex')}') THEN RAISE EXCEPTION 'Restricción distinta: ${c.conname}'; END IF;`).join('\n');
const triggerChecks=live.triggers.filter(t=>['ordenes_fabricacion','versiones_fabricacion'].includes(t.relation)).map(t=>` IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.${t.relation}'::regclass AND tgname='${t.tgname}' AND tgenabled='${t.tgenabled}' AND md5(pg_get_triggerdef(oid))='${crypto.createHash('md5').update(t.definition).digest('hex')}') THEN RAISE EXCEPTION 'Trigger distinto: ${t.tgname}'; END IF;`).join('\n');
const header=`-- PROPUESTA NO EJECUTADA. Basada en lectura real PostgreSQL 17.12, 2026-12-15.
-- Solo aplicar tras autorización explícita. No habilita confirmación/inicio sin Hoja.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE public.documentos_cortos,public.ordenes_fabricacion,public.versiones_fabricacion IN ACCESS EXCLUSIVE MODE;
DO $preflight$ BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Ejecutar con el propietario postgres después de autorización'; END IF;
${hashes}
${constraintChecks}
${triggerChecks}
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass) AND NOT relrowsecurity) THEN RAISE EXCEPTION 'RLS deshabilitado'; END IF;
 IF has_function_privilege('anon','public.confirmar_version_fabricacion(uuid,bigint,uuid[])','EXECUTE') OR has_function_privilege('authenticated','public.confirmar_version_fabricacion(uuid,bigint,uuid[])','EXECUTE') THEN RAISE EXCEPTION 'Acceso RPC inesperado'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id' AND attnotnull) THEN
  RAISE EXCEPTION 'La columna ya es nullable: revisar aplicación parcial'; END IF;
 IF to_regprocedure('public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)') IS NOT NULL THEN RAISE EXCEPTION 'RPC ya existe'; END IF;
END $preflight$;
ALTER TABLE public.ordenes_fabricacion ALTER COLUMN documento_corto_id DROP NOT NULL;
ALTER TABLE public.ordenes_fabricacion ADD CONSTRAINT ordenes_fabricacion_finalizada_requiere_hoja
 CHECK(estado<>'finalizado' OR documento_corto_id IS NOT NULL);
`;
const sql=header+names.map(n=>defs.get(n)+';\n').join('\n')+link+versionGuard+'\nCOMMIT;\n';
fs.writeFileSync('supabase/proposals/202612150002_fabricacion_independiente_propuesta.sql',sql);
fs.writeFileSync(base+'funciones-originales.sql','-- RESPALDO SOLO DEFINICIONES: no ejecutar sin plan de recuperación.\n'+originals.map(f=>`-- ${f.signature}; owner=${f.owner}; ACL=${f.acl}\n${f.definition};\n`).join('\n'));
console.log(JSON.stringify({proposalLines:sql.split('\n').length,functionsReplaced:originals.length,hasCommit:sql.includes('\nCOMMIT;')}));
