-- RESPALDO SOLO DEFINICIONES: no ejecutar sin plan de recuperación.
-- proteger_orden_documento(); owner=postgres; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.proteger_orden_documento()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id THEN
    RAISE EXCEPTION 'La hoja propietaria de una orden no se cambia';
  END IF;
  RETURN NEW;
END;
$function$
;

-- validar_orden_servicio_fabricacion(); owner=postgres; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.validar_orden_servicio_fabricacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  -- Deja que la FK existente produzca el rechazo por Hoja inexistente.
  IF NOT EXISTS(SELECT 1 FROM public.documentos_cortos d WHERE d.id=NEW.documento_corto_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.documentos_cortos_tipos_servicio s
    WHERE s.documento_corto_id=NEW.documento_corto_id AND s.tipo_servicio='fabricacion_nueva') THEN
    RAISE EXCEPTION 'La Hoja debe incluir fabricacion_nueva';
  END IF;
  RETURN NEW;
END $function$
;

-- guardar_borrador_orden_fabricacion(uuid,bigint,jsonb); owner=postgres; ACL={postgres=X/postgres,service_role=X/postgres}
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
  IF ds<>'en_construccion' OR dc IS NOT NULL OR ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL THEN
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

-- confirmar_version_fabricacion(uuid,bigint,uuid[]); owner=postgres; ACL={postgres=X/postgres,service_role=X/postgres}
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
  SELECT d.estado_trabajo,d.cancelado_en,d.unidad_id
    INTO doc_state,doc_cancelled,unit_id
  FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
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

-- finalizar_orden_fabricacion(uuid); owner=postgres; ACL={postgres=X/postgres,service_role=X/postgres}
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
  SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  IF ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL OR dc IS NOT NULL THEN RAISE EXCEPTION 'Orden no finalizable'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.versiones_fabricacion v WHERE v.orden_fabricacion_id=p_orden) THEN
    RAISE EXCEPTION 'Se requiere al menos una version confirmada';
  END IF;
  UPDATE public.ordenes_fabricacion SET estado='finalizado',actualizado_en=clock_timestamp() WHERE id=p_orden;
END $function$
;

-- cancelar_orden_fabricacion(uuid,text); owner=postgres; ACL={postgres=X/postgres,service_role=X/postgres}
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
  IF ord.cancelado_en IS NOT NULL OR ord.estado='finalizado' OR dc IS NOT NULL THEN RAISE EXCEPTION 'Orden no cancelable'; END IF;
  UPDATE public.ordenes_fabricacion SET motivo_cancelacion=btrim(p_motivo),cancelado_en=clock_timestamp(),
      cancelado_por=actor,actualizado_en=clock_timestamp() WHERE id=p_orden;
END $function$
;
