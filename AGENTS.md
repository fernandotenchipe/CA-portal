<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Supabase: autorización estructural obligatoria

- No crear, modificar ni eliminar tablas, columnas, funciones, triggers, restricciones, índices, políticas RLS, roles, permisos, esquemas, extensiones ni ningún otro elemento estructural de Supabase sin autorización expresa del usuario.
- Antes de una modificación estructural, presentar al usuario el SQL exacto y esperar su autorización explícita. No ejecutar la propuesta ni una variante mientras no exista esa autorización.
- Esta regla aplica a cualquier proyecto o entorno Supabase, incluso desarrollo. Las consultas de solo lectura y los cambios ordinarios de frontend, backend y pruebas funcionales pueden continuar autónomamente.
- No interpretar la autorización para cambios ordinarios de código o pruebas como autorización para alterar la estructura de Supabase.
