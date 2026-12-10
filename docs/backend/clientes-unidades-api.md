# API de Clientes y Unidades

Esta API pertenece al backend Node.js independiente del frontend. Todas las rutas requieren un bearer JWT válido de Supabase y un perfil activo. El backend obtiene el actor del token validado; no acepta identidad de actor en el cuerpo.

## Rutas

Todas las respuestas son `application/json`. Listados devuelven `{ data, limit, offset, total }`; detalle y escrituras devuelven `{ data }`.

| Método | Ruta | Permiso |
| --- | --- | --- |
| GET | `/api/clientes` | `clientes.consultar` |
| POST | `/api/clientes` | Rechazado: alta exclusiva desde Hoja de Ingreso |
| GET | `/api/clientes/:id` | `clientes.consultar` |
| PATCH | `/api/clientes/:id` | `clientes.editar` |
| GET | `/api/clientes/:id/unidades` | `unidades.consultar` |
| GET | `/api/unidades` | `unidades.consultar` |
| POST | `/api/unidades` | Rechazado: alta exclusiva desde Hoja de Ingreso |
| GET | `/api/unidades/:id` | `unidades.consultar` |
| PATCH | `/api/unidades/:id` | `unidades.editar` |

Los listados aceptan `q`, `activo=true|false`, `limit` (1–100) y `offset`. Las unidades aceptan además `cliente_id`, `numero_serie` y `sin_cliente=true|false`; no se puede combinar `sin_cliente=true` con `cliente_id`, ni `numero_serie` con `q`. `q` busca en los campos descriptivos del recurso.

## Campos y reglas

Los campos corresponden a las tablas existentes, sin columnas nuevas. Los recursos nuevos no se crean por esta API; estos campos se documentan para las operaciones de edición compatibles:

- Cliente: `nombre`, `razon_social`, `rfc`, `correo`, `telefono`, `activo`.
- Unidad: `cliente_id`, `numero_serie`, `marca`, `modelo`, `anio`, `placas`, `activo`.

La doble captura de serie es requisito de la Hoja de Ingreso: solo es dato de entrada y nunca se persiste. Ambas capturas se validan en el servidor, aceptan únicamente ASCII A–Z/a–z y 0–9, se convierten a mayúsculas y deben coincidir. La serie debe ser única globalmente; el índice único existente en PostgreSQL es la protección definitiva ante concurrencia.

El nombre del cliente es obligatorio. Correo usa validación sintáctica básica; `anio` debe estar entre 1886 y 2200, conforme al CHECK existente. RFC/correo/teléfono no tienen restricción de unicidad en el esquema. Como regla temporal de API, RFC no vacío se compara sin distinguir mayúsculas ni espacios externos, serializa sus escrituras concurrentes con un advisory lock y responde `409 duplicate_rfc` si ya está registrado. Esta regla no protege escrituras ajenas a esta API; debe confirmarse antes de consolidarla como regla de negocio.

La relación `cliente_id` de una unidad se establece al crear y no puede cambiarse por PATCH en esta fase para evitar reasignaciones históricas sin una regla de negocio aprobada.

## Autorización y auditoría

La autorización para consultar y editar se conserva mediante `clientes.consultar`, `clientes.editar`, `unidades.consultar` y `unidades.editar`. Los permisos de creación siguen siendo necesarios internamente cuando una Hoja de Ingreso registra cliente o unidad; no habilitan el alta en endpoints independientes.

Las altas y modificaciones usan `withActorTransaction`, que establece el actor validado en la transacción. Los triggers de auditoría existentes en ambas tablas registran las escrituras. Los endpoints no implementan borrado físico.

## Errores comunes

- `401`: falta JWT o no es válido.
- `403`: perfil inactivo, permiso insuficiente o código `intake_only_creation` en intentos de alta directa.
- `404`: cliente o unidad inexistente.
- `409`: RFC temporalmente duplicado o número de serie duplicado.
- `422`: campo obligatorio o formato/regla de entrada inválidos.

Los mensajes de error de PostgreSQL se traducen a respuestas públicas acotadas; no se devuelven SQL ni detalles de conexión.

## Integración frontend

Enviar `Authorization: Bearer <access_token>` y `Content-Type: application/json` en escrituras. Las altas por `POST /api/clientes` y `POST /api/unidades` responden `403 intake_only_creation`; cliente y vehículo nuevos se crean únicamente dentro de `POST /api/documentos-cortos`, que verifica las dos capturas manuales de serie y guarda la Hoja de Ingreso y sus relaciones transaccionalmente. GET y PATCH conservan sus permisos existentes. La edición de registros existentes continúa disponible en el directorio unificado.
