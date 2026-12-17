"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { PageHeading } from "@/components/ui";
import { usePortalAuth } from "@/components/portal-auth";
import { ApiError, getClientes, getUnidades, type Cliente, type Unidad } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { buildCotizacionPdfDocument, renderCotizacionPdfHtml } from "@/lib/cotizacion-pdf";
import {
  createCotizacionAndLoad, formatCotizacionEstado, formatCotizacionMoney, getCotizacion, getCotizaciones,
  canCancelQuote, canCreateQuoteRevision, cotizacionPuedeEmitirRevision, emitirRevisionCotizacion, getCotizacionesHoja, getHistorialComercialUnidad, shouldShowNoLinkedQuotes,
  trabajosCotizadosAutorizados,
  postCotizacionAction, saveCotizacionDraft, versionBorradorGuardada,
  type Cotizacion, type CotizacionConcepto, type CotizacionResumen, type TrabajoCotizadoAutorizado,
} from "@/lib/cotizaciones-flexibles";
import "./catalogo-cotizaciones.css";

// Catalog entities are supplied by the catalog endpoint and only used for UI labels/options.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type ManualWork = { tipo: "REPARACION" | "MODIFICACION" | "INSTALACION"; descripcion: string; cantidad: string; modalidad: "FIJO" | "PIEZA" | "PIE_LINEAL"; precio: string; modo: "MAS_IVA" | "INCLUYE_IVA"; tasa: string; motivo: string; accion: "AUTORIZAR" | "AJUSTAR" | "RETIRAR" | "REEMPLAZAR"; referencia: string; motivoAjuste: string };
const money = (v: number | string | null | undefined, currency = "MXN") => formatCotizacionMoney(v, currency);
const dateTime = (v: string | null | undefined) => v ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(v)) : "—";
const dateOnly = (v: string | null | undefined) => v ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(v)) : "—";
const blankWork = (): ManualWork => ({ tipo: "REPARACION", descripcion: "", cantidad: "1", modalidad: "FIJO", precio: "", modo: "MAS_IVA", tasa: "0.16", motivo: "", accion: "AUTORIZAR", referencia: "", motivoAjuste: "" });

async function accessToken() {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("No está configurada la autenticación del portal.");
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("La sesión venció. Inicia sesión nuevamente.");
  return data.session.access_token;
}

async function catalogRequest<T>(path: string, token: string): Promise<T> {
  const response = await fetch(`/backend-api${path}`, { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "No se pudo cargar la información.");
  return (result.data ?? result) as T;
}

function Message({ error, success }: { error?: string; success?: string }) {
  return <>{error && <p className="cq-form-feedback" role="alert">{error}</p>}{success && <p className="cq-form-feedback cq-success" role="status">{success}</p>}</>;
}

function usePermission(permission: string) {
  const { state } = usePortalAuth();
  return state.status === "authenticated" && state.profile.permisos.includes(permission);
}

export function QuoteHistoryPage() {
  const canConsult = usePermission("cotizaciones.consultar");
  const canCreate = usePermission("cotizaciones.crear");
  const [rows, setRows] = useState<CotizacionResumen[]>([]);
  const [query, setQuery] = useState(""); const [status, setStatus] = useState(""); const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0); const [error, setError] = useState(""); const [loading, setLoading] = useState(true);
  const limit = 25;
  const load = useCallback(async (signal?: AbortSignal) => {
    if (!canConsult) { setLoading(false); return; }
    setLoading(true); setError(""); setRows([]); setTotal(0);
    try { const result = await getCotizaciones({ accessToken: await accessToken(), q: query.trim() || undefined, estado: status || undefined, limit, offset, signal }); setRows(result.data); setTotal(result.total); }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "No se pudo cargar el listado."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [canConsult, query, status, offset]);
  useEffect(() => { const controller = new AbortController(); const timer = window.setTimeout(() => void load(controller.signal), 180); return () => { window.clearTimeout(timer); controller.abort(); }; }, [load]);
  const pages = Math.ceil(total / limit); const visibleFrom = total ? offset + 1 : 0; const visibleTo = Math.min(offset + rows.length, total);
  if (!canConsult) return <section className="panel access-denied"><h2>Sin permiso de consulta</h2><p>Tu perfil no tiene acceso comercial a cotizaciones.</p></section>;
  return <div className="cq-page">
    <PageHeading eyebrow="Ventas · Fabricación" title="Cotizaciones" description="Prospectos, vehículos, revisiones y compromisos comerciales." action={canCreate ? <Link className="button-primary" href="/cotizaciones/nueva">+ Nueva cotización</Link> : undefined} />
    <Message error={error} />
    <section className="panel cq-panel"><div className="cq-toolbar"><label className="hoja-filter"><span>Buscar</span><input onChange={(e) => { setQuery(e.currentTarget.value); setOffset(0); setRows([]); setTotal(0); }} placeholder="Folio, destinatario, empresa o serie" value={query} /></label><label className="cq-list-filter"><span>Estado</span><select onChange={(e) => { setStatus(e.currentTarget.value); setOffset(0); setRows([]); setTotal(0); }} value={status}><option value="">Todos</option>{["BORRADOR", "EMITIDA", "ACEPTADA", "RECHAZADA", "SUSTITUIDA", "VENCIDA", "CANCELADA"].map((v) => <option key={v} value={v}>{formatCotizacionEstado(v)}</option>)}</select></label><span className="cq-count">{total} cotizaciones</span></div>
      <div className="table-wrap"><table className="data-table cq-table"><thead><tr><th>Folio</th><th>Destinatario</th><th>Vehículo</th><th>Trabajo</th><th>Fecha</th><th>Vigencia</th><th>Total</th><th>Estado</th><th /></tr></thead><tbody>
        {loading ? <tr><td colSpan={9} className="cq-empty">Cargando cotizaciones…</td></tr> : rows.map((row) => <tr key={row.id}><td><strong>{row.folio_formateado}</strong></td><td>{row.destinatario_nombre || "—"}{row.destinatario_empresa && <small className="cq-cell-secondary">{row.destinatario_empresa}</small>}</td><td>{[row.marca_snapshot, row.modelo_snapshot, row.anio_snapshot].filter(Boolean).join(" ") || "Sin identificar"}{row.numero_serie_snapshot && <small className="cq-cell-secondary">Serie {row.numero_serie_snapshot}</small>}</td><td>{row.carroceria || "Conceptos de servicio"}</td><td>{dateOnly(row.creada_en)}</td><td>{row.vence_en ? dateOnly(row.vence_en) : `${row.vigencia_dias} días`}</td><td>{money(row.total_bruto, row.moneda)}</td><td><span className={`status-pill cq-status-${String(row.estado).toLowerCase()}`}><i className="status-dot" />{formatCotizacionEstado(row.estado)}</span></td><td><Link className="button-secondary cq-small-button" href={`/cotizaciones/${row.id}`}>Abrir</Link></td></tr>)}
        {!loading && rows.length === 0 && <tr><td colSpan={9} className="cq-empty">No hay cotizaciones para estos filtros.</td></tr>}
      </tbody></table></div>
      <div className="cq-pagination"><span>Mostrando {visibleFrom}–{visibleTo} de {total}</span><div><button className="button-secondary" disabled={!offset || loading} onClick={() => setOffset(Math.max(0, offset - limit))} type="button">Anterior</button><span>{pages ? `${Math.floor(offset / limit) + 1} / ${pages}` : "0 / 0"}</span><button className="button-secondary" disabled={offset + limit >= total || loading} onClick={() => setOffset(offset + limit)} type="button">Siguiente</button></div></div>
    </section>
  </div>;
}

export function QuoteFormPage({ searchParams }: { searchParams: { cotizacion?: string; origen?: string } }) {
  const router = useRouter();
  const quoteId = searchParams.cotizacion ?? ""; const sourceId = searchParams.origen ?? "";
  const canCreate = usePermission("cotizaciones.crear"); const canEdit = usePermission("cotizaciones.editar_borrador"); const canEmit = usePermission("cotizaciones.emitir_revision");
  const [token, setToken] = useState(""); const [loading, setLoading] = useState(Boolean(quoteId || sourceId)); const [saving, setSaving] = useState(false);
  const [quote, setQuote] = useState<Cotizacion | null>(null); const [source, setSource] = useState<Cotizacion | null>(null);
  const [catalog, setCatalog] = useState<Row | null>(null); const [clients, setClients] = useState<Cliente[]>([]); const [units, setUnits] = useState<Unidad[]>([]);
  const [recipientName, setRecipientName] = useState(""); const [recipientCompany, setRecipientCompany] = useState(""); const [recipientPhone, setRecipientPhone] = useState(""); const [recipientEmail, setRecipientEmail] = useState("");
  const [clientId, setClientId] = useState(""); const [unitId, setUnitId] = useState(""); const [clientQuery, setClientQuery] = useState(""); const [unitQuery, setUnitQuery] = useState("");
  const [modelId, setModelId] = useState(""); const [configId, setConfigId] = useState(""); const [validity, setValidity] = useState("30"); const [observations, setObservations] = useState("");
  const [selectedAccessories, setSelectedAccessories] = useState<Record<string, { selected: boolean; quantity: string }>>({});
  const [works, setWorks] = useState<ManualWork[]>([]); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [currentRevision, setCurrentRevision] = useState(""); const [draftVersion, setDraftVersion] = useState(1);
  const idempotency = useRef("");
  useEffect(() => { void accessToken().then(setToken).catch((e) => setError(e.message)); }, []);
  useEffect(() => { if (!token) return; void catalogRequest<Row>("/catalogo", token).then(setCatalog).catch((e) => setError(e.message)); }, [token]);
  useEffect(() => { if (!token) return; const timer = window.setTimeout(() => { void getClientes({ accessToken: token, query: clientQuery, limit: 25, offset: 0 }).then((page) => setClients(page.data)).catch((e) => setError(e.message)); }, 220); return () => window.clearTimeout(timer); }, [token, clientQuery]);
  useEffect(() => { if (!token) return; const timer = window.setTimeout(() => { void getUnidades({ accessToken: token, query: unitQuery, clienteId: "", limit: 25, offset: 0 }).then((page) => setUnits(page.data)).catch((e) => setError(e.message)); }, 220); return () => window.clearTimeout(timer); }, [token, unitQuery]);
  useEffect(() => {
    if (!token || (!quoteId && !sourceId)) return;
    let active = true;
    void (async () => { try {
      if (quoteId) {
        const loaded = await getCotizacion({ accessToken: token, cotizacionId: quoteId }); if (!active) return;
        setQuote(loaded); setSource(loaded.cotizacion_origen_id ? await getCotizacion({ accessToken: token, cotizacionId: loaded.cotizacion_origen_id }) : null);
        setCurrentRevision(loaded.revision_id); setDraftVersion(loaded.version_borrador ?? 1); setRecipientName(loaded.destinatario_nombre ?? ""); setRecipientCompany(loaded.destinatario_empresa ?? ""); setRecipientPhone(loaded.destinatario_telefono ?? ""); setRecipientEmail(loaded.destinatario_correo ?? ""); setClientId(loaded.cliente_id ?? ""); setUnitId(loaded.unidad_id ?? ""); setModelId(loaded.modelo_catalogo_id ?? ""); setConfigId(loaded.configuracion_id ?? ""); setValidity(String(loaded.vigencia_dias ?? 30)); setObservations(loaded.observaciones ?? "");
        setWorks((loaded.conceptos ?? []).filter((x) => x.revision_id === loaded.revision_id && ["REPARACION", "MODIFICACION", "INSTALACION"].includes(x.tipo)).map((x) => ({ tipo: x.tipo as ManualWork["tipo"], descripcion: x.descripcion_snapshot, cantidad: String(x.cantidad), modalidad: x.modalidad as ManualWork["modalidad"], precio: String(x.precio_unitario_capturado ?? ""), modo: x.modo_captura_precio ?? "MAS_IVA", tasa: String(x.tasa_iva ?? "0.16"), motivo: x.motivo_precio_manual ?? "", accion: x.accion_alcance ?? "AUTORIZAR", referencia: x.concepto_referencia_id ?? "", motivoAjuste: x.motivo_ajuste ?? "" })));
        setSelectedAccessories(Object.fromEntries(loaded.conceptos.filter((item) => item.revision_id === loaded.revision_id && item.accesorio_id).map((item) => [item.accesorio_id as string, { selected: true, quantity: String(item.cantidad) }])));
      } else {
        const loaded = await getCotizacion({ accessToken: token, cotizacionId: sourceId }); if (!active) return; setSource(loaded);
        setRecipientName(loaded.destinatario_nombre ?? ""); setRecipientCompany(loaded.destinatario_empresa ?? ""); setRecipientPhone(loaded.destinatario_telefono ?? ""); setRecipientEmail(loaded.destinatario_correo ?? ""); setClientId(loaded.cliente_id ?? ""); setUnitId(loaded.unidad_id ?? ""); setValidity(String(loaded.vigencia_dias ?? 30));
      }
    } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "No se pudo abrir la cotización."); } finally { if (active) setLoading(false); } })();
    return () => { active = false; };
  }, [token, quoteId, sourceId]);

  const models: Row[] = catalog?.modelos ?? []; const configurations: Row[] = catalog?.configuraciones ?? []; const accessories: Row[] = catalog?.accesorios ?? [];
  const selectedModel = models.find((item) => item.id === modelId); const configs = configurations.filter((item) => (!selectedModel || item.familia_id === selectedModel.familia_id) && item.tarifa_estado === "CON_PRECIO");
  const availableAccessories = accessories.filter((item) => item.configuracion_id === configId && (!item.modelo_id || item.modelo_id === modelId));
  const sourceConcepts = source?.conceptos.filter((item) => source.aceptaciones.some((acceptance) => acceptance.revision_id === item.revision_id)) ?? [];
  const totalServer = quote?.revisiones.find((revision) => revision.id === quote.revision_id)?.total_bruto ?? quote?.total_bruto;
  const mayEdit = !quote || quote.estado === "BORRADOR";

  const save = useCallback(async (emit: boolean) => {
    if (saving) return;
    if (!recipientName.trim()) { setError("El nombre del destinatario es obligatorio."); return; }
    if (!validity || Number(validity) < 1 || Number(validity) > 365) { setError("La vigencia debe estar entre 1 y 365 días."); return; }
    if (modelId && !configId) { setError("Selecciona una configuración para el modelo elegido."); return; }
    const readyWorks = works.filter((work) => work.descripcion.trim());
    if (emit && !configId && readyWorks.length === 0) { setError("Para emitir una cotización de servicio sin configuración de fabricación, agrega al menos un trabajo solicitado."); return; }
    for (const work of readyWorks) {
      if (!work.precio || !work.cantidad || !work.motivo.trim()) { setError("Cada concepto manual requiere cantidad, precio, motivo y descripción."); return; }
      if (work.accion !== "AUTORIZAR" && (!work.referencia || !work.motivoAjuste.trim())) { setError("Los ajustes, retiros y reemplazos requieren concepto de origen y motivo."); return; }
    }
    setSaving(true); setError(""); setNotice("");
    let activeQuote = quote;
    let requestStage = activeQuote ? "guardar el borrador" : "crear la cotización";
    try {
      if (!activeQuote) {
        if (!idempotency.current) idempotency.current = crypto.randomUUID();
        const createToken = await accessToken();
        activeQuote = await createCotizacionAndLoad({ accessToken: createToken, payload: {
          destinatario_nombre: recipientName.trim(), destinatario_empresa: recipientCompany.trim() || null, destinatario_telefono: recipientPhone.trim() || null,
          destinatario_correo: recipientEmail.trim() || null, cliente_id: clientId || null, unidad_id: unitId || null,
          modelo_catalogo_id: modelId || null, configuracion_id: configId || null, vigencia_dias: Number(validity), clave_idempotencia: idempotency.current,
          ...(source ? { cotizacion_origen_id: source.id } : {}),
        } });
        setQuote(activeQuote); setCurrentRevision(activeQuote.revision_id); setDraftVersion(activeQuote.version_borrador ?? 1);
      }
      if (!activeQuote?.id || !currentRevision && !activeQuote.revision_id) throw new Error("El servidor no devolvió la revisión para guardar.");
      const revisionId = activeQuote.revision_id ?? currentRevision;
      requestStage = "guardar el borrador";
      const draftToken = await accessToken();
      const saved = await saveCotizacionDraft({ accessToken: draftToken, cotizacionId: activeQuote.id, revisionId, payload: {
        version_borrador: draftVersion, observaciones: observations.trim() || null,
        accesorios: Object.entries(selectedAccessories).filter(([, item]) => item.selected).map(([id, item]) => ({ id, ...(item.quantity ? { cantidad: Number(item.quantity) } : {}) })),
        trabajos: readyWorks.map((work) => ({ tipo: work.tipo, descripcion: work.descripcion.trim(), cantidad: Number(work.cantidad), modalidad: work.modalidad,
          precio_unitario_capturado: Number(work.precio), modo_captura_precio: work.modo, tasa_iva: Number(work.tasa), motivo: work.motivo.trim(), accion_alcance: work.accion,
          ...(work.accion === "AUTORIZAR" ? {} : { concepto_referencia_id: work.referencia, motivo_ajuste: work.motivoAjuste.trim() }) })),
      } });
      const savedVersion = versionBorradorGuardada(saved.version_borrador); setDraftVersion(savedVersion);
      if (emit) {
        requestStage = "emitir la revisión";
        const emissionToken = await accessToken();
        await emitirRevisionCotizacion({ accessToken: emissionToken, cotizacionId: activeQuote.id, revisionId, versionBorrador: savedVersion });
      }
      else {
        try { const refreshToken = await accessToken(); const refreshed = await getCotizacion({ accessToken: refreshToken, cotizacionId: activeQuote.id }); setQuote(refreshed); setCurrentRevision(refreshed.revision_id); }
        catch { /* draft save is confirmed; the user can refresh the quote later */ }
      }
      setNotice(emit ? "La revisión se guardó y emitió." : "Borrador guardado; PostgreSQL calculó los importes definitivos.");
      if (emit) router.push(`/cotizaciones/${activeQuote.id}`);
    } catch (cause) {
      const httpStatus = cause instanceof ApiError ? ` (HTTP ${cause.status})` : "";
      setError(`No se pudo ${requestStage}${httpStatus}: ${cause instanceof Error ? cause.message : "Error inesperado."}`);
      if (activeQuote && !quote) { setQuote(activeQuote); setNotice("La cotización ya existe. Puedes reintentar el guardado del borrador sin crear otra."); }
    } finally { setSaving(false); }
  }, [saving, recipientName, validity, modelId, configId, works, quote, currentRevision, draftVersion, observations, selectedAccessories, recipientCompany, recipientPhone, recipientEmail, clientId, unitId, source, router]);
  function submit(event: FormEvent) { event.preventDefault(); void save(false); }
  if (!canCreate && !quoteId) return <section className="panel access-denied"><h2>Sin permiso para crear</h2><p>Tu perfil no tiene acceso a la creación de cotizaciones.</p></section>;
  if (quote && !canEdit && mayEdit) return <section className="panel access-denied"><h2>Sin permiso para editar</h2><p>Tu perfil puede consultar la cotización, pero no editar su borrador.</p></section>;
  if (loading) return <div className="loading-inline"><span className="spinner" />Cargando cotización…</div>;
  return <div className="cq-page"><div className="cq-back"><Link className="text-link" href={quoteId ? `/cotizaciones/${quoteId}` : "/cotizaciones"}>← Volver</Link></div>
    <PageHeading eyebrow="Ventas · Fabricación" title={source ? "Cotización complementaria" : quote ? `Editar ${quote.folio_formateado}` : "Nueva cotización"} description={source ? `Adicional vinculada a ${source.folio_formateado}. El vehículo y la relación de origen se conservan.` : "Captura primero el compromiso comercial; cliente maestro y vehículo son opcionales."} />
    <Message error={error} success={notice} />
    {quote && !mayEdit ? <section className="panel cq-readonly-note">Esta revisión ya no es editable. Crea una nueva revisión desde el detalle para realizar cambios.</section> : <form className="cq-quote-layout" onSubmit={submit}>
      <section className="panel cq-form-panel">
        <div className="cq-form-section"><div className="cq-section-title"><span>01</span><div><h2>Datos comerciales</h2><p>El destinatario se conserva en el snapshot de la revisión.</p></div></div><div className="cq-fields">
          <label className="cq-field">Nombre del destinatario <b>Obligatorio</b><input maxLength={160} required value={recipientName} onChange={(e) => setRecipientName(e.currentTarget.value)} /></label>
          <label className="cq-field">Empresa <small>Opcional</small><input maxLength={200} value={recipientCompany} onChange={(e) => setRecipientCompany(e.currentTarget.value)} /></label>
          <label className="cq-field">Teléfono <small>Opcional</small><input maxLength={40} value={recipientPhone} onChange={(e) => setRecipientPhone(e.currentTarget.value)} /></label>
          <label className="cq-field">Correo <small>Opcional</small><input maxLength={254} type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.currentTarget.value)} /></label>
          <label className="cq-field">Cliente maestro <small>Opcional; no cambia el destinatario</small><input aria-label="Buscar cliente existente" onChange={(e) => setClientQuery(e.currentTarget.value)} placeholder="Buscar cliente" value={clientQuery} /><select value={clientId} onChange={(e) => setClientId(e.currentTarget.value)}><option value="">Sin cliente maestro</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.nombre}{client.razon_social ? ` · ${client.razon_social}` : ""}</option>)}</select></label>
          <label className="cq-field">Vigencia (días)<input max="365" min="1" required type="number" value={validity} onChange={(e) => setValidity(e.currentTarget.value)} /></label>
        </div></div>
        <div className="cq-form-section"><div className="cq-section-title"><span>02</span><div><h2>Vehículo opcional</h2><p>No necesitas conocerlo para preparar una cotización.</p></div></div><div className="cq-fields">
          <label className="cq-field cq-wide">Unidad registrada <small>Opcional; se puede vincular cuando llegue el camión</small><input aria-label="Buscar vehículo por serie, marca o modelo" onChange={(e) => setUnitQuery(e.currentTarget.value)} placeholder="Buscar por serie, marca o modelo" value={unitQuery} /><select value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)}><option value="">Vehículo sin identificar</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{[unit.numero_serie, unit.marca, unit.modelo, unit.anio].filter(Boolean).join(" · ")}</option>)}</select></label>
          {unitId && units.find((unit) => unit.id === unitId) && <p className="cq-inline-note cq-wide">Vehículo seleccionado: {units.find((unit) => unit.id === unitId)?.numero_serie}. Marca y modelo no se exigen si se desconocen.</p>}
        </div></div>
        <div className="cq-form-section"><div className="cq-section-title"><span>03</span><div><h2>Trabajos solicitados</h2><p>Fabricación de catálogo o conceptos manuales para reparación, modificación e instalación.</p></div></div>
          <div className="cq-subsection"><h3>Fabricación de catálogo <small>Opcional</small></h3><div className="cq-fields"><label className="cq-field">Modelo<select value={modelId} onChange={(e) => { const value = e.currentTarget.value; setModelId(value); if (value) setConfigId(""); }}><option value="">Sin especificar</option>{models.map((model) => <option key={model.id} value={model.id}>{model.marca} {model.modelo}</option>)}</select></label><label className="cq-field">Configuración<select value={configId} onChange={(e) => setConfigId(e.currentTarget.value)}><option value="">Sin especificar</option>{configs.map((config) => <option key={config.id} value={config.id}>{config.carroceria} · {config.largo_exterior_pies} × {config.ancho_exterior_pies} pies · {config.altura_exterior_m} m · {money(config.base_bruta)} {config.modalidad === "INCLUYE_IVA" ? "IVA incluido" : "más IVA"}</option>)}</select></label></div>{configId && !modelId && <p className="cq-inline-note">Tarifa vigente recuperada del catálogo. Compatibilidad técnica pendiente: se validará al identificar el camión y antes de confirmar la fabricación.</p>}{modelId && !unitId && <p className="cq-inline-note">La compatibilidad que dependa del vehículo se deberá revisar cuando se identifique la unidad.</p>}</div>
          <div className="cq-subsection"><div className="cq-subsection-heading"><h3>Conceptos manuales</h3><button className="button-secondary cq-small-button" onClick={() => setWorks((current) => [...current, blankWork()])} type="button">+ Agregar concepto</button></div>
            {works.map((work, index) => <article className="cq-work-card" key={index}><div className="cq-work-card-heading"><strong>Concepto {index + 1}</strong><button className="cq-remove" onClick={() => setWorks((current) => current.filter((_, item) => item !== index))} type="button">Quitar</button></div><div className="cq-fields"><label className="cq-field">Tipo<select value={work.tipo} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, tipo: e.currentTarget.value as ManualWork["tipo"] } : item))}><option value="REPARACION">Reparación</option><option value="MODIFICACION">Modificación</option><option value="INSTALACION">Instalación</option></select></label><label className="cq-field">Modalidad<select value={work.modalidad} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, modalidad: e.currentTarget.value as ManualWork["modalidad"] } : item))}><option value="FIJO">Fijo</option><option value="PIEZA">Por pieza</option><option value="PIE_LINEAL">Por pie lineal</option></select></label><label className="cq-field cq-wide">Descripción<input maxLength={1000} value={work.descripcion} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, descripcion: e.currentTarget.value } : item))} /></label><label className="cq-field">Cantidad<input min="0.001" step="0.001" type="number" value={work.cantidad} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, cantidad: e.currentTarget.value } : item))} /></label><label className="cq-field">Precio capturado<input min="0" step="0.01" type="number" value={work.precio} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, precio: e.currentTarget.value } : item))} /></label><label className="cq-field">Captura del precio<select value={work.modo} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, modo: e.currentTarget.value as ManualWork["modo"] } : item))}><option value="MAS_IVA">Precio más IVA</option><option value="INCLUYE_IVA">IVA incluido</option></select></label><label className="cq-field">Tasa IVA<input max="1" min="0" step="0.01" type="number" value={work.tasa} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, tasa: e.currentTarget.value } : item))} /></label><label className="cq-field">Acción de alcance<select value={work.accion} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, accion: e.currentTarget.value as ManualWork["accion"] } : item))}><option value="AUTORIZAR">Autorizar trabajo nuevo</option><option value="AJUSTAR">Ajustar autorizado</option><option value="RETIRAR">Retirar autorizado</option><option value="REEMPLAZAR">Reemplazar autorizado</option></select></label>
              {work.accion !== "AUTORIZAR" && <label className="cq-field cq-wide">Concepto autorizado de origen<select value={work.referencia} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, referencia: e.currentTarget.value } : item))}><option value="">Seleccionar concepto aceptado</option>{sourceConcepts.map((concept) => <option key={concept.id} value={concept.id}>{concept.descripcion_snapshot} · {concept.cantidad} {concept.modalidad}</option>)}</select></label>}
              <label className="cq-field cq-wide">Motivo<input maxLength={1000} value={work.motivo} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, motivo: e.currentTarget.value } : item))} /></label>
              {work.accion !== "AUTORIZAR" && <label className="cq-field cq-wide">Motivo del ajuste<input maxLength={1000} value={work.motivoAjuste} onChange={(e) => setWorks((current) => current.map((item, i) => i === index ? { ...item, motivoAjuste: e.currentTarget.value } : item))} /></label>}
            </div></article>)}
          </div>
        </div>
        <div className="cq-form-section"><div className="cq-section-title"><span>04</span><div><h2>Accesorios</h2><p>Catálogo de accesorios para la configuración seleccionada.</p></div></div>{!configId ? <p className="cq-inline-note">Selecciona una configuración de catálogo para consultar accesorios disponibles.</p> : <div className="cq-accessory-options">{availableAccessories.map((accessory) => <label className="cq-accessory-option" key={accessory.asignacion_id ?? accessory.id}><input checked={Boolean(selectedAccessories[accessory.accesorio_id]?.selected)} onChange={(e) => setSelectedAccessories((current) => ({ ...current, [accessory.accesorio_id]: { selected: e.currentTarget.checked, quantity: current[accessory.accesorio_id]?.quantity ?? "" } }))} type="checkbox" /><span><strong>{accessory.nombre}</strong><small>{accessory.tratamiento} · {accessory.unidad_medida}{accessory.precio_bruto != null ? ` · ${money(accessory.precio_bruto)} IVA incluido` : " · precio pendiente"}</small></span></label>)}</div>}</div>
        <div className="cq-form-section"><div className="cq-section-title"><span>05</span><div><h2>Observaciones</h2><p>Se conservan en la revisión y en su historial.</p></div></div><label className="cq-field"><textarea maxLength={4000} rows={4} value={observations} onChange={(e) => setObservations(e.currentTarget.value)} /></label></div>
        <footer className="cq-form-footer"><span>Los importes definitivos se calculan en PostgreSQL.</span><button className="button-secondary" disabled={!token || saving || !mayEdit} type="submit">{saving ? "Guardando…" : "Guardar borrador"}</button>{canEmit && <button className="button-primary" disabled={!token || saving || !mayEdit} onClick={(e) => { e.preventDefault(); void save(true); }} type="button">Guardar y emitir</button>}</footer>
      </section>
      <aside className="panel cq-summary"><div className="cq-summary-header"><span>Σ</span><div><h2>Resumen económico</h2><p>Importes calculados por el servidor</p></div></div><div className="cq-summary-body"><div className="cq-total-row"><span>Total de la revisión</span><strong>{money(totalServer, quote?.moneda)}</strong></div><p className="cq-summary-disclaimer">Precio capturado como “más IVA” o “IVA incluido” se conserva con su modalidad. Los totales se redondean y validan en PostgreSQL.</p><div className="cq-summary-line"><span>Destinatario</span><strong>{recipientName || "Pendiente"}</strong></div><div className="cq-summary-line"><span>Vehículo</span><strong>{unitId ? units.find((unit) => unit.id === unitId)?.numero_serie ?? "Seleccionado" : "Sin identificar"}</strong></div>{quote && <div className="cq-summary-revision">Revisión {quote.numero_revision} · {formatCotizacionEstado(quote.estado)}</div>}</div></aside>
    </form>}
  </div>;
}

export function QuoteDetailPage({ cotizacionId }: { cotizacionId: string }) {
  const router = useRouter(); const canConsult = usePermission("cotizaciones.consultar"); const canEdit = usePermission("cotizaciones.editar_borrador"); const canEmit = usePermission("cotizaciones.emitir_revision"); const canAccept = usePermission("cotizaciones.aceptar"); const canReject = usePermission("cotizaciones.rechazar"); const canCancel = usePermission("cotizaciones.cancelar");
  const [quote, setQuote] = useState<Cotizacion | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [selectedRevisionId, setSelectedRevisionId] = useState(""); const [reason, setReason] = useState(""); const [sheets, setSheets] = useState<Row[]>([]); const [sheetId, setSheetId] = useState(""); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState(""); const [pdfPreviewRevisionId, setPdfPreviewRevisionId] = useState(""); const [printAfterPreviewLoad, setPrintAfterPreviewLoad] = useState(false);
  const emissionInFlight = useRef(false);
  const pdfPreviewFrame = useRef<HTMLIFrameElement>(null);
  const load = useCallback(async () => { if (!canConsult) return; setLoading(true); setError(""); try { const loaded = await getCotizacion({ accessToken: await accessToken(), cotizacionId }); setQuote(loaded); setSelectedRevisionId(loaded.revision_id); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar la cotización."); } finally { setLoading(false); } }, [canConsult, cotizacionId]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  const activeRevision = quote?.revisiones.find((revision) => revision.id === selectedRevisionId);
  const pdfDocument = quote && pdfPreviewRevisionId ? buildCotizacionPdfDocument(quote, pdfPreviewRevisionId) : null;
  const pdfHtml = pdfDocument ? renderCotizacionPdfHtml(pdfDocument) : "";
  const concepts = quote?.conceptos.filter((concept) => concept.revision_id === selectedRevisionId) ?? [];
  const current = Boolean(quote && selectedRevisionId === quote.revision_id);
  const hasCurrentConcepts = Boolean(quote && cotizacionPuedeEmitirRevision(quote.conceptos, quote.revision_id));
  async function refreshEligible() { if (!quote) return; const token = await accessToken(); const response = await fetch(`/backend-api/cotizaciones/hojas-elegibles?${new URLSearchParams({ ...(quote.unidad_id ? { unidad_id: quote.unidad_id } : {}), limit: "50", offset: "0" })}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }); const body = await response.json(); if (!response.ok) throw new Error(body.error || "No se pudieron consultar Hojas elegibles."); setSheets(body.data?.data ?? []); }
  async function action(path: string, body?: unknown) { setBusy(true); setError(""); setNotice(""); try { await postCotizacionAction({ accessToken: await accessToken(), path, body }); setNotice("Operación registrada."); setReason(""); await load(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo completar la operación."); } finally { setBusy(false); } }
  async function emitRevision() {
    if (!quote || !activeRevision || !current || busy || emissionInFlight.current) return;
    emissionInFlight.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await emitirRevisionCotizacion({ accessToken: await accessToken(), cotizacionId: quote.id, revisionId: activeRevision.id, versionBorrador: activeRevision.version_borrador });
      setQuote((previous) => previous ? {
        ...previous,
        estado: "EMITIDA",
        emitida_en: typeof result?.emitida_en === "string" ? result.emitida_en : previous.emitida_en,
        revisiones: previous.revisiones.map((revision) => revision.id === activeRevision.id
          ? { ...revision, estado: "EMITIDA", emitida_en: typeof result?.emitida_en === "string" ? result.emitida_en : revision.emitida_en }
          : revision),
      } : previous);
      setNotice("La revisión fue emitida.");
      try {
        const refreshed = await getCotizacion({ accessToken: await accessToken(), cotizacionId: quote.id });
        setQuote(refreshed); setSelectedRevisionId(refreshed.revision_id);
      } catch {
        setError("La revisión se emitió, pero no se pudo actualizar el detalle. Recarga la página para ver todos los datos.");
      }
    } catch (cause) {
      const httpStatus = cause instanceof ApiError ? ` (HTTP ${cause.status})` : "";
      setError(`No se pudo emitir la revisión${httpStatus}: ${cause instanceof Error ? cause.message : "Error inesperado."}`);
    } finally { emissionInFlight.current = false; setBusy(false); }
  }
  function openPdfPreview(print = false) {
    if (!quote || !activeRevision || !canConsult) return;
    try {
      buildCotizacionPdfDocument(quote, activeRevision.id);
      setError(""); setPdfPreviewRevisionId(activeRevision.id); setPrintAfterPreviewLoad(print);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo preparar el documento de esta revisión.");
    }
  }
  function onPdfPreviewLoad() {
    if (!printAfterPreviewLoad) return;
    setPrintAfterPreviewLoad(false);
    window.requestAnimationFrame(() => pdfPreviewFrame.current?.contentWindow?.print());
  }
  function closePdfPreview() { setPdfPreviewRevisionId(""); setPrintAfterPreviewLoad(false); }
  async function createRevision() { if (!quote) return; setBusy(true); setError(""); try { await postCotizacionAction({ accessToken: await accessToken(), path: `/cotizaciones/${quote.id}/revisiones`, body: {} }); router.push(`/cotizaciones/nueva?cotizacion=${quote.id}`); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo crear la revisión."); } finally { setBusy(false); } }
  if (!canConsult) return <section className="panel access-denied"><h2>Sin permiso de consulta</h2><p>Tu perfil no tiene acceso comercial a cotizaciones.</p></section>;
  if (loading) return <div className="loading-inline"><span className="spinner" />Cargando cotización…</div>;
  if (!quote) return <div className="cq-page"><Message error={error || "La cotización no está disponible."}/><Link href="/cotizaciones" className="text-link">Volver a cotizaciones</Link></div>;
  const outstanding = quote.aceptaciones.filter((acceptance) => !acceptance.documento_corto_id);
  return <div className="cq-page"><div className="cq-back"><Link className="text-link" href="/cotizaciones">← Volver a cotizaciones</Link></div>
    <PageHeading eyebrow="Ventas · Fabricación" title={quote.folio_formateado} description={`${quote.destinatario_nombre}${quote.destinatario_empresa ? ` · ${quote.destinatario_empresa}` : ""}`} action={quote.cotizacion_origen_id ? <Link className="button-secondary" href={`/cotizaciones/${quote.cotizacion_origen_id}`}>Ver cotización origen</Link> : undefined} />
    <Message error={error} success={notice}/>
    <section className="panel cq-detail-page"><div className="cq-detail-toolbar"><div><span className={`status-pill cq-status-${quote.estado.toLowerCase()}`}><i className="status-dot"/>{formatCotizacionEstado(quote.cancelada_en ? "CANCELADA" : quote.estado)}</span><span>Revisión {quote.numero_revision}</span></div><label className="cq-field">Historial de revisiones<select onChange={(e) => setSelectedRevisionId(e.currentTarget.value)} value={selectedRevisionId}>{quote.revisiones.map((revision) => <option key={revision.id} value={revision.id}>Revisión {revision.numero_revision} · {formatCotizacionEstado(revision.estado)}</option>)}</select></label></div>
      <div className="cq-detail-grid"><span>Destinatario</span><strong>{quote.destinatario_nombre}</strong><span>Empresa</span><strong>{quote.destinatario_empresa || "—"}</strong><span>Teléfono</span><strong>{quote.destinatario_telefono || "—"}</strong><span>Correo</span><strong>{quote.destinatario_correo || "—"}</strong><span>Cliente maestro</span><strong>{quote.cliente_nombre_snapshot || "Sin asociar"}</strong><span>Vehículo</span><strong>{[quote.numero_serie_snapshot, quote.marca_snapshot, quote.modelo_snapshot, quote.anio_snapshot].filter(Boolean).join(" · ") || "Sin identificar"}</strong><span>Vigencia</span><strong>{activeRevision?.vigencia_dias ?? quote.vigencia_dias} días · vence {dateOnly(activeRevision?.vence_en ?? quote.vence_en)}</strong><span>Subtotal</span><strong>{money(activeRevision?.neto, quote.moneda)}</strong><span>IVA</span><strong>{money(activeRevision?.iva, quote.moneda)}</strong><span>Total</span><strong>{money(activeRevision?.total_bruto, quote.moneda)}</strong><span>Observaciones</span><strong>{activeRevision?.observaciones || "Sin observaciones"}</strong><span>Emitida</span><strong>{dateTime(activeRevision?.emitida_en)}</strong></div>
      <div className="cq-concepts-heading"><h2>Conceptos de la revisión</h2>{!current && <span>Revisión histórica · solo lectura</span>}</div>
      {concepts.length ? <div className="cq-concept-list">{concepts.map((concept) => <ConceptCard concept={concept} key={concept.id} currency={quote.moneda}/>)}</div> : <p className="cq-empty">Esta revisión no tiene conceptos capturados.</p>}
      {quote.configuracion_id && !quote.modelo_catalogo_id && <p className="cq-inline-note" role="status">Compatibilidad técnica pendiente: se validará cuando se identifique el camión y antes de confirmar la fabricación.</p>}
      {quote.cotizacion_origen_id && <p className="cq-inline-note">Cotización complementaria. El vehículo, cuando está identificado, debe coincidir con el de origen.</p>}
      {quote.documento_corto_id && <p className="cq-inline-note">Vinculada a una Hoja de Ingreso. <Link href={`/hojas-de-trabajo/${quote.documento_corto_id}`}>Abrir Hoja</Link></p>}
      {outstanding.length > 0 && <section className="cq-link-panel"><h3>Vincular aceptaciones a una Hoja de Ingreso</h3><label className="cq-field">Hoja elegible<select value={sheetId} onFocus={() => void refreshEligible().catch((e) => setError(e.message))} onChange={(e) => setSheetId(e.currentTarget.value)}><option value="">Selecciona Hoja</option>{sheets.map((sheet) => <option key={sheet.documento_corto_id} value={sheet.documento_corto_id}>{sheet.folio_fisico} · {sheet.numero_serie}</option>)}</select></label>{outstanding.map((acceptance) => <button className="button-secondary cq-small-button" disabled={!sheetId || busy} key={acceptance.id} onClick={() => void action(`/cotizaciones/aceptaciones/${acceptance.id}/vincular-hoja`, { documento_corto_id: sheetId })} type="button">Vincular aceptación del {dateOnly(acceptance.aceptada_en)}</button>)}</section>}
      {current && !quote.documento_corto_id && quote.aceptaciones.length === 0 && canAccept && !quote.cancelada_en && <section className="cq-link-panel"><h3>Vincular a Hoja de Ingreso</h3><label className="cq-field">Hoja elegible<select value={sheetId} onFocus={() => void refreshEligible().catch((e) => setError(e.message))} onChange={(e) => setSheetId(e.currentTarget.value)}><option value="">Selecciona Hoja</option>{sheets.map((sheet) => <option key={sheet.documento_corto_id} value={sheet.documento_corto_id}>{sheet.folio_fisico} · {sheet.numero_serie}</option>)}</select></label><button className="button-secondary" disabled={!sheetId || busy} onClick={() => void action(`/cotizaciones/${quote.id}/vincular-hoja`, { documento_corto_id: sheetId })} type="button">Vincular cotización pendiente</button></section>}
      {current && quote.estado === "EMITIDA" && !quote.cancelada_en && canAccept && <section className="cq-link-panel"><h3>Aceptar revisión</h3><label className="cq-field">Vincular a Hoja ahora <small>Opcional; puedes hacerlo después</small><select value={sheetId} onFocus={() => void refreshEligible().catch((e) => setError(e.message))} onChange={(e) => setSheetId(e.currentTarget.value)}><option value="">No vincular todavía</option>{sheets.map((sheet) => <option key={sheet.documento_corto_id} value={sheet.documento_corto_id}>{sheet.folio_fisico} · {sheet.numero_serie}</option>)}</select></label><button className="button-primary" disabled={busy} onClick={() => void action(`/cotizaciones/${quote.id}/revisiones/${quote.revision_id}/aceptar`, sheetId ? { documento_corto_id: sheetId } : {})} type="button">Registrar aceptación</button></section>}
      {current && quote.estado === "EMITIDA" && canReject && <section className="cq-link-panel"><h3>Rechazar revisión</h3><textarea maxLength={1000} onChange={(e) => setReason(e.currentTarget.value)} placeholder="Motivo requerido" value={reason}/><button className="button-secondary" disabled={busy || !reason.trim()} onClick={() => void action(`/cotizaciones/${quote.id}/revisiones/${quote.revision_id}/rechazar`, { motivo: reason.trim() })} type="button">Confirmar rechazo</button></section>}
      {current && canCancel && canCancelQuote(quote.estado, Boolean(quote.cancelada_en)) && <section className="cq-link-panel"><h3>Cancelar cotización</h3><textarea maxLength={1000} onChange={(e) => setReason(e.currentTarget.value)} placeholder="Motivo requerido" value={reason}/><button className="button-secondary" disabled={busy || !reason.trim()} onClick={() => void action(`/cotizaciones/${quote.id}/cancelar`, { motivo: reason.trim() })} type="button">Confirmar cancelación</button></section>}
      <footer className="cq-detail-actions">{canConsult && activeRevision && <><button className="button-secondary" onClick={() => openPdfPreview()} type="button">Vista previa PDF</button><button className="button-secondary" onClick={() => openPdfPreview(true)} type="button">Descargar PDF</button></>}{current && quote.estado === "BORRADOR" && canEdit && <Link className="button-secondary" href={`/cotizaciones/nueva?cotizacion=${quote.id}`}>Editar borrador</Link>}{current && canCreateQuoteRevision(quote.estado, Boolean(quote.cancelada_en)) && canEdit && <button className="button-secondary" disabled={busy} onClick={() => void createRevision()} type="button">Crear nueva revisión</button>}{current && quote.estado === "ACEPTADA" && canEdit && <Link className="button-primary" href={`/cotizaciones/nueva?origen=${quote.id}`}>Crear complementaria</Link>}{canEmit && current && quote.estado === "BORRADOR" && canEdit && <div className="cq-emission-action"><button className="button-primary" disabled={busy || !hasCurrentConcepts} onClick={() => void emitRevision()} type="button">{busy ? "Emitiendo…" : "Emitir revisión"}</button>{!hasCurrentConcepts && <p className="cq-inline-note" role="status">No hay conceptos guardados. Agrega y guarda al menos un concepto antes de emitir.</p>}</div>}</footer>
    </section>
    {pdfDocument && <div className="cq-pdf-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closePdfPreview(); }}><section aria-labelledby="cq-pdf-title" aria-modal="true" className="cq-pdf-dialog" role="dialog"><header className="cq-pdf-dialog-heading"><div><h2 id="cq-pdf-title">Vista previa de {pdfDocument.folio} · R{String(pdfDocument.numeroRevision).padStart(2, "0")}</h2><p>Documento generado desde los datos históricos de esta revisión.</p></div><button aria-label="Cerrar vista previa" className="button-secondary" onClick={closePdfPreview} type="button">Cerrar</button></header><iframe ref={pdfPreviewFrame} className="cq-pdf-frame" onLoad={onPdfPreviewLoad} sandbox="allow-same-origin allow-modals" srcDoc={pdfHtml} title={`Vista previa PDF ${pdfDocument.folio} revisión ${pdfDocument.numeroRevision}`} /><footer className="cq-pdf-dialog-footer"><span>Al descargar, elige “Guardar como PDF” en el diálogo de impresión. Archivo: {pdfDocument.nombreArchivo}</span><button className="button-primary" onClick={() => pdfPreviewFrame.current?.contentWindow?.print()} type="button">Descargar PDF</button></footer></section></div>}
  </div>;
}

function ConceptCard({ concept, currency }: { concept: CotizacionConcepto; currency: string }) {
  const actionLabel = concept.accion_alcance === "RETIRAR" ? "Retirado" : concept.accion_alcance === "AJUSTAR" ? "Ajuste" : concept.accion_alcance === "REEMPLAZAR" ? "Reemplazo" : "Autorizable";
  return <article className={`cq-concept-card ${concept.accion_alcance === "RETIRAR" ? "is-withdrawn" : ""}`}><div><span>{concept.tipo === "ACCESORIO" ? "Accesorio de catálogo" : concept.tipo === "CARROCERIA" ? "Fabricación de catálogo" : concept.tipo === "TRABAJO" ? "Trabajo manual" : "Concepto"}</span><span className="cq-action-badge">{actionLabel}</span><h3>{concept.descripcion_snapshot}</h3><small>{concept.cantidad} · {concept.modalidad}{concept.motivo_ajuste ? ` · ${concept.motivo_ajuste}` : ""}</small></div><div className="cq-concept-money"><strong>{money(concept.importe_bruto, currency)}</strong><small>{concept.modo_captura_precio === "MAS_IVA" ? `Capturado más IVA: ${money(concept.precio_unitario_capturado, currency)}` : concept.modo_captura_precio === "INCLUYE_IVA" ? `Capturado con IVA incluido: ${money(concept.precio_unitario_capturado, currency)}` : "Precio según tarifa vigente"}</small><small>IVA {concept.tasa_iva == null ? "—" : `${(Number(concept.tasa_iva) * 100).toFixed(0)}%`} · {money(concept.iva, currency)}</small></div></article>;
}

export function SheetQuotesPanel({ documentoId, onAuthorizedWorksChange, compact = false }: { documentoId: string; onAuthorizedWorksChange?: (works: TrabajoCotizadoAutorizado[], status: "loading" | "ready" | "error" | "unavailable") => void; compact?: boolean }) {
  const allowed = usePermission("cotizaciones.consultar"); const canLink = usePermission("cotizaciones.aceptar");
  const [data, setData] = useState<Awaited<ReturnType<typeof getCotizacionesHoja>> | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState(""); const [busyId, setBusyId] = useState("");
  const [authorizedWorks, setAuthorizedWorks] = useState<TrabajoCotizadoAutorizado[]>([]); const [authorizedWorksError, setAuthorizedWorksError] = useState("");
  const load = useCallback(async () => { if (!allowed) return; setLoading(true); setData(null); setError(""); try { setData(await getCotizacionesHoja({ accessToken: await accessToken(), documentoId })); } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron cargar las cotizaciones de la Hoja."); } finally { setLoading(false); } }, [allowed, documentoId]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => {
    if (!onAuthorizedWorksChange) return;
    if (!allowed) { onAuthorizedWorksChange([], "unavailable"); return; }
    if (error) { onAuthorizedWorksChange([], "error"); return; }
    if (!data) { onAuthorizedWorksChange([], error ? "error" : "loading"); return; }
    let active = true;
    onAuthorizedWorksChange([], "loading");
    const quoteIds = [...new Set(data.relacionadas.filter((row) => row.estado === "ACEPTADA").map((row) => row.id))];
    void (async () => {
      try {
        const bearer = await accessToken();
        const quotes = await Promise.all(quoteIds.map((cotizacionId) => getCotizacion({ accessToken: bearer, cotizacionId })));
        const works = quotes.flatMap((quote) => trabajosCotizadosAutorizados([quote], documentoId));
        if (active) { setAuthorizedWorksError(""); setAuthorizedWorks(works); onAuthorizedWorksChange(works, "ready"); }
      } catch (cause) {
        if (active) {
          setAuthorizedWorks([]);
          setAuthorizedWorksError(cause instanceof Error ? cause.message : "No se pudieron consultar los trabajos aceptados.");
          onAuthorizedWorksChange([], "error");
        }
      }
    })();
    return () => { active = false; };
  }, [allowed, data, documentoId, error, onAuthorizedWorksChange]);
  async function link(item: NonNullable<typeof data>["elegibles"][number]) { if (!canLink || !item.puede_vincularse) return; const path = item.vinculo_tipo === "aceptacion" && item.aceptacion_id ? `/cotizaciones/aceptaciones/${item.aceptacion_id}/vincular-hoja` : `/cotizaciones/${item.id}/vincular-hoja`; setBusyId(item.id + item.aceptacion_id); setError(""); try { await postCotizacionAction({ accessToken: await accessToken(), path, body: { documento_corto_id: documentoId } }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo vincular."); } finally { setBusyId(""); } }
  if (!allowed) return null;
  const content = <><div className="cq-sheet-quotes-heading"><div><h3>Cotizaciones relacionadas</h3><p>Compromisos comerciales vinculados a esta Hoja.</p></div><span className="cq-count">{data?.total_relacionadas ?? 0}</span></div>
    {error && <Message error={error}/>} {loading && <p className="cq-inline-note">Actualizando cotizaciones…</p>}
    {data?.relacionadas.length ? <div className="cq-related-list">{data.relacionadas.map((item, index) => <article className="cq-related-row" key={`${item.id}-${item.aceptacion_id ?? index}`}><div><Link href={`/cotizaciones/${item.id}`}><strong>{item.folio_formateado}</strong></Link><span>{item.destinatario_nombre}{item.destinatario_empresa ? ` · ${item.destinatario_empresa}` : ""}</span><small>{item.vinculo_tipo === "aceptacion" ? `Aceptación · revisión ${item.numero_revision}` : `Revisión ${item.numero_revision}`} · {formatCotizacionEstado(item.estado)}</small></div><strong>{money(item.total_bruto, item.moneda)}</strong></article>)}</div> : shouldShowNoLinkedQuotes(data, loading, error) ? <p className="cq-empty">Aún no hay cotizaciones vinculadas.</p> : null}
    {authorizedWorksError && <p className="cq-scope-warning" role="status">No se pudieron verificar los trabajos aceptados; no se mostrarán como autorizados. Actualiza las cotizaciones y vuelve a intentar.</p>}
    {authorizedWorks.length > 0 && <section className="cq-authorized-reference" aria-label="Trabajos autorizados"><h3>Trabajos autorizados</h3><div className="cq-related-list">{authorizedWorks.map((work, index) => <article className={`cq-work-snapshot${work.estado === "Retirado" ? " is-withdrawn" : ""}`} key={`${work.folioCotizacion}-${work.revision}-${index}`}><div><strong>{work.descripcion}</strong><small>{work.folioCotizacion} · revisión {work.revision} · {work.estado}</small></div><span>{work.cantidad} · {work.modalidad}</span></article>)}</div></section>}
    {data?.elegibles.length ? <details className="cq-eligible-details"><summary>Vincular otra cotización o aceptación ({data.elegibles.length})</summary><div className="cq-related-list">{data.elegibles.map((item,index) => <article className="cq-related-row" key={`${item.id}-${item.aceptacion_id ?? index}`}><div><strong>{item.folio_formateado}</strong><span>{item.destinatario_nombre}{item.destinatario_empresa ? ` · ${item.destinatario_empresa}` : ""}</span><small>{item.vinculo_tipo === "aceptacion" ? `Aceptación · revisión ${item.numero_revision}` : `Revisión ${item.numero_revision}`} · {formatCotizacionEstado(item.estado)}{item.motivo_bloqueo ? ` · ${item.motivo_bloqueo}` : ""}</small></div><div className="cq-related-actions"><strong>{money(item.total_bruto, item.moneda)}</strong><button className="button-secondary cq-small-button" disabled={!canLink || !item.puede_vincularse || busyId === item.id + item.aceptacion_id} onClick={() => void link(item)} type="button">Vincular</button></div></article>)}</div></details> : null}
  </>;
  return compact ? <div className="cq-sheet-quotes cq-sheet-quotes-compact">{content}</div> : <section className="panel cq-sheet-quotes"><div className="panel-header"><p className="page-eyebrow">Ventas · Fabricación</p></div>{content}</section>;
}

export function AuthorizedWorkPanel({ order }: { order: import("@/lib/fabricacion").FabricationOrder }) {
  const scope = order.alcance_autorizado_actual;
  const authorized = scope?.autorizados ?? []; const withdrawn = scope?.retirados ?? [];
  return <section className="panel cq-authorized-work"><div className="panel-header"><div><p className="page-eyebrow">Alcance confirmado</p><h2>Trabajos autorizados</h2><p>Solo incluye el alcance aceptado, sin precios ni datos del destinatario.</p></div><span className="status-pill">{authorized.length} autorizados</span></div>
    {order.alcance_pendiente_confirmar && <div className="cq-scope-warning" role="status">Hay cambios comerciales autorizados después de la última versión confirmada. Guarda y confirma una nueva versión para incorporarlos a las instrucciones de taller.</div>}
    {authorized.length ? <div className="cq-related-list">{authorized.map((work,index) => <article className="cq-work-snapshot" key={`${work.folio_cotizacion}-${work.revision}-${index}`}><div><strong>{work.descripcion}</strong><small>{work.folio_cotizacion} · revisión {work.revision} · {work.tipo}</small></div><span>{work.cantidad} · {work.modalidad}</span></article>)}</div> : <p className="cq-empty">La versión vigente no tiene conceptos comerciales autorizados vinculados.</p>}
    {withdrawn.length > 0 && <details className="cq-withdrawn-details"><summary>Trabajos retirados incluidos en esta versión ({withdrawn.length})</summary><div className="cq-related-list">{withdrawn.map((work,index) => <article className="cq-work-snapshot is-withdrawn" key={`${work.folio_cotizacion}-${work.revision}-${index}`}><div><strong>{work.descripcion}</strong><small>{work.folio_cotizacion} · revisión {work.revision} · retirado{work.motivo ? ` · ${work.motivo}` : ""}</small></div><span>{work.cantidad} · {work.modalidad}</span></article>)}</div></details>}
  </section>;
}

export function UnitCommercialHistory({ unidadId }: { unidadId: string }) {
  const allowed = usePermission("cotizaciones.consultar"); const [open, setOpen] = useState(false); const [data, setData] = useState<Awaited<ReturnType<typeof getHistorialComercialUnidad>> | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  async function toggle() { if (!allowed) return; if (open) { setOpen(false); return; } setOpen(true); if (data || loading) return; setLoading(true); setError(""); try { setData(await getHistorialComercialUnidad({ accessToken: await accessToken(), unidadId, limit: 100, offset: 0 })); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar el historial comercial."); } finally { setLoading(false); } }
  if (!allowed) return null;
  return <div className="cq-unit-history"><button className="text-button" aria-expanded={open} onClick={() => void toggle()} type="button">{open ? "Ocultar historial comercial" : "Historial comercial"}</button>{open && <div className="cq-unit-history-content">{loading ? <span>Cargando historial comercial…</span> : error ? <Message error={error}/> : data?.data.length ? data.data.map((quote) => <article className="cq-unit-quote" key={quote.id}><header><div><Link href={`/cotizaciones/${quote.id}`}><strong>{quote.folio_formateado}</strong></Link><span className={`status-pill cq-status-${quote.estado.toLowerCase()}`}><i className="status-dot"/>{formatCotizacionEstado(quote.estado)}</span></div><strong>{money(quote.total_bruto, quote.moneda)}</strong></header><p>{quote.destinatario_nombre}{quote.destinatario_empresa ? ` · ${quote.destinatario_empresa}` : ""} · {dateOnly(quote.creada_en)}</p>{quote.aceptaciones.map((acceptance) => <div className="cq-unit-acceptance" key={acceptance.id}><span>Aceptada {dateTime(acceptance.aceptada_en)}{acceptance.documento_corto_id ? " · vinculada a Hoja" : " · pendiente de vincular"}</span><ul>{quote.conceptos.filter((concept) => concept.revision_id === acceptance.revision_id).map((concept) => <li key={concept.id}>{concept.descripcion_snapshot} · {concept.cantidad} · {money(concept.importe_bruto, quote.moneda)}</li>)}</ul></div>)}</article>) : <span>No hay compromisos comerciales asociados a este vehículo.</span>}</div>}</div>;
}
