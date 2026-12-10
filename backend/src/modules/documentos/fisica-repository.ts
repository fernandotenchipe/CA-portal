import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "../../errors.js";
import { env } from "../../config/env.js";
import { withActorTransaction } from "../../services/actor-transaction.js";
import { getDatabasePool } from "../../services/database.js";
import type { AuthenticatedUser } from "../../types/auth.js";
import { validateAcceptance, validateEvidenceUpload, validateInventoryCreate, validateInventoryElement, validateReception, type InventoryElementInput } from "./fisica-validation.js";

type SqlConnection = Pick<Pool, "query" | "connect">;
type Executor = Pick<PoolClient, "query">;
type EvidenceStorage = ReturnType<SupabaseClient["storage"]["from"]>;
const bucketName = "ca-portal-evidencias";
const permittedMimeTypes = new Set(env.evidenceAllowedMimeTypes);
const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

export class FisicaRepository {
  private storageClient?: SupabaseClient;
  constructor(private readonly injectedPool?: SqlConnection, private readonly injectedStorage?: EvidenceStorage) {}
  private pool(): SqlConnection { return this.injectedPool ?? getDatabasePool(); }
  private storage(): EvidenceStorage {
    if (this.injectedStorage) return this.injectedStorage;
    if (!env.supabaseUrl || !env.supabaseStorageKey) throw new HttpError(503, "La carga de evidencias no está configurada.", "storage_not_configured");
    this.storageClient ??= createClient(env.supabaseUrl, env.supabaseStorageKey, { auth: { persistSession: false, autoRefreshToken: false } });
    return this.storageClient.storage.from(bucketName);
  }

  async getReception(documentId: string): Promise<Record<string, unknown> | null> {
    const result = await this.pool().query<Record<string, unknown>>(`SELECT to_jsonb(r) - 'id' - 'documento_corto_id' - 'recibido_por_usuario_id' - 'persona_entrega_usuario_id' - 'persona_recibe_vehiculo_usuario_id' AS data
      FROM public.documentos_cortos_recepcion r WHERE r.documento_corto_id=$1::uuid`, [documentId]);
    return result.rows[0]?.data as Record<string, unknown> | null ?? null;
  }
  async updateReception(documentId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown> | null> {
    const input = validateReception(raw);
    return withActorTransaction(actor, async (client) => {
      const document = await this.lockEditableDocument(client, documentId);
      if (!document) return null;
      await client.query(`INSERT INTO public.documentos_cortos_recepcion (
        documento_corto_id, cliente_id_snapshot, cliente_nombre_snapshot, cliente_telefono_snapshot, cliente_correo_snapshot,
        tipo_camion_snapshot, marca_snapshot, modelo_snapshot, anio_snapshot, numero_serie_snapshot, placas_snapshot, color_snapshot, chasis_snapshot
      ) SELECT d.id,c.id,c.nombre,c.telefono,c.correo,u.tipo_camion,u.marca,u.modelo,u.anio,u.numero_serie,u.placas,u.color,u.chasis
        FROM public.documentos_cortos d JOIN public.unidades u ON u.id=d.unidad_id LEFT JOIN public.clientes c ON c.id=u.cliente_id WHERE d.id=$1::uuid
        ON CONFLICT (documento_corto_id) DO NOTHING`, [documentId]);
      const sets: string[] = []; const values: unknown[] = [];
      const add = (column: string, value: unknown, cast = "") => { values.push(value); sets.push(`${column}=$${values.length}${cast}`); };
      for (const [key, column, cast] of [["agencia", "agencia", ""], ["vendedor", "vendedor", ""], ["tipo_combustible", "tipo_combustible", ""], ["nivel_combustible_porcentaje", "nivel_combustible_porcentaje", "::smallint"], ["condiciones_ingreso", "condiciones_ingreso", ""], ["observaciones_recepcion", "observaciones_recepcion", ""]] as const) {
        if (Object.hasOwn(input, key)) add(column, input[key] ?? null, cast);
      }
      if (input.recibido_por) {
        if (Object.hasOwn(input.recibido_por, "usuario_id")) add("recibido_por_usuario_id", input.recibido_por.usuario_id ?? null, "::uuid");
        if (Object.hasOwn(input.recibido_por, "nombre")) add("recibido_por_nombre", input.recibido_por.nombre ?? null);
      }
      if (sets.length) {
        values.push(documentId);
        await client.query(`UPDATE public.documentos_cortos_recepcion SET ${sets.join(",")},actualizado_en=clock_timestamp() WHERE documento_corto_id=$${values.length}::uuid`, values);
      }
      const current = await client.query<Record<string, unknown>>(`SELECT to_jsonb(r) - 'id' - 'documento_corto_id' - 'recibido_por_usuario_id' - 'persona_entrega_usuario_id' - 'persona_recibe_vehiculo_usuario_id' AS data
        FROM public.documentos_cortos_recepcion r WHERE r.documento_corto_id=$1::uuid`, [documentId]);
      return current.rows[0]?.data as Record<string, unknown> | null ?? null;
    }, this.pool());
  }

  async getInventory(documentId: string): Promise<Record<string, unknown> | null> {
    const head = await this.pool().query<Record<string, unknown>>("SELECT id,documento_corto_id,checklist_version_id,creado_en FROM public.documentos_cortos_inventarios WHERE documento_corto_id=$1::uuid", [documentId]);
    if (!head.rows[0]) return null;
    const elements = await this.pool().query<Record<string, unknown>>(`SELECT id,checklist_elemento_id,codigo_snapshot,etiqueta_snapshot,estado_codigo,estado_etiqueta_snapshot,observaciones,creado_en,actualizado_en
      FROM public.documentos_cortos_inventario_elementos WHERE inventario_id=$1::uuid ORDER BY checklist_elemento_id NULLS LAST,codigo_snapshot`, [head.rows[0].id]);
    return { ...head.rows[0], elementos: elements.rows };
  }
  async createInventory(documentId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const input = validateInventoryCreate(raw);
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      const published = await client.query("SELECT id FROM public.inventario_checklist_versiones WHERE id=$1::uuid AND estado='publicada' FOR SHARE", [input.checklist_version_id]);
      if (!published.rows[0]) throw new HttpError(422, "La versión del checklist no está publicada.", "checklist_not_published");
      const inventory = await client.query<{ id: string }>("INSERT INTO public.documentos_cortos_inventarios (documento_corto_id,checklist_version_id) VALUES ($1::uuid,$2::uuid) RETURNING id", [documentId, input.checklist_version_id]);
      await client.query(`INSERT INTO public.documentos_cortos_inventario_elementos
        (inventario_id,checklist_version_id,checklist_elemento_id,codigo_snapshot,etiqueta_snapshot)
        SELECT $1::uuid,$2::uuid,id,codigo,etiqueta FROM public.inventario_checklist_elementos WHERE version_id=$2::uuid`, [inventory.rows[0].id, input.checklist_version_id]);
      for (const element of input.elementos) await this.insertElement(client, inventory.rows[0].id, input.checklist_version_id, element);
      return (await this.getInventoryOn(client, documentId))!;
    }, this.pool());
  }
  async getChecklists(): Promise<Record<string, unknown>[]> {
    const versions = await this.pool().query<Record<string, unknown>>("SELECT id,codigo,version,nombre,publicada_en FROM public.inventario_checklist_versiones WHERE estado='publicada' ORDER BY codigo,version DESC");
    const output: Record<string, unknown>[] = [];
    for (const version of versions.rows) {
      const elements = await this.pool().query<Record<string, unknown>>("SELECT id,codigo,etiqueta,orden FROM public.inventario_checklist_elementos WHERE version_id=$1::uuid ORDER BY orden", [version.id]);
      output.push({ ...version, elementos: elements.rows });
    }
    return output;
  }
  async getInventoryStates(): Promise<Record<string, unknown>[]> {
    const result = await this.pool().query<Record<string, unknown>>("SELECT codigo,etiqueta,orden FROM public.inventario_estados ORDER BY orden");
    return result.rows;
  }
  async updateInventoryElement(documentId: string, elementId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown> | null> {
    const input = validateInventoryElement(raw, "update");
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) return null;
      const existing = await client.query<Record<string, unknown>>(`SELECT e.id FROM public.documentos_cortos_inventario_elementos e
        JOIN public.documentos_cortos_inventarios i ON i.id=e.inventario_id WHERE i.documento_corto_id=$1::uuid AND e.id=$2::uuid FOR UPDATE OF e`, [documentId, elementId]);
      if (!existing.rows[0]) throw new HttpError(404, "No existe el elemento de inventario indicado.", "inventory_element_not_found");
      const sets: string[] = []; const values: unknown[] = [];
      if (Object.hasOwn(input, "estado_codigo")) {
        values.push(input.estado_codigo ?? null); sets.push(`estado_codigo=$${values.length}`);
        const state = input.estado_codigo ? await client.query<{ etiqueta: string }>("SELECT etiqueta FROM public.inventario_estados WHERE codigo=$1", [input.estado_codigo]) : { rows: [] };
        values.push(state.rows[0]?.etiqueta ?? null); sets.push(`estado_etiqueta_snapshot=$${values.length}`);
      }
      if (Object.hasOwn(input, "observaciones")) { values.push(input.observaciones ?? null); sets.push(`observaciones=$${values.length}`); }
      values.push(elementId);
      const result = await client.query<Record<string, unknown>>(`UPDATE public.documentos_cortos_inventario_elementos SET ${sets.join(",")},actualizado_en=clock_timestamp() WHERE id=$${values.length}::uuid RETURNING *`, values);
      return result.rows[0] ?? null;
    }, this.pool());
  }
  private async insertElement(client: Executor, inventoryId: string, versionId: string, item: InventoryElementInput): Promise<void> {
    const code = item.elemento_adicional?.codigo; const label = item.elemento_adicional?.etiqueta; let catalogId: string | null = null;
    if (!item.elemento_adicional) {
      const row = await client.query<{ id: string }>("SELECT id FROM public.inventario_checklist_elementos WHERE id=$1::uuid AND version_id=$2::uuid", [item.checklist_elemento_id, versionId]);
      if (!row.rows[0]) throw new HttpError(422, "El elemento no pertenece a la versión seleccionada.", "checklist_element_mismatch");
      catalogId = item.checklist_elemento_id ?? null;
    }
    const state = item.estado_codigo ? await client.query<{ etiqueta: string }>("SELECT etiqueta FROM public.inventario_estados WHERE codigo=$1", [item.estado_codigo]) : { rows: [] };
    if (catalogId) {
      const updated = await client.query(`UPDATE public.documentos_cortos_inventario_elementos SET estado_codigo=$1,estado_etiqueta_snapshot=$2,observaciones=$3,actualizado_en=clock_timestamp()
        WHERE inventario_id=$4::uuid AND checklist_version_id=$5::uuid AND checklist_elemento_id=$6::uuid RETURNING id`, [item.estado_codigo ?? null, state.rows[0]?.etiqueta ?? null, item.observaciones ?? null, inventoryId, versionId, catalogId]);
      if (!updated.rows[0]) throw new HttpError(409, "El elemento no pertenece al inventario inicializado.", "checklist_element_mismatch");
      return;
    }
    await client.query(`INSERT INTO public.documentos_cortos_inventario_elementos
      (inventario_id,checklist_version_id,codigo_snapshot,etiqueta_snapshot,estado_codigo,estado_etiqueta_snapshot,observaciones)
      VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7)`, [inventoryId, versionId, code, label, item.estado_codigo ?? null, state.rows[0]?.etiqueta ?? null, item.observaciones ?? null]);
  }
  private async getInventoryOn(executor: Executor, documentId: string): Promise<Record<string, unknown> | null> {
    const head = await executor.query<Record<string, unknown>>("SELECT id,documento_corto_id,checklist_version_id,creado_en FROM public.documentos_cortos_inventarios WHERE documento_corto_id=$1::uuid", [documentId]);
    if (!head.rows[0]) return null;
    const items = await executor.query<Record<string, unknown>>("SELECT id,checklist_elemento_id,codigo_snapshot,etiqueta_snapshot,estado_codigo,estado_etiqueta_snapshot,observaciones,creado_en,actualizado_en FROM public.documentos_cortos_inventario_elementos WHERE inventario_id=$1::uuid ORDER BY checklist_elemento_id NULLS LAST,codigo_snapshot", [head.rows[0].id]);
    return { ...head.rows[0], elementos: items.rows };
  }
  async addInventoryElement(documentId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const input = validateInventoryElement(raw, "additional");
    if (!input.elemento_adicional) throw new HttpError(422, "elemento_adicional es obligatorio.", "required_field");
    const additional = input.elemento_adicional;
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      const inv = await client.query<{ id: string; checklist_version_id: string }>("SELECT id,checklist_version_id FROM public.documentos_cortos_inventarios WHERE documento_corto_id=$1::uuid FOR SHARE", [documentId]);
      if (!inv.rows[0]) throw new HttpError(409, "La hoja no tiene un inventario versionado.", "inventory_not_initialized");
      const state = input.estado_codigo ? await client.query<{ etiqueta: string }>("SELECT etiqueta FROM public.inventario_estados WHERE codigo=$1", [input.estado_codigo]) : { rows: [] };
      const inserted = await client.query<Record<string, unknown>>(`INSERT INTO public.documentos_cortos_inventario_elementos
        (inventario_id,checklist_version_id,codigo_snapshot,etiqueta_snapshot,estado_codigo,estado_etiqueta_snapshot,observaciones)
        VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7) RETURNING *`, [inv.rows[0].id, inv.rows[0].checklist_version_id, additional.codigo, additional.etiqueta, input.estado_codigo ?? null, state.rows[0]?.etiqueta ?? null, input.observaciones ?? null]);
      return inserted.rows[0];
    }, this.pool());
  }

  async listAcceptances(documentId: string): Promise<Record<string, unknown>[]> {
    const result = await this.pool().query<Record<string, unknown>>("SELECT id,version_texto,texto_aceptado,aceptante_nombre,aceptante_tipo,firma_archivo_id,aceptado_en FROM public.documentos_cortos_aceptaciones WHERE documento_corto_id=$1::uuid ORDER BY aceptado_en,id", [documentId]);
    return result.rows;
  }
  async createAcceptance(documentId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const input = validateAcceptance(raw);
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      const result = await client.query<Record<string, unknown>>(`INSERT INTO public.documentos_cortos_aceptaciones
        (documento_corto_id,version_texto,texto_aceptado,aceptante_nombre,aceptante_tipo,firma_archivo_id)
        VALUES ($1::uuid,$2,$3,$4,$5,$6::uuid) RETURNING id,version_texto,texto_aceptado,aceptante_nombre,aceptante_tipo,firma_archivo_id,aceptado_en`,
      [documentId, input.version_texto, input.texto_aceptado, input.aceptante_nombre ?? null, input.aceptante_tipo ?? null, input.firma_archivo_id ?? null]);
      return result.rows[0];
    }, this.pool());
  }

  async listEvidence(documentId: string): Promise<Record<string, unknown>[]> {
    const result = await this.pool().query<Record<string, unknown>>(`SELECT a.id AS archivo_id,e.id AS evidencia_id,a.categoria,a.descripcion,e.nombre_archivo,e.tipo_contenido,e.tamano_bytes,e.sha256,e.subida_en
      FROM public.documentos_cortos_archivos a JOIN public.evidencias e ON e.id=a.evidencia_id
      WHERE a.documento_corto_id=$1::uuid AND e.eliminada_en IS NULL ORDER BY a.creado_en DESC`, [documentId]);
    return result.rows.map((row) => ({
      ...row,
      tamano_bytes: row.tamano_bytes === null ? null : Number(row.tamano_bytes),
    }));
  }
  async requestEvidenceUpload(documentId: string, raw: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    const input = validateEvidenceUpload(raw);
    if (!permittedMimeTypes.has(input.tipo_contenido)) throw new HttpError(415, "El tipo de archivo no está permitido.", "unsupported_file_type");
    const id = randomUUID(); const path = `${documentId}/${id}.${extensions[input.tipo_contenido]}`;
    const doc = await this.pool().query("SELECT id FROM public.documentos_cortos WHERE id=$1::uuid AND estado_trabajo='en_construccion' AND cancelado_en IS NULL", [documentId]);
    if (!doc.rows[0]) throw new HttpError(409, "La hoja no admite cargas en su estado actual.", "document_read_only");
    const storage = this.storage();
    const signed = await storage.createSignedUploadUrl(path, { upsert: false });
    if (signed.error || !signed.data) {
      throw new HttpError(502, "No se pudo solicitar una carga temporal.", "storage_upload_url_failed");
    }
    const expires = Math.floor(Date.now() / 1000) + env.evidenceSignedUrlSeconds;
    const payload = Buffer.from(JSON.stringify({ id, documentId, path, actorId: actor.id, category: input.categoria, name: input.nombre_archivo, contentType: input.tipo_contenido, expires })).toString("base64url");
    const signature = createHmac("sha256", env.supabaseStorageKey!).update(payload).digest("base64url");
    return { evidencia_id: id, categoria: input.categoria, upload_url: signed.data.signedUrl, token: signed.data.token, upload_ticket: `${payload}.${signature}`, expires_in_seconds: env.evidenceSignedUrlSeconds };
  }
  async confirmEvidence(documentId: string, evidenceId: string, rawTicket: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>> {
    if (typeof rawTicket !== "string") throw new HttpError(422, "upload_ticket es obligatorio.", "invalid_upload_ticket");
    const [payload, signature, extra] = rawTicket.split(".");
    if (!payload || !signature || extra) throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket");
    const expected = createHmac("sha256", env.supabaseStorageKey ?? "").update(payload).digest();
    let received: Buffer; try { received = Buffer.from(signature, "base64url"); } catch { throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket"); }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket");
    let pending: { id: string; documentId: string; path: string; actorId: string; category: string; name: string; contentType: string; expires: number };
    try { pending = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof pending; } catch { throw new HttpError(422, "upload_ticket no es válido.", "invalid_upload_ticket"); }
    if (pending.id !== evidenceId || pending.documentId !== documentId || pending.actorId !== actor.id || pending.expires < Math.floor(Date.now() / 1000)) throw new HttpError(403, "upload_ticket expiró o no pertenece a esta operación.", "upload_ticket_forbidden");
    const storage = this.storage();
    const info = await storage.info(pending.path);
    if (info.error || !info.data) throw new HttpError(422, "El objeto aún no está disponible en Storage.", "uploaded_object_missing");
    const contentType = String(info.data.contentType ?? "").toLowerCase();
    const size = Number(info.data.size ?? 0);
    if (!permittedMimeTypes.has(contentType) || contentType !== pending.contentType || !Number.isSafeInteger(size) || size < 1 || size > env.evidenceMaxBytes) {
      await this.compensateUnconfirmedUpload(pending.path);
      throw new HttpError(size > env.evidenceMaxBytes ? 413 : 415, "El archivo no cumple el tipo o tamaño permitido.", "invalid_uploaded_file");
    }
    const downloaded = await storage.download(pending.path);
    if (downloaded.error || !downloaded.data) throw new HttpError(502, "No se pudo verificar el archivo cargado.", "storage_verification_failed");
    const bytes = Buffer.from(await downloaded.data.arrayBuffer());
    if (bytes.byteLength !== size || bytes.byteLength > env.evidenceMaxBytes || !this.matchesFileSignature(contentType, bytes)) {
      await this.compensateUnconfirmedUpload(pending.path);
      throw new HttpError(bytes.byteLength > env.evidenceMaxBytes ? 413 : 415, "El archivo no coincide con el tipo o tamaño declarado.", "invalid_uploaded_file");
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      const existing = await client.query<Record<string, unknown>>(`SELECT e.id,e.ruta_storage,e.nombre_archivo,e.tipo_contenido,e.tamano_bytes,e.sha256,e.subida_por,a.id AS archivo_id,a.categoria
        FROM public.evidencias e LEFT JOIN public.documentos_cortos_archivos a ON a.evidencia_id=e.id
        WHERE e.id=$1::uuid AND e.documento_corto_id=$2::uuid AND e.eliminada_en IS NULL FOR UPDATE OF e`, [evidenceId, documentId]);
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (row.ruta_storage !== pending.path || row.subida_por !== actor.id || row.sha256 !== sha256 || Number(row.tamano_bytes) !== size || row.categoria !== pending.category || !row.archivo_id) throw new HttpError(409, "La evidencia ya fue confirmada con otros datos.", "evidence_already_confirmed");
        return { archivo_id: row.archivo_id, evidencia_id: evidenceId, categoria: pending.category, nombre_archivo: pending.name, tipo_contenido: contentType, tamano_bytes: size, sha256 };
      }
      await client.query(`INSERT INTO public.evidencias
        (id,documento_corto_id,ruta_storage,nombre_archivo,tipo_contenido,tamano_bytes,sha256,subida_por)
        VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::uuid)`, [evidenceId, documentId, pending.path, pending.name, contentType, size, sha256, actor.id]);
      const link = await client.query<{ id: string }>("INSERT INTO public.documentos_cortos_archivos (documento_corto_id,evidencia_id,categoria) VALUES ($1::uuid,$2::uuid,$3) RETURNING id", [documentId, evidenceId, pending.category]);
      return { archivo_id: link.rows[0].id, evidencia_id: evidenceId, categoria: pending.category, nombre_archivo: pending.name, tipo_contenido: contentType, tamano_bytes: size, sha256 };
    }, this.pool());
  }
  async createEvidenceDownload(documentId: string, evidenceId: string): Promise<Record<string, unknown>> {
    const row = await this.pool().query<{ ruta_storage: string; nombre_archivo: string }>(`SELECT e.ruta_storage,e.nombre_archivo FROM public.evidencias e JOIN public.documentos_cortos_archivos a ON a.evidencia_id=e.id
      WHERE e.id=$1::uuid AND a.documento_corto_id=$2::uuid AND e.eliminada_en IS NULL`, [evidenceId, documentId]);
    if (!row.rows[0]) throw new HttpError(404, "No existe el archivo activo indicado.", "evidence_not_found");
    const signed = await this.storage().createSignedUrl(row.rows[0].ruta_storage, env.evidenceSignedUrlSeconds, { download: row.rows[0].nombre_archivo });
    if (signed.error || !signed.data) throw new HttpError(502, "No se pudo crear una descarga temporal.", "storage_download_url_failed");
    return { download_url: signed.data.signedUrl, expires_in_seconds: env.evidenceSignedUrlSeconds };
  }
  async deleteEvidence(documentId: string, evidenceId: string, actor: AuthenticatedUser): Promise<Record<string, unknown> | null> {
    return this.logicalDeleteEvidence(documentId, evidenceId, actor);
  }
  private async logicalDeleteEvidence(documentId: string, evidenceId: string, actor: AuthenticatedUser): Promise<Record<string, unknown> | null> {
    return withActorTransaction(actor, async (client) => {
      const doc = await this.lockEditableDocument(client, documentId); if (!doc) return null;
      const result = await client.query<Record<string, unknown>>(`UPDATE public.evidencias SET eliminada_por=$1::uuid,eliminada_en=clock_timestamp()
        WHERE id=$2::uuid AND documento_corto_id=$3::uuid AND eliminada_en IS NULL RETURNING id,eliminada_en`, [actor.id, evidenceId, documentId]);
      if (!result.rows[0]) throw new HttpError(404, "No existe la evidencia activa indicada.", "evidence_not_found");
      return result.rows[0];
    }, this.pool());
  }
  private matchesFileSignature(mime: string, bytes: Buffer): boolean {
    if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (mime === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (mime === "application/pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
    return false;
  }
  private async compensateUnconfirmedUpload(path: string): Promise<void> {
    try {
      const result = await this.storage().remove([path]);
      if (result.error) throw new Error("Storage remove failed.");
    } catch {
      throw new HttpError(502, "No se pudo retirar de Storage un archivo rechazado; requiere revisión operativa.", "storage_cleanup_failed");
    }
  }
  private async lockEditableDocument(client: Executor, documentId: string): Promise<{ estado_trabajo: string; cancelado_en: unknown } | null> {
    const result = await client.query<{ estado_trabajo: string; cancelado_en: unknown }>("SELECT estado_trabajo,cancelado_en FROM public.documentos_cortos WHERE id=$1::uuid FOR UPDATE", [documentId]);
    const row = result.rows[0]; if (!row) return null;
    if (row.estado_trabajo !== "en_construccion" || row.cancelado_en !== null) throw new HttpError(409, "La hoja está finalizada o cancelada; sus datos físicos son de solo lectura.", "document_read_only");
    return row;
  }
}
