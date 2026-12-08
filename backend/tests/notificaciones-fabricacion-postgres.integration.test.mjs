import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { after, it } from "node:test";

const connectionString = process.env.CA_NOTIFICATIONS_PG_URL;
const target = connectionString ? new URL(connectionString) : null;
const isolatedTarget = target !== null
  && ["127.0.0.1", "localhost", "::1"].includes(target.hostname.replace(/^\[|\]$/gu, ""))
  && target.port === "55439"
  && target.pathname === "/ca_notifications_fase8832";
const pool = connectionString ? new Pool({ connectionString, max: 2 }) : null;
after(async () => { await pool?.end(); });

it("integra reserva, límites de corte, intentos, recuperación, seguridad y concurrencia en PostgreSQL 17 aislado", { skip: !connectionString }, async () => {
  assert.equal(isolatedTarget, true, "La prueba nunca conecta con un servidor distinto de la instancia temporal loopback en 55439");
  const check = await pool.query(`SELECT current_database() AS db, current_setting('server_version_num')::int AS version,
    inet_server_addr()::text AS address, (now() AT TIME ZONE 'America/Monterrey')::date::text AS local_date,
    current_setting('TimeZone') AS timezone`);
  assert.equal(check.rows[0].db, "ca_notifications_fase8832", "La prueba se restringe a la base descartable reservada para Fase 8.8.3.2");
  assert.ok(check.rows[0].version >= 170000, "PostgreSQL 17 o superior requerido");
  assert.ok(["127.0.0.1", "127.0.0.1/32", "::1", "::1/128", "::ffff:127.0.0.1", "::ffff:127.0.0.1/128"].includes(check.rows[0].address), `Solo se acepta una conexión loopback (${check.rows[0].address ?? "sin dirección TCP"})`);
  assert.equal(check.rows[0].timezone, "America/Mexico_City");
  const priorRuns = await pool.query(`SELECT (SELECT count(*)::int FROM public.notificaciones_fabricacion_lotes) AS lots,
    (SELECT count(*)::int FROM public.notificaciones_fabricacion_lote_versiones) AS memberships`);
  assert.deepEqual(priorRuns.rows[0], { lots: 0, memberships: 0 }, "la integración exige una base descartable limpia");

  const actor = randomUUID();
  const clients = [new Pool({ connectionString, max: 1 }), new Pool({ connectionString, max: 1 })];
  const id1 = randomUUID();
  const id2 = randomUUID();
  const versionIds = { v1a: randomUUID(), v2a: randomUUID(), v3a: randomUUID(), v1b: randomUUID(), v2b: randomUUID() };
  const created = await pool.query(`SELECT '1995-01-02'::date::text AS cutoff,
    (('1994-12-30'::date::timestamp + time '20:00') AT TIME ZONE 'America/Monterrey') AS eligible`);
  const cutoffDate = created.rows[0].cutoff;
  const eligibleSince = new Date(created.rows[0].eligible);

  const setup = await pool.connect();
  try {
    await setup.query("BEGIN");
    await setup.query("SELECT set_config('app.actor_tipo','sistema',true), set_config('app.actor_id','',true)");
    await setup.query("INSERT INTO auth.users(id) VALUES($1)", [actor]);
    const role = await setup.query("SELECT id FROM public.roles WHERE codigo='VENTAS'");
    await setup.query("INSERT INTO public.usuarios(id,rol_id,nombre,activo) VALUES($1,$2,'QA notificaciones Fase 8.8.3.2',true)", [actor, role.rows[0].id]);
    await setup.query("SELECT set_config('app.actor_tipo','usuario',true), set_config('app.actor_id',$1,true)", [actor]);
    const clientId = randomUUID();
    const unitIds = [randomUUID(), randomUUID()];
    const sheetIds = [randomUUID(), randomUUID()];
    const orderIds = [id1, id2];
    await setup.query("INSERT INTO public.clientes(id,nombre) VALUES($1,'Fixture sintético F8832')", [clientId]);
    for (let i = 0; i < 2; i += 1) {
      await setup.query("INSERT INTO public.unidades(id,cliente_id,numero_serie) VALUES($1,$2,$3)", [unitIds[i], clientId, `F8832${randomUUID().replaceAll("-", "").toUpperCase()}`]);
      await setup.query("INSERT INTO public.documentos_cortos(id,folio_fisico,unidad_id,creado_por) VALUES($1,$2,$3,$4)", [sheetIds[i], `F8832${randomUUID().replaceAll("-", "").toUpperCase()}`, unitIds[i], actor]);
      await setup.query("INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) VALUES($1,'fabricacion_nueva')", [sheetIds[i]]);
      await setup.query("INSERT INTO public.ordenes_fabricacion(id,documento_corto_id,creado_por) VALUES($1,$2,$3)", [orderIds[i], sheetIds[i], actor]);
    }
    const beforeCut = await setup.query("SELECT ((($1::date)::timestamp + time '18:59:00') AT TIME ZONE 'America/Monterrey') AS t", [cutoffDate]);
    const exactCut = await setup.query("SELECT ((($1::date)::timestamp + time '19:00:00') AT TIME ZONE 'America/Monterrey') AS t", [cutoffDate]);
    const specs = JSON.stringify({ tipo_carroceria: "plataforma", dimensiones: { largo_pies: 10, ancho_pies: 8, alto_metros: 2 } });
    const fixtures = [
      [versionIds.v1a, orderIds[0], 1, new Date(beforeCut.rows[0].t.getTime() - 86400000)],
      [versionIds.v2a, orderIds[0], 2, beforeCut.rows[0].t],
      [versionIds.v3a, orderIds[0], 3, exactCut.rows[0].t],
      [versionIds.v1b, orderIds[1], 1, new Date(beforeCut.rows[0].t.getTime() - 86400000)],
      [versionIds.v2b, orderIds[1], 2, new Date(beforeCut.rows[0].t.getTime() - 60000)],
    ];
    for (const [versionId, orderId, number, createdAt] of fixtures) {
      await setup.query(`INSERT INTO public.versiones_fabricacion(id,orden_fabricacion_id,numero_version,especificaciones,creada_por,creada_en,contexto_snapshot)
        VALUES($1,$2,$3,$4::jsonb,$5,$6,'{}'::jsonb)`, [versionId, orderId, number, specs, actor, createdAt]);
      await setup.query(`INSERT INTO public.confirmaciones_fabricacion(orden_fabricacion_id,revision_borrador,version_fabricacion_id,actor_id,confirmado_en)
        VALUES($1,$2,$3,$4,$5)`, [orderId, number, versionId, actor, createdAt]);
    }
    await setup.query("COMMIT");
  } catch (error) {
    await setup.query("ROLLBACK");
    throw error;
  } finally { setup.release(); }

  const emptyDay = await pool.query("SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'integration-test')", [cutoffDate, eligibleSince.toISOString(), randomUUID()]);
  assert.equal(emptyDay.rows[0].estado, "sin_cambios", "un día sin versiones queda registrado y no se envía");

  // Dos conexiones reclaman el mismo siguiente lote. Exactamente una puede ganar el lease.
  const leases = [randomUUID(), randomUUID()];
  const reservationCalls = clients.map((client, index) => client.query(
    "SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'integration-test')",
    [cutoffDate, eligibleSince.toISOString(), leases[index]],
  ));
  const concurrent = await Promise.all(reservationCalls);
  const winner = concurrent.flatMap((result) => result.rows).find((row) => row.reservado);
  assert.ok(winner, "una reserva debe reclamar el lote con versiones");
  assert.equal(concurrent.flatMap((result) => result.rows).filter((row) => row.reservado).length, 1, "un solo worker gana el lease");
  for (const result of concurrent.flatMap((entry) => entry.rows)) {
    if (result.reservado || result.estado === "procesando") assert.equal(result.lote_id, winner.lote_id);
    else assert.equal(result.estado, "sin_cambios", "la concurrencia puede cerrar un lote vacío anterior mientras otro worker reserva el siguiente");
  }
  const winnerIndex = concurrent.findIndex((result) => result.rows[0]?.reservado);
  let leaseId = leases[winnerIndex];

  const batchVersions = await pool.query("SELECT version_fabricacion_id FROM public.notificaciones_fabricacion_lote_versiones WHERE lote_id=$1", [winner.lote_id]);
  assert.deepEqual(new Set(batchVersions.rows.map((row) => row.version_fabricacion_id)), new Set([versionIds.v2a, versionIds.v2b]));
  assert.ok(!batchVersions.rows.some((row) => [versionIds.v1a, versionIds.v1b, versionIds.v3a].includes(row.version_fabricacion_id)), "excluye V1 y el timestamp exactamente a las 19:00");
  const nextWindowCandidate = await pool.query(`SELECT v.id FROM public.versiones_fabricacion v
    WHERE v.id=$1 AND v.creada_en >= ((($2::date)::timestamp + time '19:00') AT TIME ZONE 'America/Monterrey')
      AND v.creada_en < (((($2::date+1)::timestamp + time '19:00') AT TIME ZONE 'America/Monterrey'))
      AND NOT EXISTS (SELECT 1 FROM public.notificaciones_fabricacion_lote_versiones lv WHERE lv.version_fabricacion_id=v.id)`, [versionIds.v3a, cutoffDate]);
  assert.equal(nextWindowCandidate.rowCount, 1, "la modificación a las 19:00 queda disponible para la siguiente ventana");

  // La unicidad global impide asignar la misma versión a otro lote.
  const duplicateBatchId = randomUUID();
  await pool.query(`INSERT INTO public.notificaciones_fabricacion_lotes
    (id,fecha_corte_local,periodo_desde,periodo_hasta,elegible_desde,max_intentos,estado,lease_id,lease_hasta)
    VALUES($1,($2::date+1),((($2::date)::timestamp+time '19:00') AT TIME ZONE 'America/Monterrey'),
      (((($2::date+1)::timestamp+time '19:00') AT TIME ZONE 'America/Monterrey')),$3,3,'procesando',$4,now()+interval '1 minute')`,
    [duplicateBatchId, cutoffDate, eligibleSince.toISOString(), randomUUID()]);
  await assert.rejects(pool.query("INSERT INTO public.notificaciones_fabricacion_lote_versiones(lote_id,version_fabricacion_id) VALUES($1,$2)", [duplicateBatchId, versionIds.v2a]), /unique/u);

  // Expiración antes del intento reabre el mismo lote y preserva el conjunto reservado.
  await pool.query("UPDATE public.notificaciones_fabricacion_lotes SET lease_hasta=now()-interval '1 second' WHERE id=$1", [winner.lote_id]);
  const recoveryLease = randomUUID();
  const recovered = await pool.query("SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'recovery-test')", [cutoffDate, eligibleSince.toISOString(), recoveryLease]);
  assert.equal(recovered.rows[0].reservado, true, "lease vencido antes del envío se recupera automáticamente");
  assert.equal(recovered.rows[0].lote_id, winner.lote_id);
  leaseId = recoveryLease;
  await pool.query("SELECT public.registrar_resumen_lote_notificacion_fabricacion($1,$2,2,2,2,'integration-test')", [winner.lote_id, leaseId]);
  const attempt = await pool.query("SELECT * FROM public.iniciar_intento_lote_notificacion_fabricacion($1,$2,'integration-test')", [winner.lote_id, leaseId]);
  assert.equal(attempt.rows[0].numero_intento, 1);
  await pool.query("UPDATE public.notificaciones_fabricacion_lotes SET lease_hasta=now()-interval '1 second' WHERE id=$1", [winner.lote_id]);
  const uncertain = await pool.query("SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'recovery-test')", [cutoffDate, eligibleSince.toISOString(), randomUUID()]);
  assert.equal(uncertain.rows[0].estado, "resultado_incierto", "una caída posterior al inicio del proveedor no se reenvía sola");
  const reconciled = await pool.query("SELECT public.reconciliar_resultado_incierto_notificacion_fabricacion($1,false,NULL,'operator-test') AS state", [winner.lote_id]);
  assert.equal(reconciled.rows[0].state, "fallido");
  const retryLease = randomUUID();
  const retryClaim = await pool.query("SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'retry-test')", [cutoffDate, eligibleSince.toISOString(), retryLease]);
  assert.equal(retryClaim.rows[0].reservado, true, "un resultado conciliado como no aceptado puede reintentarse");
  const retryAttempt = await pool.query("SELECT * FROM public.iniciar_intento_lote_notificacion_fabricacion($1,$2,'retry-test')", [winner.lote_id, retryLease]);
  await pool.query("SELECT public.finalizar_intento_lote_notificacion_fabricacion($1,$2,$3,'fallido',NULL,'rate_limited',3600,'retry-test')", [winner.lote_id, retryLease, retryAttempt.rows[0].intento_id]);
  const failed = await pool.query("SELECT estado,proximo_intento_en FROM public.notificaciones_fabricacion_lotes WHERE id=$1", [winner.lote_id]);
  assert.equal(failed.rows[0].estado, "fallido");
  assert.ok(failed.rows[0].proximo_intento_en > new Date());
  const duringBackoff = await pool.query("SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,30,3,'integration-test')", [cutoffDate, eligibleSince.toISOString(), randomUUID()]);
  assert.equal(duringBackoff.rows[0].reservado, false, "respeta backoff");

  const eventCount = await pool.query("SELECT count(*)::int AS n FROM public.notificaciones_fabricacion_eventos WHERE lote_id=$1", [winner.lote_id]);
  assert.ok(eventCount.rows[0].n >= 5, "eventos de reserva, resumen e intento quedaron auditados");
  const eventTypes = await pool.query("SELECT tipo_evento FROM public.notificaciones_fabricacion_eventos WHERE lote_id=$1", [winner.lote_id]);
  assert.ok(eventTypes.rows.some((row) => row.tipo_evento === "lote_creado"));
  assert.equal(await pool.query("SELECT has_table_privilege('anon','public.notificaciones_fabricacion_lotes','SELECT') AS granted").then((r) => r.rows[0].granted), false);
  assert.equal(await pool.query("SELECT has_table_privilege('authenticated','public.notificaciones_fabricacion_lotes','INSERT') AS granted").then((r) => r.rows[0].granted), false);
  assert.equal(await pool.query("SELECT has_table_privilege('service_role','public.notificaciones_fabricacion_lotes','INSERT') AS granted").then((r) => r.rows[0].granted), false);
  assert.equal(await pool.query("SELECT has_table_privilege('service_role','public.notificaciones_fabricacion_lotes','SELECT') AS granted").then((r) => r.rows[0].granted), true);
  assert.equal(await pool.query("SELECT has_function_privilege('anon','public.reservar_siguiente_lote_notificacion_fabricacion(date,timestamptz,uuid,integer,integer,text)','EXECUTE') AS granted").then((r) => r.rows[0].granted), false);
  assert.equal(await pool.query("SELECT has_function_privilege('service_role','public.reservar_siguiente_lote_notificacion_fabricacion(date,timestamptz,uuid,integer,integer,text)','EXECUTE') AS allowed").then((r) => r.rows[0].allowed), true);
  assert.equal(await pool.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.notificaciones_fabricacion_eventos'::regclass").then((r) => r.rows[0].relrowsecurity), true);
});
