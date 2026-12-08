-- PROPUESTA NO EJECUTADA EN SUPABASE. Aplicar solo tras revisión y aprobación.
-- Fase 8.8.3.2: persistencia, reserva concurrente, recuperación y auditoría operativa.
-- No altera reportes_diarios, datos de fabricación ni migraciones históricas.
-- La entrega externa queda deshabilitada hasta elegir proveedor/configuración.

BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 170000 THEN
    RAISE EXCEPTION 'El resumen diario requiere PostgreSQL 17 o posterior';
  END IF;
  IF to_regclass('public.ordenes_fabricacion') IS NULL
     OR to_regclass('public.versiones_fabricacion') IS NULL
     OR to_regclass('public.confirmaciones_fabricacion') IS NULL
     OR to_regclass('public.usuarios') IS NULL THEN
    RAISE EXCEPTION 'Faltan dependencias de fabricación esperadas; no aplicar';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN (
      'notificaciones_fabricacion_lotes','notificaciones_fabricacion_lote_versiones',
      'notificaciones_fabricacion_intentos','notificaciones_fabricacion_eventos'
    )
  ) OR to_regprocedure('public.reservar_siguiente_lote_notificacion_fabricacion(date,timestamptz,uuid,integer,integer,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Ya existe un objeto propuesto; revisar esquema y no repetir la aplicación';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid='public.versiones_fabricacion'::regclass
      AND attname='contexto_snapshot' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'El esquema no incluye snapshots de contexto de fabricación';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid='public.versiones_fabricacion'::regclass
      AND attname IN ('orden_fabricacion_id','numero_version','creada_en','creada_por','especificaciones')
      AND NOT attisdropped GROUP BY attrelid HAVING count(*)=5
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid='public.confirmaciones_fabricacion'::regclass
      AND attname='version_fabricacion_id' AND NOT attisdropped
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid='public.usuarios'::regclass
      AND attname IN ('id','nombre') AND NOT attisdropped GROUP BY attrelid HAVING count(*)=2
  ) THEN
    RAISE EXCEPTION 'Faltan columnas requeridas para versiones, confirmaciones y responsables';
  END IF;
END;
$$;

CREATE TABLE public.notificaciones_fabricacion_lotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha_corte_local date NOT NULL UNIQUE,
  periodo_desde timestamptz NOT NULL,
  periodo_hasta timestamptz NOT NULL,
  elegible_desde timestamptz NOT NULL,
  zona_horaria text NOT NULL DEFAULT 'America/Monterrey'
    CHECK (zona_horaria='America/Monterrey'),
  hora_corte time NOT NULL DEFAULT time '19:00'
    CHECK (hora_corte=time '19:00'),
  clave_idempotencia uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  max_intentos integer NOT NULL CHECK (max_intentos BETWEEN 1 AND 20),
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente','procesando','enviado','sin_cambios','fallido','resultado_incierto')),
  lease_id uuid,
  lease_hasta timestamptz,
  proximo_intento_en timestamptz,
  total_ordenes integer NOT NULL DEFAULT 0 CHECK (total_ordenes>=0),
  total_versiones integer NOT NULL DEFAULT 0 CHECK (total_versiones>=0),
  total_modificaciones integer NOT NULL DEFAULT 0 CHECK (total_modificaciones>=0),
  creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  completado_en timestamptz,
  CONSTRAINT notificaciones_fabricacion_periodo_valido CHECK (
    periodo_hasta > periodo_desde
    AND periodo_desde = (((fecha_corte_local-1)::timestamp + time '19:00') AT TIME ZONE 'America/Monterrey')
    AND periodo_hasta = ((fecha_corte_local::timestamp + time '19:00') AT TIME ZONE 'America/Monterrey')
    AND elegible_desde < periodo_hasta
  ),
  CONSTRAINT notificaciones_fabricacion_lease_coherente CHECK (
    (estado='procesando' AND lease_id IS NOT NULL AND lease_hasta IS NOT NULL)
    OR (estado<>'procesando' AND lease_id IS NULL AND lease_hasta IS NULL)
  ),
  CONSTRAINT notificaciones_fabricacion_final_coherente CHECK (
    (estado IN ('enviado','sin_cambios')) = (completado_en IS NOT NULL)
  ),
  CONSTRAINT notificaciones_fabricacion_vacio_coherente CHECK (
    estado<>'sin_cambios' OR (total_ordenes=0 AND total_versiones=0 AND total_modificaciones=0)
  )
);

CREATE TABLE public.notificaciones_fabricacion_lote_versiones (
  lote_id uuid NOT NULL REFERENCES public.notificaciones_fabricacion_lotes(id) ON DELETE RESTRICT,
  version_fabricacion_id uuid NOT NULL REFERENCES public.versiones_fabricacion(id) ON DELETE RESTRICT,
  asignada_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(lote_id,version_fabricacion_id),
  CONSTRAINT notificaciones_fabricacion_version_un_solo_lote UNIQUE(version_fabricacion_id)
);

CREATE TABLE public.notificaciones_fabricacion_intentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lote_id uuid NOT NULL REFERENCES public.notificaciones_fabricacion_lotes(id) ON DELETE RESTRICT,
  numero_intento integer NOT NULL CHECK (numero_intento>0),
  estado text NOT NULL DEFAULT 'iniciado'
    CHECK (estado IN ('iniciado','enviado','fallido','resultado_incierto')),
  iniciado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  terminado_en timestamptz,
  clave_idempotencia uuid NOT NULL,
  identificador_proveedor text,
  codigo_error text,
  UNIQUE(lote_id,numero_intento),
  CONSTRAINT notificaciones_fabricacion_intento_idempotencia_fk
    FOREIGN KEY(clave_idempotencia) REFERENCES public.notificaciones_fabricacion_lotes(clave_idempotencia) ON DELETE RESTRICT,
  CONSTRAINT notificaciones_fabricacion_intento_resultado CHECK (
    (estado='iniciado' AND terminado_en IS NULL)
    OR (estado<>'iniciado' AND terminado_en IS NOT NULL)
  ),
  CONSTRAINT notificaciones_fabricacion_intento_codigo_seguro CHECK (
    codigo_error IS NULL OR codigo_error ~ '^[A-Za-z0-9_.:-]{1,100}$'
  )
);

CREATE TABLE public.notificaciones_fabricacion_eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lote_id uuid NOT NULL REFERENCES public.notificaciones_fabricacion_lotes(id) ON DELETE RESTRICT,
  intento_id uuid REFERENCES public.notificaciones_fabricacion_intentos(id) ON DELETE RESTRICT,
  tipo_evento text NOT NULL CHECK (tipo_evento IN (
    'lote_creado','lote_reservado','lote_sin_cambios','lease_recuperado',
    'envio_iniciado','envio_aceptado','envio_rechazado','resultado_incierto',
    'resultado_reconciliado','resumen_calculado'
  )),
  actor_tipo text NOT NULL DEFAULT 'sistema' CHECK(actor_tipo='sistema'),
  referencia_worker text CHECK (referencia_worker IS NULL OR length(referencia_worker)<=100),
  detalle jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(detalle)='object'),
  registrado_en timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX notificaciones_fabricacion_lote_estado_idx
  ON public.notificaciones_fabricacion_lotes(estado,proximo_intento_en,periodo_hasta);
CREATE INDEX notificaciones_fabricacion_lote_version_lote_idx
  ON public.notificaciones_fabricacion_lote_versiones(lote_id,asignada_en);
CREATE INDEX notificaciones_fabricacion_intento_lote_idx
  ON public.notificaciones_fabricacion_intentos(lote_id,numero_intento DESC);
CREATE INDEX notificaciones_fabricacion_evento_lote_idx
  ON public.notificaciones_fabricacion_eventos(lote_id,registrado_en,id);
CREATE INDEX versiones_fabricacion_resumen_diario_idx
  ON public.versiones_fabricacion(creada_en,orden_fabricacion_id,numero_version)
  WHERE numero_version>=2;

CREATE FUNCTION public.proteger_notificacion_fabricacion_lote()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'El historial de notificaciones de fabricación no se elimina'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.fecha_corte_local IS DISTINCT FROM OLD.fecha_corte_local
     OR NEW.periodo_desde IS DISTINCT FROM OLD.periodo_desde OR NEW.periodo_hasta IS DISTINCT FROM OLD.periodo_hasta
     OR NEW.elegible_desde IS DISTINCT FROM OLD.elegible_desde OR NEW.zona_horaria IS DISTINCT FROM OLD.zona_horaria
     OR NEW.hora_corte IS DISTINCT FROM OLD.hora_corte OR NEW.clave_idempotencia IS DISTINCT FROM OLD.clave_idempotencia
     OR NEW.max_intentos IS DISTINCT FROM OLD.max_intentos OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
    RAISE EXCEPTION 'La identidad, elegibilidad y ventana del lote son inmutables';
  END IF;
  IF OLD.estado IN ('enviado','sin_cambios') THEN RAISE EXCEPTION 'El lote completado es inmutable'; END IF;
  IF NOT ((OLD.estado='pendiente' AND NEW.estado IN ('pendiente','procesando','sin_cambios'))
        OR (OLD.estado='procesando' AND NEW.estado IN ('procesando','pendiente','enviado','sin_cambios','fallido','resultado_incierto'))
       OR (OLD.estado='fallido' AND NEW.estado IN ('fallido','procesando','resultado_incierto'))
       OR (OLD.estado='resultado_incierto' AND NEW.estado IN ('resultado_incierto','enviado','fallido')))
  THEN RAISE EXCEPTION 'Transición de lote no permitida'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notificaciones_fabricacion_lotes_proteger
  BEFORE UPDATE OR DELETE ON public.notificaciones_fabricacion_lotes
  FOR EACH ROW EXECUTE FUNCTION public.proteger_notificacion_fabricacion_lote();

CREATE FUNCTION public.validar_notificacion_fabricacion_version()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE lote_estado text; version_numero integer;
BEGIN
  SELECT estado INTO lote_estado FROM public.notificaciones_fabricacion_lotes WHERE id=NEW.lote_id FOR UPDATE;
  IF lote_estado IS DISTINCT FROM 'procesando' THEN
    RAISE EXCEPTION 'Solo se agregan versiones a un lote reservado';
  END IF;
  SELECT numero_version INTO version_numero FROM public.versiones_fabricacion WHERE id=NEW.version_fabricacion_id;
  IF version_numero IS NULL OR version_numero<2 OR NOT EXISTS (
    SELECT 1 FROM public.confirmaciones_fabricacion c WHERE c.version_fabricacion_id=NEW.version_fabricacion_id
  ) THEN
    RAISE EXCEPTION 'Solo versiones V2+ confirmadas se pueden asignar al resumen';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notificaciones_fabricacion_version_validar
  BEFORE INSERT ON public.notificaciones_fabricacion_lote_versiones
  FOR EACH ROW EXECUTE FUNCTION public.validar_notificacion_fabricacion_version();

CREATE FUNCTION public.proteger_notificacion_fabricacion_version()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'Las versiones asignadas a un lote son inmutables'; END $$;
CREATE TRIGGER notificaciones_fabricacion_versiones_proteger
  BEFORE UPDATE OR DELETE ON public.notificaciones_fabricacion_lote_versiones
  FOR EACH ROW EXECUTE FUNCTION public.proteger_notificacion_fabricacion_version();

CREATE FUNCTION public.proteger_notificacion_fabricacion_intento()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Los intentos de envío no se eliminan'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.lote_id IS DISTINCT FROM OLD.lote_id
     OR NEW.numero_intento IS DISTINCT FROM OLD.numero_intento OR NEW.iniciado_en IS DISTINCT FROM OLD.iniciado_en
     OR NEW.clave_idempotencia IS DISTINCT FROM OLD.clave_idempotencia THEN
    RAISE EXCEPTION 'La identidad del intento es inmutable';
  END IF;
  IF OLD.estado<>'iniciado' OR NEW.estado NOT IN ('enviado','fallido','resultado_incierto') THEN
    RAISE EXCEPTION 'Un resultado de intento finalizado es inmutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notificaciones_fabricacion_intentos_proteger
  BEFORE UPDATE OR DELETE ON public.notificaciones_fabricacion_intentos
  FOR EACH ROW EXECUTE FUNCTION public.proteger_notificacion_fabricacion_intento();

CREATE FUNCTION public.proteger_notificacion_fabricacion_evento()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'El registro operativo de notificaciones es append-only'; END $$;
CREATE TRIGGER notificaciones_fabricacion_eventos_proteger
  BEFORE UPDATE OR DELETE ON public.notificaciones_fabricacion_eventos
  FOR EACH ROW EXECUTE FUNCTION public.proteger_notificacion_fabricacion_evento();

CREATE FUNCTION public.registrar_evento_notificacion_fabricacion(
  p_lote uuid,p_intento uuid,p_tipo text,p_worker text,p_detalle jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.notificaciones_fabricacion_eventos(lote_id,intento_id,tipo_evento,referencia_worker,detalle)
  VALUES(p_lote,p_intento,p_tipo,nullif(btrim(p_worker),''),coalesce(p_detalle,'{}'::jsonb));
END $$;

CREATE FUNCTION public.notificar_creacion_lote_fabricacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.registrar_evento_notificacion_fabricacion(NEW.id,NULL,'lote_creado',NULL,
    jsonb_build_object('fecha_corte_local',NEW.fecha_corte_local,'elegible_desde',NEW.elegible_desde));
  RETURN NEW;
END $$;
CREATE TRIGGER notificaciones_fabricacion_lote_auditar_creacion
  AFTER INSERT ON public.notificaciones_fabricacion_lotes
  FOR EACH ROW EXECUTE FUNCTION public.notificar_creacion_lote_fabricacion();

CREATE FUNCTION public.reservar_siguiente_lote_notificacion_fabricacion(
  p_fecha_hasta date,p_elegible_desde timestamptz,p_lease_id uuid,
  p_lease_segundos integer,p_max_intentos integer,p_worker text
) RETURNS TABLE(
  lote_id uuid,fecha_corte_local date,estado text,reservado boolean,clave_idempotencia uuid,
  periodo_desde timestamptz,periodo_hasta timestamptz,total_ordenes integer,total_versiones integer
) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE
  v_now timestamptz:=clock_timestamp(); v_local timestamp; v_first date; v_date date;
  v_from timestamptz; v_until timestamptz; v_batch public.notificaciones_fabricacion_lotes%ROWTYPE;
  v_attempt public.notificaciones_fabricacion_intentos%ROWTYPE; v_attempt_count integer; v_versions integer; v_orders integer;
BEGIN
  IF p_fecha_hasta IS NULL OR p_elegible_desde IS NULL OR p_lease_id IS NULL
     OR p_lease_segundos NOT BETWEEN 10 AND 3600 OR p_max_intentos NOT BETWEEN 1 AND 20
     OR length(coalesce(p_worker,''))>100 THEN RAISE EXCEPTION 'Parámetros de reserva inválidos'; END IF;
  v_until:=(p_fecha_hasta::timestamp+time '19:00') AT TIME ZONE 'America/Monterrey';
  IF v_until>v_now THEN RAISE EXCEPTION 'El corte solicitado todavía no ocurre'; END IF;
  v_local:=p_elegible_desde AT TIME ZONE 'America/Monterrey';
  v_first:=v_local::date;
  IF v_local::time>=time '19:00' THEN v_first:=v_first+1; END IF;
  IF v_first>p_fecha_hasta THEN RETURN; END IF;

  -- Un único coordinador genera fechas faltantes y toma el lote más antiguo.
  PERFORM pg_advisory_xact_lock(8832000,20261207);
  FOR v_date IN SELECT g::date FROM generate_series(v_first::timestamp,p_fecha_hasta::timestamp,interval '1 day') g LOOP
    v_from:=(((v_date-1)::timestamp+time '19:00') AT TIME ZONE 'America/Monterrey');
    v_until:=((v_date::timestamp+time '19:00') AT TIME ZONE 'America/Monterrey');
    IF v_until<=v_now THEN
      INSERT INTO public.notificaciones_fabricacion_lotes(
        fecha_corte_local,periodo_desde,periodo_hasta,elegible_desde,max_intentos
      ) VALUES(v_date,v_from,v_until,p_elegible_desde,p_max_intentos)
      ON CONFLICT ON CONSTRAINT notificaciones_fabricacion_lotes_fecha_corte_local_key DO NOTHING;
    END IF;
  END LOOP;

  SELECT l.* INTO v_batch FROM public.notificaciones_fabricacion_lotes l
   WHERE l.periodo_hasta<=v_now AND l.estado NOT IN ('enviado','sin_cambios')
   ORDER BY l.fecha_corte_local LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_batch.estado='resultado_incierto' THEN
    lote_id:=v_batch.id; fecha_corte_local:=v_batch.fecha_corte_local; estado:=v_batch.estado;
    reservado:=false; clave_idempotencia:=v_batch.clave_idempotencia;
    periodo_desde:=v_batch.periodo_desde; periodo_hasta:=v_batch.periodo_hasta;
    total_ordenes:=v_batch.total_ordenes; total_versiones:=v_batch.total_versiones; RETURN NEXT; RETURN;
  END IF;
  IF v_batch.estado='procesando' AND v_batch.lease_hasta>v_now THEN
    lote_id:=v_batch.id; fecha_corte_local:=v_batch.fecha_corte_local; estado:=v_batch.estado;
    reservado:=false; clave_idempotencia:=v_batch.clave_idempotencia;
    periodo_desde:=v_batch.periodo_desde; periodo_hasta:=v_batch.periodo_hasta;
    total_ordenes:=v_batch.total_ordenes; total_versiones:=v_batch.total_versiones; RETURN NEXT; RETURN;
  ELSIF v_batch.estado='procesando' THEN
    SELECT a.* INTO v_attempt FROM public.notificaciones_fabricacion_intentos a
      WHERE a.lote_id=v_batch.id AND a.estado='iniciado' ORDER BY a.numero_intento DESC LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      UPDATE public.notificaciones_fabricacion_intentos SET estado='resultado_incierto',terminado_en=v_now,
        codigo_error='lease_expired_unknown' WHERE id=v_attempt.id;
      UPDATE public.notificaciones_fabricacion_lotes SET estado='resultado_incierto',lease_id=NULL,
        lease_hasta=NULL,proximo_intento_en=NULL WHERE id=v_batch.id RETURNING * INTO v_batch;
      PERFORM public.registrar_evento_notificacion_fabricacion(v_batch.id,v_attempt.id,'resultado_incierto',p_worker,
        jsonb_build_object('reason','lease_expired_after_attempt_started'));
      lote_id:=v_batch.id; fecha_corte_local:=v_batch.fecha_corte_local; estado:=v_batch.estado;
      reservado:=false; clave_idempotencia:=v_batch.clave_idempotencia;
      periodo_desde:=v_batch.periodo_desde; periodo_hasta:=v_batch.periodo_hasta;
      total_ordenes:=v_batch.total_ordenes; total_versiones:=v_batch.total_versiones; RETURN NEXT; RETURN;
    END IF;
    UPDATE public.notificaciones_fabricacion_lotes SET estado='pendiente',lease_id=NULL,lease_hasta=NULL
      WHERE id=v_batch.id RETURNING * INTO v_batch;
    PERFORM public.registrar_evento_notificacion_fabricacion(v_batch.id,NULL,'lease_recuperado',p_worker,
      jsonb_build_object('reason','lease_expired_before_attempt'));
  END IF;

  SELECT count(*)::integer INTO v_attempt_count FROM public.notificaciones_fabricacion_intentos a WHERE a.lote_id=v_batch.id;
  IF v_batch.estado='fallido' AND (v_attempt_count>=v_batch.max_intentos
      OR coalesce(v_batch.proximo_intento_en,'-infinity'::timestamptz)>v_now) THEN
    lote_id:=v_batch.id; fecha_corte_local:=v_batch.fecha_corte_local; estado:=v_batch.estado;
    reservado:=false; clave_idempotencia:=v_batch.clave_idempotencia;
    periodo_desde:=v_batch.periodo_desde; periodo_hasta:=v_batch.periodo_hasta;
    total_ordenes:=v_batch.total_ordenes; total_versiones:=v_batch.total_versiones; RETURN NEXT; RETURN;
  END IF;

  UPDATE public.notificaciones_fabricacion_lotes SET estado='procesando',lease_id=p_lease_id,
    lease_hasta=v_now+make_interval(secs=>p_lease_segundos),proximo_intento_en=NULL
    WHERE id=v_batch.id RETURNING * INTO v_batch;

  INSERT INTO public.notificaciones_fabricacion_lote_versiones(lote_id,version_fabricacion_id)
    SELECT v_batch.id,v.id FROM public.versiones_fabricacion v
     WHERE v.numero_version>=2 AND v.creada_en>=v_batch.elegible_desde AND v.creada_en<v_batch.periodo_hasta
       AND EXISTS(SELECT 1 FROM public.confirmaciones_fabricacion c WHERE c.version_fabricacion_id=v.id)
       AND NOT EXISTS(SELECT 1 FROM public.notificaciones_fabricacion_lote_versiones lv WHERE lv.version_fabricacion_id=v.id)
     ORDER BY v.creada_en,v.orden_fabricacion_id,v.numero_version
    ON CONFLICT(version_fabricacion_id) DO NOTHING;
  SELECT count(*)::integer,count(DISTINCT v.orden_fabricacion_id)::integer INTO v_versions,v_orders
    FROM public.notificaciones_fabricacion_lote_versiones lv
    JOIN public.versiones_fabricacion v ON v.id=lv.version_fabricacion_id WHERE lv.lote_id=v_batch.id;

  IF v_versions=0 THEN
    UPDATE public.notificaciones_fabricacion_lotes SET estado='sin_cambios',lease_id=NULL,lease_hasta=NULL,
      total_ordenes=0,total_versiones=0,total_modificaciones=0,completado_en=v_now
      WHERE id=v_batch.id RETURNING * INTO v_batch;
    PERFORM public.registrar_evento_notificacion_fabricacion(v_batch.id,NULL,'lote_sin_cambios',p_worker,'{}'::jsonb);
    reservado:=false;
  ELSE
    UPDATE public.notificaciones_fabricacion_lotes SET total_ordenes=v_orders,total_versiones=v_versions
      WHERE id=v_batch.id RETURNING * INTO v_batch;
    PERFORM public.registrar_evento_notificacion_fabricacion(v_batch.id,NULL,'lote_reservado',p_worker,
      jsonb_build_object('total_ordenes',v_orders,'total_versiones',v_versions));
    reservado:=true;
  END IF;
  lote_id:=v_batch.id; fecha_corte_local:=v_batch.fecha_corte_local; estado:=v_batch.estado;
  clave_idempotencia:=v_batch.clave_idempotencia; periodo_desde:=v_batch.periodo_desde;
  periodo_hasta:=v_batch.periodo_hasta; total_ordenes:=v_batch.total_ordenes; total_versiones:=v_batch.total_versiones;
  RETURN NEXT;
END $$;

CREATE FUNCTION public.registrar_resumen_lote_notificacion_fabricacion(
  p_lote uuid,p_lease_id uuid,p_total_ordenes integer,p_total_versiones integer,p_total_modificaciones integer,p_worker text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE v_total integer; v_orders integer; v_batch public.notificaciones_fabricacion_lotes%ROWTYPE;
BEGIN
  SELECT * INTO v_batch FROM public.notificaciones_fabricacion_lotes WHERE id=p_lote FOR UPDATE;
  IF NOT FOUND OR v_batch.estado<>'procesando' OR v_batch.lease_id IS DISTINCT FROM p_lease_id
     OR v_batch.lease_hasta<=clock_timestamp() THEN RAISE EXCEPTION 'El lote ya no pertenece a este worker'; END IF;
  IF p_total_ordenes<0 OR p_total_versiones<1 OR p_total_modificaciones<0 THEN RAISE EXCEPTION 'Conteos inválidos'; END IF;
  SELECT count(*)::integer,count(DISTINCT v.orden_fabricacion_id)::integer INTO v_total,v_orders
    FROM public.notificaciones_fabricacion_lote_versiones lv
    JOIN public.versiones_fabricacion v ON v.id=lv.version_fabricacion_id WHERE lv.lote_id=p_lote;
  IF v_total<>p_total_versiones OR v_orders<>p_total_ordenes THEN RAISE EXCEPTION 'El resumen no coincide con las versiones reservadas'; END IF;
  UPDATE public.notificaciones_fabricacion_lotes SET total_ordenes=p_total_ordenes,
    total_versiones=p_total_versiones,total_modificaciones=p_total_modificaciones WHERE id=p_lote;
  PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,NULL,'resumen_calculado',p_worker,
    jsonb_build_object('total_ordenes',p_total_ordenes,'total_versiones',p_total_versiones,'total_modificaciones',p_total_modificaciones));
END $$;

CREATE FUNCTION public.iniciar_intento_lote_notificacion_fabricacion(
  p_lote uuid,p_lease_id uuid,p_worker text
) RETURNS TABLE(intento_id uuid,numero_intento integer,clave_idempotencia uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_batch public.notificaciones_fabricacion_lotes%ROWTYPE; v_count integer;
BEGIN
  SELECT * INTO v_batch FROM public.notificaciones_fabricacion_lotes WHERE id=p_lote FOR UPDATE;
  IF NOT FOUND OR v_batch.estado<>'procesando' OR v_batch.lease_id IS DISTINCT FROM p_lease_id
     OR v_batch.lease_hasta<=clock_timestamp() THEN RAISE EXCEPTION 'El lote no está reservado por este worker'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.notificaciones_fabricacion_lote_versiones WHERE lote_id=p_lote) THEN
    RAISE EXCEPTION 'No se inicia envío para un lote sin modificaciones';
  END IF;
  SELECT count(*)::integer INTO v_count FROM public.notificaciones_fabricacion_intentos WHERE lote_id=p_lote;
  IF v_count>=v_batch.max_intentos THEN RAISE EXCEPTION 'Se alcanzó el máximo de intentos'; END IF;
  INSERT INTO public.notificaciones_fabricacion_intentos(lote_id,numero_intento,clave_idempotencia)
    VALUES(p_lote,v_count+1,v_batch.clave_idempotencia)
    RETURNING id,notificaciones_fabricacion_intentos.numero_intento,notificaciones_fabricacion_intentos.clave_idempotencia
      INTO intento_id,numero_intento,clave_idempotencia;
  PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,intento_id,'envio_iniciado',p_worker,
    jsonb_build_object('numero_intento',numero_intento));
  RETURN NEXT;
END $$;

CREATE FUNCTION public.finalizar_intento_lote_notificacion_fabricacion(
  p_lote uuid,p_lease_id uuid,p_intento uuid,p_resultado text,p_provider_id text,p_codigo_error text,
  p_reintento_segundos integer,p_worker text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE v_batch public.notificaciones_fabricacion_lotes%ROWTYPE; v_attempt public.notificaciones_fabricacion_intentos%ROWTYPE;
  v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_resultado NOT IN ('enviado','fallido','resultado_incierto') OR p_reintento_segundos NOT BETWEEN 0 AND 604800
     OR (p_codigo_error IS NOT NULL AND p_codigo_error !~ '^[A-Za-z0-9_.:-]{1,100}$')
     OR (p_provider_id IS NOT NULL AND length(p_provider_id)>200) THEN RAISE EXCEPTION 'Resultado de transporte inválido'; END IF;
  SELECT * INTO v_batch FROM public.notificaciones_fabricacion_lotes WHERE id=p_lote FOR UPDATE;
  IF NOT FOUND OR v_batch.estado<>'procesando' OR v_batch.lease_id IS DISTINCT FROM p_lease_id
     OR v_batch.lease_hasta<=v_now THEN RAISE EXCEPTION 'El lease venció antes de guardar el resultado'; END IF;
  SELECT * INTO v_attempt FROM public.notificaciones_fabricacion_intentos WHERE id=p_intento AND lote_id=p_lote FOR UPDATE;
  IF NOT FOUND OR v_attempt.estado<>'iniciado' THEN RAISE EXCEPTION 'El intento no está abierto'; END IF;
  IF p_resultado='enviado' AND coalesce(btrim(p_provider_id),'')='' THEN RAISE EXCEPTION 'Se requiere identificador de aceptación del proveedor'; END IF;
  IF p_resultado='fallido' AND p_codigo_error IS NULL THEN RAISE EXCEPTION 'El fallo debe registrar un código sanitizado'; END IF;

  UPDATE public.notificaciones_fabricacion_intentos SET estado=p_resultado,terminado_en=v_now,
    identificador_proveedor=p_provider_id,codigo_error=p_codigo_error WHERE id=p_intento;
  IF p_resultado='enviado' THEN
    UPDATE public.notificaciones_fabricacion_lotes SET estado='enviado',lease_id=NULL,lease_hasta=NULL,
      proximo_intento_en=NULL,completado_en=v_now WHERE id=p_lote;
    PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,p_intento,'envio_aceptado',p_worker,
      jsonb_build_object('numero_intento',v_attempt.numero_intento));
  ELSIF p_resultado='fallido' THEN
    UPDATE public.notificaciones_fabricacion_lotes SET estado='fallido',lease_id=NULL,lease_hasta=NULL,
      proximo_intento_en=CASE WHEN v_attempt.numero_intento<v_batch.max_intentos
        THEN v_now+make_interval(secs=>p_reintento_segundos) ELSE NULL END WHERE id=p_lote;
    PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,p_intento,'envio_rechazado',p_worker,
      jsonb_build_object('numero_intento',v_attempt.numero_intento,'codigo_error',p_codigo_error));
  ELSE
    UPDATE public.notificaciones_fabricacion_lotes SET estado='resultado_incierto',lease_id=NULL,
      lease_hasta=NULL,proximo_intento_en=NULL WHERE id=p_lote;
    PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,p_intento,'resultado_incierto',p_worker,
      jsonb_build_object('numero_intento',v_attempt.numero_intento,'codigo_error',p_codigo_error));
  END IF;
  RETURN p_resultado;
END $$;

CREATE FUNCTION public.reconciliar_resultado_incierto_notificacion_fabricacion(
  p_lote uuid,p_proveedor_acepto boolean,p_provider_id text,p_worker text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE v_batch public.notificaciones_fabricacion_lotes%ROWTYPE;
BEGIN
  SELECT * INTO v_batch FROM public.notificaciones_fabricacion_lotes WHERE id=p_lote FOR UPDATE;
  IF NOT FOUND OR v_batch.estado<>'resultado_incierto' THEN RAISE EXCEPTION 'El lote no requiere conciliación incierta'; END IF;
  IF p_proveedor_acepto AND coalesce(btrim(p_provider_id),'')='' THEN RAISE EXCEPTION 'Se requiere ID del mensaje aceptado'; END IF;
  IF p_provider_id IS NOT NULL AND length(p_provider_id)>200 THEN RAISE EXCEPTION 'ID de proveedor demasiado largo'; END IF;
  IF p_proveedor_acepto THEN
    UPDATE public.notificaciones_fabricacion_lotes SET estado='enviado',completado_en=clock_timestamp(),proximo_intento_en=NULL WHERE id=p_lote;
    PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,NULL,'resultado_reconciliado',p_worker,
      jsonb_build_object('aceptado',true,'provider_id',p_provider_id));
    RETURN 'enviado';
  END IF;
  UPDATE public.notificaciones_fabricacion_lotes SET estado='fallido',proximo_intento_en=clock_timestamp() WHERE id=p_lote;
  PERFORM public.registrar_evento_notificacion_fabricacion(p_lote,NULL,'resultado_reconciliado',p_worker,
    jsonb_build_object('aceptado',false));
  RETURN 'fallido';
END $$;

ALTER TABLE public.notificaciones_fabricacion_lotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_fabricacion_lote_versiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_fabricacion_intentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_fabricacion_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notificaciones_fabricacion_lotes,public.notificaciones_fabricacion_lote_versiones,
  public.notificaciones_fabricacion_intentos,public.notificaciones_fabricacion_eventos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.notificaciones_fabricacion_lotes,public.notificaciones_fabricacion_lote_versiones,
  public.notificaciones_fabricacion_intentos,public.notificaciones_fabricacion_eventos TO service_role;
REVOKE TRUNCATE ON public.notificaciones_fabricacion_lotes,public.notificaciones_fabricacion_lote_versiones,
  public.notificaciones_fabricacion_intentos,public.notificaciones_fabricacion_eventos FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION public.registrar_evento_notificacion_fabricacion(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.notificar_creacion_lote_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_notificacion_fabricacion_lote() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_notificacion_fabricacion_version() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_notificacion_fabricacion_version() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_notificacion_fabricacion_intento() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_notificacion_fabricacion_evento() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.reservar_siguiente_lote_notificacion_fabricacion(date,timestamptz,uuid,integer,integer,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.registrar_resumen_lote_notificacion_fabricacion(uuid,uuid,integer,integer,integer,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.iniciar_intento_lote_notificacion_fabricacion(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.finalizar_intento_lote_notificacion_fabricacion(uuid,uuid,uuid,text,text,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.reconciliar_resultado_incierto_notificacion_fabricacion(uuid,boolean,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reservar_siguiente_lote_notificacion_fabricacion(date,timestamptz,uuid,integer,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.registrar_resumen_lote_notificacion_fabricacion(uuid,uuid,integer,integer,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.iniciar_intento_lote_notificacion_fabricacion(uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalizar_intento_lote_notificacion_fabricacion(uuid,uuid,uuid,text,text,text,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconciliar_resultado_incierto_notificacion_fabricacion(uuid,boolean,text,text) TO service_role;

COMMENT ON TABLE public.notificaciones_fabricacion_lotes IS
  'Lotes diarios por corte local. Elegibilidad y clave de entrega quedan fijas al crearse.';
COMMENT ON TABLE public.notificaciones_fabricacion_lote_versiones IS
  'Vínculos inmutables; cada versión confirmada puede pertenecer a un solo lote.';
COMMENT ON TABLE public.notificaciones_fabricacion_intentos IS
  'Intentos y respuestas sanitizadas; un resultado incierto nunca se reintenta automáticamente.';
COMMENT ON TABLE public.notificaciones_fabricacion_eventos IS
  'Auditoría operativa append-only de lotes, leases, intentos y conciliación; no copia snapshots.';

COMMIT;
