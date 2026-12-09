-- CA-portal Fase 9.7.3.2: datos base aprobados del catálogo.
-- Aplicada manualmente en Supabase de desarrollo el 2026-12-09 dentro de una transacción auditada.
-- En otro entorno, establecer ca_portal.actor_id con el UUID de un perfil ADMINISTRACION activo
-- antes de ejecutar este archivo. No contiene modelos específicos, dimensiones, tarifas ni precios.
BEGIN;
DO $$
DECLARE v_actor uuid := nullif(current_setting('ca_portal.actor_id', true), '')::uuid;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id
    WHERE u.id=v_actor AND u.activo AND r.activo AND r.codigo='ADMINISTRACION'
  ) THEN
    RAISE EXCEPTION 'Configura ca_portal.actor_id con un perfil ADMINISTRACION activo';
  END IF;
  PERFORM set_config('app.actor_tipo','usuario',true);
  PERFORM set_config('app.actor_id',v_actor::text,true);
END $$;
INSERT INTO public.catalogo_familias_vehiculo(codigo,nombre) VALUES
 ('PICKUPS','Pickups'),('CAMIONES_3_5T','Camiones de 3.5 toneladas')
ON CONFLICT (codigo) DO NOTHING;
INSERT INTO public.catalogo_tipos_carroceria(codigo,nombre) VALUES
 ('CAJA_SECA','Caja seca'),
 ('PLATAFORMA_REDILAS','Plataforma con redilas'),
 ('PLATAFORMA_LAREDO','Plataforma con frontal tipo Laredo')
ON CONFLICT (codigo) DO NOTHING;
COMMIT;
