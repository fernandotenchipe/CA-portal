-- Pruebas de integridad Fase 8.4.2. Ejecutar solo en PostgreSQL 17 aislado
-- luego de V4+parches+Fase 7+propuesta. Transacción revertida al final.
-- No depende de pgTAP: usa assertions PL/pgSQL y ON_ERROR_STOP del runner.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=extensions,public,auth,pg_catalog;
SET LOCAL app.actor_tipo='usuario';
SET LOCAL app.actor_id='10000000-0000-0000-0000-000000000001';

DO $$
DECLARE
  sheet uuid:='40000000-0000-0000-0000-000000000002';
  no_service uuid:='40000000-0000-0000-0000-000000000003';
  canceled_sheet uuid:='40000000-0000-0000-0000-000000000004';
  order_id uuid:='60000000-0000-0000-0000-000000000002';
  canceled_order uuid:='60000000-0000-0000-0000-000000000003';
  file_id uuid:='70000000-0000-0000-0000-000000000002';
  other_file uuid:='70000000-0000-0000-0000-000000000003';
  work_id uuid:='50000000-0000-0000-0000-000000000002';
  v1 uuid; v2 uuid; retry_id uuid; rev bigint; failed boolean; spec jsonb;
BEGIN
  IF current_setting('server_version_num')::integer<170000 THEN RAISE EXCEPTION 'Se requiere PostgreSQL 17'; END IF;
  IF EXISTS(SELECT 1 FROM public.documentos_cortos WHERE id IN(sheet,no_service,canceled_sheet))
     OR EXISTS(SELECT 1 FROM public.ordenes_fabricacion WHERE id IN(order_id,canceled_order))
     OR EXISTS(SELECT 1 FROM public.ordenes_fabricacion_archivos WHERE id IN(file_id,other_file)) THEN
    RAISE EXCEPTION 'Fixture ya existe; se cancela sin escrituras';
  END IF;
  IF (SELECT count(*) FROM public.versiones_fabricacion WHERE orden_fabricacion_id='60000000-0000-0000-0000-000000000001')<>1
     OR (SELECT min(numero_version) FROM public.versiones_fabricacion WHERE orden_fabricacion_id='60000000-0000-0000-0000-000000000001')<>1 THEN
    RAISE EXCEPTION 'Una version historica no se conservo';
  END IF;

  INSERT INTO public.clientes(id,nombre) VALUES('20000000-0000-0000-0000-000000000002','Fixture Fase 8.4.2');
  INSERT INTO public.unidades(id,cliente_id,numero_serie) VALUES
    ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','F842TESTUNIT02'),
    ('30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002','F842TESTUNIT03');
  INSERT INTO public.documentos_cortos(id,folio_fisico,unidad_id) VALUES
    (sheet,'F842-TEST-02','30000000-0000-0000-0000-000000000002'),
    (no_service,'F842-TEST-03','30000000-0000-0000-0000-000000000002'),
    (canceled_sheet,'F842-TEST-04','30000000-0000-0000-0000-000000000003');
  UPDATE public.documentos_cortos SET unidad_id='30000000-0000-0000-0000-000000000003' WHERE id=no_service;
  IF (SELECT unidad_id FROM public.documentos_cortos WHERE id=no_service)<>'30000000-0000-0000-0000-000000000003' THEN
    RAISE EXCEPTION 'Cambio de unidad sin orden dejo de funcionar';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.folios_fisicos_reservados WHERE documento_corto_id=sheet AND es_actual) THEN
    RAISE EXCEPTION 'La reserva de folio fisico V4 dejo de funcionar';
  END IF;
  INSERT INTO public.trabajos(id,documento_corto_id,numero_orden,descripcion)
    VALUES(work_id,sheet,1,'Trabajo pendiente de regresion');
  INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) VALUES
    (sheet,'fabricacion_nueva'),(sheet,'reparacion'),(sheet,'modificacion'),(canceled_sheet,'fabricacion_nueva');

  -- Orden obliga Hoja existente y clasificacion de fabricacion nueva.
  failed:=false;
  BEGIN INSERT INTO public.ordenes_fabricacion(id,documento_corto_id,creado_por)
    VALUES('60000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000099','10000000-0000-0000-0000-000000000001');
  EXCEPTION WHEN foreign_key_violation THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'FK no rechazo Hoja inexistente'; END IF;
  failed:=false;
  BEGIN INSERT INTO public.ordenes_fabricacion(id,documento_corto_id,creado_por)
    VALUES('60000000-0000-0000-0000-000000000005',no_service,'10000000-0000-0000-0000-000000000001');
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Orden sin servicio de fabricacion aceptada'; END IF;
  INSERT INTO public.ordenes_fabricacion(id,documento_corto_id,creado_por)
    VALUES(order_id,sheet,'10000000-0000-0000-0000-000000000001'),
          (canceled_order,canceled_sheet,'10000000-0000-0000-0000-000000000001');
  INSERT INTO public.ordenes_fabricacion_archivos(id,orden_fabricacion_id,categoria,ruta_storage,nombre_archivo,subida_por)
    VALUES(other_file,canceled_order,'fotografia','ordenes-fabricacion/60000000-0000-0000-0000-000000000003/70000000-0000-0000-0000-000000000003','otra.png','10000000-0000-0000-0000-000000000001');
  IF EXISTS(SELECT 1 FROM public.versiones_fabricacion WHERE orden_fabricacion_id=order_id) THEN
    RAISE EXCEPTION 'Se creo una version vacia al crear orden nueva';
  END IF;
  failed:=false;
  BEGIN INSERT INTO public.ordenes_fabricacion(documento_corto_id,creado_por)
    VALUES(sheet,'10000000-0000-0000-0000-000000000001');
  EXCEPTION WHEN unique_violation THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'UNIQUE no rechazo orden duplicada'; END IF;

  -- Los borradores incompletos se guardan y no generan versiones.
  rev:=public.guardar_borrador_orden_fabricacion(order_id,0,'{}'::jsonb);
  IF rev<>1 THEN RAISE EXCEPTION 'Revision inicial incorrecta'; END IF;
  failed:=false;
  BEGIN PERFORM public.confirmar_version_fabricacion(order_id,rev,'{}'::uuid[]);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed OR EXISTS(SELECT 1 FROM public.versiones_fabricacion WHERE orden_fabricacion_id=order_id) THEN
    RAISE EXCEPTION 'Confirmacion incompleta no fue rechazada atomica';
  END IF;
  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,0,'{}'::jsonb);
  EXCEPTION WHEN serialization_failure THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'No se detecto revision concurrente obsoleta'; END IF;

  INSERT INTO public.ordenes_fabricacion_archivos(id,orden_fabricacion_id,categoria,ruta_storage,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_por)
  VALUES(file_id,order_id,'plano','ordenes-fabricacion/60000000-0000-0000-0000-000000000002/70000000-0000-0000-0000-000000000002','plano.pdf','application/pdf',10,repeat('a',64),'10000000-0000-0000-0000-000000000001');
  spec:='{"tipo_carroceria":"plataforma","dimensiones":{"largo_pies":10,"ancho_pies":8,"alto_metros":1.2},"componentes":{"focos_laterales":{"estado":"pendiente","cantidad":null},"portallantas":"no_aplica"}}'::jsonb;
  rev:=public.guardar_borrador_orden_fabricacion(order_id,1,spec);
  IF rev<>2 THEN RAISE EXCEPTION 'No se guardo la revision completa'; END IF;
  v1:=public.confirmar_version_fabricacion(order_id,rev,ARRAY[file_id]);
  retry_id:=public.confirmar_version_fabricacion(order_id,rev,ARRAY[file_id]);
  IF v1<>retry_id OR (SELECT numero_version FROM public.versiones_fabricacion WHERE id=v1)<>1 THEN
    RAISE EXCEPTION 'Primera version no es V1 o el reintento no es idempotente';
  END IF;
  IF (SELECT especificaciones#>>'{componentes,portallantas}' FROM public.versiones_fabricacion WHERE id=v1)<>'no_aplica'
     OR (SELECT especificaciones#>>'{componentes,portaplaca}' FROM public.versiones_fabricacion WHERE id=v1)<>'pendiente' THEN
    RAISE EXCEPTION 'Pendiente y no_aplica no se conservaron como estados distintos';
  END IF;
  IF (SELECT contexto_snapshot#>>'{camion,numero_serie}' FROM public.versiones_fabricacion WHERE id=v1)<>'F842TESTUNIT02' THEN
    RAISE EXCEPTION 'Snapshot historico de camion no se capturo al confirmar';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.versiones_fabricacion_archivos WHERE version_fabricacion_id=v1 AND archivo_id=file_id) THEN
    RAISE EXCEPTION 'No se conservaron adjuntos en snapshot confirmado';
  END IF;
  rev:=public.guardar_borrador_orden_fabricacion(order_id,2,spec);
  retry_id:=public.confirmar_version_fabricacion(order_id,rev,ARRAY[file_id]);
  IF retry_id<>v1 OR (SELECT count(*) FROM public.versiones_fabricacion WHERE orden_fabricacion_id=order_id)<>1 THEN
    RAISE EXCEPTION 'Confirmar borrador sin cambios genero version redundante';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.confirmaciones_fabricacion WHERE orden_fabricacion_id=order_id AND revision_borrador=rev AND version_fabricacion_id=v1) THEN
    RAISE EXCEPTION 'La idempotencia de confirmacion no quedo registrada';
  END IF;
  failed:=false;
  BEGIN DELETE FROM public.confirmaciones_fabricacion WHERE orden_fabricacion_id=order_id AND revision_borrador=rev;
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Registro idempotente de confirmacion no es append-only'; END IF;
  failed:=false;
  BEGIN INSERT INTO public.versiones_fabricacion_archivos(version_fabricacion_id,orden_fabricacion_id,archivo_id)
    VALUES(v1,canceled_order,other_file);
  EXCEPTION WHEN foreign_key_violation THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Se permitio asociar una evidencia a otra orden'; END IF;
  failed:=false;
  BEGIN UPDATE public.ordenes_fabricacion_archivos SET eliminada_en=now(),eliminada_por='10000000-0000-0000-0000-000000000001' WHERE id=file_id;
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Archivo ligado a version confirmada fue dado de baja'; END IF;
  failed:=false;
  BEGIN DELETE FROM public.ordenes_fabricacion_archivos WHERE id=file_id;
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Metadatos historicos de archivo fueron borrados'; END IF;

  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,3,'{"tipo_carroceria":"plataforma","dimensiones":{"largo_pies":1,"ancho_pies":1,"alto_metros":1},"componentes":{"portallantas":"invalido"}}'::jsonb);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Estado de accesorio invalido aceptado'; END IF;
  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,3,spec||'{"componentes":{"focos_laterales":{"cantidad":null}}}'::jsonb);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Focos laterales sin estado aceptados'; END IF;
  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,3,'{"tipo_carroceria":"plataforma","dimensiones":{"largo_pies":0,"ancho_pies":1,"alto_metros":1}}'::jsonb);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Dimension no positiva aceptada'; END IF;
  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,3,spec||'{"costo":100}'::jsonb);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Se acepto una clave de costo no autorizada'; END IF;
  failed:=false;
  BEGIN PERFORM public.guardar_borrador_orden_fabricacion(order_id,3,spec||'{"observaciones":42}'::jsonb);
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Observaciones con tipo JSON incorrecto aceptadas'; END IF;

  rev:=public.guardar_borrador_orden_fabricacion(order_id,3,spec||'{"observaciones":"Cambio confirmado"}'::jsonb);
  UPDATE public.unidades SET numero_serie='F842TESTUNIT02B' WHERE id='30000000-0000-0000-0000-000000000002';
  v2:=public.confirmar_version_fabricacion(order_id,rev,'{}'::uuid[]);
  IF (SELECT numero_version FROM public.versiones_fabricacion WHERE id=v2)<>2 THEN RAISE EXCEPTION 'Version posterior no es V2'; END IF;
  IF (SELECT contexto_snapshot#>>'{camion,numero_serie}' FROM public.versiones_fabricacion WHERE id=v1)<>'F842TESTUNIT02'
     OR (SELECT contexto_snapshot#>>'{camion,numero_serie}' FROM public.versiones_fabricacion WHERE id=v2)<>'F842TESTUNIT02B' THEN
    RAISE EXCEPTION 'Snapshot historico anterior fue alterado o nuevo no se actualizo';
  END IF;
  failed:=false;
  BEGIN UPDATE public.documentos_cortos SET unidad_id='30000000-0000-0000-0000-000000000003' WHERE id=sheet;
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Cambio de unidad con orden permitida'; END IF;
  failed:=false;
  BEGIN UPDATE public.documentos_cortos SET estado_trabajo='finalizado' WHERE id=sheet;
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Hoja con orden pendiente finalizada'; END IF;
  PERFORM public.finalizar_orden_fabricacion(order_id);
  UPDATE public.documentos_cortos SET estado_trabajo='finalizado' WHERE id=sheet;
  retry_id:=public.confirmar_version_fabricacion(order_id,rev,'{}'::uuid[]);
  IF retry_id<>v2 THEN RAISE EXCEPTION 'Reintento idempotente tras finalizar devolvio otra version'; END IF;
  UPDATE public.trabajos SET estado='finalizado' WHERE id=work_id;
  IF NOT EXISTS(SELECT 1 FROM public.trabajos WHERE id=work_id AND estado='finalizado') THEN
    RAISE EXCEPTION 'Finalizar un trabajo pendiente bajo Hoja finalizada dejo de funcionar';
  END IF;

  failed:=false;
  BEGIN PERFORM public.cancelar_orden_fabricacion(canceled_order,'  ');
  EXCEPTION WHEN raise_exception THEN failed:=true; END;
  IF NOT failed THEN RAISE EXCEPTION 'Cancelacion sin motivo aceptada'; END IF;
  PERFORM public.cancelar_orden_fabricacion(canceled_order,'Prueba aislada');
  IF NOT EXISTS(SELECT 1 FROM public.ordenes_fabricacion WHERE id=canceled_order AND cancelado_por IS NOT NULL AND cancelado_en IS NOT NULL AND motivo_cancelacion='Prueba aislada') THEN
    RAISE EXCEPTION 'Cancelacion no guardo motivo/actor/fecha';
  END IF;
  UPDATE public.documentos_cortos SET estado_trabajo='finalizado' WHERE id=canceled_sheet;

  IF (SELECT count(*) FROM public.rol_permisos rp JOIN public.permisos p ON p.id=rp.permiso_id
      JOIN public.roles r ON r.id=rp.rol_id WHERE r.codigo IN('ADMINISTRACION','VENTAS','LOGISTICA')
       AND p.modulo='ordenes_fabricacion')<>24 THEN RAISE EXCEPTION 'Matriz de permisos no asigna 8 operaciones a 3 roles'; END IF;
  IF has_table_privilege('anon','public.ordenes_fabricacion_archivos','SELECT')
     OR has_table_privilege('authenticated','public.ordenes_fabricacion_archivos','SELECT')
     OR has_table_privilege('service_role','public.ordenes_fabricacion','UPDATE')
     OR has_table_privilege('service_role','public.versiones_fabricacion','INSERT')
     OR has_table_privilege('service_role','public.confirmaciones_fabricacion','INSERT')
     OR has_table_privilege('service_role','public.ordenes_fabricacion','TRUNCATE')
     OR has_table_privilege('service_role','public.versiones_fabricacion','TRUNCATE') THEN
    RAISE EXCEPTION 'Privilegios directos exceden el perimetro esperado';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.ordenes_fabricacion_archivos'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.versiones_fabricacion_archivos'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.confirmaciones_fabricacion'::regclass) THEN
    RAISE EXCEPTION 'RLS no esta habilitado en evidencias';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='ca-portal-evidencias' AND public=false) THEN
    RAISE EXCEPTION 'El bucket de evidencias no esta privado en el fixture aislado';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.documentos_cortos_tipos_servicio')
     OR NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.ordenes_fabricacion_archivos')
     OR NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.confirmaciones_fabricacion')
     OR NOT EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='public.ordenes_fabricacion') THEN
    RAISE EXCEPTION 'Auditoria de clasificacion o archivo ausente';
  END IF;
  IF EXISTS(SELECT 1 FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id='40000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'Se clasifico automaticamente Hoja historica';
  END IF;
END $$;

ROLLBACK;
