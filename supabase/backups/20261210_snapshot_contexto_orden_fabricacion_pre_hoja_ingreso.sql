-- Respaldo de solo lectura obtenido antes del reemplazo autorizado.
-- Proyecto: Supabase de desarrollo, PostgreSQL 17.12.
-- Propietario y ACL previos: postgres; {postgres=X/postgres}.
-- Configuración previa: search_path=pg_catalog, public.
-- No ejecutar este archivo. Conserva la definición anterior para recuperación.

CREATE OR REPLACE FUNCTION public.snapshot_contexto_orden_fabricacion(p_orden uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;
