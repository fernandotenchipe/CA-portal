-- PROPUESTA NO EJECUTADA. Fase 8.4.2: Ordenes de Fabricacion.
-- Mantener fuera de supabase/migrations hasta revision y autorizacion expresa.
-- No modifica filas historicas ni reserva/reescribe folios de Hoja de Trabajo.
-- Probar en un cluster PostgreSQL 17 aislado antes de convertir en migracion.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- El DML de permisos hecho por la migracion queda atribuido al sistema en V4.
SET LOCAL app.actor_tipo = 'sistema';
SET LOCAL app.actor_id = '';

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 170000 THEN
    RAISE EXCEPTION 'Fase 8.4 requiere PostgreSQL 17 o posterior';
  END IF;
  IF to_regclass('public.ordenes_fabricacion') IS NULL
     OR to_regclass('public.versiones_fabricacion') IS NULL
     OR to_regclass('public.documentos_cortos') IS NULL
     OR to_regclass('public.trabajos') IS NULL
     OR to_regclass('public.roles') IS NULL
     OR to_regclass('public.permisos') IS NULL
     OR to_regclass('public.rol_permisos') IS NULL
     OR to_regclass('public.usuarios') IS NULL
     OR to_regclass('public.auditoria') IS NULL
     OR to_regprocedure('public.registrar_auditoria()') IS NULL
     OR to_regprocedure('public.validar_contexto_actor()') IS NULL THEN
    RAISE EXCEPTION 'Faltan objetos V4 requeridos; inspeccionar el esquema desplegado';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='ordenes_fabricacion'
       AND column_name IN ('especificaciones_borrador','revision_borrador')
  ) OR to_regclass('public.documentos_cortos_tipos_servicio') IS NOT NULL
    OR to_regclass('public.ordenes_fabricacion_archivos') IS NOT NULL THEN
    RAISE EXCEPTION 'Se detecto despliegue parcial; conciliar antes de continuar';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='unidades' AND column_name='tipo_camion')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='unidades' AND column_name='color')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='unidades' AND column_name='chasis') THEN
    RAISE EXCEPTION 'Se requieren las columnas de unidad agregadas por Fase 7';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='orden_crear_version_inicial' AND NOT tgisinternal)
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_estado_validar' AND NOT tgisinternal)
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.documentos_cortos'::regclass AND tgname='documentos_estado_trabajo_validar' AND NOT tgisinternal)
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.documentos_cortos'::regclass AND tgname='documentos_folio_reserva_inicial' AND NOT tgisinternal)
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.ordenes_fabricacion'::regclass AND tgname='ordenes_fabricacion_auditoria' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Faltan triggers V4/Fase 7 esperados; no aplicar sobre un esquema divergente';
  END IF;
  IF (SELECT count(*) FROM public.roles WHERE codigo IN('ADMINISTRACION','VENTAS','LOGISTICA') AND activo)<>3 THEN
    RAISE EXCEPTION 'Se esperan los tres roles actuales activos antes de extender sus permisos';
  END IF;
END;
$$;

-- Una Hoja puede registrar varios servicios. Solo la clasificación explícita
-- fabricacion_nueva permite asociar una orden; no se infiere desde trabajos libres.
CREATE TABLE public.documentos_cortos_tipos_servicio (
  documento_corto_id uuid NOT NULL
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  tipo_servicio text NOT NULL
    CHECK (tipo_servicio IN ('fabricacion_nueva','reparacion','modificacion')),
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (documento_corto_id,tipo_servicio)
);
CREATE INDEX documentos_cortos_tipos_servicio_tipo_idx
  ON public.documentos_cortos_tipos_servicio(tipo_servicio,documento_corto_id);

ALTER TABLE public.ordenes_fabricacion
  ADD COLUMN especificaciones_borrador jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(especificaciones_borrador)='object'),
  ADD COLUMN revision_borrador bigint NOT NULL DEFAULT 0 CHECK (revision_borrador>=0);
ALTER TABLE public.versiones_fabricacion
  ADD COLUMN revision_borrador bigint,
  ADD COLUMN contexto_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK(jsonb_typeof(contexto_snapshot)='object');
CREATE UNIQUE INDEX versiones_fabricacion_revision_uq
  ON public.versiones_fabricacion(orden_fabricacion_id,revision_borrador)
  WHERE revision_borrador IS NOT NULL;

-- Retira la V1 vacia solo para ordenes nuevas; filas/versiones ya existentes
-- permanecen intactas y sus numeros no se recalculan.
DROP TRIGGER IF EXISTS orden_crear_version_inicial ON public.ordenes_fabricacion;

-- Versiones conservan los adjuntos que formaron parte de su confirmacion.
-- Los UUID compuestos impiden enlazar archivos/versiones de otra orden.
CREATE TABLE public.ordenes_fabricacion_archivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden_fabricacion_id uuid NOT NULL
    REFERENCES public.ordenes_fabricacion(id) ON DELETE RESTRICT,
  categoria text NOT NULL CHECK (categoria IN ('fotografia','plano','documento_tecnico')),
  ruta_storage text NOT NULL UNIQUE CHECK (btrim(ruta_storage)<>''),
  nombre_archivo text NOT NULL CHECK (btrim(nombre_archivo)<>''),
  tipo_contenido text,
  tamano_bytes bigint CHECK (tamano_bytes IS NULL OR tamano_bytes>0),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-fA-F]{64}$'),
  descripcion text,
  subida_por uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  subida_en timestamptz NOT NULL DEFAULT now(),
  eliminada_por uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  eliminada_en timestamptz,
  CONSTRAINT orden_archivo_baja_coherente CHECK ((eliminada_por IS NULL)=(eliminada_en IS NULL)),
  UNIQUE (orden_fabricacion_id,id)
);
CREATE INDEX ordenes_fabricacion_archivos_orden_idx
  ON public.ordenes_fabricacion_archivos(orden_fabricacion_id,categoria,subida_en DESC);
CREATE TABLE public.versiones_fabricacion_archivos (
  version_fabricacion_id uuid NOT NULL,
  orden_fabricacion_id uuid NOT NULL,
  archivo_id uuid NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (version_fabricacion_id,archivo_id),
  FOREIGN KEY (orden_fabricacion_id,version_fabricacion_id)
    REFERENCES public.versiones_fabricacion(orden_fabricacion_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (orden_fabricacion_id,archivo_id)
    REFERENCES public.ordenes_fabricacion_archivos(orden_fabricacion_id,id) ON DELETE RESTRICT
);
CREATE INDEX versiones_fabricacion_archivos_archivo_idx
  ON public.versiones_fabricacion_archivos(archivo_id);
-- Registro de idempotencia: incluso confirmar de nuevo un mismo borrador no
-- agrega una version; la revision queda asociada al snapshot ya vigente.
CREATE TABLE public.confirmaciones_fabricacion (
  orden_fabricacion_id uuid NOT NULL,
  revision_borrador bigint NOT NULL CHECK(revision_borrador>0),
  version_fabricacion_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  confirmado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(orden_fabricacion_id,revision_borrador),
  FOREIGN KEY(orden_fabricacion_id,version_fabricacion_id)
    REFERENCES public.versiones_fabricacion(orden_fabricacion_id,id) ON DELETE RESTRICT
);
CREATE INDEX confirmaciones_fabricacion_version_idx
  ON public.confirmaciones_fabricacion(version_fabricacion_id);

-- JSON estricto: allowlist por tipo de carroceria, valores de componente
-- triestado y obligatorios de confirmacion. No impone limites dimensionables.
CREATE OR REPLACE FUNCTION public.validar_especificaciones_plataforma(p jsonb,p_completa boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE
SET search_path=pg_catalog AS $$
DECLARE k text; v jsonb; dim jsonb; comps jsonb; estado text; cantidad jsonb;
  top_keys text[] := ARRAY['tipo_carroceria','dimensiones','componentes','observaciones','especificaciones_especiales'];
  simple_keys text[] := ARRAY[
    'piso_1_pulgada','piso_1_5_pulgadas','piso_con_omega','lamina_antiderrapante','lamina_lisa',
    'redila_claro_abierto','redila_claro_cerrado','redila_materialista',
    'puerta_libro','puertas_desmontables','puertas_ganaderas',
    'protector_frontal_materialista','protector_tipo_laredo','luces_led','luces_normal',
    'portaplaca','kit_dot','estribo_normal_40_pulgadas','estribo_ancho_80_pulgadas',
    'estribo_aluminio_toda_defensa','lamina_aluminio_estribo','banderolas','sirena_reversa',
    'caja_herramientas','cajonera','topes_hule','loderas','estribo_cabina','tanques','muelles',
    'portallantas','portarombos'
  ];
BEGIN
  IF p IS NULL OR jsonb_typeof(p)<>'object' THEN RAISE EXCEPTION 'El borrador debe ser un objeto JSON'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT (k=ANY(top_keys)) THEN RAISE EXCEPTION 'Clave de especificacion no permitida: %',k; END IF;
  END LOOP;
  IF p_completa AND p->>'tipo_carroceria' IS DISTINCT FROM 'plataforma' THEN
    RAISE EXCEPTION 'tipo_carroceria=plataforma es obligatorio para confirmar';
  ELSIF p ? 'tipo_carroceria' AND p->>'tipo_carroceria'<>'plataforma' THEN
    RAISE EXCEPTION 'Tipo de carroceria no habilitado';
  END IF;
  dim:=p->'dimensiones';
  IF dim IS NOT NULL THEN
    IF jsonb_typeof(dim)<>'object' THEN RAISE EXCEPTION 'dimensiones debe ser un objeto'; END IF;
    FOR k IN SELECT jsonb_object_keys(dim) LOOP
      IF k NOT IN ('largo_pies','ancho_pies','alto_metros') THEN RAISE EXCEPTION 'Dimension desconocida: %',k; END IF;
      IF jsonb_typeof(dim->k)<>'number' OR (dim->>k)::numeric<=0 THEN
        RAISE EXCEPTION 'La dimension % debe ser numerica y positiva',k;
      END IF;
    END LOOP;
  END IF;
  IF p_completa THEN
    IF dim IS NULL OR NOT (dim ? 'largo_pies' AND dim ? 'ancho_pies' AND dim ? 'alto_metros') THEN
      RAISE EXCEPTION 'Largo, ancho y alto son obligatorios para confirmar';
    END IF;
  END IF;
  comps:=p->'componentes';
  IF comps IS NOT NULL THEN
    IF jsonb_typeof(comps)<>'object' THEN RAISE EXCEPTION 'componentes debe ser un objeto'; END IF;
    FOR k IN SELECT jsonb_object_keys(comps) LOOP
      IF k='focos_laterales' THEN
        v:=comps->k;
        IF jsonb_typeof(v)<>'object' OR (v - ARRAY['estado','cantidad'])<>'{}'::jsonb THEN
          RAISE EXCEPTION 'focos_laterales requiere estado y cantidad';
        END IF;
        estado:=v->>'estado'; cantidad:=v->'cantidad';
        IF estado IS NULL OR estado NOT IN ('pendiente','incluido','no_aplica') THEN RAISE EXCEPTION 'Estado de focos laterales invalido'; END IF;
        IF estado='incluido' THEN
          IF jsonb_typeof(cantidad)<>'number' OR (v->>'cantidad') !~ '^[0-9]+$' OR (v->>'cantidad')::integer<1 THEN
            RAISE EXCEPTION 'Cantidad de focos laterales debe ser entero positivo al incluirlos';
          END IF;
        ELSIF cantidad IS NOT NULL AND cantidad<>'null'::jsonb THEN
          RAISE EXCEPTION 'Cantidad solo se captura cuando focos_laterales esta incluido';
        END IF;
      ELSIF k=ANY(simple_keys) THEN
        IF jsonb_typeof(comps->k)<>'string' OR comps->>k NOT IN ('pendiente','incluido','no_aplica') THEN
          RAISE EXCEPTION 'Estado invalido para componente %',k;
        END IF;
      ELSE
        RAISE EXCEPTION 'Componente no permitido: %',k;
      END IF;
    END LOOP;
  END IF;
  FOREACH k IN ARRAY ARRAY['observaciones','especificaciones_especiales'] LOOP
    IF p ? k AND jsonb_typeof(p->k) NOT IN ('string','null') THEN
      RAISE EXCEPTION '% debe ser texto o null',k;
    END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.normalizar_especificaciones_plataforma(p jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE
SET search_path=pg_catalog AS $$
DECLARE c jsonb:=coalesce(p->'componentes','{}'::jsonb); k text;
BEGIN
  FOREACH k IN ARRAY ARRAY[
    'piso_1_pulgada','piso_1_5_pulgadas','piso_con_omega','lamina_antiderrapante','lamina_lisa',
    'redila_claro_abierto','redila_claro_cerrado','redila_materialista','puerta_libro',
    'puertas_desmontables','puertas_ganaderas','protector_frontal_materialista','protector_tipo_laredo',
    'luces_led','luces_normal','portaplaca','kit_dot','estribo_normal_40_pulgadas',
    'estribo_ancho_80_pulgadas','estribo_aluminio_toda_defensa','lamina_aluminio_estribo',
    'banderolas','sirena_reversa','caja_herramientas','cajonera','topes_hule','loderas',
    'estribo_cabina','tanques','muelles','portallantas','portarombos'
  ] LOOP
    IF NOT (c ? k) THEN c:=c || jsonb_build_object(k,'pendiente'); END IF;
  END LOOP;
  IF NOT (c ? 'focos_laterales') THEN
    c:=c || jsonb_build_object('focos_laterales',jsonb_build_object('estado','pendiente','cantidad',NULL));
  END IF;
  RETURN jsonb_set(p,'{componentes}',c,true);
END $$;

-- Snapshot automatico de identificadores/labels maestros al confirmar.
-- No duplica captura editable y mantiene reproducible la impresion historica.
CREATE OR REPLACE FUNCTION public.snapshot_contexto_orden_fabricacion(p_orden uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'orden_id',o.id,'folio_fabricacion',o.folio_digital,
    'hoja_trabajo',jsonb_build_object('id',d.id,'folio',d.folio_fisico,'fecha',d.fecha_documento),
    'cliente',jsonb_build_object('id',c.id,'nombre',c.nombre,'razon_social',c.razon_social),
    'camion',jsonb_build_object('id',u.id,'numero_serie',u.numero_serie,'tipo',u.tipo_camion,
      'marca',u.marca,'modelo',u.modelo,'anio',u.anio,'placas',u.placas,'color',u.color,'chasis',u.chasis)
  )
  FROM public.ordenes_fabricacion o
  JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
  JOIN public.unidades u ON u.id=d.unidad_id
  JOIN public.clientes c ON c.id=u.cliente_id
  WHERE o.id=p_orden
$$;

-- Todas las operaciones de modificacion bloquean primero la Hoja y despues
-- la orden. El gate de cierre de Hoja usa el mismo orden; evita carreras y
-- deadlocks del patrón hijo->Hoja de los UPDATE directos heredados.
CREATE OR REPLACE FUNCTION public.guardar_borrador_orden_fabricacion(p_orden uuid,p_revision_esperada bigint,p_borrador jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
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
END $$;

CREATE OR REPLACE FUNCTION public.confirmar_version_fabricacion(p_orden uuid,p_revision bigint,p_archivos uuid[] DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE doc uuid; ord public.ordenes_fabricacion%ROWTYPE; ds text; dc timestamptz;
 actor uuid; existing uuid; latest public.versiones_fabricacion%ROWTYPE; spec jsonb; new_id uuid;
 file_id uuid; file_order uuid; file_deleted timestamptz; expected_ids uuid[]; existing_ids uuid[];
BEGIN
  SELECT ctx.usuario_id INTO actor FROM public.validar_contexto_actor() ctx WHERE ctx.tipo_actor='usuario';
  IF actor IS NULL THEN RAISE EXCEPTION 'Confirmar version requiere actor usuario'; END IF;
  SELECT o.documento_corto_id INTO doc FROM public.ordenes_fabricacion o WHERE o.id=p_orden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada' USING ERRCODE='P0002'; END IF;
  SELECT d.estado_trabajo,d.cancelado_en INTO ds,dc FROM public.documentos_cortos d WHERE d.id=doc FOR SHARE;
  SELECT * INTO ord FROM public.ordenes_fabricacion o WHERE o.id=p_orden FOR UPDATE;
  expected_ids:=coalesce((SELECT array_agg(x ORDER BY x) FROM unnest(coalesce(p_archivos,'{}'::uuid[])) x),'{}'::uuid[]);
  SELECT c.version_fabricacion_id INTO existing FROM public.confirmaciones_fabricacion c
   WHERE c.orden_fabricacion_id=p_orden AND c.revision_borrador=p_revision;
  IF FOUND THEN
    SELECT coalesce(array_agg(a.archivo_id ORDER BY a.archivo_id),'{}'::uuid[]) INTO existing_ids
      FROM public.versiones_fabricacion_archivos a WHERE a.version_fabricacion_id=existing;
    IF existing_ids<>expected_ids THEN RAISE EXCEPTION 'Reintento no idempotente: adjuntos distintos'; END IF;
    RETURN existing;
  END IF;
  IF ds<>'en_construccion' OR dc IS NOT NULL OR ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL THEN
    RAISE EXCEPTION 'Orden u Hoja no admite confirmar';
  END IF;
  IF ord.revision_borrador<>p_revision THEN RAISE EXCEPTION 'Revision obsoleta' USING ERRCODE='40001'; END IF;
  PERFORM public.validar_especificaciones_plataforma(ord.especificaciones_borrador,true);
  spec:=public.normalizar_especificaciones_plataforma(ord.especificaciones_borrador);
  IF cardinality(coalesce(p_archivos,'{}'::uuid[]))<>(SELECT count(DISTINCT x) FROM unnest(coalesce(p_archivos,'{}'::uuid[])) x) THEN
    RAISE EXCEPTION 'Lista de archivos duplicada';
  END IF;
  SELECT * INTO latest FROM public.versiones_fabricacion v
    WHERE v.orden_fabricacion_id=p_orden ORDER BY v.numero_version DESC LIMIT 1;
  IF FOUND AND latest.especificaciones=spec THEN
    SELECT coalesce(array_agg(a.archivo_id ORDER BY a.archivo_id),'{}'::uuid[]) INTO existing_ids
      FROM public.versiones_fabricacion_archivos a WHERE a.version_fabricacion_id=latest.id;
    IF existing_ids=expected_ids THEN
      INSERT INTO public.confirmaciones_fabricacion(orden_fabricacion_id,revision_borrador,version_fabricacion_id,actor_id)
        VALUES(p_orden,p_revision,latest.id,actor);
      RETURN latest.id;
    END IF;
  END IF;
  INSERT INTO public.versiones_fabricacion(orden_fabricacion_id,numero_version,version_esquema,
      especificaciones,creada_por,revision_borrador,contexto_snapshot)
    SELECT p_orden,coalesce(max(numero_version),0)+1,1,spec,actor,p_revision,
           public.snapshot_contexto_orden_fabricacion(p_orden)
      FROM public.versiones_fabricacion WHERE orden_fabricacion_id=p_orden
    RETURNING id INTO new_id;
  FOREACH file_id IN ARRAY coalesce(p_archivos,'{}'::uuid[]) LOOP
    SELECT f.orden_fabricacion_id,f.eliminada_en INTO file_order,file_deleted
      FROM public.ordenes_fabricacion_archivos f WHERE f.id=file_id FOR SHARE;
    IF NOT FOUND OR file_order<>p_orden OR file_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'Evidencia inexistente, eliminada o de otra orden';
    END IF;
    INSERT INTO public.versiones_fabricacion_archivos(version_fabricacion_id,orden_fabricacion_id,archivo_id)
      VALUES(new_id,p_orden,file_id);
  END LOOP;
  INSERT INTO public.confirmaciones_fabricacion(orden_fabricacion_id,revision_borrador,version_fabricacion_id,actor_id)
    VALUES(p_orden,p_revision,new_id,actor);
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.finalizar_orden_fabricacion(p_orden uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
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
END $$;

CREATE OR REPLACE FUNCTION public.cancelar_orden_fabricacion(p_orden uuid,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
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
END $$;

CREATE OR REPLACE FUNCTION public.validar_clasificacion_servicio_fabricacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE doc uuid; actor_kind text; actor uuid; state text; canceled timestamptz;
BEGIN
  doc:=CASE WHEN TG_OP='DELETE' THEN OLD.documento_corto_id ELSE NEW.documento_corto_id END;
  SELECT d.estado_trabajo,d.cancelado_en INTO state,canceled FROM public.documentos_cortos d WHERE d.id=doc FOR UPDATE;
  IF state<>'en_construccion' OR canceled IS NOT NULL THEN RAISE EXCEPTION 'Clasificacion solo editable en Hoja abierta'; END IF;
  SELECT c.tipo_actor,c.usuario_id INTO actor_kind,actor FROM public.validar_contexto_actor() c;
  IF actor_kind<>'usuario' THEN RAISE EXCEPTION 'Clasificacion requiere actor usuario'; END IF;
  IF TG_OP='UPDATE' AND (NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id OR NEW.tipo_servicio IS DISTINCT FROM OLD.tipo_servicio OR NEW.creado_en IS DISTINCT FROM OLD.creado_en) THEN
    RAISE EXCEPTION 'La clasificacion no se reasigna; elimine y registre la clasificacion correcta';
  END IF;
  IF TG_OP='DELETE' AND OLD.tipo_servicio='fabricacion_nueva' AND EXISTS(SELECT 1 FROM public.ordenes_fabricacion o WHERE o.documento_corto_id=doc) THEN
    RAISE EXCEPTION 'No se elimina fabricacion_nueva si existe orden vinculada';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documentos_cortos_tipos_servicio_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.documentos_cortos_tipos_servicio
  FOR EACH ROW EXECUTE FUNCTION public.validar_clasificacion_servicio_fabricacion();
CREATE TRIGGER documentos_cortos_tipos_servicio_auditoria
  AFTER INSERT OR UPDATE OR DELETE ON public.documentos_cortos_tipos_servicio
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();

CREATE OR REPLACE FUNCTION public.validar_evidencia_orden_fabricacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_kind text; actor uuid; state text; canceled timestamptz; linked boolean;
BEGIN
  SELECT c.tipo_actor,c.usuario_id INTO actor_kind,actor FROM public.validar_contexto_actor() c;
  IF TG_OP='INSERT' THEN
    SELECT d.estado_trabajo,d.cancelado_en INTO state,canceled
      FROM public.ordenes_fabricacion o JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
     WHERE o.id=NEW.orden_fabricacion_id FOR SHARE OF d;
    IF NOT FOUND OR state<>'en_construccion' OR canceled IS NOT NULL THEN RAISE EXCEPTION 'Evidencia requiere orden y Hoja abiertas'; END IF;
    IF actor_kind<>'usuario' THEN RAISE EXCEPTION 'Evidencia requiere actor usuario'; END IF;
    NEW.subida_por:=actor;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.orden_fabricacion_id IS DISTINCT FROM OLD.orden_fabricacion_id
     OR NEW.ruta_storage IS DISTINCT FROM OLD.ruta_storage OR NEW.subida_por IS DISTINCT FROM OLD.subida_por
     OR NEW.subida_en IS DISTINCT FROM OLD.subida_en THEN RAISE EXCEPTION 'Identidad y origen de archivo inmutables'; END IF;
  IF NEW.eliminada_en IS DISTINCT FROM OLD.eliminada_en THEN
    IF OLD.eliminada_en IS NOT NULL OR NEW.eliminada_en IS NULL OR actor_kind<>'usuario' THEN RAISE EXCEPTION 'Baja de archivo invalida'; END IF;
    SELECT EXISTS(SELECT 1 FROM public.versiones_fabricacion_archivos a WHERE a.archivo_id=OLD.id) INTO linked;
    IF linked THEN RAISE EXCEPTION 'Un archivo de una version confirmada no se da de baja'; END IF;
    NEW.eliminada_por:=actor; NEW.eliminada_en:=clock_timestamp();
  ELSIF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
    RAISE EXCEPTION 'Metadatos de archivo inmutables';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ordenes_fabricacion_archivos_guard
  BEFORE INSERT OR UPDATE ON public.ordenes_fabricacion_archivos
  FOR EACH ROW EXECUTE FUNCTION public.validar_evidencia_orden_fabricacion();
CREATE TRIGGER ordenes_fabricacion_archivos_auditoria
  AFTER INSERT OR UPDATE OR DELETE ON public.ordenes_fabricacion_archivos
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();
CREATE OR REPLACE FUNCTION public.bloquear_borrado_archivo_fabricacion()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Los metadatos de evidencia de fabricacion son historicos; use baja logica'; END $$;
CREATE TRIGGER ordenes_fabricacion_archivos_no_delete
  BEFORE DELETE ON public.ordenes_fabricacion_archivos
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_borrado_archivo_fabricacion();

CREATE OR REPLACE FUNCTION public.proteger_version_fabricacion_archivos()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'La evidencia incorporada a una version confirmada es inmutable'; END $$;
CREATE TRIGGER versiones_fabricacion_archivos_inmutables
  BEFORE UPDATE OR DELETE ON public.versiones_fabricacion_archivos
  FOR EACH ROW EXECUTE FUNCTION public.proteger_version_fabricacion_archivos();
CREATE TRIGGER versiones_fabricacion_archivos_auditoria
  AFTER INSERT OR UPDATE OR DELETE ON public.versiones_fabricacion_archivos
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();
CREATE TRIGGER confirmaciones_fabricacion_auditoria
  AFTER INSERT OR UPDATE OR DELETE ON public.confirmaciones_fabricacion
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();
CREATE OR REPLACE FUNCTION public.bloquear_cambios_confirmacion_fabricacion()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'El registro de confirmacion es append-only'; END $$;
CREATE TRIGGER confirmaciones_fabricacion_inmutables
  BEFORE UPDATE OR DELETE ON public.confirmaciones_fabricacion
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_cambios_confirmacion_fabricacion();

CREATE OR REPLACE FUNCTION public.validar_motivo_cancelacion_orden()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_kind text;
BEGIN
  IF NEW.cancelado_en IS DISTINCT FROM OLD.cancelado_en AND NEW.cancelado_en IS NOT NULL THEN
    SELECT c.tipo_actor INTO actor_kind FROM public.validar_contexto_actor() c;
    IF actor_kind<>'usuario' OR btrim(coalesce(NEW.motivo_cancelacion,''))='' THEN
      RAISE EXCEPTION 'Cancelar requiere actor usuario y motivo';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ordenes_fabricacion_cancelacion_motivo
  BEFORE UPDATE ON public.ordenes_fabricacion
  FOR EACH ROW EXECUTE FUNCTION public.validar_motivo_cancelacion_orden();

CREATE OR REPLACE FUNCTION public.validar_orden_servicio_fabricacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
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
END $$;
CREATE TRIGGER ordenes_fabricacion_servicio_validar
  BEFORE INSERT OR UPDATE ON public.ordenes_fabricacion
  FOR EACH ROW EXECUTE FUNCTION public.validar_orden_servicio_fabricacion();

CREATE OR REPLACE FUNCTION public.proteger_unidad_con_orden_fabricacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.unidad_id IS DISTINCT FROM OLD.unidad_id AND EXISTS(
    SELECT 1 FROM public.ordenes_fabricacion o WHERE o.documento_corto_id=OLD.id) THEN
    RAISE EXCEPTION 'No se cambia el camion mientras exista una Orden de Fabricacion vinculada';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documentos_cortos_unidad_orden_fabricacion
  BEFORE UPDATE OF unidad_id ON public.documentos_cortos
  FOR EACH ROW EXECUTE FUNCTION public.proteger_unidad_con_orden_fabricacion();

CREATE OR REPLACE FUNCTION public.validar_cierre_hoja_fabricacion_pendiente()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ord_state text; ord_cancel timestamptz;
BEGIN
  IF OLD.estado_trabajo IS DISTINCT FROM 'finalizado' AND NEW.estado_trabajo='finalizado' THEN
    SELECT o.estado,o.cancelado_en INTO ord_state,ord_cancel FROM public.ordenes_fabricacion o
      WHERE o.documento_corto_id=OLD.id FOR UPDATE;
    IF FOUND AND ord_state<>'finalizado' AND ord_cancel IS NULL THEN
      RAISE EXCEPTION 'Hoja no finalizable mientras la fabricacion esta pendiente';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documentos_cortos_fabricacion_cierre_gate
  BEFORE UPDATE OF estado_trabajo ON public.documentos_cortos
  FOR EACH ROW EXECUTE FUNCTION public.validar_cierre_hoja_fabricacion_pendiente();

-- RLS y acceso conservan el patrón vigente: service_role solo del lado backend.
REVOKE ALL ON TABLE public.documentos_cortos_tipos_servicio,public.ordenes_fabricacion_archivos,
  public.versiones_fabricacion_archivos,public.confirmaciones_fabricacion FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.documentos_cortos_tipos_servicio TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.ordenes_fabricacion_archivos TO service_role;
GRANT SELECT ON public.versiones_fabricacion_archivos TO service_role;
GRANT SELECT ON public.confirmaciones_fabricacion TO service_role;
ALTER TABLE public.documentos_cortos_tipos_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordenes_fabricacion_archivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.versiones_fabricacion_archivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.confirmaciones_fabricacion ENABLE ROW LEVEL SECURITY;
REVOKE TRUNCATE ON public.documentos_cortos_tipos_servicio,public.ordenes_fabricacion_archivos,
  public.versiones_fabricacion_archivos,public.confirmaciones_fabricacion FROM PUBLIC,anon,authenticated,service_role;
REVOKE TRUNCATE ON public.ordenes_fabricacion,public.versiones_fabricacion FROM PUBLIC,anon,authenticated,service_role;

-- Las órdenes solo cambian por RPCs con bloqueo Hoja->Orden y contexto de actor.
REVOKE UPDATE ON public.ordenes_fabricacion FROM service_role;
REVOKE ALL ON FUNCTION public.crear_version_fabricacion(uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.crear_version_fabricacion_excepcional(uuid,integer,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.guardar_borrador_orden_fabricacion(uuid,bigint,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirmar_version_fabricacion(uuid,bigint,uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalizar_orden_fabricacion(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancelar_orden_fabricacion(uuid,text) TO service_role;

-- Seguridad por operación del backend. Los tres roles reciben las ocho
-- operaciones aprobadas; la asignación se puede reducir posteriormente.
INSERT INTO public.permisos(modulo,operacion,descripcion) VALUES
 ('ordenes_fabricacion','consultar','Consultar ordenes de fabricacion.'),
 ('ordenes_fabricacion','crear','Crear ordenes de fabricacion.'),
 ('ordenes_fabricacion','editar','Editar borradores de fabricacion.'),
 ('ordenes_fabricacion','confirmar','Confirmar versiones de fabricacion.'),
 ('ordenes_fabricacion','finalizar','Finalizar ordenes de fabricacion.'),
 ('ordenes_fabricacion','cancelar','Cancelar ordenes de fabricacion.'),
 ('ordenes_fabricacion','descargar','Descargar evidencias privadas.'),
 ('ordenes_fabricacion','imprimir','Imprimir ordenes/versiones.')
ON CONFLICT(modulo,operacion) DO NOTHING;
INSERT INTO public.rol_permisos(rol_id,permiso_id)
SELECT r.id,p.id FROM public.roles r CROSS JOIN public.permisos p
 WHERE r.codigo IN ('ADMINISTRACION','VENTAS','LOGISTICA')
   AND p.modulo='ordenes_fabricacion'
ON CONFLICT DO NOTHING;

REVOKE ALL ON FUNCTION public.validar_especificaciones_plataforma(jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.normalizar_especificaciones_plataforma(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.snapshot_contexto_orden_fabricacion(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_clasificacion_servicio_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_evidencia_orden_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_version_fabricacion_archivos() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.bloquear_borrado_archivo_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.bloquear_cambios_confirmacion_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_motivo_cancelacion_orden() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_orden_servicio_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.proteger_unidad_con_orden_fabricacion() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.validar_cierre_hoja_fabricacion_pendiente() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.guardar_borrador_orden_fabricacion(uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.confirmar_version_fabricacion(uuid,bigint,uuid[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finalizar_orden_fabricacion(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.cancelar_orden_fabricacion(uuid,text) FROM PUBLIC,anon,authenticated;

COMMIT;
