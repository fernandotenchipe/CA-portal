SELECT set_config('app.actor_tipo','usuario',false),set_config('app.actor_id','00000000-0000-0000-0000-000000000002',false);
SELECT public.cotizacion_guardar_borrador(r.id,1,'concurrente','[]'::jsonb)
FROM public.cotizacion_revisiones r JOIN public.cotizaciones q ON q.id=r.cotizacion_id
WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000099' AND r.numero_revision=1;
