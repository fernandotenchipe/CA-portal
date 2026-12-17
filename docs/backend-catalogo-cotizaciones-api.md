# Catálogo y cotizaciones: API

El backend valida el permiso de cada ruta y ejecuta escrituras comerciales dentro de transacciones con actor autenticado. El navegador no accede directamente a PostgreSQL ni a tablas Supabase.

## Catálogo

- `GET /api/catalogo`: familias, modelos, tipos de carrocería, configuraciones, catálogo y asignaciones de accesorios, reglas técnicas y tarifa vigente. Los registros sintéticos QA se excluyen. `?incluir_inactivos=1` está reservado a Administración; Ventas solo recibe registros activos.
- `GET /api/catalogo/historial-precios`: historial comercial de tarifas, sin registros QA.
- `POST /api/catalogo/familias`, `/modelos`, `/tipos-carroceria`, `/configuraciones`, `/reglas-modelo`, `/accesorios`: Administración, `catalogo.administrar`.
- `POST /api/catalogo/configuraciones/{id}/accesorios`: Administración, `catalogo.administrar`.
- `PATCH /api/catalogo/configuraciones/{id}/estado`: Administración, `catalogo.administrar`.
- `PATCH /api/catalogo/familias/{id}`, `/modelos/{id}`, `/tipos-carroceria/{id}`, `/accesorios/{id}` y `/asignaciones-accesorios/{id}`: Administración, `catalogo.administrar`. La base de datos continúa aplicando sus protecciones de historial y relaciones.
- `PATCH /api/catalogo/{familias|modelos|tipos-carroceria|accesorios|asignaciones-accesorios}/{id}/estado`: Administración, `catalogo.administrar`.
- `POST /api/catalogo/tarifas-fabricacion` y `/tarifas-accesorios`: Administración, `catalogo.tarifas_modificar`. Cada tarifa nueva conserva la anterior y requiere motivo.
- Las reglas técnicas y las tarifas son append-only; una corrección agrega una nueva regla o tarifa vigente, y el historial existente permanece inmutable.
- La geometría de configuraciones es inmutable en el esquema existente; se registra una configuración corregida y se desactiva la anterior. Su estado sí puede cambiarse.

Los montos son brutos e incluyen IVA de acuerdo con la tasa capturada por Administración. No se precargan importes ni tasas fiscales comerciales.

## Cotizaciones

- `GET /api/cotizaciones?q=&estado=&limit=&offset=`: historial y filtros; unidad y cliente maestro pueden faltar. Se muestran los datos comerciales de destinatario guardados en el snapshot de la revisión.
- `POST /api/cotizaciones`: crea una cotización con destinatario comercial obligatorio y campos opcionales `unidad_id`, `cliente_id`, `modelo_catalogo_id` + `configuracion_id`, `destinatario_telefono`, `destinatario_correo`, `destinatario_empresa` y `cotizacion_origen_id`; también requiere `vigencia_dias` y `clave_idempotencia` UUID. Si se omite el nombre del destinatario y se proporciona un cliente maestro, el backend usa su nombre actual solo como compatibilidad con el contrato anterior y la base lo congela en el snapshot.
- `GET /api/cotizaciones/{id}`: detalle comercial, revisiones, conceptos (incluidos importes/IVA), relaciones y aceptaciones. Cada revisión incluye sus snapshots históricos de destinatario y vehículo para generar documentos sin leer datos maestros actuales. Ruta restringida a `cotizaciones.consultar`.
- `GET /api/documentos-cortos/{id}/cotizaciones`: devuelve cotizaciones/aceptaciones vinculadas y cotizaciones compatibles todavía elegibles para asociarse a esa Hoja. Incluye total comercial únicamente bajo `cotizaciones.consultar`; la respuesta indica si la Orden abierta/cerrada permite el vínculo y el motivo cuando está bloqueado.
- `GET /api/unidades/{id}/historial-comercial?limit=&offset=`: historial completo de cotizaciones relacionadas directamente con la unidad o mediante aceptaciones vinculadas a sus Hojas. Incluye estados cancelados y revisiones/conceptos comerciales; excluye los registros QA con las convenciones ordinarias. Requiere `cotizaciones.consultar`, no basta el permiso de consulta del directorio.
- `PATCH /api/cotizaciones/{id}/revisiones/{revisionId}/borrador`: actualización optimista con `version_borrador`, `observaciones`, `accesorios` y/o `trabajos`. Los trabajos manuales aceptan `tipo` (`REPARACION`, `MODIFICACION`, `INSTALACION`), `descripcion`, `cantidad`, `modalidad` (`FIJO`, `PIEZA`, `PIE_LINEAL`), `precio_unitario_capturado`, `modo_captura_precio` (`INCLUYE_IVA` o `MAS_IVA`), `tasa_iva`, `motivo` y los campos de alcance `accion_alcance`, `concepto_referencia_id` y `motivo_ajuste`. Los montos contables se calculan y redondean en PostgreSQL; no enviar importes netos calculados como fuente de verdad.
- `POST /api/cotizaciones/{id}/revisiones`: nueva revisión de una cotización emitida.
- `POST /api/cotizaciones/{id}/revisiones/{revisionId}/emitir`: invoca `cotizacion_emitir_flexible` con `version_borrador` esperada y validaciones técnicas actuales.
- `POST /api/cotizaciones/{id}/revisiones/{revisionId}/aceptar`: conserva `cotizacion_aceptar`; el cuerpo puede incluir opcionalmente `archivo_id`, `nombre_aceptante` y `documento_corto_id`. Si se proporciona la Hoja, aceptación y vínculo se ejecutan en la misma transacción del backend.
- `GET /api/cotizaciones/hojas-elegibles?q=&unidad_id=&limit=&offset=`: hojas de ingreso abiertas y no canceladas. Un filtro de unidad permite limitar las opciones cuando ya se identificó el vehículo.
- `POST /api/cotizaciones/{id}/vincular-hoja`: cuerpo `{ "documento_corto_id": "<uuid>" }`; vincula una cotización aún no aceptada a una hoja y utiliza la RPC `cotizacion_vincular_hoja`.
- `POST /api/cotizaciones/aceptaciones/{aceptacionId}/vincular-hoja`: mismo cuerpo; vincula posteriormente una aceptación sin hoja mediante `cotizacion_aceptacion_vincular_hoja`.
- `POST .../rechazar` y `/api/cotizaciones/{id}/cancelar`: requieren motivo.

### Reglas de persistencia y conexiones con fabricación

- La cotización conserva un cliente maestro opcional y un vehículo opcional, independientes del destinatario comercial. Los datos del destinatario se congelan por revisión; no crean automáticamente clientes maestros.
- Una cotización complementaria indica su cotización origen aceptada mediante `cotizacion_origen_id`. PostgreSQL conserva la relación y valida que no genere ciclos ni cruce vehículos.
- Cada concepto posee identidad propia. Ajustes, retiros y reemplazos referencian el concepto de origen; PostgreSQL controla cantidades autorizadas y calcula el impacto del alcance y del importe sin reescribir la cotización aceptada.
- `MAS_IVA` interpreta `precio_unitario_capturado` como base antes de IVA; `INCLUYE_IVA` lo interpreta como importe unitario bruto. Se guardan modalidad e importe capturado, mientras `precio_unitario_bruto`, neto, IVA e impactos son los valores monetarios canónicos. La base aplica redondeo decimal a dos posiciones.
- El vínculo a Hoja de Ingreso puede establecerse antes o después de la aceptación. Las relaciones se validan por vehículo; varios aceptados pueden vincularse a una misma hoja. Si ya hay una Orden de Fabricación, vincular un adicional abierto incrementa su revisión de borrador para que el próximo snapshot incorpore el alcance actualizado.
- `confirmar_version_fabricacion` congela trabajos autorizados y retirados mediante los snapshots SQL de fabricación. El resumen devuelto a Fabricación contiene alcance y cantidades, no precios, IVA ni importes. Las rutas comerciales permanecen separadas y requieren permisos de Cotizaciones.
- Un vínculo comercial nuevo se rechaza si la Orden correspondiente está finalizada o cancelada. Una nueva intervención usa otra Hoja de Ingreso para el mismo registro maestro de unidad.

Los filtros ordinarios excluyen registros de QA con las convenciones existentes; Administración con permiso de administración de catálogo puede incluirlos. Las reglas técnicas se validan al emitir; mientras el vehículo no se conozca, las comprobaciones que dependan de marca/modelo/año quedan necesariamente pendientes hasta asignar unidad y completar la revisión.

## Seguridad y auditoría

El middleware limita catálogo/cotizaciones a perfiles Administración o Ventas y confirma el permiso específico. Ventas tiene consultas y operaciones comerciales; las mutaciones del catálogo se reservan a Administración. Las escrituras de backend establecen `app.actor_tipo` y `app.actor_id` antes de invocar DML/RPC auditado. Las revisiones emitidas y los precios permanecen protegidos por las reglas PostgreSQL instaladas.
