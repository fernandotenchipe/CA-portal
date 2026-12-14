-- PROPUESTA NO EJECUTADA
-- ACTUALIZADA CON LAS DECISIONES APROBADAS EL 2026-12-11.
-- Es una propuesta local no ejecutada; requiere pruebas reales en PostgreSQL
-- 17 aislado antes de considerarse lista para aplicacion.
-- Fase de diseño: cotizaciones independientes de clientes/unidades maestras,
-- conceptos manuales, aceptación vinculable a Hoja de Ingreso y alcance de OF.
-- Revisada contra PostgreSQL 17.12 de Supabase en transacción READ ONLY el
-- 2026-12-11. No aplicar hasta completar la revisión y pruebas en PostgreSQL
-- aislado, y coordinar el despliegue del backend compatible.
--
-- Reutiliza las tablas transaccionales existentes. Agrega relaciones y columnas
-- justificadas para alcance compensatorio, importes con IVA y Hoja de Ingreso
-- de cotizaciones pendientes. No cambia folios ni estados productivos.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Preflight fail-closed. Evita aplicar sobre un esquema distinto o si las
--    nuevas invariantes no pueden instalarse sin tratar registros existentes.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF current_setting('transaction_read_only') = 'on' THEN
    RAISE EXCEPTION 'Esta propuesta es de escritura y no se debe probar en una sesión READ ONLY';
  END IF;
  IF to_regclass('public.cotizaciones') IS NULL
     OR to_regclass('public.cotizacion_revisiones') IS NULL
     OR to_regclass('public.cotizacion_conceptos') IS NULL
     OR to_regclass('public.cotizacion_aceptaciones') IS NULL
     OR to_regclass('public.cotizacion_archivos') IS NULL
     OR to_regclass('public.documentos_cortos') IS NULL
     OR to_regclass('public.ordenes_fabricacion') IS NULL
     OR to_regclass('public.versiones_fabricacion') IS NULL
     OR to_regclass('public.confirmaciones_fabricacion') IS NULL THEN
    RAISE EXCEPTION 'Preflight fallido: faltan tablas de Fase 9.7 o fabricación';
  END IF;
  IF to_regprocedure('public.cotizaciones_actor_exigir(text,text)') IS NULL
     OR to_regprocedure('public.confirmar_version_fabricacion(uuid,bigint,uuid[])') IS NULL
     OR to_regprocedure('public.snapshot_contexto_orden_fabricacion(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Preflight fallido: faltan funciones de actor o fabricación';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[
      'cotizaciones','cotizacion_revisiones','cotizacion_conceptos',
      'cotizacion_aceptaciones','cotizacion_archivos'
    ]) AS x(tabla)
    WHERE NOT coalesce((
      SELECT c.relrowsecurity FROM pg_class c
      WHERE c.oid = to_regclass('public.' || x.tabla)
    ),false)
  ) THEN RAISE EXCEPTION 'Preflight fallido: RLS no está habilitado'; END IF;
  IF has_table_privilege('service_role','public.cotizaciones','INSERT')
     OR has_table_privilege('service_role','public.cotizaciones','UPDATE')
     OR has_table_privilege('service_role','public.cotizaciones','DELETE')
     OR has_table_privilege('service_role','public.cotizacion_revisiones','INSERT')
     OR has_table_privilege('service_role','public.cotizacion_conceptos','INSERT')
     OR has_table_privilege('service_role','public.cotizacion_aceptaciones','UPDATE')
     OR has_table_privilege('service_role','public.cotizacion_archivos','INSERT')
     OR has_table_privilege('anon','public.cotizaciones','SELECT')
     OR has_table_privilege('authenticated','public.cotizaciones','SELECT')
     OR has_table_privilege('anon','public.cotizacion_revisiones','SELECT')
     OR has_table_privilege('authenticated','public.cotizacion_revisiones','SELECT')
     OR has_table_privilege('anon','public.cotizacion_conceptos','SELECT')
     OR has_table_privilege('authenticated','public.cotizacion_conceptos','SELECT')
     OR has_table_privilege('anon','public.cotizacion_aceptaciones','SELECT')
     OR has_table_privilege('authenticated','public.cotizacion_aceptaciones','SELECT')
     OR has_table_privilege('anon','public.cotizacion_archivos','SELECT')
     OR has_table_privilege('authenticated','public.cotizacion_archivos','SELECT') THEN
    RAISE EXCEPTION 'Preflight fallido: el backend puede escribir tablas directamente';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='public.cotizaciones'::regclass
      AND tgname='cotizaciones_auditoria' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='public.cotizacion_aceptaciones'::regclass
      AND tgname='cotizacion_aceptaciones_auditoria' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='public.cotizacion_conceptos'::regclass
      AND tgname='cotizacion_conceptos_auditoria' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='public.cotizacion_revisiones'::regclass
      AND tgname='cotizacion_revisiones_auditoria' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='public.cotizacion_archivos'::regclass
      AND tgname='cotizacion_archivos_auditoria' AND NOT tgisinternal
  ) THEN RAISE EXCEPTION 'Preflight fallido: triggers de auditoría ausentes'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.cotizacion_revisiones'::regclass
      AND t.tgname='cotizacion_revision_proteger' AND NOT t.tgisinternal
      AND t.tgfoid='public.cotizaciones_proteger_revision()'::regprocedure
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.cotizacion_conceptos'::regclass
      AND t.tgname='cotizacion_conceptos_proteger' AND NOT t.tgisinternal
      AND t.tgfoid='public.cotizaciones_proteger_conceptos()'::regprocedure
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.cotizacion_aceptaciones'::regclass
      AND t.tgname='cotizacion_aceptacion_append_only' AND NOT t.tgisinternal
      AND t.tgfoid='public.cotizaciones_proteger_aceptacion()'::regprocedure
  ) THEN RAISE EXCEPTION 'Preflight fallido: faltan protecciones históricas o no coinciden sus funciones'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies p WHERE p.schemaname='public'
      AND p.tablename = ANY(ARRAY['cotizaciones','cotizacion_revisiones',
        'cotizacion_conceptos','cotizacion_aceptaciones','cotizacion_archivos'])
  ) THEN RAISE EXCEPTION 'Preflight fallido: políticas RLS inesperadas en tablas API-only'; END IF;
  IF NOT has_function_privilege('service_role',
       'public.cotizacion_nueva_revision(uuid)','EXECUTE')
     OR has_function_privilege('anon','public.cotizacion_nueva_revision(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.cotizacion_nueva_revision(uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role',
       'public.cotizacion_cancelar(uuid,text)','EXECUTE')
     OR has_function_privilege('anon','public.cotizacion_cancelar(uuid,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.cotizacion_cancelar(uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Preflight fallido: ACL de RPC existente no coincide';
  END IF;
  IF NOT has_function_privilege('service_role','public.cotizacion_aceptar(uuid,uuid,text)','EXECUTE')
     OR has_function_privilege('anon','public.cotizacion_aceptar(uuid,uuid,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.cotizacion_aceptar(uuid,uuid,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.cotizacion_emitir(uuid,integer)','EXECUTE')
     OR has_function_privilege('anon','public.cotizacion_emitir(uuid,integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.cotizacion_emitir(uuid,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.cotizacion_guardar_borrador(uuid,integer,text,jsonb)','EXECUTE')
     OR has_function_privilege('anon','public.cotizacion_guardar_borrador(uuid,integer,text,jsonb)','EXECUTE')
     OR has_function_privilege('authenticated','public.cotizacion_guardar_borrador(uuid,integer,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Preflight fallido: ACL de aceptación, emisión o borrador no coincide';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_aceptaciones
    GROUP BY cotizacion_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Preflight fallido: una cotización ya tiene más de una aceptación';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_aceptaciones
    WHERE documento_corto_id IS NOT NULL
    GROUP BY documento_corto_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Preflight fallido: revisar vínculos de aceptación existentes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_aceptaciones a
    JOIN public.cotizaciones q ON q.id=a.cotizacion_id
    JOIN public.documentos_cortos d ON d.id=a.documento_corto_id
    WHERE a.documento_corto_id IS NOT NULL
      AND q.unidad_id IS DISTINCT FROM d.unidad_id
  ) THEN
    RAISE EXCEPTION 'Preflight fallido: hay aceptaciones históricas ligadas a otra unidad';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cotizacion_conceptos'::regclass
      AND conname='cotizacion_conceptos_tipo_check')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cotizacion_conceptos'::regclass
      AND conname='cotizacion_conceptos_check4')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cotizacion_conceptos'::regclass
      AND conname='cotizacion_conceptos_revision_id_accesorio_id_key')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cotizacion_aceptaciones'::regclass
      AND conname='cotizacion_aceptaciones_documento_corto_id_key') THEN
    RAISE EXCEPTION 'Preflight fallido: restricciones base no coinciden con la migración F9.7';
  END IF;
END
$$;

-- Verificación completa de ACL: tablas API-only, ninguna lectura directa para
-- anon/authenticated y ninguna escritura directa para service_role.
DO $$
DECLARE t text; p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cotizaciones','cotizacion_revisiones',
    'cotizacion_conceptos','cotizacion_aceptaciones','cotizacion_archivos'] LOOP
    FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
      IF has_table_privilege('anon','public.'||t,p)
         OR has_table_privilege('authenticated','public.'||t,p) THEN
        RAISE EXCEPTION 'Preflight: anon/authenticated tiene privilegio % en %',p,t;
      END IF;
      IF p<>'SELECT' AND has_table_privilege('service_role','public.'||t,p) THEN
        RAISE EXCEPTION 'Preflight: service_role tiene escritura directa (% en %)',p,t;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT has_table_privilege('service_role','public.cotizaciones','SELECT')
     OR NOT has_table_privilege('service_role','public.cotizacion_revisiones','SELECT')
     OR NOT has_table_privilege('service_role','public.cotizacion_conceptos','SELECT')
     OR NOT has_table_privilege('service_role','public.cotizacion_aceptaciones','SELECT')
     OR NOT has_table_privilege('service_role','public.cotizacion_archivos','SELECT') THEN
    RAISE EXCEPTION 'Preflight: service_role debe conservar SELECT para el repositorio';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Estructura incremental. Los nombres comerciales históricos existentes
--    permanecen intactos; las nuevas revisiones guardan el destinatario aparte.
-- ---------------------------------------------------------------------------
ALTER TABLE public.cotizaciones
  ALTER COLUMN unidad_id DROP NOT NULL,
  ALTER COLUMN cliente_id DROP NOT NULL,
  ADD COLUMN cotizacion_origen_id uuid NULL,
  ADD COLUMN documento_corto_id uuid NULL
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  ADD CONSTRAINT cotizaciones_origen_fk
    FOREIGN KEY (cotizacion_origen_id)
    REFERENCES public.cotizaciones(id) ON DELETE RESTRICT,
  ADD CONSTRAINT cotizaciones_origen_no_propia_check
    CHECK (cotizacion_origen_id IS DISTINCT FROM id);

CREATE INDEX cotizaciones_origen_idx
  ON public.cotizaciones (cotizacion_origen_id)
  WHERE cotizacion_origen_id IS NOT NULL;
CREATE INDEX cotizaciones_documento_corto_idx
  ON public.cotizaciones(documento_corto_id)
  WHERE documento_corto_id IS NOT NULL;

-- Las aceptaciones históricas ya vinculadas se reflejan en el nuevo vínculo
-- de contexto de cotización. El cambio queda en auditoría como migración.
SELECT set_config('app.actor_tipo','sistema',true);
SELECT set_config('app.actor_id','',true);
UPDATE public.cotizaciones q
SET documento_corto_id = a.documento_corto_id
FROM public.cotizacion_aceptaciones a
WHERE a.cotizacion_id = q.id
  AND a.documento_corto_id IS NOT NULL
  AND q.documento_corto_id IS NULL;

COMMENT ON COLUMN public.cotizaciones.cliente_id IS
  'Cliente maestro comercial opcional; no determina al destinatario de la revisión ni debe copiarse desde la unidad.';
COMMENT ON COLUMN public.cotizaciones.unidad_id IS
  'Unidad opcional. Una vez asignada no se puede cambiar; cotizaciones complementarias comparten la unidad identificada.';
COMMENT ON COLUMN public.cotizaciones.cotizacion_origen_id IS
  'Cotización aceptada base de la que deriva una complementaria; inmutable y acíclica.';
COMMENT ON COLUMN public.cotizaciones.documento_corto_id IS
  'Hoja de Ingreso a la que se asocia una cotización pendiente; al aceptar, debe coincidir con la Hoja de la aceptación.';

ALTER TABLE public.cotizacion_revisiones
  ALTER COLUMN cliente_nombre_snapshot DROP NOT NULL,
  ALTER COLUMN numero_serie_snapshot DROP NOT NULL,
  ADD COLUMN destinatario_nombre_snapshot text NULL,
  ADD COLUMN destinatario_telefono_snapshot text NULL,
  ADD COLUMN destinatario_correo_snapshot text NULL,
  ADD COLUMN destinatario_empresa_snapshot text NULL,
  ADD CONSTRAINT cotizacion_revision_destinatario_check
    CHECK (
      coalesce(
        nullif(btrim(destinatario_nombre_snapshot), ''),
        nullif(btrim(cliente_nombre_snapshot), '')
      ) IS NOT NULL
    ) NOT VALID;

ALTER TABLE public.cotizacion_revisiones
  VALIDATE CONSTRAINT cotizacion_revision_destinatario_check;

COMMENT ON COLUMN public.cotizacion_revisiones.destinatario_nombre_snapshot IS
  'Nombre comercial obligatorio congelado por revisión; las filas históricas usan cliente_nombre_snapshot como compatibilidad.';
COMMENT ON COLUMN public.cotizacion_revisiones.destinatario_telefono_snapshot IS
  'Teléfono opcional del destinatario al emitir esta revisión; snapshot histórico.';
COMMENT ON COLUMN public.cotizacion_revisiones.destinatario_correo_snapshot IS
  'Correo opcional del destinatario al emitir esta revisión; snapshot histórico.';
COMMENT ON COLUMN public.cotizacion_revisiones.destinatario_empresa_snapshot IS
  'Empresa opcional del destinatario al emitir esta revisión; snapshot histórico.';
ALTER TABLE public.cotizacion_conceptos
  DROP CONSTRAINT cotizacion_conceptos_tipo_check,
  DROP CONSTRAINT cotizacion_conceptos_check4,
  ADD CONSTRAINT cotizacion_conceptos_tipo_check
    CHECK (tipo IN (
      'CARROCERIA', 'ACCESORIO', 'CARGO_ESPECIAL',
      'REPARACION', 'MODIFICACION', 'INSTALACION'
    )),
  ADD CONSTRAINT cotizacion_conceptos_referencia_check
    CHECK (
      (tipo = 'CARROCERIA'
        AND configuracion_id IS NOT NULL AND accesorio_id IS NULL)
      OR (tipo IN ('ACCESORIO', 'CARGO_ESPECIAL')
        AND configuracion_id IS NULL AND accesorio_id IS NOT NULL)
      OR (tipo IN ('REPARACION', 'MODIFICACION')
        AND configuracion_id IS NULL AND accesorio_id IS NULL)
      OR (tipo = 'INSTALACION' AND configuracion_id IS NULL)
    ),
  ADD CONSTRAINT cotizacion_concepto_manual_auditable_check
    CHECK (
      tipo NOT IN ('REPARACION', 'MODIFICACION', 'INSTALACION')
      OR (motivo_precio_manual IS NOT NULL AND precio_manual_por IS NOT NULL)
    ),
  ADD COLUMN modo_captura_precio text NULL,
  ADD COLUMN precio_unitario_capturado numeric(14,4) NULL,
  ADD COLUMN accion_alcance text NULL,
  ADD COLUMN concepto_referencia_id uuid NULL,
  ADD COLUMN cantidad_origen_afectada numeric(12,3) NULL,
  ADD COLUMN motivo_ajuste text NULL,
  ADD COLUMN impacto_bruto numeric(14,2) NULL,
  ADD COLUMN impacto_neto numeric(14,2) NULL,
  ADD COLUMN impacto_iva numeric(14,2) NULL,
  ADD CONSTRAINT cotizacion_concepto_precio_captura_check CHECK (
    (modo_captura_precio IS NULL AND precio_unitario_capturado IS NULL)
    OR (modo_captura_precio IN ('INCLUYE_IVA','MAS_IVA')
        AND precio_unitario_capturado IS NOT NULL
        AND precio_unitario_capturado >= 0)
  ) NOT VALID,
  ADD CONSTRAINT cotizacion_concepto_accion_check CHECK (
    (accion_alcance IS NULL AND concepto_referencia_id IS NULL
      AND motivo_ajuste IS NULL)
    OR (accion_alcance = 'AUTORIZAR' AND concepto_referencia_id IS NULL
      AND motivo_ajuste IS NULL)
    OR (accion_alcance IN ('AJUSTAR','RETIRAR','REEMPLAZAR')
      AND concepto_referencia_id IS NOT NULL
      AND nullif(btrim(motivo_ajuste),'') IS NOT NULL)
  ) NOT VALID,
  ADD CONSTRAINT cotizacion_concepto_referencia_fk
    FOREIGN KEY(concepto_referencia_id)
    REFERENCES public.cotizacion_conceptos(id) ON DELETE RESTRICT,
  ADD CONSTRAINT cotizacion_concepto_no_autorreferencia_check
    CHECK (concepto_referencia_id IS DISTINCT FROM id),
  ADD CONSTRAINT cotizacion_concepto_impactos_check CHECK (
    (impacto_bruto IS NULL AND impacto_neto IS NULL AND impacto_iva IS NULL)
    OR (impacto_bruto IS NOT NULL AND impacto_neto IS NOT NULL AND impacto_iva IS NOT NULL
      AND round(impacto_neto + impacto_iva,2) = impacto_bruto)
  ) NOT VALID,
  ADD CONSTRAINT cotizacion_concepto_cantidad_origen_check CHECK (
    cantidad_origen_afectada IS NULL OR cantidad_origen_afectada > 0
  ) NOT VALID;

ALTER TABLE public.cotizacion_revisiones
  DROP CONSTRAINT cotizacion_revisiones_subtotal_bruto_check,
  DROP CONSTRAINT cotizacion_revisiones_neto_check,
  DROP CONSTRAINT cotizacion_revisiones_iva_check,
  DROP CONSTRAINT cotizacion_revisiones_total_bruto_check,
  ADD CONSTRAINT cotizacion_revision_totales_firmados_check CHECK (
    round(neto + iva,2) = total_bruto AND total_bruto = subtotal_bruto
  );

-- La unicidad por accesorio impedía registrar en una revisión la reversión y
-- sustitución del mismo accesorio. Los UUID de fila son la identidad inequívoca;
-- acciones repetidas se limitan por referencia y validación transaccional.
ALTER TABLE public.cotizacion_conceptos
  DROP CONSTRAINT cotizacion_conceptos_revision_id_accesorio_id_key;
CREATE INDEX cotizacion_concepto_referencia_idx
  ON public.cotizacion_conceptos(concepto_referencia_id)
  WHERE concepto_referencia_id IS NOT NULL;
CREATE UNIQUE INDEX cotizacion_concepto_una_sustitucion_idx
  ON public.cotizacion_conceptos(revision_id,concepto_referencia_id)
  WHERE accion_alcance IN ('AJUSTAR','REEMPLAZAR');
ALTER TABLE public.cotizacion_conceptos
  VALIDATE CONSTRAINT cotizacion_concepto_precio_captura_check,
  VALIDATE CONSTRAINT cotizacion_concepto_accion_check,
  VALIDATE CONSTRAINT cotizacion_concepto_impactos_check,
  VALIDATE CONSTRAINT cotizacion_concepto_cantidad_origen_check;

COMMENT ON COLUMN public.cotizacion_conceptos.precio_unitario_capturado IS
  'Monto unitario tal como se capturó. NULL en filas históricas significa que aplica el contrato anterior de precio bruto con IVA incluido.';
COMMENT ON COLUMN public.cotizacion_conceptos.modo_captura_precio IS
  'INCLUYE_IVA o MAS_IVA. Valores NULL corresponden a conceptos históricos del contrato bruto anterior.';
COMMENT ON COLUMN public.cotizacion_conceptos.impacto_bruto IS
  'Impacto comercial firmado de esta fila: alta positiva, retiro negativo, ajuste/reemplazo igual al delta respecto al concepto referenciado.';
COMMENT ON COLUMN public.cotizacion_conceptos.concepto_referencia_id IS
  'Concepto aceptado que se ajusta, retira o reemplaza. La fila fuente permanece inmutable.';
COMMENT ON COLUMN public.cotizacion_conceptos.accion_alcance IS
  'AUTORIZAR agrega alcance; AJUSTAR/REEMPLAZAR sustituyen su concepto fuente; RETIRAR descuenta una cantidad autorizada.';

CREATE OR REPLACE FUNCTION public.cotizacion_concepto_validar_y_calcular()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE v_quote uuid; v_source public.cotizacion_conceptos%ROWTYPE;
        v_source_quote uuid; v_source_action text; v_remaining numeric;
        v_retiros numeric; v_superseded boolean; v_unit_bruto numeric;
        v_gross numeric; v_net numeric; v_tax numeric;
        v_source_gross numeric; v_source_net numeric; v_source_tax numeric;
BEGIN
  -- Redondeo monetario uniforme: unidad bruta a 4 decimales; importe de línea
  -- a centavos; neto a centavos por extracción desde el bruto redondeado; IVA
  -- como residuo para garantizar neto + IVA = bruto en cada línea.
  IF TG_OP='UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'El identificador único del concepto es inmutable';
  END IF;
  IF TG_OP='UPDATE' AND OLD.concepto_referencia_id IS DISTINCT FROM NEW.concepto_referencia_id THEN
    RAISE EXCEPTION 'La referencia de un concepto compensatorio es inmutable';
  END IF;
  NEW.accion_alcance := coalesce(NEW.accion_alcance,'AUTORIZAR');
  NEW.modo_captura_precio := coalesce(NEW.modo_captura_precio,'INCLUYE_IVA');
  NEW.precio_unitario_capturado := coalesce(NEW.precio_unitario_capturado,NEW.precio_unitario_bruto);
  IF NEW.modo_captura_precio='MAS_IVA' THEN
    v_unit_bruto := round(NEW.precio_unitario_capturado*(1+NEW.tasa_iva),4);
  ELSIF NEW.modo_captura_precio='INCLUYE_IVA' THEN
    v_unit_bruto := NEW.precio_unitario_capturado;
  ELSE
    RAISE EXCEPTION 'Modo de captura de precio inválido';
  END IF;
  NEW.precio_unitario_bruto := v_unit_bruto;
  NEW.importe_bruto := round(NEW.cantidad*v_unit_bruto,2);
  NEW.neto := round(NEW.importe_bruto/(1+NEW.tasa_iva),2);
  NEW.iva := NEW.importe_bruto-NEW.neto;
  SELECT r.cotizacion_id INTO v_quote FROM public.cotizacion_revisiones r
    WHERE r.id=NEW.revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión del concepto inexistente'; END IF;

  IF NEW.accion_alcance='AUTORIZAR' THEN
    IF NEW.concepto_referencia_id IS NOT NULL OR NEW.motivo_ajuste IS NOT NULL THEN
      RAISE EXCEPTION 'Una autorización nueva no lleva referencia de ajuste';
    END IF;
    NEW.impacto_bruto:=NEW.importe_bruto;
    NEW.impacto_neto:=NEW.neto;
    NEW.impacto_iva:=NEW.iva;
    NEW.cantidad_origen_afectada:=NULL;
    RETURN NEW;
  END IF;
  IF NEW.accion_alcance NOT IN ('AJUSTAR','RETIRAR','REEMPLAZAR')
     OR NEW.concepto_referencia_id IS NULL
     OR nullif(btrim(NEW.motivo_ajuste),'') IS NULL THEN
    RAISE EXCEPTION 'La acción compensatoria requiere referencia y motivo';
  END IF;
  SELECT c.* INTO v_source FROM public.cotizacion_conceptos c
  JOIN public.cotizacion_revisiones sr ON sr.id=c.revision_id AND sr.estado='ACEPTADA'
  WHERE c.id=NEW.concepto_referencia_id FOR SHARE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'El concepto de referencia no está autorizado'; END IF;
  SELECT r.cotizacion_id,coalesce(c.accion_alcance,'AUTORIZAR')
    INTO v_source_quote,v_source_action
  FROM public.cotizacion_revisiones r JOIN public.cotizacion_conceptos c ON c.revision_id=r.id
  WHERE c.id=v_source.id;
  IF v_source_action='RETIRAR' THEN RAISE EXCEPTION 'No se puede ajustar un retiro'; END IF;
  IF NOT EXISTS (
    WITH RECURSIVE ancestors(id,cotizacion_origen_id) AS (
      SELECT q.id,q.cotizacion_origen_id FROM public.cotizaciones q WHERE q.id=v_quote
      UNION ALL SELECT p.id,p.cotizacion_origen_id FROM public.cotizaciones p
      JOIN ancestors a ON p.id=a.cotizacion_origen_id
    ) SELECT 1 FROM ancestors WHERE id=v_source_quote
  ) THEN RAISE EXCEPTION 'El concepto debe pertenecer a la cotización origen o su familia'; END IF;
  SELECT coalesce(sum(c.cantidad),0) INTO v_retiros
  FROM public.cotizacion_conceptos c JOIN public.cotizacion_revisiones r
    ON r.id=c.revision_id AND r.estado='ACEPTADA'
  WHERE c.concepto_referencia_id=v_source.id AND c.accion_alcance='RETIRAR';
  SELECT EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos c
    JOIN public.cotizacion_revisiones r ON r.id=c.revision_id AND r.estado='ACEPTADA'
    WHERE c.concepto_referencia_id=v_source.id
      AND c.accion_alcance IN ('AJUSTAR','REEMPLAZAR')
  ) INTO v_superseded;
  v_remaining:=v_source.cantidad-v_retiros;
  IF v_superseded OR v_remaining<=0 THEN RAISE EXCEPTION 'El concepto ya fue sustituido o retirado'; END IF;
  IF NEW.accion_alcance='RETIRAR' THEN
    IF NEW.cantidad<=0 OR NEW.cantidad>v_remaining THEN
      RAISE EXCEPTION 'La cantidad a retirar excede la cantidad autorizada disponible';
    END IF;
    NEW.tipo:=v_source.tipo;
    NEW.configuracion_id:=v_source.configuracion_id;
    NEW.accesorio_id:=v_source.accesorio_id;
    NEW.tarifa_fabricacion_id:=v_source.tarifa_fabricacion_id;
    NEW.tarifa_accesorio_id:=v_source.tarifa_accesorio_id;
    NEW.descripcion_snapshot:=v_source.descripcion_snapshot;
    NEW.modalidad:=v_source.modalidad;
    NEW.modo_captura_precio:=coalesce(v_source.modo_captura_precio,'INCLUYE_IVA');
    NEW.precio_unitario_capturado:=coalesce(v_source.precio_unitario_capturado,v_source.precio_unitario_bruto);
    NEW.precio_unitario_bruto:=v_source.precio_unitario_bruto;
    NEW.tasa_iva:=v_source.tasa_iva;
    NEW.importe_bruto:=round(NEW.cantidad*NEW.precio_unitario_bruto,2);
    NEW.neto:=round(NEW.importe_bruto/(1+NEW.tasa_iva),2);
    NEW.iva:=NEW.importe_bruto-NEW.neto;
    NEW.impacto_bruto:=-NEW.importe_bruto;
    NEW.impacto_neto:=-NEW.neto;
    NEW.impacto_iva:=-NEW.iva;
    NEW.cantidad_origen_afectada:=NEW.cantidad;
    RETURN NEW;
  END IF;
  v_source_gross:=round(v_remaining*v_source.precio_unitario_bruto,2);
  v_source_net:=round(v_source_gross/(1+v_source.tasa_iva),2);
  v_source_tax:=v_source_gross-v_source_net;
  NEW.impacto_bruto:=NEW.importe_bruto-v_source_gross;
  NEW.impacto_neto:=NEW.neto-v_source_net;
  NEW.impacto_iva:=NEW.iva-v_source_tax;
  NEW.cantidad_origen_afectada:=v_remaining;
  RETURN NEW;
END
$$;

CREATE TRIGGER cotizacion_concepto_compensatorio_validar
BEFORE INSERT OR UPDATE ON public.cotizacion_conceptos
FOR EACH ROW EXECUTE FUNCTION public.cotizacion_concepto_validar_y_calcular();

ALTER TABLE public.cotizacion_aceptaciones
  DROP CONSTRAINT cotizacion_aceptaciones_documento_corto_id_key,
  ADD CONSTRAINT cotizacion_aceptaciones_cotizacion_id_key
    UNIQUE (cotizacion_id);

CREATE INDEX cotizacion_aceptaciones_documento_corto_idx
  ON public.cotizacion_aceptaciones (documento_corto_id)
  WHERE documento_corto_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Relaciones de cotizaciones complementarias.
--    La FK impide huérfanos; este trigger impide ciclos, reasignación del padre
--    y mezcla de vehículos identificados dentro de una misma familia.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cotizaciones_validar_relacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE v_ciclo boolean;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.cotizacion_origen_id IS DISTINCT FROM OLD.cotizacion_origen_id THEN
    RAISE EXCEPTION 'El origen de una cotización complementaria es inmutable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.unidad_id IS NOT NULL
     AND NEW.unidad_id IS DISTINCT FROM OLD.unidad_id THEN
    RAISE EXCEPTION 'La unidad de una cotización identificada no se puede reasignar';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.documento_corto_id IS NOT NULL
     AND NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id THEN
    RAISE EXCEPTION 'La Hoja de Ingreso asociada a una cotización es inmutable';
  END IF;
  IF NEW.cotizacion_origen_id IS NOT NULL THEN
    IF NEW.cotizacion_origen_id IS NOT DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'Una cotización no puede ser origen de sí misma';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.cotizaciones p
      WHERE p.id = NEW.cotizacion_origen_id AND p.cancelada_en IS NULL
    ) THEN
      RAISE EXCEPTION 'La cotización de origen no existe o está cancelada';
    END IF;
    IF TG_OP='INSERT' AND NOT EXISTS (
      SELECT 1 FROM public.cotizacion_aceptaciones a
      WHERE a.cotizacion_id=NEW.cotizacion_origen_id
    ) THEN
      RAISE EXCEPTION 'La cotización de origen debe estar aceptada';
    END IF;
    WITH RECURSIVE anc(id, origen_id, visitados) AS (
      SELECT p.id, p.cotizacion_origen_id, ARRAY[p.id]
      FROM public.cotizaciones p WHERE p.id = NEW.cotizacion_origen_id
      UNION ALL
      SELECT p.id, p.cotizacion_origen_id, a.visitados || p.id
      FROM public.cotizaciones p
      JOIN anc a ON p.id = a.origen_id
      WHERE NOT p.id = ANY(a.visitados)
    )
    SELECT coalesce(bool_or(id = NEW.id), false) INTO v_ciclo FROM anc;
    IF v_ciclo THEN RAISE EXCEPTION 'La relación produciría un ciclo de cotizaciones'; END IF;
    IF NEW.unidad_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.cotizaciones p
      WHERE p.id = NEW.cotizacion_origen_id
        AND p.unidad_id IS NOT NULL AND p.unidad_id <> NEW.unidad_id
    ) THEN
      RAISE EXCEPTION 'La cotización complementaria debe corresponder al mismo vehículo';
    END IF;
  END IF;
  IF NEW.unidad_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.cotizaciones h
    JOIN public.cotizaciones f ON f.cotizacion_origen_id = h.id
    WHERE (h.id = NEW.id OR f.id = NEW.id)
      AND coalesce(h.unidad_id, f.unidad_id) IS NOT NULL
      AND h.unidad_id IS NOT NULL AND f.unidad_id IS NOT NULL
      AND h.unidad_id <> f.unidad_id
  ) THEN
    RAISE EXCEPTION 'Las cotizaciones complementarias deben compartir vehículo';
  END IF;
  IF NEW.documento_corto_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.documentos_cortos d
    WHERE d.id=NEW.documento_corto_id AND d.cancelado_en IS NULL
      AND d.unidad_id IS NOT NULL
      AND (NEW.unidad_id IS NULL OR NEW.unidad_id=d.unidad_id)
  ) THEN
    RAISE EXCEPTION 'La Hoja de Ingreso debe estar activa y corresponder al vehículo';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS cotizaciones_relacion_validar ON public.cotizaciones;
CREATE TRIGGER cotizaciones_relacion_validar
BEFORE INSERT OR UPDATE OF cotizacion_origen_id, unidad_id, documento_corto_id
ON public.cotizaciones
FOR EACH ROW EXECUTE FUNCTION public.cotizaciones_validar_relacion();

-- Asigna una unidad a todos los miembros relacionados cuando por primera vez
-- se identifica el vehículo. No reasigna valores previos y audita cada cambio.
CREATE OR REPLACE FUNCTION public.cotizaciones_familia_bloquear(
  p_cotizacion_id uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_root uuid; v_ids uuid[];
BEGIN
  WITH RECURSIVE anc(id, origen_id, visitados) AS (
    SELECT q.id, q.cotizacion_origen_id, ARRAY[q.id]
    FROM public.cotizaciones q WHERE q.id = p_cotizacion_id
    UNION ALL
    SELECT p.id, p.cotizacion_origen_id, a.visitados || p.id
    FROM public.cotizaciones p JOIN anc a ON p.id = a.origen_id
    WHERE NOT p.id = ANY(a.visitados)
  )
  SELECT id INTO v_root FROM anc WHERE origen_id IS NULL LIMIT 1;
  IF v_root IS NULL THEN RAISE EXCEPTION 'Cotización inexistente o cadena inconsistente'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_root::text, 0));
  WITH RECURSIVE family(id) AS (
    SELECT v_root
    UNION ALL
    SELECT c.id FROM public.cotizaciones c JOIN family f ON c.cotizacion_origen_id = f.id
  )
  SELECT array_agg(id ORDER BY id) INTO v_ids FROM family;
  PERFORM 1 FROM public.cotizaciones q WHERE q.id = ANY(v_ids) ORDER BY q.id FOR UPDATE;
  RETURN v_root;
END
$$;

CREATE OR REPLACE FUNCTION public.cotizaciones_familia_asignar_unidad(
  p_cotizacion_id uuid, p_unidad_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_root uuid; v_ids uuid[];
BEGIN
  IF p_unidad_id IS NULL THEN RAISE EXCEPTION 'La unidad destino es obligatoria'; END IF;
  v_root := public.cotizaciones_familia_bloquear(p_cotizacion_id);
  WITH RECURSIVE family(id) AS (
    SELECT v_root
    UNION ALL
    SELECT c.id FROM public.cotizaciones c JOIN family f ON c.cotizacion_origen_id=f.id
  ) SELECT array_agg(id ORDER BY id) INTO v_ids FROM family;
  PERFORM 1 FROM public.unidades WHERE id = p_unidad_id AND activo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La unidad no existe o está inactiva'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizaciones q
    WHERE q.id = ANY(v_ids) AND q.unidad_id IS NOT NULL AND q.unidad_id <> p_unidad_id
  ) THEN RAISE EXCEPTION 'La familia de cotizaciones ya está vinculada a otro vehículo'; END IF;
  UPDATE public.cotizaciones SET unidad_id = p_unidad_id
  WHERE id = ANY(v_ids) AND unidad_id IS NULL;
END
$$;

-- Alta flexible, con snapshots independientes del cliente maestro y del vehículo.
-- La antigua cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid) se conserva para
-- compatibilidad de clientes API anteriores; el backend nuevo usará esta RPC.
CREATE OR REPLACE FUNCTION public.cotizacion_crear_flexible(
  p_unidad_id uuid,
  p_cliente_id uuid,
  p_modelo_id uuid,
  p_configuracion_id uuid,
  p_vigencia_dias integer,
  p_clave_idempotencia uuid,
  p_destinatario_nombre text,
  p_destinatario_telefono text DEFAULT NULL,
  p_destinatario_correo text DEFAULT NULL,
  p_destinatario_empresa text DEFAULT NULL,
  p_cotizacion_origen_id uuid DEFAULT NULL
) RETURNS TABLE(cotizacion_id uuid, revision_id uuid, folio_formateado text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_cliente_nombre text; v_serie text; v_marca text;
        v_modelo text; v_anio smallint; v_familia uuid; v_parent_unit uuid;
        v_folio bigint; v_cot uuid; v_rev uuid; v_existing public.cotizaciones%ROWTYPE;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','crear');
  IF p_vigencia_dias NOT BETWEEN 1 AND 365 OR p_clave_idempotencia IS NULL
     OR nullif(btrim(p_destinatario_nombre),'') IS NULL THEN
    RAISE EXCEPTION 'Vigencia, idempotencia y nombre del destinatario son obligatorios';
  END IF;
  IF (p_modelo_id IS NULL) IS DISTINCT FROM (p_configuracion_id IS NULL) THEN
    RAISE EXCEPTION 'Modelo y configuración deben capturarse juntos';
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
$$;

-- Guarda conceptos manuales junto con los conceptos de catálogo existentes.
-- p_trabajos acepta un array de objetos:
-- {tipo,descripcion,cantidad,modalidad,precio_unitario_capturado,
--  modo_captura_precio,tasa_iva,motivo,accesorio_id?,accion_alcance?,
--  concepto_referencia_id?,motivo_ajuste?}. Los importes contables canónicos
-- se calculan en PostgreSQL; un ajuste/retiro/reemplazo referencia un concepto
-- aceptado y conserva la fila original.
CREATE OR REPLACE FUNCTION public.cotizacion_guardar_borrador_flexible(
  p_revision_id uuid, p_version_esperada integer,
  p_observaciones text, p_accesorios jsonb DEFAULT '[]'::jsonb,
  p_trabajos jsonb DEFAULT '[]'::jsonb
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_quote uuid; v_config uuid; v_version integer;
        v_item jsonb; v_tipo text; v_desc text; v_modalidad text;
        v_qty numeric; v_price numeric; v_rate numeric; v_gross numeric;
        v_net numeric; v_tax numeric; v_reason text; v_accessory uuid;
        v_new_version integer; v_mode text; v_action text; v_reference uuid;
        v_adjustment_reason text;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','editar_borrador');
  IF jsonb_typeof(p_accesorios) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_trabajos) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'accesorios y trabajos deben ser arreglos JSON';
  END IF;
  SELECT r.cotizacion_id,r.configuracion_id,r.version_borrador
    INTO v_quote,v_config,v_version
  FROM public.cotizacion_revisiones r WHERE r.id = p_revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión inexistente'; END IF;
  IF v_config IS NOT NULL THEN
    v_new_version := public.cotizacion_guardar_borrador(
      p_revision_id,p_version_esperada,p_observaciones,p_accesorios
    );
  ELSE
    IF jsonb_array_length(p_accesorios) > 0 THEN
      RAISE EXCEPTION 'Los accesorios de catálogo requieren una configuración aplicable';
    END IF;
    PERFORM 1 FROM public.cotizaciones q
    WHERE q.id = v_quote AND q.cancelada_en IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
    PERFORM 1 FROM public.cotizacion_revisiones r
    WHERE r.id = p_revision_id AND r.estado = 'BORRADOR'
      AND r.version_borrador = p_version_esperada FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Borrador obsoleto o no editable' USING ERRCODE='40001'; END IF;
    DELETE FROM public.cotizacion_conceptos WHERE revision_id = p_revision_id;
    v_new_version := p_version_esperada + 1;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_trabajos)
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR EXISTS (
         SELECT 1 FROM jsonb_object_keys(v_item) k(key)
         WHERE key NOT IN ('tipo','descripcion','cantidad','modalidad',
                           'precio_unitario_bruto','precio_unitario_capturado',
                           'modo_captura_precio','tasa_iva','motivo','accesorio_id',
                           'accion_alcance','concepto_referencia_id','motivo_ajuste')
       ) THEN
      RAISE EXCEPTION 'Objeto de trabajo manual inválido';
    END IF;
    v_tipo := upper(btrim(v_item->>'tipo'));
    v_desc := nullif(btrim(v_item->>'descripcion'),'');
    v_modalidad := upper(btrim(v_item->>'modalidad'));
    v_qty := (v_item->>'cantidad')::numeric;
    v_price := coalesce((v_item->>'precio_unitario_capturado')::numeric,
                        (v_item->>'precio_unitario_bruto')::numeric);
    v_rate := (v_item->>'tasa_iva')::numeric;
    v_reason := nullif(btrim(v_item->>'motivo'),'');
    v_accessory := nullif(v_item->>'accesorio_id','')::uuid;
    v_mode := coalesce(upper(btrim(v_item->>'modo_captura_precio')),'INCLUYE_IVA');
    v_action := coalesce(upper(btrim(v_item->>'accion_alcance')),'AUTORIZAR');
    v_reference := nullif(v_item->>'concepto_referencia_id','')::uuid;
    v_adjustment_reason := nullif(btrim(v_item->>'motivo_ajuste'),'');
    IF v_tipo NOT IN ('REPARACION','MODIFICACION','INSTALACION')
       OR v_desc IS NULL OR v_qty IS NULL OR v_qty <= 0
       OR v_modalidad NOT IN ('FIJO','PIEZA','PIE_LINEAL')
       OR v_price IS NULL OR v_price < 0 OR v_rate IS NULL OR v_rate NOT BETWEEN 0 AND 1
       OR v_mode NOT IN ('INCLUYE_IVA','MAS_IVA')
       OR v_action NOT IN ('AUTORIZAR','AJUSTAR','RETIRAR','REEMPLAZAR')
       OR (v_action='AUTORIZAR' AND v_reference IS NOT NULL)
       OR (v_action<>'AUTORIZAR' AND
           (v_reference IS NULL OR v_adjustment_reason IS NULL))
       OR (v_tipo IN ('REPARACION','MODIFICACION','INSTALACION')
           AND v_reason IS NULL AND v_action='AUTORIZAR') THEN
      RAISE EXCEPTION 'Concepto manual inválido: requiere tipo, descripción, cantidad, modalidad, precio, IVA y motivo';
    END IF;
    IF v_tipo IN ('REPARACION','MODIFICACION') AND v_accessory IS NOT NULL THEN
      RAISE EXCEPTION 'Reparación y modificación no aceptan accesorio vinculado';
    END IF;
    v_gross := round(v_qty * v_price,2);
    v_net := round(v_gross / (1 + v_rate),2);
    v_tax := v_gross - v_net;
    INSERT INTO public.cotizacion_conceptos(
      revision_id,tipo,accesorio_id,descripcion_snapshot,modalidad,cantidad,
      precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,
      motivo_precio_manual,precio_manual_por,modo_captura_precio,
      precio_unitario_capturado,accion_alcance,concepto_referencia_id,motivo_ajuste
    ) VALUES (
      p_revision_id,v_tipo,v_accessory,v_desc,v_modalidad,v_qty,
      v_price,v_gross,v_rate,v_net,v_tax,
      CASE WHEN v_reason IS NOT NULL OR v_tipo IN ('REPARACION','MODIFICACION','INSTALACION')
        THEN coalesce(v_reason,v_adjustment_reason) ELSE NULL END,
      CASE WHEN v_reason IS NOT NULL OR v_tipo IN ('REPARACION','MODIFICACION','INSTALACION')
        THEN v_actor ELSE NULL END,
      v_mode,v_price,v_action,v_reference,v_adjustment_reason
    );
  END LOOP;

  UPDATE public.cotizacion_revisiones r
  SET observaciones = p_observaciones,
      version_borrador = CASE WHEN v_config IS NULL THEN v_new_version ELSE r.version_borrador END,
      subtotal_bruto = t.bruto, neto = t.neto, iva = t.iva, total_bruto = t.bruto
  FROM (
    SELECT coalesce(sum(coalesce(impacto_bruto,importe_bruto)),0)::numeric(14,2) bruto,
           coalesce(sum(coalesce(impacto_neto,neto)),0)::numeric(14,2) neto,
           coalesce(sum(coalesce(impacto_iva,iva)),0)::numeric(14,2) iva
    FROM public.cotizacion_conceptos WHERE revision_id = p_revision_id
  ) t WHERE r.id = p_revision_id;
  IF v_config IS NOT NULL THEN
    SELECT version_borrador INTO v_new_version
    FROM public.cotizacion_revisiones WHERE id = p_revision_id;
  END IF;
  RETURN v_new_version;
END
$$;

-- La transición de aceptación permanece en la RPC original. Esta función solo
-- cambia el punto de creación de revisiones: una aceptación obliga a abrir otra
-- cotización complementaria, no a reescribir la cotización aceptada.
CREATE OR REPLACE FUNCTION public.cotizacion_nueva_revision(p_cotizacion_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_last public.cotizacion_revisiones%ROWTYPE; v_id uuid;
        v_bruto numeric; v_neto numeric; v_iva numeric;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','crear');
  PERFORM 1 FROM public.cotizaciones q
  WHERE q.id = p_cotizacion_id AND q.cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a WHERE a.cotizacion_id=p_cotizacion_id) THEN
    RAISE EXCEPTION 'La cotización aceptada es histórica; cree una cotización complementaria';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_revisiones r
             WHERE r.cotizacion_id=p_cotizacion_id AND r.estado='BORRADOR') THEN
    RAISE EXCEPTION 'Ya existe un borrador';
  END IF;
  SELECT * INTO v_last FROM public.cotizacion_revisiones r
  WHERE r.cotizacion_id=p_cotizacion_id ORDER BY r.numero_revision DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_last.estado NOT IN ('RECHAZADA','SUSTITUIDA','EMITIDA') THEN
    RAISE EXCEPTION 'La revisión más reciente no permite abrir otra';
  END IF;
  INSERT INTO public.cotizacion_revisiones(
    cotizacion_id,numero_revision,cliente_nombre_snapshot,numero_serie_snapshot,
    marca_snapshot,modelo_snapshot,anio_snapshot,modelo_catalogo_id,configuracion_id,
    vigencia_dias,subtotal_bruto,neto,iva,total_bruto,observaciones,
    destinatario_nombre_snapshot,destinatario_telefono_snapshot,
    destinatario_correo_snapshot,destinatario_empresa_snapshot,creada_por
  ) VALUES (
    p_cotizacion_id,v_last.numero_revision+1,v_last.cliente_nombre_snapshot,
    v_last.numero_serie_snapshot,v_last.marca_snapshot,v_last.modelo_snapshot,
    v_last.anio_snapshot,v_last.modelo_catalogo_id,v_last.configuracion_id,
    v_last.vigencia_dias,v_last.subtotal_bruto,v_last.neto,v_last.iva,
    v_last.total_bruto,v_last.observaciones,v_last.destinatario_nombre_snapshot,
    v_last.destinatario_telefono_snapshot,v_last.destinatario_correo_snapshot,
    v_last.destinatario_empresa_snapshot,v_actor
  ) RETURNING id INTO v_id;
  INSERT INTO public.cotizacion_conceptos(
    revision_id,tipo,configuracion_id,accesorio_id,tarifa_fabricacion_id,
    tarifa_accesorio_id,descripcion_snapshot,modalidad,cantidad,
    precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,
    motivo_precio_manual,precio_manual_por,modo_captura_precio,
    precio_unitario_capturado,accion_alcance,concepto_referencia_id,
    motivo_ajuste
  )
  SELECT v_id,tipo,configuracion_id,accesorio_id,tarifa_fabricacion_id,
         tarifa_accesorio_id,descripcion_snapshot,modalidad,cantidad,
         precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,
         motivo_precio_manual,precio_manual_por,modo_captura_precio,
         precio_unitario_capturado,accion_alcance,concepto_referencia_id,
         motivo_ajuste
  FROM public.cotizacion_conceptos WHERE revision_id=v_last.id;
  SELECT coalesce(sum(coalesce(impacto_bruto,importe_bruto)),0),
         coalesce(sum(coalesce(impacto_neto,neto)),0),
         coalesce(sum(coalesce(impacto_iva,iva)),0)
    INTO v_bruto,v_neto,v_iva
    FROM public.cotizacion_conceptos WHERE revision_id=v_id;
  UPDATE public.cotizacion_revisiones SET subtotal_bruto=v_bruto,
    total_bruto=v_bruto,neto=v_neto,iva=v_iva WHERE id=v_id;
  IF v_last.estado='EMITIDA' THEN
    PERFORM set_config('app.cotizacion_transicion','EMITIDA>SUSTITUIDA',true);
    UPDATE public.cotizacion_revisiones SET estado='SUSTITUIDA' WHERE id=v_last.id;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_cancelar(p_cotizacion_id uuid,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','cancelar');
  IF nullif(btrim(p_motivo),'') IS NULL THEN RAISE EXCEPTION 'La cancelación requiere motivo'; END IF;
  PERFORM 1 FROM public.cotizaciones q WHERE q.id=p_cotizacion_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente'; END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a WHERE a.cotizacion_id=p_cotizacion_id) THEN
    RAISE EXCEPTION 'Una cotización aceptada no se cancela; conserve su histórico y use una complementaria';
  END IF;
  UPDATE public.cotizaciones
  SET cancelada_en=clock_timestamp(),cancelada_por=v_actor,motivo_cancelacion=btrim(p_motivo)
  WHERE id=p_cotizacion_id AND cancelada_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o ya cancelada'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_emitir_flexible(
  p_revision_id uuid,p_version_esperada integer
) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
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
    IF v_rev.modelo_catalogo_id IS NULL OR v_rev.configuracion_id IS NULL THEN
      RAISE EXCEPTION 'Modelo y configuración deben capturarse juntos';
    END IF;
    SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c
    WHERE c.id=v_rev.configuracion_id AND c.activo FOR SHARE;
    SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m
    WHERE m.id=v_rev.modelo_catalogo_id AND m.activo;
    IF v_familia IS DISTINCT FROM v_cfg.familia_id THEN
      RAISE EXCEPTION 'Familia/modelo incompatible';
    END IF;
    SELECT r.* INTO v_rule FROM public.catalogo_reglas_modelo r
    WHERE r.modelo_id=v_rev.modelo_catalogo_id
      AND r.tipo_carroceria_id=v_cfg.tipo_carroceria_id
      AND r.vigente_desde<=v_now AND (r.vigente_hasta IS NULL OR r.vigente_hasta>v_now)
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
  IF v_unit IS NOT NULL THEN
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
$$;

-- ---------------------------------------------------------------------------
-- Aceptación transaccional de conceptos compensatorios. Se bloquean las filas
-- autorizadas en orden estable antes de comprobar cantidades/impactos; dos
-- retiros concurrentes no pueden consumir más que la cantidad restante.
-- La única actualización permitida sobre un concepto ya emitido es el recálculo
-- interno de sus columnas derivadas durante la transición protegida a aceptado.
CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_conceptos()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE v_revision uuid; v_estado text; v_accept_recalculation boolean := false;
BEGIN
  v_revision := CASE WHEN TG_OP='DELETE' THEN OLD.revision_id ELSE NEW.revision_id END;
  IF TG_OP='UPDATE' AND NEW.revision_id IS DISTINCT FROM OLD.revision_id THEN
    RAISE EXCEPTION 'El concepto no cambia de revisión';
  END IF;
  IF TG_OP='UPDATE' THEN
    SELECT estado INTO v_estado FROM public.cotizacion_revisiones WHERE id=OLD.revision_id;
    IF v_estado='EMITIDA'
       AND current_setting('app.cotizacion_transicion',true)='EMITIDA>ACEPTADA'
       AND (to_jsonb(NEW) - ARRAY[
         'impacto_bruto','impacto_neto','impacto_iva','cantidad_origen_afectada'
       ]) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY[
         'impacto_bruto','impacto_neto','impacto_iva','cantidad_origen_afectada'
       ]) THEN
      v_accept_recalculation := true;
    ELSIF v_estado IS DISTINCT FROM 'BORRADOR' THEN
      RAISE EXCEPTION 'Los conceptos emitidos no se actualizan';
    END IF;
  END IF;
  SELECT estado INTO v_estado FROM public.cotizacion_revisiones WHERE id=v_revision;
  IF TG_OP='DELETE' AND v_estado IS DISTINCT FROM 'BORRADOR' THEN
    RAISE EXCEPTION 'Los conceptos de revisiones emitidas son inmutables';
  END IF;
  IF TG_OP='INSERT' AND v_estado IS DISTINCT FROM 'BORRADOR' THEN
    RAISE EXCEPTION 'Los conceptos de revisiones emitidas son inmutables';
  END IF;
  IF TG_OP='UPDATE' AND NOT v_accept_recalculation
     AND v_estado IS DISTINCT FROM 'BORRADOR' THEN
    RAISE EXCEPTION 'Los conceptos de revisiones emitidas son inmutables';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.cotizacion_aceptar(
  p_revision_id uuid,p_archivo_id uuid DEFAULT NULL,p_nombre_aceptante text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_actor uuid; v_quote uuid; v_doc uuid; v_doc_initial uuid;
        v_rev public.cotizacion_revisiones%ROWTYPE;
        v_acc uuid; v_item record; v_source public.cotizacion_conceptos%ROWTYPE;
        v_used numeric; v_remaining numeric; v_order uuid;
        v_doc_state text; v_doc_cancelled timestamptz; v_order_state text;
        v_order_cancelled timestamptz;
        v_tot_bruto numeric; v_tot_neto numeric; v_tot_iva numeric;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  SELECT cotizacion_id INTO v_quote FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión inexistente'; END IF;
  SELECT documento_corto_id INTO v_doc_initial FROM public.cotizaciones
    WHERE id=v_quote AND cancelada_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  v_doc:=v_doc_initial;
  IF v_doc IS NOT NULL THEN
    SELECT d.estado_trabajo,d.cancelado_en INTO v_doc_state,v_doc_cancelled
      FROM public.documentos_cortos d WHERE d.id=v_doc FOR UPDATE;
    IF NOT FOUND OR v_doc_cancelled IS NOT NULL OR v_doc_state<>'en_construccion' THEN
      RAISE EXCEPTION 'No se pueden aceptar trabajos asociados a una Hoja cerrada';
    END IF;
    SELECT o.id,o.estado,o.cancelado_en INTO v_order,v_order_state,v_order_cancelled
      FROM public.ordenes_fabricacion o WHERE o.documento_corto_id=v_doc FOR UPDATE;
    IF v_order IS NOT NULL AND (v_order_state<>'en_construccion' OR v_order_cancelled IS NOT NULL) THEN
      RAISE EXCEPTION 'No se pueden aceptar trabajos para una Orden finalizada o cancelada';
    END IF;
  END IF;
  SELECT q.documento_corto_id INTO v_doc FROM public.cotizaciones q
    WHERE q.id=v_quote AND q.cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización cancelada durante la aceptación'; END IF;
  IF v_doc IS DISTINCT FROM v_doc_initial THEN
    RAISE EXCEPTION 'La asociación de Hoja cambió durante la aceptación; reintente'
      USING ERRCODE='40001';
  END IF;
  SELECT * INTO v_rev FROM public.cotizacion_revisiones
    WHERE id=p_revision_id FOR UPDATE;
  IF v_rev.estado<>'EMITIDA' OR clock_timestamp()>=v_rev.vence_en THEN
    RAISE EXCEPTION 'Solo se acepta una revisión emitida y vigente';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a WHERE a.cotizacion_id=v_quote) THEN
    RAISE EXCEPTION 'La cotización ya tiene una aceptación histórica';
  END IF;
  IF p_archivo_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.cotizacion_archivos WHERE id=p_archivo_id
      AND revision_id=p_revision_id AND eliminado_en IS NULL
  ) THEN RAISE EXCEPTION 'Archivo no pertenece a esta revisión'; END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_conceptos c
      WHERE c.revision_id=p_revision_id AND c.accion_alcance<>'AUTORIZAR')
     AND v_doc IS NULL THEN
    RAISE EXCEPTION 'Vincule la cotización a una Hoja antes de aceptar ajustes o retiros';
  END IF;
  -- Todas las filas objetivo se bloquean en orden de UUID para evitar deadlocks.
  PERFORM src.id FROM public.cotizacion_conceptos src
    JOIN (SELECT DISTINCT concepto_referencia_id id
          FROM public.cotizacion_conceptos
          WHERE revision_id=p_revision_id AND concepto_referencia_id IS NOT NULL) refs
      ON refs.id=src.id
    ORDER BY src.id FOR UPDATE OF src;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos a
    JOIN public.cotizacion_conceptos b ON b.revision_id=a.revision_id
      AND b.concepto_referencia_id=a.concepto_referencia_id AND b.id<>a.id
    WHERE a.revision_id=p_revision_id AND a.concepto_referencia_id IS NOT NULL
      AND (a.accion_alcance IN ('AJUSTAR','REEMPLAZAR')
        OR b.accion_alcance IN ('AJUSTAR','REEMPLAZAR'))
  ) THEN RAISE EXCEPTION 'No combine retiro parcial y sustitución del mismo concepto en una revisión'; END IF;

  FOR v_item IN SELECT c.id,c.accion_alcance,c.concepto_referencia_id,c.cantidad
    FROM public.cotizacion_conceptos c
    WHERE c.revision_id=p_revision_id AND c.concepto_referencia_id IS NOT NULL
    ORDER BY c.concepto_referencia_id,c.id
  LOOP
    SELECT c.* INTO v_source FROM public.cotizacion_conceptos c
      JOIN public.cotizacion_revisiones r ON r.id=c.revision_id AND r.estado='ACEPTADA'
      WHERE c.id=v_item.concepto_referencia_id;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.cotizacion_aceptaciones a
      JOIN public.cotizacion_revisiones sr ON sr.id=a.revision_id
      WHERE sr.id=v_source.revision_id AND a.documento_corto_id=v_doc
    ) THEN
      RAISE EXCEPTION 'El concepto referido debe estar aceptado para la misma Hoja de Ingreso';
    END IF;
    SELECT coalesce(sum(c.cantidad),0) INTO v_used
      FROM public.cotizacion_conceptos c
      JOIN public.cotizacion_revisiones r ON r.id=c.revision_id AND r.estado='ACEPTADA'
      JOIN public.cotizaciones q ON q.id=r.cotizacion_id
      WHERE c.concepto_referencia_id=v_source.id AND c.accion_alcance='RETIRAR'
        AND q.documento_corto_id=v_doc;
    IF EXISTS (
      SELECT 1 FROM public.cotizacion_conceptos c
      JOIN public.cotizacion_revisiones r ON r.id=c.revision_id AND r.estado='ACEPTADA'
      JOIN public.cotizaciones q ON q.id=r.cotizacion_id
      WHERE c.concepto_referencia_id=v_source.id
        AND c.accion_alcance IN ('AJUSTAR','REEMPLAZAR') AND q.documento_corto_id=v_doc
    ) THEN RAISE EXCEPTION 'El concepto ya fue ajustado o reemplazado'; END IF;
    v_remaining:=v_source.cantidad-v_used;
    IF v_item.accion_alcance='RETIRAR' THEN
      SELECT coalesce(sum(c.cantidad),0) INTO v_used
        FROM public.cotizacion_conceptos c
        WHERE c.revision_id=p_revision_id
          AND c.concepto_referencia_id=v_source.id AND c.accion_alcance='RETIRAR';
      IF v_used>v_remaining THEN
        RAISE EXCEPTION 'La cantidad a retirar supera la cantidad autorizada restante';
      END IF;
    ELSIF v_item.accion_alcance IN ('AJUSTAR','REEMPLAZAR') AND v_remaining<=0 THEN
      RAISE EXCEPTION 'No se puede ajustar un concepto retirado por completo';
    END IF;
  END LOOP;

  -- Recalcular impactos contra el estado autorizado vigente, no contra el
  -- borrador que pudo guardarse antes de una modificación concurrente.
  PERFORM set_config('app.cotizacion_transicion','EMITIDA>ACEPTADA',true);
  FOR v_item IN SELECT c.id FROM public.cotizacion_conceptos c
    WHERE c.revision_id=p_revision_id AND c.concepto_referencia_id IS NOT NULL
    ORDER BY c.concepto_referencia_id,c.id
  LOOP
    UPDATE public.cotizacion_conceptos SET impacto_bruto=impacto_bruto
      WHERE id=v_item.id;
  END LOOP;
  SELECT coalesce(sum(coalesce(impacto_bruto,importe_bruto)),0),
         coalesce(sum(coalesce(impacto_neto,neto)),0),
         coalesce(sum(coalesce(impacto_iva,iva)),0)
    INTO v_tot_bruto,v_tot_neto,v_tot_iva
    FROM public.cotizacion_conceptos WHERE revision_id=p_revision_id;
  UPDATE public.cotizacion_revisiones SET subtotal_bruto=v_tot_bruto,
    total_bruto=v_tot_bruto,neto=v_tot_neto,iva=v_tot_iva WHERE id=p_revision_id;
  INSERT INTO public.cotizacion_aceptaciones(
    cotizacion_id,revision_id,documento_corto_id,archivo_id,aceptada_por,nombre_aceptante
  ) VALUES(v_quote,p_revision_id,v_doc,p_archivo_id,v_actor,p_nombre_aceptante)
  RETURNING id INTO v_acc;
  PERFORM set_config('app.cotizacion_transicion','EMITIDA>ACEPTADA',true);
  UPDATE public.cotizacion_revisiones SET estado='ACEPTADA' WHERE id=p_revision_id;
  IF v_order IS NOT NULL THEN
    UPDATE public.ordenes_fabricacion SET revision_borrador=revision_borrador+1,
      actualizado_en=clock_timestamp()
      WHERE id=v_order AND estado='en_construccion' AND cancelado_en IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'La Orden cambió de estado durante la aceptación'; END IF;
  END IF;
  RETURN v_acc;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Aceptaciones: una por cotización; varias cotizaciones por Hoja.
--    La única mutación permitida a la aceptación histórica es completar una vez
--    su vínculo nulo con una Hoja. El trigger de auditoría existente registra
--    esa actualización.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_aceptacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE v_unidad_quote uuid; v_unidad_hoja uuid; v_quote_doc uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Las aceptaciones son históricas e inmutables'; END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.documento_corto_id IS NULL
     AND NEW.documento_corto_id IS NOT NULL
     AND (to_jsonb(NEW) - 'documento_corto_id') IS NOT DISTINCT FROM
         (to_jsonb(OLD) - 'documento_corto_id') THEN
    SELECT q.unidad_id,q.documento_corto_id INTO v_unidad_quote,v_quote_doc
    FROM public.cotizaciones q WHERE q.id = NEW.cotizacion_id;
    SELECT d.unidad_id INTO v_unidad_hoja
    FROM public.documentos_cortos d
    WHERE d.id = NEW.documento_corto_id AND d.cancelado_en IS NULL;
    IF NOT FOUND OR v_unidad_hoja IS NULL THEN
      RAISE EXCEPTION 'La Hoja de Ingreso no existe, está cancelada o no tiene unidad';
    END IF;
    IF v_unidad_quote IS DISTINCT FROM v_unidad_hoja THEN
      RAISE EXCEPTION 'La aceptación y la Hoja deben corresponder al mismo vehículo';
    END IF;
    IF v_quote_doc IS DISTINCT FROM NEW.documento_corto_id THEN
      RAISE EXCEPTION 'La Hoja de la aceptación debe coincidir con la asociación de la cotización';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Las aceptaciones son históricas e inmutables';
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Compatibilidad técnica diferida.
--    En cotizaciones sin unidad, la emisión conserva las validaciones de
--    configuración/catálogo disponibles; la compatibilidad con el camión queda
--    pendiente. Vincular la aceptación a la Hoja no la bloquea; se valida el
--    vehículo real contra modelo, regla y dimensiones antes de confirmar
--    cualquier versión de fabricación.
-- ---------------------------------------------------------------------------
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
BEGIN
  SELECT * INTO v_rev FROM public.cotizacion_revisiones WHERE id = p_revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisión no encontrada'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos c
    WHERE c.revision_id = p_revision_id AND c.tipo = 'CARROCERIA'
  ) THEN RETURN; END IF;
  SELECT * INTO v_unidad FROM public.unidades u
  WHERE u.id = p_unidad_id AND u.activo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La unidad no existe o está inactiva'; END IF;
  SELECT * INTO v_cfg FROM public.catalogo_configuraciones c
  WHERE c.id = v_rev.configuracion_id AND c.activo FOR SHARE;
  SELECT * INTO v_model FROM public.catalogo_modelos_vehiculo m
  WHERE m.id = v_rev.modelo_catalogo_id AND m.activo FOR SHARE;
  IF NOT FOUND OR v_cfg.id IS NULL OR v_model.familia_id <> v_cfg.familia_id THEN
    RAISE EXCEPTION 'Modelo/configuración no disponibles o incompatibles';
  END IF;
  IF (v_unidad.marca IS NOT NULL AND upper(btrim(v_unidad.marca)) <> upper(btrim(v_model.marca)))
     OR (v_unidad.modelo IS NOT NULL AND upper(btrim(v_unidad.modelo)) <> upper(btrim(v_model.modelo)))
     OR (v_unidad.anio IS NOT NULL AND v_model.anio_desde IS NOT NULL AND v_unidad.anio < v_model.anio_desde)
     OR (v_unidad.anio IS NOT NULL AND v_model.anio_hasta IS NOT NULL AND v_unidad.anio > v_model.anio_hasta) THEN
    RAISE EXCEPTION 'El vehículo no coincide con el modelo cotizado';
  END IF;
  SELECT r.* INTO v_rule FROM public.catalogo_reglas_modelo r
  WHERE r.modelo_id = v_model.id AND r.tipo_carroceria_id = v_cfg.tipo_carroceria_id
    AND r.vigente_desde <= clock_timestamp()
    AND (r.vigente_hasta IS NULL OR r.vigente_hasta > clock_timestamp())
  ORDER BY r.vigente_desde DESC LIMIT 1;
  IF NOT FOUND OR NOT v_rule.compatible THEN
    RAISE EXCEPTION 'No hay regla técnica vigente compatible para el vehículo';
  END IF;
  IF (v_rule.largo_min_pies IS NOT NULL AND v_cfg.largo_exterior_pies < v_rule.largo_min_pies)
     OR (v_rule.largo_max_pies IS NOT NULL AND v_cfg.largo_exterior_pies > v_rule.largo_max_pies)
     OR (v_rule.ancho_min_pies IS NOT NULL AND v_cfg.ancho_exterior_pies < v_rule.ancho_min_pies)
     OR (v_rule.ancho_max_pies IS NOT NULL AND v_cfg.ancho_exterior_pies > v_rule.ancho_max_pies)
     OR (v_rule.altura_min_m IS NOT NULL AND v_cfg.altura_exterior_m < v_rule.altura_min_m)
     OR (v_rule.altura_max_m IS NOT NULL AND v_cfg.altura_exterior_m > v_rule.altura_max_m)
     OR (v_rule.alargado_permitido IS FALSE AND v_cfg.alargado_chasis_pies > 0) THEN
    RAISE EXCEPTION 'Las dimensiones o el alargado no cumplen la regla técnica';
  END IF;
END
$$;

-- RPC de vínculo, con el mismo permiso de aceptación ya existente. No crea
-- clientes ni unidades; asigna una unidad solo a partir de la Hoja existente.
CREATE OR REPLACE FUNCTION public.cotizacion_vincular_hoja(
  p_cotizacion_id uuid,p_documento_corto_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_actor uuid; v_quote public.cotizaciones%ROWTYPE; v_unit uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  PERFORM 1 FROM public.documentos_cortos d
    WHERE d.id=p_documento_corto_id AND d.cancelado_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hoja de Ingreso inexistente o cancelada'; END IF;
  SELECT d.unidad_id INTO v_unit FROM public.documentos_cortos d
    WHERE d.id=p_documento_corto_id;
  IF v_unit IS NULL THEN RAISE EXCEPTION 'La Hoja de Ingreso no tiene unidad'; END IF;
  PERFORM public.cotizaciones_familia_bloquear(p_cotizacion_id);
  SELECT * INTO v_quote FROM public.cotizaciones q
    WHERE q.id=p_cotizacion_id AND q.cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  IF EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a
             WHERE a.cotizacion_id=p_cotizacion_id) THEN
    RAISE EXCEPTION 'Una cotización aceptada se vincula mediante su aceptación';
  END IF;
  IF v_quote.documento_corto_id IS NOT NULL THEN
    IF v_quote.documento_corto_id=p_documento_corto_id THEN RETURN; END IF;
    RAISE EXCEPTION 'La cotización ya está asociada a otra Hoja de Ingreso';
  END IF;
  PERFORM 1 FROM public.ordenes_fabricacion o
    WHERE o.documento_corto_id=p_documento_corto_id FOR UPDATE;
  IF FOUND AND EXISTS (SELECT 1 FROM public.ordenes_fabricacion o
    WHERE o.documento_corto_id=p_documento_corto_id
      AND (o.estado<>'en_construccion' OR o.cancelado_en IS NOT NULL)) THEN
    RAISE EXCEPTION 'No se pueden vincular trabajos nuevos a una Orden finalizada o cancelada';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_revisiones r
    JOIN public.cotizacion_conceptos c ON c.revision_id=r.id
    JOIN public.cotizacion_conceptos src ON src.id=c.concepto_referencia_id
    JOIN public.cotizacion_revisiones sr ON sr.id=src.revision_id
    JOIN public.cotizacion_aceptaciones sa ON sa.revision_id=sr.id
    WHERE r.cotizacion_id=p_cotizacion_id AND c.concepto_referencia_id IS NOT NULL
      AND c.revision_id=(SELECT r0.id FROM public.cotizacion_revisiones r0
        WHERE r0.cotizacion_id=p_cotizacion_id
        ORDER BY r0.numero_revision DESC LIMIT 1)
      AND EXISTS (SELECT 1 FROM public.cotizacion_revisiones r1
        WHERE r1.id=c.revision_id AND r1.estado IN ('BORRADOR','EMITIDA'))
      AND sa.documento_corto_id IS DISTINCT FROM p_documento_corto_id
  ) THEN
    RAISE EXCEPTION 'Los ajustes solo pueden referirse a conceptos autorizados para esta Hoja';
  END IF;
  PERFORM public.cotizaciones_familia_asignar_unidad(p_cotizacion_id,v_unit);
  UPDATE public.cotizaciones SET documento_corto_id=p_documento_corto_id
    WHERE id=p_cotizacion_id AND documento_corto_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo asociar la cotización'; END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.cotizacion_aceptacion_vincular_hoja(
  p_aceptacion_id uuid, p_documento_corto_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_actor uuid; v_quote uuid; v_revision uuid; v_unit uuid; v_current uuid;
        v_order uuid; v_rev_estado text; v_quote_doc uuid;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  SELECT a.cotizacion_id, a.revision_id, a.documento_corto_id
    INTO v_quote, v_revision, v_current
  FROM public.cotizacion_aceptaciones a WHERE a.id = p_aceptacion_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Aceptación no encontrada'; END IF;
  PERFORM 1 FROM public.documentos_cortos d
  WHERE d.id = p_documento_corto_id AND d.cancelado_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hoja de Ingreso inexistente o cancelada'; END IF;
  SELECT d.unidad_id INTO v_unit FROM public.documentos_cortos d
  WHERE d.id = p_documento_corto_id;
  IF v_unit IS NULL THEN RAISE EXCEPTION 'La Hoja de Ingreso no tiene unidad'; END IF;
  PERFORM public.cotizaciones_familia_bloquear(v_quote);
  PERFORM 1 FROM public.cotizaciones q
  WHERE q.id = v_quote AND q.cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT a.documento_corto_id INTO v_current
  FROM public.cotizacion_aceptaciones a WHERE a.id=p_aceptacion_id FOR UPDATE;
  SELECT q.documento_corto_id INTO v_quote_doc FROM public.cotizaciones q
    WHERE q.id=v_quote;
  SELECT r.estado INTO v_rev_estado FROM public.cotizacion_revisiones r
  WHERE r.id = v_revision AND r.cotizacion_id = v_quote;
  IF v_rev_estado <> 'ACEPTADA' THEN RAISE EXCEPTION 'Solo se vinculan revisiones aceptadas'; END IF;
  IF v_current IS NOT NULL AND v_current <> p_documento_corto_id THEN
    RAISE EXCEPTION 'La aceptación ya está vinculada a otra Hoja';
  END IF;
  IF v_quote_doc IS NOT NULL AND v_quote_doc<>p_documento_corto_id THEN
    RAISE EXCEPTION 'La cotización ya está asociada a otra Hoja de Ingreso';
  END IF;
  IF v_current=p_documento_corto_id THEN RETURN; END IF;
  SELECT o.id INTO v_order FROM public.ordenes_fabricacion o
    WHERE o.documento_corto_id=p_documento_corto_id FOR UPDATE;
  IF v_order IS NOT NULL AND EXISTS (SELECT 1 FROM public.ordenes_fabricacion o
      WHERE o.id=v_order AND (o.estado<>'en_construccion' OR o.cancelado_en IS NOT NULL)) THEN
    RAISE EXCEPTION 'No se pueden vincular trabajos nuevos a una Orden finalizada o cancelada';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos c
    JOIN public.cotizacion_conceptos src ON src.id=c.concepto_referencia_id
    JOIN public.cotizacion_revisiones sr ON sr.id=src.revision_id
    JOIN public.cotizacion_aceptaciones sa ON sa.cotizacion_id=sr.cotizacion_id
    WHERE c.revision_id=v_revision AND c.concepto_referencia_id IS NOT NULL
      AND sa.documento_corto_id IS DISTINCT FROM p_documento_corto_id
  ) THEN
    RAISE EXCEPTION 'Un ajuste solo puede modificar conceptos autorizados para la misma Hoja de Ingreso';
  END IF;
  PERFORM public.cotizaciones_familia_asignar_unidad(v_quote, v_unit);
  IF v_current IS NULL THEN
    UPDATE public.cotizaciones SET documento_corto_id=p_documento_corto_id
      WHERE id=v_quote AND (documento_corto_id IS NULL OR documento_corto_id=p_documento_corto_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo asociar la cotización a la Hoja'; END IF;
    UPDATE public.cotizacion_aceptaciones
    SET documento_corto_id = p_documento_corto_id
    WHERE id = p_aceptacion_id AND documento_corto_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo registrar el vínculo'; END IF;
    IF v_order IS NOT NULL THEN
      UPDATE public.ordenes_fabricacion
      SET revision_borrador = revision_borrador + 1,
          actualizado_en = clock_timestamp()
      WHERE id = v_order AND estado = 'en_construccion' AND cancelado_en IS NULL;
    END IF;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Snapshot versionado de alcance autorizado/retirado. Los pendientes son
--    una consulta viva separada: no se congelan como instrucciones aprobadas.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.snapshot_trabajos_autorizados_orden_fabricacion(
  p_orden uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
WITH doc AS (
  SELECT o.documento_corto_id AS id FROM public.ordenes_fabricacion o WHERE o.id=p_orden
), accepted AS (
  SELECT a.id acceptance_id,a.aceptada_en,a.documento_corto_id,q.id quote_id,
    q.folio,r.id revision_id,r.numero_revision,c.id concept_id,c.tipo,
    c.descripcion_snapshot,c.cantidad,c.modalidad,c.creado_en,
    coalesce(c.accion_alcance,'AUTORIZAR') action,c.concepto_referencia_id,
    c.cantidad_origen_afectada,c.motivo_ajuste
  FROM doc d JOIN public.cotizacion_aceptaciones a ON a.documento_corto_id=d.id
  JOIN public.cotizacion_revisiones r ON r.id=a.revision_id
    AND r.cotizacion_id=a.cotizacion_id AND r.estado='ACEPTADA'
  JOIN public.cotizaciones q ON q.id=a.cotizacion_id
  JOIN public.cotizacion_conceptos c ON c.revision_id=r.id
), active_rows AS (
  SELECT x.*,
    x.cantidad-coalesce((SELECT sum(ret.cantidad) FROM accepted ret
      WHERE ret.concepto_referencia_id=x.concept_id AND ret.action='RETIRAR'),0) remaining_qty
  FROM accepted x
  WHERE x.action IN ('AUTORIZAR','AJUSTAR','REEMPLAZAR')
    AND NOT EXISTS (SELECT 1 FROM accepted replacement
      WHERE replacement.concepto_referencia_id=x.concept_id
        AND replacement.action IN ('AJUSTAR','REEMPLAZAR'))
), removed_rows AS (
  SELECT src.acceptance_id,ev.aceptada_en,ev.documento_corto_id,ev.quote_id,
    ev.folio,ev.revision_id,ev.numero_revision,src.concept_id,src.tipo,
    src.descripcion_snapshot,ev.cantidad,src.modalidad,ev.creado_en,ev.action,
    src.concept_id AS concepto_referencia_id,ev.cantidad_origen_afectada,
    ev.motivo_ajuste
  FROM accepted ev JOIN accepted src ON src.concept_id=ev.concepto_referencia_id
  WHERE ev.action IN ('RETIRAR','AJUSTAR','REEMPLAZAR')
)
SELECT jsonb_build_object(
  'autorizados',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'concepto_id',concept_id,'folio_cotizacion','COT-'||lpad(folio::text,6,'0'),
    'revision',numero_revision,'tipo',tipo,'descripcion',descripcion_snapshot,
    'cantidad',remaining_qty,'modalidad',modalidad,'estado','AUTORIZADO'
  ) ORDER BY aceptada_en,folio,numero_revision,creado_en,concept_id)
    FROM active_rows WHERE remaining_qty>0),'[]'::jsonb),
  'retirados',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'concepto_id',concept_id,'concepto_referencia_id',concepto_referencia_id,
    'folio_cotizacion','COT-'||lpad(folio::text,6,'0'),'revision',numero_revision,
    'tipo',tipo,'descripcion',descripcion_snapshot,'cantidad',
    CASE WHEN action='RETIRAR' THEN cantidad ELSE cantidad_origen_afectada END,
    'accion',action,'motivo',motivo_ajuste,'estado','RETIRADO'
  ) ORDER BY aceptada_en,folio,numero_revision,creado_en,concept_id)
    FROM removed_rows),'[]'::jsonb)
)
$$;

CREATE OR REPLACE FUNCTION public.snapshot_trabajos_pendientes_orden_fabricacion(
  p_orden uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE v_actor uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','consultar');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'concepto_id',c.id,'folio_cotizacion','COT-'||lpad(q.folio::text,6,'0'),
    'revision',r.numero_revision,'tipo',c.tipo,
    'descripcion',c.descripcion_snapshot,'cantidad',c.cantidad,
    'modalidad',c.modalidad,'accion',coalesce(c.accion_alcance,'AUTORIZAR'),
    'estado','PENDIENTE'
  ) ORDER BY q.folio,r.numero_revision,c.id),'[]'::jsonb)
  FROM public.ordenes_fabricacion o
  JOIN public.cotizaciones q ON q.documento_corto_id=o.documento_corto_id
  JOIN LATERAL (SELECT r0.* FROM public.cotizacion_revisiones r0
    WHERE r0.cotizacion_id=q.id ORDER BY r0.numero_revision DESC LIMIT 1) r
    ON r.estado IN ('BORRADOR','EMITIDA')
  JOIN public.cotizacion_conceptos c ON c.revision_id=r.id
  WHERE o.id=p_orden AND q.cancelada_en IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a WHERE a.cotizacion_id=q.id));
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Snapshot e idempotencia de versión de fabricación.
--    Se conserva la lógica actual de estado, actor, concurrencia, archivos e
--    idempotencia; el alcance cotizado se congela en contexto_snapshot sin precio.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirmar_version_fabricacion(
  p_orden uuid,p_revision bigint,p_archivos uuid[] DEFAULT '{}'
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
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
$$;

-- ---------------------------------------------------------------------------
-- 7. Privilegios. No se abren tablas ni se cambia RLS. Las RPC nuevas quedan
--    disponibles solo para el backend con service_role y mantienen validación
--    de actor/permiso en su cuerpo.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.cotizacion_crear_flexible(
  uuid,uuid,uuid,uuid,integer,uuid,text,text,text,text,uuid
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_crear_flexible(
  uuid,uuid,uuid,uuid,integer,uuid,text,text,text,text,uuid
) TO service_role;
REVOKE ALL ON FUNCTION public.cotizacion_guardar_borrador_flexible(
  uuid,integer,text,jsonb,jsonb
) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_guardar_borrador_flexible(
  uuid,integer,text,jsonb,jsonb
) TO service_role;
REVOKE ALL ON FUNCTION public.cotizacion_emitir_flexible(uuid,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_emitir_flexible(uuid,integer)
  TO service_role;
REVOKE ALL ON FUNCTION public.cotizacion_aceptacion_vincular_hoja(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_aceptacion_vincular_hoja(uuid,uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.cotizacion_vincular_hoja(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_vincular_hoja(uuid,uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.cotizaciones_familia_asignar_unidad(uuid,uuid),
  public.cotizaciones_familia_bloquear(uuid),
  public.cotizacion_validar_compatibilidad_unidad(uuid,uuid),
  public.snapshot_trabajos_autorizados_orden_fabricacion(uuid),
  public.cotizacion_concepto_validar_y_calcular()
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.snapshot_trabajos_pendientes_orden_fabricacion(uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.snapshot_trabajos_pendientes_orden_fabricacion(uuid)
  TO service_role;

-- La propuesta todavía no ha sido ejecutada en ninguna base. Antes de aplicación
-- debe validarse con PostgreSQL 17.12 aislado, pgTAP de integridad, regresión
-- F9.7.3 y concurrencia de aceptación/vínculo/confirmación.

COMMIT;

-- ---------------------------------------------------------------------------
-- ROLLBACK (procedimiento, no ejecutar ciegamente)
-- ---------------------------------------------------------------------------
-- Una vez aplicada, solo es seguro volver al esquema anterior si no existen:
--   * cotizaciones nuevas con cliente_id o unidad_id NULL;
--   * cotizaciones complementarias;
--   * cotizaciones con documento_corto_id asignado;
--   * conceptos REPARACION, MODIFICACION o INSTALACION;
--   * conceptos con accion_alcance, referencia, precio capturado o impactos;
--   * aceptaciones múltiples ligadas a una Hoja;
--   * snapshots con alcance_cotizado, trabajos_retirados o importes firmados.
-- Si cualquiera existe, no borrar ni truncar historia: hacer una migración
-- correctiva hacia delante. No restaurar columnas NOT NULL ni la unicidad por
-- Hoja a costa de perder información.
-- Si no hay filas dependientes, el rollback aprobado deberá ejecutarse en una
-- sola transacción y en este orden: restaurar las definiciones originales de
-- confirmar_version_fabricacion, cotizacion_nueva_revision, cotizacion_cancelar
-- y cotizaciones_proteger_aceptacion desde el historial/propuesta verificados;
-- revocar y eliminar las RPC nuevas y los helpers/triggers de relación,
-- compensación y snapshots; quitar los triggers e índices nuevos; restaurar
-- los CHECK originales de cotizacion_conceptos y los CHECK monetarios de
-- cotizacion_revisiones; restaurar UNIQUE(documento_corto_id), quitar
-- UNIQUE(cotizacion_id), eliminar las columnas de contexto, alcance y precio;
-- finalmente restaurar NOT NULL en cliente_id/unidad_id y los snapshots previos.
-- Cada precondición debe verificarse dentro de esa transacción; ante cualquier
-- dato dependiente, cancelar rollback y corregir hacia delante.
