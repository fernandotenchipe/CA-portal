-- Migración incremental registrada tras autorización del propietario; cuerpo SQL idéntico a la propuesta validada.
-- Corrige Cotizaciones Flexibles para permitir configuración sin modelo.
-- No crea ni modifica tablas, datos, RLS, permisos o catálogo.
-- `configuracion_id` sin `modelo_catalogo_id` representa compatibilidad pendiente; no se agrega columna de estado.
-- Tarifa de carrocería: última tarifa CON_PRECIO vigente de la configuración.
-- Accesorios sin modelo: únicamente asignaciones genéricas `modelo_id IS NULL` y su tarifa vigente.
-- Asignaciones con `modelo_id` concreto no se incluyen por aproximación.
-- La regla de vehículo/dimensiones se exige al confirmar la versión de fabricación.
-- Rollback: no restaurar cuerpos antiguos si ya existen cotizaciones emitidas/aceptadas con esta combinación;
-- conservar esos datos y corregir hacia delante.
-- Obtiene importes desde tarifas existentes; no inventa tarifas ni accesorios.
-- Se generó a partir de las definiciones desplegadas el 2026-12-15 (PG 17.12).

BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

DO $preflight$
BEGIN
  IF to_regprocedure('public.cotizacion_crear_flexible(uuid,uuid,uuid,uuid,integer,uuid,text,text,text,text,uuid)') IS NULL
     OR to_regprocedure('public.cotizacion_guardar_borrador(uuid,integer,text,jsonb)') IS NULL
     OR to_regprocedure('public.cotizacion_emitir_flexible(uuid,integer)') IS NULL
     OR to_regprocedure('public.cotizacion_validar_compatibilidad_unidad(uuid,uuid)') IS NULL
     OR to_regprocedure('public.confirmar_version_fabricacion(uuid,bigint,uuid[])') IS NULL THEN
    RAISE EXCEPTION 'Preflight Fase Cotización sin modelo: falta una firma desplegada esperada';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cotizacion_revisiones' AND column_name='modelo_catalogo_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cotizacion_revisiones' AND column_name='configuracion_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='catalogo_configuracion_accesorios' AND column_name='modelo_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cotizacion_conceptos' AND column_name='tarifa_fabricacion_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cotizacion_conceptos' AND column_name='tarifa_accesorio_id') THEN
    RAISE EXCEPTION 'Preflight: el esquema de cotización/catálogo difiere del esperado';
  END IF;
END
$preflight$;

-- CREATE OR REPLACE conserva los OID, propietarios y ACL de las funciones.
-- No hay GRANT/REVOKE en esta propuesta.
CREATE OR REPLACE FUNCTION public.cotizacion_crear_flexible(p_unidad_id uuid, p_cliente_id uuid, p_modelo_id uuid, p_configuracion_id uuid, p_vigencia_dias integer, p_clave_idempotencia uuid, p_destinatario_nombre text, p_destinatario_telefono text DEFAULT NULL::text, p_destinatario_correo text DEFAULT NULL::text, p_destinatario_empresa text DEFAULT NULL::text, p_cotizacion_origen_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(cotizacion_id uuid, revision_id uuid, folio_formateado text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid; v_cliente_nombre text; v_serie text; v_marca text;
        v_modelo text; v_anio smallint; v_familia uuid; v_parent_unit uuid;
        v_folio bigint; v_cot uuid; v_rev uuid; v_existing public.cotizaciones%ROWTYPE;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','crear');
  IF p_vigencia_dias NOT BETWEEN 1 AND 365 OR p_clave_idempotencia IS NULL
     OR nullif(btrim(p_destinatario_nombre),'') IS NULL THEN
    RAISE EXCEPTION 'Vigencia, idempotencia y nombre del destinatario son obligatorios';
  END IF;
  IF p_modelo_id IS NOT NULL AND p_configuracion_id IS NULL THEN
    RAISE EXCEPTION 'La selección de un modelo requiere configuración de carrocería';
  END IF;
  IF p_modelo_id IS NULL AND p_configuracion_id IS NOT NULL THEN
    PERFORM 1 FROM public.catalogo_configuraciones c
    WHERE c.id=p_configuracion_id AND c.activo FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La configuración de carrocería no existe o está inactiva';
    END IF;
  END IF;
  IF p_cliente_id IS NOT NULL THEN
    SELECT cl.nombre INTO v_cliente_nombre FROM public.clientes cl
    WHERE cl.id = p_cliente_id AND cl.activo FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'El cliente maestro no existe o está inactivo'; END IF;
  END IF;
  IF p_unidad_id IS NOT NULL THEN
    SELECT u.numero_serie,u.marca,u.modelo,u.anio
      INTO v_serie,v_marca,v_modelo,v_anio
    FROM public.unidades u WHERE u.id = p_unidad_id AND u.activo FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La unidad no existe o está inactiva'; END IF;
  END IF;
  IF p_modelo_id IS NOT NULL THEN
    SELECT m.familia_id INTO v_familia
    FROM public.catalogo_modelos_vehiculo m
    WHERE m.id = p_modelo_id AND m.activo
      AND (v_anio IS NULL OR m.anio_desde IS NULL OR v_anio >= m.anio_desde)
      AND (v_anio IS NULL OR m.anio_hasta IS NULL OR v_anio <= m.anio_hasta)
      AND (v_marca IS NULL OR upper(btrim(v_marca)) = upper(btrim(m.marca)))
      AND (v_modelo IS NULL OR upper(btrim(v_modelo)) = upper(btrim(m.modelo)));
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.catalogo_configuraciones c
      WHERE c.id = p_configuracion_id AND c.familia_id = v_familia AND c.activo
    ) THEN RAISE EXCEPTION 'Modelo/configuración inactivos o incompatibles'; END IF;
  END IF;
  IF p_cotizacion_origen_id IS NOT NULL THEN
    SELECT q.unidad_id INTO v_parent_unit FROM public.cotizaciones q
    WHERE q.id = p_cotizacion_origen_id AND q.cancelada_en IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'La cotización de origen no existe o está cancelada'; END IF;
    PERFORM public.cotizaciones_familia_bloquear(p_cotizacion_origen_id);
    SELECT q.unidad_id INTO v_parent_unit FROM public.cotizaciones q
    WHERE q.id = p_cotizacion_origen_id AND q.cancelada_en IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'La cotización de origen fue cancelada'; END IF;
    IF p_unidad_id IS NULL THEN p_unidad_id := v_parent_unit; END IF;
    IF v_parent_unit IS NOT NULL AND p_unidad_id IS DISTINCT FROM v_parent_unit THEN
      RAISE EXCEPTION 'Una cotización complementaria debe usar el mismo vehículo';
    END IF;
    IF p_unidad_id IS NOT NULL AND v_parent_unit IS NULL THEN
      PERFORM public.cotizaciones_familia_asignar_unidad(p_cotizacion_origen_id,p_unidad_id);
    END IF;
  END IF;

  INSERT INTO public.cotizaciones(unidad_id,cliente_id,cotizacion_origen_id,creada_por,clave_idempotencia)
  VALUES(p_unidad_id,p_cliente_id,p_cotizacion_origen_id,v_actor,p_clave_idempotencia)
  ON CONFLICT (clave_idempotencia) DO NOTHING
  RETURNING id,folio INTO v_cot,v_folio;
  IF v_cot IS NULL THEN
    SELECT * INTO v_existing FROM public.cotizaciones q
    WHERE q.clave_idempotencia = p_clave_idempotencia;
    SELECT r.id INTO v_rev FROM public.cotizacion_revisiones r
    WHERE r.cotizacion_id = v_existing.id AND r.numero_revision = 1;
    IF v_existing.unidad_id IS DISTINCT FROM p_unidad_id
       OR v_existing.cliente_id IS DISTINCT FROM p_cliente_id
       OR v_existing.cotizacion_origen_id IS DISTINCT FROM p_cotizacion_origen_id
       OR NOT EXISTS (
         SELECT 1 FROM public.cotizacion_revisiones r WHERE r.id = v_rev
           AND r.modelo_catalogo_id IS NOT DISTINCT FROM p_modelo_id
           AND r.configuracion_id IS NOT DISTINCT FROM p_configuracion_id
           AND r.vigencia_dias = p_vigencia_dias
           AND r.destinatario_nombre_snapshot = btrim(p_destinatario_nombre)
           AND r.destinatario_telefono_snapshot IS NOT DISTINCT FROM nullif(btrim(p_destinatario_telefono),'')
           AND r.destinatario_correo_snapshot IS NOT DISTINCT FROM nullif(btrim(p_destinatario_correo),'')
           AND r.destinatario_empresa_snapshot IS NOT DISTINCT FROM nullif(btrim(p_destinatario_empresa),'')
       ) THEN RAISE EXCEPTION 'Clave de idempotencia reutilizada con datos distintos'; END IF;
    RETURN QUERY SELECT v_existing.id,v_rev,
      'COT-' || CASE WHEN length(v_existing.folio::text) < 6
        THEN lpad(v_existing.folio::text,6,'0') ELSE v_existing.folio::text END;
    RETURN;
  END IF;
  INSERT INTO public.cotizacion_revisiones(
    cotizacion_id,numero_revision,cliente_nombre_snapshot,numero_serie_snapshot,
    marca_snapshot,modelo_snapshot,anio_snapshot,modelo_catalogo_id,configuracion_id,
    vigencia_dias,destinatario_nombre_snapshot,destinatario_telefono_snapshot,
    destinatario_correo_snapshot,destinatario_empresa_snapshot,creada_por
  ) VALUES (
    v_cot,1,v_cliente_nombre,v_serie,v_marca,v_modelo,v_anio,p_modelo_id,
    p_configuracion_id,p_vigencia_dias,btrim(p_destinatario_nombre),
    nullif(btrim(p_destinatario_telefono),''),nullif(btrim(p_destinatario_correo),''),
    nullif(btrim(p_destinatario_empresa),''),v_actor
  ) RETURNING id INTO v_rev;
  RETURN QUERY SELECT v_cot,v_rev,
    'COT-' || CASE WHEN length(v_folio::text) < 6
      THEN lpad(v_folio::text,6,'0') ELSE v_folio::text END;
END
$function$;

CREATE OR REPLACE FUNCTION public.cotizacion_guardar_borrador(p_revision_id uuid, p_version_esperada integer, p_observaciones text, p_accesorios jsonb DEFAULT '[]'::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid; v_quote_id uuid; v_rev public.cotizacion_revisiones%ROWTYPE; v_cfg public.catalogo_configuraciones%ROWTYPE;
        v_cliente uuid; v_familia uuid; v_tipo uuid; v_now timestamptz; v_tarifa public.catalogo_tarifas_fabricacion%ROWTYPE; v_tarifa_acc public.catalogo_tarifas_accesorio%ROWTYPE;
        v_acc record; v_input jsonb; v_qty numeric; v_unit numeric; v_rate numeric; v_gross numeric; v_net numeric; v_tax numeric;
        v_price numeric; v_reason text; v_manual boolean; v_inserted integer;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','editar_borrador');
  IF jsonb_typeof(p_accesorios) <> 'array' THEN RAISE EXCEPTION 'accesorios debe ser un arreglo JSON'; END IF;
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  IF v_quote_id IS NULL THEN RAISE EXCEPTION 'Revisión inexistente'; END IF;
  PERFORM 1 FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT r.* INTO v_rev FROM public.cotizacion_revisiones r WHERE r.id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_rev.estado<>'BORRADOR' THEN RAISE EXCEPTION 'Solo se puede guardar un borrador'; END IF;
  IF v_rev.version_borrador<>p_version_esperada THEN RAISE EXCEPTION 'Versión de borrador obsoleta' USING ERRCODE='40001'; END IF;
  v_now:=clock_timestamp();
  IF EXISTS (SELECT 1 FROM public.cotizaciones q WHERE q.id=v_rev.cotizacion_id AND q.cancelada_en IS NOT NULL) THEN RAISE EXCEPTION 'Cotización cancelada'; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(p_accesorios)) <> (SELECT count(DISTINCT x.id) FROM jsonb_to_recordset(p_accesorios) AS x(id uuid)) THEN RAISE EXCEPTION 'Accesorios duplicados'; END IF;
  SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c WHERE c.id=v_rev.configuracion_id AND c.activo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuración inactiva'; END IF;
  IF v_rev.modelo_catalogo_id IS NOT NULL THEN
    SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m
    WHERE m.id=v_rev.modelo_catalogo_id AND m.activo;
    IF NOT FOUND OR v_familia IS DISTINCT FROM v_cfg.familia_id THEN
      RAISE EXCEPTION 'Familia del modelo no coincide';
    END IF;
  END IF;
  SELECT cl.id INTO v_cliente FROM public.cotizaciones q JOIN public.clientes cl ON cl.id=q.cliente_id WHERE q.id=v_rev.cotizacion_id;
  SELECT t.* INTO v_tarifa FROM public.catalogo_tarifas_fabricacion t WHERE t.configuracion_id=v_cfg.id AND t.vigente_desde<=v_now ORDER BY t.vigente_desde DESC LIMIT 1;
  IF NOT FOUND OR v_tarifa.estado<>'CON_PRECIO' THEN RAISE EXCEPTION 'No existe tarifa vigente para la configuración'; END IF;
  DELETE FROM public.cotizacion_conceptos WHERE revision_id=v_rev.id;
  v_qty:=CASE v_tarifa.modalidad WHEN 'PIE_LINEAL' THEN v_cfg.largo_exterior_pies ELSE 1 END;
  v_unit:=v_tarifa.base_bruta; v_rate:=v_tarifa.tasa_iva; v_gross:=round(v_qty*v_unit,2); v_net:=round(v_gross/(1+v_rate),2); v_tax:=v_gross-v_net;
  INSERT INTO public.cotizacion_conceptos(revision_id,tipo,configuracion_id,tarifa_fabricacion_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva)
  SELECT v_rev.id,'CARROCERIA',v_cfg.id,v_tarifa.id,tc.nombre||' · '||v_cfg.largo_exterior_pies||' × '||v_cfg.ancho_exterior_pies||' pies · altura '||v_cfg.altura_exterior_m||' m',v_tarifa.modalidad,v_qty,v_unit,v_gross,v_rate,v_net,v_tax FROM public.catalogo_tipos_carroceria tc WHERE tc.id=v_cfg.tipo_carroceria_id;

  -- Una regla específica de modelo reemplaza la regla genérica para el mismo accesorio.
  FOR v_acc IN
    SELECT ca.*, a.nombre, a.clase, a.permite_precio_manual, a.tasa_iva_manual,
           (a.clase='CARGO_ESPECIAL' OR ca.tratamiento IN ('INCLUIDO','OBLIGATORIO') OR EXISTS(
             SELECT 1 FROM jsonb_to_recordset(p_accesorios) AS x(id uuid) WHERE x.id=ca.accesorio_id)) AS seleccionado,
           (SELECT j.value FROM jsonb_array_elements(p_accesorios) AS j(value) WHERE j.value->>'id'=ca.accesorio_id::text LIMIT 1) AS input_row
    FROM public.catalogo_configuracion_accesorios ca JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id AND a.activo
    WHERE ca.configuracion_id=v_cfg.id AND ca.activo AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
      AND NOT (ca.modelo_id IS NULL AND EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios cx WHERE cx.configuracion_id=ca.configuracion_id AND cx.modelo_id=v_rev.modelo_catalogo_id AND cx.accesorio_id=ca.accesorio_id AND cx.activo))
    ORDER BY ca.id
  LOOP
    IF NOT v_acc.seleccionado THEN CONTINUE; END IF;
    v_manual:=false; v_reason:=NULL; v_input:=NULL; v_tarifa_acc:=NULL;
    IF v_acc.tratamiento='INCLUIDO' AND v_acc.clase<>'CARGO_ESPECIAL' THEN v_qty:=v_acc.cantidad; v_unit:=0; v_rate:=0; v_gross:=0; v_net:=0; v_tax:=0;
    ELSE
      SELECT t.* INTO v_tarifa_acc FROM public.catalogo_tarifas_accesorio t WHERE t.configuracion_accesorio_id=v_acc.id AND t.vigente_desde<=v_now ORDER BY t.vigente_desde DESC LIMIT 1;
      v_input:=v_acc.input_row; v_manual:=coalesce(v_input ? 'precio_unitario_bruto',false); v_reason:=nullif(btrim(v_input->>'motivo'),'');
      IF v_manual AND FOUND AND v_tarifa_acc.estado='CON_PRECIO' THEN RAISE EXCEPTION 'No se acepta precio manual si hay una tarifa vigente con precio'; END IF;
      IF v_manual AND NOT v_acc.permite_precio_manual THEN RAISE EXCEPTION 'El accesorio no permite precio manual'; END IF;
      IF v_manual AND v_reason IS NULL THEN RAISE EXCEPTION 'Precio manual requiere motivo'; END IF;
      IF v_manual THEN
        v_unit:=(v_input->>'precio_unitario_bruto')::numeric; v_rate:=v_acc.tasa_iva_manual;
        IF v_unit IS NULL OR v_unit<0 OR v_rate IS NULL OR v_rate NOT BETWEEN 0 AND 1 THEN RAISE EXCEPTION 'Precio manual o tasa fiscal administrativa no configurada'; END IF;
        v_tarifa_acc.id:=NULL;
      ELSIF FOUND AND v_tarifa_acc.estado='CON_PRECIO' THEN v_unit:=v_tarifa_acc.precio_bruto; v_rate:=v_tarifa_acc.tasa_iva;
      ELSE RAISE EXCEPTION 'Accesorio sin tarifa vigente: requiere captura manual autorizada y motivo'; END IF;
      v_qty:=coalesce((v_input->>'cantidad')::numeric,CASE WHEN v_acc.unidad_medida='PIE_LINEAL' THEN v_cfg.largo_exterior_pies*v_acc.cantidad ELSE v_acc.cantidad END); IF v_qty<=0 THEN RAISE EXCEPTION 'Cantidad inválida'; END IF;
      v_gross:=round(v_qty*v_unit,2); v_net:=round(v_gross/(1+v_rate),2); v_tax:=v_gross-v_net;
    END IF;
    INSERT INTO public.cotizacion_conceptos(revision_id,tipo,accesorio_id,tarifa_accesorio_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,motivo_precio_manual,precio_manual_por)
    VALUES(v_rev.id,CASE v_acc.clase WHEN 'CARGO_ESPECIAL' THEN 'CARGO_ESPECIAL' ELSE 'ACCESORIO' END,v_acc.accesorio_id,CASE WHEN v_manual THEN NULL ELSE v_tarifa_acc.id END,v_acc.nombre,v_acc.unidad_medida,v_qty,v_unit,v_gross,v_rate,v_net,v_tax,CASE WHEN v_manual THEN v_reason END,CASE WHEN v_manual THEN v_actor END);
  END LOOP;
  -- Impide solicitar accesorios ajenos a esta configuración/modelo.
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_accesorios) x(id uuid) WHERE NOT EXISTS(
    SELECT 1 FROM public.catalogo_configuracion_accesorios ca WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=x.id AND ca.activo AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL))) THEN
    RAISE EXCEPTION 'Se solicitó un accesorio no aplicable a esta configuración';
  END IF;
  UPDATE public.cotizacion_revisiones r SET observaciones=p_observaciones, version_borrador=version_borrador+1,
    subtotal_bruto=s.bruto, neto=s.neto, iva=s.iva, total_bruto=s.bruto
  FROM (SELECT coalesce(sum(importe_bruto),0)::numeric(14,2) bruto,coalesce(sum(neto),0)::numeric(14,2) neto,coalesce(sum(iva),0)::numeric(14,2) iva FROM public.cotizacion_conceptos WHERE revision_id=v_rev.id) s
  WHERE r.id=v_rev.id;
  RETURN v_rev.version_borrador+1;
END $function$;

CREATE OR REPLACE FUNCTION public.cotizacion_emitir_flexible(p_revision_id uuid, p_version_esperada integer)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid; v_quote_id uuid; v_unit uuid;
        v_rev public.cotizacion_revisiones%ROWTYPE;
        v_cfg public.catalogo_configuraciones%ROWTYPE; v_familia uuid;
        v_rule public.catalogo_reglas_modelo%ROWTYPE; v_tariff uuid;
        v_now timestamptz; v_exp timestamptz; v_body integer;
        v_tot_bruto numeric; v_tot_neto numeric; v_tot_iva numeric;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','emitir_revision');
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones
  WHERE id=p_revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión inexistente'; END IF;
  SELECT unidad_id INTO v_unit FROM public.cotizaciones
  WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT r.* INTO v_rev FROM public.cotizacion_revisiones r
  WHERE r.id=p_revision_id FOR UPDATE;
  IF v_rev.estado<>'BORRADOR' OR v_rev.version_borrador<>p_version_esperada THEN
    RAISE EXCEPTION 'Borrador obsoleto o no editable' USING ERRCODE='40001';
  END IF;
  v_now := clock_timestamp();

  IF v_rev.modelo_catalogo_id IS NULL AND v_rev.configuracion_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.cotizacion_conceptos c
                   WHERE c.revision_id=v_rev.id) THEN
      RAISE EXCEPTION 'La cotización requiere al menos un concepto';
    END IF;
    IF EXISTS (SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=v_rev.id
        AND coalesce(c.accion_alcance,'AUTORIZAR')='AUTORIZAR'
        AND c.tipo NOT IN ('REPARACION','MODIFICACION','INSTALACION')) THEN
      RAISE EXCEPTION 'Sin modelo/configuración solo se emiten conceptos de servicio independientes';
    END IF;
    IF EXISTS (SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=v_rev.id
        AND (c.motivo_precio_manual IS NULL OR c.precio_manual_por IS NULL)) THEN
      RAISE EXCEPTION 'Cada concepto manual requiere motivo y responsable';
    END IF;
  ELSE
    SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c
    WHERE c.id=v_rev.configuracion_id AND c.activo FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Configuración inactiva'; END IF;
    IF v_rev.modelo_catalogo_id IS NOT NULL THEN
      SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m
      WHERE m.id=v_rev.modelo_catalogo_id AND m.activo;
      IF NOT FOUND OR v_familia IS DISTINCT FROM v_cfg.familia_id THEN
        RAISE EXCEPTION 'Familia/modelo incompatible';
      END IF;
      SELECT r.* INTO v_rule FROM public.catalogo_reglas_modelo r
      WHERE r.modelo_id=v_rev.modelo_catalogo_id
        AND r.tipo_carroceria_id=v_cfg.tipo_carroceria_id
        AND r.vigente_desde<=v_now
        AND (r.vigente_hasta IS NULL OR r.vigente_hasta>v_now)
      ORDER BY r.vigente_desde DESC LIMIT 1;
      IF NOT FOUND OR NOT v_rule.compatible THEN
        RAISE EXCEPTION 'No hay regla explícita vigente de compatibilidad';
      END IF;
      IF (v_rule.largo_min_pies IS NOT NULL AND v_cfg.largo_exterior_pies<v_rule.largo_min_pies)
        OR (v_rule.largo_max_pies IS NOT NULL AND v_cfg.largo_exterior_pies>v_rule.largo_max_pies)
        OR (v_rule.ancho_min_pies IS NOT NULL AND v_cfg.ancho_exterior_pies<v_rule.ancho_min_pies)
        OR (v_rule.ancho_max_pies IS NOT NULL AND v_cfg.ancho_exterior_pies>v_rule.ancho_max_pies)
        OR (v_rule.altura_min_m IS NOT NULL AND v_cfg.altura_exterior_m<v_rule.altura_min_m)
        OR (v_rule.altura_max_m IS NOT NULL AND v_cfg.altura_exterior_m>v_rule.altura_max_m)
        OR (v_rule.alargado_permitido IS FALSE AND v_cfg.alargado_chasis_pies>0) THEN
        RAISE EXCEPTION 'Dimensiones o alargado fuera de la regla técnica';
      END IF;
    END IF;
    SELECT t.id INTO v_tariff FROM public.catalogo_tarifas_fabricacion t
    WHERE t.configuracion_id=v_cfg.id AND t.vigente_desde<=v_now
    ORDER BY t.vigente_desde DESC LIMIT 1;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.catalogo_tarifas_fabricacion t
                                WHERE t.id=v_tariff AND t.estado='CON_PRECIO') THEN
      RAISE EXCEPTION 'Tarifa base no disponible';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=v_rev.id AND c.tipo='CARROCERIA'
        AND c.tarifa_fabricacion_id=v_tariff) THEN
      RAISE EXCEPTION 'Guarde la tarifa vigente de carrocería antes de emitir';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.catalogo_configuracion_accesorios ca
      JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id AND a.activo
      WHERE ca.configuracion_id=v_cfg.id AND ca.activo
        AND (ca.tratamiento IN ('INCLUIDO','OBLIGATORIO') OR a.clase='CARGO_ESPECIAL')
        AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
        AND NOT (ca.modelo_id IS NULL AND EXISTS (
          SELECT 1 FROM public.catalogo_configuracion_accesorios cx
          WHERE cx.configuracion_id=ca.configuracion_id
            AND cx.modelo_id=v_rev.modelo_catalogo_id
            AND cx.accesorio_id=ca.accesorio_id AND cx.activo))
        AND NOT EXISTS (
          SELECT 1 FROM public.cotizacion_conceptos cc
          WHERE cc.revision_id=v_rev.id AND cc.accesorio_id=ca.accesorio_id
            AND cc.tipo IN ('ACCESORIO','CARGO_ESPECIAL')
            AND coalesce(cc.accion_alcance,'AUTORIZAR')<>'RETIRAR')
    ) THEN RAISE EXCEPTION 'Falta un accesorio incluido u obligatorio'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.cotizacion_conceptos cc
      WHERE cc.revision_id=v_rev.id AND cc.tipo='CARGO_ESPECIAL'
        AND coalesce(cc.accion_alcance,'AUTORIZAR')<>'RETIRAR'
        AND NOT EXISTS (
          SELECT 1 FROM public.catalogo_configuracion_accesorios ca
          JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id AND a.activo
          WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=cc.accesorio_id
            AND ca.activo AND ca.tratamiento='OBLIGATORIO' AND a.clase='CARGO_ESPECIAL'
            AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
            AND NOT (ca.modelo_id IS NULL AND EXISTS (
              SELECT 1 FROM public.catalogo_configuracion_accesorios specific
              WHERE specific.configuracion_id=ca.configuracion_id
                AND specific.modelo_id=v_rev.modelo_catalogo_id
                AND specific.accesorio_id=ca.accesorio_id AND specific.activo))))
      THEN RAISE EXCEPTION 'El cargo especial ya no aplica a la configuración/modelo'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.cotizacion_conceptos c
      LEFT JOIN public.catalogo_tarifas_accesorio ta ON ta.id=c.tarifa_accesorio_id
      WHERE c.revision_id=v_rev.id AND c.tipo IN ('ACCESORIO','CARGO_ESPECIAL')
        AND coalesce(c.accion_alcance,'AUTORIZAR')<>'RETIRAR'
        AND c.motivo_precio_manual IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.catalogo_configuracion_accesorios inc
          WHERE inc.configuracion_id=v_cfg.id AND inc.accesorio_id=c.accesorio_id
            AND inc.activo AND inc.tratamiento='INCLUIDO'
            AND (inc.modelo_id=v_rev.modelo_catalogo_id OR inc.modelo_id IS NULL)
            AND NOT (inc.modelo_id IS NULL AND EXISTS (
              SELECT 1 FROM public.catalogo_configuracion_accesorios sp
              WHERE sp.configuracion_id=inc.configuracion_id
                AND sp.modelo_id=v_rev.modelo_catalogo_id
                AND sp.accesorio_id=inc.accesorio_id AND sp.activo)))
        AND (ta.id IS NULL OR ta.estado<>'CON_PRECIO' OR ta.id IS DISTINCT FROM (
          SELECT latest.id FROM public.catalogo_tarifas_accesorio latest
          WHERE latest.configuracion_accesorio_id=ta.configuracion_accesorio_id
            AND latest.vigente_desde<=v_now ORDER BY latest.vigente_desde DESC LIMIT 1))
    ) THEN RAISE EXCEPTION 'Tarifa de accesorio inválida o desactualizada'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=v_rev.id AND c.tipo IN ('ACCESORIO','CARGO_ESPECIAL')
        AND coalesce(c.accion_alcance,'AUTORIZAR')<>'RETIRAR'
        AND c.motivo_precio_manual IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.catalogo_configuracion_accesorios ca
          JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id
          WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=c.accesorio_id
            AND ca.activo AND a.activo AND a.permite_precio_manual
            AND a.tasa_iva_manual=c.tasa_iva
            AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
            AND NOT (ca.modelo_id IS NULL AND EXISTS (
              SELECT 1 FROM public.catalogo_configuracion_accesorios sp
              WHERE sp.configuracion_id=ca.configuracion_id
                AND sp.modelo_id=v_rev.modelo_catalogo_id
                AND sp.accesorio_id=ca.accesorio_id AND sp.activo)))
    ) THEN RAISE EXCEPTION 'La captura manual de accesorio ya no está autorizada'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=v_rev.id AND c.tipo IN ('ACCESORIO','CARGO_ESPECIAL')
        AND coalesce(c.accion_alcance,'AUTORIZAR')<>'RETIRAR'
        AND c.motivo_precio_manual IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.catalogo_configuracion_accesorios ca
          JOIN public.catalogo_tarifas_accesorio latest
            ON latest.configuracion_accesorio_id=ca.id
          WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=c.accesorio_id
            AND ca.activo AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
            AND latest.vigente_desde<=v_now AND latest.estado='CON_PRECIO'
            AND latest.id=(SELECT newest.id FROM public.catalogo_tarifas_accesorio newest
              WHERE newest.configuracion_accesorio_id=ca.id AND newest.vigente_desde<=v_now
              ORDER BY newest.vigente_desde DESC LIMIT 1))
    ) THEN RAISE EXCEPTION 'Ya existe tarifa de catálogo; vuelva a guardar el borrador'; END IF;
  END IF;
  -- La compatibilidad se difiere si el snapshot no contiene modelo de catálogo.
  -- confirmar_version_fabricacion volverá a comprobarla obligatoriamente.
  IF v_unit IS NOT NULL AND v_rev.modelo_catalogo_id IS NOT NULL THEN
    PERFORM public.cotizacion_validar_compatibilidad_unidad(v_rev.id,v_unit);
  END IF;

  SELECT count(*) FILTER (WHERE tipo='CARROCERIA'
                              AND coalesce(accion_alcance,'AUTORIZAR')<>'RETIRAR'),
         round(coalesce(sum(coalesce(impacto_bruto,importe_bruto)),0),2),
         round(coalesce(sum(coalesce(impacto_neto,neto)),0),2),
         round(coalesce(sum(coalesce(impacto_iva,iva)),0),2)
  INTO v_body,v_tot_bruto,v_tot_neto,v_tot_iva
  FROM public.cotizacion_conceptos WHERE revision_id=v_rev.id;
  IF (v_rev.configuracion_id IS NOT NULL AND v_body<>1)
     OR (v_rev.configuracion_id IS NULL AND v_body<>0)
     OR v_tot_bruto<>v_rev.subtotal_bruto OR v_tot_neto<>v_rev.neto
     OR v_tot_iva<>v_rev.iva OR round(v_tot_neto+v_tot_iva,2)<>v_tot_bruto THEN
    RAISE EXCEPTION 'Totales o número de conceptos de carrocería inconsistentes';
  END IF;
  v_exp := (((v_now AT TIME ZONE 'America/Monterrey')
               + make_interval(days => v_rev.vigencia_dias))
              AT TIME ZONE 'America/Monterrey');
  PERFORM set_config('app.cotizacion_transicion','BORRADOR>EMITIDA',true);
  UPDATE public.cotizacion_revisiones
  SET estado='EMITIDA',emitida_en=v_now,vence_en=v_exp
  WHERE id=p_revision_id;
  RETURN v_exp;
END
$function$;

CREATE OR REPLACE FUNCTION public.cotizacion_validar_compatibilidad_unidad(
  p_revision_id uuid, p_unidad_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_rev public.cotizacion_revisiones%ROWTYPE;
        v_unidad public.unidades%ROWTYPE;
        v_cfg public.catalogo_configuraciones%ROWTYPE;
        v_model public.catalogo_modelos_vehiculo%ROWTYPE;
        v_rule public.catalogo_reglas_modelo%ROWTYPE;
        v_model_candidates uuid[];
BEGIN
  SELECT * INTO v_rev FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión no encontrada'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos c
    WHERE c.revision_id=p_revision_id AND c.tipo='CARROCERIA'
  ) THEN RETURN; END IF;
  SELECT * INTO v_unidad FROM public.unidades u
  WHERE u.id=p_unidad_id AND u.activo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La unidad no existe o está inactiva'; END IF;
  SELECT * INTO v_cfg FROM public.catalogo_configuraciones c
  WHERE c.id=v_rev.configuracion_id AND c.activo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La configuración cotizada no existe o está inactiva'; END IF;

  IF v_rev.modelo_catalogo_id IS NULL THEN
    IF nullif(btrim(v_unidad.marca),'') IS NULL OR nullif(btrim(v_unidad.modelo),'') IS NULL THEN
      RAISE EXCEPTION 'Compatibilidad pendiente: capture marca y modelo del camión antes de autorizar fabricación';
    END IF;
    SELECT array_agg(candidate.id ORDER BY candidate.id) INTO v_model_candidates
    FROM (
      SELECT m.id
      FROM public.catalogo_modelos_vehiculo m
      WHERE m.activo AND m.familia_id=v_cfg.familia_id
        AND upper(btrim(m.marca))=upper(btrim(v_unidad.marca))
        AND upper(btrim(m.modelo))=upper(btrim(v_unidad.modelo))
        AND (v_unidad.anio IS NULL OR m.anio_desde IS NULL OR v_unidad.anio>=m.anio_desde)
        AND (v_unidad.anio IS NULL OR m.anio_hasta IS NULL OR v_unidad.anio<=m.anio_hasta)
      ORDER BY m.id LIMIT 2
    ) candidate;
    IF coalesce(cardinality(v_model_candidates),0)<>1 THEN
      RAISE EXCEPTION 'Compatibilidad pendiente: el camión no coincide con un único modelo activo del catálogo';
    END IF;
    SELECT * INTO v_model FROM public.catalogo_modelos_vehiculo m
    WHERE m.id=v_model_candidates[1] AND m.activo FOR SHARE;
  ELSE
    SELECT * INTO v_model FROM public.catalogo_modelos_vehiculo m
    WHERE m.id=v_rev.modelo_catalogo_id AND m.activo FOR SHARE;
  END IF;
  IF NOT FOUND OR v_cfg.id IS NULL OR v_model.familia_id<>v_cfg.familia_id THEN
    RAISE EXCEPTION 'Modelo/configuración no disponibles o incompatibles';
  END IF;
  IF (v_unidad.marca IS NOT NULL AND upper(btrim(v_unidad.marca))<>upper(btrim(v_model.marca)))
     OR (v_unidad.modelo IS NOT NULL AND upper(btrim(v_unidad.modelo))<>upper(btrim(v_model.modelo)))
     OR (v_unidad.anio IS NOT NULL AND v_model.anio_desde IS NOT NULL AND v_unidad.anio<v_model.anio_desde)
     OR (v_unidad.anio IS NOT NULL AND v_model.anio_hasta IS NOT NULL AND v_unidad.anio>v_model.anio_hasta) THEN
    RAISE EXCEPTION 'El vehículo no coincide con el modelo cotizado';
  END IF;
  SELECT r.* INTO v_rule FROM public.catalogo_reglas_modelo r
  WHERE r.modelo_id=v_model.id AND r.tipo_carroceria_id=v_cfg.tipo_carroceria_id
    AND r.vigente_desde<=clock_timestamp()
    AND (r.vigente_hasta IS NULL OR r.vigente_hasta>clock_timestamp())
  ORDER BY r.vigente_desde DESC LIMIT 1;
  IF NOT FOUND OR NOT v_rule.compatible THEN
    RAISE EXCEPTION 'No hay regla técnica vigente compatible para el vehículo';
  END IF;
  IF (v_rule.largo_min_pies IS NOT NULL AND v_cfg.largo_exterior_pies<v_rule.largo_min_pies)
     OR (v_rule.largo_max_pies IS NOT NULL AND v_cfg.largo_exterior_pies>v_rule.largo_max_pies)
     OR (v_rule.ancho_min_pies IS NOT NULL AND v_cfg.ancho_exterior_pies<v_rule.ancho_min_pies)
     OR (v_rule.ancho_max_pies IS NOT NULL AND v_cfg.ancho_exterior_pies>v_rule.ancho_max_pies)
     OR (v_rule.altura_min_m IS NOT NULL AND v_cfg.altura_exterior_m<v_rule.altura_min_m)
     OR (v_rule.altura_max_m IS NOT NULL AND v_cfg.altura_exterior_m>v_rule.altura_max_m)
     OR (v_rule.alargado_permitido IS FALSE AND v_cfg.alargado_chasis_pies>0) THEN
    RAISE EXCEPTION 'Las dimensiones o el alargado no cumplen la regla técnica';
  END IF;
END
$$;

COMMIT;

-- Postflight de solo lectura sugerido (ejecutar luego de autorizar/aplicar):
-- SELECT p.oid::regprocedure, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
-- WHERE n.nspname='public' AND p.proname IN ('cotizacion_crear_flexible','cotizacion_guardar_borrador','cotizacion_emitir_flexible','cotizacion_validar_compatibilidad_unidad');
-- SELECT count(*) ... FROM catalogo_configuracion_accesorios WHERE activo AND modelo_id IS NULL;
-- Confirmar que confirmar_version_fabricacion(uuid,bigint,uuid[]) sigue invocando la validación de compatibilidad.
