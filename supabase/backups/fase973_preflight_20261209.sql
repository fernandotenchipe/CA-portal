-- Fase 9.7.3: respaldo focalizado previo a la propuesta.
-- Proyecto de desarrollo; no contiene credenciales ni datos de usuario.
-- Recupera el trigger compartido original; notificar_evento_auditado() no se reemplaza.
-- Ejecutar solo para restaurar el estado previo de auditoria_generar_notificacion.
-- Huellas previas trigger/function: 8169edf9a7981aab1083b79da5421b89 / 30d54784830169fe8fe049f756954f78
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS auditoria_generar_notificacion ON public.auditoria;
CREATE TRIGGER auditoria_generar_notificacion AFTER INSERT ON public.auditoria FOR EACH ROW EXECUTE FUNCTION notificar_evento_auditado();
COMMIT;
