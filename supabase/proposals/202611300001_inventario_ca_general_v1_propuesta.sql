-- PROPUESTA NO EJECUTADA — Fase 7: plantilla oficial CA_GENERAL v1.
-- Actor autorizado confirmado en Supabase mediante consultas de solo lectura;
-- publicar únicamente cuando el propietario apruebe la ejecución manual.
-- Ejecutar el bloque de carga/publicación íntegro, en una sola sesión, para
-- que BEGIN/COMMIT y set_config(..., true) mantengan atomicidad y actor local.
-- No es una migración de esquema: no modificar ni borrar registros existentes.
-- Revisión de solo lectura 2026-11-30 en PostgreSQL 17.12: CA_GENERAL v1 no
-- existe; tablas, funciones y triggers están presentes y habilitados. El UUID
-- proporcionado desde GET /api/auth/me coincide con public.usuarios.id activo
-- y rol LOGISTICA activo. auth.uid() es NULL en la conexión SQL directa, por
-- lo que la identidad se confirmó al contrastar el UUID del endpoint con SQL.

/*
Autorización y contexto de actor:
- El propietario autorizó usar su cuenta habitual. El UUID informado por
  GET /api/auth/me se verificó en public.usuarios y se confirmó perfil activo,
  rol LOGISTICA y rol activo mediante consulta de solo lectura.
- La BD exige un perfil existente como actor y conserva ese UUID en auditoría.
- El modelo actual no define una clave de permiso específica para publicar
  checklists. No asumir que documentos_cortos.editar otorga esa autorización;
  la autorización expresa del propietario es la regla para esta publicación.
- El bloque valida de nuevo que el perfil y su rol estén activos al ejecutar.
- La conexión SQL directa no contiene JWT; app.actor_id fija el UUID previamente
  confirmado y autorizado, sin exponer ni requerir un token en SQL Editor.

Comportamiento de la migración 202611260001_hoja_corta_fisica.sql:
- INSERT de versión debe comenzar en preparacion. El trigger asigna creada_por
  a partir de public.validar_contexto_actor().
- UPDATE estado preparacion -> publicada hace que el trigger asigne
  publicada_por/publicada_en y valide el actor usuario y que haya elementos.
- registrar_auditoria() audita INSERT/UPDATE de ambas tablas usando el mismo
  contexto. No se escriben esos campos de actor/fecha manualmente.
- La restricción UNIQUE(codigo, version) es la defensa final contra carrera.
  Si ya existe CA_GENERAL v1, esta propuesta aborta sin alterarla.
- La versión publicada y sus elementos son inmutables por los triggers.

Códigos internos estables; el orden corresponde al formato físico:
  1 VESTIDURAS             Vestiduras
  2 TAPETES                Tapetes
  3 HERRAMIENTA            Herramienta
  4 LLAVES                 Llaves
  5 ESPEJOS_LATERALES      Espejos laterales
  6 FANTASMAS              Fantasmas
  7 ENCENDEDOR             Encendedor
  8 TAPON_GAS              Tapón de gas
  9 MANUALES               Manuales
 10 RETROVISOR             Retrovisor
 11 CRISTALES              Cristales
 12 RADIO                  Radio
 13 ANTENAS                Antenas
 14 LIMPIADORES            Limpiadores
 15 CAB_CORRIENTE          Cab. de corriente
 16 EXTINGUIDORES          Extinguidores
 17 GATO                   Gato
 18 LLANTA_REFACCION       Llanta de refacción
 19 LUCES                  Luces
 20 TARJETA_CIRCULACION    Tarjeta de circulación

“Otros” no es un elemento de plantilla. Se captura mediante observaciones o
como elemento adicional de una hoja, conforme al contrato de inventarios.
*/

BEGIN;

DO $propuesta$
DECLARE
  -- UUID confirmado por GET /api/auth/me y contrastado con perfil/rol activos.
  v_actor_id uuid := '12096766-7b19-43c1-b0cd-061dc3a76653';
  v_version_id uuid;
  v_existing_id uuid;
  v_inserted integer;
  v_element_codes text[];
BEGIN
  -- Guardia idempotente intencionalmente estricta: no reutiliza, actualiza ni
  -- publica una versión existente, incluso si aún está en preparación.
  SELECT id INTO v_existing_id
    FROM public.inventario_checklist_versiones
   WHERE codigo = 'CA_GENERAL' AND version = 1;
  IF FOUND THEN
    RAISE EXCEPTION 'CA_GENERAL v1 ya existe (id=%); no se modificó ningún registro', v_existing_id;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Falta UUID del actor usuario autorizado; propuesta detenida sin escrituras';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.usuarios u
      JOIN public.roles r ON r.id = u.rol_id
     WHERE u.id = v_actor_id
       AND u.activo IS TRUE
       AND r.activo IS TRUE
  ) THEN
    RAISE EXCEPTION 'El actor indicado no corresponde a un perfil y rol activos';
  END IF;

  -- Coincide con backend/src/services/actor-transaction.ts y la función
  -- validar_contexto_actor(): contexto local a esta transacción.
  PERFORM set_config('app.actor_tipo', 'usuario', true);
  PERFORM set_config('app.actor_id', v_actor_id::text, true);

  INSERT INTO public.inventario_checklist_versiones
    (codigo, version, nombre, estado)
  VALUES
    ('CA_GENERAL', 1, 'Inventario general de accesorios', 'preparacion')
  RETURNING id INTO v_version_id;

  INSERT INTO public.inventario_checklist_elementos
    (version_id, codigo, etiqueta, orden)
  VALUES
    (v_version_id, 'VESTIDURAS',          'Vestiduras',             1),
    (v_version_id, 'TAPETES',             'Tapetes',                2),
    (v_version_id, 'HERRAMIENTA',         'Herramienta',            3),
    (v_version_id, 'LLAVES',              'Llaves',                 4),
    (v_version_id, 'ESPEJOS_LATERALES',   'Espejos laterales',      5),
    (v_version_id, 'FANTASMAS',           'Fantasmas',              6),
    (v_version_id, 'ENCENDEDOR',          'Encendedor',             7),
    (v_version_id, 'TAPON_GAS',           'Tapón de gas',           8),
    (v_version_id, 'MANUALES',            'Manuales',               9),
    (v_version_id, 'RETROVISOR',          'Retrovisor',            10),
    (v_version_id, 'CRISTALES',           'Cristales',             11),
    (v_version_id, 'RADIO',               'Radio',                 12),
    (v_version_id, 'ANTENAS',             'Antenas',               13),
    (v_version_id, 'LIMPIADORES',         'Limpiadores',           14),
    (v_version_id, 'CAB_CORRIENTE',       'Cab. de corriente',     15),
    (v_version_id, 'EXTINGUIDORES',       'Extinguidores',         16),
    (v_version_id, 'GATO',                'Gato',                  17),
    (v_version_id, 'LLANTA_REFACCION',    'Llanta de refacción',   18),
    (v_version_id, 'LUCES',               'Luces',                 19),
    (v_version_id, 'TARJETA_CIRCULACION', 'Tarjeta de circulación',20);
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted <> 20 THEN
    RAISE EXCEPTION 'Se esperaban 20 elementos; se insertaron %', v_inserted;
  END IF;

  SELECT array_agg(codigo ORDER BY orden)
    INTO v_element_codes
    FROM public.inventario_checklist_elementos
   WHERE version_id = v_version_id;
  IF v_element_codes IS DISTINCT FROM ARRAY[
    'VESTIDURAS', 'TAPETES', 'HERRAMIENTA', 'LLAVES',
    'ESPEJOS_LATERALES', 'FANTASMAS', 'ENCENDEDOR', 'TAPON_GAS',
    'MANUALES', 'RETROVISOR', 'CRISTALES', 'RADIO', 'ANTENAS',
    'LIMPIADORES', 'CAB_CORRIENTE', 'EXTINGUIDORES', 'GATO',
    'LLANTA_REFACCION', 'LUCES', 'TARJETA_CIRCULACION'
  ]::text[] THEN
    RAISE EXCEPTION 'La plantilla no coincide con los 20 códigos aprobados y su orden';
  END IF;

  -- Única transición permitida. El trigger establece actor/fecha de publicación
  -- y deja la fila y la composición inmutables.
  UPDATE public.inventario_checklist_versiones
     SET estado = 'publicada'
   WHERE id = v_version_id
     AND estado = 'preparacion';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se pudo publicar la versión recién creada';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.inventario_checklist_versiones
     WHERE id = v_version_id
       AND estado = 'publicada'
       AND publicada_por = v_actor_id
       AND publicada_en IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'La publicación no quedó registrada con el actor y fecha esperados';
  END IF;
END;
$propuesta$;

COMMIT;

/*
VERIFICACIÓN POSTERIOR — solo lectura; ejecutar después del COMMIT.

1) Debe devolver una fila con estado publicada y total_elementos = 20:
SELECT v.codigo, v.version, v.nombre, v.estado,
       v.creada_por, v.creada_en, v.publicada_por, v.publicada_en,
       count(e.id) AS total_elementos,
       count(DISTINCT e.codigo) AS codigos_unicos,
       min(e.orden) AS primer_orden, max(e.orden) AS ultimo_orden
  FROM public.inventario_checklist_versiones v
  LEFT JOIN public.inventario_checklist_elementos e ON e.version_id = v.id
 WHERE v.codigo = 'CA_GENERAL' AND v.version = 1
 GROUP BY v.id;

2) Debe devolver exactamente estos 20 renglones, ordenados, sin filas extra:
SELECT orden, codigo, etiqueta
  FROM public.inventario_checklist_elementos e
  JOIN public.inventario_checklist_versiones v ON v.id = e.version_id
 WHERE v.codigo = 'CA_GENERAL' AND v.version = 1
 ORDER BY e.orden;

3) Debe devolver cero filas (no hay códigos duplicados dentro de la versión):
SELECT e.codigo, count(*)
  FROM public.inventario_checklist_elementos e
  JOIN public.inventario_checklist_versiones v ON v.id = e.version_id
 WHERE v.codigo = 'CA_GENERAL' AND v.version = 1
 GROUP BY e.codigo HAVING count(*) <> 1;

4) Debe mostrar al menos un INSERT para la versión y 20 INSERT para los
   elementos, además de un UPDATE de publicación, todos con tipo_actor='usuario'
   y usuario_id igual al actor aprobado:
SELECT entidad, operacion, tipo_actor, usuario_id, entidad_id, registrado_en
  FROM public.auditoria
 WHERE (entidad = 'public.inventario_checklist_versiones'
        AND entidad_id = (SELECT id::text FROM public.inventario_checklist_versiones
                           WHERE codigo = 'CA_GENERAL' AND version = 1))
    OR (entidad = 'public.inventario_checklist_elementos'
        AND entidad_id IN (SELECT e.id::text
                             FROM public.inventario_checklist_elementos e
                             JOIN public.inventario_checklist_versiones v ON v.id = e.version_id
                            WHERE v.codigo = 'CA_GENERAL' AND v.version = 1))
 ORDER BY registrado_en, entidad, operacion;

5) Verificación de disponibilidad API (requiere JWT válido con
   documentos_cortos.consultar; no poner el token en este archivo ni en logs):
GET /api/inventarios/checklists
Confirmar que la respuesta incluya CA_GENERAL, versión 1, nombre y 20
elementos con etiquetas/códigos/orden iguales a la consulta 2.

PRUEBAS NEGATIVAS — solo en PostgreSQL aislado desechable, nunca en la base
de desarrollo/producción:
- Repetir el INSERT de CA_GENERAL v1 bajo actor válido debe fallar por la
  guardia de duplicado y/o UNIQUE(codigo, version); no debe cambiar filas.
- UPDATE de cualquier campo de la fila publicada debe fallar por
  inventario_checklist_versiones_ciclo.
- UPDATE/DELETE/INSERT de elementos de la versión publicada debe fallar por
  inventario_checklist_elementos_ciclo.
- En cada caso confirmar ROLLBACK y que versión, 20 elementos y auditoría
  previa permanecen sin cambios.
*/
