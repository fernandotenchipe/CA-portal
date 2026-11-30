-- Fase 7: digitalización de la Hoja Corta física.
-- Probada en PostgreSQL 17.12 aislado; NO ejecutada en Supabase.
-- Aplicar solo una vez, como script completo en SQL Editor, tras la revisión.
-- No usar `supabase db push` con este archivo mientras conserve BEGIN/COMMIT:
-- la herramienta de migraciones gestiona su propia transacción.
-- Solo añade columnas nullable y tablas nuevas; no actualiza datos históricos.
-- Las hojas anteriores seguirán sin filas de recepción/inventario/aceptación.
BEGIN;

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 170000 THEN
    RAISE EXCEPTION 'Fase 7 requiere PostgreSQL 17 o posterior';
  END IF;
  IF to_regclass('public.unidades') IS NULL
     OR to_regclass('public.documentos_cortos') IS NULL
     OR to_regclass('public.evidencias') IS NULL
     OR to_regclass('public.usuarios') IS NULL
     OR to_regprocedure('public.registrar_auditoria()') IS NULL
     OR to_regprocedure('public.validar_contexto_actor()') IS NULL THEN
    RAISE EXCEPTION 'El esquema V4 requerido por Fase 7 no está completo';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'unidades'
       AND column_name IN ('tipo_camion', 'color', 'chasis')
  ) THEN
    RAISE EXCEPTION 'Se detectó despliegue parcial de columnas Fase 7; conciliar esquema antes de continuar';
  END IF;
END;
$$;

-- La inspección previa encontró Storage sin buckets. Crear el contenedor
-- privado si no existe; si ya existe con el mismo identificador y es público,
-- abortar para no cambiar configuración preexistente silenciosamente.
DO $$
DECLARE bucket_is_public boolean;
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Storage no está disponible; no se creó el bucket privado';
  END IF;
  SELECT b.public INTO bucket_is_public
    FROM storage.buckets b WHERE b.id = 'ca-portal-evidencias';
  IF FOUND AND bucket_is_public THEN
    RAISE EXCEPTION 'El bucket ca-portal-evidencias ya existe como público; revisar manualmente';
  ELSIF NOT FOUND THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('ca-portal-evidencias', 'ca-portal-evidencias', false);
  END IF;
END;
$$;

-- Datos maestros opcionales del vehículo. Las columnas nuevas son nullable;
-- cada recepción conserva su propio snapshot en la tabla siguiente.
ALTER TABLE public.unidades
  ADD COLUMN tipo_camion text,
  ADD COLUMN color text,
  ADD COLUMN chasis text;

-- Datos históricos y operativos de una recepción (1:1 con la hoja).
-- Los campos de identidad permanecen opcionales; reglas de cierre aprobadas no
-- exigen que todos estén capturados. La entrega se registra dentro del mismo
-- POST de finalización, sin crear otro estado productivo. No se añade una
-- condición de cierre por trabajos, inventario, aceptación ni firma.
CREATE TABLE public.documentos_cortos_recepcion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_corto_id uuid NOT NULL UNIQUE
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,

  agencia text,
  vendedor text,
  cliente_id_snapshot uuid,
  cliente_nombre_snapshot text,
  cliente_telefono_snapshot text,
  cliente_correo_snapshot text,

  tipo_camion_snapshot text,
  marca_snapshot text,
  modelo_snapshot text,
  anio_snapshot smallint,
  numero_serie_snapshot text,
  placas_snapshot text,
  color_snapshot text,
  chasis_snapshot text,

  tipo_combustible text,
  nivel_combustible_porcentaje smallint
    CHECK (nivel_combustible_porcentaje IS NULL OR nivel_combustible_porcentaje BETWEEN 0 AND 100),
  condiciones_ingreso text,
  observaciones_recepcion text,

  recibido_por_usuario_id uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  recibido_por_nombre text,
  persona_entrega_usuario_id uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  persona_entrega_nombre text,
  fecha_hora_entrega_efectiva timestamptz,
  observaciones_entrega text,
  persona_recibe_vehiculo_usuario_id uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  persona_recibe_vehiculo_nombre text,

  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX documentos_cortos_recepcion_numero_serie_idx
  ON public.documentos_cortos_recepcion (numero_serie_snapshot)
  WHERE numero_serie_snapshot IS NOT NULL;

-- Versiones en preparación no se ofrecen para captura. La publicación es una
-- transición auditada; después de publicada, la versión y sus elementos son
-- inmutables. La lista aplicada se conserva por referencia y snapshots.
CREATE TABLE public.inventario_checklist_versiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text NOT NULL CHECK (btrim(codigo) <> ''),
  version integer NOT NULL CHECK (version > 0),
  nombre text NOT NULL CHECK (btrim(nombre) <> ''),
  estado text NOT NULL DEFAULT 'preparacion'
    CHECK (estado IN ('preparacion', 'publicada')),
  creada_por uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  creada_en timestamptz NOT NULL DEFAULT now(),
  publicada_por uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
  publicada_en timestamptz,
  CHECK ((estado = 'publicada') = (publicada_por IS NOT NULL AND publicada_en IS NOT NULL)),
  UNIQUE (codigo, version),
  UNIQUE (id, codigo, version)
);

CREATE TABLE public.inventario_checklist_elementos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL
    REFERENCES public.inventario_checklist_versiones(id) ON DELETE RESTRICT,
  codigo text NOT NULL CHECK (btrim(codigo) <> ''),
  etiqueta text NOT NULL CHECK (btrim(etiqueta) <> ''),
  orden integer NOT NULL CHECK (orden > 0),
  UNIQUE (version_id, codigo),
  UNIQUE (version_id, orden),
  UNIQUE (version_id, id)
);

CREATE TABLE public.inventario_estados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text NOT NULL UNIQUE CHECK (btrim(codigo) <> ''),
  etiqueta text NOT NULL CHECK (btrim(etiqueta) <> ''),
  orden integer NOT NULL CHECK (orden > 0),
  CHECK (codigo IN ('presente', 'ausente', 'no_aplica'))
);
INSERT INTO public.inventario_estados (codigo, etiqueta, orden) VALUES
  ('presente', 'Presente', 1),
  ('ausente', 'Ausente', 2),
  ('no_aplica', 'No aplica', 3);

CREATE TABLE public.documentos_cortos_inventarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_corto_id uuid NOT NULL UNIQUE
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  checklist_version_id uuid NOT NULL
    REFERENCES public.inventario_checklist_versiones(id) ON DELETE RESTRICT,
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, checklist_version_id)
);

CREATE TABLE public.documentos_cortos_inventario_elementos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventario_id uuid NOT NULL,
  checklist_version_id uuid NOT NULL,
  checklist_elemento_id uuid,
  codigo_snapshot text NOT NULL CHECK (btrim(codigo_snapshot) <> ''),
  etiqueta_snapshot text NOT NULL CHECK (btrim(etiqueta_snapshot) <> ''),
  estado_codigo text REFERENCES public.inventario_estados(codigo) ON DELETE RESTRICT,
  estado_etiqueta_snapshot text,
  observaciones text,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (inventario_id, checklist_version_id)
    REFERENCES public.documentos_cortos_inventarios(id, checklist_version_id) ON DELETE RESTRICT,
  FOREIGN KEY (checklist_version_id, checklist_elemento_id)
    REFERENCES public.inventario_checklist_elementos(version_id, id) ON DELETE RESTRICT,
  CONSTRAINT inventario_elemento_origen_check CHECK (
    checklist_elemento_id IS NOT NULL OR
      (btrim(codigo_snapshot) <> '' AND btrim(etiqueta_snapshot) <> '')
  ),
  CONSTRAINT inventario_estado_snapshot_coherente CHECK (
    (estado_codigo IS NULL) = (estado_etiqueta_snapshot IS NULL)
  )
);

CREATE UNIQUE INDEX documentos_cortos_inventario_elemento_catalogo_uq
  ON public.documentos_cortos_inventario_elementos (inventario_id, checklist_elemento_id)
  WHERE checklist_elemento_id IS NOT NULL;
CREATE INDEX documentos_cortos_inventario_elementos_estado_idx
  ON public.documentos_cortos_inventario_elementos (estado_codigo)
  WHERE estado_codigo IS NOT NULL;

-- Asociación tipada a la tabla de evidencias existente. El binario sigue en
-- Storage privado; esta tabla no almacena URLs ni contenido de archivos.
CREATE TABLE public.documentos_cortos_archivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_corto_id uuid NOT NULL
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  evidencia_id uuid NOT NULL UNIQUE
    REFERENCES public.evidencias(id) ON DELETE RESTRICT,
  categoria text NOT NULL CHECK (categoria IN ('fotografia', 'firma', 'documento')),
  descripcion text,
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (documento_corto_id, id)
);
CREATE INDEX documentos_cortos_archivos_documento_idx
  ON public.documentos_cortos_archivos (documento_corto_id, categoria, creado_en DESC);

-- Registra una aceptación como evento inmutable; su texto/versionado y la
-- obligatoriedad de firma siguen pendientes de decisión. No almacenar la firma
-- como imagen/URL en esta tabla: referenciar un archivo privado tipado.
CREATE TABLE public.documentos_cortos_aceptaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_corto_id uuid NOT NULL
    REFERENCES public.documentos_cortos(id) ON DELETE RESTRICT,
  version_texto text NOT NULL CHECK (btrim(version_texto) <> ''),
  texto_aceptado text NOT NULL CHECK (btrim(texto_aceptado) <> ''),
  aceptante_nombre text,
  aceptante_tipo text,
  firma_archivo_id uuid,
  aceptado_en timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (documento_corto_id, firma_archivo_id)
    REFERENCES public.documentos_cortos_archivos(documento_corto_id, id) ON DELETE RESTRICT
);
CREATE INDEX documentos_cortos_aceptaciones_documento_idx
  ON public.documentos_cortos_aceptaciones (documento_corto_id, aceptado_en DESC);

-- TRUNCATE omite triggers por fila y los grants existentes de service_role
-- incluyen TRUNCATE en tablas V4. Se conservan esos grants, pero se bloquea la
-- operación sobre el flujo y las tablas históricas nuevas.
CREATE OR REPLACE FUNCTION public.bloquear_truncate_historial_hoja_corta()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE está bloqueado para preservar folios y datos históricos';
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'documentos_cortos', 'folios_fisicos_reservados', 'trabajos', 'evidencias',
    'documentos_cortos_recepcion', 'inventario_checklist_versiones',
    'inventario_checklist_elementos', 'inventario_estados',
    'documentos_cortos_inventarios', 'documentos_cortos_inventario_elementos',
    'documentos_cortos_archivos', 'documentos_cortos_aceptaciones'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.bloquear_truncate_historial_hoja_corta()',
      table_name || '_truncate_proteger', table_name
    );
  END LOOP;
END;
$$;

-- El backend usa service_role exclusivamente y fija app.actor_* en la
-- transacción. RLS sigue cerrada a anon/authenticated, igual que el esquema V4.
REVOKE ALL ON TABLE
  public.documentos_cortos_recepcion,
  public.inventario_checklist_versiones,
  public.inventario_checklist_elementos,
  public.inventario_estados,
  public.documentos_cortos_inventarios,
  public.documentos_cortos_inventario_elementos,
  public.documentos_cortos_archivos,
  public.documentos_cortos_aceptaciones
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.documentos_cortos_recepcion TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.inventario_checklist_versiones,
  public.inventario_checklist_elementos
TO service_role;
GRANT SELECT ON TABLE public.inventario_estados TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE
  public.documentos_cortos_inventarios,
  public.documentos_cortos_inventario_elementos,
  public.documentos_cortos_archivos
TO service_role;
GRANT SELECT, INSERT ON TABLE public.documentos_cortos_aceptaciones TO service_role;
REVOKE TRUNCATE ON TABLE
  public.documentos_cortos_recepcion,
  public.inventario_checklist_versiones,
  public.inventario_checklist_elementos,
  public.inventario_estados,
  public.documentos_cortos_inventarios,
  public.documentos_cortos_inventario_elementos,
  public.documentos_cortos_archivos,
  public.documentos_cortos_aceptaciones
FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.documentos_cortos_recepcion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_checklist_versiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_checklist_elementos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_estados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documentos_cortos_inventarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documentos_cortos_inventario_elementos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documentos_cortos_archivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documentos_cortos_aceptaciones ENABLE ROW LEVEL SECURITY;

-- La misma función de auditoría V4 captura old/new y actor del contexto local.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'documentos_cortos_recepcion', 'inventario_checklist_versiones',
    'inventario_checklist_elementos', 'inventario_estados',
    'documentos_cortos_inventarios', 'documentos_cortos_inventario_elementos',
    'documentos_cortos_archivos', 'documentos_cortos_aceptaciones'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria()',
      table_name || '_auditoria', table_name
    );
  END LOOP;
END;
$$;

-- Bloquea cambios de datos operativos en hojas cerradas. En UPDATE resuelve y
-- valida tanto el propietario anterior como el nuevo; el orden estable de locks
-- evita deadlocks. Relaciones e IDs quedan inmutables, incluso si ambas hojas
-- están abiertas. FOR SHARE serializa la edición frente a la finalización, que
-- actualiza la fila de documentos_cortos y toma un lock incompatible.
CREATE OR REPLACE FUNCTION public.validar_datos_fisicos_hoja_en_construccion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  old_document_id uuid;
  new_document_id uuid;
  locked_document_id uuid;
  document_state text;
  document_canceled timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'documentos_cortos_inventario_elementos' THEN
    IF TG_OP = 'UPDATE' THEN
      SELECT i.documento_corto_id INTO old_document_id
        FROM public.documentos_cortos_inventarios i WHERE i.id = OLD.inventario_id;
    END IF;
    SELECT i.documento_corto_id INTO new_document_id
      FROM public.documentos_cortos_inventarios i WHERE i.id = NEW.inventario_id;
  ELSE
    IF TG_OP = 'UPDATE' THEN old_document_id := OLD.documento_corto_id; END IF;
    new_document_id := NEW.documento_corto_id;
  END IF;

  FOR locked_document_id IN
    SELECT DISTINCT x.document_id
      FROM unnest(ARRAY[old_document_id, new_document_id]) AS x(document_id)
     WHERE x.document_id IS NOT NULL
     ORDER BY x.document_id
  LOOP
    SELECT d.estado_trabajo, d.cancelado_en
      INTO document_state, document_canceled
      FROM public.documentos_cortos d
     WHERE d.id = locked_document_id
     FOR SHARE;
    IF NOT FOUND OR document_state IS DISTINCT FROM 'en_construccion'
       OR document_canceled IS NOT NULL THEN
      RAISE EXCEPTION 'Los datos de la Hoja Corta solo se modifican mientras está en construcción y no cancelada';
    END IF;
  END LOOP;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'El identificador de un registro histórico no puede cambiar';
    END IF;
    IF TG_TABLE_NAME IN (
      'documentos_cortos_recepcion', 'documentos_cortos_inventarios',
      'documentos_cortos_inventario_elementos', 'documentos_cortos_archivos'
    ) THEN
      IF NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
        RAISE EXCEPTION 'La fecha original de creación es inmutable';
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'documentos_cortos_recepcion' THEN
      IF NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id THEN
        RAISE EXCEPTION 'La recepción no puede reasignarse a otra hoja';
      END IF;
    ELSIF TG_TABLE_NAME = 'documentos_cortos_inventarios' THEN
      IF NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id
         OR NEW.checklist_version_id IS DISTINCT FROM OLD.checklist_version_id THEN
        RAISE EXCEPTION 'El inventario no puede cambiar de hoja ni de versión de checklist';
      END IF;
    ELSIF TG_TABLE_NAME = 'documentos_cortos_inventario_elementos' THEN
      IF NEW.inventario_id IS DISTINCT FROM OLD.inventario_id
         OR NEW.checklist_version_id IS DISTINCT FROM OLD.checklist_version_id
         OR NEW.checklist_elemento_id IS DISTINCT FROM OLD.checklist_elemento_id
         OR NEW.codigo_snapshot IS DISTINCT FROM OLD.codigo_snapshot
         OR NEW.etiqueta_snapshot IS DISTINCT FROM OLD.etiqueta_snapshot THEN
        RAISE EXCEPTION 'La identidad y pertenencia del renglón de inventario son inmutables';
      END IF;
    ELSIF TG_TABLE_NAME = 'documentos_cortos_archivos' THEN
      IF NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id
         OR NEW.evidencia_id IS DISTINCT FROM OLD.evidencia_id THEN
        RAISE EXCEPTION 'Un archivo no puede reasignarse a otra hoja o evidencia';
      END IF;
    ELSIF TG_TABLE_NAME = 'documentos_cortos_aceptaciones' THEN
      IF NEW.documento_corto_id IS DISTINCT FROM OLD.documento_corto_id THEN
        RAISE EXCEPTION 'La aceptación no puede reasignarse a otra hoja';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloquear_borrado_datos_fisicos_historicos()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'El dato de Hoja Corta es histórico; no se permite borrado físico';
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'documentos_cortos_recepcion', 'documentos_cortos_inventarios',
    'documentos_cortos_inventario_elementos', 'documentos_cortos_archivos',
    'documentos_cortos_aceptaciones'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.validar_datos_fisicos_hoja_en_construccion()',
      table_name || '_estado_validar', table_name
    );
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.bloquear_borrado_datos_fisicos_historicos()',
      table_name || '_no_delete', table_name
    );
  END LOOP;
END;
$$;

-- El vínculo no puede asociar evidencia de otra hoja ni clasificar como firma
-- un archivo borrado lógicamente. La fila de evidencias conserva su propio
-- trigger actual de validación, actor y auditoría.
CREATE OR REPLACE FUNCTION public.validar_vinculo_archivo_hoja()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND EXISTS (
    SELECT 1 FROM public.documentos_cortos_aceptaciones a
     WHERE a.documento_corto_id = OLD.documento_corto_id
       AND a.firma_archivo_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'El vínculo de una firma ya aceptada es inmutable';
  END IF;
  PERFORM 1 FROM public.evidencias e
     WHERE e.id = NEW.evidencia_id
       AND e.documento_corto_id = NEW.documento_corto_id
       AND e.eliminada_en IS NULL
     FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La evidencia debe estar activa y pertenecer a la misma Hoja Corta';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER documentos_cortos_archivos_evidencia_validar
  BEFORE INSERT OR UPDATE ON public.documentos_cortos_archivos
  FOR EACH ROW EXECUTE FUNCTION public.validar_vinculo_archivo_hoja();

CREATE OR REPLACE FUNCTION public.proteger_firma_aceptada_de_baja()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.eliminada_en IS NULL AND NEW.eliminada_en IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.documentos_cortos_aceptaciones a
      JOIN public.documentos_cortos_archivos f
        ON f.documento_corto_id = a.documento_corto_id
       AND f.id = a.firma_archivo_id
     WHERE f.evidencia_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Una firma usada por una aceptación no puede darse de baja lógica';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER evidencias_firma_aceptada_no_baja
  BEFORE UPDATE OF eliminada_en ON public.evidencias
  FOR EACH ROW EXECUTE FUNCTION public.proteger_firma_aceptada_de_baja();

CREATE OR REPLACE FUNCTION public.validar_snapshot_inventario_hoja()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'documentos_cortos_inventario_elementos' THEN
    IF NEW.checklist_elemento_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.inventario_checklist_elementos e
       WHERE e.id = NEW.checklist_elemento_id
         AND e.version_id = NEW.checklist_version_id
         AND e.codigo = NEW.codigo_snapshot
         AND e.etiqueta = NEW.etiqueta_snapshot
    ) THEN
      RAISE EXCEPTION 'La clave y etiqueta snapshot deben coincidir con el elemento de la versión seleccionada';
    END IF;
    IF NEW.estado_codigo IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.inventario_estados e
       WHERE e.codigo = NEW.estado_codigo
         AND e.etiqueta = NEW.estado_etiqueta_snapshot
    ) THEN
      RAISE EXCEPTION 'El estado y etiqueta snapshot deben coincidir con el catálogo vigente';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventario_checklist_elementos_version_validar
  BEFORE INSERT ON public.inventario_checklist_elementos
  FOR EACH ROW EXECUTE FUNCTION public.validar_snapshot_inventario_hoja();
CREATE TRIGGER documentos_cortos_inventario_snapshot_validar
  BEFORE INSERT OR UPDATE ON public.documentos_cortos_inventario_elementos
  FOR EACH ROW EXECUTE FUNCTION public.validar_snapshot_inventario_hoja();

-- Una hoja solo puede seleccionar una versión publicada. FOR SHARE evita que
-- una versión cambie de estado entre la validación y el INSERT del inventario.
CREATE OR REPLACE FUNCTION public.validar_version_checklist_disponible()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  version_state text;
BEGIN
  SELECT v.estado INTO version_state
    FROM public.inventario_checklist_versiones v
   WHERE v.id = NEW.checklist_version_id
   FOR SHARE;
  IF version_state IS DISTINCT FROM 'publicada' THEN
    RAISE EXCEPTION 'Solo una versión publicada del checklist se puede usar en una hoja';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER documentos_cortos_inventarios_version_validar
  BEFORE INSERT OR UPDATE ON public.documentos_cortos_inventarios
  FOR EACH ROW EXECUTE FUNCTION public.validar_version_checklist_disponible();

-- Versiones de preparación son editables; la única transición de estado es
-- preparacion -> publicada. La publicación exige contenido y actor humano.
-- Toda fila publicada queda inmutable y no puede eliminarse.
CREATE OR REPLACE FUNCTION public.validar_ciclo_version_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  actor_kind text;
  actor_user uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'preparacion' OR NEW.publicada_por IS NOT NULL OR NEW.publicada_en IS NOT NULL THEN
      RAISE EXCEPTION 'Una versión debe crearse en preparación y publicarse mediante su transición auditada';
    END IF;
    SELECT ctx.tipo_actor, ctx.usuario_id INTO actor_kind, actor_user
      FROM public.validar_contexto_actor() AS ctx;
    IF actor_kind <> 'usuario' THEN RAISE EXCEPTION 'Crear una versión requiere actor usuario'; END IF;
    NEW.creada_por := actor_user;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.estado = 'publicada' THEN
      RAISE EXCEPTION 'Una versión publicada del checklist no se elimina';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.estado = 'publicada' THEN
    RAISE EXCEPTION 'Una versión publicada del checklist es inmutable';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.creada_por IS DISTINCT FROM OLD.creada_por
     OR NEW.creada_en IS DISTINCT FROM OLD.creada_en THEN
    RAISE EXCEPTION 'El identificador y el origen de la versión son inmutables';
  END IF;

  IF NEW.estado = 'preparacion' AND OLD.estado = 'preparacion' THEN
    IF NEW.publicada_por IS DISTINCT FROM OLD.publicada_por
       OR NEW.publicada_en IS DISTINCT FROM OLD.publicada_en THEN
      RAISE EXCEPTION 'Los datos de publicación solo los establece PostgreSQL';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.estado <> 'preparacion' OR NEW.estado <> 'publicada'
     OR (to_jsonb(NEW) - ARRAY['estado', 'publicada_por', 'publicada_en'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['estado', 'publicada_por', 'publicada_en']) THEN
    RAISE EXCEPTION 'La única transición permitida es publicar una versión sin cambiar su contenido';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventario_checklist_elementos e WHERE e.version_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'No se publica una versión de checklist vacía';
  END IF;
  SELECT ctx.tipo_actor, ctx.usuario_id INTO actor_kind, actor_user
    FROM public.validar_contexto_actor() AS ctx;
  IF actor_kind <> 'usuario' THEN RAISE EXCEPTION 'Publicar una versión requiere actor usuario'; END IF;
  NEW.publicada_por := actor_user;
  NEW.publicada_en := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventario_checklist_versiones_ciclo
  BEFORE INSERT OR UPDATE OR DELETE ON public.inventario_checklist_versiones
  FOR EACH ROW EXECUTE FUNCTION public.validar_ciclo_version_checklist();

-- La composición solo cambia durante preparación. Se bloquea la fila de
-- versión para serializar edición/publicación; un elemento no se reasigna.
CREATE OR REPLACE FUNCTION public.validar_elemento_version_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  version_id uuid;
  version_state text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
      OR NEW.version_id IS DISTINCT FROM OLD.version_id) THEN
    RAISE EXCEPTION 'El elemento no puede cambiar de identificador o versión';
  END IF;
  version_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END;
  SELECT v.estado INTO version_state
    FROM public.inventario_checklist_versiones v
   WHERE v.id = version_id
   FOR SHARE;
  IF version_state IS DISTINCT FROM 'preparacion' THEN
    RAISE EXCEPTION 'Los elementos solo cambian mientras la versión está en preparación';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventario_checklist_elementos_ciclo
  BEFORE INSERT OR UPDATE OR DELETE ON public.inventario_checklist_elementos
  FOR EACH ROW EXECUTE FUNCTION public.validar_elemento_version_checklist();

-- El vocabulario aprobado es fijo. Se conserva sin etiquetas reescribibles.
CREATE OR REPLACE FUNCTION public.bloquear_cambios_catalogo_estados()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'El catálogo de estados de inventario es fijo';
END;
$$;
CREATE TRIGGER inventario_estados_inmutables
  BEFORE UPDATE OR DELETE ON public.inventario_estados
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_cambios_catalogo_estados();

CREATE OR REPLACE FUNCTION public.validar_firma_aceptacion_hoja()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  file_id uuid;
  file_document_id uuid;
  file_evidence_id uuid;
BEGIN
  IF NEW.firma_archivo_id IS NOT NULL THEN
    SELECT a.id, a.documento_corto_id, a.evidencia_id
      INTO file_id, file_document_id, file_evidence_id
      FROM public.documentos_cortos_archivos a
     WHERE a.id = NEW.firma_archivo_id
       AND a.documento_corto_id = NEW.documento_corto_id
       AND a.categoria = 'firma'
     FOR SHARE OF a;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La evidencia vinculada debe ser una firma de esta misma Hoja Corta';
    END IF;
    PERFORM 1 FROM public.evidencias e
     WHERE e.id = file_evidence_id
       AND e.documento_corto_id = file_document_id
       AND e.eliminada_en IS NULL
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La firma debe estar activa y pertenecer a la misma Hoja Corta';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER documentos_cortos_aceptaciones_firma_validar
  BEFORE INSERT ON public.documentos_cortos_aceptaciones
  FOR EACH ROW EXECUTE FUNCTION public.validar_firma_aceptacion_hoja();

CREATE OR REPLACE FUNCTION public.bloquear_cambios_aceptacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'La aceptación es inmutable; registre un evento correctivo nuevo si se aprueba ese flujo';
END;
$$;
CREATE TRIGGER documentos_cortos_aceptaciones_inmutables
  BEFORE UPDATE OR DELETE ON public.documentos_cortos_aceptaciones
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_cambios_aceptacion();

REVOKE ALL ON FUNCTION public.validar_datos_fisicos_hoja_en_construccion() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bloquear_borrado_datos_fisicos_historicos() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_vinculo_archivo_hoja() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_snapshot_inventario_hoja() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_version_checklist_disponible() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_ciclo_version_checklist() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_elemento_version_checklist() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bloquear_cambios_catalogo_estados() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.proteger_firma_aceptada_de_baja() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validar_firma_aceptacion_hoja() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bloquear_cambios_aceptacion() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bloquear_truncate_historial_hoja_corta() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
