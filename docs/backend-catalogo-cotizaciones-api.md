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

- `GET /api/cotizaciones?q=&estado=&limit=&offset=`: historial y filtros.
- `POST /api/cotizaciones`: crea con unidad, cliente, modelo, configuración, vigencia y clave de idempotencia UUID.
- `GET /api/cotizaciones/{id}`: detalle, conceptos y revisiones.
- `PATCH /api/cotizaciones/{id}/revisiones/{revisionId}/borrador`: actualización optimista con `version_borrador`, observaciones y accesorios opcionales. Los obligatorios aplicables se resuelven en PostgreSQL.
- `POST /api/cotizaciones/{id}/revisiones`: nueva revisión de una cotización emitida.
- `POST /api/cotizaciones/{id}/revisiones/{revisionId}/emitir`: emite con versión esperada.
- `POST .../aceptar`: aceptación opcionalmente con `archivo_id` previamente gestionado por una integración autorizada; en esta fase se registra sin comprobante y no se toca Storage.
- `POST .../rechazar` y `/api/cotizaciones/{id}/cancelar`: requieren motivo.

El endpoint de creación impide unidades/clientes y selecciones de catálogo identificadas como QA. Las vistas también excluyen folios asociados a unidades `QAF973...` y clientes de QA.

## Seguridad y auditoría

El middleware limita catálogo/cotizaciones a perfiles Administración o Ventas y confirma el permiso específico. Ventas tiene consultas y operaciones comerciales; las mutaciones del catálogo se reservan a Administración. Las escrituras de backend establecen `app.actor_tipo` y `app.actor_id` antes de invocar DML/RPC auditado. Las revisiones emitidas y los precios permanecen protegidos por las reglas PostgreSQL instaladas.
