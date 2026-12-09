-- Ensayo de integración sobre una base local desechable.
\set ON_ERROR_STOP on
SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999 AS postgres_17 \gset
\if :postgres_17
\else
  \echo 'ERROR: La instancia no es PostgreSQL 17'
  \quit 3
\endif

-- Identidades sintéticas (auth.users stub se instala en bootstrap.sql).
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003') ON CONFLICT DO NOTHING;
SELECT set_config('app.actor_tipo','sistema',false),set_config('app.actor_id','',false);
INSERT INTO public.usuarios(id,rol_id,nombre,activo)
SELECT '00000000-0000-0000-0000-000000000001',id,'Fase 9.7.2 Admin',true FROM public.roles WHERE codigo='ADMINISTRACION'
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.usuarios(id,rol_id,nombre,activo)
SELECT '00000000-0000-0000-0000-000000000002',id,'Fase 9.7.2 Ventas',true FROM public.roles WHERE codigo='VENTAS'
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.usuarios(id,rol_id,nombre,activo)
SELECT '00000000-0000-0000-0000-000000000003',id,'Fase 9.7.2 Logística',true FROM public.roles WHERE codigo='LOGISTICA'
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.clientes(id,nombre) VALUES('10000000-0000-0000-0000-000000000001','Cliente sintético PG17') ON CONFLICT DO NOTHING;
INSERT INTO public.unidades(id,cliente_id,numero_serie,marca,modelo,anio) VALUES
 ('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','F972TESTVIN000001','Marca sintética','Modelo X',2026),
 ('10000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','F972TESTVIN000002',NULL,NULL,2026),
 ('10000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','F972TESTVIN000003','Chevrolet','C36',2026),
 ('10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001','F972TESTVIN000004','Chevrolet','C36',2026)
 ON CONFLICT DO NOTHING;
DO $$ BEGIN
  BEGIN
    INSERT INTO public.unidades(id,cliente_id,numero_serie,marca,modelo,anio)
    VALUES('10000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000001','F972TESTVIN000001','Marca sintética','Modelo repetido',2026);
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN unique_violation THEN NULL; WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se perdió la unicidad del número de serie en unidades'; END;
END $$;
SELECT set_config('app.actor_tipo','usuario',false),set_config('app.actor_id','00000000-0000-0000-0000-000000000001',false);
INSERT INTO public.catalogo_familias_vehiculo(id,codigo,nombre) VALUES('20000000-0000-0000-0000-000000000001','F972','Familia de prueba') ON CONFLICT DO NOTHING;
INSERT INTO public.catalogo_modelos_vehiculo(id,familia_id,marca,modelo,anio_desde,anio_hasta) VALUES
 ('20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','Marca sintética','Modelo X',2026,2026),
 ('20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','Marca sintética','Modelo incompatible',2026,2026),
 ('20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000001','Chevrolet','C36',2026,2026)
 ON CONFLICT DO NOTHING;
INSERT INTO public.catalogo_tipos_carroceria(id,codigo,nombre) VALUES('20000000-0000-0000-0000-000000000004','F972_CAJA','Carrocería de prueba') ON CONFLICT DO NOTHING;
INSERT INTO public.catalogo_configuraciones(id,familia_id,tipo_carroceria_id,largo_exterior_pies,ancho_exterior_pies,altura_exterior_m,alargado_chasis_pies)
VALUES
 ('20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004',12,7,2.5,1),
 ('20000000-0000-0000-0000-000000000017','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004',12,7,2.5,0)
ON CONFLICT DO NOTHING;
INSERT INTO public.catalogo_reglas_modelo(id,modelo_id,tipo_carroceria_id,compatible,largo_min_pies,largo_max_pies,ancho_min_pies,ancho_max_pies,altura_min_m,altura_max_m,alargado_permitido,creado_por)
VALUES('20000000-0000-0000-0000-000000000006','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000004',true,10,14,6,8,2,3,true,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000007','20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000004',false,NULL,NULL,NULL,NULL,NULL,NULL,false,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000018','20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000004',true,10,14,6,8,2,3,true,'00000000-0000-0000-0000-000000000001');
INSERT INTO public.catalogo_accesorios(id,codigo,nombre,clase,permite_precio_manual,tasa_iva_manual) VALUES
 ('20000000-0000-0000-0000-000000000008','F972_INC','Accesorio incluido sintético','ACCESORIO',false,NULL),
 ('20000000-0000-0000-0000-000000000009','F972_MAN','Accesorio manual sintético','ACCESORIO',true,NULL),
 ('20000000-0000-0000-0000-000000000010','F972_TAR','Accesorio tarifado sintético','ACCESORIO',true,NULL),
 ('20000000-0000-0000-0000-000000000011','F972_REQ','Cargo especial obligatorio sintético','CARGO_ESPECIAL',false,NULL),
 ('20000000-0000-0000-0000-000000000019','F972_C36_EXT','Cargo sintético de alargado C36','CARGO_ESPECIAL',false,NULL)
 ON CONFLICT DO NOTHING;
UPDATE public.catalogo_accesorios SET tasa_iva_manual=0.160000 WHERE id='20000000-0000-0000-0000-000000000009';
INSERT INTO public.catalogo_configuracion_accesorios(id,configuracion_id,familia_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,creado_por) VALUES
 ('20000000-0000-0000-0000-000000000012','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001',NULL,'20000000-0000-0000-0000-000000000008','INCLUIDO','FIJO',1,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001',NULL,'20000000-0000-0000-0000-000000000009','OPCIONAL','PIEZA',1,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000014','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001',NULL,'20000000-0000-0000-0000-000000000010','OPCIONAL','PIE_LINEAL',1,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000015','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000011','OBLIGATORIO','FIJO',1,'00000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000020','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000019','OBLIGATORIO','FIJO',1,'00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.catalogo_configuracion_accesorios(id,configuracion_id,familia_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,creado_por)
    VALUES('20000000-0000-0000-0000-000000000022','20000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000019','OBLIGATORIO','FIJO',1,'00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN unique_violation THEN NULL; WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se duplicó una regla de cargo especial modelo/configuración'; END;
END $$;

-- Un cargo especial no puede configurarse como opcional; la regla solo existe en el alargado C36.
DO $$ DECLARE v_message text; BEGIN
  BEGIN
    INSERT INTO public.catalogo_configuracion_accesorios(id,configuracion_id,familia_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,creado_por)
    VALUES('20000000-0000-0000-0000-000000000021','20000000-0000-0000-0000-000000000017','20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000019','OPCIONAL','FIJO',1,'00000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
    IF v_message='ZX001' THEN RAISE EXCEPTION 'Se aceptó un cargo especial opcional'; END IF;
    IF v_message NOT LIKE 'Todo cargo especial aplicable%' THEN RAISE; END IF;
  END;
END $$;
SELECT set_config('app.actor_tipo','usuario',false),set_config('app.actor_id','00000000-0000-0000-0000-000000000001',false);
SELECT public.catalogo_accesorio_configurar_tasa_manual('20000000-0000-0000-0000-000000000009',0.160000);
SELECT public.catalogo_tarifa_fabricacion_crear('20000000-0000-0000-0000-000000000005',now(),'CON_PRECIO',1160,'FIJO',0.160000,'Tarifa sintética de integración');
SELECT public.catalogo_tarifa_accesorio_crear('20000000-0000-0000-0000-000000000014',now(),'CON_PRECIO',29,0.160000,'Tarifa sintética de integración');
SELECT public.catalogo_tarifa_accesorio_crear('20000000-0000-0000-0000-000000000015',now(),'CON_PRECIO',116,0.160000,'Tarifa sintética de integración');
SELECT public.catalogo_tarifa_fabricacion_crear('20000000-0000-0000-0000-000000000017',now(),'CON_PRECIO',1160,'FIJO',0.160000,'Tarifa sintética de integración C36 sin alargado');
SELECT public.catalogo_tarifa_accesorio_crear('20000000-0000-0000-0000-000000000020',now(),'CON_PRECIO',116,0.160000,'Cargo sintético C36; sin precio comercial definitivo');

CREATE TEMP TABLE fase972_ids(cotizacion uuid, revision uuid, folio text, aceptacion uuid, nueva_revision uuid);
SELECT set_config('app.actor_id','00000000-0000-0000-0000-000000000002',false);
CREATE TEMP TABLE fase972_notifications_before AS SELECT count(*)::bigint AS count FROM public.notificaciones;
INSERT INTO fase972_ids(cotizacion,revision,folio)
SELECT cotizacion_id,revision_id,folio_formateado FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',15,'30000000-0000-0000-0000-000000000001');
-- Reintento del mismo comando debe devolver exactamente el mismo folio/revisión.
DO $$ DECLARE a record; b record; BEGIN
  SELECT * INTO a FROM fase972_ids;
  SELECT * INTO b FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',15,'30000000-0000-0000-0000-000000000001');
  IF b.cotizacion_id<>a.cotizacion OR b.revision_id<>a.revision OR b.folio_formateado<>a.folio THEN RAISE EXCEPTION 'Idempotencia no estable'; END IF;
END $$;

SELECT public.cotizacion_guardar_borrador((SELECT revision FROM fase972_ids),1,'Cotización sintética',
 '[{"id":"20000000-0000-0000-0000-000000000009","cantidad":1,"precio_unitario_bruto":116,"motivo":"Caso de prueba manual"},{"id":"20000000-0000-0000-0000-000000000010"}]'::jsonb);
DO $$ DECLARE r record; BEGIN
 SELECT * INTO r FROM public.cotizacion_revisiones WHERE id=(SELECT revision FROM fase972_ids);
 IF r.version_borrador<>2 OR r.subtotal_bruto<>1740 OR r.neto<>1500 OR r.iva<>240 OR r.total_bruto<>1740 THEN RAISE EXCEPTION 'Cálculo bruto/IVA incorrecto: %',row_to_json(r); END IF;
 IF (SELECT importe_bruto FROM public.cotizacion_conceptos WHERE revision_id=r.id AND tipo='CARROCERIA')<>1160 THEN RAISE EXCEPTION 'Tarifa base incorrecta'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=r.id AND accesorio_id='20000000-0000-0000-0000-000000000008' AND importe_bruto=0) THEN RAISE EXCEPTION 'Accesorio incluido ausente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=r.id AND accesorio_id='20000000-0000-0000-0000-000000000011' AND importe_bruto=116) THEN RAISE EXCEPTION 'Cargo especial obligatorio ausente'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=r.id AND motivo_precio_manual='Caso de prueba manual' AND precio_manual_por='00000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'Precio manual sin autor/motivo'; END IF;
 IF r.vence_en IS NOT NULL THEN RAISE EXCEPTION 'Un borrador quedó con fecha de vencimiento'; END IF;
END $$;

DO $$ BEGIN
  BEGIN PERFORM public.cotizacion_guardar_borrador((SELECT revision FROM fase972_ids),1,'stale','[]'::jsonb); RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'El control optimista aceptó una versión obsoleta'; WHEN SQLSTATE '40001' THEN NULL; END;
END $$;
SELECT public.cotizacion_emitir((SELECT revision FROM fase972_ids),2);
CREATE TEMP TABLE fase972_files(id uuid);
INSERT INTO fase972_files SELECT public.cotizacion_archivo_registrar((SELECT revision FROM fase972_ids),'test-private','fase972/evidence.pdf','application/pdf',1024,'comprobante.pdf');
DO $$ DECLARE r record; expected timestamptz; BEGIN SELECT * INTO r FROM public.cotizacion_revisiones WHERE id=(SELECT revision FROM fase972_ids); expected:=((r.emitida_en AT TIME ZONE 'America/Monterrey')+make_interval(days=>r.vigencia_dias)) AT TIME ZONE 'America/Monterrey'; IF r.vence_en<>expected THEN RAISE EXCEPTION 'Vigencia no respeta días calendario de Monterrey'; END IF; END $$;
DO $$ BEGIN
  BEGIN UPDATE public.cotizacion_conceptos SET descripcion_snapshot='No debe cambiar' WHERE revision_id=(SELECT revision FROM fase972_ids); RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se pudo cambiar contenido emitido'; WHEN OTHERS THEN NULL; END;
END $$;
DO $$ BEGIN
 BEGIN PERFORM public.cotizacion_archivo_registrar((SELECT revision FROM fase972_ids),'test-private','fase972/bad.exe','application/x-msdownload',1024,'prueba.exe'); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se aceptó MIME no permitido'; WHEN OTHERS THEN NULL; END;
END $$;
UPDATE fase972_ids SET aceptacion=public.cotizacion_aceptar(revision,(SELECT id FROM fase972_files),'Cliente sintético') WHERE cotizacion=(SELECT q.id FROM public.cotizaciones q WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000001');
UPDATE fase972_ids SET nueva_revision=public.cotizacion_nueva_revision(cotizacion) WHERE cotizacion=(SELECT q.id FROM public.cotizaciones q WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000001');
DO $$ BEGIN
 IF (SELECT count(*) FROM public.cotizacion_aceptaciones WHERE cotizacion_id=(SELECT cotizacion FROM fase972_ids WHERE folio IS NOT NULL))<>1 THEN RAISE EXCEPTION 'No se conservó aceptación histórica'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cotizacion_revisiones WHERE id=(SELECT nueva_revision FROM fase972_ids WHERE nueva_revision IS NOT NULL) AND numero_revision=2 AND estado='BORRADOR') THEN RAISE EXCEPTION 'No se creó revisión consecutiva'; END IF;
END $$;
SELECT public.cotizacion_cancelar((SELECT cotizacion FROM fase972_ids),'Cancelación sintética de prueba');

-- Caso rechazado y compatibilidad explícita faltante/no compatible.
INSERT INTO fase972_ids(cotizacion,revision,folio)
SELECT cotizacion_id,revision_id,folio_formateado FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',10,'30000000-0000-0000-0000-000000000002');
SELECT public.cotizacion_guardar_borrador((SELECT r.id FROM public.cotizacion_revisiones r JOIN public.cotizaciones q ON q.id=r.cotizacion_id WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000002' AND r.numero_revision=1),1,'Rechazo test','[]'::jsonb);
SELECT public.cotizacion_emitir((SELECT r.id FROM public.cotizacion_revisiones r JOIN public.cotizaciones q ON q.id=r.cotizacion_id WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000002' AND r.numero_revision=1),2);
SELECT public.cotizacion_rechazar((SELECT r.id FROM public.cotizacion_revisiones r JOIN public.cotizaciones q ON q.id=r.cotizacion_id WHERE q.clave_idempotencia='30000000-0000-0000-0000-000000000002' AND r.numero_revision=1),'Motivo de prueba');
DO $$ BEGIN
  IF (SELECT count(DISTINCT clave_idempotencia) FROM public.cotizaciones WHERE unidad_id='10000000-0000-0000-0000-000000000002' AND clave_idempotencia IN ('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002'))<>2 THEN
    RAISE EXCEPTION 'Un camión no pudo conservar cotizaciones para solicitudes comerciales distintas';
  END IF;
END $$;
DO $$ DECLARE q record; r record; BEGIN
 SELECT * INTO q FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000005',10,'30000000-0000-0000-0000-000000000003');
 PERFORM public.cotizacion_guardar_borrador(q.revision_id,1,'Incompatible','[]'::jsonb);
 BEGIN PERFORM public.cotizacion_emitir(q.revision_id,2); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se emitió sin regla compatible'; WHEN OTHERS THEN NULL; END;
END $$;

-- Chevrolet C36: el cargo se asocia solo a la configuración alargada; el importe es sintético.
SELECT set_config('app.actor_tipo','usuario',false),set_config('app.actor_id','00000000-0000-0000-0000-000000000002',false);
CREATE TEMP TABLE fase972_c36_ids(alargada_cotizacion uuid, alargada_revision uuid, normal_cotizacion uuid, normal_revision uuid, nueva_revision uuid);
INSERT INTO fase972_c36_ids(alargada_cotizacion,alargada_revision)
SELECT cotizacion_id,revision_id FROM public.cotizacion_crear(
 '10000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001',
 '20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000005',15,
 '30000000-0000-0000-0000-000000000007');
SELECT public.cotizacion_guardar_borrador((SELECT alargada_revision FROM fase972_c36_ids),1,'C36 alargado sintético','[]'::jsonb);
DO $$ DECLARE v_revision uuid; v_message text; BEGIN
  SELECT alargada_revision INTO v_revision FROM fase972_c36_ids;
  IF NOT EXISTS (
    SELECT 1 FROM public.cotizacion_conceptos
    WHERE revision_id=v_revision AND accesorio_id='20000000-0000-0000-0000-000000000019'
      AND tipo='CARGO_ESPECIAL' AND importe_bruto=116 AND tarifa_accesorio_id IS NOT NULL
  ) THEN RAISE EXCEPTION 'El cargo técnico obligatorio del C36 alargado no se aplicó automáticamente'; END IF;
  IF (SELECT total_bruto FROM public.cotizacion_revisiones WHERE id=v_revision)<>1276 THEN
    RAISE EXCEPTION 'El total no incluyó exactamente una vez el cargo sintético';
  END IF;
END $$;
DO $$ DECLARE v_revision uuid; v_message text; BEGIN
  SELECT alargada_revision INTO v_revision FROM fase972_c36_ids;
  BEGIN
    INSERT INTO public.cotizacion_conceptos(revision_id,tipo,accesorio_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva)
    SELECT revision_id,tipo,accesorio_id,descripcion_snapshot,modalidad,cantidad,precio_unitario_bruto,importe_bruto,tasa_iva,neto,iva
    FROM public.cotizacion_conceptos WHERE revision_id=v_revision AND accesorio_id='20000000-0000-0000-0000-000000000019';
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN unique_violation THEN NULL; WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se pudo duplicar el cargo especial en una revisión'; END;
  BEGIN
    DELETE FROM public.cotizacion_conceptos WHERE revision_id=v_revision AND accesorio_id='20000000-0000-0000-0000-000000000019';
    PERFORM public.cotizacion_emitir(v_revision,2);
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
    IF v_message='ZX001' THEN RAISE EXCEPTION 'Se emitió una cotización omitiendo un cargo obligatorio'; END IF;
    IF v_message NOT LIKE 'Falta un accesorio incluido u obligatorio%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=v_revision AND accesorio_id='20000000-0000-0000-0000-000000000019' AND importe_bruto=116) THEN
    RAISE EXCEPTION 'La prueba de omisión no revirtió la eliminación del cargo';
  END IF;
END $$;
SELECT set_config('app.actor_id','00000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE v_revision uuid; v_message text; BEGIN
  SELECT alargada_revision INTO v_revision FROM fase972_c36_ids;
  BEGIN
    UPDATE public.catalogo_configuracion_accesorios SET activo=false WHERE id='20000000-0000-0000-0000-000000000020';
    PERFORM public.cotizacion_emitir(v_revision,2);
    RAISE EXCEPTION 'ZX001';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
    IF v_message='ZX001' THEN RAISE EXCEPTION 'Se cobró un cargo luego de desactivar su condición técnica'; END IF;
    IF v_message NOT LIKE 'El cargo especial guardado ya no aplica%' THEN RAISE; END IF;
  END;
END $$;
SELECT public.cotizacion_emitir((SELECT alargada_revision FROM fase972_c36_ids),2);
UPDATE fase972_c36_ids SET normal_cotizacion=q.cotizacion_id,normal_revision=q.revision_id
FROM public.cotizacion_crear(
 '10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001',
 '20000000-0000-0000-0000-000000000016','20000000-0000-0000-0000-000000000017',15,
 '30000000-0000-0000-0000-000000000008') q;
SELECT public.cotizacion_guardar_borrador((SELECT normal_revision FROM fase972_c36_ids),1,'C36 sin alargado','[]'::jsonb);
DO $$ DECLARE v_revision uuid; BEGIN
  SELECT normal_revision INTO v_revision FROM fase972_c36_ids;
  IF EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=v_revision AND accesorio_id='20000000-0000-0000-0000-000000000019') THEN
    RAISE EXCEPTION 'Se cobró el cargo C36 sin cumplirse la condición de alargado';
  END IF;
END $$;
SELECT public.cotizacion_emitir((SELECT normal_revision FROM fase972_c36_ids),2);
UPDATE fase972_c36_ids SET nueva_revision=public.cotizacion_nueva_revision(alargada_cotizacion);
DO $$ DECLARE v_new uuid; BEGIN
  SELECT nueva_revision INTO v_new FROM fase972_c36_ids;
  IF NOT EXISTS(SELECT 1 FROM public.cotizacion_conceptos WHERE revision_id=v_new AND accesorio_id='20000000-0000-0000-0000-000000000019' AND importe_bruto=116)
     OR (SELECT total_bruto FROM public.cotizacion_revisiones WHERE id=v_new)<>1276 THEN
    RAISE EXCEPTION 'La nueva revisión no conservó el importe aplicado del cargo especial';
  END IF;
END $$;

-- Integridad referencial y dimensión inválida deben ser rechazadas.
DO $$ BEGIN
 BEGIN INSERT INTO public.catalogo_configuraciones(familia_id,tipo_carroceria_id,largo_exterior_pies,ancho_exterior_pies,altura_exterior_m) VALUES('29999999-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004',12,7,2); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se aceptó familia inexistente'; WHEN SQLSTATE '23503' THEN NULL; END;
 BEGIN INSERT INTO public.catalogo_configuraciones(familia_id,tipo_carroceria_id,largo_exterior_pies,ancho_exterior_pies,altura_exterior_m) VALUES('20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004',-1,7,2); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se aceptó largo negativo'; WHEN SQLSTATE '23514' THEN NULL; END;
END $$;

-- Restricción de precios manuales al carecer de tarifa vigente.
DO $$ DECLARE q record; BEGIN
 SELECT * INTO q FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',10,'30000000-0000-0000-0000-000000000004');
 BEGIN PERFORM public.cotizacion_guardar_borrador(q.revision_id,1,'No permitir manual con tarifa','[{"id":"20000000-0000-0000-0000-000000000010","precio_unitario_bruto":10,"motivo":"no autorizado"}]'::jsonb); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se aceptó precio manual pese a tarifa vigente'; WHEN OTHERS THEN NULL; END;
END $$;

-- Negación de permisos a Logística y de DML directo para service_role.
SELECT set_config('app.actor_id','00000000-0000-0000-0000-000000000003',false);
DO $$ BEGIN
 IF EXISTS (
   SELECT 1 FROM information_schema.role_table_grants
   WHERE grantee='service_role' AND table_schema='public'
     AND table_name LIKE 'cotizacion%'
     AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
 ) THEN RAISE EXCEPTION 'service_role conserva DML directo sobre tablas de cotizaciones'; END IF;
 IF EXISTS (
   SELECT 1 FROM information_schema.role_table_grants
   WHERE grantee='service_role' AND table_schema='public'
     AND table_name IN ('catalogo_tarifas_fabricacion','catalogo_tarifas_accesorio')
     AND privilege_type IN ('UPDATE','DELETE','TRUNCATE')
 ) THEN RAISE EXCEPTION 'service_role puede alterar historial de tarifas'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname LIKE 'catalogo_%' OR c.relname LIKE 'cotizacion%') AND c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR c.relforcerowsecurity)) THEN RAISE EXCEPTION 'Una tabla nueva no tiene RLS o fuerza indebidamente RLS'; END IF;
 IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND (tablename LIKE 'catalogo_%' OR tablename LIKE 'cotizacion%')) THEN RAISE EXCEPTION 'Se abrió una política directa al cliente'; END IF;
 IF EXISTS (
   SELECT 1 FROM information_schema.role_table_grants
   WHERE grantee IN ('anon','authenticated') AND table_schema='public'
     AND (table_name LIKE 'catalogo_%' OR table_name LIKE 'cotizacion%')
 ) THEN RAISE EXCEPTION 'anon/authenticated tienen acceso directo a tablas del módulo'; END IF;
 IF has_function_privilege('anon','public.cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.cotizacion_crear(uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE') THEN
   RAISE EXCEPTION 'Privilegios de ejecución inesperados en RPC de cotización';
 END IF;
 BEGIN UPDATE public.catalogo_accesorios SET nombre='Cambio no permitido por Ventas' WHERE id='20000000-0000-0000-0000-000000000008'; RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Ventas pudo modificar el catálogo'; WHEN SQLSTATE '42501' THEN NULL; END;
 BEGIN PERFORM * FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',10,'30000000-0000-0000-0000-000000000005'); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Logística pudo crear cotizaciones'; WHEN SQLSTATE '42501' THEN NULL; END;
END $$;

-- Una revisión expirada no se puede aceptar.
SELECT set_config('app.actor_tipo','usuario',false),set_config('app.actor_id','00000000-0000-0000-0000-000000000002',false);
CREATE TEMP TABLE fase972_expired(revision uuid);
INSERT INTO fase972_expired SELECT revision_id FROM public.cotizacion_crear('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005',10,'30000000-0000-0000-0000-000000000006');
SELECT set_config('app.cotizacion_transicion','BORRADOR>EMITIDA',false);
UPDATE public.cotizacion_revisiones SET estado='EMITIDA',emitida_en=clock_timestamp()-interval '3 days',vence_en=clock_timestamp()-interval '1 day' WHERE id=(SELECT revision FROM fase972_expired);
SELECT set_config('app.cotizacion_transicion','',false);
DO $$ BEGIN
 BEGIN PERFORM public.cotizacion_aceptar((SELECT revision FROM fase972_expired),NULL,'Prueba vencida'); RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Se aceptó una cotización vencida'; WHEN OTHERS THEN NULL; END;
END $$;

-- Los eventos de tarifas no pueden editarse ni borrarse y cada fila de cotización deja auditoría.
SELECT set_config('app.actor_id','00000000-0000-0000-0000-000000000001',false);
DO $$ DECLARE b record; n bigint; v_shape_diff text; BEGIN
 BEGIN UPDATE public.catalogo_tarifas_fabricacion SET base_bruta=1 WHERE configuracion_id='20000000-0000-0000-0000-000000000005'; RAISE EXCEPTION 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE EXCEPTION 'Tarifa histórica modificable'; WHEN OTHERS THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.cotizaciones') OR NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.cotizacion_conceptos') OR NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.cotizacion_aceptaciones') THEN RAISE EXCEPTION 'Falta auditoría de entidad'; END IF;
 IF fase972_test.modules_shape_hash()<>(SELECT shape_hash FROM fase972_test.snapshot) THEN
   SELECT fragment INTO v_shape_diff FROM (
     (SELECT fragment FROM fase972_test.fragments_before EXCEPT SELECT fragment FROM fase972_test.modules_shape_fragments())
     UNION ALL
     (SELECT fragment FROM fase972_test.modules_shape_fragments() EXCEPT SELECT fragment FROM fase972_test.fragments_before)
   ) diff LIMIT 1;
   RAISE EXCEPTION 'Cambió la estructura de un módulo preexistente: %',left(v_shape_diff,220);
 END IF;
 IF (SELECT count(*) FROM public.notificaciones)<>(SELECT count FROM fase972_notifications_before) THEN RAISE EXCEPTION 'Se generaron notificaciones durante las operaciones nuevas'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_trigger t
   WHERE t.tgrelid='public.auditoria'::regclass AND t.tgname='auditoria_generar_notificacion'
    AND pg_get_triggerdef(t.oid) LIKE '%app.suprimir_notificaciones%'
    AND pg_get_triggerdef(t.oid) LIKE '%public.cotizaciones%'
 ) THEN RAISE EXCEPTION 'El filtro de notificaciones no está acotado al contexto y entidades del módulo'; END IF;
 FOR b IN SELECT * FROM fase972_test.row_counts LOOP
   EXECUTE format('SELECT count(*) FROM public.%I',b.table_name) INTO n;
   IF n<>b.row_count THEN RAISE EXCEPTION 'Cambió el conteo de la tabla histórica %',b.table_name; END IF;
 END LOOP;
END $$;

-- Fixture solamente local: antes de continuar, confirmar que ningún módulo histórico fue escrito.
SELECT 'PASS: flujo principal de integración finalizado' AS resultado;

-- La función heredada sigue notificando eventos ajenos al módulo.
DO $$ DECLARE v_audit_id bigint; v_notification uuid; v_before bigint; v_expected_recipients bigint; BEGIN
  SELECT count(*) INTO v_before FROM public.notificaciones;
  SELECT count(*) INTO v_expected_recipients FROM public.usuarios WHERE activo;
  INSERT INTO public.auditoria(tipo_actor,usuario_id,operacion,entidad,entidad_id)
  VALUES('usuario','00000000-0000-0000-0000-000000000002','INSERT','public.modulo_existente_sintetico','F972-legacy')
  RETURNING id INTO v_audit_id;
  SELECT id INTO v_notification FROM public.notificaciones WHERE auditoria_id=v_audit_id;
  IF v_notification IS NULL OR (SELECT count(*) FROM public.notificaciones)<>v_before+1 THEN
    RAISE EXCEPTION 'El filtro suprimió una notificación de un módulo existente';
  END IF;
  IF (SELECT count(*) FROM public.notificacion_usuarios WHERE notificacion_id=v_notification)<>v_expected_recipients THEN
    RAISE EXCEPTION 'Cambió la distribución heredada de la notificación a usuarios activos';
  END IF;
END $$;
SELECT 'PASS: notificación de módulo preexistente conserva la función compartida' AS resultado;
