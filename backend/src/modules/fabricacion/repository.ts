import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "../../errors.js";
import { env } from "../../config/env.js";
import { withActorTransaction } from "../../services/actor-transaction.js";
import { getDatabasePool } from "../../services/database.js";
import type { AuthenticatedUser } from "../../types/auth.js";
import type { FabricacionModuleContract } from "../../types/business.js";
import { evidenceExtension, validateEvidenceUpload, type FabricationListFilters, type ServiceType } from "./validation.js";

type SqlConnection = Pick<Pool, "query" | "connect">;
type SqlExecutor = Pick<PoolClient, "query">;
type EvidenceStorage = ReturnType<SupabaseClient["storage"]["from"]>;

const bucketName = "ca-portal-evidencias";
const allowedMimeTypes = new Set(env.evidenceAllowedMimeTypes);

interface TicketPayload {
  id: string; orderId: string; path: string; actorId: string;
  category: "fotografia" | "plano" | "documento_tecnico";
  name: string; contentType: string; expires: number;
}

export class FabricacionRepository implements FabricacionModuleContract {
  private storageClient?: SupabaseClient;

  constructor(private readonly injectedPool?: SqlConnection, private readonly injectedStorage?: EvidenceStorage) {}
  private pool(): SqlConnection { return this.injectedPool ?? getDatabasePool(); }

  private storage(): EvidenceStorage {
    if (this.injectedStorage) return this.injectedStorage;
    if (!env.supabaseUrl || !env.supabaseStorageKey) throw new HttpError(503, "La gestión de archivos de fabricación no está configurada.", "storage_not_configured");
    this.storageClient ??= createClient(env.supabaseUrl, env.supabaseStorageKey, { auth: { persistSession: false, autoRefreshToken: false } });
    return this.storageClient.storage.from(bucketName);
  }

  async list(filters: FabricationListFilters) {
    const where: string[] = [];
    const values: unknown[] = [];
    const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
    if (filters.q) {
      const q = bind(filters.q.toLocaleLowerCase("es-MX"));
      where.push(`(position(${q} in lower(concat_ws(' ',o.folio_digital::text,d.folio_fisico,c.nombre,u.numero_serie,u.marca,u.modelo)))>0)`);
    }
    if (filters.estado) where.push(`o.estado=${bind(filters.estado)}`);
    if (filters.cancelada !== null) where.push(`(o.cancelado_en IS NOT NULL)=${bind(filters.cancelada)}`);
    if (filters.vinculacion === "vinculada") where.push("o.documento_corto_id IS NOT NULL");
    if (filters.vinculacion === "pendiente") where.push("o.documento_corto_id IS NULL");
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const from = `FROM public.ordenes_fabricacion o LEFT JOIN public.documentos_cortos d ON d.id=o.documento_corto_id LEFT JOIN public.unidades u ON u.id=d.unidad_id LEFT JOIN public.clientes c ON c.id=u.cliente_id`;
    const count = await this.pool().query<{ total: string }>(`SELECT count(*)::text AS total ${from} ${clause}`, values);
    const result = await this.pool().query<Record<string, unknown>>(
      `SELECT ${this.orderListColumns()} ${from} ${clause}
       ORDER BY o.creado_en DESC,o.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, filters.limit, filters.offset],
    );
    return { data: result.rows, limit: filters.limit, offset: filters.offset, total: Number(count.rows[0]?.total ?? 0) };
  }

  async getEligibleSheets(filters: { q: string | null; limit: number; offset: number }) {
    const base = `FROM public.documentos_cortos d JOIN public.unidades u ON u.id=d.unidad_id LEFT JOIN public.clientes c ON c.id=u.cliente_id
      JOIN public.documentos_cortos_tipos_servicio s ON s.documento_corto_id=d.id AND s.tipo_servicio='fabricacion_nueva'
      WHERE d.estado_trabajo='en_construccion' AND d.cancelado_en IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.ordenes_fabricacion o WHERE o.documento_corto_id=d.id)`;
    const values: unknown[] = [];
    let filter = "";
    if (filters.q) {
      values.push(filters.q.toLocaleLowerCase("es-MX"));
      filter = ` AND position($1 in lower(concat_ws(' ',d.folio_fisico,c.nombre,u.numero_serie,u.marca,u.modelo)))>0`;
    }
    const count = await this.pool().query<{ total: string }>(`SELECT count(*)::text AS total ${base}${filter}`, values);
    const result = await this.pool().query<Record<string, unknown>>(
      `SELECT d.id AS documento_corto_id,d.folio_fisico,d.fecha_documento,d.unidad_id,
        c.id AS cliente_id,c.nombre AS cliente_nombre,u.numero_serie,u.tipo_camion,u.marca,u.modelo,u.anio,u.placas,u.color,u.chasis
       ${base}${filter} ORDER BY d.creado_en DESC,d.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, filters.limit, filters.offset],
    );
    return { data: result.rows, limit: filters.limit, offset: filters.offset, total: Number(count.rows[0]?.total ?? 0) };
  }

  async getById(id: string): Promise<Record<string, unknown> | null> { return this.getByIdOn(this.pool(), id); }

  async getByDocumentId(documentId: string): Promise<Record<string, unknown> | null> {
    const result = await this.pool().query<{ id: string }>("SELECT id FROM public.ordenes_fabricacion WHERE documento_corto_id=$1::uuid", [documentId]);
    return result.rows[0] ? this.getById(result.rows[0].id) : null;
  }

  async getDocumentSummaries(documentIds: string[]): Promise<Record<string, { tipos_servicio: string[]; orden_fabricacion: Record<string, unknown> | null }>> {
    if (!documentIds.length) return {};
    const result = await this.pool().query<Record<string, unknown>>(`SELECT d.id,
      coalesce((SELECT array_agg(s.tipo_servicio ORDER BY s.tipo_servicio) FROM public.documentos_cortos_tipos_servicio s WHERE s.documento_corto_id=d.id),'{}'::text[]) AS tipos_servicio,
      (SELECT jsonb_build_object('id',o.id,'folio_digital',o.folio_digital::text,'estado',o.estado,
          'cancelada',o.cancelado_en IS NOT NULL,'revision_borrador',o.revision_borrador,
          'ultima_version',(SELECT max(v.numero_version) FROM public.versiones_fabricacion v WHERE v.orden_fabricacion_id=o.id))
       FROM public.ordenes_fabricacion o WHERE o.documento_corto_id=d.id) AS orden_fabricacion
      FROM public.documentos_cortos d WHERE d.id=ANY($1::uuid[])`, [documentIds]);
    return Object.fromEntries(result.rows.map((row) => [row.id as string, {
      tipos_servicio: row.tipos_servicio as string[], orden_fabricacion: row.orden_fabricacion as Record<string, unknown> | null,
    }]));
  }

  async getServiceTypes(documentId: string): Promise<string[]> {
    const result = await this.pool().query<{ tipo_servicio: string }>(
      "SELECT tipo_servicio FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=$1::uuid ORDER BY tipo_servicio", [documentId],
    );
    return result.rows.map((row) => row.tipo_servicio);
  }

  async replaceServiceTypes(documentId: string, types: ServiceType[], actor: AuthenticatedUser): Promise<string[]> {
    return withActorTransaction(actor, async (client) => {
      const doc = await client.query<{ estado_trabajo: string; cancelado_en: unknown }>(
        "SELECT estado_trabajo,cancelado_en FROM public.documentos_cortos WHERE id=$1::uuid FOR UPDATE", [documentId],
      );
      if (!doc.rows[0]) throw new HttpError(404, "No existe la Hoja de Trabajo indicada.", "document_not_found");
      if (doc.rows[0].estado_trabajo !== "en_construccion" || doc.rows[0].cancelado_en !== null) {
        throw new HttpError(409, "La clasificación solo se modifica mientras la Hoja está abierta.", "document_read_only");
      }
      const linked = await client.query("SELECT 1 FROM public.ordenes_fabricacion WHERE documento_corto_id=$1::uuid", [documentId]);
      if (linked.rows.length && !types.includes("fabricacion_nueva")) {
        throw new HttpError(409, "No se puede retirar fabricación_nueva mientras exista una Orden vinculada.", "fabrication_classification_in_use");
      }
      await client.query(
        "DELETE FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=$1::uuid AND NOT (tipo_servicio=ANY($2::text[]))",
        [documentId, types],
      );
      await client.query(
        "INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) SELECT $1::uuid,x FROM unnest($2::text[]) x ON CONFLICT DO NOTHING",
        [documentId, types],
      );
      const current = await client.query<{ tipo_servicio: string }>(
        "SELECT tipo_servicio FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=$1::uuid ORDER BY tipo_servicio", [documentId],
      );
      return current.rows.map((row) => row.tipo_servicio);
    }, this.pool());
  }

  async createFromDocument(documentId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      const doc = await client.query<{ estado_trabajo: string; cancelado_en: unknown }>(
        "SELECT estado_trabajo,cancelado_en FROM public.documentos_cortos WHERE id=$1::uuid FOR UPDATE", [documentId],
      );
      if (!doc.rows[0]) throw new HttpError(404, "No existe la Hoja de Trabajo indicada.", "document_not_found");
      if (doc.rows[0].estado_trabajo !== "en_construccion" || doc.rows[0].cancelado_en !== null) {
        throw new HttpError(409, "La Orden requiere una Hoja de Trabajo abierta.", "document_not_open");
      }
      const classified = await client.query(
        "SELECT 1 FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=$1::uuid AND tipo_servicio='fabricacion_nueva'", [documentId],
      );
      if (!classified.rows.length) throw new HttpError(409, "Clasifica la Hoja con fabricación nueva antes de crear la Orden.", "fabrication_service_required");
      const existing = await client.query<{ id: string }>("SELECT id FROM public.ordenes_fabricacion WHERE documento_corto_id=$1::uuid", [documentId]);
      if (existing.rows[0]) throw new HttpError(409, "La Hoja de Trabajo ya tiene una Orden de Fabricación.", "fabrication_order_exists");
      const inserted = await client.query<{ id: string }>(
        "INSERT INTO public.ordenes_fabricacion(documento_corto_id,creado_por) VALUES($1::uuid,$2::uuid) RETURNING id",
        [documentId, actor.id],
      );
      const created = await this.getByIdOn(client, inserted.rows[0].id);
      if (!created) throw new Error("La Orden insertada no pudo consultarse dentro de su transacción.");
      return created;
    }, this.pool());
  }

  async createIndependent(requestId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      const existing = await client.query<{ id: string; creado_por: string; documento_corto_id: string | null }>(
        "SELECT id,creado_por,documento_corto_id FROM public.ordenes_fabricacion WHERE id=$1::uuid", [requestId],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].creado_por !== actor.id || existing.rows[0].documento_corto_id !== null) throw new HttpError(409, "La solicitud de creación ya corresponde a otra Orden.", "creation_key_conflict");
        const order = await this.getByIdOn(client, requestId);
        if (!order) throw new Error("La Orden existente no pudo consultarse.");
        return order;
      }
      await client.query("INSERT INTO public.ordenes_fabricacion(id,creado_por) VALUES($1::uuid,$2::uuid)", [requestId, actor.id]);
      const order = await this.getByIdOn(client, requestId);
      if (!order) throw new Error("La Orden insertada no pudo consultarse.");
      return order;
    }, this.pool());
  }

  async linkDocument(orderId: string, documentId: string, revision: number, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      await client.query("SELECT public.vincular_hoja_orden_fabricacion($1::uuid,$2::uuid,$3::bigint)", [orderId, documentId, revision]);
      const order = await this.getByIdOn(client, orderId);
      if (!order) throw new Error("La Orden vinculada no pudo consultarse.");
      return order;
    }, this.pool());
  }

  async saveDraft(orderId: string, revision: number, specifications: Record<string, unknown>, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      await client.query("SELECT public.guardar_borrador_orden_fabricacion($1::uuid,$2::bigint,$3::jsonb)", [orderId, revision, JSON.stringify(specifications)]);
      const updated = await this.getByIdOn(client, orderId);
      if (!updated) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
      return updated;
    }, this.pool());
  }

  async confirm(orderId: string, revision: number, fileIds: string[], actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    try {
      return await withActorTransaction(actor, async (client) => {
        const confirmed = await client.query<{ id: string }>(
          "SELECT public.confirmar_version_fabricacion($1::uuid,$2::bigint,$3::uuid[]) AS id", [orderId, revision, fileIds],
        );
        const version = await client.query<Record<string, unknown>>(
          "SELECT id,orden_fabricacion_id,numero_version,version_esquema,especificaciones,revision_borrador,contexto_snapshot,creada_en FROM public.versiones_fabricacion WHERE id=$1::uuid",
          [confirmed.rows[0]?.id],
        );
        return { version: version.rows[0] ?? null, orden: await this.getByIdOn(client, orderId) };
      }, this.pool());
    } catch (error) {
      const db = error as { code?: string; message?: string };
      if (db.code === "P0001" && /especificaci[oó]n|dimensi[oó]n|componente|carrocer[ií]a|focos laterales|cantidad/iu.test(db.message ?? "")) {
        throw new HttpError(422, "Las especificaciones no están completas o no cumplen el formato aprobado.", "invalid_fabrication_specifications");
      }
      throw error;
    }
  }

  async listVersions(orderId: string): Promise<Record<string, unknown>[]> {
    const exists = await this.pool().query("SELECT 1 FROM public.ordenes_fabricacion WHERE id=$1::uuid", [orderId]);
    if (!exists.rows.length) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
    const result = await this.pool().query<Record<string, unknown>>(`SELECT v.id,v.numero_version,v.version_esquema,v.especificaciones,
      v.revision_borrador,v.contexto_snapshot,v.creada_en,v.es_excepcional,
      nullif(btrim(u.nombre),'') AS creada_por_nombre,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'categoria',f.categoria,'nombre_archivo',f.nombre_archivo,
        'tipo_contenido',f.tipo_contenido,'tamano_bytes',f.tamano_bytes,'sha256',f.sha256,'subida_en',f.subida_en)
        ORDER BY f.subida_en,f.id) FROM public.versiones_fabricacion_archivos vf
        JOIN public.ordenes_fabricacion_archivos f ON f.id=vf.archivo_id
        WHERE vf.version_fabricacion_id=v.id),'[]'::jsonb) AS archivos
      FROM public.versiones_fabricacion v
      LEFT JOIN public.usuarios u ON u.id=v.creada_por
      WHERE v.orden_fabricacion_id=$1::uuid ORDER BY v.numero_version DESC`, [orderId]);
    return result.rows;
  }

  async finalize(orderId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      await client.query("SELECT public.finalizar_orden_fabricacion($1::uuid)", [orderId]);
      const result = await this.getByIdOn(client, orderId);
      if (!result) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
      return result;
    }, this.pool());
  }

  async cancel(orderId: string, reason: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      await client.query("SELECT public.cancelar_orden_fabricacion($1::uuid,$2::text)", [orderId, reason]);
      const result = await this.getByIdOn(client, orderId);
      if (!result) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
      return result;
    }, this.pool());
  }

  async listEvidence(orderId: string): Promise<Record<string, unknown>[]> {
    const result = await this.pool().query<Record<string, unknown>>(`SELECT id,categoria,nombre_archivo,tipo_contenido,
      tamano_bytes,sha256,descripcion,subida_en,eliminada_en,
      EXISTS(SELECT 1 FROM public.versiones_fabricacion_archivos vf WHERE vf.archivo_id=f.id) AS vinculada_a_version
      FROM public.ordenes_fabricacion_archivos f WHERE orden_fabricacion_id=$1::uuid ORDER BY subida_en DESC,id`, [orderId]);
    return result.rows.map((row) => ({ ...row, tamano_bytes: row.tamano_bytes === null ? null : Number(row.tamano_bytes) }));
  }

  async requestEvidenceUpload(orderId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const input = validateEvidenceUpload(raw, allowedMimeTypes);
    const extension = evidenceExtension(input.tipo_contenido);
    if (!extension || !env.supabaseStorageKey) throw new HttpError(503, "La gestión de archivos de fabricación no está configurada.", "storage_not_configured");
    const order = await this.pool().query<{ id: string }>(`SELECT o.id FROM public.ordenes_fabricacion o
      JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
      WHERE o.id=$1::uuid AND o.estado='en_construccion' AND o.cancelado_en IS NULL
        AND d.estado_trabajo='en_construccion' AND d.cancelado_en IS NULL`, [orderId]);
    if (!order.rows.length) throw new HttpError(409, "La Orden no admite nuevas evidencias en su estado actual.", "fabrication_order_read_only");
    const id = randomUUID();
    const path = `ordenes-fabricacion/${orderId}/${id}.${extension}`;
    const signed = await this.storage().createSignedUploadUrl(path, { upsert: false });
    if (signed.error || !signed.data) throw new HttpError(502, "No se pudo solicitar una carga temporal.", "storage_upload_url_failed");
    const expires = Math.floor(Date.now() / 1000) + env.evidenceSignedUrlSeconds;
    const payload: TicketPayload = { id, orderId, path, actorId: actor.id, category: input.categoria, name: input.nombre_archivo, contentType: input.tipo_contenido, expires };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = createHmac("sha256", env.supabaseStorageKey).update(encoded).digest("base64url");
    return { evidencia_id: id, categoria: input.categoria, upload_url: signed.data.signedUrl, token: signed.data.token,
      upload_ticket: `${encoded}.${signature}`, expires_in_seconds: env.evidenceSignedUrlSeconds };
  }

  async confirmEvidence(orderId: string, evidenceId: string, ticket: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const pending = this.readUploadTicket(orderId, evidenceId, ticket, actor);
    const storage = this.storage();
    const info = await storage.info(pending.path);
    if (info.error || !info.data) throw new HttpError(422, "El objeto aún no está disponible en Storage.", "uploaded_object_missing");
    const mime = String(info.data.contentType ?? "").toLowerCase();
    const size = Number(info.data.size ?? 0);
    if (!allowedMimeTypes.has(mime) || mime !== pending.contentType || !Number.isSafeInteger(size) || size < 1 || size > env.evidenceMaxBytes) {
      await this.compensateUpload(pending.path);
      throw new HttpError(size > env.evidenceMaxBytes ? 413 : 415, "El archivo no cumple el tipo o tamaño permitido.", "invalid_uploaded_file");
    }
    const downloaded = await storage.download(pending.path);
    if (downloaded.error || !downloaded.data) throw new HttpError(502, "No se pudo verificar el archivo cargado.", "storage_verification_failed");
    const bytes = Buffer.from(await downloaded.data.arrayBuffer());
    if (bytes.byteLength !== size || bytes.byteLength > env.evidenceMaxBytes || !this.matchesSignature(mime, bytes)) {
      await this.compensateUpload(pending.path);
      throw new HttpError(bytes.byteLength > env.evidenceMaxBytes ? 413 : 415, "El archivo no coincide con el tipo o tamaño declarado.", "invalid_uploaded_file");
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return withActorTransaction(actor, async (client) => {
      const state = await client.query(`SELECT o.id FROM public.ordenes_fabricacion o
        JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
        WHERE o.id=$1::uuid AND o.estado='en_construccion' AND o.cancelado_en IS NULL
          AND d.estado_trabajo='en_construccion' AND d.cancelado_en IS NULL FOR SHARE OF d,o`, [orderId]);
      if (!state.rows.length) throw new HttpError(409, "La Orden u Hoja ya no admite evidencias.", "fabrication_order_read_only");
      const existing = await client.query<Record<string, unknown>>(`SELECT id,categoria,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_por
        FROM public.ordenes_fabricacion_archivos WHERE id=$1::uuid OR ruta_storage=$2 FOR UPDATE`, [evidenceId, pending.path]);
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (row.id !== evidenceId || row.categoria !== pending.category || row.sha256 !== sha256 || Number(row.tamano_bytes) !== size || row.subida_por !== actor.id) {
          throw new HttpError(409, "La evidencia ya fue confirmada con otros datos.", "evidence_already_confirmed");
        }
        return this.safeEvidence(row);
      }
      const inserted = await client.query<Record<string, unknown>>(`INSERT INTO public.ordenes_fabricacion_archivos
        (id,orden_fabricacion_id,categoria,ruta_storage,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_por)
        VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9::uuid)
        RETURNING id,categoria,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_en`,
      [evidenceId, orderId, pending.category, pending.path, pending.name, mime, size, sha256, actor.id]);
      return this.safeEvidence(inserted.rows[0]);
    }, this.pool());
  }

  async createEvidenceDownload(orderId: string, evidenceId: string): Promise<Record<string, unknown>> {
    const row = await this.pool().query<{ ruta_storage: string; nombre_archivo: string }>(`SELECT ruta_storage,nombre_archivo
      FROM public.ordenes_fabricacion_archivos WHERE id=$1::uuid AND orden_fabricacion_id=$2::uuid AND eliminada_en IS NULL`, [evidenceId, orderId]);
    if (!row.rows[0]) throw new HttpError(404, "No existe el archivo activo indicado para esta Orden.", "fabrication_evidence_not_found");
    const signed = await this.storage().createSignedUrl(row.rows[0].ruta_storage, env.evidenceSignedUrlSeconds, { download: row.rows[0].nombre_archivo });
    if (signed.error || !signed.data) throw new HttpError(502, "No se pudo crear una descarga temporal.", "storage_download_url_failed");
    return { download_url: signed.data.signedUrl, expires_in_seconds: env.evidenceSignedUrlSeconds };
  }

  async deleteEvidence(orderId: string, evidenceId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      const state = await client.query(`SELECT o.id FROM public.ordenes_fabricacion o
        JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
        WHERE o.id=$1::uuid AND o.estado='en_construccion' AND o.cancelado_en IS NULL
          AND d.estado_trabajo='en_construccion' AND d.cancelado_en IS NULL FOR SHARE OF d,o`, [orderId]);
      if (!state.rows.length) throw new HttpError(409, "La evidencia solo se modifica mientras la Orden y la Hoja estén abiertas.", "fabrication_order_read_only");
      const result = await client.query<Record<string, unknown>>(`UPDATE public.ordenes_fabricacion_archivos
        SET eliminada_en=clock_timestamp() WHERE id=$1::uuid AND orden_fabricacion_id=$2::uuid AND eliminada_en IS NULL
        RETURNING id,eliminada_en`, [evidenceId, orderId]);
      if (!result.rows[0]) throw new HttpError(404, "No existe el archivo activo indicado para esta Orden.", "fabrication_evidence_not_found");
      return result.rows[0];
    }, this.pool());
  }

  async requestPrint(orderId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    return withActorTransaction(actor, async (client) => {
      const exists = await client.query("SELECT 1 FROM public.ordenes_fabricacion WHERE id=$1::uuid", [orderId]);
      if (!exists.rows.length) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
      const latest = await client.query<{ id: string }>(`SELECT v.id FROM public.versiones_fabricacion v
        WHERE v.orden_fabricacion_id=$1::uuid ORDER BY v.numero_version DESC LIMIT 1 FOR SHARE`, [orderId]);
      if (!latest.rows[0]) throw new HttpError(409, "La Orden no tiene una versión confirmada para imprimir.", "fabrication_version_required");
      const inserted = await client.query<{ id: string; solicitada_en: Date | string }>(
        "INSERT INTO public.impresiones(version_fabricacion_id,solicitada_por) VALUES($1::uuid,$2::uuid) RETURNING id,solicitada_en",
        [latest.rows[0].id, actor.id],
      );
      const version = await client.query<Record<string, unknown>>(`SELECT id,numero_version,version_esquema,especificaciones,contexto_snapshot,creada_en
        FROM public.versiones_fabricacion WHERE id=$1::uuid`, [latest.rows[0].id]);
      return { impresion_id: inserted.rows[0].id, solicitada_en: inserted.rows[0].solicitada_en, version: version.rows[0] };
    }, this.pool());
  }

  private orderListColumns(): string {
    return `o.id,o.documento_corto_id,o.folio_digital::text AS folio_digital,o.estado,
      o.cancelado_en IS NOT NULL AS cancelada,o.creado_en,o.actualizado_en,o.revision_borrador,
      d.folio_fisico,d.estado_trabajo AS estado_hoja,u.id AS unidad_id,u.numero_serie,
      u.tipo_camion,u.marca,u.modelo,u.anio,u.placas,u.color,u.chasis,c.id AS cliente_id,c.nombre AS cliente_nombre,
      (SELECT max(v.numero_version) FROM public.versiones_fabricacion v WHERE v.orden_fabricacion_id=o.id) AS ultima_version`;
  }

  private async getByIdOn(executor: SqlExecutor, id: string): Promise<Record<string, unknown> | null> {
    const result = await executor.query<Record<string, unknown>>(`SELECT ${this.orderListColumns()},
      o.especificaciones_borrador,o.finalizado_en,o.cancelado_en,o.motivo_cancelacion,
      o.fecha_estimada_inicio,o.fecha_estimada_entrega,o.fecha_inicio_real,o.fecha_entrega_real,
      public.snapshot_trabajos_autorizados_orden_fabricacion(o.id) AS alcance_autorizado_actual,
      (EXISTS (SELECT 1 FROM public.versiones_fabricacion v0 WHERE v0.orden_fabricacion_id=o.id)
        AND public.snapshot_trabajos_autorizados_orden_fabricacion(o.id) IS DISTINCT FROM
          (SELECT v1.contexto_snapshot->'alcance_cotizado' FROM public.versiones_fabricacion v1
           WHERE v1.orden_fabricacion_id=o.id ORDER BY v1.numero_version DESC LIMIT 1)) AS alcance_pendiente_confirmar,
      CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object('id',d.id,'folio_fisico',d.folio_fisico,'fecha_documento',d.fecha_documento,'estado',d.estado_trabajo) END AS hoja,
      CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id',c.id,'nombre',c.nombre,'razon_social',c.razon_social) END AS cliente,
      CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id',u.id,'numero_serie',u.numero_serie,'tipo_camion',u.tipo_camion,'marca',u.marca,
        'modelo',u.modelo,'anio',u.anio,'placas',u.placas,'color',u.color,'chasis',u.chasis) END AS camion
      FROM public.ordenes_fabricacion o LEFT JOIN public.documentos_cortos d ON d.id=o.documento_corto_id
      LEFT JOIN public.unidades u ON u.id=d.unidad_id LEFT JOIN public.clientes c ON c.id=u.cliente_id WHERE o.id=$1::uuid`, [id]);
    if (!result.rows[0]) return null;
    const [services, files, versions, quotedSpecifications] = await Promise.all([
      executor.query<{ tipo_servicio: string }>("SELECT tipo_servicio FROM public.documentos_cortos_tipos_servicio WHERE documento_corto_id=$1::uuid ORDER BY tipo_servicio", [result.rows[0].documento_corto_id]),
      executor.query<Record<string, unknown>>(`SELECT id,categoria,nombre_archivo,tipo_contenido,tamano_bytes,sha256,descripcion,subida_en,eliminada_en
        FROM public.ordenes_fabricacion_archivos WHERE orden_fabricacion_id=$1::uuid ORDER BY subida_en DESC,id`, [id]),
      executor.query<Record<string, unknown>>(`SELECT id,numero_version,revision_borrador,creada_en FROM public.versiones_fabricacion
        WHERE orden_fabricacion_id=$1::uuid ORDER BY numero_version DESC LIMIT 1`, [id]),
      executor.query<Record<string, unknown>>(`SELECT 'COT-'||lpad(q.folio::text,6,'0') AS folio_cotizacion,r.numero_revision,
          cc.descripcion_snapshot AS descripcion_cotizada,
          body.codigo AS tipo_carroceria_codigo,body.nombre AS tipo_carroceria,
          config.largo_exterior_pies AS largo_pies,config.ancho_exterior_pies AS ancho_pies,
          config.altura_exterior_m AS alto_metros
        FROM public.ordenes_fabricacion o
        JOIN public.cotizacion_aceptaciones a ON a.documento_corto_id=o.documento_corto_id
        JOIN public.cotizacion_revisiones r ON r.id=a.revision_id AND r.cotizacion_id=a.cotizacion_id AND r.estado='ACEPTADA'
        JOIN public.cotizaciones q ON q.id=a.cotizacion_id
        JOIN public.cotizacion_conceptos cc ON cc.revision_id=r.id AND cc.tipo='CARROCERIA'
        JOIN public.catalogo_configuraciones config ON config.id=cc.configuracion_id
        JOIN public.catalogo_tipos_carroceria body ON body.id=config.tipo_carroceria_id
        WHERE o.id=$1::uuid ORDER BY a.aceptada_en,q.folio,r.numero_revision,cc.id`, [id]),
    ]);
    return { ...result.rows[0], tipos_servicio: services.rows.map((row) => row.tipo_servicio), evidencias: files.rows, ultima_version_detalle: versions.rows[0] ?? null, especificaciones_cotizadas: quotedSpecifications.rows };
  }

  private readUploadTicket(orderId: string, evidenceId: string, ticket: string, actor: AuthenticatedUser): TicketPayload {
    if (!env.supabaseStorageKey || typeof ticket !== "string") throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket");
    const [payload, signature, extra] = ticket.split(".");
    if (!payload || !signature || extra) throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket");
    const expected = createHmac("sha256", env.supabaseStorageKey).update(payload).digest();
    let received: Buffer;
    try { received = Buffer.from(signature, "base64url"); } catch { throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket"); }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket");
    let parsed: TicketPayload;
    try { parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TicketPayload; }
    catch { throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket"); }
    const ext = evidenceExtension(parsed.contentType);
    if (!ext || parsed.id !== evidenceId || parsed.orderId !== orderId || parsed.actorId !== actor.id || parsed.expires < Math.floor(Date.now() / 1000)
      || parsed.path !== `ordenes-fabricacion/${orderId}/${evidenceId}.${ext}` || !["fotografia", "plano", "documento_tecnico"].includes(parsed.category)) {
      throw new HttpError(403, "upload_ticket expiró o no pertenece a esta operación.", "upload_ticket_forbidden");
    }
    return parsed;
  }

  private safeEvidence(row: Record<string, unknown>): Record<string, unknown> {
    const { ruta_storage: _privatePath, subida_por: _actor, ...safe } = row;
    return { ...safe, tamano_bytes: safe.tamano_bytes === null || safe.tamano_bytes === undefined ? safe.tamano_bytes : Number(safe.tamano_bytes) };
  }

  private async compensateUpload(path: string): Promise<void> {
    try {
      const removed = await this.storage().remove([path]);
      if (removed.error) throw new Error("Storage cleanup failed");
    } catch {
      throw new HttpError(502, "No se pudo retirar el archivo rechazado; requiere revisión operativa.", "storage_cleanup_failed");
    }
  }

  private matchesSignature(mime: string, bytes: Buffer): boolean {
    if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (mime === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (mime === "application/pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
    return false;
  }
}
