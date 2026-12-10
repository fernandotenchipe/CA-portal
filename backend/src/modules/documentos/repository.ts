import type { Pool, PoolClient } from "pg";
import { HttpError } from "../../errors.js";
import { withActorTransaction } from "../../services/actor-transaction.js";
import { getDatabasePool } from "../../services/database.js";
import { businessPermissions, hasPermission } from "../../middleware/authorization.js";
import type { AuthenticatedUser } from "../../types/auth.js";
import type { DocumentoCortoRecord, DocumentoListFilters, Page } from "../../types/business.js";
import type { DocumentoCreateInput, DocumentoUpdateInput } from "../../validations/index.js";
import type { InventoryElementInput, InventoryCreateInput, ReceptionInput, HandoffInput } from "./fisica-validation.js";

type SqlConnection = Pick<Pool, "query" | "connect">;
type SqlExecutor = Pick<PoolClient, "query">;
type DocumentoRow = DocumentoCortoRecord;

const selectColumns = `d.id, d.folio_fisico, d.folio_fisico_normalizado, d.unidad_id,
  u.cliente_id, c.nombre AS cliente_nombre, u.numero_serie, d.estado_trabajo,
  d.finalizado_en, d.observaciones, d.fecha_documento, d.creado_en,
  d.actualizado_en, d.cancelado_en, CASE WHEN r.id IS NULL THEN NULL ELSE to_jsonb(r) - 'id' - 'documento_corto_id' - 'recibido_por_usuario_id' - 'persona_entrega_usuario_id' - 'persona_recibe_vehiculo_usuario_id' END AS recepcion`;
const joinSql = `FROM public.documentos_cortos d
  JOIN public.unidades u ON u.id = d.unidad_id
  LEFT JOIN public.clientes c ON c.id = u.cliente_id
  LEFT JOIN public.documentos_cortos_recepcion r ON r.documento_corto_id = d.id`;
const editableFields = ["folio_fisico", "unidad_id", "observaciones", "fecha_documento"] as const;

export class DocumentoRepository {
  constructor(private readonly injectedPool?: SqlConnection) {}

  private pool(): SqlConnection { return this.injectedPool ?? getDatabasePool(); }

  async list(filters: DocumentoListFilters): Promise<Page<DocumentoCortoRecord>> {
    const pool = this.pool();
    const where: string[] = [];
    const values: unknown[] = [];
    const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
    if (filters.folio_fisico) {
      const parameter = bind(filters.folio_fisico);
      where.push(`EXISTS (SELECT 1 FROM public.folios_fisicos_reservados fr
        WHERE fr.documento_corto_id = d.id AND fr.folio_normalizado = ${parameter})`);
    }
    if (filters.q) {
      const textParameter = bind(filters.q.toLocaleLowerCase("es-MX"));
      const folioParameter = bind(filters.q.replace(/\s+/gu, "").toLocaleUpperCase("es-MX"));
      where.push(`(position(${folioParameter} in d.folio_fisico_normalizado) > 0
        OR position(${textParameter} in lower(concat_ws(' ', u.numero_serie, c.nombre, u.marca, u.modelo))) > 0)`);
    }
    if (filters.cliente_id) where.push(`c.id = ${bind(filters.cliente_id)}::uuid`);
    if (filters.unidad_id) where.push(`d.unidad_id = ${bind(filters.unidad_id)}::uuid`);
    if (filters.estado_trabajo) where.push(`d.estado_trabajo = ${bind(filters.estado_trabajo)}`);
    if (filters.cancelada !== null) where.push(`(d.cancelado_en IS NOT NULL) = ${bind(filters.cancelada)}`);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const count = await pool.query<{ total: string }>(`SELECT count(*)::text AS total ${joinSql} ${whereSql}`, values);
    const rows = await pool.query<DocumentoRow>(
      `SELECT ${selectColumns} ${joinSql} ${whereSql}
       ORDER BY d.creado_en DESC, d.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, filters.limit, filters.offset],
    );
    return { data: rows.rows, limit: filters.limit, offset: filters.offset, total: Number(count.rows[0]?.total ?? 0) };
  }

  async getById(id: string): Promise<DocumentoCortoRecord | null> {
    return this.getByIdOn(this.pool(), id);
  }

  async create(input: DocumentoCreateInput, actor: AuthenticatedUser): Promise<DocumentoCortoRecord> {
    const pool = this.pool();
    return withActorTransaction(actor, async (client) => {
      const isIntake = Boolean(input.numero_serie);
      const unitId = isIntake
        ? await this.resolveIntakeUnit(client, input, actor)
        : input.unidad_id!;
      if (!isIntake) await this.assertUnitRelation(client, unitId, input.cliente_id);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.documentos_cortos
          (folio_fisico, unidad_id, observaciones, fecha_documento, creado_por)
         VALUES ($1, $2::uuid, $3, $4::date, $5::uuid) RETURNING id`,
        [input.folio_fisico, unitId, input.observaciones ?? null, input.fecha_documento ?? null, actor.id],
      );
      if (input.recepcion || isIntake) await this.writeReception(client, inserted.rows[0].id, input.recepcion ?? {}, false);
      if (input.inventario) await this.writeInventory(client, inserted.rows[0].id, input.inventario);
      if (input.tipos_servicio?.length) {
        await client.query(
          "INSERT INTO public.documentos_cortos_tipos_servicio(documento_corto_id,tipo_servicio) SELECT $1::uuid,x FROM unnest($2::text[]) x",
          [inserted.rows[0].id, input.tipos_servicio],
        );
      }
      const created = await this.getByIdOn(client, inserted.rows[0].id);
      if (!created) throw new Error("La hoja insertada no pudo consultarse dentro de su transacción.");
      return created;
    }, pool);
  }

  async update(id: string, input: DocumentoUpdateInput, actor: AuthenticatedUser): Promise<DocumentoCortoRecord | null> {
    const pool = this.pool();
    return withActorTransaction(actor, async (client) => {
      const locked = await client.query<DocumentoRow>(
        `SELECT ${selectColumns} ${joinSql} WHERE d.id = $1::uuid FOR UPDATE OF d`, [id],
      );
      const current = locked.rows[0];
      if (!current) return null;
      if (Object.hasOwn(input, "cliente_id")) {
        await this.assertUnitRelation(client, input.unidad_id ?? current.unidad_id, input.cliente_id);
      } else if (Object.hasOwn(input, "unidad_id")) {
        await this.assertUnitRelation(client, input.unidad_id!);
      }

      const changes = editableFields.filter((field) => Object.hasOwn(input, field) && input[field] !== current[field]);
      const effectiveChanges = changes.filter((field) => field !== "folio_fisico"
        || (input.folio_fisico as string).replace(/\s+/gu, "").toUpperCase() !== current.folio_fisico_normalizado);
      if (effectiveChanges.length === 0) return current;
      const folioOnly = effectiveChanges.every((field) => field === "folio_fisico");
      if ((current.estado_trabajo === "finalizado" || current.cancelado_en !== null) && !folioOnly) {
        throw new HttpError(409, "La hoja está finalizada o cancelada; solo se permite corregir su folio.", "document_read_only");
      }

      const assignments = effectiveChanges.map((field, index) => `${field} = $${index + 1}${field === "unidad_id" ? "::uuid" : field === "fecha_documento" ? "::date" : ""}`);
      const values = effectiveChanges.map((field) => input[field]);
      values.push(id);
      await client.query(
        `UPDATE public.documentos_cortos SET ${assignments.join(", ")}, actualizado_en = clock_timestamp()
         WHERE id = $${values.length}::uuid`, values,
      );
      return this.getByIdOn(client, id);
    }, pool);
  }

  async finalize(id: string, actor: AuthenticatedUser, handoff?: HandoffInput): Promise<DocumentoCortoRecord | null> {
    const pool = this.pool();
    return withActorTransaction(actor, async (client) => {
      const current = await client.query<DocumentoRow>(
        `SELECT ${selectColumns} ${joinSql} WHERE d.id = $1::uuid FOR UPDATE OF d`, [id],
      );
      const document = current.rows[0];
      if (!document) return null;
      if (document.cancelado_en !== null) throw new HttpError(409, "No se puede finalizar una hoja cancelada.", "document_canceled");
      if (document.estado_trabajo === "finalizado") {
        if (handoff && Object.keys(handoff).length && !await this.handoffMatches(client, id, handoff)) {
          throw new HttpError(409, "La hoja ya está finalizada y sus datos de entrega no se pueden cambiar.", "document_read_only");
        }
        return document;
      }
      if (handoff && Object.keys(handoff).length) await this.writeReception(client, id, handoff, true);
      await client.query(
        "UPDATE public.documentos_cortos SET estado_trabajo = 'finalizado', actualizado_en = clock_timestamp() WHERE id = $1::uuid",
        [id],
      );
      return this.getByIdOn(client, id);
    }, pool);
  }

  private async writeReception(executor: SqlExecutor, id: string, input: ReceptionInput | HandoffInput, isHandoff: boolean): Promise<void> {
    // A first reception snapshots the validated current masters exactly once.
    await executor.query(`INSERT INTO public.documentos_cortos_recepcion (
      documento_corto_id, cliente_id_snapshot, cliente_nombre_snapshot, cliente_telefono_snapshot, cliente_correo_snapshot,
      tipo_camion_snapshot, marca_snapshot, modelo_snapshot, anio_snapshot, numero_serie_snapshot, placas_snapshot, color_snapshot, chasis_snapshot
    ) SELECT d.id, c.id, c.nombre, c.telefono, c.correo, u.tipo_camion, u.marca, u.modelo, u.anio, u.numero_serie, u.placas, u.color, u.chasis
      FROM public.documentos_cortos d JOIN public.unidades u ON u.id=d.unidad_id
      LEFT JOIN public.clientes c ON c.id=u.cliente_id WHERE d.id=$1::uuid
    ON CONFLICT (documento_corto_id) DO NOTHING`, [id]);
    if (isHandoff) {
      const handoff = input as HandoffInput;
      const assignments: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown, cast = "") => { values.push(value); assignments.push(`${column}=$${values.length}${cast}`); };
      if (handoff.persona_entrega) {
        if (Object.hasOwn(handoff.persona_entrega, "usuario_id")) add("persona_entrega_usuario_id", handoff.persona_entrega.usuario_id ?? null, "::uuid");
        if (Object.hasOwn(handoff.persona_entrega, "nombre")) add("persona_entrega_nombre", handoff.persona_entrega.nombre ?? null);
      }
      if (handoff.persona_recibe_vehiculo) {
        if (Object.hasOwn(handoff.persona_recibe_vehiculo, "usuario_id")) add("persona_recibe_vehiculo_usuario_id", handoff.persona_recibe_vehiculo.usuario_id ?? null, "::uuid");
        if (Object.hasOwn(handoff.persona_recibe_vehiculo, "nombre")) add("persona_recibe_vehiculo_nombre", handoff.persona_recibe_vehiculo.nombre ?? null);
      }
      if (Object.hasOwn(handoff, "observaciones")) add("observaciones_entrega", handoff.observaciones ?? null);
      if (assignments.length) {
        values.push(id);
        await executor.query(`UPDATE public.documentos_cortos_recepcion SET ${assignments.join(", ")}, actualizado_en=clock_timestamp() WHERE documento_corto_id=$${values.length}::uuid`, values);
      }
      return;
    }
    const rec = input as ReceptionInput;
    const assignments: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown, cast = "") => { values.push(value); assignments.push(`${column}=$${values.length}${cast}`); };
    const scalar: Array<[keyof ReceptionInput, string, string?]> = [
      ["agencia", "agencia"], ["vendedor", "vendedor"], ["tipo_combustible", "tipo_combustible"],
      ["nivel_combustible_porcentaje", "nivel_combustible_porcentaje", "::smallint"],
      ["condiciones_ingreso", "condiciones_ingreso"], ["observaciones_recepcion", "observaciones_recepcion"],
    ];
    for (const [key, column, cast] of scalar) if (Object.hasOwn(rec, key)) add(column, rec[key] ?? null, cast ?? "");
    if (rec.recibido_por) {
      if (Object.hasOwn(rec.recibido_por, "usuario_id")) add("recibido_por_usuario_id", rec.recibido_por.usuario_id ?? null, "::uuid");
      if (Object.hasOwn(rec.recibido_por, "nombre")) add("recibido_por_nombre", rec.recibido_por.nombre ?? null);
    }
    if (assignments.length) {
      values.push(id);
      await executor.query(`UPDATE public.documentos_cortos_recepcion SET ${assignments.join(", ")}, actualizado_en=clock_timestamp() WHERE documento_corto_id=$${values.length}::uuid`, values);
    }
  }

  private async handoffMatches(executor: SqlExecutor, id: string, input: HandoffInput): Promise<boolean> {
    const result = await executor.query<Record<string, unknown>>(`SELECT * FROM public.documentos_cortos_recepcion WHERE documento_corto_id=$1::uuid`, [id]);
    const row = result.rows[0];
    // Idempotent body retries are accepted only when explicitly supplied values match.
    const pairs: Array<[unknown, unknown]> = [];
    if (input.persona_entrega) {
      if (Object.hasOwn(input.persona_entrega, "usuario_id")) pairs.push([row?.persona_entrega_usuario_id ?? null, input.persona_entrega.usuario_id ?? null]);
      if (Object.hasOwn(input.persona_entrega, "nombre")) pairs.push([row?.persona_entrega_nombre ?? null, input.persona_entrega.nombre ?? null]);
    }
    if (input.persona_recibe_vehiculo) {
      if (Object.hasOwn(input.persona_recibe_vehiculo, "usuario_id")) pairs.push([row?.persona_recibe_vehiculo_usuario_id ?? null, input.persona_recibe_vehiculo.usuario_id ?? null]);
      if (Object.hasOwn(input.persona_recibe_vehiculo, "nombre")) pairs.push([row?.persona_recibe_vehiculo_nombre ?? null, input.persona_recibe_vehiculo.nombre ?? null]);
    }
    if (Object.hasOwn(input, "observaciones")) pairs.push([row?.observaciones_entrega ?? null, input.observaciones ?? null]);
    return pairs.every(([left, right]) => String(left ?? "") === String(right ?? ""));
  }

  private async writeInventory(executor: SqlExecutor, documentId: string, input: InventoryCreateInput): Promise<void> {
    const version = await executor.query<{ id: string }>("SELECT id FROM public.inventario_checklist_versiones WHERE id=$1::uuid AND estado='publicada' FOR SHARE", [input.checklist_version_id]);
    if (!version.rows[0]) throw new HttpError(422, "La versión del checklist no está publicada.", "checklist_not_published");
    const inventory = await executor.query<{ id: string }>(`INSERT INTO public.documentos_cortos_inventarios (documento_corto_id, checklist_version_id)
      VALUES ($1::uuid,$2::uuid) RETURNING id`, [documentId, input.checklist_version_id]);
    const inventoryId = inventory.rows[0].id;
    await executor.query(`INSERT INTO public.documentos_cortos_inventario_elementos
      (inventario_id,checklist_version_id,checklist_elemento_id,codigo_snapshot,etiqueta_snapshot)
      SELECT $1::uuid,$2::uuid,id,codigo,etiqueta FROM public.inventario_checklist_elementos WHERE version_id=$2::uuid`, [inventoryId, input.checklist_version_id]);
    for (const item of input.elementos) await this.insertInventoryElement(executor, inventoryId, input.checklist_version_id, item);
  }

  private async insertInventoryElement(executor: SqlExecutor, inventoryId: string, versionId: string, item: InventoryElementInput): Promise<void> {
    if (item.elemento_adicional) {
      const state = item.estado_codigo ? await executor.query<{ etiqueta: string }>("SELECT etiqueta FROM public.inventario_estados WHERE codigo=$1", [item.estado_codigo]) : { rows: [] };
      await executor.query(`INSERT INTO public.documentos_cortos_inventario_elementos
        (inventario_id, checklist_version_id, codigo_snapshot, etiqueta_snapshot, estado_codigo, estado_etiqueta_snapshot, observaciones)
        VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7)`, [inventoryId, versionId, item.elemento_adicional.codigo, item.elemento_adicional.etiqueta, item.estado_codigo ?? null, state.rows[0]?.etiqueta ?? null, item.observaciones ?? null]);
      return;
    }
    const element = await executor.query<{ id: string }>("SELECT id FROM public.inventario_checklist_elementos WHERE id=$1::uuid AND version_id=$2::uuid", [item.checklist_elemento_id, versionId]);
    if (!element.rows[0]) throw new HttpError(422, "El elemento no pertenece a la versión seleccionada.", "checklist_element_mismatch");
    const state = item.estado_codigo ? await executor.query<{ etiqueta: string }>("SELECT etiqueta FROM public.inventario_estados WHERE codigo=$1", [item.estado_codigo]) : { rows: [] };
    const updated = await executor.query(`UPDATE public.documentos_cortos_inventario_elementos SET estado_codigo=$1,estado_etiqueta_snapshot=$2,observaciones=$3,actualizado_en=clock_timestamp()
      WHERE inventario_id=$4::uuid AND checklist_version_id=$5::uuid AND checklist_elemento_id=$6::uuid RETURNING id`, [item.estado_codigo ?? null, state.rows[0]?.etiqueta ?? null, item.observaciones ?? null, inventoryId, versionId, item.checklist_elemento_id]);
    if (!updated.rows[0]) throw new HttpError(409, "El elemento no pertenece al inventario inicializado.", "checklist_element_mismatch");
  }

  private async assertUnitRelation(executor: SqlExecutor, unitId: string, clientId?: string): Promise<void> {
    const result = await executor.query<{ cliente_id: string | null }>(
      `SELECT cliente_id FROM public.unidades WHERE id = $1::uuid FOR SHARE`, [unitId],
    );
    if (!result.rows[0]) throw new HttpError(404, "No existe la unidad indicada.", "unit_not_found");
    if (clientId && result.rows[0].cliente_id !== clientId) {
      throw new HttpError(409, "La unidad no pertenece al cliente indicado.", "unit_customer_mismatch");
    }
  }

  private requirePermission(actor: AuthenticatedUser, permission: string): void {
    if (!hasPermission(actor, permission)) {
      throw new HttpError(403, "No tienes permiso para completar el registro de ingreso solicitado.", "permission_denied");
    }
  }

  private async resolveIntakeUnit(executor: SqlExecutor, input: DocumentoCreateInput, actor: AuthenticatedUser): Promise<string> {
    const serial = input.numero_serie!;
    this.requirePermission(actor, businessPermissions.unidades.consultar);
    await executor.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["unidad:numero_serie:" + serial]);
    const found = await executor.query<{ id: string; cliente_id: string | null; activo: boolean }>(
      "SELECT id,cliente_id,activo FROM public.unidades WHERE numero_serie=$1 FOR UPDATE",
      [serial],
    );

    if (found.rows[0]) {
      const unit = found.rows[0];
      if (input.cliente_id && unit.cliente_id && input.cliente_id !== unit.cliente_id) {
        throw new HttpError(409, "La unidad ya está asociada a otro cliente y no se reasignará durante el ingreso.", "unit_customer_mismatch");
      }
      if (input.cliente_nuevo && unit.cliente_id) {
        throw new HttpError(409, "La unidad ya conserva un cliente asociado; no se creará ni reasignará otro cliente.", "unit_customer_mismatch");
      }

      let requestedCustomerId = input.cliente_id ?? null;
      if (input.cliente_nuevo) {
        if (unit.cliente_id || !input.asociar_cliente_a_unidad) {
          throw new HttpError(409, "Confirma explícitamente la asociación del cliente a esta unidad sin cliente.", "explicit_customer_link_required");
        }
        this.requirePermission(actor, businessPermissions.clientes.crear);
        requestedCustomerId = await this.createIntakeCustomer(executor, input.cliente_nuevo);
      }

      if (unit.cliente_id === null && requestedCustomerId) {
        if (!input.asociar_cliente_a_unidad) {
          throw new HttpError(409, "Confirma explícitamente la asociación del cliente a esta unidad.", "explicit_customer_link_required");
        }
        this.requirePermission(actor, businessPermissions.unidades.editar);
        if (!input.cliente_nuevo) this.requirePermission(actor, businessPermissions.clientes.consultar);
        const customer = await executor.query<{ id: string }>("SELECT id FROM public.clientes WHERE id=$1::uuid", [requestedCustomerId]);
        if (!customer.rows[0]) throw new HttpError(404, "No existe el cliente indicado.", "client_not_found");
        await executor.query(
          "UPDATE public.unidades SET cliente_id=$1::uuid,actualizado_en=clock_timestamp() WHERE id=$2::uuid AND cliente_id IS NULL",
          [requestedCustomerId, unit.id],
        );
      } else if (input.asociar_cliente_a_unidad && !requestedCustomerId) {
        throw new HttpError(422, "Selecciona un cliente antes de asociarlo a la unidad.", "required_customer_for_link");
      }

      if (!unit.activo) {
        if (!input.reactivar_unidad) {
          throw new HttpError(409, "La unidad está inactiva. Confirma su reactivación autorizada para continuar.", "unit_reactivation_required");
        }
        this.requirePermission(actor, businessPermissions.unidades.editar);
        await executor.query("UPDATE public.unidades SET activo=true,actualizado_en=clock_timestamp() WHERE id=$1::uuid AND activo=false", [unit.id]);
      } else if (input.reactivar_unidad) {
        throw new HttpError(409, "La unidad ya está activa; actualiza la búsqueda antes de continuar.", "unit_already_active");
      }
      return unit.id;
    }

    if (input.reactivar_unidad || input.asociar_cliente_a_unidad) {
      throw new HttpError(409, "La unidad cambió durante la captura. Busca nuevamente el número de serie.", "unit_lookup_changed");
    }
    this.requirePermission(actor, businessPermissions.unidades.crear);
    let customerId = input.cliente_id ?? null;
    if (input.cliente_nuevo) {
      this.requirePermission(actor, businessPermissions.clientes.crear);
      customerId = await this.createIntakeCustomer(executor, input.cliente_nuevo);
    } else if (customerId) {
      this.requirePermission(actor, businessPermissions.clientes.consultar);
      const customer = await executor.query<{ id: string }>("SELECT id FROM public.clientes WHERE id=$1::uuid", [customerId]);
      if (!customer.rows[0]) throw new HttpError(404, "No existe el cliente indicado.", "client_not_found");
    }
    const vehicle = input.unidad ?? {};
    const inserted = await executor.query<{ id: string }>(
      `INSERT INTO public.unidades (cliente_id,numero_serie,tipo_camion,marca,modelo,anio,placas,color,chasis,activo)
       VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,true) RETURNING id`,
      [customerId, serial, vehicle.tipo_camion ?? null, vehicle.marca ?? null, vehicle.modelo ?? null,
        vehicle.anio ?? null, vehicle.placas ?? null, vehicle.color ?? null, vehicle.chasis ?? null],
    );
    return inserted.rows[0].id;
  }

  private async createIntakeCustomer(executor: SqlExecutor, input: NonNullable<DocumentoCreateInput["cliente_nuevo"]>): Promise<string> {
    const rfc = input.rfc?.trim() || null;
    if (rfc) {
      const normalized = rfc.toLocaleLowerCase("es-MX");
      await executor.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["cliente:rfc:" + normalized]);
      const existing = await executor.query<{ id: string }>(
        "SELECT id FROM public.clientes WHERE rfc IS NOT NULL AND lower(btrim(rfc))=$1 LIMIT 1",
        [normalized],
      );
      if (existing.rows[0]) throw new HttpError(409, "Ya existe un cliente con ese RFC.", "duplicate_rfc");
    }
    const customer = await executor.query<{ id: string }>(
      `INSERT INTO public.clientes(nombre,razon_social,rfc,correo,telefono,activo)
       VALUES($1,$2,$3,$4,$5,true) RETURNING id`,
      [input.nombre, input.razon_social ?? null, rfc, input.correo ?? null, input.telefono ?? null],
    );
    return customer.rows[0].id;
  }

  private async getByIdOn(executor: SqlExecutor, id: string): Promise<DocumentoCortoRecord | null> {
    const result = await executor.query<DocumentoRow>(
      `SELECT ${selectColumns} ${joinSql} WHERE d.id = $1::uuid`, [id],
    );
    return result.rows[0] ?? null;
  }
}
