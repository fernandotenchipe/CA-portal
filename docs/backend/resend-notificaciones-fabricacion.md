# Resend para resúmenes diarios de fabricación

El adaptador `ResendFabricationMailTransport` implementa el contrato `FabricationMailTransport`. No registra rutas ni programa tareas. El worker continúa siendo invocable por un coordinador externo; no se activó ningún scheduler.

## Configuración del backend

Se reutilizan las variables existentes en `backend/.env.example`; no se incorpora ninguna variable nueva:

| Variable | Uso |
| --- | --- |
| `FABRICATION_DAILY_NOTIFICATIONS_ENABLED` | `false` por defecto. Debe permanecer así hasta la autorización operativa. |
| `FABRICATION_DAILY_SIMULATE_ONLY` | `true` por defecto. En simulación no se crea transporte Resend ni se reserva un lote. |
| `FABRICATION_DAILY_PROVIDER` | `none` por defecto; para Resend, `resend`. |
| `FABRICATION_DAILY_PROVIDER_API_KEY` | API Key privada del backend. Nunca colocarla en el frontend, `NEXT_PUBLIC_*`, logs o repositorio. |
| `FABRICATION_DAILY_FROM` | Remitente en un dominio verificado. |
| `FABRICATION_DAILY_TO` | Direcciones separadas por comas; máximo 50, duplicados se eliminan. Se entrega una dirección en `to` y el resto en `bcc`. |
| `FABRICATION_DAILY_ELIGIBLE_SINCE` | Inicio explícito de elegibilidad, requerido por el worker para reservar lotes. |
| `FABRICATION_DAILY_LOCAL_TIME` | `19:00`; configuración distinta se rechaza. |
| `FABRICATION_DAILY_TIME_ZONE` | `America/Monterrey`; configuración distinta se rechaza. |
| `FABRICATION_DAILY_MAX_ATTEMPTS`, `FABRICATION_DAILY_RETRY_BASE_SECONDS`, `FABRICATION_DAILY_RETRY_MAX_SECONDS`, `FABRICATION_DAILY_LEASE_SECONDS` | Política acotada de reintentos y reserva ya existente. |

El envío permanece deshabilitado con `enabled=false`, `simulateOnly=true`, proveedor `none`, elegibilidad vacía y credencial vacía. Aunque la configuración habilitara el envío, este cambio no inicia el worker ni configura una tarea.

## Dominio remitente

1. En el panel de Resend, agregar un dominio propio que controle la organización. Para aislar correo transaccional, conviene usar un subdominio dedicado; el nombre concreto debe decidirlo el propietario.
2. Publicar exactamente los registros DNS que muestre Resend para ese dominio (autenticación DKIM y SPF y los registros de retorno que indique el panel). No copiar valores de ejemplos ni inventar registros.
3. Configurar DMARC conforme a la política aprobada por quien administra el dominio. Verificar el dominio en Resend y confirmar que el remitente `FABRICATION_DAILY_FROM` pertenece al dominio verificado.
4. Validar recepción interna antes de considerar cualquier habilitación. El dominio y DNS no se configuraron durante esta tarea.

Resend recomienda verificar un subdominio de envío y exige un dominio verificado para enviar desde él. [Agregar un dominio](https://resend.com/docs/add-a-domain), [dominios verificados](https://resend.com/docs/dashboard/domains/introduction).

## API Key de mínimo privilegio

Crear una API Key en el panel de Resend con permiso de envío (`Sending access`) y restringirla al dominio remitente. Guardarla una sola vez en el gestor privado de secretos del entorno backend y entregar el valor únicamente al proceso backend. No compartirla por tickets, documentación ni terminales registrados. La clave se puede revocar/rotar desde el panel.

La API de envío utiliza `Authorization: Bearer ...`. Resend permite permiso solo de envío y restricción opcional al dominio remitente. [Crear una API Key](https://resend.com/docs/create-an-api-key), [administrar claves](https://resend.com/docs/dashboard/api-keys/introduction).

## Idempotencia y recuperación

- El `Idempotency-Key` procede de la clave estable del lote del ledger y se conserva intacto en cada intento del mismo envío lógico. El adaptador no crea una clave por reintento.
- Resend conserva la protección de idempotencia durante 24 horas. Si expira esa ventana, no se reenvía automáticamente un intento incierto: el ledger ya marca `resultado_incierto`, y el worker detiene la ejecución para conciliación manual. No se amplía ni modifica la conciliación en esta fase.
- Un conflicto concurrente HTTP 409, un timeout, un error de red, un 5xx o una respuesta 2xx sin identificador de mensaje se tratan como inciertos. Nunca se traducen a rechazo definitivo.
- Un 429 es rechazo temporal y utiliza `Retry-After` cuando viene presente; si no, utiliza el backoff existente. Los 4xx distintos de 408/409/429 se clasifican como rechazo permanente y solo se guardan códigos sanitizados.
- **Límite actual del ledger:** su RPC existente solo ofrece los resultados `enviado`, `fallido` y `resultado_incierto`, y `fallido` tiene reintento acotado. No hay estado terminal para rechazo permanente. Por compatibilidad, hoy se conserva la escritura `fallido`; por ello el ledger puede volver a intentar después del backoff hasta agotar los intentos. Para garantizar cero reintentos de 4xx permanentes se requiere una futura ampliación aprobada del ledger/RPC, fuera del alcance de esta integración.
- La respuesta `accepted` significa que Resend aceptó la solicitud y devolvió su ID. No confirma entrega al buzón. El estado de entrega requeriría eventos/webhooks y persistencia adicional, no incluidos aquí.

La API documenta envío, encabezado de idempotencia y respuesta con ID. Las claves caducan después de 24 horas; Resend también documenta el conflicto de solicitudes concurrentes. [Send Email](https://resend.com/docs/api-reference/emails/send-email), [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys), [errores](https://resend.com/docs/api-reference/errors), [rate limits](https://resend.com/changelog/api-rate-limit).

## Privacidad y fallos

El adaptador envía el primer destinatario en `to` y los restantes en `bcc`; elimina duplicados y rechaza más de 50 destinatarios o direcciones mal formadas antes de hacer la llamada. No registra cuerpos, encabezados, API Key ni destinatarios. Errores de Resend solo exponen un código acotado y un mensaje propio, nunca el texto devuelto por el proveedor.

El identificador que devuelve Resend se persiste por el mecanismo existente del ledger cuando se completa el intento. A nivel de worker, el resultado se reporta como `accepted` con `delivery: "unconfirmed"`, para no afirmar entrega efectiva. Resend distingue los estados de envío y entrega. [Estados de correo](https://resend.com/guides/email/users-never-got-login-code).

## Estado de validación

Las pruebas automatizadas reemplazan `fetch` por respuestas simuladas. No se contactó a Resend, no se creó una cuenta o dominio, no se configuraron claves, no se enviaron correos y el worker/scheduler siguen sin activarse. La validación real de dominio, credenciales, aceptación y entrega queda pendiente de configuración y autorización operativa.
