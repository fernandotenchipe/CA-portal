# Fase 8.8.3.3 — Diseño del resumen diario de fabricación

**Estado:** plantilla y vistas previas sintéticas implementadas para revisión. Sin proveedor, destinatarios, envío ni programación.

## Plantilla

El generador reutiliza `buildFabricationDailyDigest`, `compareConfirmedFabricationVersions` y los snapshots confirmados. El correo agrupa cada Orden de Fabricación y sus versiones cronológicamente. Incluye folios de fabricación y Hoja de Trabajo, serie, tipo de carrocería, versión anterior/nueva, fecha local de confirmación, responsable y descripciones legibles de los cambios.

La plantilla usa la paleta existente del portal (navy `#102a3a`, azul `#2476a6`, naranja `#e88643`), tablas HTML con estilos en línea, ancho de lectura de 640 px y una regla adaptable para pantallas menores a 600 px. Las filas de cambio distinguen agregado (verde), retirado (rojo) y modificado (ámbar). No usa imágenes remotas, JavaScript, flexbox ni CSS grid.

La versión de texto plano se genera con el mismo orden, conteos y reglas de privacidad. `createFabricationDailyEmailContent` retorna `null` si no hay modificaciones; el worker existente ya corta los días sin cambios antes de abrir un intento.

## Privacidad del correo

- No consulta ni presenta nombre, teléfono, correo ni otros datos del cliente.
- Observaciones e instrucciones especiales se indican como modificadas, sin reproducir el contenido.
- Los archivos se describen como adjuntos técnicos agregados, retirados o actualizados; se omiten nombres, IDs y rutas.
- Los valores de especificaciones se presentan solo para dimensiones, tipo de carrocería y componentes conocidos. Las claves o valores desconocidos se sustituyen por una descripción genérica.
- Fechas, conteos, folios, serie y nombre de quien confirmó se escapan antes de insertarse en HTML.

El mensaje invita a consultar el historial completo dentro de CA-portal, pero todavía no contiene un enlace profundo. El contrato no aporta una URL base pública ni una ruta del portal que pueda construirse sin inventar un destino. Antes de configurar el proveedor habrá que confirmar la URL del portal y cómo autenticar a cada destinatario.

## Ejemplos

Los archivos se generan desde fixtures sintéticos con:

```powershell
cd backend
npm run build
node scripts/generate-fabrication-digest-examples.mjs
```

El resultado está en [`fase-8-8-3-3-ejemplos-correo`](fase-8-8-3-3-ejemplos-correo/README.md). Abra los HTML directamente en un navegador. Los TXT permiten revisar el cuerpo alternativo. `04-dia-sin-modificaciones.html` es una página de verificación, no un correo.

## Validación y límites

Se ejecutaron las pruebas automatizadas del backend y frontend, los typechecks, ESLint dirigido y el build. La comprobación de correo es estructural y con fixtures; no se enviaron mensajes ni se validó renderizado en cuentas reales de Outlook o Gmail. Antes de activar correos conviene revisar el resultado en esos clientes y en móvil, definir destinatarios, fecha de elegibilidad y enlace al portal.
