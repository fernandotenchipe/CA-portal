BEGIN;

-- CA-portal Fase 9.7.3. Validada con ROLLBACK y aplicada en Supabase de desarrollo el 2026-12-09.
-- No volver a ejecutar: crea objetos sin IF NOT EXISTS y el esquema ya está instalado en desarrollo.
-- Prerrequisitos: esquema core, usuarios/roles/permisos, unidades/clientes,
-- documentos_cortos y auditoria del esquema existente. No crea ni cambia Storage.

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 170000 THEN
    RAISE EXCEPTION 'La propuesta requiere PostgreSQL 17 o superior';
  END IF;
  IF to_regclass('public.roles') IS NULL OR to_regclass('public.permisos') IS NULL
     OR to_regclass('public.rol_permisos') IS NULL OR to_regclass('public.usuarios') IS NULL
     OR to_regclass('public.clientes') IS NULL OR to_regclass('public.unidades') IS NULL
     OR to_regclass('public.documentos_cortos') IS NULL OR to_regclass('public.auditoria') IS NULL
     OR to_regprocedure('public.registrar_auditoria()') IS NULL THEN
    RAISE EXCEPTION 'Faltan prerrequisitos del esquema core auditado';
  END IF;
END $$;

CREATE TABLE public.catalogo_familias_vehiculo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), codigo text NOT NULL UNIQUE,
  nombre text NOT NULL UNIQUE, activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(codigo) <> '' AND btrim(nombre) <> '')
);
CREATE TABLE public.catalogo_modelos_vehiculo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), familia_id uuid NOT NULL REFERENCES public.catalogo_familias_vehiculo(id) ON DELETE RESTRICT,
  marca text NOT NULL, modelo text NOT NULL, anio_desde smallint, anio_hasta smallint,
  activo boolean NOT NULL DEFAULT true, creado_en timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(marca) <> '' AND btrim(modelo) <> ''),
  CHECK (anio_desde IS NULL OR anio_desde BETWEEN 1886 AND 2200),
  CHECK (anio_hasta IS NULL OR anio_hasta BETWEEN 1886 AND 2200),
  CHECK (anio_desde IS NULL OR anio_hasta IS NULL OR anio_hasta >= anio_desde),
  UNIQUE (familia_id, marca, modelo, anio_desde, anio_hasta), UNIQUE (familia_id, id)
);
CREATE TABLE public.catalogo_tipos_carroceria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), codigo text NOT NULL UNIQUE,
  nombre text NOT NULL UNIQUE, activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(), CHECK (btrim(nombre) <> '')
);
CREATE TABLE public.catalogo_configuraciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), familia_id uuid NOT NULL REFERENCES public.catalogo_familias_vehiculo(id) ON DELETE RESTRICT,
  tipo_carroceria_id uuid NOT NULL REFERENCES public.catalogo_tipos_carroceria(id) ON DELETE RESTRICT,
  largo_exterior_pies numeric(8,2) NOT NULL CHECK (largo_exterior_pies > 0),
  ancho_exterior_pies numeric(8,2) NOT NULL CHECK (ancho_exterior_pies > 0),
  altura_exterior_m numeric(8,3) NOT NULL CHECK (altura_exterior_m > 0),
  alargado_chasis_pies numeric(8,2) NOT NULL DEFAULT 0 CHECK (alargado_chasis_pies >= 0),
  activo boolean NOT NULL DEFAULT true, creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (familia_id, tipo_carroceria_id, largo_exterior_pies, ancho_exterior_pies, altura_exterior_m, alargado_chasis_pies),
  UNIQUE (familia_id, id)
);
CREATE TABLE public.catalogo_tarifas_fabricacion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), configuracion_id uuid NOT NULL REFERENCES public.catalogo_configuraciones(id) ON DELETE RESTRICT,
  vigente_desde timestamptz NOT NULL, estado text NOT NULL CHECK (estado IN ('CON_PRECIO','SIN_PRECIO','RETIRADA')),
  base_bruta numeric(14,2), modalidad text CHECK (modalidad IS NULL OR modalidad IN ('FIJO','PIEZA','PIE_LINEAL')),
  tasa_iva numeric(7,6), creado_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  creado_en timestamptz NOT NULL DEFAULT now(), motivo text,
  CHECK ((estado = 'CON_PRECIO' AND base_bruta IS NOT NULL AND base_bruta >= 0 AND modalidad IS NOT NULL AND tasa_iva IS NOT NULL AND tasa_iva BETWEEN 0 AND 1)
      OR (estado <> 'CON_PRECIO' AND base_bruta IS NULL AND modalidad IS NULL AND tasa_iva IS NULL)),
  UNIQUE (configuracion_id, vigente_desde), UNIQUE (configuracion_id, id)
);
CREATE INDEX catalogo_tarifas_vigencia_idx ON public.catalogo_tarifas_fabricacion (configuracion_id, vigente_desde DESC);
CREATE TABLE public.catalogo_reglas_modelo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), modelo_id uuid NOT NULL REFERENCES public.catalogo_modelos_vehiculo(id) ON DELETE RESTRICT,
  tipo_carroceria_id uuid NOT NULL REFERENCES public.catalogo_tipos_carroceria(id) ON DELETE RESTRICT,
  compatible boolean NOT NULL, largo_min_pies numeric(8,2), largo_max_pies numeric(8,2), ancho_min_pies numeric(8,2), ancho_max_pies numeric(8,2),
  altura_min_m numeric(8,3), altura_max_m numeric(8,3), alargado_permitido boolean,
  nota_tecnica text, vigente_desde timestamptz NOT NULL DEFAULT now(), vigente_hasta timestamptz,
  creado_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT, creado_en timestamptz NOT NULL DEFAULT now(),
  CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde),
  CHECK (largo_min_pies IS NULL OR largo_max_pies IS NULL OR largo_max_pies >= largo_min_pies),
  CHECK (ancho_min_pies IS NULL OR ancho_max_pies IS NULL OR ancho_max_pies >= ancho_min_pies),
  CHECK (altura_min_m IS NULL OR altura_max_m IS NULL OR altura_max_m >= altura_min_m),
  UNIQUE (modelo_id, tipo_carroceria_id, vigente_desde)
);
CREATE INDEX catalogo_reglas_modelo_actual_idx ON public.catalogo_reglas_modelo (modelo_id, tipo_carroceria_id, vigente_desde DESC);
CREATE TABLE public.catalogo_accesorios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), codigo text NOT NULL UNIQUE, nombre text NOT NULL UNIQUE,
  clase text NOT NULL CHECK (clase IN ('ACCESORIO','CARGO_ESPECIAL')),
  permite_precio_manual boolean NOT NULL DEFAULT false, tasa_iva_manual numeric(7,6) CHECK (tasa_iva_manual IS NULL OR tasa_iva_manual BETWEEN 0 AND 1), activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(), CHECK (btrim(nombre) <> '')
);
CREATE TABLE public.catalogo_configuracion_accesorios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), configuracion_id uuid NOT NULL,
  familia_id uuid NOT NULL, modelo_id uuid,
  accesorio_id uuid NOT NULL REFERENCES public.catalogo_accesorios(id) ON DELETE RESTRICT,
  tratamiento text NOT NULL CHECK (tratamiento IN ('INCLUIDO','OPCIONAL','OBLIGATORIO')),
  unidad_medida text NOT NULL CHECK (unidad_medida IN ('PIEZA','PIE_LINEAL','FIJO')),
  cantidad numeric(12,3) NOT NULL DEFAULT 1 CHECK (cantidad > 0), activo boolean NOT NULL DEFAULT true,
  creado_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT, creado_en timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (familia_id, configuracion_id) REFERENCES public.catalogo_configuraciones(familia_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (familia_id, modelo_id) REFERENCES public.catalogo_modelos_vehiculo(familia_id, id) ON DELETE RESTRICT,
  UNIQUE NULLS NOT DISTINCT (configuracion_id, modelo_id, accesorio_id), UNIQUE (id, configuracion_id)
);
CREATE TABLE public.catalogo_tarifas_accesorio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), configuracion_accesorio_id uuid NOT NULL REFERENCES public.catalogo_configuracion_accesorios(id) ON DELETE RESTRICT,
  vigente_desde timestamptz NOT NULL, estado text NOT NULL CHECK (estado IN ('CON_PRECIO','SIN_PRECIO','RETIRADA')),
  precio_bruto numeric(14,2), tasa_iva numeric(7,6), creado_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  creado_en timestamptz NOT NULL DEFAULT now(), motivo text,
  CHECK ((estado = 'CON_PRECIO' AND precio_bruto IS NOT NULL AND precio_bruto >= 0 AND tasa_iva IS NOT NULL AND tasa_iva BETWEEN 0 AND 1)
      OR (estado <> 'CON_PRECIO' AND precio_bruto IS NULL AND tasa_iva IS NULL)),
  UNIQUE (configuracion_accesorio_id, vigente_desde)
);
CREATE INDEX catalogo_tarifas_accesorio_vigencia_idx ON public.catalogo_tarifas_accesorio (configuracion_accesorio_id, vigente_desde DESC);

CREATE TABLE public.cotizaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), folio bigint GENERATED ALWAYS AS IDENTITY UNIQUE, clave_idempotencia uuid NOT NULL UNIQUE,
  unidad_id uuid NOT NULL REFERENCES public.unidades(id) ON DELETE RESTRICT,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  creada_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  creada_en timestamptz NOT NULL DEFAULT now(), cancelada_en timestamptz, cancelada_por uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  motivo_cancelacion text, CHECK ((cancelada_en IS NULL) = (cancelada_por IS NULL)),
  CHECK (motivo_cancelacion IS NULL OR btrim(motivo_cancelacion) <> '')
);
CREATE INDEX cotizaciones_unidad_fecha_idx ON public.cotizaciones (unidad_id, creada_en DESC);
CREATE TABLE public.cotizacion_revisiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cotizacion_id uuid NOT NULL REFERENCES public.cotizaciones(id) ON DELETE RESTRICT,
  numero_revision integer NOT NULL CHECK (numero_revision > 0), estado text NOT NULL DEFAULT 'BORRADOR'
    CHECK (estado IN ('BORRADOR','EMITIDA','ACEPTADA','RECHAZADA','CANCELADA','SUSTITUIDA')),
  version_borrador integer NOT NULL DEFAULT 1 CHECK (version_borrador > 0),
  cliente_nombre_snapshot text NOT NULL, numero_serie_snapshot text NOT NULL, marca_snapshot text, modelo_snapshot text, anio_snapshot smallint,
  modelo_catalogo_id uuid REFERENCES public.catalogo_modelos_vehiculo(id) ON DELETE RESTRICT,
  configuracion_id uuid REFERENCES public.catalogo_configuraciones(id) ON DELETE RESTRICT,
  vigencia_dias integer NOT NULL CHECK (vigencia_dias BETWEEN 1 AND 365),
  moneda char(3) NOT NULL DEFAULT 'MXN', emitida_en timestamptz, vence_en timestamptz,
  subtotal_bruto numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_bruto >= 0), neto numeric(14,2) NOT NULL DEFAULT 0 CHECK (neto >= 0), iva numeric(14,2) NOT NULL DEFAULT 0 CHECK (iva >= 0), total_bruto numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_bruto >= 0),
  observaciones text, motivo_estado text, creada_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT, creada_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cotizacion_id, numero_revision), UNIQUE (cotizacion_id, id),
  CHECK ((estado = 'BORRADOR' AND emitida_en IS NULL AND vence_en IS NULL) OR (estado <> 'BORRADOR' AND emitida_en IS NOT NULL AND vence_en > emitida_en)),
  CHECK (round(neto + iva, 2) = total_bruto AND total_bruto = subtotal_bruto)
);
CREATE UNIQUE INDEX cotizacion_un_borrador_uq ON public.cotizacion_revisiones (cotizacion_id) WHERE estado = 'BORRADOR';
CREATE INDEX cotizacion_revision_estado_idx ON public.cotizacion_revisiones (cotizacion_id, numero_revision DESC);
CREATE TABLE public.cotizacion_conceptos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision_id uuid NOT NULL REFERENCES public.cotizacion_revisiones(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('CARROCERIA','ACCESORIO','CARGO_ESPECIAL')),
  configuracion_id uuid REFERENCES public.catalogo_configuraciones(id) ON DELETE RESTRICT,
  accesorio_id uuid REFERENCES public.catalogo_accesorios(id) ON DELETE RESTRICT,
  tarifa_fabricacion_id uuid REFERENCES public.catalogo_tarifas_fabricacion(id) ON DELETE RESTRICT,
  tarifa_accesorio_id uuid REFERENCES public.catalogo_tarifas_accesorio(id) ON DELETE RESTRICT,
  descripcion_snapshot text NOT NULL, modalidad text NOT NULL CHECK (modalidad IN ('FIJO','PIEZA','PIE_LINEAL')),
  cantidad numeric(12,3) NOT NULL CHECK (cantidad > 0), precio_unitario_bruto numeric(14,4) NOT NULL CHECK (precio_unitario_bruto >= 0),
  importe_bruto numeric(14,2) NOT NULL CHECK (importe_bruto >= 0), tasa_iva numeric(7,6) NOT NULL CHECK (tasa_iva BETWEEN 0 AND 1), neto numeric(14,2) NOT NULL CHECK (neto >= 0), iva numeric(14,2) NOT NULL CHECK (iva >= 0),
  motivo_precio_manual text, precio_manual_por uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  creado_en timestamptz NOT NULL DEFAULT now(), CHECK (btrim(descripcion_snapshot) <> ''),
  CHECK (importe_bruto = round(cantidad * precio_unitario_bruto,2)),
  CHECK (neto = round(importe_bruto / (1 + tasa_iva),2) AND iva = importe_bruto - neto),
  CHECK (round(neto + iva,2) = importe_bruto),
  CHECK ((motivo_precio_manual IS NULL AND precio_manual_por IS NULL) OR (btrim(coalesce(motivo_precio_manual,'')) <> '' AND precio_manual_por IS NOT NULL)),
  CHECK ((tipo = 'CARROCERIA' AND configuracion_id IS NOT NULL AND accesorio_id IS NULL) OR (tipo <> 'CARROCERIA' AND accesorio_id IS NOT NULL AND configuracion_id IS NULL)),
  UNIQUE (revision_id, accesorio_id)
);
CREATE UNIQUE INDEX cotizacion_un_concepto_carroceria_uq ON public.cotizacion_conceptos(revision_id) WHERE tipo = 'CARROCERIA';
CREATE TABLE public.cotizacion_archivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision_id uuid NOT NULL REFERENCES public.cotizacion_revisiones(id) ON DELETE RESTRICT,
  bucket_privado text NOT NULL, ruta_storage text NOT NULL, mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
  tamano_bytes bigint NOT NULL CHECK (tamano_bytes BETWEEN 1 AND 20971520), nombre_original text NOT NULL,
  subido_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT, subido_en timestamptz NOT NULL DEFAULT now(), eliminado_en timestamptz,
  UNIQUE (bucket_privado, ruta_storage), UNIQUE (revision_id, id), CHECK (btrim(ruta_storage) <> '')
);
CREATE TABLE public.cotizacion_aceptaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cotizacion_id uuid NOT NULL, revision_id uuid NOT NULL,
  documento_corto_id uuid UNIQUE REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  archivo_id uuid, aceptada_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  aceptada_en timestamptz NOT NULL DEFAULT now(), nombre_aceptante text,
  FOREIGN KEY (cotizacion_id, revision_id) REFERENCES public.cotizacion_revisiones(cotizacion_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (revision_id, archivo_id) REFERENCES public.cotizacion_archivos(revision_id, id) ON DELETE RESTRICT,
  UNIQUE (revision_id), UNIQUE (cotizacion_id, id)
);

-- Auditoría homogénea: reutiliza el trigger existente del portal y el contexto app.actor_*.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'catalogo_familias_vehiculo','catalogo_modelos_vehiculo','catalogo_tipos_carroceria','catalogo_configuraciones',
    'catalogo_tarifas_fabricacion','catalogo_reglas_modelo','catalogo_accesorios','catalogo_configuracion_accesorios',
    'catalogo_tarifas_accesorio','cotizaciones','cotizacion_revisiones','cotizacion_conceptos','cotizacion_archivos','cotizacion_aceptaciones'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria()', t || '_auditoria', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.cotizaciones_folio_seq FROM PUBLIC, anon, authenticated, service_role;

-- Tarifas son eventos de vigencia, nunca se corrigen en sitio; la corrección agrega un nuevo evento.
REVOKE ALL ON public.catalogo_tarifas_fabricacion, public.catalogo_tarifas_accesorio FROM service_role;
GRANT SELECT ON public.catalogo_tarifas_fabricacion, public.catalogo_tarifas_accesorio TO service_role;

CREATE OR REPLACE FUNCTION public.proteger_tarifas_catalogo_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'El historial protegido es inmutable; registre un nuevo evento'; END $$;
CREATE TRIGGER tarifa_fabricacion_append_only BEFORE UPDATE OR DELETE ON public.catalogo_tarifas_fabricacion FOR EACH ROW EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE TRIGGER tarifa_accesorio_append_only BEFORE UPDATE OR DELETE ON public.catalogo_tarifas_accesorio FOR EACH ROW EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();

CREATE TRIGGER tarifa_fabricacion_sin_truncate BEFORE TRUNCATE ON public.catalogo_tarifas_fabricacion FOR EACH STATEMENT EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE TRIGGER tarifa_accesorio_sin_truncate BEFORE TRUNCATE ON public.catalogo_tarifas_accesorio FOR EACH STATEMENT EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE TRIGGER aceptacion_sin_truncate BEFORE TRUNCATE ON public.cotizacion_aceptaciones FOR EACH STATEMENT EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE TRIGGER regla_modelo_append_only BEFORE UPDATE OR DELETE ON public.catalogo_reglas_modelo FOR EACH ROW EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE TRIGGER regla_modelo_sin_truncate BEFORE TRUNCATE ON public.catalogo_reglas_modelo FOR EACH STATEMENT EXECUTE FUNCTION public.proteger_tarifas_catalogo_append_only();
CREATE OR REPLACE FUNCTION public.proteger_configuracion_historica()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='DELETE' OR (to_jsonb(NEW) - 'activo') IS DISTINCT FROM (to_jsonb(OLD) - 'activo') THEN
    RAISE EXCEPTION 'La geometría de una configuración tarifaria es inmutable; cree otra configuración';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER configuracion_geometria_inmutable BEFORE UPDATE OR DELETE ON public.catalogo_configuraciones FOR EACH ROW EXECUTE FUNCTION public.proteger_configuracion_historica();

CREATE OR REPLACE FUNCTION public.proteger_truncate_catalogo()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'TRUNCATE no está permitido en catálogos comerciales'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catalogo_familias_vehiculo','catalogo_modelos_vehiculo','catalogo_tipos_carroceria','catalogo_configuraciones','catalogo_accesorios','catalogo_configuracion_accesorios'] LOOP
  EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.proteger_truncate_catalogo()',t||'_sin_truncate',t);
 END LOOP;
END $$;



-- Las operaciones comerciales abajo se serializan por la cotización y luego revisión.
-- El vencimiento conserva la hora local de emisión y suma días de calendario en America/Monterrey.
-- service_role es una credencial backend; los endpoints deberán establecer el actor autenticado.

-- No se reemplaza notificar_evento_auditado(): se conserva íntegra la rutina compartida.
-- El trigger existente solo se filtra para las entidades nuevas y para esta siembra local.
DO $$
BEGIN
  IF to_regprocedure('public.notificar_evento_auditado()') IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid='public.auditoria'::regclass
      AND t.tgname='auditoria_generar_notificacion'
      AND NOT t.tgisinternal
      AND t.tgfoid=to_regprocedure('public.notificar_evento_auditado()')::oid
  ) THEN
    RAISE EXCEPTION 'El trigger compartido de notificaciones no coincide con el esquema auditado';
  END IF;
END $$;
DROP TRIGGER auditoria_generar_notificacion ON public.auditoria;
CREATE TRIGGER auditoria_generar_notificacion
AFTER INSERT ON public.auditoria
FOR EACH ROW
WHEN (
  current_setting('app.suprimir_notificaciones',true) IS DISTINCT FROM 'true'
  AND coalesce(NEW.entidad,'') NOT IN (
    'public.catalogo_familias_vehiculo','public.catalogo_modelos_vehiculo','public.catalogo_tipos_carroceria',
    'public.catalogo_configuraciones','public.catalogo_tarifas_fabricacion','public.catalogo_reglas_modelo',
    'public.catalogo_accesorios','public.catalogo_configuracion_accesorios','public.catalogo_tarifas_accesorio',
    'public.cotizaciones','public.cotizacion_revisiones','public.cotizacion_conceptos',
    'public.cotizacion_archivos','public.cotizacion_aceptaciones'
  )
)
EXECUTE FUNCTION public.notificar_evento_auditado();

-- Iteraciones de cotización: validación de actor/permisos, snapshots y ciclo comercial.
-- Estas funciones son las únicas rutas de escritura para las tablas transaccionales.
CREATE OR REPLACE FUNCTION public.cotizaciones_actor_exigir(p_modulo text, p_operacion text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
  SELECT ctx.usuario_id INTO v_actor FROM public.validar_contexto_actor() ctx WHERE ctx.tipo_actor = 'usuario';
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Se requiere un actor usuario activo'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios u JOIN public.rol_permisos rp ON rp.rol_id=u.rol_id
    JOIN public.permisos p ON p.id=rp.permiso_id
    WHERE u.id=v_actor AND u.activo AND p.modulo=p_modulo AND p.operacion=p_operacion
  ) THEN RAISE EXCEPTION 'Permiso insuficiente: %.%', p_modulo, p_operacion USING ERRCODE='42501'; END IF;
  RETURN v_actor;
END $$;
REVOKE ALL ON FUNCTION public.cotizaciones_actor_exigir(text,text) FROM PUBLIC, anon, authenticated, service_role;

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
REVOKE ALL ON FUNCTION public.catalogo_validar_actor_mutacion() FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catalogo_familias_vehiculo','catalogo_modelos_vehiculo','catalogo_tipos_carroceria','catalogo_configuraciones','catalogo_tarifas_fabricacion','catalogo_reglas_modelo','catalogo_accesorios','catalogo_configuracion_accesorios','catalogo_tarifas_accesorio'] LOOP
  EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.catalogo_validar_actor_mutacion()',t||'_validar_permiso',t);
 END LOOP;
END $$;


CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Las revisiones no se eliminan'; END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado AND current_setting('app.cotizacion_transicion', true) IS DISTINCT FROM OLD.estado || '>' || NEW.estado THEN
    RAISE EXCEPTION 'Transición de revisión no autorizada';
  END IF;
  IF OLD.estado <> 'BORRADOR' THEN
    IF (to_jsonb(NEW) - ARRAY['estado','motivo_estado']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['estado','motivo_estado']) THEN
      RAISE EXCEPTION 'El contenido emitido de una revisión es inmutable';
    END IF;
    IF NEW.motivo_estado IS DISTINCT FROM OLD.motivo_estado AND NOT (OLD.estado='EMITIDA' AND NEW.estado='RECHAZADA' AND btrim(coalesce(NEW.motivo_estado,''))<>'') THEN RAISE EXCEPTION 'El motivo solo se registra al rechazar'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cotizacion_revision_proteger BEFORE UPDATE OR DELETE ON public.cotizacion_revisiones
FOR EACH ROW EXECUTE FUNCTION public.cotizaciones_proteger_revision();

CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_conceptos()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_revision uuid; v_estado text;
BEGIN
  v_revision := CASE WHEN TG_OP='DELETE' THEN OLD.revision_id ELSE NEW.revision_id END;
  IF TG_OP='UPDATE' AND NEW.revision_id IS DISTINCT FROM OLD.revision_id THEN RAISE EXCEPTION 'El concepto no cambia de revisión'; END IF;
  IF TG_OP='UPDATE' THEN
    SELECT estado INTO v_estado FROM public.cotizacion_revisiones WHERE id=OLD.revision_id;
    IF v_estado IS DISTINCT FROM 'BORRADOR' THEN RAISE EXCEPTION 'Los conceptos emitidos no se actualizan'; END IF;
  END IF;
  SELECT estado INTO v_estado FROM public.cotizacion_revisiones WHERE id=v_revision;
  IF v_estado IS DISTINCT FROM 'BORRADOR' THEN RAISE EXCEPTION 'Los conceptos de revisiones emitidas son inmutables'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cotizacion_conceptos_proteger BEFORE INSERT OR UPDATE OR DELETE ON public.cotizacion_conceptos
FOR EACH ROW EXECUTE FUNCTION public.cotizaciones_proteger_conceptos();

CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_aceptacion()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'Las aceptaciones son históricas e inmutables'; END $$;
CREATE TRIGGER cotizacion_aceptacion_append_only BEFORE UPDATE OR DELETE ON public.cotizacion_aceptaciones
FOR EACH ROW EXECUTE FUNCTION public.cotizaciones_proteger_aceptacion();

CREATE OR REPLACE FUNCTION public.cotizacion_crear(
  p_unidad_id uuid, p_cliente_id uuid, p_modelo_id uuid, p_configuracion_id uuid, p_vigencia_dias integer, p_clave_idempotencia uuid
) RETURNS TABLE(cotizacion_id uuid, revision_id uuid, folio_formateado text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_cliente_nombre text; v_cliente uuid; v_serie text; v_marca text; v_modelo text; v_anio smallint; v_familia uuid; v_folio bigint; v_cot uuid; v_rev uuid; v_existing public.cotizaciones%ROWTYPE;
BEGIN
  v_actor := public.cotizaciones_actor_exigir('cotizaciones','crear');
  IF p_vigencia_dias NOT BETWEEN 1 AND 365 OR p_clave_idempotencia IS NULL THEN RAISE EXCEPTION 'Vigencia o clave de idempotencia inválida'; END IF;
  SELECT u.cliente_id, u.numero_serie, u.marca, u.modelo, u.anio INTO v_cliente,v_serie,v_marca,v_modelo,v_anio
  FROM public.unidades u WHERE u.id=p_unidad_id AND u.activo FOR SHARE;
  IF NOT FOUND OR v_cliente IS DISTINCT FROM p_cliente_id THEN RAISE EXCEPTION 'La unidad no existe, está inactiva o no pertenece al cliente'; END IF;
  SELECT cl.nombre INTO v_cliente_nombre FROM public.clientes cl WHERE cl.id=p_cliente_id AND cl.activo;
  IF NOT FOUND THEN RAISE EXCEPTION 'El cliente no existe o está inactivo'; END IF;
  SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m WHERE m.id=p_modelo_id AND m.activo
    AND (v_anio IS NULL OR m.anio_desde IS NULL OR v_anio>=m.anio_desde) AND (v_anio IS NULL OR m.anio_hasta IS NULL OR v_anio<=m.anio_hasta)
    AND (v_marca IS NULL OR upper(btrim(v_marca))=upper(btrim(m.marca))) AND (v_modelo IS NULL OR upper(btrim(v_modelo))=upper(btrim(m.modelo)));
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.catalogo_configuraciones c WHERE c.id=p_configuracion_id AND c.familia_id=v_familia AND c.activo) THEN
    RAISE EXCEPTION 'Modelo/configuración inactivos o incompatibles por familia';
  END IF;
  INSERT INTO public.cotizaciones(unidad_id,cliente_id,creada_por,clave_idempotencia) VALUES(p_unidad_id,p_cliente_id,v_actor,p_clave_idempotencia) ON CONFLICT (clave_idempotencia) DO NOTHING RETURNING id,folio INTO v_cot,v_folio;
  IF v_cot IS NULL THEN
    SELECT * INTO v_existing FROM public.cotizaciones WHERE clave_idempotencia=p_clave_idempotencia;
    SELECT r.id INTO v_rev FROM public.cotizacion_revisiones r WHERE r.cotizacion_id=v_existing.id AND r.numero_revision=1;
    IF v_existing.unidad_id<>p_unidad_id OR v_existing.cliente_id<>p_cliente_id OR NOT EXISTS(SELECT 1 FROM public.cotizacion_revisiones r WHERE r.id=v_rev AND r.modelo_catalogo_id=p_modelo_id AND r.configuracion_id=p_configuracion_id AND r.vigencia_dias=p_vigencia_dias) THEN RAISE EXCEPTION 'Clave de idempotencia reutilizada con datos distintos'; END IF;
    RETURN QUERY SELECT v_existing.id,v_rev,'COT-'||CASE WHEN length(v_existing.folio::text)<6 THEN lpad(v_existing.folio::text,6,'0') ELSE v_existing.folio::text END; RETURN;
  END IF;
  INSERT INTO public.cotizacion_revisiones(cotizacion_id,numero_revision,cliente_nombre_snapshot,numero_serie_snapshot,marca_snapshot,modelo_snapshot,anio_snapshot,modelo_catalogo_id,configuracion_id,vigencia_dias,creada_por)
  SELECT v_cot,1,v_cliente_nombre,v_serie,v_marca,v_modelo,v_anio,p_modelo_id,p_configuracion_id,p_vigencia_dias,v_actor;
  SELECT r.id INTO v_rev FROM public.cotizacion_revisiones r WHERE r.cotizacion_id=v_cot AND r.numero_revision=1;
  RETURN QUERY SELECT v_cot,v_rev,'COT-'||CASE WHEN length(v_folio::text)<6 THEN lpad(v_folio::text,6,'0') ELSE v_folio::text END;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_guardar_borrador(
  p_revision_id uuid, p_version_esperada integer, p_observaciones text, p_accesorios jsonb DEFAULT '[]'::jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
  SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c WHERE c.id=v_rev.configuracion_id AND c.activo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuración inactiva'; END IF;
  SELECT m.familia_id INTO v_familia FROM public.catalogo_modelos_vehiculo m WHERE m.id=v_rev.modelo_catalogo_id AND m.activo;
  IF v_familia IS DISTINCT FROM v_cfg.familia_id THEN RAISE EXCEPTION 'Familia del modelo no coincide'; END IF;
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

CREATE OR REPLACE FUNCTION public.cotizacion_nueva_revision(p_cotizacion_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_last public.cotizacion_revisiones%ROWTYPE; v_id uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','crear');
  PERFORM 1 FROM public.cotizaciones q WHERE q.id=p_cotizacion_id AND q.cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  IF EXISTS(SELECT 1 FROM public.cotizacion_revisiones WHERE cotizacion_id=p_cotizacion_id AND estado='BORRADOR') THEN RAISE EXCEPTION 'Ya existe un borrador'; END IF;
  SELECT * INTO v_last FROM public.cotizacion_revisiones WHERE cotizacion_id=p_cotizacion_id ORDER BY numero_revision DESC LIMIT 1 FOR UPDATE;
  IF v_last.estado NOT IN ('ACEPTADA','RECHAZADA','SUSTITUIDA','EMITIDA') THEN RAISE EXCEPTION 'La revisión más reciente no permite abrir otra'; END IF;
  INSERT INTO public.cotizacion_revisiones(cotizacion_id,numero_revision,cliente_nombre_snapshot,numero_serie_snapshot,marca_snapshot,modelo_snapshot,anio_snapshot,modelo_catalogo_id,configuracion_id,vigencia_dias,subtotal_bruto,neto,iva,total_bruto,observaciones,creada_por)
  VALUES(p_cotizacion_id,v_last.numero_revision+1,v_last.cliente_nombre_snapshot,v_last.numero_serie_snapshot,v_last.marca_snapshot,v_last.modelo_snapshot,v_last.anio_snapshot,v_last.modelo_catalogo_id,v_last.configuracion_id,v_last.vigencia_dias,v_last.subtotal_bruto,v_last.neto,v_last.iva,v_last.total_bruto,v_last.observaciones,v_actor) RETURNING id INTO v_id;
  INSERT INTO public.cotizacion_conceptos(revision_id,tipo,configuracion_id,accesorio_id,tarifa_fabricacion_id,tarifa_accesorio_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,motivo_precio_manual,precio_manual_por)
  SELECT v_id,tipo,configuracion_id,accesorio_id,tarifa_fabricacion_id,tarifa_accesorio_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva,motivo_precio_manual,precio_manual_por FROM public.cotizacion_conceptos WHERE revision_id=v_last.id;
  IF v_last.estado='EMITIDA' THEN
    PERFORM set_config('app.cotizacion_transicion','EMITIDA>SUSTITUIDA',true);
    UPDATE public.cotizacion_revisiones SET estado='SUSTITUIDA' WHERE id=v_last.id;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_archivo_registrar(p_revision_id uuid,p_bucket text,p_ruta text,p_mime text,p_bytes bigint,p_nombre text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_id uuid; v_quote_id uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  IF p_mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp') OR p_bytes NOT BETWEEN 1 AND 20971520 OR btrim(coalesce(p_bucket,''))='' OR btrim(coalesce(p_ruta,''))='' OR btrim(coalesce(p_nombre,''))='' THEN RAISE EXCEPTION 'Archivo inválido'; END IF;
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  PERFORM 1 FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.cotizacion_revisiones r WHERE r.id=p_revision_id AND r.estado='EMITIDA' AND r.vence_en>clock_timestamp()) THEN RAISE EXCEPTION 'La revisión no admite comprobantes'; END IF;
  INSERT INTO public.cotizacion_archivos(revision_id,bucket_privado,ruta_storage,mime_type,tamano_bytes,nombre_original,subido_por) VALUES(p_revision_id,p_bucket,p_ruta,p_mime,p_bytes,p_nombre,v_actor) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_aceptar(p_revision_id uuid,p_archivo_id uuid DEFAULT NULL,p_nombre_aceptante text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_quote_id uuid; v_rev public.cotizacion_revisiones%ROWTYPE; v_acc uuid; v_cot public.cotizaciones%ROWTYPE;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  SELECT * INTO v_cot FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT r.* INTO v_rev FROM public.cotizacion_revisiones r WHERE r.id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_rev.estado<>'EMITIDA' OR clock_timestamp()>=v_rev.vence_en THEN RAISE EXCEPTION 'Solo se acepta una revisión emitida y vigente'; END IF;
  IF v_cot.id IS DISTINCT FROM v_rev.cotizacion_id THEN RAISE EXCEPTION 'Referencia de cotización inconsistente'; END IF;
  IF p_archivo_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cotizacion_archivos WHERE id=p_archivo_id AND revision_id=p_revision_id AND eliminado_en IS NULL) THEN RAISE EXCEPTION 'Archivo no pertenece a esta revisión'; END IF;
  INSERT INTO public.cotizacion_aceptaciones(cotizacion_id,revision_id,archivo_id,aceptada_por,nombre_aceptante) VALUES(v_rev.cotizacion_id,v_rev.id,p_archivo_id,v_actor,p_nombre_aceptante) RETURNING id INTO v_acc;
  PERFORM set_config('app.cotizacion_transicion','EMITIDA>ACEPTADA',true);
  UPDATE public.cotizacion_revisiones SET estado='ACEPTADA' WHERE id=v_rev.id;
  RETURN v_acc;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_rechazar(p_revision_id uuid,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_quote_id uuid; v_rev public.cotizacion_revisiones%ROWTYPE;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','rechazar');
  IF btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'El rechazo requiere motivo'; END IF;
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  PERFORM 1 FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o cancelada'; END IF;
  SELECT * INTO v_rev FROM public.cotizacion_revisiones WHERE id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_rev.estado<>'EMITIDA' OR clock_timestamp()>=v_rev.vence_en THEN RAISE EXCEPTION 'Solo puede rechazarse una revisión emitida y vigente'; END IF;
  PERFORM set_config('app.cotizacion_transicion','EMITIDA>RECHAZADA',true);
  UPDATE public.cotizacion_revisiones SET estado='RECHAZADA',motivo_estado=btrim(p_motivo) WHERE id=v_rev.id;
END $$;

CREATE OR REPLACE FUNCTION public.cotizacion_cancelar(p_cotizacion_id uuid,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','cancelar');
  IF btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'La cancelación requiere motivo'; END IF;
  UPDATE public.cotizaciones SET cancelada_en=now(),cancelada_por=v_actor,motivo_cancelacion=btrim(p_motivo)
  WHERE id=p_cotizacion_id AND cancelada_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o ya cancelada'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.catalogo_tarifa_fabricacion_crear(p_configuracion uuid,p_vigente_desde timestamptz,p_estado text,p_bruto numeric,p_modalidad text,p_tasa_iva numeric,p_motivo text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_id uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('catalogo','tarifas_modificar');
  IF p_vigente_desde IS NULL OR p_vigente_desde<now() OR btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'Vigencia futura y motivo son obligatorios'; END IF;
  INSERT INTO public.catalogo_tarifas_fabricacion(configuracion_id,vigente_desde,estado,base_bruta,modalidad,tasa_iva,creado_por,motivo)
  VALUES(p_configuracion,p_vigente_desde,p_estado,p_bruto,p_modalidad,p_tasa_iva,v_actor,btrim(p_motivo)) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
CREATE OR REPLACE FUNCTION public.catalogo_tarifa_accesorio_crear(p_configuracion_accesorio uuid,p_vigente_desde timestamptz,p_estado text,p_bruto numeric,p_tasa_iva numeric,p_motivo text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid; v_id uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('catalogo','tarifas_modificar');
  IF p_vigente_desde IS NULL OR p_vigente_desde<now() OR btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'Vigencia futura y motivo son obligatorios'; END IF;
  INSERT INTO public.catalogo_tarifas_accesorio(configuracion_accesorio_id,vigente_desde,estado,precio_bruto,tasa_iva,creado_por,motivo)
  VALUES(p_configuracion_accesorio,p_vigente_desde,p_estado,p_bruto,p_tasa_iva,v_actor,btrim(p_motivo)) RETURNING id INTO v_id;
  RETURN v_id;
END $$;
CREATE OR REPLACE FUNCTION public.catalogo_accesorio_configurar_tasa_manual(p_accesorio_id uuid,p_tasa_iva numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_actor uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('catalogo','administrar');
  IF p_tasa_iva IS NULL OR p_tasa_iva NOT BETWEEN 0 AND 1 THEN RAISE EXCEPTION 'Tasa fiscal configurable inválida'; END IF;
  UPDATE public.catalogo_accesorios SET tasa_iva_manual=p_tasa_iva WHERE id=p_accesorio_id AND permite_precio_manual;
  IF NOT FOUND THEN RAISE EXCEPTION 'Accesorio inexistente o no admite precio manual'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.catalogo_tarifa_fabricacion_crear(uuid,timestamptz,text,numeric,text,numeric,text),public.catalogo_tarifa_accesorio_crear(uuid,timestamptz,text,numeric,numeric,text),public.catalogo_accesorio_configurar_tasa_manual(uuid,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalogo_tarifa_fabricacion_crear(uuid,timestamptz,text,numeric,text,numeric,text),public.catalogo_tarifa_accesorio_crear(uuid,timestamptz,text,numeric,numeric,text),public.catalogo_accesorio_configurar_tasa_manual(uuid,numeric) TO service_role;

-- Las tablas de cotizaciones se consultan por backend, pero se escriben solo por estas funciones.
REVOKE ALL ON public.cotizaciones,public.cotizacion_revisiones,public.cotizacion_conceptos,public.cotizacion_aceptaciones,public.cotizacion_archivos FROM service_role;
GRANT SELECT ON public.cotizaciones,public.cotizacion_revisiones,public.cotizacion_conceptos,public.cotizacion_aceptaciones,public.cotizacion_archivos TO service_role;
REVOKE ALL ON FUNCTION public.cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid), public.cotizacion_guardar_borrador(uuid,integer,text,jsonb), public.cotizacion_emitir(uuid,integer), public.cotizacion_nueva_revision(uuid), public.cotizacion_archivo_registrar(uuid,text,text,text,bigint,text), public.cotizacion_aceptar(uuid,uuid,text), public.cotizacion_rechazar(uuid,text), public.cotizacion_cancelar(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid), public.cotizacion_guardar_borrador(uuid,integer,text,jsonb), public.cotizacion_emitir(uuid,integer), public.cotizacion_nueva_revision(uuid), public.cotizacion_archivo_registrar(uuid,text,text,text,bigint,text), public.cotizacion_aceptar(uuid,uuid,text), public.cotizacion_rechazar(uuid,text), public.cotizacion_cancelar(uuid,text) TO service_role;

-- Semillas de permisos auditables requieren contexto de actor válido para el trigger existente.
SELECT set_config('app.actor_tipo', 'sistema', true);
SELECT set_config('app.actor_id', '', true);
SELECT set_config('app.suprimir_notificaciones', 'true', true);
INSERT INTO public.permisos (modulo, operacion, descripcion) VALUES
 ('catalogo','consultar','Consultar configuración y precios de venta del catálogo.'),
 ('catalogo','administrar','Administrar familias, modelos, compatibilidad y accesorios.'),
 ('catalogo','tarifas_modificar','Crear nuevas vigencias de tarifa.'),
 ('cotizaciones','consultar','Consultar cotizaciones e historial.'),
 ('cotizaciones','crear','Crear cotizaciones.'),
 ('cotizaciones','editar_borrador','Editar borradores con control de versión.'),
 ('cotizaciones','emitir_revision','Emitir revisiones comerciales.'),
 ('cotizaciones','aceptar','Registrar aceptación de revisión.'),
 ('cotizaciones','rechazar','Rechazar revisiones emitidas con motivo.'),
 ('cotizaciones','cancelar','Cancelar cotizaciones.'),
 ('cotizaciones','documentos_descargar','Consultar comprobantes de aceptación.')
ON CONFLICT (modulo, operacion) DO NOTHING;
INSERT INTO public.rol_permisos (rol_id, permiso_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permisos p
WHERE (r.codigo = 'ADMINISTRACION' AND p.modulo IN ('catalogo','cotizaciones'))
   OR (r.codigo = 'VENTAS' AND p.modulo = 'cotizaciones' AND p.operacion <> 'administrar')
   OR (r.codigo = 'VENTAS' AND p.modulo = 'catalogo' AND p.operacion = 'consultar')
ON CONFLICT DO NOTHING;

-- No se insertan tarifas ni valores comerciales. Los grants a service_role permiten que
-- el backend opere; la autorización por rol de aplicación debe validarse en cada función.
COMMIT;
