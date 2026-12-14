-- Catálogo PostgreSQL de solo lectura: respaldo previo de Cotizaciones Flexibles.
-- Capturado desde la instancia cuyo project ref coincide con SUPABASE_URL.
-- Archivo archivístico; revisar ACL/owners antes de usar como restauración.

-- TABLE auditoria; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE clientes; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
-- TABLE confirmaciones_fabricacion; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE cotizacion_aceptaciones; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE cotizacion_archivos; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE cotizacion_conceptos; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE cotizacion_revisiones; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE cotizaciones; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}
-- TABLE documentos_cortos; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
-- TABLE ordenes_fabricacion; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=ardxtm/postgres}
-- TABLE unidades; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
-- TABLE usuarios; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
-- TABLE versiones_fabricacion; RLS=true; FORCE_RLS=false; ACL={postgres=arwdDxtm/postgres,service_role=r/postgres}

-- COLUMNS public.auditoria
-- id bigint NOT NULL identity=a
-- tipo_actor text NOT NULL
-- usuario_id uuid NULL
-- operacion text NOT NULL
-- entidad text NOT NULL
-- entidad_id text NOT NULL
-- valores_anteriores jsonb NULL
-- valores_nuevos jsonb NULL
-- correlacion_id uuid NULL
-- registrado_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.clientes
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- nombre text NOT NULL
-- razon_social text NULL
-- rfc text NULL
-- correo text NULL
-- telefono text NULL
-- activo boolean NOT NULL DEFAULT true
-- creado_en timestamp with time zone NOT NULL DEFAULT now()
-- actualizado_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.confirmaciones_fabricacion
-- orden_fabricacion_id uuid NOT NULL
-- revision_borrador bigint NOT NULL
-- version_fabricacion_id uuid NOT NULL
-- actor_id uuid NOT NULL
-- confirmado_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.cotizacion_aceptaciones
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- cotizacion_id uuid NOT NULL
-- revision_id uuid NOT NULL
-- documento_corto_id uuid NULL
-- archivo_id uuid NULL
-- aceptada_por uuid NOT NULL
-- aceptada_en timestamp with time zone NOT NULL DEFAULT now()
-- nombre_aceptante text NULL

-- COLUMNS public.cotizacion_archivos
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- revision_id uuid NOT NULL
-- bucket_privado text NOT NULL
-- ruta_storage text NOT NULL
-- mime_type text NOT NULL
-- tamano_bytes bigint NOT NULL
-- nombre_original text NOT NULL
-- subido_por uuid NOT NULL
-- subido_en timestamp with time zone NOT NULL DEFAULT now()
-- eliminado_en timestamp with time zone NULL

-- COLUMNS public.cotizacion_conceptos
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- revision_id uuid NOT NULL
-- tipo text NOT NULL
-- configuracion_id uuid NULL
-- accesorio_id uuid NULL
-- tarifa_fabricacion_id uuid NULL
-- tarifa_accesorio_id uuid NULL
-- descripcion_snapshot text NOT NULL
-- modalidad text NOT NULL
-- cantidad numeric(12,3) NOT NULL
-- precio_unitario_bruto numeric(14,4) NOT NULL
-- importe_bruto numeric(14,2) NOT NULL
-- tasa_iva numeric(7,6) NOT NULL
-- neto numeric(14,2) NOT NULL
-- iva numeric(14,2) NOT NULL
-- motivo_precio_manual text NULL
-- precio_manual_por uuid NULL
-- creado_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.cotizacion_revisiones
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- cotizacion_id uuid NOT NULL
-- numero_revision integer NOT NULL
-- estado text NOT NULL DEFAULT 'BORRADOR'::text
-- version_borrador integer NOT NULL DEFAULT 1
-- cliente_nombre_snapshot text NOT NULL
-- numero_serie_snapshot text NOT NULL
-- marca_snapshot text NULL
-- modelo_snapshot text NULL
-- anio_snapshot smallint NULL
-- modelo_catalogo_id uuid NULL
-- configuracion_id uuid NULL
-- vigencia_dias integer NOT NULL
-- moneda character(3) NOT NULL DEFAULT 'MXN'::bpchar
-- emitida_en timestamp with time zone NULL
-- vence_en timestamp with time zone NULL
-- subtotal_bruto numeric(14,2) NOT NULL DEFAULT 0
-- neto numeric(14,2) NOT NULL DEFAULT 0
-- iva numeric(14,2) NOT NULL DEFAULT 0
-- total_bruto numeric(14,2) NOT NULL DEFAULT 0
-- observaciones text NULL
-- motivo_estado text NULL
-- creada_por uuid NOT NULL
-- creada_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.cotizaciones
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- folio bigint NOT NULL identity=a
-- clave_idempotencia uuid NOT NULL
-- unidad_id uuid NOT NULL
-- cliente_id uuid NOT NULL
-- creada_por uuid NOT NULL
-- creada_en timestamp with time zone NOT NULL DEFAULT now()
-- cancelada_en timestamp with time zone NULL
-- cancelada_por uuid NULL
-- motivo_cancelacion text NULL

-- COLUMNS public.documentos_cortos
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- folio_fisico text NOT NULL
-- folio_fisico_normalizado text NULL generated=s DEFAULT upper(regexp_replace(btrim(folio_fisico), '[[:space:]]+'::text, ''::text, 'g'::text))
-- unidad_id uuid NOT NULL
-- estado_trabajo text NOT NULL DEFAULT 'en_construccion'::text
-- finalizado_por uuid NULL
-- finalizado_en timestamp with time zone NULL
-- observaciones text NULL
-- fecha_documento date NULL
-- creado_por uuid NULL
-- creado_en timestamp with time zone NOT NULL DEFAULT now()
-- actualizado_en timestamp with time zone NOT NULL DEFAULT now()
-- cancelado_por uuid NULL
-- cancelado_en timestamp with time zone NULL
-- motivo_cancelacion text NULL

-- COLUMNS public.ordenes_fabricacion
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- documento_corto_id uuid NOT NULL
-- folio_digital bigint NOT NULL identity=a
-- estado text NOT NULL DEFAULT 'en_construccion'::text
-- finalizado_por uuid NULL
-- finalizado_en timestamp with time zone NULL
-- cancelado_por uuid NULL
-- cancelado_en timestamp with time zone NULL
-- motivo_cancelacion text NULL
-- fecha_estimada_inicio date NULL
-- fecha_estimada_entrega date NULL
-- fecha_inicio_real date NULL
-- fecha_entrega_real date NULL
-- creado_por uuid NULL
-- creado_en timestamp with time zone NOT NULL DEFAULT now()
-- actualizado_en timestamp with time zone NOT NULL DEFAULT now()
-- especificaciones_borrador jsonb NOT NULL DEFAULT '{}'::jsonb
-- revision_borrador bigint NOT NULL DEFAULT 0

-- COLUMNS public.unidades
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- cliente_id uuid NULL
-- numero_serie text NOT NULL
-- marca text NULL
-- modelo text NULL
-- anio smallint NULL
-- placas text NULL
-- activo boolean NOT NULL DEFAULT true
-- creado_en timestamp with time zone NOT NULL DEFAULT now()
-- actualizado_en timestamp with time zone NOT NULL DEFAULT now()
-- tipo_camion text NULL
-- color text NULL
-- chasis text NULL

-- COLUMNS public.usuarios
-- id uuid NOT NULL
-- rol_id uuid NOT NULL
-- nombre text NOT NULL
-- activo boolean NOT NULL DEFAULT true
-- recibe_reporte_diario boolean NOT NULL DEFAULT false
-- creado_en timestamp with time zone NOT NULL DEFAULT now()
-- actualizado_en timestamp with time zone NOT NULL DEFAULT now()

-- COLUMNS public.versiones_fabricacion
-- id uuid NOT NULL DEFAULT gen_random_uuid()
-- orden_fabricacion_id uuid NOT NULL
-- numero_version integer NOT NULL
-- version_esquema integer NOT NULL DEFAULT 1
-- especificaciones jsonb NOT NULL DEFAULT '{}'::jsonb
-- es_excepcional boolean NOT NULL DEFAULT false
-- motivo_excepcional text NULL
-- creada_por uuid NOT NULL
-- creada_en timestamp with time zone NOT NULL DEFAULT now()
-- revision_borrador bigint NULL
-- contexto_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb

-- CONSTRAINTS
-- auditoria.auditoria_actor_coherente type=c validated=true deferrable=false: CHECK (tipo_actor = 'usuario'::text AND usuario_id IS NOT NULL OR tipo_actor = 'sistema'::text AND usuario_id IS NULL)
-- auditoria.auditoria_operacion_check type=c validated=true deferrable=false: CHECK (operacion = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'CANCEL'::text, 'DELETE'::text]))
-- auditoria.auditoria_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- auditoria.auditoria_tipo_actor_check type=c validated=true deferrable=false: CHECK (tipo_actor = ANY (ARRAY['usuario'::text, 'sistema'::text]))
-- auditoria.auditoria_usuario_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT
-- clientes.clientes_nombre_check type=c validated=true deferrable=false: CHECK (btrim(nombre) <> ''::text)
-- clientes.clientes_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- confirmaciones_fabricacion.confirmaciones_fabricacion_actor_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (actor_id) REFERENCES usuarios(id) ON DELETE RESTRICT
-- confirmaciones_fabricacion.confirmaciones_fabricacion_orden_fabricacion_id_version_fa_fkey type=f validated=true deferrable=false: FOREIGN KEY (orden_fabricacion_id, version_fabricacion_id) REFERENCES versiones_fabricacion(orden_fabricacion_id, id) ON DELETE RESTRICT
-- confirmaciones_fabricacion.confirmaciones_fabricacion_pkey type=p validated=true deferrable=false: PRIMARY KEY (orden_fabricacion_id, revision_borrador)
-- confirmaciones_fabricacion.confirmaciones_fabricacion_revision_borrador_check type=c validated=true deferrable=false: CHECK (revision_borrador > 0)
-- cotizacion_aceptaciones.cotizacion_aceptaciones_aceptada_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (aceptada_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizacion_aceptaciones.cotizacion_aceptaciones_cotizacion_id_id_key type=u validated=true deferrable=false: UNIQUE (cotizacion_id, id)
-- cotizacion_aceptaciones.cotizacion_aceptaciones_cotizacion_id_revision_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (cotizacion_id, revision_id) REFERENCES cotizacion_revisiones(cotizacion_id, id) ON DELETE RESTRICT
-- cotizacion_aceptaciones.cotizacion_aceptaciones_documento_corto_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (documento_corto_id) REFERENCES documentos_cortos(id) ON DELETE RESTRICT
-- cotizacion_aceptaciones.cotizacion_aceptaciones_documento_corto_id_key type=u validated=true deferrable=false: UNIQUE (documento_corto_id)
-- cotizacion_aceptaciones.cotizacion_aceptaciones_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- cotizacion_aceptaciones.cotizacion_aceptaciones_revision_id_archivo_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (revision_id, archivo_id) REFERENCES cotizacion_archivos(revision_id, id) ON DELETE RESTRICT
-- cotizacion_aceptaciones.cotizacion_aceptaciones_revision_id_key type=u validated=true deferrable=false: UNIQUE (revision_id)
-- cotizacion_archivos.cotizacion_archivos_bucket_privado_ruta_storage_key type=u validated=true deferrable=false: UNIQUE (bucket_privado, ruta_storage)
-- cotizacion_archivos.cotizacion_archivos_mime_type_check type=c validated=true deferrable=false: CHECK (mime_type = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))
-- cotizacion_archivos.cotizacion_archivos_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- cotizacion_archivos.cotizacion_archivos_revision_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (revision_id) REFERENCES cotizacion_revisiones(id) ON DELETE RESTRICT
-- cotizacion_archivos.cotizacion_archivos_revision_id_id_key type=u validated=true deferrable=false: UNIQUE (revision_id, id)
-- cotizacion_archivos.cotizacion_archivos_ruta_storage_check type=c validated=true deferrable=false: CHECK (btrim(ruta_storage) <> ''::text)
-- cotizacion_archivos.cotizacion_archivos_subido_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (subido_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizacion_archivos.cotizacion_archivos_tamano_bytes_check type=c validated=true deferrable=false: CHECK (tamano_bytes >= 1 AND tamano_bytes <= 20971520)
-- cotizacion_conceptos.cotizacion_conceptos_accesorio_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (accesorio_id) REFERENCES catalogo_accesorios(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_cantidad_check type=c validated=true deferrable=false: CHECK (cantidad > 0::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_check type=c validated=true deferrable=false: CHECK (importe_bruto = round(cantidad * precio_unitario_bruto, 2))
-- cotizacion_conceptos.cotizacion_conceptos_check1 type=c validated=true deferrable=false: CHECK (neto = round(importe_bruto / (1::numeric + tasa_iva), 2) AND iva = (importe_bruto - neto))
-- cotizacion_conceptos.cotizacion_conceptos_check2 type=c validated=true deferrable=false: CHECK (round(neto + iva, 2) = importe_bruto)
-- cotizacion_conceptos.cotizacion_conceptos_check3 type=c validated=true deferrable=false: CHECK (motivo_precio_manual IS NULL AND precio_manual_por IS NULL OR btrim(COALESCE(motivo_precio_manual, ''::text)) <> ''::text AND precio_manual_por IS NOT NULL)
-- cotizacion_conceptos.cotizacion_conceptos_check4 type=c validated=true deferrable=false: CHECK (tipo = 'CARROCERIA'::text AND configuracion_id IS NOT NULL AND accesorio_id IS NULL OR tipo <> 'CARROCERIA'::text AND accesorio_id IS NOT NULL AND configuracion_id IS NULL)
-- cotizacion_conceptos.cotizacion_conceptos_configuracion_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (configuracion_id) REFERENCES catalogo_configuraciones(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_descripcion_snapshot_check type=c validated=true deferrable=false: CHECK (btrim(descripcion_snapshot) <> ''::text)
-- cotizacion_conceptos.cotizacion_conceptos_importe_bruto_check type=c validated=true deferrable=false: CHECK (importe_bruto >= 0::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_iva_check type=c validated=true deferrable=false: CHECK (iva >= 0::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_modalidad_check type=c validated=true deferrable=false: CHECK (modalidad = ANY (ARRAY['FIJO'::text, 'PIEZA'::text, 'PIE_LINEAL'::text]))
-- cotizacion_conceptos.cotizacion_conceptos_neto_check type=c validated=true deferrable=false: CHECK (neto >= 0::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- cotizacion_conceptos.cotizacion_conceptos_precio_manual_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (precio_manual_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_precio_unitario_bruto_check type=c validated=true deferrable=false: CHECK (precio_unitario_bruto >= 0::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_revision_id_accesorio_id_key type=u validated=true deferrable=false: UNIQUE (revision_id, accesorio_id)
-- cotizacion_conceptos.cotizacion_conceptos_revision_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (revision_id) REFERENCES cotizacion_revisiones(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_tarifa_accesorio_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (tarifa_accesorio_id) REFERENCES catalogo_tarifas_accesorio(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_tarifa_fabricacion_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (tarifa_fabricacion_id) REFERENCES catalogo_tarifas_fabricacion(id) ON DELETE RESTRICT
-- cotizacion_conceptos.cotizacion_conceptos_tasa_iva_check type=c validated=true deferrable=false: CHECK (tasa_iva >= 0::numeric AND tasa_iva <= 1::numeric)
-- cotizacion_conceptos.cotizacion_conceptos_tipo_check type=c validated=true deferrable=false: CHECK (tipo = ANY (ARRAY['CARROCERIA'::text, 'ACCESORIO'::text, 'CARGO_ESPECIAL'::text]))
-- cotizacion_revisiones.cotizacion_revisiones_check type=c validated=true deferrable=false: CHECK (estado = 'BORRADOR'::text AND emitida_en IS NULL AND vence_en IS NULL OR estado <> 'BORRADOR'::text AND emitida_en IS NOT NULL AND vence_en > emitida_en)
-- cotizacion_revisiones.cotizacion_revisiones_check1 type=c validated=true deferrable=false: CHECK (round(neto + iva, 2) = total_bruto AND total_bruto = subtotal_bruto)
-- cotizacion_revisiones.cotizacion_revisiones_configuracion_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (configuracion_id) REFERENCES catalogo_configuraciones(id) ON DELETE RESTRICT
-- cotizacion_revisiones.cotizacion_revisiones_cotizacion_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (cotizacion_id) REFERENCES cotizaciones(id) ON DELETE RESTRICT
-- cotizacion_revisiones.cotizacion_revisiones_cotizacion_id_id_key type=u validated=true deferrable=false: UNIQUE (cotizacion_id, id)
-- cotizacion_revisiones.cotizacion_revisiones_cotizacion_id_numero_revision_key type=u validated=true deferrable=false: UNIQUE (cotizacion_id, numero_revision)
-- cotizacion_revisiones.cotizacion_revisiones_creada_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (creada_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizacion_revisiones.cotizacion_revisiones_estado_check type=c validated=true deferrable=false: CHECK (estado = ANY (ARRAY['BORRADOR'::text, 'EMITIDA'::text, 'ACEPTADA'::text, 'RECHAZADA'::text, 'CANCELADA'::text, 'SUSTITUIDA'::text]))
-- cotizacion_revisiones.cotizacion_revisiones_iva_check type=c validated=true deferrable=false: CHECK (iva >= 0::numeric)
-- cotizacion_revisiones.cotizacion_revisiones_modelo_catalogo_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (modelo_catalogo_id) REFERENCES catalogo_modelos_vehiculo(id) ON DELETE RESTRICT
-- cotizacion_revisiones.cotizacion_revisiones_neto_check type=c validated=true deferrable=false: CHECK (neto >= 0::numeric)
-- cotizacion_revisiones.cotizacion_revisiones_numero_revision_check type=c validated=true deferrable=false: CHECK (numero_revision > 0)
-- cotizacion_revisiones.cotizacion_revisiones_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- cotizacion_revisiones.cotizacion_revisiones_subtotal_bruto_check type=c validated=true deferrable=false: CHECK (subtotal_bruto >= 0::numeric)
-- cotizacion_revisiones.cotizacion_revisiones_total_bruto_check type=c validated=true deferrable=false: CHECK (total_bruto >= 0::numeric)
-- cotizacion_revisiones.cotizacion_revisiones_version_borrador_check type=c validated=true deferrable=false: CHECK (version_borrador > 0)
-- cotizacion_revisiones.cotizacion_revisiones_vigencia_dias_check type=c validated=true deferrable=false: CHECK (vigencia_dias >= 1 AND vigencia_dias <= 365)
-- cotizaciones.cotizaciones_cancelada_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (cancelada_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizaciones.cotizaciones_check type=c validated=true deferrable=false: CHECK ((cancelada_en IS NULL) = (cancelada_por IS NULL))
-- cotizaciones.cotizaciones_clave_idempotencia_key type=u validated=true deferrable=false: UNIQUE (clave_idempotencia)
-- cotizaciones.cotizaciones_cliente_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT
-- cotizaciones.cotizaciones_creada_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (creada_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- cotizaciones.cotizaciones_folio_key type=u validated=true deferrable=false: UNIQUE (folio)
-- cotizaciones.cotizaciones_motivo_cancelacion_check type=c validated=true deferrable=false: CHECK (motivo_cancelacion IS NULL OR btrim(motivo_cancelacion) <> ''::text)
-- cotizaciones.cotizaciones_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- cotizaciones.cotizaciones_unidad_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (unidad_id) REFERENCES unidades(id) ON DELETE RESTRICT
-- documentos_cortos.documentos_cancelacion_coherente type=c validated=true deferrable=false: CHECK ((cancelado_por IS NULL) = (cancelado_en IS NULL))
-- documentos_cortos.documentos_cortos_cancelado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (cancelado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- documentos_cortos.documentos_cortos_creado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- documentos_cortos.documentos_cortos_estado_trabajo_check type=c validated=true deferrable=false: CHECK (estado_trabajo = ANY (ARRAY['en_construccion'::text, 'finalizado'::text]))
-- documentos_cortos.documentos_cortos_finalizado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (finalizado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- documentos_cortos.documentos_cortos_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- documentos_cortos.documentos_cortos_unidad_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (unidad_id) REFERENCES unidades(id) ON DELETE RESTRICT
-- documentos_cortos.documentos_finalizacion_coherente type=c validated=true deferrable=false: CHECK ((estado_trabajo = 'finalizado'::text) = (finalizado_por IS NOT NULL AND finalizado_en IS NOT NULL))
-- documentos_cortos.documentos_folio_formato type=c validated=true deferrable=false: CHECK (regexp_replace(btrim(folio_fisico), '[[:space:]]+'::text, ''::text, 'g'::text) ~ '^[A-Za-z0-9-]+$'::text)
-- documentos_cortos.documentos_folio_normalizado_no_vacio type=c validated=true deferrable=false: CHECK (folio_fisico_normalizado <> ''::text)
-- ordenes_fabricacion.ordenes_cancelacion_coherente type=c validated=true deferrable=false: CHECK ((cancelado_por IS NULL) = (cancelado_en IS NULL))
-- ordenes_fabricacion.ordenes_fabricacion_cancelado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (cancelado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- ordenes_fabricacion.ordenes_fabricacion_creado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- ordenes_fabricacion.ordenes_fabricacion_documento_corto_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (documento_corto_id) REFERENCES documentos_cortos(id) ON DELETE RESTRICT
-- ordenes_fabricacion.ordenes_fabricacion_documento_corto_id_key type=u validated=true deferrable=false: UNIQUE (documento_corto_id)
-- ordenes_fabricacion.ordenes_fabricacion_especificaciones_borrador_check type=c validated=true deferrable=false: CHECK (jsonb_typeof(especificaciones_borrador) = 'object'::text)
-- ordenes_fabricacion.ordenes_fabricacion_estado_check type=c validated=true deferrable=false: CHECK (estado = ANY (ARRAY['en_construccion'::text, 'finalizado'::text]))
-- ordenes_fabricacion.ordenes_fabricacion_finalizado_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (finalizado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- ordenes_fabricacion.ordenes_fabricacion_folio_digital_key type=u validated=true deferrable=false: UNIQUE (folio_digital)
-- ordenes_fabricacion.ordenes_fabricacion_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- ordenes_fabricacion.ordenes_fabricacion_revision_borrador_check type=c validated=true deferrable=false: CHECK (revision_borrador >= 0)
-- ordenes_fabricacion.ordenes_fechas_estimadas_coherentes type=c validated=true deferrable=false: CHECK (fecha_estimada_inicio IS NULL OR fecha_estimada_entrega IS NULL OR fecha_estimada_entrega >= fecha_estimada_inicio)
-- ordenes_fabricacion.ordenes_fechas_reales_coherentes type=c validated=true deferrable=false: CHECK (fecha_inicio_real IS NULL OR fecha_entrega_real IS NULL OR fecha_entrega_real >= fecha_inicio_real)
-- ordenes_fabricacion.ordenes_finalizacion_coherente type=c validated=true deferrable=false: CHECK ((estado = 'finalizado'::text) = (finalizado_por IS NOT NULL AND finalizado_en IS NOT NULL))
-- unidades.unidades_anio_check type=c validated=true deferrable=false: CHECK (anio IS NULL OR anio >= 1886 AND anio <= 2200)
-- unidades.unidades_cliente_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT
-- unidades.unidades_numero_serie_formato type=c validated=true deferrable=false: CHECK (numero_serie ~ '^[A-Z0-9]+$'::text)
-- unidades.unidades_numero_serie_uq type=u validated=true deferrable=false: UNIQUE (numero_serie)
-- unidades.unidades_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- usuarios.usuarios_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE RESTRICT
-- usuarios.usuarios_nombre_check type=c validated=true deferrable=false: CHECK (btrim(nombre) <> ''::text)
-- usuarios.usuarios_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- usuarios.usuarios_rol_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE RESTRICT
-- versiones_fabricacion.versiones_fabricacion_contexto_snapshot_check type=c validated=true deferrable=false: CHECK (jsonb_typeof(contexto_snapshot) = 'object'::text)
-- versiones_fabricacion.versiones_fabricacion_creada_por_fkey type=f validated=true deferrable=false: FOREIGN KEY (creada_por) REFERENCES usuarios(id) ON DELETE RESTRICT
-- versiones_fabricacion.versiones_fabricacion_especificaciones_check type=c validated=true deferrable=false: CHECK (jsonb_typeof(especificaciones) = 'object'::text)
-- versiones_fabricacion.versiones_fabricacion_numero_version_check type=c validated=true deferrable=false: CHECK (numero_version > 0)
-- versiones_fabricacion.versiones_fabricacion_orden_fabricacion_id_fkey type=f validated=true deferrable=false: FOREIGN KEY (orden_fabricacion_id) REFERENCES ordenes_fabricacion(id) ON DELETE RESTRICT
-- versiones_fabricacion.versiones_fabricacion_pkey type=p validated=true deferrable=false: PRIMARY KEY (id)
-- versiones_fabricacion.versiones_fabricacion_version_esquema_check type=c validated=true deferrable=false: CHECK (version_esquema > 0)
-- versiones_fabricacion.versiones_motivo_excepcional_coherente type=c validated=true deferrable=false: CHECK (es_excepcional AND btrim(COALESCE(motivo_excepcional, ''::text)) <> ''::text OR NOT es_excepcional AND motivo_excepcional IS NULL)
-- versiones_fabricacion.versiones_orden_id_uq type=u validated=true deferrable=false: UNIQUE (orden_fabricacion_id, id)
-- versiones_fabricacion.versiones_orden_numero_uq type=u validated=true deferrable=false: UNIQUE (orden_fabricacion_id, numero_version)

-- INDEX DEFINITIONS
CREATE INDEX auditoria_entidad_registrado_idx ON public.auditoria USING btree (entidad, entidad_id, registrado_en DESC);
CREATE UNIQUE INDEX auditoria_pkey ON public.auditoria USING btree (id);
CREATE INDEX auditoria_usuario_registrado_idx ON public.auditoria USING btree (usuario_id, registrado_en DESC);
CREATE UNIQUE INDEX clientes_pkey ON public.clientes USING btree (id);
CREATE UNIQUE INDEX confirmaciones_fabricacion_pkey ON public.confirmaciones_fabricacion USING btree (orden_fabricacion_id, revision_borrador);
CREATE INDEX confirmaciones_fabricacion_version_idx ON public.confirmaciones_fabricacion USING btree (version_fabricacion_id);
CREATE UNIQUE INDEX cotizacion_aceptaciones_cotizacion_id_id_key ON public.cotizacion_aceptaciones USING btree (cotizacion_id, id);
CREATE UNIQUE INDEX cotizacion_aceptaciones_documento_corto_id_key ON public.cotizacion_aceptaciones USING btree (documento_corto_id);
CREATE UNIQUE INDEX cotizacion_aceptaciones_pkey ON public.cotizacion_aceptaciones USING btree (id);
CREATE UNIQUE INDEX cotizacion_aceptaciones_revision_id_key ON public.cotizacion_aceptaciones USING btree (revision_id);
CREATE UNIQUE INDEX cotizacion_archivos_bucket_privado_ruta_storage_key ON public.cotizacion_archivos USING btree (bucket_privado, ruta_storage);
CREATE UNIQUE INDEX cotizacion_archivos_pkey ON public.cotizacion_archivos USING btree (id);
CREATE UNIQUE INDEX cotizacion_archivos_revision_id_id_key ON public.cotizacion_archivos USING btree (revision_id, id);
CREATE UNIQUE INDEX cotizacion_conceptos_pkey ON public.cotizacion_conceptos USING btree (id);
CREATE UNIQUE INDEX cotizacion_conceptos_revision_id_accesorio_id_key ON public.cotizacion_conceptos USING btree (revision_id, accesorio_id);
CREATE UNIQUE INDEX cotizacion_un_concepto_carroceria_uq ON public.cotizacion_conceptos USING btree (revision_id) WHERE (tipo = 'CARROCERIA'::text);
CREATE INDEX cotizacion_revision_estado_idx ON public.cotizacion_revisiones USING btree (cotizacion_id, numero_revision DESC);
CREATE UNIQUE INDEX cotizacion_revisiones_cotizacion_id_id_key ON public.cotizacion_revisiones USING btree (cotizacion_id, id);
CREATE UNIQUE INDEX cotizacion_revisiones_cotizacion_id_numero_revision_key ON public.cotizacion_revisiones USING btree (cotizacion_id, numero_revision);
CREATE UNIQUE INDEX cotizacion_revisiones_pkey ON public.cotizacion_revisiones USING btree (id);
CREATE UNIQUE INDEX cotizacion_un_borrador_uq ON public.cotizacion_revisiones USING btree (cotizacion_id) WHERE (estado = 'BORRADOR'::text);
CREATE UNIQUE INDEX cotizaciones_clave_idempotencia_key ON public.cotizaciones USING btree (clave_idempotencia);
CREATE UNIQUE INDEX cotizaciones_folio_key ON public.cotizaciones USING btree (folio);
CREATE UNIQUE INDEX cotizaciones_pkey ON public.cotizaciones USING btree (id);
CREATE INDEX cotizaciones_unidad_fecha_idx ON public.cotizaciones USING btree (unidad_id, creada_en DESC);
CREATE INDEX documentos_cortos_estado_trabajo_idx ON public.documentos_cortos USING btree (estado_trabajo);
CREATE UNIQUE INDEX documentos_cortos_pkey ON public.documentos_cortos USING btree (id);
CREATE INDEX documentos_cortos_unidad_id_idx ON public.documentos_cortos USING btree (unidad_id);
CREATE UNIQUE INDEX ordenes_fabricacion_documento_corto_id_key ON public.ordenes_fabricacion USING btree (documento_corto_id);
CREATE UNIQUE INDEX ordenes_fabricacion_folio_digital_key ON public.ordenes_fabricacion USING btree (folio_digital);
CREATE UNIQUE INDEX ordenes_fabricacion_pkey ON public.ordenes_fabricacion USING btree (id);
CREATE INDEX unidades_cliente_id_idx ON public.unidades USING btree (cliente_id);
CREATE UNIQUE INDEX unidades_numero_serie_uq ON public.unidades USING btree (numero_serie);
CREATE UNIQUE INDEX unidades_pkey ON public.unidades USING btree (id);
CREATE UNIQUE INDEX usuarios_pkey ON public.usuarios USING btree (id);
CREATE INDEX usuarios_rol_id_idx ON public.usuarios USING btree (rol_id);
CREATE INDEX versiones_fabricacion_orden_id_idx ON public.versiones_fabricacion USING btree (orden_fabricacion_id);
CREATE UNIQUE INDEX versiones_fabricacion_pkey ON public.versiones_fabricacion USING btree (id);
CREATE INDEX versiones_fabricacion_resumen_diario_idx ON public.versiones_fabricacion USING btree (creada_en, orden_fabricacion_id, numero_version) WHERE (numero_version >= 2);
CREATE UNIQUE INDEX versiones_fabricacion_revision_uq ON public.versiones_fabricacion USING btree (orden_fabricacion_id, revision_borrador) WHERE (revision_borrador IS NOT NULL);
CREATE UNIQUE INDEX versiones_orden_id_uq ON public.versiones_fabricacion USING btree (orden_fabricacion_id, id);
CREATE UNIQUE INDEX versiones_orden_numero_uq ON public.versiones_fabricacion USING btree (orden_fabricacion_id, numero_version);

-- TRIGGER DEFINITIONS
-- TABLE public.auditoria; FUNCTION notificar_evento_auditado(); ENABLED=O
CREATE TRIGGER auditoria_generar_notificacion AFTER INSERT ON auditoria FOR EACH ROW WHEN (current_setting('app.suprimir_notificaciones'::text, true) IS DISTINCT FROM 'true'::text AND (COALESCE(new.entidad, ''::text) <> ALL (ARRAY['public.catalogo_familias_vehiculo'::text, 'public.catalogo_modelos_vehiculo'::text, 'public.catalogo_tipos_carroceria'::text, 'public.catalogo_configuraciones'::text, 'public.catalogo_tarifas_fabricacion'::text, 'public.catalogo_reglas_modelo'::text, 'public.catalogo_accesorios'::text, 'public.catalogo_configuracion_accesorios'::text, 'public.catalogo_tarifas_accesorio'::text, 'public.cotizaciones'::text, 'public.cotizacion_revisiones'::text, 'public.cotizacion_conceptos'::text, 'public.cotizacion_archivos'::text, 'public.cotizacion_aceptaciones'::text]))) EXECUTE FUNCTION notificar_evento_auditado();
-- TABLE public.auditoria; FUNCTION proteger_auditoria_append_only(); ENABLED=O
CREATE TRIGGER auditoria_no_update_delete BEFORE DELETE OR UPDATE ON auditoria FOR EACH ROW EXECUTE FUNCTION proteger_auditoria_append_only();
-- TABLE public.clientes; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER clientes_auditoria AFTER INSERT OR DELETE OR UPDATE ON clientes FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.clientes; FUNCTION proteger_borrado_historico(); ENABLED=O
CREATE TRIGGER clientes_no_delete BEFORE DELETE ON clientes FOR EACH ROW EXECUTE FUNCTION proteger_borrado_historico();
-- TABLE public.confirmaciones_fabricacion; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER confirmaciones_fabricacion_auditoria AFTER INSERT OR DELETE OR UPDATE ON confirmaciones_fabricacion FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.confirmaciones_fabricacion; FUNCTION bloquear_cambios_confirmacion_fabricacion(); ENABLED=O
CREATE TRIGGER confirmaciones_fabricacion_inmutables BEFORE DELETE OR UPDATE ON confirmaciones_fabricacion FOR EACH ROW EXECUTE FUNCTION bloquear_cambios_confirmacion_fabricacion();
-- TABLE public.cotizacion_aceptaciones; FUNCTION proteger_tarifas_catalogo_append_only(); ENABLED=O
CREATE TRIGGER aceptacion_sin_truncate BEFORE TRUNCATE ON cotizacion_aceptaciones FOR EACH STATEMENT EXECUTE FUNCTION proteger_tarifas_catalogo_append_only();
-- TABLE public.cotizacion_aceptaciones; FUNCTION cotizaciones_proteger_aceptacion(); ENABLED=O
CREATE TRIGGER cotizacion_aceptacion_append_only BEFORE DELETE OR UPDATE ON cotizacion_aceptaciones FOR EACH ROW EXECUTE FUNCTION cotizaciones_proteger_aceptacion();
-- TABLE public.cotizacion_aceptaciones; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER cotizacion_aceptaciones_auditoria AFTER INSERT OR DELETE OR UPDATE ON cotizacion_aceptaciones FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.cotizacion_archivos; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER cotizacion_archivos_auditoria AFTER INSERT OR DELETE OR UPDATE ON cotizacion_archivos FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.cotizacion_conceptos; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER cotizacion_conceptos_auditoria AFTER INSERT OR DELETE OR UPDATE ON cotizacion_conceptos FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.cotizacion_conceptos; FUNCTION cotizaciones_proteger_conceptos(); ENABLED=O
CREATE TRIGGER cotizacion_conceptos_proteger BEFORE INSERT OR DELETE OR UPDATE ON cotizacion_conceptos FOR EACH ROW EXECUTE FUNCTION cotizaciones_proteger_conceptos();
-- TABLE public.cotizacion_revisiones; FUNCTION cotizaciones_proteger_revision(); ENABLED=O
CREATE TRIGGER cotizacion_revision_proteger BEFORE DELETE OR UPDATE ON cotizacion_revisiones FOR EACH ROW EXECUTE FUNCTION cotizaciones_proteger_revision();
-- TABLE public.cotizacion_revisiones; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER cotizacion_revisiones_auditoria AFTER INSERT OR DELETE OR UPDATE ON cotizacion_revisiones FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.cotizaciones; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER cotizaciones_auditoria AFTER INSERT OR DELETE OR UPDATE ON cotizaciones FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.documentos_cortos; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER documentos_cortos_auditoria AFTER INSERT OR DELETE OR UPDATE ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.documentos_cortos; FUNCTION validar_cierre_hoja_fabricacion_pendiente(); ENABLED=O
CREATE TRIGGER documentos_cortos_fabricacion_cierre_gate BEFORE UPDATE OF estado_trabajo ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION validar_cierre_hoja_fabricacion_pendiente();
-- TABLE public.documentos_cortos; FUNCTION bloquear_truncate_historial_hoja_corta(); ENABLED=O
CREATE TRIGGER documentos_cortos_truncate_proteger BEFORE TRUNCATE ON documentos_cortos FOR EACH STATEMENT EXECUTE FUNCTION bloquear_truncate_historial_hoja_corta();
-- TABLE public.documentos_cortos; FUNCTION proteger_unidad_con_orden_fabricacion(); ENABLED=O
CREATE TRIGGER documentos_cortos_unidad_orden_fabricacion BEFORE UPDATE OF unidad_id ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION proteger_unidad_con_orden_fabricacion();
-- TABLE public.documentos_cortos; FUNCTION validar_estado_trabajo(); ENABLED=O
CREATE TRIGGER documentos_estado_trabajo_validar BEFORE INSERT OR UPDATE ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION validar_estado_trabajo();
-- TABLE public.documentos_cortos; FUNCTION reservar_folio_fisico_documento(); ENABLED=O
CREATE TRIGGER documentos_folio_corregido_reservar AFTER UPDATE OF folio_fisico ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION reservar_folio_fisico_documento();
-- TABLE public.documentos_cortos; FUNCTION reservar_folio_fisico_documento(); ENABLED=O
CREATE TRIGGER documentos_folio_reserva_inicial AFTER INSERT ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION reservar_folio_fisico_documento();
-- TABLE public.documentos_cortos; FUNCTION proteger_borrado_historico(); ENABLED=O
CREATE TRIGGER documentos_no_delete BEFORE DELETE ON documentos_cortos FOR EACH ROW EXECUTE FUNCTION proteger_borrado_historico();
-- TABLE public.ordenes_fabricacion; FUNCTION proteger_orden_documento(); ENABLED=O
CREATE TRIGGER orden_documento_inmutable BEFORE UPDATE OF documento_corto_id ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION proteger_orden_documento();
-- TABLE public.ordenes_fabricacion; FUNCTION validar_estado_trabajo(); ENABLED=O
CREATE TRIGGER ordenes_estado_validar BEFORE INSERT OR UPDATE ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION validar_estado_trabajo();
-- TABLE public.ordenes_fabricacion; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER ordenes_fabricacion_auditoria AFTER INSERT OR DELETE OR UPDATE ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.ordenes_fabricacion; FUNCTION validar_motivo_cancelacion_orden(); ENABLED=O
CREATE TRIGGER ordenes_fabricacion_cancelacion_motivo BEFORE UPDATE ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION validar_motivo_cancelacion_orden();
-- TABLE public.ordenes_fabricacion; FUNCTION validar_orden_servicio_fabricacion(); ENABLED=O
CREATE TRIGGER ordenes_fabricacion_servicio_validar BEFORE INSERT OR UPDATE ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION validar_orden_servicio_fabricacion();
-- TABLE public.ordenes_fabricacion; FUNCTION proteger_borrado_historico(); ENABLED=O
CREATE TRIGGER ordenes_no_delete BEFORE DELETE ON ordenes_fabricacion FOR EACH ROW EXECUTE FUNCTION proteger_borrado_historico();
-- TABLE public.unidades; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER unidades_auditoria AFTER INSERT OR DELETE OR UPDATE ON unidades FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.unidades; FUNCTION proteger_borrado_historico(); ENABLED=O
CREATE TRIGGER unidades_no_delete BEFORE DELETE ON unidades FOR EACH ROW EXECUTE FUNCTION proteger_borrado_historico();
-- TABLE public.usuarios; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER usuarios_auditoria AFTER INSERT OR DELETE OR UPDATE ON usuarios FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.usuarios; FUNCTION validar_designacion_reporte_diario(); ENABLED=O
CREATE TRIGGER usuarios_destinatario_reporte_validar BEFORE INSERT OR UPDATE OF rol_id, activo, recibe_reporte_diario ON usuarios FOR EACH ROW EXECUTE FUNCTION validar_designacion_reporte_diario();
-- TABLE public.usuarios; FUNCTION proteger_borrado_historico(); ENABLED=O
CREATE TRIGGER usuarios_no_delete BEFORE DELETE ON usuarios FOR EACH ROW EXECUTE FUNCTION proteger_borrado_historico();
-- TABLE public.versiones_fabricacion; FUNCTION registrar_auditoria(); ENABLED=O
CREATE TRIGGER versiones_fabricacion_auditoria AFTER INSERT OR DELETE OR UPDATE ON versiones_fabricacion FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
-- TABLE public.versiones_fabricacion; FUNCTION proteger_version_fabricacion(); ENABLED=O
CREATE TRIGGER versiones_fabricacion_inmutables BEFORE DELETE OR UPDATE ON versiones_fabricacion FOR EACH ROW EXECUTE FUNCTION proteger_version_fabricacion();

-- AFFECTED AND SIDE-EFFECT FUNCTIONS
-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cancelar_orden_fabricacion(p_orden uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.confirmar_version_fabricacion(p_orden uuid, p_revision bigint, p_archivos uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_aceptar(p_revision_id uuid, p_archivo_id uuid DEFAULT NULL::uuid, p_nombre_aceptante text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_archivo_registrar(p_revision_id uuid, p_bucket text, p_ruta text, p_mime text, p_bytes bigint, p_nombre text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid; v_id uuid; v_quote_id uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','aceptar');
  IF p_mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp') OR p_bytes NOT BETWEEN 1 AND 20971520 OR btrim(coalesce(p_bucket,''))='' OR btrim(coalesce(p_ruta,''))='' OR btrim(coalesce(p_nombre,''))='' THEN RAISE EXCEPTION 'Archivo inválido'; END IF;
  SELECT cotizacion_id INTO v_quote_id FROM public.cotizacion_revisiones WHERE id=p_revision_id;
  PERFORM 1 FROM public.cotizaciones WHERE id=v_quote_id AND cancelada_en IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.cotizacion_revisiones r WHERE r.id=p_revision_id AND r.estado='EMITIDA' AND r.vence_en>clock_timestamp()) THEN RAISE EXCEPTION 'La revisión no admite comprobantes'; END IF;
  INSERT INTO public.cotizacion_archivos(revision_id,bucket_privado,ruta_storage,mime_type,tamano_bytes,nombre_original,subido_por) VALUES(p_revision_id,p_bucket,p_ruta,p_mime,p_bytes,p_nombre,v_actor) RETURNING id INTO v_id;
  RETURN v_id;
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_cancelar(p_cotizacion_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_actor uuid;
BEGIN
  v_actor:=public.cotizaciones_actor_exigir('cotizaciones','cancelar');
  IF btrim(coalesce(p_motivo,''))='' THEN RAISE EXCEPTION 'La cancelación requiere motivo'; END IF;
  UPDATE public.cotizaciones SET cancelada_en=now(),cancelada_por=v_actor,motivo_cancelacion=btrim(p_motivo)
  WHERE id=p_cotizacion_id AND cancelada_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotización inexistente o ya cancelada'; END IF;
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_crear(p_unidad_id uuid, p_cliente_id uuid, p_modelo_id uuid, p_configuracion_id uuid, p_vigencia_dias integer, p_clave_idempotencia uuid)
 RETURNS TABLE(cotizacion_id uuid, revision_id uuid, folio_formateado text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_emitir(p_revision_id uuid, p_version_esperada integer)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_guardar_borrador(p_revision_id uuid, p_version_esperada integer, p_observaciones text, p_accesorios jsonb DEFAULT '[]'::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  SELECT c.* INTO v_cfg FROM public.catalogo_configuraciones c WHERE c.id=v_rev.configuracion_id AND c.activo;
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_nueva_revision(p_cotizacion_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizacion_rechazar(p_revision_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.cotizaciones_actor_exigir(p_modulo text, p_operacion text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=false; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL=null
CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_aceptacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN RAISE EXCEPTION 'Las aceptaciones son históricas e inmutables'; END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=false; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL=null
CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_conceptos()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=false; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL=null
CREATE OR REPLACE FUNCTION public.cotizaciones_proteger_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.finalizar_orden_fabricacion(p_orden uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.notificar_evento_auditado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  notice_id uuid;
  actor_name text;
  action_label text;
BEGIN
  SELECT u.nombre INTO actor_name FROM public.usuarios u WHERE u.id = NEW.usuario_id;
  IF NEW.tipo_actor = 'sistema' THEN
    actor_name := 'El sistema';
  ELSE
    actor_name := coalesce(actor_name, 'Un trabajador');
  END IF;
  action_label := CASE NEW.operacion
    WHEN 'INSERT' THEN 'registró'
    WHEN 'UPDATE' THEN 'actualizó'
    WHEN 'CANCEL' THEN 'canceló'
    WHEN 'DELETE' THEN 'eliminó'
  END;

  INSERT INTO public.notificaciones (auditoria_id, titulo, mensaje)
  VALUES (
    NEW.id,
    'Cambio en ' || split_part(NEW.entidad, '.', 2),
    actor_name || ' ' || action_label || ' información en ' || split_part(NEW.entidad, '.', 2)
  ) RETURNING id INTO notice_id;

  INSERT INTO public.notificacion_usuarios (notificacion_id, usuario_id)
  SELECT notice_id, u.id FROM public.usuarios u WHERE u.activo;
  RETURN NEW;
END;
$function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.registrar_auditoria()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  old_row jsonb;
  new_row jsonb;
  row_id text;
  actor_kind text;
  actor_user uuid;
  correlation text;
  action_name text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_row := to_jsonb(OLD) - ARRAY['password', 'access_token', 'refresh_token', 'token', 'secret'];
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_row := to_jsonb(NEW) - ARRAY['password', 'access_token', 'refresh_token', 'token', 'secret'];
  END IF;

  row_id := COALESCE(new_row ->> 'id', old_row ->> 'id');
  IF row_id IS NULL THEN
    row_id := concat_ws(':', COALESCE(new_row ->> 'rol_id', old_row ->> 'rol_id'),
      COALESCE(new_row ->> 'permiso_id', old_row ->> 'permiso_id'));
  END IF;

  SELECT ctx.tipo_actor, ctx.usuario_id
    INTO actor_kind, actor_user
    FROM public.validar_contexto_actor() AS ctx;
  correlation := nullif(current_setting('app.correlation_id', true), '');
  action_name := TG_OP;
  IF TG_OP = 'UPDATE' AND (
    (old_row ->> 'cancelado_en' IS DISTINCT FROM new_row ->> 'cancelado_en'
      AND new_row ->> 'cancelado_en' IS NOT NULL)
  ) THEN
    action_name := 'CANCEL';
  END IF;

  INSERT INTO public.auditoria (
    tipo_actor, usuario_id, operacion, entidad, entidad_id,
    valores_anteriores, valores_nuevos, correlacion_id
  ) VALUES (
    actor_kind, actor_user, action_name, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME,
    row_id, old_row, new_row, correlation::uuid
  );

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=s; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.snapshot_contexto_orden_fabricacion(p_orden uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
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
$function$
;

-- OWNER=postgres; SECURITY_DEFINER=true; VOLATILITY=v; CONFIG=["search_path=pg_catalog, public"]; ACL={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.validar_contexto_actor()
 RETURNS TABLE(tipo_actor text, usuario_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  actor_type text;
  actor_text text;
  actor_uuid uuid;
BEGIN
  actor_type := nullif(current_setting('app.actor_tipo', true), '');
  actor_text := nullif(current_setting('app.actor_id', true), '');

  IF actor_type = 'usuario' THEN
    IF actor_text IS NULL THEN
      RAISE EXCEPTION 'Falta el actor autenticado para la operación';
    END IF;
    BEGIN
      actor_uuid := actor_text::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'El contexto del actor contiene un UUID inválido';
    END;
    IF NOT EXISTS (
      SELECT 1 FROM public.usuarios u WHERE u.id = actor_uuid
    ) THEN
      RAISE EXCEPTION 'El actor no existe en el perfil de aplicación';
    END IF;
    RETURN QUERY SELECT 'usuario'::text, actor_uuid;
  ELSIF actor_type = 'sistema' THEN
    IF actor_text IS NOT NULL THEN
      RAISE EXCEPTION 'Una operación del sistema no debe atribuirse a un usuario';
    END IF;
    RETURN QUERY SELECT 'sistema'::text, NULL::uuid;
  ELSE
    RAISE EXCEPTION 'Falta un contexto de actor válido para auditar la operación';
  END IF;
END;
$function$
;


-- RLS POLICIES
