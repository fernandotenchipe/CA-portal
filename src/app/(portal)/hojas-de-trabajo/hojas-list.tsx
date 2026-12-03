"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { usePortalAuth } from "@/components/portal-auth";
import { Icon } from "@/components/icon";
import { InventoryCaptureList } from "@/components/inventory-capture-list";
import { ApiError, createDocumentoCorto, getAllClientes, getAllUnidadesForCliente, getDocumentosCortos, getInventarioChecklists, type ApiPage, type ChecklistVersion, type Cliente, type DocumentoCorto, type Unidad } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { canUseHojas, createSubmissionGuard, emptyHojaDraft, emptyRecepcionDraft, mapHojaError, toCreateHojaPayload, toRecepcionPayload, unitsForCliente, validateHojaDraft, validateRecepcionDraft, type HojaDraft, type HojaField, type RecepcionDraft } from "@/lib/hojas-form";
import { createInventoryElementPayload, type AdditionalInventoryDraft, type InventarioDraft } from "@/lib/inventario-form";
import { replaceSheetServiceTypes, SERVICE_OPTIONS, updateServiceTypes, type ServiceType } from "@/lib/fabricacion";

const pageSize = 20;
async function sessionToken() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new ApiError("No está configurada la conexión de autenticación.", 0);
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new ApiError("No se pudo recuperar la sesión de Supabase.", 0);
  if (!data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return { accessToken: data.session.access_token, supabase };
}
const dateLabel = (value: string | null) => value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value)) : "—";
const errorMessage = (error: unknown) => mapHojaError(error, "create").message;

export function HojasList({ createPage = false }: { createPage?: boolean }) {
  const router = useRouter();
  const { state, signOut } = usePortalAuth();
  const permissions = state.status === "authenticated" ? state.profile.permisos : [];
  const role = state.status === "authenticated" ? state.profile.rol.codigo : "";
  const canConsult = canUseHojas(permissions, role, "consultar");
  const canCreate = canUseHojas(permissions, role, "crear");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [clienteId, setClienteId] = useState("");
  const [unidadId, setUnidadId] = useState("");
  const [estado, setEstado] = useState<"" | "en_construccion" | "finalizado">("");
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [checklists, setChecklists] = useState<ChecklistVersion[]>([]);
  const [checklistsLoading, setChecklistsLoading] = useState(createPage);
  const [checklistLoadError, setChecklistLoadError] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [result, setResult] = useState<ApiPage<DocumentoCorto> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [formOpen, setFormOpen] = useState(createPage);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<HojaDraft>(emptyHojaDraft());
  const [receptionDraft, setReceptionDraft] = useState<RecepcionDraft>(emptyRecepcionDraft());
  const [checklistVersionId, setChecklistVersionId] = useState("");
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [createdSheetId, setCreatedSheetId] = useState("");
  const [inventoryDrafts, setInventoryDrafts] = useState<Record<string, InventarioDraft>>({});
  const [additionalInventory, setAdditionalInventory] = useState<AdditionalInventoryDraft[]>([]);
  const [additionalInput, setAdditionalInput] = useState({ codigo: "", etiqueta: "" });
  const [additionalError, setAdditionalError] = useState("");
  const [showAdditionalForm, setShowAdditionalForm] = useState(false);
  const [createOutcomeUnknown, setCreateOutcomeUnknown] = useState(false);
  const [checkingCreateOutcome, setCheckingCreateOutcome] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<HojaField, string>>>({});
  const [formError, setFormError] = useState("");
  const [receptionError, setReceptionError] = useState("");
  const [success, setSuccess] = useState("");
  const [refresh, setRefresh] = useState(0);
  const submissionGuard = useRef(createSubmissionGuard());
  const additionalCounter = useRef(0);

  useEffect(() => { const timer = window.setTimeout(() => { setQuery(queryInput.trim()); setPageIndex(0); }, 300); return () => window.clearTimeout(timer); }, [queryInput]);

  useEffect(() => {
    const controller = new AbortController(); let active = true;
    async function load() {
      if (createPage) { setLoading(false); return; }
      setLoading(true); setError(null);
      try {
        const { accessToken } = await sessionToken();
        const page = await getDocumentosCortos({ accessToken, q: query, clienteId, unidadId, estado, limit: pageSize, offset: pageIndex * pageSize, signal: controller.signal });
        if (active) setResult(page);
      } catch (cause) { if (active && !controller.signal.aborted) setError(cause instanceof ApiError ? cause : new ApiError(errorMessage(cause), 0)); }
      finally { if (active) setLoading(false); }
    }
    void load(); return () => { active = false; controller.abort(); };
  }, [query, clienteId, unidadId, estado, pageIndex, refresh, createPage]);

  useEffect(() => {
    if (!canConsult) return;
    const controller = new AbortController(); let active = true;
    async function loadOptions() {
      setLoadingOptions(true);
      try { const { accessToken } = await sessionToken(); const rows = await getAllClientes({ accessToken, signal: controller.signal }); if (active) setClientes(rows); }
      catch { if (active) setClientes([]); }
      finally { if (active) setLoadingOptions(false); }
    }
    void loadOptions(); return () => { active = false; controller.abort(); };
  }, [canConsult, refresh]);

  useEffect(() => {
    if (!formOpen || !canConsult) return;
    const controller = new AbortController(); let active = true;
    async function loadChecklists() {
      setChecklistsLoading(true); setChecklistLoadError("");
      try {
        const { accessToken } = await sessionToken(); const rows = await getInventarioChecklists({ accessToken, signal: controller.signal });
        if (active) {
          setChecklists(rows);
          const initial = rows.find((version) => version.codigo === "CA_GENERAL");
          if (initial) setChecklistVersionId((current) => current || initial.id);
        }
      }
      catch (cause) { if (active && !controller.signal.aborted) setChecklistLoadError(mapHojaError(cause, "create").message); }
      finally { if (active) setChecklistsLoading(false); }
    }
    void loadChecklists(); return () => { active = false; controller.abort(); };
  }, [formOpen, canConsult]);

  useEffect(() => {
    if (!clienteId && !formOpen) return;
    const targetClient = formOpen ? draft.cliente_id : clienteId;
    if (!targetClient) return;
    const controller = new AbortController(); let active = true;
    async function loadUnits() {
      try { const { accessToken } = await sessionToken(); const rows = await getAllUnidadesForCliente({ accessToken, clienteId: targetClient, signal: controller.signal }); if (active) setUnidades(rows); }
      catch { if (active) setUnidades([]); }
    }
    void loadUnits(); return () => { active = false; controller.abort(); };
  }, [clienteId, formOpen, draft.cliente_id]);

  async function reload() {
    if (error?.status === 401) { await signOut(); router.replace("/login"); return; }
    setRefresh((value) => value + 1);
  }
  function resetFilters() { setQueryInput(""); setQuery(""); setClienteId(""); setUnidadId(""); setEstado(""); setPageIndex(0); }
  function closeForm(force = false) { if (saving && !force) return; if (createPage) { router.push("/hojas-de-trabajo"); return; } setFormOpen(false); setDraft(emptyHojaDraft()); setReceptionDraft(emptyRecepcionDraft()); setChecklistVersionId(""); setServiceTypes([]); setCreatedSheetId(""); setInventoryDrafts({}); setAdditionalInventory([]); setAdditionalInput({ codigo: "", etiqueta: "" }); setAdditionalError(""); setShowAdditionalForm(false); setCreateOutcomeUnknown(false); setCheckingCreateOutcome(false); setFieldErrors({}); setFormError(""); setReceptionError(""); }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (saving || createdSheetId || !submissionGuard.current.acquire()) return;
    const errors = validateHojaDraft(draft); const physicalError = validateRecepcionDraft(receptionDraft); setFieldErrors(errors); setFormError(""); setReceptionError(physicalError ?? "");
    if (Object.keys(errors).length || physicalError) { submissionGuard.current.release(); return; }
    setSaving(true);
    try {
      const { accessToken } = await sessionToken();
      const payload = toCreateHojaPayload(draft);
      const reception = toRecepcionPayload(receptionDraft);
      if (reception) payload.recepcion = reception;
      if (checklistVersionId) {
        const selectedChecklist = checklists.find((version) => version.id === checklistVersionId);
        if (!selectedChecklist) throw new ApiError("La plantilla seleccionada ya no está disponible. Vuelve a consultar las plantillas.", 409);
        payload.inventario = { checklist_version_id: checklistVersionId, elementos: createInventoryElementPayload(selectedChecklist.elementos, inventoryDrafts, additionalInventory) };
      }
      const created = await createDocumentoCorto({ accessToken, payload });
      if (serviceTypes.length) {
        try {
          await replaceSheetServiceTypes({ accessToken, sheetId: created.id, types: serviceTypes });
        } catch (cause) {
          setCreatedSheetId(created.id);
          setSuccess("La Hoja " + created.folio_fisico + " se creó; la clasificación de servicios no se guardó.");
          setFormError("La Hoja ya existe. No vuelvas a enviar la creación. Abre el registro para reintentar únicamente la clasificación: " + mapHojaError(cause, "edit").message);
          return;
        }
      }
      setCreateOutcomeUnknown(false); setSuccess(`La hoja ${created.folio_fisico} quedó registrada${checklistVersionId ? " con su inventario" : ""}.`);
      if (createPage) { router.replace("/hojas-de-trabajo"); return; }
      closeForm(true); resetFilters(); setResult(null); setRefresh((value) => value + 1);
    } catch (cause) {
      const mapped = mapHojaError(cause, "create"); setFormError(mapped.message); if (mapped.folioError) setFieldErrors((previous) => ({ ...previous, folio_fisico: mapped.folioError }));
      if (mapped.status === 0 || mapped.status >= 500) setCreateOutcomeUnknown(true);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { submissionGuard.current.release(); setSaving(false); }
  }
  async function verifyCreateOutcome() {
    if (!createOutcomeUnknown || checkingCreateOutcome) return;
    setCheckingCreateOutcome(true); setFormError("");
    try {
      const { accessToken } = await sessionToken();
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      const page = await getDocumentosCortos({ accessToken, folioFisico: draft.folio_fisico, limit: 100, offset: 0 });
      const normalized = draft.folio_fisico.replace(/\s+/gu, "").toLocaleUpperCase("es-MX");
      const existing = page.data.find((row) => row.folio_fisico_normalizado === normalized);
      if (existing) {
        closeForm(true); setSuccess(`Ya existe una hoja con el folio ${existing.folio_fisico}. No se reenvió la creación; revisa esa hoja antes de capturar otra.`); resetFilters(); setResult(null); setRefresh((value) => value + 1);
      } else {
        setCreateOutcomeUnknown(false); setFormError("No se encontró ese folio. Los datos siguen en el formulario y ya puedes volver a intentar; la unicidad del folio evita crear duplicados.");
      }
    } catch (cause) {
      const mapped = mapHojaError(cause, "create"); setFormError(`No se pudo verificar si la hoja se registró. Conservamos la captura y no habilitamos otro envío: ${mapped.message}`);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { setCheckingCreateOutcome(false); }
  }
  function addAdditionalInventoryItem() {
    if (!additionalInput.codigo.trim() || !additionalInput.etiqueta.trim()) { setAdditionalError("Escribe el código y la descripción del accesorio adicional."); return; }
    const id = `additional-${additionalCounter.current++}`;
    setAdditionalInventory((current) => [...current, { id, codigo: additionalInput.codigo.trim(), etiqueta: additionalInput.etiqueta.trim(), estado_codigo: null, observaciones: "" }]);
    setAdditionalInput({ codigo: "", etiqueta: "" }); setAdditionalError(""); setShowAdditionalForm(false);
  }
  function setField<K extends HojaField>(field: K, value: HojaDraft[K]) { setDraft((current) => ({ ...current, [field]: value })); setFieldErrors((current) => ({ ...current, [field]: undefined })); }
  function setReceptionField<K extends keyof RecepcionDraft>(field: K, value: RecepcionDraft[K]) { setReceptionDraft((current) => ({ ...current, [field]: value })); setReceptionError(""); }
  const selectedClient = clientes.find((cliente) => cliente.id === draft.cliente_id);
  const selectedUnit = unidades.find((unidad) => unidad.id === draft.unidad_id);
  const selectedChecklist = checklists.find((version) => version.id === checklistVersionId);

  if (!canConsult) return <section className="panel access-denied"><Icon name="shield" size={24} /><h2>Sin permiso para consultar hojas de trabajo</h2><p>Se requiere “documentos_cortos.consultar” y un rol autorizado.</p></section>;
  const totalPages = result ? Math.ceil(result.total / pageSize) : 0;
  const setFilter = (callback: () => void) => { callback(); setPageIndex(0); };

  return <>
    {!createPage && <>
    <div className="page-heading"><div><p className="page-eyebrow">Operación de taller</p><h1 className="page-title">Hojas de trabajo</h1><p className="page-subtitle">Consulta y administra las hojas cortas de fabricación y reparación.</p></div><Link aria-disabled={!canCreate} className={`button-primary${canCreate ? "" : " is-disabled"}`} href={canCreate ? "/hojas-de-trabajo/nueva" : "/hojas-de-trabajo"} onClick={(event) => { if (!canCreate) event.preventDefault(); }} title={canCreate ? "Registrar una hoja de trabajo" : "Tu cuenta no tiene permiso para registrar hojas"}><Icon name="plus" size={16} />Nueva hoja</Link></div>
    {success && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><span>{success}</span><button aria-label="Cerrar confirmación" className="notice-dismiss" onClick={() => setSuccess("")} type="button"><Icon name="close" size={15} /></button></div>}
    <div className="toolbar-row hoja-toolbar">
      <label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar hoja por folio, cliente o unidad" onChange={(event) => setQueryInput(event.currentTarget.value)} placeholder="Buscar folio, cliente o unidad" type="search" value={queryInput} /></label>
      <label className="hoja-filter"><span>Cliente</span><select aria-label="Filtrar por cliente" onChange={(event) => setFilter(() => setClienteId(event.currentTarget.value))} value={clienteId}><option value="">Todos</option>{clientes.map((cliente) => <option key={cliente.id} value={cliente.id}>{cliente.nombre}</option>)}</select></label>
      <label className="hoja-filter"><span>Unidad</span><select aria-label="Filtrar por unidad" disabled={!clienteId} onChange={(event) => setFilter(() => setUnidadId(event.currentTarget.value))} value={unidadId}><option value="">Todas</option>{unidades.map((unidad) => <option key={unidad.id} value={unidad.id}>{unidad.numero_serie}</option>)}</select></label>
      <label className="hoja-filter"><span>Estado</span><select aria-label="Filtrar por estado" onChange={(event) => setFilter(() => setEstado(event.currentTarget.value as typeof estado))} value={estado}><option value="">Todos</option><option value="en_construccion">En construcción</option><option value="finalizado">Finalizado</option></select></label>
      <button className="button-secondary" onClick={resetFilters} type="button">Limpiar</button>
      {loadingOptions && <span className="field-hint">Cargando opciones…</span>}
    </div>
    <section aria-labelledby="hojas-title" className="panel">
      <div className="panel-header"><div><h2 id="hojas-title">Directorio de hojas</h2><p>Información consultada desde el backend</p></div><span className="status-pill"><i className="status-dot" />{loading ? "Cargando" : result ? `${result.total} ${result.total === 1 ? "hoja" : "hojas"}` : "Sin datos"}</span></div>
      <div className="table-wrap"><table className="data-table hojas-table"><thead><tr><th>Folio físico</th><th>Cliente</th><th>Unidad</th><th>Estado</th><th>Fecha</th><th>Acción</th></tr></thead><tbody>
        {loading ? <tr><td className="list-state-cell" colSpan={6}><span className="table-loading"><i className="spinner" />Cargando hojas…</span></td></tr>
          : error ? <tr><td className="list-state-cell" colSpan={6}><div className="list-error" role="alert"><Icon name={error.status === 403 ? "shield" : "info"} size={23} /><strong>{error.status === 401 ? "La sesión venció" : error.status === 403 ? "Acceso denegado" : "No se pudo cargar el directorio"}</strong><p>{error.message}</p><button className="button-primary" onClick={() => void reload()} type="button">{error.status === 401 ? "Ir al inicio de sesión" : "Reintentar"}</button></div></td></tr>
            : !result?.data.length ? <tr><td className="list-state-cell" colSpan={6}><div className="empty-state"><span className="empty-icon"><Icon name="clipboard" size={22} /></span><strong>{query || clienteId || unidadId || estado ? "No se encontraron hojas" : "Aún no hay hojas registradas"}</strong><p>{query || clienteId || unidadId || estado ? "Cambia la búsqueda o los filtros para revisar otros resultados." : "Al registrar la primera hoja, aparecerá aquí vinculada a su cliente y unidad."}</p></div></td></tr>
              : result.data.map((documento) => <tr key={documento.id}><td><span className="unit-serial">{documento.folio_fisico}</span>{documento.cancelado_en && <span className="client-secondary">Cancelada</span>}</td><td><span className="client-name">{documento.cliente_nombre}</span></td><td><span className="client-name">{documento.numero_serie}</span></td><td><span className={`status-pill hoja-state ${documento.estado_trabajo === "finalizado" ? "is-done" : "is-progress"}`}><i className="status-dot" />{documento.estado_trabajo === "finalizado" ? "Finalizada" : "En construcción"}</span></td><td>{dateLabel(documento.fecha_documento ?? documento.creado_en)}</td><td><Link className="button-secondary row-edit-button" href={`/hojas-de-trabajo/${documento.id}`}>Abrir hoja</Link></td></tr>)}
      </tbody></table></div>
      {result && !error && <div className="pagination-row"><p className="pagination-summary">Mostrando <strong>{result.data.length ? result.offset + 1 : 0}–{Math.min(result.offset + result.data.length, result.total)}</strong> de <strong>{result.total}</strong></p><div className="pagination-controls"><button className="button-secondary" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((value) => value - 1)} type="button">Anterior</button><span className="page-number">{totalPages ? `${pageIndex + 1} / ${totalPages}` : "0 / 0"}</span><button className="button-secondary" disabled={pageIndex + 1 >= totalPages || loading} onClick={() => setPageIndex((value) => value + 1)} type="button">Siguiente</button></div></div>}
    </section>
    </>}
    {formOpen && <div className={createPage ? "hoja-create-page" : "dialog-backdrop"} role={createPage ? undefined : "presentation"}><section aria-labelledby="hoja-form-title" aria-modal={createPage ? undefined : true} className={createPage ? "hoja-create-surface" : "cliente-dialog hoja-dialog"} role={createPage ? undefined : "dialog"}><header className={createPage ? "hoja-create-header" : "cliente-dialog-header"}><div>{createPage && <Link className="hoja-create-back" href="/hojas-de-trabajo">← Volver a hojas</Link>}<p className="page-eyebrow">Operación de taller · Hoja física</p><h2 id="hoja-form-title">Nueva hoja corta</h2><p>Captura datos generales, recepción y accesorios en una sola pantalla.</p></div>{!createPage && <button aria-label="Cerrar formulario" className="icon-button" disabled={saving || checkingCreateOutcome} onClick={() => closeForm()} type="button"><Icon name="close" size={18} /></button>}</header>
      <form className={createPage ? "hoja-create-form" : ""} noValidate onSubmit={(event) => void submit(event)}><div className={`cliente-form-fields hoja-form-fields${createPage ? " hoja-create-fields" : ""}`}>
        {createPage && <div className="hoja-form-section-heading hoja-wide"><span>A · Datos generales</span><small>Folio, fecha, cliente y unidad</small></div>}
        <div className="cliente-form-field"><label htmlFor="hoja-folio">Folio físico <span className="field-requirement">Obligatorio</span></label><input aria-describedby={fieldErrors.folio_fisico ? "hoja-folio-error" : "hoja-folio-hint"} aria-invalid={Boolean(fieldErrors.folio_fisico)} autoComplete="off" id="hoja-folio" onChange={(event) => setField("folio_fisico", event.currentTarget.value)} placeholder="Ej. AG-0249" value={draft.folio_fisico} /><small className="field-hint" id="hoja-folio-hint">Se guarda en mayúsculas, sin espacios y conserva los guiones.</small>{fieldErrors.folio_fisico && <small className="field-error" id="hoja-folio-error">{fieldErrors.folio_fisico}</small>}</div>
        <div className="cliente-form-field"><label htmlFor="hoja-fecha">Fecha de la hoja <span className="field-requirement">Opcional</span></label><input id="hoja-fecha" onChange={(event) => setField("fecha_documento", event.currentTarget.value)} type="date" value={draft.fecha_documento} />{fieldErrors.fecha_documento && <small className="field-error">{fieldErrors.fecha_documento}</small>}</div>
        <div className="cliente-form-field"><label htmlFor="hoja-cliente">Cliente <span className="field-requirement">Obligatorio</span></label><select aria-invalid={Boolean(fieldErrors.cliente_id)} disabled={loadingOptions} id="hoja-cliente" onChange={(event) => { setField("cliente_id", event.currentTarget.value); setField("unidad_id", ""); }} value={draft.cliente_id}><option value="">{loadingOptions ? "Cargando clientes…" : "Selecciona un cliente"}</option>{clientes.map((cliente) => <option key={cliente.id} value={cliente.id}>{cliente.nombre}</option>)}</select>{fieldErrors.cliente_id && <small className="field-error">{fieldErrors.cliente_id}</small>}</div>
        <div className="cliente-form-field"><label htmlFor="hoja-unidad">Unidad <span className="field-requirement">Obligatoria</span></label><select aria-invalid={Boolean(fieldErrors.unidad_id)} disabled={!draft.cliente_id} id="hoja-unidad" onChange={(event) => setField("unidad_id", event.currentTarget.value)} value={draft.unidad_id}><option value="">{draft.cliente_id ? "Selecciona una unidad" : "Primero selecciona un cliente"}</option>{unitsForCliente(unidades, draft.cliente_id).map((unidad) => <option key={unidad.id} value={unidad.id}>{unidad.numero_serie} · {[unidad.marca, unidad.modelo].filter(Boolean).join(" ") || "Camión"}</option>)}</select>{fieldErrors.unidad_id && <small className="field-error">{fieldErrors.unidad_id}</small>}</div>
        {selectedClient && selectedUnit && <div className="hoja-master-preview hoja-wide" aria-live="polite"><div className="hoja-master-preview-title"><strong>B · Datos maestros vinculados</strong><small>Vista informativa · el backend conservará una copia histórica al guardar</small></div><div className="hoja-master-preview-grid"><span><b>Cliente</b>{selectedClient.nombre}</span><span><b>Teléfono</b>{selectedClient.telefono || "Sin registrar"}</span><span><b>Correo</b>{selectedClient.correo || "Sin registrar"}</span><span><b>Número de serie</b>{selectedUnit.numero_serie}</span><span><b>Tipo de camión</b>{selectedUnit.tipo_camion || "Sin registrar"}</span><span><b>Marca</b>{selectedUnit.marca || "Sin registrar"}</span><span><b>Modelo</b>{selectedUnit.modelo || "Sin registrar"}</span><span><b>Año</b>{selectedUnit.anio ?? "Sin registrar"}</span><span><b>Placas</b>{selectedUnit.placas || "Sin registrar"}</span><span><b>Color</b>{selectedUnit.color || "Sin registrar"}</span><span><b>Chasis</b>{selectedUnit.chasis || "Sin registrar"}</span></div></div>}
        <div className="hoja-form-section-heading hoja-wide"><span>C · Clasificación de servicios</span><small>Opcional · puedes combinar servicios</small></div>
        <fieldset className="service-classification-options hoja-wide" disabled={saving || Boolean(createdSheetId)}><legend>Selecciona los servicios de esta Hoja</legend>{SERVICE_OPTIONS.map((option) => <label key={option.value}><input checked={serviceTypes.includes(option.value)} onChange={(event) => { const checked = event.currentTarget.checked; setServiceTypes((current) => updateServiceTypes(current, option.value, checked)); }} type="checkbox" />{option.label}</label>)}<small>Una Hoja puede incluir fabricación, reparación y modificación. Solo se ofrecerá crear Orden si eliges Fabricación nueva.</small></fieldset>
        {createdSheetId && <div className="form-error-banner hoja-wide" role="alert"><Icon name="info" size={16} /><div><strong>La Hoja ya se creó</strong><p>{formError}</p><Link className="button-secondary" href={"/hojas-de-trabajo/" + createdSheetId}>Abrir Hoja y completar clasificación</Link></div></div>}
        <div className="hoja-form-section-heading hoja-wide"><span>D · Trabajo solicitado</span><small>Observaciones generales · opcional</small></div>
        <div className="cliente-form-field hoja-wide"><label htmlFor="hoja-observaciones">Descripción de la solicitud <span className="field-requirement">Opcional</span></label><textarea id="hoja-observaciones" onChange={(event) => setField("observaciones", event.currentTarget.value)} placeholder="Describe qué reparación o trabajo solicita el cliente" rows={2} value={draft.observaciones} /><small className="field-hint">Se guarda en las observaciones de la hoja; los trabajos individuales pueden detallarse desde el registro.</small></div>
        <div className="hoja-form-section-heading hoja-wide"><span>E · Recepción del vehículo</span><small>Campos opcionales</small></div>
        <div className="cliente-form-field"><label htmlFor="hoja-agencia">Agencia</label><input id="hoja-agencia" onChange={(event) => setReceptionField("agencia", event.currentTarget.value)} value={receptionDraft.agencia} /></div>
        <div className="cliente-form-field"><label htmlFor="hoja-vendedor">Vendedor</label><input id="hoja-vendedor" onChange={(event) => setReceptionField("vendedor", event.currentTarget.value)} value={receptionDraft.vendedor} /></div>
        <div className="cliente-form-field"><label htmlFor="hoja-combustible-tipo">Tipo de combustible</label><input id="hoja-combustible-tipo" onChange={(event) => setReceptionField("tipo_combustible", event.currentTarget.value)} placeholder="Ej. Diésel" value={receptionDraft.tipo_combustible} /></div>
        <div className="cliente-form-field"><label htmlFor="hoja-combustible-nivel">Nivel de combustible <span className="field-hint-inline">0–100%</span></label><div className="hoja-percent-input"><input aria-describedby={receptionError ? "hoja-combustible-error" : undefined} aria-invalid={Boolean(receptionError)} id="hoja-combustible-nivel" max="100" min="0" onChange={(event) => setReceptionField("nivel_combustible_porcentaje", event.currentTarget.value)} step="1" type="number" value={receptionDraft.nivel_combustible_porcentaje} /><span>%</span></div>{receptionError && <small className="field-error" id="hoja-combustible-error">{receptionError}</small>}</div>
        <div className="cliente-form-field hoja-wide hoja-reception-wide"><label htmlFor="hoja-condiciones-ingreso">Condiciones de ingreso</label><textarea id="hoja-condiciones-ingreso" onChange={(event) => setReceptionField("condiciones_ingreso", event.currentTarget.value)} rows={2} value={receptionDraft.condiciones_ingreso} /></div>
        <div className="cliente-form-field"><label htmlFor="hoja-recibido-por">Persona que recibe</label><input id="hoja-recibido-por" onChange={(event) => setReceptionField("recibido_por", event.currentTarget.value)} value={receptionDraft.recibido_por} /></div>
        <div className="cliente-form-field hoja-wide hoja-reception-wide"><label htmlFor="hoja-observaciones-recepcion">Observaciones de recepción</label><textarea id="hoja-observaciones-recepcion" onChange={(event) => setReceptionField("observaciones", event.currentTarget.value)} rows={2} value={receptionDraft.observaciones} /></div>
        <div className="hoja-form-section-heading hoja-wide"><span>F · Inventario de accesorios</span><small>Opcional</small></div>
        <div className="cliente-form-field hoja-wide"><label htmlFor="hoja-checklist">Plantilla de inventario <span className="field-requirement">Opcional</span></label><select disabled={saving || checklistsLoading || Boolean(checklistLoadError) || !checklists.length} id="hoja-checklist" onChange={(event) => { setChecklistVersionId(event.currentTarget.value); setInventoryDrafts({}); setAdditionalInventory([]); setAdditionalError(""); }} value={checklistVersionId}><option value="">{checklistsLoading ? "Consultando plantillas…" : checklistLoadError ? "No disponible; continúa sin inventario" : "No incluir inventario"}</option>{checklists.map((version) => <option key={version.id} value={version.id}>{version.nombre}</option>)}</select>{checklistLoadError && <small className="field-hint">{checklistLoadError}</small>}{!checklistsLoading && !checklistLoadError && !checklists.length && <small className="field-hint">No hay plantillas publicadas. Podrás iniciar el inventario después; no se cargarán accesorios de ejemplo.</small>}</div>
        {selectedChecklist && <section aria-label="Captura de accesorios" className="hoja-create-inventory hoja-wide"><div className="hoja-create-inventory-heading"><div><strong>{selectedChecklist.nombre}</strong><small>Marca estados y observaciones; se guardan en la misma operación que la hoja.</small></div><span className="status-pill">{selectedChecklist.elementos.filter((element) => inventoryDrafts[element.id]?.estado_codigo !== null && inventoryDrafts[element.id]?.estado_codigo !== undefined).length + additionalInventory.filter((item) => item.estado_codigo !== null).length} / {selectedChecklist.elementos.length + additionalInventory.length}</span></div><InventoryCaptureList disabled={saving || !canCreate} onObservationsChange={(id, observations) => { if (id.startsWith("additional-")) { setAdditionalInventory((current) => current.map((item) => item.id === id ? { ...item, observaciones: observations } : item)); return; } setInventoryDrafts((current) => ({ ...current, [id]: { estado_codigo: current[id]?.estado_codigo ?? null, observaciones: observations } })); }} onStateChange={(id, state) => { if (id.startsWith("additional-")) { setAdditionalInventory((current) => current.map((item) => item.id === id ? { ...item, estado_codigo: state } : item)); return; } setInventoryDrafts((current) => ({ ...current, [id]: { estado_codigo: state, observaciones: current[id]?.observaciones ?? "" } })); }} rows={[...selectedChecklist.elementos].sort((left, right) => left.orden - right.orden).map((element) => ({ id: element.id, label: element.etiqueta, state: inventoryDrafts[element.id]?.estado_codigo ?? null, observations: inventoryDrafts[element.id]?.observaciones ?? "" })).concat(additionalInventory.map((item) => ({ id: item.id, label: item.etiqueta, state: item.estado_codigo, observations: item.observaciones, additional: true })))} />
        <div className="hoja-create-additional"><button aria-expanded={showAdditionalForm} className="button-secondary" disabled={saving} onClick={() => setShowAdditionalForm((visible) => !visible)} type="button">{showAdditionalForm ? "Cerrar accesorio adicional" : "Agregar accesorio adicional"}</button>{showAdditionalForm && <div className="hoja-create-additional-form"><label className="cliente-form-field"><span>Código requerido</span><input maxLength={100} onChange={(event) => { const value = event.currentTarget.value; setAdditionalInput((current) => ({ ...current, codigo: value })); }} value={additionalInput.codigo} /></label><label className="cliente-form-field"><span>Descripción requerida</span><input maxLength={250} onChange={(event) => { const value = event.currentTarget.value; setAdditionalInput((current) => ({ ...current, etiqueta: value })); }} value={additionalInput.etiqueta} /></label><button className="button-secondary" disabled={saving} onClick={addAdditionalInventoryItem} type="button">Añadir a la captura</button>{additionalError && <small className="field-error" role="alert">{additionalError}</small>}</div>}</div>
        </section>}
      </div>{formError && <div className="form-error-banner" role="alert"><Icon name={formError.includes("permiso") ? "shield" : "info"} size={16} /><div><strong>{createOutcomeUnknown ? "Confirma el resultado antes de reintentar" : "No se pudo guardar la hoja"}</strong><p>{formError}</p>{createOutcomeUnknown && <button className="button-secondary" disabled={checkingCreateOutcome} onClick={() => void verifyCreateOutcome()} type="button">{checkingCreateOutcome ? "Verificando folio…" : "Verificar si se creó"}</button>}</div></div>}<footer className={`cliente-dialog-footer${createPage ? " hoja-create-footer" : ""}`}><button className="button-secondary" disabled={saving || checkingCreateOutcome} onClick={() => closeForm()} type="button">Cancelar</button><button className="button-primary" disabled={!canCreate || saving || checkingCreateOutcome || createOutcomeUnknown} type="submit">{saving ? <><i className="button-spinner" />Guardando…</> : "Guardar hoja"}</button></footer></form>
    </section></div>}
  </>;
}
