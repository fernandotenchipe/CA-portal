-- PROPUESTA NO EJECUTADA. Basada en lectura real PostgreSQL 17.12, 2026-12-15.
-- Solo aplicar tras autorización explícita. No habilita confirmación/inicio sin Hoja.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
LOCK TABLE public.documentos_cortos,public.ordenes_fabricacion,public.versiones_fabricacion IN ACCESS EXCLUSIVE MODE;
DO $preflight$ BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Ejecutar con el propietario postgres después de autorización'; END IF;
 IF md5(pg_get_functiondef('public.proteger_orden_documento()'::regprocedure)) <> '8983e2bd80d4b6b4550c88cae1132c83' THEN RAISE EXCEPTION 'Definición cambió: proteger_orden_documento; repetir preflight'; END IF;
 IF md5(pg_get_functiondef('public.validar_orden_servicio_fabricacion()'::regprocedure)) <> 'a46e73d77188df81002006d896bba06b' THEN RAISE EXCEPTION 'Definición cambió: validar_orden_servicio_fabricacion; repetir preflight'; END IF;
 IF md5(pg_get_functiondef('public.guardar_borrador_orden_fabricacion(uuid,bigint,jsonb)'::regprocedure)) <> '2c37f6bd8ee47798d6512e73c6d499b4' THEN RAISE EXCEPTION 'Definición cambió: guardar_borrador_orden_fabricacion; repetir preflight'; END IF;
 IF md5(pg_get_functiondef('public.confirmar_version_fabricacion(uuid,bigint,uuid[])'::regprocedure)) <> 'd3e5049dc8fda5258e564b2a141b242f' THEN RAISE EXCEPTION 'Definición cambió: confirmar_version_fabricacion; repetir preflight'; END IF;
 IF md5(pg_get_functiondef('public.finalizar_orden_fabricacion(uuid)'::regprocedure)) <> '12c0fad1f2bd56c74caf6dfc98e0aabe' THEN RAISE EXCEPTION 'Definición cambió: finalizar_orden_fabricacion; repetir preflight'; END IF;
 IF md5(pg_get_functiondef('public.cancelar_orden_fabricacion(uuid,text)'::regprocedure)) <> 'ae53853d8e2f2295e4d61ee719e3a6b9' THEN RAISE EXCEPTION 'Definición cambió: cancelar_orden_fabricacion; repetir preflight'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_cancelacion_coherente' AND md5(pg_get_constraintdef(oid))='289a23ef8c8c373e500740e8f2de73a9') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_cancelacion_coherente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_cancelado_por_fkey' AND md5(pg_get_constraintdef(oid))='10ce6d6ad4c70409f9a33ee8471dd74e') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_cancelado_por_fkey'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_creado_por_fkey' AND md5(pg_get_constraintdef(oid))='5f2e4ee04121ad27756d23fbc48307ac') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_creado_por_fkey'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_documento_corto_id_fkey' AND md5(pg_get_constraintdef(oid))='598353b8e32cd74b2ab6a6545e4c63f5') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_documento_corto_id_fkey'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_documento_corto_id_key' AND md5(pg_get_constraintdef(oid))='dde1248d5589947bfdf32ca4e0c548f0') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_documento_corto_id_key'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_especificaciones_borrador_check' AND md5(pg_get_constraintdef(oid))='411b0955bdc61633c30ba6f2aedc851f') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_especificaciones_borrador_check'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_estado_check' AND md5(pg_get_constraintdef(oid))='187bd2e7b6dfdbfccf0f1692bc66a764') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_estado_check'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_finalizado_por_fkey' AND md5(pg_get_constraintdef(oid))='cea6bfd3404357192a2d2da093b171e2') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_finalizado_por_fkey'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_folio_digital_key' AND md5(pg_get_constraintdef(oid))='967adf03228027120848c900d6d0d2ed') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_folio_digital_key'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_pkey' AND md5(pg_get_constraintdef(oid))='4c6419b3704337bbfe50f018842a9ad3') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_pkey'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fabricacion_revision_borrador_check' AND md5(pg_get_constraintdef(oid))='04fb3821e0225d46537763809a3fe802') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fabricacion_revision_borrador_check'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fechas_estimadas_coherentes' AND md5(pg_get_constraintdef(oid))='d732c5a4e669d70b7df3582b539933d1') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fechas_estimadas_coherentes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_fechas_reales_coherentes' AND md5(pg_get_constraintdef(oid))='97a1f0d7022129490e2a73a255231dcb') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_fechas_reales_coherentes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.ordenes_fabricacion'::regclass AND conname='ordenes_finalizacion_coherente' AND md5(pg_get_constraintdef(oid))='2c7b352e5548948c7a5bc5fd742b466d') THEN RAISE EXCEPTION 'Restricción distinta: ordenes_finalizacion_coherente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='orden_documento_inmutable' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='7e1f05ac30cc4e6d05d0b4bf96dadbca') THEN RAISE EXCEPTION 'Trigger distinto: orden_documento_inmutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_estado_validar' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='d0544e638857a4b786f09a7e2e6619dc') THEN RAISE EXCEPTION 'Trigger distinto: ordenes_estado_validar'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_fabricacion_auditoria' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='a694d576480bca37c785ffee0933a4e4') THEN RAISE EXCEPTION 'Trigger distinto: ordenes_fabricacion_auditoria'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_fabricacion_cancelacion_motivo' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='d6d17755f7f74109b7384843eb6dbdc7') THEN RAISE EXCEPTION 'Trigger distinto: ordenes_fabricacion_cancelacion_motivo'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_fabricacion_servicio_validar' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='2f7516e9f668c7e969952ba5ba96448b') THEN RAISE EXCEPTION 'Trigger distinto: ordenes_fabricacion_servicio_validar'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_no_delete' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='4bcea4d4fb2118c020df77affba5be8b') THEN RAISE EXCEPTION 'Trigger distinto: ordenes_no_delete'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.versiones_fabricacion'::regclass AND tgname='versiones_fabricacion_auditoria' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='ed43e60c8dc11d41ebae4be436cad6d2') THEN RAISE EXCEPTION 'Trigger distinto: versiones_fabricacion_auditoria'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.versiones_fabricacion'::regclass AND tgname='versiones_fabricacion_inmutables' AND tgenabled='O' AND md5(pg_get_triggerdef(oid))='ece24ecf7f5ba675bb1f25030b3d356e') THEN RAISE EXCEPTION 'Trigger distinto: versiones_fabricacion_inmutables'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid IN ('public.ordenes_fabricacion'::regclass,'public.versiones_fabricacion'::regclass) AND NOT relrowsecurity) THEN RAISE EXCEPTION 'RLS deshabilitado'; END IF;
 IF has_function_privilege('anon','public.confirmar_version_fabricacion(uuid,bigint,uuid[])','EXECUTE') OR has_function_privilege('authenticated','public.confirmar_version_fabricacion(uuid,bigint,uuid[])','EXECUTE') THEN RAISE EXCEPTION 'Acceso RPC inesperado'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.ordenes_fabricacion'::regclass AND attname='documento_corto_id' AND attnotnull) THEN
  RAISE EXCEPTION 'La columna ya es nullable: revisar aplicación parcial'; END IF;
 IF to_regprocedure('public.vincular_hoja_orden_fabricacion(uuid,uuid,bigint)') IS NOT NULL THEN RAISE EXCEPTION 'RPC ya existe'; END IF;
END $preflight$;
ALTER TABLE public.ordenes_fabricacion ALTER COLUMN documento_corto_id DROP NOT NULL;
ALTER TABLE public.ordenes_fabricacion ADD CONSTRAINT ordenes_fabricacion_finalizada_requiere_hoja
 CHECK(estado<>'finalizado' OR documento_corto_id IS NOT NULL);
CREATE OR REPLACE FUNCTION public.proteger_orden_documento()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE ds text; dc timestamptz; actor uuid;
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
END;
$function$
;

CREATE OR REPLACE FUNCTION public.validar_orden_servicio_fabricacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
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
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guardar_borrador_orden_fabricacion(p_orden uuid, p_revision_esperada bigint, p_borrador jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE doc uuid; ord public.ordenes_fabricacion%ROWTYPE; ds text; dc timestamptz;
BEGIN
  SELECT o.documento_corto_id INTO doc FROM public.ordenes_fabricacion o WHERE o.id=p_orden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF ord.documento_corto_id IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'La vinculación cambió; recargue la Orden' USING ERRCODE='40001';
  END IF;
  IF (doc IS NOT NULL AND ds IS DISTINCT FROM 'en_construccion') OR dc IS NOT NULL OR ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL THEN
    RAISE EXCEPTION 'La orden no admite cambios de borrador';
  END IF;
  IF ord.revision_borrador<>p_revision_esperada THEN RAISE EXCEPTION 'Revision obsoleta' USING ERRCODE='40001'; END IF;
  PERFORM public.validar_especificaciones_plataforma(p_borrador,false);
  UPDATE public.ordenes_fabricacion SET especificaciones_borrador=p_borrador,
      revision_borrador=revision_borrador+1, actualizado_en=clock_timestamp() WHERE id=p_orden
    RETURNING revision_borrador INTO ord.revision_borrador;
  RETURN ord.revision_borrador;
END $function$
;

CREATE OR REPLACE FUNCTION public.confirmar_version_fabricacion(p_orden uuid, p_revision bigint, p_archivos uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE doc uuid; unit_id uuid; ord public.ordenes_fabricacion%ROWTYPE;
        doc_state text; doc_cancelled timestamptz; actor uuid; existing uuid;
        latest public.versiones_fabricacion%ROWTYPE; spec jsonb; ctx jsonb;
        work_scope jsonb; new_id uuid; file_id uuid; file_order uuid;
        file_deleted timestamptz; expected_ids uuid[]; existing_ids uuid[];
        accepted_revision uuid;
BEGIN
  SELECT ctx.usuario_id INTO actor FROM public.validar_contexto_actor() ctx
  WHERE ctx.tipo_actor='usuario';
  IF actor IS NULL THEN RAISE EXCEPTION 'Confirmar versión requiere actor usuario'; END IF;
  SELECT o.documento_corto_id INTO doc FROM public.ordenes_fabricacion o WHERE o.id=p_orden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF doc IS NULL THEN RAISE EXCEPTION 'Confirmación sin Hoja pendiente de definición comercial; vincule una Hoja para confirmar'; END IF;
  SELECT d.estado_trabajo,d.cancelado_en,d.unidad_id
    INTO doc_state,doc_cancelled,unit_id
  FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF ord.documento_corto_id IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'La vinculación cambió; recargue la Orden' USING ERRCODE='40001';
  END IF;
  expected_ids := coalesce(
    (SELECT array_agg(x ORDER BY x) FROM unnest(coalesce(p_archivos,'{}'::uuid[])) x),
    '{}'::uuid[]
  );
  IF cardinality(coalesce(p_archivos,'{}'::uuid[])) <>
     (SELECT count(DISTINCT x) FROM unnest(coalesce(p_archivos,'{}'::uuid[])) x) THEN
    RAISE EXCEPTION 'Lista de archivos duplicada';
  END IF;
  IF doc_state<>'en_construccion' OR doc_cancelled IS NOT NULL
     OR ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL THEN
    RAISE EXCEPTION 'Orden u Hoja no admite confirmar';
  END IF;
  IF ord.revision_borrador<>p_revision THEN
    RAISE EXCEPTION 'Revisión obsoleta' USING ERRCODE='40001';
  END IF;
  PERFORM public.validar_especificaciones_plataforma(ord.especificaciones_borrador,true);
  spec := public.normalizar_especificaciones_plataforma(ord.especificaciones_borrador);

  FOR accepted_revision IN
    SELECT a.revision_id FROM public.cotizacion_aceptaciones a
    JOIN public.cotizacion_revisiones r ON r.id=a.revision_id
      AND r.cotizacion_id=a.cotizacion_id AND r.estado='ACEPTADA'
    WHERE a.documento_corto_id=doc ORDER BY a.aceptada_en,a.id
  LOOP
    PERFORM public.cotizacion_validar_compatibilidad_unidad(accepted_revision,unit_id);
  END LOOP;
  work_scope := public.snapshot_trabajos_autorizados_orden_fabricacion(p_orden);
  ctx := public.snapshot_contexto_orden_fabricacion(p_orden)
       || jsonb_build_object(
         'trabajos_autorizados',work_scope->'autorizados',
         'trabajos_retirados',work_scope->'retirados',
         'alcance_cotizado',work_scope
       );

  SELECT c.version_fabricacion_id INTO existing FROM public.confirmaciones_fabricacion c
  WHERE c.orden_fabricacion_id=p_orden AND c.revision_borrador=p_revision;
  IF FOUND THEN
    SELECT coalesce(array_agg(a.archivo_id ORDER BY a.archivo_id),'{}'::uuid[])
      INTO existing_ids FROM public.versiones_fabricacion_archivos a
    WHERE a.version_fabricacion_id=existing;
    SELECT * INTO latest FROM public.versiones_fabricacion v WHERE v.id=existing;
    IF existing_ids<>expected_ids THEN
      RAISE EXCEPTION 'Reintento no idempotente: adjuntos distintos';
    END IF;
    IF (coalesce(latest.contexto_snapshot,'{}'::jsonb) ? 'alcance_cotizado'
        AND latest.contexto_snapshot->'alcance_cotizado' IS DISTINCT FROM work_scope)
       OR (NOT (coalesce(latest.contexto_snapshot,'{}'::jsonb) ? 'alcance_cotizado')
        AND (jsonb_array_length(work_scope->'autorizados')>0
          OR jsonb_array_length(work_scope->'retirados')>0)) THEN
      RAISE EXCEPTION 'Cambió el alcance autorizado; actualice la revisión antes de confirmar';
    END IF;
    RETURN existing;
  END IF;

  SELECT * INTO latest FROM public.versiones_fabricacion v
  WHERE v.orden_fabricacion_id=p_orden ORDER BY v.numero_version DESC LIMIT 1;
  IF FOUND AND latest.especificaciones=spec
     AND ((coalesce(latest.contexto_snapshot,'{}'::jsonb) ? 'alcance_cotizado'
           AND latest.contexto_snapshot->'alcance_cotizado' IS NOT DISTINCT FROM work_scope)
       OR (NOT (coalesce(latest.contexto_snapshot,'{}'::jsonb) ? 'alcance_cotizado')
           AND jsonb_array_length(work_scope->'autorizados')=0
           AND jsonb_array_length(work_scope->'retirados')=0)) THEN
    SELECT coalesce(array_agg(a.archivo_id ORDER BY a.archivo_id),'{}'::uuid[])
      INTO existing_ids FROM public.versiones_fabricacion_archivos a
    WHERE a.version_fabricacion_id=latest.id;
    IF existing_ids=expected_ids THEN
      INSERT INTO public.confirmaciones_fabricacion(
        orden_fabricacion_id,revision_borrador,version_fabricacion_id,actor_id
      ) VALUES(p_orden,p_revision,latest.id,actor);
      RETURN latest.id;
    END IF;
  END IF;
  INSERT INTO public.versiones_fabricacion(
    orden_fabricacion_id,numero_version,version_esquema,especificaciones,
    creada_por,revision_borrador,contexto_snapshot
  )
  SELECT p_orden,coalesce(max(numero_version),0)+1,1,spec,actor,p_revision,ctx
  FROM public.versiones_fabricacion WHERE orden_fabricacion_id=p_orden
  RETURNING id INTO new_id;
  FOREACH file_id IN ARRAY coalesce(p_archivos,'{}'::uuid[]) LOOP
    SELECT f.orden_fabricacion_id,f.eliminada_en INTO file_order,file_deleted
    FROM public.ordenes_fabricacion_archivos f WHERE f.id=file_id FOR SHARE;
    IF NOT FOUND OR file_order<>p_orden OR file_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'Evidencia inexistente, eliminada o de otra orden';
    END IF;
    INSERT INTO public.versiones_fabricacion_archivos(
      version_fabricacion_id,orden_fabricacion_id,archivo_id
    ) VALUES(new_id,p_orden,file_id);
  END LOOP;
  INSERT INTO public.confirmaciones_fabricacion(
    orden_fabricacion_id,revision_borrador,version_fabricacion_id,actor_id
  ) VALUES(p_orden,p_revision,new_id,actor);
  RETURN new_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public.finalizar_orden_fabricacion(p_orden uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE doc uuid; ds text; dc timestamptz; ord public.ordenes_fabricacion%ROWTYPE; actor uuid;
BEGIN
  SELECT ctx.usuario_id INTO actor FROM public.validar_contexto_actor() ctx WHERE ctx.tipo_actor='usuario';
  IF actor IS NULL THEN RAISE EXCEPTION 'Finalizar requiere actor usuario'; END IF;
  SELECT o.documento_corto_id INTO doc FROM public.ordenes_fabricacion o WHERE o.id=p_orden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF doc IS NULL THEN RAISE EXCEPTION 'Debe vincular una Hoja de Ingreso antes de finalizar'; END IF;
  SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF ord.documento_corto_id IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'La vinculación cambió; recargue la Orden' USING ERRCODE='40001';
  END IF;
  IF ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL OR dc IS NOT NULL THEN RAISE EXCEPTION 'Orden no finalizable'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.versiones_fabricacion v WHERE v.orden_fabricacion_id=p_orden) THEN
    RAISE EXCEPTION 'Se requiere al menos una version confirmada';
  END IF;
  UPDATE public.ordenes_fabricacion SET estado='finalizado',actualizado_en=clock_timestamp() WHERE id=p_orden;
END $function$
;

CREATE OR REPLACE FUNCTION public.cancelar_orden_fabricacion(p_orden uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE doc uuid; ds text; dc timestamptz; ord public.ordenes_fabricacion%ROWTYPE; actor uuid;
BEGIN
  SELECT ctx.usuario_id INTO actor FROM public.validar_contexto_actor() ctx WHERE ctx.tipo_actor='usuario';
  IF actor IS NULL OR btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'Cancelacion requiere actor y motivo'; END IF;
  SELECT o.documento_corto_id INTO doc FROM public.ordenes_fabricacion o WHERE o.id=p_orden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  IF ord.documento_corto_id IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'La vinculación cambió; recargue la Orden' USING ERRCODE='40001';
  END IF;
  IF ord.cancelado_en IS NOT NULL OR ord.estado='finalizado' OR dc IS NOT NULL THEN RAISE EXCEPTION 'Orden no cancelable'; END IF;
  UPDATE public.ordenes_fabricacion SET motivo_cancelacion=btrim(p_motivo),cancelado_en=clock_timestamp(),
      cancelado_por=actor,actualizado_en=clock_timestamp() WHERE id=p_orden;
END $function$
;
CREATE FUNCTION public.vincular_hoja_orden_fabricacion(p_orden uuid,p_documento uuid,p_revision_esperada bigint)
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
-- Cautela transitoria: no habilita la decisión comercial pendiente.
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

COMMIT;
