import type { Pool, PoolClient } from "pg";
import { HttpError } from "../../errors.js";
import { withActorTransaction } from "../../services/actor-transaction.js";
import { validateUuid } from "../../validations/index.js";
import { getDatabasePool } from "../../services/database.js";
import type { AuthenticatedUser } from "../../types/auth.js";
import {
  validateAccessory, validateAccessoryAssignment, validateAccessoryTariff, validateBaseTariff,
  validateCatalogBody, validateCatalogFamily, validateCatalogModel, validateConfiguration,
  validateDraft, validateModelRule, validateQuoteCreate, validateReason,
} from "./validation.js";

type Connection = Pick<Pool, "query" | "connect">;
type Executor = Pick<PoolClient, "query">;

const catalogPrefix = `
  coalesce(f.codigo,'') NOT ILIKE 'QA_%'
  AND coalesce(m.marca,'') NOT ILIKE 'QA %'
`;

export class CatalogoCotizacionesRepository {
  constructor(private readonly injectedPool?: Connection) {}
  private pool(): Connection { return this.injectedPool ?? getDatabasePool(); }

  async getCatalog(includeInactive = false) {
    const pool = this.pool();
    const activeOnly = includeInactive ? "" : "AND activo";
    const [familias, modelos, tipos, configuraciones, accesorios, reglas] = await Promise.all([
      pool.query(`SELECT id,codigo,nombre,activo FROM public.catalogo_familias_vehiculo WHERE codigo NOT ILIKE 'QA_%' ${activeOnly} ORDER BY nombre,id`),
      pool.query(`SELECT m.id,m.familia_id,f.nombre AS familia,m.marca,m.modelo,m.anio_desde,m.anio_hasta,m.activo
        FROM public.catalogo_modelos_vehiculo m JOIN public.catalogo_familias_vehiculo f ON f.id=m.familia_id
        WHERE ${catalogPrefix} AND m.marca NOT ILIKE 'QA %' ${includeInactive ? "" : "AND m.activo AND f.activo"} ORDER BY f.nombre,m.marca,m.modelo,m.anio_desde`),
      pool.query(`SELECT id,codigo,nombre,activo FROM public.catalogo_tipos_carroceria WHERE codigo NOT ILIKE 'QA_%' ${activeOnly} ORDER BY nombre,id`),
      pool.query(`SELECT c.id,c.familia_id,f.nombre AS familia,c.tipo_carroceria_id,t.nombre AS carroceria,
          c.largo_exterior_pies,c.ancho_exterior_pies,c.altura_exterior_m,c.alargado_chasis_pies,
          c.activo,rate.id AS tarifa_id,coalesce(rate.estado,'SIN_PRECIO') AS tarifa_estado,rate.base_bruta,rate.modalidad,rate.tasa_iva,rate.vigente_desde,
          scheduled.id AS tarifa_programada_id,scheduled.estado AS tarifa_programada_estado,scheduled.base_bruta AS tarifa_programada_base_bruta,
          scheduled.modalidad AS tarifa_programada_modalidad,scheduled.tasa_iva AS tarifa_programada_tasa_iva,scheduled.vigente_desde AS tarifa_programada_vigente_desde
        FROM public.catalogo_configuraciones c
        JOIN public.catalogo_familias_vehiculo f ON f.id=c.familia_id
        JOIN public.catalogo_tipos_carroceria t ON t.id=c.tipo_carroceria_id
        LEFT JOIN LATERAL (SELECT id,estado,base_bruta,modalidad,tasa_iva,vigente_desde FROM public.catalogo_tarifas_fabricacion
          WHERE configuracion_id=c.id AND vigente_desde<=statement_timestamp() ORDER BY vigente_desde DESC LIMIT 1) rate ON true
        LEFT JOIN LATERAL (SELECT id,estado,base_bruta,modalidad,tasa_iva,vigente_desde FROM public.catalogo_tarifas_fabricacion
          WHERE configuracion_id=c.id AND vigente_desde>statement_timestamp() ORDER BY vigente_desde ASC LIMIT 1) scheduled ON true
        WHERE f.codigo NOT ILIKE 'QA_%' ${includeInactive ? "" : "AND c.activo AND f.activo AND t.activo"} ORDER BY f.nombre,t.nombre,c.largo_exterior_pies,c.alargado_chasis_pies`),
      pool.query(`SELECT ca.id AS asignacion_id,ca.configuracion_id,ca.modelo_id,ca.accesorio_id,c.familia_id,f.nombre AS familia,
          m.marca AS modelo_marca,m.modelo AS modelo,a.codigo,a.nombre,a.clase,
          ca.tratamiento,ca.unidad_medida,ca.cantidad,ca.activo AS asignacion_activa,a.permite_precio_manual,a.tasa_iva_manual,a.activo AS accesorio_activo,
          rate.estado AS tarifa_estado,rate.precio_bruto,rate.tasa_iva,rate.vigente_desde,
          scheduled.id AS tarifa_programada_id,scheduled.estado AS tarifa_programada_estado,scheduled.precio_bruto AS tarifa_programada_precio_bruto,
          scheduled.tasa_iva AS tarifa_programada_tasa_iva,scheduled.vigente_desde AS tarifa_programada_vigente_desde,
          f.nombre AS familia,c.largo_exterior_pies,c.ancho_exterior_pies,c.altura_exterior_m,c.alargado_chasis_pies,t.nombre AS carroceria
        FROM public.catalogo_configuracion_accesorios ca
        JOIN public.catalogo_configuraciones c ON c.id=ca.configuracion_id
        JOIN public.catalogo_familias_vehiculo f ON f.id=c.familia_id
        JOIN public.catalogo_tipos_carroceria t ON t.id=c.tipo_carroceria_id
        JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id
        LEFT JOIN public.catalogo_modelos_vehiculo m ON m.id=ca.modelo_id
        LEFT JOIN LATERAL (SELECT estado,precio_bruto,tasa_iva,vigente_desde FROM public.catalogo_tarifas_accesorio
          WHERE configuracion_accesorio_id=ca.id AND vigente_desde<=statement_timestamp() ORDER BY vigente_desde DESC LIMIT 1) rate ON true
        LEFT JOIN LATERAL (SELECT id,estado,precio_bruto,tasa_iva,vigente_desde FROM public.catalogo_tarifas_accesorio
          WHERE configuracion_accesorio_id=ca.id AND vigente_desde>statement_timestamp() ORDER BY vigente_desde ASC LIMIT 1) scheduled ON true
        WHERE f.codigo NOT ILIKE 'QA_%' AND a.codigo NOT ILIKE 'QA_%' AND (ca.modelo_id IS NULL OR m.id IS NOT NULL)
          ${includeInactive ? "" : "AND ca.activo AND c.activo AND f.activo AND t.activo AND a.activo AND (ca.modelo_id IS NULL OR m.activo)"}
        ORDER BY a.nombre,ca.modelo_id NULLS FIRST`),
      pool.query(`SELECT r.id,r.modelo_id,r.tipo_carroceria_id,r.compatible,r.largo_min_pies,r.largo_max_pies,
          r.ancho_min_pies,r.ancho_max_pies,r.altura_min_m,r.altura_max_m,r.alargado_permitido,r.nota_tecnica,r.vigente_desde
        FROM public.catalogo_reglas_modelo r JOIN public.catalogo_modelos_vehiculo m ON m.id=r.modelo_id AND m.activo
        JOIN public.catalogo_familias_vehiculo f ON f.id=m.familia_id AND f.activo
        WHERE f.codigo NOT ILIKE 'QA_%' AND m.marca NOT ILIKE 'QA %' AND m.modelo NOT ILIKE 'QA %' ORDER BY m.marca,m.modelo,r.vigente_desde DESC`),
    ]);
    const accesorios_catalogo = await pool.query(`SELECT a.id,a.codigo,a.nombre,a.clase,a.permite_precio_manual,a.tasa_iva_manual,a.activo,
      (EXISTS(SELECT 1 FROM public.catalogo_configuracion_accesorios ca WHERE ca.accesorio_id=a.id)
       OR EXISTS(SELECT 1 FROM public.cotizacion_conceptos cc WHERE cc.accesorio_id=a.id)) AS clase_inmutable
      FROM public.catalogo_accesorios a WHERE a.codigo NOT ILIKE 'QA_%' ${includeInactive ? "" : "AND a.activo"} ORDER BY a.nombre,a.id`);
    return { familias: familias.rows, modelos: modelos.rows, tipos_carroceria: tipos.rows, configuraciones: configuraciones.rows, accesorios: accesorios.rows, accesorios_catalogo: accesorios_catalogo.rows, reglas_modelo: reglas.rows };
  }

  async listPriceHistory() {
    const result = await this.pool().query(`
      SELECT 'FABRICACION'::text AS tipo,t.id,t.configuracion_id,NULL::uuid AS asignacion_id,
        f.nombre AS familia,bt.nombre AS carroceria,c.largo_exterior_pies,c.ancho_exterior_pies,c.altura_exterior_m,
        c.alargado_chasis_pies,NULL::text AS accesorio,t.estado,t.base_bruta AS precio_bruto,t.modalidad,t.tasa_iva,
        t.vigente_desde,t.creado_en,t.motivo
      FROM public.catalogo_tarifas_fabricacion t
      JOIN public.catalogo_configuraciones c ON c.id=t.configuracion_id
      JOIN public.catalogo_familias_vehiculo f ON f.id=c.familia_id
      JOIN public.catalogo_tipos_carroceria bt ON bt.id=c.tipo_carroceria_id
      WHERE f.codigo NOT ILIKE 'QA_%' AND coalesce(t.motivo,'') NOT ILIKE 'QA %'
      UNION ALL
      SELECT 'ACCESORIO',t.id,ca.configuracion_id,ca.id,f.nombre,bt.nombre,c.largo_exterior_pies,c.ancho_exterior_pies,
        c.altura_exterior_m,c.alargado_chasis_pies,a.nombre,t.estado,t.precio_bruto,ca.unidad_medida,t.tasa_iva,
        t.vigente_desde,t.creado_en,t.motivo
      FROM public.catalogo_tarifas_accesorio t
      JOIN public.catalogo_configuracion_accesorios ca ON ca.id=t.configuracion_accesorio_id
      JOIN public.catalogo_configuraciones c ON c.id=ca.configuracion_id
      JOIN public.catalogo_familias_vehiculo f ON f.id=c.familia_id
      JOIN public.catalogo_tipos_carroceria bt ON bt.id=c.tipo_carroceria_id
      JOIN public.catalogo_accesorios a ON a.id=ca.accesorio_id
      WHERE f.codigo NOT ILIKE 'QA_%' AND a.codigo NOT ILIKE 'QA_%' AND coalesce(t.motivo,'') NOT ILIKE 'QA %'
      ORDER BY vigente_desde DESC,id`);
    return result.rows;
  }

  createFamily(input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogFamily(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_familias_vehiculo(codigo,nombre) VALUES($1,$2) RETURNING id,codigo,nombre,activo`, [data.codigo,data.nombre],
    )).rows[0], this.pool());
  }

  updateFamily(id: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogFamily(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.catalogo_familias_vehiculo SET codigo=$2,nombre=$3 WHERE id=$1 RETURNING id,codigo,nombre,activo`, [id,data.codigo,data.nombre],
    )).rows[0] ?? null, this.pool());
  }

  createModel(input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogModel(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_modelos_vehiculo(familia_id,marca,modelo,anio_desde,anio_hasta)
       VALUES($1,$2,$3,$4,$5) RETURNING id,familia_id,marca,modelo,anio_desde,anio_hasta,activo`,
      [data.familia_id,data.marca,data.modelo,data.anio_desde,data.anio_hasta],
    )).rows[0], this.pool());
  }

  updateModel(id: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogModel(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.catalogo_modelos_vehiculo SET familia_id=$2,marca=$3,modelo=$4,anio_desde=$5,anio_hasta=$6 WHERE id=$1
       RETURNING id,familia_id,marca,modelo,anio_desde,anio_hasta,activo`, [id,data.familia_id,data.marca,data.modelo,data.anio_desde,data.anio_hasta],
    )).rows[0] ?? null, this.pool());
  }

  createBody(input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogBody(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_tipos_carroceria(codigo,nombre) VALUES($1,$2) RETURNING id,codigo,nombre,activo`, [data.codigo,data.nombre],
    )).rows[0], this.pool());
  }

  updateBody(id: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateCatalogBody(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.catalogo_tipos_carroceria SET codigo=$2,nombre=$3 WHERE id=$1 RETURNING id,codigo,nombre,activo`, [id,data.codigo,data.nombre],
    )).rows[0] ?? null, this.pool());
  }

  createConfiguration(input: unknown, actor: AuthenticatedUser) {
    const data = validateConfiguration(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_configuraciones(familia_id,tipo_carroceria_id,largo_exterior_pies,ancho_exterior_pies,altura_exterior_m,alargado_chasis_pies)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id,familia_id,tipo_carroceria_id,largo_exterior_pies,ancho_exterior_pies,altura_exterior_m,alargado_chasis_pies,activo`,
      [data.familia_id,data.tipo_carroceria_id,data.largo_exterior_pies,data.ancho_exterior_pies,data.altura_exterior_m,data.alargado_chasis_pies],
    )).rows[0], this.pool());
  }

  setConfigurationActive(id: string, active: boolean, actor: AuthenticatedUser) {
    return withActorTransaction(actor, async (client) => {
      const result = await client.query(`UPDATE public.catalogo_configuraciones SET activo=$2 WHERE id=$1 RETURNING id,activo`, [id,active]);
      return result.rows[0] ?? null;
    }, this.pool());
  }

  setEntityActive(entity: "family" | "model" | "body" | "accessory" | "assignment", id: string, active: boolean, actor: AuthenticatedUser) {
    const targets = {
      family: "catalogo_familias_vehiculo",
      model: "catalogo_modelos_vehiculo",
      body: "catalogo_tipos_carroceria",
      accessory: "catalogo_accesorios",
      assignment: "catalogo_configuracion_accesorios",
    } as const;
    const table = targets[entity];
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.${table} SET activo=$2 WHERE id=$1 RETURNING id,activo`, [id,active],
    )).rows[0] ?? null, this.pool());
  }

  createModelRule(input: unknown, actor: AuthenticatedUser) {
    const data = validateModelRule(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_reglas_modelo(modelo_id,tipo_carroceria_id,compatible,largo_min_pies,largo_max_pies,ancho_min_pies,ancho_max_pies,altura_min_m,altura_max_m,alargado_permitido,nota_tecnica,creado_por)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING id,modelo_id,tipo_carroceria_id,compatible,largo_min_pies,largo_max_pies,ancho_min_pies,ancho_max_pies,altura_min_m,altura_max_m,alargado_permitido,nota_tecnica,vigente_desde`,
      [data.modelo_id,data.tipo_carroceria_id,data.compatible,data.largo_min_pies,data.largo_max_pies,data.ancho_min_pies,data.ancho_max_pies,data.altura_min_m,data.altura_max_m,data.alargado_permitido,data.nota_tecnica,actor.id],
    )).rows[0], this.pool());
  }

  createAccessory(input: unknown, actor: AuthenticatedUser) {
    const data = validateAccessory(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `INSERT INTO public.catalogo_accesorios(codigo,nombre,clase,permite_precio_manual,tasa_iva_manual)
       VALUES($1,$2,$3,$4,$5) RETURNING id,codigo,nombre,clase,permite_precio_manual,tasa_iva_manual,activo`,
      [data.codigo,data.nombre,data.clase,data.permite_precio_manual,data.tasa_iva_manual],
    )).rows[0], this.pool());
  }

  updateAccessory(id: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateAccessory(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.catalogo_accesorios SET codigo=$2,nombre=$3,clase=$4,permite_precio_manual=$5,tasa_iva_manual=$6
       WHERE id=$1 RETURNING id,codigo,nombre,clase,permite_precio_manual,tasa_iva_manual,activo`,
      [id,data.codigo,data.nombre,data.clase,data.permite_precio_manual,data.tasa_iva_manual],
    )).rows[0] ?? null, this.pool());
  }

  assignAccessory(input: unknown, actor: AuthenticatedUser) {
    const data = validateAccessoryAssignment(input);
    return withActorTransaction(actor, async (client) => {
      const family = await client.query<{ familia_id: string }>(`SELECT familia_id FROM public.catalogo_configuraciones WHERE id=$1`, [data.configuracion_id]);
      if (!family.rows[0]) throw new HttpError(404,"No existe la configuración indicada.","configuration_not_found");
      return (await client.query(
        `INSERT INTO public.catalogo_configuracion_accesorios(configuracion_id,familia_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,creado_por)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,configuracion_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,activo`,
        [data.configuracion_id,family.rows[0].familia_id,data.modelo_id,data.accesorio_id,data.tratamiento,data.unidad_medida,data.cantidad,actor.id],
      )).rows[0];
    }, this.pool());
  }

  updateAccessoryAssignment(id: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateAccessoryAssignment(input);
    return withActorTransaction(actor, async (client) => (await client.query(
      `UPDATE public.catalogo_configuracion_accesorios SET configuracion_id=$2,familia_id=(SELECT familia_id FROM public.catalogo_configuraciones WHERE id=$2),
       modelo_id=$3,accesorio_id=$4,tratamiento=$5,unidad_medida=$6,cantidad=$7 WHERE id=$1
       RETURNING id,configuracion_id,modelo_id,accesorio_id,tratamiento,unidad_medida,cantidad,activo`,
      [id,data.configuracion_id,data.modelo_id,data.accesorio_id,data.tratamiento,data.unidad_medida,data.cantidad],
    )).rows[0] ?? null, this.pool());
  }

  createBaseTariff(input: unknown, actor: AuthenticatedUser) {
    const data = validateBaseTariff(input);
    return withActorTransaction(actor, async (client) => (await client.query<{ id: string }>(
      `SELECT public.catalogo_tarifa_fabricacion_crear($1,CASE WHEN $2::boolean THEN now() ELSE $3::timestamptz END,$4,$5,$6,$7,$8) AS id`,
      [data.configuracion_id,data.modo_vigencia === "INMEDIATA",data.vigente_desde,data.estado,data.base_bruta,data.modalidad,data.tasa_iva,data.motivo],
    )).rows[0], this.pool());
  }

  createAccessoryTariff(input: unknown, actor: AuthenticatedUser) {
    const data = validateAccessoryTariff(input);
    return withActorTransaction(actor, async (client) => (await client.query<{ id: string }>(
      `SELECT public.catalogo_tarifa_accesorio_crear($1,CASE WHEN $2::boolean THEN now() ELSE $3::timestamptz END,$4,$5,$6,$7) AS id`,
      [data.configuracion_accesorio_id,data.modo_vigencia === "INMEDIATA",data.vigente_desde,data.estado,data.precio_bruto,data.tasa_iva,data.motivo],
    )).rows[0], this.pool());
  }

  async listQuotes(filters: { q: string | null; estado: string | null; limit: number; offset: number; includeQa?: boolean }) {
    const where: string[] = filters.includeQa ? ["true"] : [`coalesce(u.numero_serie,'') NOT LIKE 'QAF973%'`, `coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot,'') NOT ILIKE 'QA F9.7.3%'`];
    const params: unknown[] = [];
    if (filters.q) { params.push(filters.q); where.push(`position(lower($${params.length}) in lower(concat_ws(' ',('COT-'||CASE WHEN length(q.folio::text)<6 THEN lpad(q.folio::text,6,'0') ELSE q.folio::text END),q.folio,r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot,r.numero_serie_snapshot,r.marca_snapshot,r.modelo_snapshot,u.numero_serie)))>0`); }
    if (filters.estado) { params.push(filters.estado); where.push(`(CASE WHEN q.cancelada_en IS NOT NULL THEN 'CANCELADA' WHEN r.estado='EMITIDA' AND r.vence_en<=clock_timestamp() THEN 'VENCIDA' ELSE r.estado END)=$${params.length}`); }
    const clause = where.join(" AND ");
    const count = await this.pool().query<{ total: string }>(`SELECT count(*)::text AS total FROM public.cotizaciones q
      LEFT JOIN public.unidades u ON u.id=q.unidad_id JOIN LATERAL (SELECT rr.* FROM public.cotizacion_revisiones rr WHERE rr.cotizacion_id=q.id ORDER BY rr.numero_revision DESC LIMIT 1) r ON true WHERE ${clause}`,params);
    const rows = await this.pool().query(`SELECT q.id,q.folio,('COT-'||CASE WHEN length(q.folio::text)<6 THEN lpad(q.folio::text,6,'0') ELSE q.folio::text END) AS folio_formateado,q.unidad_id,q.cliente_id,
        r.id AS revision_id,r.numero_revision,r.estado AS estado_revision,CASE WHEN q.cancelada_en IS NOT NULL THEN 'CANCELADA' WHEN r.estado='EMITIDA' AND r.vence_en<=clock_timestamp() THEN 'VENCIDA' ELSE r.estado END AS estado,
        coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot) AS destinatario_nombre,
        coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot) AS cliente_nombre_snapshot,
        r.destinatario_telefono_snapshot AS destinatario_telefono,r.destinatario_correo_snapshot AS destinatario_correo,
        r.destinatario_empresa_snapshot AS destinatario_empresa,r.numero_serie_snapshot,r.marca_snapshot,r.modelo_snapshot,r.anio_snapshot,
        r.vigencia_dias,r.emitida_en,r.vence_en,r.total_bruto,r.moneda,r.creada_en AS revision_creada_en,q.creada_en,q.cancelada_en,
        (SELECT cc.descripcion_snapshot FROM public.cotizacion_conceptos cc WHERE cc.revision_id=r.id AND cc.tipo='CARROCERIA' LIMIT 1) AS carroceria
      FROM public.cotizaciones q LEFT JOIN public.unidades u ON u.id=q.unidad_id
      JOIN LATERAL (SELECT rr.* FROM public.cotizacion_revisiones rr WHERE rr.cotizacion_id=q.id ORDER BY rr.numero_revision DESC LIMIT 1) r ON true
      WHERE ${clause} ORDER BY q.creada_en DESC,q.folio DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params,filters.limit,filters.offset]);
    return { data: rows.rows, limit: filters.limit, offset: filters.offset, total: Number(count.rows[0]?.total ?? 0) };
  }

  async getQuote(id: string, executor: Executor = this.pool(), includeQa = false) {
    const base = await executor.query(`SELECT q.id,q.folio,('COT-'||lpad(q.folio::text,6,'0')) AS folio_formateado,q.unidad_id,q.cliente_id,
        q.cotizacion_origen_id,q.documento_corto_id,
        q.creada_en,q.cancelada_en,q.motivo_cancelacion,r.id AS revision_id,r.numero_revision,CASE WHEN q.cancelada_en IS NOT NULL THEN 'CANCELADA' WHEN r.estado='EMITIDA' AND r.vence_en<=clock_timestamp() THEN 'VENCIDA' ELSE r.estado END AS estado,
        r.version_borrador,coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot) AS destinatario_nombre,
        r.destinatario_telefono_snapshot AS destinatario_telefono,r.destinatario_correo_snapshot AS destinatario_correo,
        r.destinatario_empresa_snapshot AS destinatario_empresa,r.cliente_nombre_snapshot,r.numero_serie_snapshot,r.marca_snapshot,r.modelo_snapshot,r.anio_snapshot,
        r.modelo_catalogo_id,r.configuracion_id,r.vigencia_dias,r.moneda,r.emitida_en,r.vence_en,r.subtotal_bruto,r.neto,r.iva,r.total_bruto,r.observaciones,r.creada_en AS revision_creada_en
      FROM public.cotizaciones q LEFT JOIN public.unidades u ON u.id=q.unidad_id
      JOIN LATERAL (SELECT rr.* FROM public.cotizacion_revisiones rr WHERE rr.cotizacion_id=q.id ORDER BY rr.numero_revision DESC LIMIT 1) r ON true
      WHERE q.id=$1 AND ($2::boolean OR (coalesce(u.numero_serie,'') NOT LIKE 'QAF973%' AND coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot,'') NOT ILIKE 'QA F9.7.3%'))`,[id,includeQa]);
    if (!base.rows[0]) return null;
    const quote = base.rows[0] as Record<string, unknown>;
    const [revisions, concepts, accepts] = await Promise.all([
      executor.query(`SELECT id,numero_revision,estado,version_borrador,
          cliente_nombre_snapshot,numero_serie_snapshot,marca_snapshot,modelo_snapshot,anio_snapshot,
          modelo_catalogo_id,configuracion_id,destinatario_nombre_snapshot,destinatario_telefono_snapshot,
          destinatario_correo_snapshot,destinatario_empresa_snapshot,
          vigencia_dias,moneda,emitida_en,vence_en,subtotal_bruto,neto,iva,total_bruto,observaciones,creada_en
        FROM public.cotizacion_revisiones WHERE cotizacion_id=$1 ORDER BY numero_revision DESC`,[id]),
      executor.query(`SELECT cc.id,cc.revision_id,cc.tipo,cc.accesorio_id,cc.descripcion_snapshot,cc.modalidad,cc.cantidad,
          cc.precio_unitario_bruto,cc.precio_unitario_capturado,cc.modo_captura_precio,cc.importe_bruto,cc.tasa_iva,cc.neto,cc.iva,
          cc.motivo_precio_manual,cc.accion_alcance,cc.concepto_referencia_id,cc.motivo_ajuste,
          cc.impacto_bruto,cc.impacto_neto,cc.impacto_iva,cc.cantidad_origen_afectada
        FROM public.cotizacion_conceptos cc JOIN public.cotizacion_revisiones r ON r.id=cc.revision_id WHERE r.cotizacion_id=$1 ORDER BY r.numero_revision DESC,cc.tipo,cc.descripcion_snapshot`,[id]),
      executor.query(`SELECT id,revision_id,documento_corto_id,aceptada_en,nombre_aceptante,archivo_id FROM public.cotizacion_aceptaciones WHERE cotizacion_id=$1 ORDER BY aceptada_en DESC`,[id]),
    ]);
    return { ...quote, revisiones: revisions.rows, conceptos: concepts.rows, aceptaciones: accepts.rows };
  }

  async listSheetQuotes(documentId: string) {
    const sheetResult = await this.pool().query<{ id: string; unidad_id: string; folio_fisico: string; numero_serie: string | null; orden_estado: string | null; orden_cancelada: boolean }>(
      `SELECT d.id,d.unidad_id,d.folio_fisico,u.numero_serie,o.estado AS orden_estado,(o.cancelado_en IS NOT NULL) AS orden_cancelada
       FROM public.documentos_cortos d JOIN public.unidades u ON u.id=d.unidad_id
       LEFT JOIN public.ordenes_fabricacion o ON o.documento_corto_id=d.id WHERE d.id=$1`, [documentId]);
    const sheet = sheetResult.rows[0];
    if (!sheet) return null;
    const related = await this.pool().query(
      `SELECT related.id,related.folio_formateado,related.documento_corto_id,related.estado,related.destinatario_nombre,
        related.destinatario_empresa,related.total_bruto,related.moneda,related.numero_revision,related.vence_en,
        related.vinculo_tipo,related.aceptacion_id,related.aceptada_en
       FROM (
         SELECT DISTINCT q.id,('COT-'||CASE WHEN length(q.folio::text)<6 THEN lpad(q.folio::text,6,'0') ELSE q.folio::text END) AS folio_formateado,
           q.folio AS orden_folio,q.documento_corto_id,r.estado,coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot) AS destinatario_nombre,
           r.destinatario_empresa_snapshot AS destinatario_empresa,r.total_bruto,r.moneda,
           r.numero_revision,r.vence_en,CASE WHEN q.documento_corto_id=$1 THEN 'cotizacion' ELSE 'aceptacion' END AS vinculo_tipo,
           a.id AS aceptacion_id,a.aceptada_en
         FROM public.cotizaciones q JOIN public.cotizacion_revisiones r ON r.id=(SELECT rr.id FROM public.cotizacion_revisiones rr WHERE rr.cotizacion_id=q.id ORDER BY rr.numero_revision DESC LIMIT 1)
         LEFT JOIN public.cotizacion_aceptaciones a ON a.cotizacion_id=q.id AND a.documento_corto_id=$1
         LEFT JOIN public.unidades u ON u.id=q.unidad_id
         WHERE (q.documento_corto_id=$1 OR a.documento_corto_id=$1)
           AND coalesce(u.numero_serie,'') NOT LIKE 'QAF973%'
           AND coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot,'') NOT ILIKE 'QA F9.7.3%'
       ) related
       ORDER BY related.numero_revision DESC,related.orden_folio DESC`, [documentId]);
    const eligible = await this.pool().query(
      `WITH current_revision AS (
         SELECT DISTINCT ON (r.cotizacion_id) r.cotizacion_id,r.id,r.numero_revision,r.estado,r.destinatario_nombre_snapshot,
           r.cliente_nombre_snapshot,r.destinatario_empresa_snapshot,r.total_bruto,r.moneda,r.vence_en
         FROM public.cotizacion_revisiones r ORDER BY r.cotizacion_id,r.numero_revision DESC
       ), options AS (
         SELECT q.id,q.folio,cr.id AS revision_id,cr.numero_revision,cr.estado,
           coalesce(cr.destinatario_nombre_snapshot,cr.cliente_nombre_snapshot) AS destinatario_nombre,
           cr.destinatario_empresa_snapshot AS destinatario_empresa,cr.total_bruto,cr.moneda,cr.vence_en,
           'cotizacion'::text AS vinculo_tipo,NULL::uuid AS aceptacion_id,NULL::timestamptz AS aceptada_en
         FROM public.cotizaciones q JOIN current_revision cr ON cr.cotizacion_id=q.id
         WHERE q.cancelada_en IS NULL AND q.documento_corto_id IS NULL
           AND (q.unidad_id IS NULL OR q.unidad_id=$2)
           AND cr.estado IN ('BORRADOR','EMITIDA')
           AND coalesce((SELECT u.numero_serie FROM public.unidades u WHERE u.id=q.unidad_id),'') NOT LIKE 'QAF973%'
           AND coalesce(cr.destinatario_nombre_snapshot,cr.cliente_nombre_snapshot,'') NOT ILIKE 'QA F9.7.3%'
           AND NOT EXISTS (SELECT 1 FROM public.cotizacion_aceptaciones a WHERE a.cotizacion_id=q.id)
         UNION ALL
         SELECT q.id,q.folio,cr.id,cr.numero_revision,'ACEPTADA',
           coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot),r.destinatario_empresa_snapshot,
           r.total_bruto,r.moneda,r.vence_en,'aceptacion',a.id,a.aceptada_en
         FROM public.cotizacion_aceptaciones a JOIN public.cotizaciones q ON q.id=a.cotizacion_id
         JOIN public.cotizacion_revisiones r ON r.id=a.revision_id
         JOIN current_revision cr ON cr.cotizacion_id=q.id
         WHERE q.cancelada_en IS NULL AND q.documento_corto_id IS NULL AND a.documento_corto_id IS NULL
           AND (q.unidad_id IS NULL OR q.unidad_id=$2)
           AND coalesce((SELECT u.numero_serie FROM public.unidades u WHERE u.id=q.unidad_id),'') NOT LIKE 'QAF973%'
           AND coalesce(r.destinatario_nombre_snapshot,r.cliente_nombre_snapshot,'') NOT ILIKE 'QA F9.7.3%'
       )
       SELECT o.id,('COT-'||CASE WHEN length(o.folio::text)<6 THEN lpad(o.folio::text,6,'0') ELSE o.folio::text END) AS folio_formateado,
         o.estado,o.destinatario_nombre,o.destinatario_empresa,o.total_bruto,o.moneda,o.numero_revision,o.vence_en,
         o.vinculo_tipo,o.aceptacion_id,o.aceptada_en,
         (d.cancelado_en IS NULL AND (ord.id IS NULL OR (ord.estado='en_construccion' AND ord.cancelado_en IS NULL))) AS puede_vincularse,
         CASE WHEN d.cancelado_en IS NOT NULL THEN 'La Hoja está cancelada.'
              WHEN ord.id IS NOT NULL AND (ord.estado<>'en_construccion' OR ord.cancelado_en IS NOT NULL) THEN 'La Orden de Fabricación está cerrada.'
              ELSE NULL END AS motivo_bloqueo
       FROM options o JOIN public.documentos_cortos d ON d.id=$1
       LEFT JOIN public.ordenes_fabricacion ord ON ord.documento_corto_id=d.id
       ORDER BY o.aceptada_en NULLS FIRST,o.folio DESC,o.numero_revision DESC`, [documentId,sheet.unidad_id]);
    const sum = await this.pool().query<{ total: string }>(
      `SELECT count(DISTINCT q.id)::text AS total FROM public.cotizaciones q
       LEFT JOIN public.cotizacion_aceptaciones a ON a.cotizacion_id=q.id
       WHERE q.documento_corto_id=$1 OR a.documento_corto_id=$1`, [documentId]);
    return {
      hoja: { folio_fisico: sheet.folio_fisico, numero_serie: sheet.numero_serie },
      relacionadas: related.rows,
      elegibles: eligible.rows,
      orden_cerrada: Boolean(sheet.orden_estado && (sheet.orden_estado !== "en_construccion" || sheet.orden_cancelada)),
      total_relacionadas: Number(sum.rows[0]?.total ?? 0),
    };
  }

  async getUnitCommercialHistory(unitId: string, filters: { limit: number; offset: number }) {
    const unitResult = await this.pool().query<{ numero_serie: string; marca: string | null; modelo: string | null; anio: number | null }>(
      `SELECT numero_serie,marca,modelo,anio FROM public.unidades WHERE id=$1`, [unitId]);
    const unit = unitResult.rows[0];
    if (!unit) return null;
    const where = `(q.unidad_id=$1 OR EXISTS (
      SELECT 1 FROM public.cotizacion_aceptaciones a JOIN public.documentos_cortos d ON d.id=a.documento_corto_id
      WHERE a.cotizacion_id=q.id AND d.unidad_id=$1
    )) AND coalesce((SELECT u.numero_serie FROM public.unidades u WHERE u.id=q.unidad_id),'') NOT LIKE 'QAF973%'
      AND NOT EXISTS (SELECT 1 FROM public.cotizacion_revisiones qa WHERE qa.cotizacion_id=q.id
        AND qa.numero_revision=1 AND coalesce(qa.destinatario_nombre_snapshot,qa.cliente_nombre_snapshot,'') ILIKE 'QA F9.7.3%')`;
    const [count, page] = await Promise.all([
      this.pool().query<{ total: string }>(`SELECT count(DISTINCT q.id)::text AS total FROM public.cotizaciones q WHERE ${where}`,[unitId]),
      this.pool().query<{ id: string }>(`SELECT DISTINCT q.id,q.creada_en,q.folio FROM public.cotizaciones q WHERE ${where}
        ORDER BY q.creada_en DESC,q.folio DESC LIMIT $2 OFFSET $3`,[unitId,filters.limit,filters.offset]),
    ]);
    const quotes = await Promise.all(page.rows.map((row) => this.getQuote(row.id)));
    return {
      unidad: { numero_serie: unit.numero_serie, marca: unit.marca, modelo: unit.modelo, anio: unit.anio },
      data: quotes.filter((quote): quote is NonNullable<typeof quote> => quote !== null),
      total: Number(count.rows[0]?.total ?? 0), limit: filters.limit, offset: filters.offset,
    };
  }

  createQuote(input: unknown, actor: AuthenticatedUser) {
    const data = validateQuoteCreate(input);
    return withActorTransaction(actor, async (client) => {
      let recipientName = data.destinatario_nombre;
      // Compatibility for the existing client contract: if it supplied a
      // master customer but no explicit recipient, snapshot that customer's
      // current display name. New prospect-only quotes must send the name.
      if (!recipientName && data.cliente_id) {
        const customer = await client.query<{ nombre: string }>("SELECT nombre FROM public.clientes WHERE id=$1::uuid AND activo", [data.cliente_id]);
        recipientName = customer.rows[0]?.nombre ?? null;
      }
      if (!recipientName) throw new HttpError(422,"destinatario_nombre es obligatorio cuando no se proporciona un cliente maestro.","recipient_name_required");
      const created = await client.query(`SELECT * FROM public.cotizacion_crear_flexible(
        $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid,$7::text,$8::text,$9::text,$10::text,$11::uuid)`,
        [data.unidad_id,data.cliente_id,data.modelo_catalogo_id,data.configuracion_id,data.vigencia_dias,data.clave_idempotencia,
          recipientName,data.destinatario_telefono,data.destinatario_correo,data.destinatario_empresa,data.cotizacion_origen_id]);
      const row = created.rows[0] as Record<string, unknown>;
      return { ...row, id: row.cotizacion_id, folio_formateado: row.folio_formateado };
    },this.pool());
  }

  saveDraft(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateDraft(input);
    return withActorTransaction(actor, async (client) => {
      const owner = await client.query(`SELECT 1 FROM public.cotizacion_revisiones WHERE id=$1 AND cotizacion_id=$2`,[revisionId,quoteId]);
      if (!owner.rowCount) throw new HttpError(404,"No existe la revisión indicada.","quote_revision_not_found");
      const result = await client.query(`SELECT public.cotizacion_guardar_borrador_flexible($1::uuid,$2::integer,$3::text,$4::jsonb,$5::jsonb) AS version_borrador`,
        [revisionId,data.version_borrador,data.observaciones,JSON.stringify(data.accesorios),JSON.stringify(data.trabajos)]);
      return { version_borrador: result.rows[0]?.version_borrador };
    },this.pool());
  }

  createRevision(quoteId: string, actor: AuthenticatedUser) {
    return withActorTransaction(actor, async (client) => {
      const result = await client.query<{ id: string }>(`SELECT public.cotizacion_nueva_revision($1) AS id`,[quoteId]);
      return { revision_id: result.rows[0]?.id };
    },this.pool());
  }

  emitQuote(quoteId: string, revisionId: string, version: number, actor: AuthenticatedUser) {
    return withActorTransaction(actor, async (client) => {
      const owner = await client.query(`SELECT 1 FROM public.cotizacion_revisiones WHERE id=$1 AND cotizacion_id=$2`,[revisionId,quoteId]);
      if (!owner.rowCount) throw new HttpError(404,"No existe la revisión indicada.","quote_revision_not_found");
      const result = await client.query(`SELECT public.cotizacion_emitir_flexible($1::uuid,$2::integer) AS emitida_en`,[revisionId,version]);
      return { emitida_en: result.rows[0]?.emitida_en };
    },this.pool());
  }

  acceptQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) {
    const data = input === undefined || input === null ? { archivo_id: null, nombre_aceptante: null, documento_corto_id: null } : (() => {
      if (typeof input !== "object" || Array.isArray(input)) throw new HttpError(400,"El cuerpo debe ser un objeto JSON.","invalid_body");
      const value = input as Record<string, unknown>;
      const unexpected = Object.keys(value).find((key)=>!['archivo_id','nombre_aceptante','documento_corto_id'].includes(key));
      if (unexpected) throw new HttpError(400,`Campo no permitido: ${unexpected}.`,"unknown_field");
      const file = value.archivo_id === null || value.archivo_id === undefined || value.archivo_id === '' ? null : validateUuid(String(value.archivo_id), "archivo_id");
      const sheet = value.documento_corto_id === undefined || value.documento_corto_id === null || value.documento_corto_id === "" ? null : validateUuid(String(value.documento_corto_id), "documento_corto_id");
      return { archivo_id: file, nombre_aceptante: value.nombre_aceptante === undefined ? null : String(value.nombre_aceptante).trim().slice(0,160) || null, documento_corto_id: sheet };
    })();
    return withActorTransaction(actor, async (client) => {
      const owner = await client.query(`SELECT 1 FROM public.cotizacion_revisiones WHERE id=$1 AND cotizacion_id=$2`,[revisionId,quoteId]);
      if (!owner.rowCount) throw new HttpError(404,"No existe la revisión indicada.","quote_revision_not_found");
      const result = await client.query(`SELECT public.cotizacion_aceptar($1,$2::uuid,$3) AS aceptacion_id`,[revisionId,data.archivo_id,data.nombre_aceptante]);
      if (data.documento_corto_id) await client.query(`SELECT public.cotizacion_aceptacion_vincular_hoja($1::uuid,$2::uuid)`,[result.rows[0]?.aceptacion_id,data.documento_corto_id]);
      return { aceptacion_id: result.rows[0]?.aceptacion_id };
    },this.pool());
  }

  rejectQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateReason(input);
    return withActorTransaction(actor, async (client) => {
      const result = await client.query(`SELECT 1 FROM public.cotizacion_revisiones WHERE id=$1 AND cotizacion_id=$2`,[revisionId,quoteId]);
      if (!result.rowCount) throw new HttpError(404,"No existe la revisión indicada.","quote_revision_not_found");
      await client.query(`SELECT public.cotizacion_rechazar($1,$2)`,[revisionId,data.motivo]);
    },this.pool());
  }

  cancelQuote(quoteId: string, input: unknown, actor: AuthenticatedUser) {
    const data = validateReason(input);
    return withActorTransaction(actor, async (client) => {
      await client.query(`SELECT public.cotizacion_cancelar($1,$2)`,[quoteId,data.motivo]);
    },this.pool());
  }

  async linkQuoteToSheet(quoteId: string, input: unknown, actor: AuthenticatedUser) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400,"El cuerpo debe ser un objeto JSON.","invalid_body");
    const body = input as Record<string, unknown>;
    const invalid = Object.keys(body).find((key) => key !== "documento_corto_id");
    if (invalid) throw new HttpError(400,`Campo no permitido: ${invalid}.`,"unknown_field");
    const sheetId = validateUuid(String(body.documento_corto_id ?? ""),"documento_corto_id");
    return withActorTransaction(actor, async (client) => {
      const result = await client.query(`SELECT public.cotizacion_vincular_hoja($1::uuid,$2::uuid)`,[quoteId,sheetId]);
      return { cotizacion_id: quoteId, documento_corto_id: sheetId, result: result.rows[0] ?? null };
    },this.pool());
  }

  async linkAcceptanceToSheet(acceptanceId: string, input: unknown, actor: AuthenticatedUser) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400,"El cuerpo debe ser un objeto JSON.","invalid_body");
    const body = input as Record<string, unknown>;
    const invalid = Object.keys(body).find((key) => key !== "documento_corto_id");
    if (invalid) throw new HttpError(400,`Campo no permitido: ${invalid}.`,"unknown_field");
    const sheetId = validateUuid(String(body.documento_corto_id ?? ""),"documento_corto_id");
    await withActorTransaction(actor, async (client) => {
      await client.query(`SELECT public.cotizacion_aceptacion_vincular_hoja($1::uuid,$2::uuid)`,[acceptanceId,sheetId]);
    },this.pool());
    return { aceptacion_id: acceptanceId, documento_corto_id: sheetId };
  }

  async listEligibleSheets(filters: { q: string | null; unidad_id: string | null; limit: number; offset: number }) {
    const values: unknown[] = [];
    const where = [`d.estado_trabajo='en_construccion'`,`d.cancelado_en IS NULL`];
    if (filters.unidad_id) { values.push(filters.unidad_id); where.push(`d.unidad_id=$${values.length}::uuid`); }
    if (filters.q) { values.push(filters.q.toLocaleLowerCase("es-MX")); where.push(`position($${values.length} in lower(concat_ws(' ',d.folio_fisico,u.numero_serie,u.marca,u.modelo)))>0`); }
    const clause = where.join(" AND ");
    const base = `FROM public.documentos_cortos d JOIN public.unidades u ON u.id=d.unidad_id LEFT JOIN public.clientes c ON c.id=u.cliente_id WHERE ${clause}`;
    const count = await this.pool().query<{ total: string }>(`SELECT count(*)::text AS total ${base}`,values);
    const rows = await this.pool().query(`SELECT d.id AS documento_corto_id,d.folio_fisico,d.fecha_documento,d.estado_trabajo,
      d.unidad_id,u.numero_serie,u.marca,u.modelo,u.anio,c.nombre AS cliente_nombre ${base}
      ORDER BY d.creado_en DESC,d.id LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,filters.limit,filters.offset]);
    return { data: rows.rows, total: Number(count.rows[0]?.total ?? 0), limit: filters.limit, offset: filters.offset };
  }
}
