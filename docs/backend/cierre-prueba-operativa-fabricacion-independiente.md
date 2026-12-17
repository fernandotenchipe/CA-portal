# Cierre operativo: Órdenes de Fabricación independientes

## Cuenta operativa

Lectura de Supabase de desarrollo del 16 de diciembre de 2026: existe el rol activo `LOGISTICA`, con los permisos de Fabricación configurados y sin permisos de Cotizaciones; no se encontró ningún perfil de usuario activo con ese rol. Hay un perfil activo de Administración. No se creó ni activó ninguna cuenta.

No hay una pantalla ni endpoint de administración de usuarios en la aplicación actual. Para habilitar una cuenta operativa, el propietario o administrador debe reutilizar una identidad Auth y un perfil `public.usuarios` ya existentes, y cambiar ese perfil al rol activo `LOGISTICA` mediante el procedimiento administrativo auditado documentado en [prueba-integracion-auth.md](prueba-integracion-auth.md). Confirmar la identidad existente antes del cambio; conservar contexto de actor y auditoría; comprobar después `/api/auth/me`, permisos de Fabricación y denegación de Cotizaciones. No insertar usuarios, crear roles ni ampliar permisos.

Este procedimiento no se ejecutó. La transición de rol requiere autorización del propietario/administrador y debe registrarse conforme al mecanismo de auditoría existente.

## Primera prueba integral

Realizarla únicamente como parte de una orden comercial legítima para un vehículo que efectivamente vaya a ingresar al taller. No crear folios, clientes, unidades, Hojas ni órdenes de QA y no borrar después los registros del proceso.

1. Iniciar sesión con una cuenta existente que ya tenga perfil activo `LOGISTICA`. Confirmar que puede consultar Fabricación y que no puede consultar Cotizaciones ni importes comerciales.
2. En **Fabricación → Nueva Orden**, crear la Orden independiente correspondiente al trabajo aprobado. Capturar únicamente especificaciones conocidas de plataforma y guardar el borrador. Anotar el folio que genera el sistema.
3. Cuando llegue el vehículo, registrar su Hoja de Ingreso real con la serie y doble captura habituales; incluir `Fabricación nueva`. Si existe una cotización aceptada para ese trabajo, vincularla a la Hoja mediante el flujo comercial existente.
4. Abrir la Orden independiente, buscar la Hoja por folio o serie, seleccionar el resultado paginado y vincularla. Confirmar que conserva folio, dimensiones, componentes, observaciones y archivos previos, y que muestra el vehículo/cliente disponibles.
5. Verificar que el alcance autorizado de la cotización aparezca en Fabricación sin precios, IVA, destinatario ni datos comerciales. Intentar consultar Cotizaciones desde la cuenta operativa y confirmar la denegación.
6. Confirmar especificaciones solo cuando la Hoja esté vinculada y estén completos los campos técnicos requeridos. Finalizar únicamente cuando concluya la fabricación real.

La Orden, Hoja, auditoría y versiones son registros operativos permanentes de esa actividad real. No hay rollback ni limpieza posterior prevista.

## Pendientes separados

- La prueba HTTP de escritura queda pendiente hasta disponer de una operación legítima y un perfil `LOGISTICA` activo.
- La concurrencia real entre transacciones continúa pendiente; no se considera validada por este procedimiento secuencial.
- La reconciliación del historial de migraciones es deuda transversal del ERP; ver [regularización del historial](../database/regularizacion-historial-migraciones-fabricacion.md). No usar `db push` ni reparar el ledger sin revisión y autorización específicas.
