BEGIN;

-- Parche aplicado en desarrollo para serializar cambios de catálogo con emisión.

-- Las múltiples emisiones conservan concurrencia mediante bloqueos SHARE por configuración.

CREATE OR REPLACE FUNCTION public.catalogo_validar_actor_mutacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_operacion text; v_clase text; v_configuracion_id uuid; v_modelo_id uuid; v_tipo_id uuid; v_familia_id uuid; v_accesorio_id uuid;
BEGIN
  v_operacion:=CASE WHEN TG_TABLE_NAME IN ('catalogo_tarifas_fabricacion','catalogo_tarifas_accesorio') THEN 'tarifas_modificar' ELSE 'administrar' END;
  PERFORM public.cotizaciones_actor_exigir('catalogo',v_operacion);
  -- La emisión toma SHARE sobre cada configuración; toda mutación que pueda
  -- cambiar su tarifa, compatibilidad o conceptos obligatorios toma UPDATE.
  -- Así la validación final serializa ambas operaciones sin bloquear otras configuraciones.
  IF TG_TABLE_NAME='catalogo_configuraciones' THEN
    v_configuracion_id:=CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
    PERFORM 1 FROM public.catalogo_configuraciones c WHERE c.id=v_configuracion_id FOR UPDATE;
  ELSIF TG_TABLE_NAME='catalogo_tarifas_fabricacion' THEN
    v_configuracion_id:=CASE WHEN TG_OP='DELETE' THEN OLD.configuracion_id ELSE NEW.configuracion_id END;
    PERFORM 1 FROM public.catalogo_configuraciones c WHERE c.id=v_configuracion_id FOR UPDATE;
  ELSIF TG_TABLE_NAME='catalogo_configuracion_accesorios' THEN
    PERFORM c.id FROM public.catalogo_configuraciones c
    WHERE c.id=ANY(ARRAY[CASE WHEN TG_OP='DELETE' THEN NULL ELSE NEW.configuracion_id END,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.configuracion_id END]::uuid[])
    ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_tarifas_accesorio' THEN
    v_configuracion_id:=CASE WHEN TG_OP='DELETE' THEN OLD.configuracion_accesorio_id ELSE NEW.configuracion_accesorio_id END;
    PERFORM c.id FROM public.catalogo_configuraciones c
    JOIN public.catalogo_configuracion_accesorios ca ON ca.configuracion_id=c.id
    WHERE ca.id=v_configuracion_id ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_reglas_modelo' THEN
    v_modelo_id:=CASE WHEN TG_OP='DELETE' THEN OLD.modelo_id ELSE NEW.modelo_id END;
    v_tipo_id:=CASE WHEN TG_OP='DELETE' THEN OLD.tipo_carroceria_id ELSE NEW.tipo_carroceria_id END;
    SELECT m.familia_id INTO v_familia_id FROM public.catalogo_modelos_vehiculo m WHERE m.id=v_modelo_id;
    PERFORM c.id FROM public.catalogo_configuraciones c
    WHERE c.familia_id=v_familia_id AND c.tipo_carroceria_id=v_tipo_id ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_accesorios' THEN
    v_accesorio_id:=CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
    PERFORM c.id FROM public.catalogo_configuraciones c
    JOIN public.catalogo_configuracion_accesorios ca ON ca.configuracion_id=c.id
    WHERE ca.accesorio_id=v_accesorio_id ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_modelos_vehiculo' THEN
    PERFORM c.id FROM public.catalogo_configuraciones c
    WHERE c.familia_id=ANY(ARRAY[CASE WHEN TG_OP='DELETE' THEN NULL ELSE NEW.familia_id END,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.familia_id END]::uuid[])
    ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_tipos_carroceria' THEN
    PERFORM c.id FROM public.catalogo_configuraciones c
    WHERE c.tipo_carroceria_id=ANY(ARRAY[CASE WHEN TG_OP='DELETE' THEN NULL ELSE NEW.id END,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.id END]::uuid[])
    ORDER BY c.id FOR UPDATE OF c;
  ELSIF TG_TABLE_NAME='catalogo_familias_vehiculo' THEN
    PERFORM c.id FROM public.catalogo_configuraciones c
    WHERE c.familia_id=CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END
    ORDER BY c.id FOR UPDATE OF c;
  END IF;
  IF TG_TABLE_NAME='catalogo_configuracion_accesorios' AND TG_OP<>'DELETE' THEN
    SELECT clase INTO v_clase FROM public.catalogo_accesorios WHERE id=NEW.accesorio_id;
    IF v_clase='CARGO_ESPECIAL' AND NEW.tratamiento<>'OBLIGATORIO' THEN
      RAISE EXCEPTION 'Todo cargo especial aplicable debe configurarse como obligatorio';
    END IF;
  ELSIF TG_TABLE_NAME='catalogo_accesorios' AND TG_OP='UPDATE' THEN
    IF NEW.clase IS DISTINCT FROM OLD.clase AND (
      EXISTS (SELECT 1 FROM public.catalogo_configuracion_accesorios ca WHERE ca.accesorio_id=NEW.id)
      OR EXISTS (SELECT 1 FROM public.cotizacion_conceptos cc WHERE cc.accesorio_id=NEW.id)
    ) THEN
      RAISE EXCEPTION 'La clase de un accesorio referenciado es inmutable; cree otro accesorio';
    END IF;
    IF NEW.clase='CARGO_ESPECIAL' AND EXISTS (
      SELECT 1 FROM public.catalogo_configuracion_accesorios ca
      WHERE ca.accesorio_id=NEW.id AND ca.tratamiento<>'OBLIGATORIO'
    ) THEN
      RAISE EXCEPTION 'Un cargo especial existente debe tener todas sus reglas como obligatorias';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_emitir(p_revision_id uuid,p_version_esperada integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_quote_id uuid; v_rev public.cotizacion_revisiones%ROWTYPE; v_cfg public.catalogo_configuraciones%ROWTYPE; v_familia uuid; v_rule public.catalogo_reglas_modelo%ROWTYPE; v_tariff uuid; v_now timestamptz; v_exp timestamptz; v_body int; v_tot_bruto numeric; v_tot_neto numeric; v_tot_iva numeric;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','emitir_revision');
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  PERFORM 1 FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT r.* INTO v_rev FROM public.cotizacion_revisiones r WHERE r.id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_rev.estado<>'BORRADOR' OR v_rev.version_borrador<>p_version_esperada THEN RAISE EXCEPTION 'Borrador inexistente, obsoleto o no editable' USING ERRCODE='40001'; END IF;
  v_now:=clock_timestamp();
  IF EXISTS(SELECT 1 FROM public.cotizaciones q WHERE q.id=v_rev.cotizacion_id AND q.cancelada_en IS NOT NULL) THEN RAISE EXCEPTION 'Cotización cancelada'; END IF;
  SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c WHERE c.id=v_rev.configuracion_id AND c.activo FOR SHARE;
  SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m WHERE m.id=v_rev.modelo_catalogo_id AND m.activo;
  IF v_familia IS DISTINCT FROM v_cfg.familia_id THEN RAISE EXCEPTION 'Familia/modelo incompatible'; END IF;
  SELECT r.* INTO v_rule FROM public.catalogo_reglas_modelo r WHERE r.modelo_id=v_rev.modelo_catalogo_id AND r.tipo_carroceria_id=v_cfg.tipo_carroceria_id AND r.vigente_desde<=v_now AND (r.vigente_hasta IS NULL OR r.vigente_hasta>v_now) ORDER BY r.vigente_desde DESC LIMIT 1;
  IF NOT FOUND OR NOT v_rule.compatible THEN RAISE EXCEPTION 'No hay regla explícita vigente de compatibilidad'; END IF;
  IF (v_rule.largo_min_pies IS NOT NULL AND v_cfg.largo_exterior_pies<v_rule.largo_min_pies) OR (v_rule.largo_max_pies IS NOT NULL AND v_cfg.largo_exterior_pies>v_rule.largo_max_pies)
   OR (v_rule.ancho_min_pies IS NOT NULL AND v_cfg.ancho_exterior_pies<v_rule.ancho_min_pies) OR (v_rule.ancho_max_pies IS NOT NULL AND v_cfg.ancho_exterior_pies>v_rule.ancho_max_pies)
   OR (v_rule.altura_min_m IS NOT NULL AND v_cfg.altura_exterior_m<v_rule.altura_min_m) OR (v_rule.altura_max_m IS NOT NULL AND v_cfg.altura_exterior_m>v_rule.altura_max_m)
   OR (v_rule.alargado_permitido IS FALSE AND v_cfg.alargado_chasis_pies>0) THEN RAISE EXCEPTION 'Dimensiones o alargado fuera de la regla técnica'; END IF;
  SELECT t.id INTO v_tariff FROM public.catalogo_tarifas_fabricacion t WHERE t.configuracion_id=v_cfg.id AND t.vigente_desde<=v_now ORDER BY t.vigente_desde DESC LIMIT 1;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.catalogo_tarifas_fabricacion t WHERE t.id=v_tariff AND t.estado='CON_PRECIO') THEN RAISE EXCEPTION 'Tarifa base no disponible'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos c WHERE c.revision_id=v_rev.id AND c.tipo='CARROCERIA' AND c.tarifa_fabricacion_id=v_tariff) THEN RAISE EXCEPTION 'El borrador debe guardarse con la tarifa vigente antes de emitir'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.catalogo_configuracion_accesorios ca
    JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id AND a.activo
    WHERE ca.configuracion_id=v_cfg.id AND ca.activo
      AND (ca.tratamiento IN ('INCLUIDO','OBLIGATORIO') OR a.clase='CARGO_ESPECIAL')
      AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
      AND NOT (ca.modelo_id IS NULL AND EXISTS(
        SELECT 1 FROM public.catalogo_configuracion_accesorios cx
        WHERE cx.configuracion_id=ca.configuracion_id AND cx.modelo_id=v_rev.modelo_catalogo_id
          AND cx.accesorio_id=ca.accesorio_id AND cx.activo
      ))
      AND NOT EXISTS(
        SELECT 1 FROM public.cotizacion_conceptos cc
        WHERE cc.revision_id=v_rev.id AND cc.accesorio_id=ca.accesorio_id
      )
  ) THEN RAISE EXCEPTION 'Falta un accesorio incluido u obligatorio'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos cc
    WHERE cc.revision_id=v_rev.id AND cc.tipo='CARGO_ESPECIAL'
      AND NOT EXISTS (
        SELECT 1
        FROM public.catalogo_configuracion_accesorios ca
        JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id AND a.activo
        WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=cc.accesorio_id
          AND ca.activo AND ca.tratamiento='OBLIGATORIO' AND a.clase='CARGO_ESPECIAL'
          AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
          AND NOT (ca.modelo_id IS NULL AND EXISTS (
            SELECT 1 FROM public.catalogo_configuracion_accesorios specific
            WHERE specific.configuracion_id=ca.configuracion_id
              AND specific.modelo_id=v_rev.modelo_catalogo_id
              AND specific.accesorio_id=ca.accesorio_id AND specific.activo
          ))
      )
  ) THEN RAISE EXCEPTION 'El cargo especial guardado ya no aplica a la configuración/modelo'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.cotizacion_conceptos c
    LEFT JOIN public.catalogo_tarifas_accesorio ta ON ta.id=c.tarifa_accesorio_id
    WHERE c.revision_id=v_rev.id AND c.tipo<>'CARROCERIA' AND c.motivo_precio_manual IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios inc WHERE inc.configuracion_id=v_cfg.id AND inc.accesorio_id=c.accesorio_id AND inc.activo AND inc.tratamiento='INCLUIDO' AND (inc.modelo_id=v_rev.modelo_catalogo_id OR inc.modelo_id IS NULL)
        AND NOT (inc.modelo_id IS NULL AND EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios sp WHERE sp.configuracion_id=inc.configuracion_id AND sp.modelo_id=v_rev.modelo_catalogo_id AND sp.accesorio_id=inc.accesorio_id AND sp.activo)))
      AND (ta.id IS NULL OR ta.estado<>'CON_PRECIO' OR ta.id IS DISTINCT FROM (SELECT latest.id FROM public.catalogo_tarifas_accesorio latest WHERE latest.configuracion_accesorio_id=ta.configuracion_accesorio_id AND latest.vigente_desde<=v_now ORDER BY latest.vigente_desde DESC LIMIT 1))
  ) THEN RAISE EXCEPTION 'Tarifa de accesorio inválida o desactualizada'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.cotizacion_conceptos c
    WHERE c.revision_id=v_rev.id AND c.motivo_precio_manual IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios ca JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id
        WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=c.accesorio_id AND ca.activo AND a.activo AND a.permite_precio_manual
          AND a.tasa_iva_manual=c.tasa_iva AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
          AND NOT (ca.modelo_id IS NULL AND EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios sp WHERE sp.configuracion_id=ca.configuracion_id AND sp.modelo_id=v_rev.modelo_catalogo_id AND sp.accesorio_id=ca.accesorio_id AND sp.activo)))
  ) THEN RAISE EXCEPTION 'La captura manual ya no está habilitada o cambió la tasa fiscal; guarde el borrador de nuevo'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.cotizacion_conceptos c
    WHERE c.revision_id=v_rev.id AND c.motivo_precio_manual IS NOT NULL
      AND EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios ca JOIN public.catalogo_tarifas_accesorio latest ON latest.configuracion_accesorio_id=ca.id
        WHERE ca.configuracion_id=v_cfg.id AND ca.accesorio_id=c.accesorio_id AND ca.activo AND (ca.modelo_id=v_rev.modelo_catalogo_id OR ca.modelo_id IS NULL)
          AND NOT (ca.modelo_id IS NULL AND EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios sp WHERE sp.configuracion_id=ca.configuracion_id AND sp.modelo_id=v_rev.modelo_catalogo_id AND sp.accesorio_id=ca.accesorio_id AND sp.activo))
          AND latest.vigente_desde<=v_now AND latest.estado='CON_PRECIO'
          AND latest.id=(SELECT newest.id FROM public.catalogo_tarifas_accesorio newest WHERE newest.configuracion_accesorio_id=ca.id AND newest.vigente_desde<=v_now ORDER BY newest.vigente_desde DESC LIMIT 1))
  ) THEN RAISE EXCEPTION 'Ya existe tarifa vigente para un concepto capturado manualmente; guarde el borrador de nuevo'; END IF;
  SELECT count(*) FILTER(WHERE tipo='CARROCERIA'),round(coalesce(sum(importe_bruto),0),2),round(coalesce(sum(neto),0),2),round(coalesce(sum(iva),0),2) INTO v_body,v_tot_bruto,v_tot_neto,v_tot_iva FROM public.cotizacion_conceptos WHERE revision_id=v_rev.id;
  IF v_body<>1 OR v_tot_bruto<>v_rev.subtotal_bruto OR v_tot_neto<>v_rev.neto OR v_tot_iva<>v_rev.iva OR round(v_tot_neto+v_tot_iva,2)<>v_tot_bruto THEN RAISE EXCEPTION 'Totales inconsistentes'; END IF;
  v_exp:=(((v_now AT TIME ZONE 'America/Monterrey') + make_interval(days => v_rev.vigencia_dias)) AT TIME ZONE 'America/Monterrey');
  PERFORM set_config('app.cotizacion_transicion','BORRADOR>EMITIDA',true);
  UPDATE public.cotizacion_revisiones SET estado='EMITIDA',emitida_en=v_now,vence_en=v_exp WHERE id=v_rev.id;
  RETURN v_exp;
END $$;

COMMIT;

