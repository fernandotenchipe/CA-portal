-- Hoja de Ingreso: una unidad puede existir sin cliente asociado.
-- El esquema vivo de Supabase de desarrollo ya admite NULL en unidades.cliente_id;
-- esta migración incremental documenta el requisito para otros entornos.
-- La sustitución de snapshot_contexto_orden_fabricacion fue autorizada y
-- aplicada manualmente en desarrollo; se conserva aquí para reproducibilidad.
-- No modifica tablas nuevas, permisos, RLS, relaciones ni datos existentes.

BEGIN;

ALTER TABLE public.unidades
  ALTER COLUMN cliente_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.snapshot_contexto_orden_fabricacion(p_orden uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT jsonb_build_object(
    'orden_id', o.id,
    'folio_fabricacion', o.folio_digital,
    'hoja_trabajo', jsonb_build_object(
      'id', d.id,
      'folio', d.folio_fisico,
      'fecha', d.fecha_documento
    ),
    'cliente', CASE
      WHEN c.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', c.id,
        'nombre', c.nombre,
        'razon_social', c.razon_social
      )
    END,
    'camion', jsonb_build_object(
      'id', u.id,
      'numero_serie', u.numero_serie,
      'tipo', u.tipo_camion,
      'marca', u.marca,
      'modelo', u.modelo,
      'anio', u.anio,
      'placas', u.placas,
      'color', u.color,
      'chasis', u.chasis
    )
  )
  FROM public.ordenes_fabricacion o
  JOIN public.documentos_cortos d ON d.id = o.documento_corto_id
  JOIN public.unidades u ON u.id = d.unidad_id
  LEFT JOIN public.clientes c ON c.id = u.cliente_id
  WHERE o.id = p_orden
$function$;

COMMIT;
