import type { Pool } from "pg";
import type { FabricationVersionSnapshot } from "../../../../shared/fabrication-version-diff.mjs";
import { getDatabasePool } from "../../services/database.js";

export interface FabricationDailyWindow { from: Date; until: Date; eligibleSince: Date }
export interface FabricationDailyChangeRow {
  folio_fabricacion: string;
  folio_hoja_trabajo: string | null;
  numero_serie: string | null;
  responsable_nombre: string | null;
  version_actual: FabricationVersionSnapshot;
  version_anterior: FabricationVersionSnapshot | null;
}

export interface FabricationDailyBatchReservation {
  lote_id: string;
  fecha_corte_local: string;
  estado: string;
  reservado: boolean;
  clave_idempotencia: string;
  periodo_desde: Date;
  periodo_hasta: Date;
  total_ordenes: number;
  total_versiones: number;
}

const changeSelect = `SELECT o.folio_digital::text AS folio_fabricacion,
        v.numero_version,
        v.contexto_snapshot->'hoja_trabajo'->>'folio' AS folio_hoja_trabajo,
        v.contexto_snapshot->'camion'->>'numero_serie' AS numero_serie,
        nullif(btrim(u.nombre),'') AS responsable_nombre,
        jsonb_build_object('id',v.id,'numero_version',v.numero_version,'creada_en',v.creada_en,
          'creada_por_nombre',nullif(btrim(u.nombre),''),'especificaciones',v.especificaciones,
          'archivos',coalesce(actual.archivos,'[]'::jsonb)) AS version_actual,
        CASE WHEN anterior.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id',anterior.id,'numero_version',anterior.numero_version,'creada_en',anterior.creada_en,
          'especificaciones',anterior.especificaciones,'archivos',coalesce(previo.archivos,'[]'::jsonb)) END AS version_anterior
       FROM public.versiones_fabricacion v
       JOIN public.ordenes_fabricacion o ON o.id=v.orden_fabricacion_id
       LEFT JOIN public.usuarios u ON u.id=v.creada_por
       LEFT JOIN public.versiones_fabricacion anterior
         ON anterior.orden_fabricacion_id=v.orden_fabricacion_id AND anterior.numero_version=v.numero_version-1
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('id',f.id,'categoria',f.categoria,'nombre_archivo',f.nombre_archivo)
           ORDER BY f.subida_en,f.id) AS archivos
         FROM public.versiones_fabricacion_archivos vf
         JOIN public.ordenes_fabricacion_archivos f ON f.id=vf.archivo_id
         WHERE vf.version_fabricacion_id=v.id
       ) actual ON true
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object('id',f.id,'categoria',f.categoria,'nombre_archivo',f.nombre_archivo)
           ORDER BY f.subida_en,f.id) AS archivos
         FROM public.versiones_fabricacion_archivos vf
         JOIN public.ordenes_fabricacion_archivos f ON f.id=vf.archivo_id
         WHERE vf.version_fabricacion_id=anterior.id
       ) previo ON true`;

/** Solo lectura: las versiones inmutables son la fuente de cambios confirmados. */
export class FabricationDailyRepository {
  constructor(private readonly injectedPool?: Pick<Pool, "query">) {}

  async listConfirmedChanges(
    window: FabricationDailyWindow,
    options: { onlyUnassigned?: boolean } = {},
  ): Promise<FabricationDailyChangeRow[]> {
    if (!(window.from instanceof Date) || !(window.until instanceof Date) || !(window.eligibleSince instanceof Date)
      || window.from >= window.until || window.eligibleSince > window.until) {
      throw new RangeError("El periodo del resumen debe ser válido y semiabierto.");
    }
    const unassignedClause = options.onlyUnassigned
      ? "AND NOT EXISTS (SELECT 1 FROM public.notificaciones_fabricacion_lote_versiones lv WHERE lv.version_fabricacion_id=v.id)"
      : "";
    const result = await (this.injectedPool ?? getDatabasePool()).query<FabricationDailyChangeRow>(
      `${changeSelect}
       WHERE v.numero_version>=2 AND v.creada_en >= $1::timestamptz AND v.creada_en < $2::timestamptz
         AND EXISTS (SELECT 1 FROM public.confirmaciones_fabricacion c WHERE c.version_fabricacion_id=v.id)
         ${unassignedClause}
       ORDER BY v.creada_en,o.folio_digital,v.numero_version`,
      [window.eligibleSince.toISOString(), window.until.toISOString()],
    );
    return result.rows;
  }

  async reserveNextBatch(input: { cutoffDate: string; eligibleSince: Date; leaseId: string; leaseSeconds: number; maxAttempts: number; worker: string }): Promise<FabricationDailyBatchReservation | null> {
    const result = await (this.injectedPool ?? getDatabasePool()).query<FabricationDailyBatchReservation>(
      `SELECT * FROM public.reservar_siguiente_lote_notificacion_fabricacion($1::date,$2::timestamptz,$3::uuid,$4::integer,$5::integer,$6::text)`,
      [input.cutoffDate, input.eligibleSince.toISOString(), input.leaseId, input.leaseSeconds, input.maxAttempts, input.worker],
    );
    return result.rows[0] ?? null;
  }

  async listBatchChanges(batchId: string): Promise<FabricationDailyChangeRow[]> {
    const result = await (this.injectedPool ?? getDatabasePool()).query<FabricationDailyChangeRow>(
      `${changeSelect}
       JOIN public.notificaciones_fabricacion_lote_versiones lv ON lv.version_fabricacion_id=v.id
       WHERE lv.lote_id=$1::uuid ORDER BY v.creada_en,o.folio_digital,v.numero_version`, [batchId],
    );
    return result.rows;
  }

  async recordBatchSummary(input: { batchId: string; leaseId: string; orderCount: number; versionCount: number; modificationCount: number; worker: string }): Promise<void> {
    await (this.injectedPool ?? getDatabasePool()).query(
      "SELECT public.registrar_resumen_lote_notificacion_fabricacion($1::uuid,$2::uuid,$3::integer,$4::integer,$5::integer,$6::text)",
      [input.batchId, input.leaseId, input.orderCount, input.versionCount, input.modificationCount, input.worker],
    );
  }

  async startBatchAttempt(batchId: string, leaseId: string, worker: string): Promise<{ intento_id: string; numero_intento: number; clave_idempotencia: string }> {
    const result = await (this.injectedPool ?? getDatabasePool()).query<{ intento_id: string; numero_intento: number; clave_idempotencia: string }>(
      "SELECT * FROM public.iniciar_intento_lote_notificacion_fabricacion($1::uuid,$2::uuid,$3::text)", [batchId, leaseId, worker],
    );
    if (!result.rows[0]) throw new Error("PostgreSQL no devolvió el intento iniciado.");
    return result.rows[0];
  }

  async finishBatchAttempt(input: { batchId: string; leaseId: string; attemptId: string; result: "enviado" | "fallido" | "resultado_incierto"; providerId: string | null; errorCode: string | null; retrySeconds: number; worker: string }): Promise<void> {
    await (this.injectedPool ?? getDatabasePool()).query(
      "SELECT public.finalizar_intento_lote_notificacion_fabricacion($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::integer,$8::text)",
      [input.batchId, input.leaseId, input.attemptId, input.result, input.providerId, input.errorCode, input.retrySeconds, input.worker],
    );
  }

  async reconcileUncertainBatch(batchId: string, providerAccepted: boolean, providerId: string | null, worker: string): Promise<"enviado" | "fallido"> {
    const result = await (this.injectedPool ?? getDatabasePool()).query<{ reconciliar_resultado_incierto_notificacion_fabricacion: "enviado" | "fallido" }>(
      "SELECT public.reconciliar_resultado_incierto_notificacion_fabricacion($1::uuid,$2::boolean,$3::text,$4::text)",
      [batchId, providerAccepted, providerId, worker],
    );
    const outcome = result.rows[0]?.reconciliar_resultado_incierto_notificacion_fabricacion;
    if (outcome !== "enviado" && outcome !== "fallido") throw new Error("PostgreSQL devolvió un resultado de conciliación inválido.");
    return outcome;
  }
}
