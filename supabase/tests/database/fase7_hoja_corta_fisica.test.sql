-- pgTAP de Fase 7. SOLO ejecutar en una base local/aislada desechable que ya
-- tenga V4 y la migración 202611260001 aplicada. Toda la prueba hace ROLLBACK.
-- No ejecutar contra Supabase ni una base con datos de negocio.
BEGIN;
SET LOCAL search_path = extensions, public, auth, pg_catalog;
SELECT no_plan();

CREATE TEMP TABLE f7_fixture ON COMMIT DROP AS
SELECT gen_random_uuid() AS cliente_id,
       gen_random_uuid() AS unidad_id,
       gen_random_uuid() AS hoja_id,
       gen_random_uuid() AS unidad_2_id,
       gen_random_uuid() AS hoja_2_id,
       gen_random_uuid() AS checklist_id,
       gen_random_uuid() AS checklist_item_id,
       gen_random_uuid() AS inventario_id,
       gen_random_uuid() AS item_captura_id,
       gen_random_uuid() AS evidencia_id,
       gen_random_uuid() AS archivo_id,
       gen_random_uuid() AS aceptacion_id,
       gen_random_uuid() AS sufijo,
       (SELECT id FROM public.usuarios WHERE activo ORDER BY id LIMIT 1) AS actor_id;

DO $$
BEGIN
  IF (SELECT actor_id IS NULL FROM pg_temp.f7_fixture) THEN
    RAISE EXCEPTION 'La base aislada necesita al menos un usuario activo para el contexto de actor';
  END IF;
END;
$$;
SELECT set_config('app.actor_tipo', 'usuario', true);
SELECT set_config('app.actor_id', (SELECT actor_id::text FROM pg_temp.f7_fixture), true);

INSERT INTO public.clientes (id, nombre, correo)
SELECT cliente_id, 'Fixture Fase 7', 'f7-' || left(sufijo::text, 8) || '@example.invalid'
  FROM pg_temp.f7_fixture;
INSERT INTO public.unidades (id, cliente_id, numero_serie)
SELECT unidad_id, cliente_id, 'F7' || upper(left(sufijo::text, 8))
  FROM pg_temp.f7_fixture;
INSERT INTO public.unidades (id, cliente_id, numero_serie)
SELECT unidad_2_id, cliente_id, 'F7B' || upper(left(sufijo::text, 8))
  FROM pg_temp.f7_fixture;
INSERT INTO public.documentos_cortos (id, folio_fisico, unidad_id)
SELECT hoja_id, 'F7-' || left(sufijo::text, 8), unidad_id FROM pg_temp.f7_fixture;
INSERT INTO public.documentos_cortos (id, folio_fisico, unidad_id)
SELECT hoja_2_id, 'F7B-' || left(sufijo::text, 8), unidad_2_id FROM pg_temp.f7_fixture;

INSERT INTO public.documentos_cortos_recepcion
  (documento_corto_id, nivel_combustible_porcentaje)
SELECT hoja_id, 0 FROM pg_temp.f7_fixture;
SELECT throws_ok($sql$
  UPDATE public.documentos_cortos_recepcion SET nivel_combustible_porcentaje = -1
  WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, '23514', NULL, 'el porcentaje menor a 0 se rechaza');
SELECT throws_ok($sql$
  UPDATE public.documentos_cortos_recepcion SET nivel_combustible_porcentaje = 101
  WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, '23514', NULL, 'el porcentaje mayor a 100 se rechaza');
SELECT lives_ok($sql$
  UPDATE public.documentos_cortos_recepcion SET nivel_combustible_porcentaje = NULL
  WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, 'NULL conserva el significado de dato no capturado');

INSERT INTO public.inventario_checklist_versiones (id, codigo, version, nombre)
SELECT checklist_id, 'F7_TEST_FIXTURE', 1, 'Fixture temporal de prueba'
  FROM pg_temp.f7_fixture;
-- Etiqueta/código sintéticos de prueba; no son accesorios propuestos para el
-- checklist físico real. Esta fila vive solo dentro de la transacción revertida.
INSERT INTO public.inventario_checklist_elementos
  (id, version_id, codigo, etiqueta, orden)
SELECT checklist_item_id, checklist_id, 'TEST_ONLY', 'Elemento sintético de prueba', 1
  FROM pg_temp.f7_fixture;
SELECT lives_ok($sql$
  UPDATE public.inventario_checklist_versiones SET estado = 'publicada'
  WHERE id = (SELECT checklist_id FROM pg_temp.f7_fixture)
$sql$, 'una versión en preparación se publica con actor');
SELECT throws_ok($sql$
  UPDATE public.inventario_checklist_versiones SET nombre = 'Edición prohibida'
  WHERE id = (SELECT checklist_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'Una versión publicada del checklist es inmutable',
  'una versión publicada no se modifica');
SELECT throws_ok($sql$
  DELETE FROM public.inventario_checklist_versiones
  WHERE id = (SELECT checklist_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'Una versión publicada del checklist no se elimina',
  'una versión publicada no se elimina');

INSERT INTO public.documentos_cortos_inventarios (id, documento_corto_id, checklist_version_id)
SELECT inventario_id, hoja_id, checklist_id FROM pg_temp.f7_fixture;
SELECT throws_ok($sql$
  INSERT INTO public.documentos_cortos_inventario_elementos
    (inventario_id, checklist_version_id, checklist_elemento_id,
     codigo_snapshot, etiqueta_snapshot, estado_codigo, estado_etiqueta_snapshot)
  SELECT inventario_id, checklist_id, checklist_item_id,
         'TEST_ONLY', 'Elemento sintético de prueba', 'desconocido', 'Desconocido'
    FROM pg_temp.f7_fixture
$sql$, 'P0001', 'El estado y etiqueta snapshot deben coincidir con el catálogo vigente',
  'se rechaza un estado de inventario fuera del catálogo aprobado');
INSERT INTO public.documentos_cortos_inventario_elementos
  (id, inventario_id, checklist_version_id, checklist_elemento_id,
   codigo_snapshot, etiqueta_snapshot, estado_codigo, estado_etiqueta_snapshot)
SELECT item_captura_id, inventario_id, checklist_id, checklist_item_id,
       'TEST_ONLY', 'Elemento sintético de prueba', 'presente', 'Presente'
  FROM pg_temp.f7_fixture;
SELECT throws_ok($sql$
  UPDATE public.documentos_cortos_inventario_elementos
     SET inventario_id = (SELECT inventario_id FROM pg_temp.f7_fixture),
         checklist_version_id = (SELECT checklist_id FROM pg_temp.f7_fixture),
         checklist_elemento_id = NULL
   WHERE id = (SELECT item_captura_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'La identidad y pertenencia del renglón de inventario son inmutables',
  'el renglón no puede desligarse del elemento de checklist');
INSERT INTO public.documentos_cortos_inventario_elementos
  (inventario_id, checklist_version_id, codigo_snapshot, etiqueta_snapshot)
SELECT inventario_id, checklist_id, 'TEST_NULL', 'Fixture sin capturar'
  FROM pg_temp.f7_fixture;

-- Un segundo propietario permite verificar que no se puede mover una recepción
-- entre hojas abiertas para evadir restricciones de estado.
SELECT throws_ok($sql$
  UPDATE public.documentos_cortos_recepcion
     SET documento_corto_id = (SELECT hoja_2_id FROM pg_temp.f7_fixture)
   WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'La recepción no puede reasignarse a otra hoja',
  'la relación histórica de recepción es inmutable');

-- La finalización no depende de aceptación ni firma. La hoja de prueba no tiene
-- evento de aceptación ni referencia a archivo.
SELECT lives_ok($sql$
  UPDATE public.documentos_cortos SET estado_trabajo = 'finalizado'
   WHERE id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, 'se puede finalizar sin firma ni aceptación');
SELECT throws_ok($sql$
  UPDATE public.documentos_cortos_recepcion SET observaciones_recepcion = 'Edición tardía'
   WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'Los datos de la Hoja Corta solo se modifican mientras está en construcción y no cancelada',
  'se bloquea editar recepción tras finalizar');

-- Vinculación de firma aceptada y protección frente a baja lógica.
INSERT INTO public.evidencias
  (id, documento_corto_id, ruta_storage, nombre_archivo, subida_por)
SELECT evidencia_id, hoja_2_id, 'fase7-test/' || sufijo::text || '/firma.png',
       'firma.png', actor_id FROM pg_temp.f7_fixture;
INSERT INTO public.documentos_cortos_archivos
  (id, documento_corto_id, evidencia_id, categoria)
SELECT archivo_id, hoja_2_id, evidencia_id, 'firma' FROM pg_temp.f7_fixture;
INSERT INTO public.documentos_cortos_aceptaciones
  (id, documento_corto_id, version_texto, texto_aceptado, firma_archivo_id)
SELECT aceptacion_id, hoja_2_id, 'test-v1', 'Aceptación de prueba', archivo_id
  FROM pg_temp.f7_fixture;
SELECT throws_ok($sql$
  UPDATE public.evidencias
     SET eliminada_por = (SELECT actor_id FROM pg_temp.f7_fixture), eliminada_en = clock_timestamp()
   WHERE id = (SELECT evidencia_id FROM pg_temp.f7_fixture)
$sql$, 'P0001', 'Una firma usada por una aceptación no puede darse de baja lógica',
  'una firma aceptada conserva su trazabilidad');

SELECT ok((SELECT checklist_version_id IS NOT NULL
             FROM public.documentos_cortos_inventarios
             JOIN pg_temp.f7_fixture f ON f.inventario_id = documentos_cortos_inventarios.id),
  'la captura conserva referencia a su versión histórica');
SELECT ok((SELECT estado_codigo IS NULL
             FROM public.documentos_cortos_inventario_elementos
             WHERE codigo_snapshot = 'TEST_NULL'
               AND inventario_id = (SELECT inventario_id FROM pg_temp.f7_fixture)),
  'NULL nunca se traduce a ausente');
SELECT ok(EXISTS (SELECT 1 FROM storage.buckets
                   WHERE id = 'ca-portal-evidencias' AND public = false),
  'el bucket de evidencias es privado');
SELECT ok(NOT has_table_privilege('anon', 'public.documentos_cortos_recepcion', 'SELECT'),
  'anon no accede directamente a recepción');
SELECT ok(NOT has_table_privilege('authenticated', 'public.documentos_cortos_archivos', 'SELECT'),
  'authenticated no accede directamente a los vínculos de archivos');
SELECT ok(has_table_privilege('service_role', 'public.documentos_cortos_recepcion', 'SELECT,INSERT,UPDATE'),
  'el backend tiene solo las operaciones de recepción que necesita');
SELECT ok(NOT has_table_privilege('service_role', 'public.documentos_cortos_recepcion', 'TRUNCATE'),
  'service_role no puede truncar tablas nuevas');
SELECT throws_ok($sql$
  TRUNCATE TABLE public.documentos_cortos_recepcion
$sql$, 'P0001', 'TRUNCATE está bloqueado para preservar folios y datos históricos',
  'el trigger bloquea TRUNCATE incluso para el propietario de la prueba');
SELECT ok(has_table_privilege('service_role', 'public.documentos_cortos', 'TRUNCATE'),
  'se conserva el grant histórico y el trigger protege TRUNCATE');
SELECT ok((SELECT count(*) = 8 FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relrowsecurity
              AND c.relname = ANY (ARRAY[
                'documentos_cortos_recepcion', 'inventario_checklist_versiones',
                'inventario_checklist_elementos', 'inventario_estados',
                'documentos_cortos_inventarios', 'documentos_cortos_inventario_elementos',
                'documentos_cortos_archivos', 'documentos_cortos_aceptaciones'
              ])),
  'RLS se conserva habilitado en todas las tablas nuevas');
SELECT ok(EXISTS (SELECT 1 FROM public.auditoria a
                   WHERE a.entidad = 'public.documentos_cortos_recepcion'
                     AND a.entidad_id = (SELECT id::text FROM public.documentos_cortos_recepcion
                                          WHERE documento_corto_id = (SELECT hoja_id FROM pg_temp.f7_fixture))
                     AND a.usuario_id = (SELECT actor_id FROM pg_temp.f7_fixture)),
  'la recepción queda auditada con el usuario del contexto');
SELECT ok((SELECT count(*) = 1 FROM public.auditoria
            WHERE entidad = 'public.documentos_cortos'
              AND entidad_id = (SELECT hoja_id::text FROM pg_temp.f7_fixture)
              AND valores_nuevos ->> 'estado_trabajo' = 'finalizado'),
  'la finalización queda auditada');

SELECT * FROM finish();
ROLLBACK;

-- Concurrencia requiere dos conexiones al mismo PostgreSQL aislado: sesión A
-- toma FOR SHARE sobre la hoja al editar recepción y mantiene abierta la
-- transacción; sesión B intenta finalizar con FOR UPDATE y debe esperar. Repetir
-- invirtiendo el orden: si B finaliza primero, A debe despertar y rechazar el
-- cambio por estado finalizado. Capturar ambos resultados y deadlocks.
-- La atomicidad de POST /finalizar y autorización JWT/permisos es prueba backend,
-- no se puede concluir solo con esta suite SQL.
