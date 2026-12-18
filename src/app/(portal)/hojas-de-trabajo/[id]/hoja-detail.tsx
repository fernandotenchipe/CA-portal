"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePortalAuth } from "@/components/portal-auth";
import { SheetQuotesPanel } from "@/components/cotizaciones-flexibles";
import { Icon } from "@/components/icon";
import { ApiError, createTrabajo, finalizeDocumentoCorto, finalizeTrabajo, getAllClientes, getAllUnidadesForCliente, getDocumentoCorto, getInventarioChecklists, getTrabajos, updateDocumentoCorto, updateTrabajo, type ChecklistVersion, type Cliente, type DocumentoCorto, type Trabajo, type Unidad } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { HojaFisicaPanel } from "./hoja-fisica-panel";
import { buildHojaPrintData } from "@/lib/hoja-print";
import type { TrabajoCotizadoAutorizado } from "@/lib/cotizaciones-flexibles";
import { canEditTrabajo, canFinalizeTrabajo, canRecordVehicleDelivery, canUseHojas, canUseTrabajos, createSubmissionGuard, emptyTrabajoDraft, hojaToDraft, mapHojaError, toHandoffPayload, toTrabajoPayload, toUpdateHojaPayload, unitsForCliente, validateHojaDraft, validateTrabajoDraft, trabajoToDraft, updateHandoffDraft, type HandoffDraft, type HojaDraft, type HojaField, type TrabajoDraft, type TrabajoField } from "@/lib/hojas-form";
import { canUseFabrication, createFabricationOrder, fabricationErrorMessage, replaceSheetServiceTypes, SERVICE_OPTIONS, updateServiceTypes, type ServiceType } from "@/lib/fabricacion";

async function token() {
  const supabase = getSupabaseBrowserClient(); if (!supabase) throw new ApiError("No está configurada la conexión de autenticación.", 0);
  const { data, error } = await supabase.auth.getSession(); if (error) throw new ApiError("No se pudo recuperar la sesión de Supabase.", 0);
  if (!data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return { accessToken: data.session.access_token, supabase };
}
const dateLabel = (value: string | null) => value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value)) : "—";
const printValue = (value: string | number | null) => value === null || value === "" ? "—" : String(value);

export function HojaDetail({ documentoId }: { documentoId: string }) {
  const router = useRouter(); const { state, signOut } = usePortalAuth();
  const permissions = state.status === "authenticated" ? state.profile.permisos : [];
  const role = state.status === "authenticated" ? state.profile.rol.codigo : "";
  const canRead = canUseHojas(permissions, role, "consultar"); const canEdit = canUseHojas(permissions, role, "editar");
  const canReadWorks = canUseTrabajos(permissions, role, "consultar"); const canCreateWork = canUseTrabajos(permissions, role, "crear"); const canEditWork = canUseTrabajos(permissions, role, "editar");
  const canCreateFabrication = canUseFabrication(permissions, "crear");
  const [serviceTypesDraft, setServiceTypesDraft] = useState<ServiceType[]>([]);
  const [serviceSaving, setServiceSaving] = useState(false);
  const [serviceError, setServiceError] = useState("");
  const [fabricationCreating, setFabricationCreating] = useState(false);
  const [creationRetryPending, setCreationRetryPending] = useState(false);
  const [documento, setDocumento] = useState<DocumentoCorto | null>(null); const [trabajos, setTrabajos] = useState<Trabajo[]>([]);
  const [trabajosCotizados, setTrabajosCotizados] = useState<TrabajoCotizadoAutorizado[]>([]);
  const [estadoTrabajosCotizados, setEstadoTrabajosCotizados] = useState<"loading" | "ready" | "error" | "unavailable">(permissions.includes("cotizaciones.consultar") ? "loading" : "unavailable");
  const [clientes, setClientes] = useState<Cliente[]>([]); const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [workError, setWorkError] = useState(""); const [success, setSuccess] = useState("");
  const [printChecklistResult, setPrintChecklistResult] = useState<{ versionId: string; checklist: ChecklistVersion | null; error: string } | null>(null);
  const [refresh, setRefresh] = useState(0); const [editSheet, setEditSheet] = useState(false); const [sheetDraft, setSheetDraft] = useState<HojaDraft | null>(null);
  const [sheetErrors, setSheetErrors] = useState<Partial<Record<HojaField, string>>>({}); const [sheetSaving, setSheetSaving] = useState(false); const [sheetError, setSheetError] = useState("");
  const [workEditor, setWorkEditor] = useState<Trabajo | "new" | null>(null); const [workDraft, setWorkDraft] = useState<TrabajoDraft>(emptyTrabajoDraft()); const [workErrors, setWorkErrors] = useState<Partial<Record<TrabajoField, string>>>({}); const [workSaving, setWorkSaving] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<"sheet" | Trabajo | null>(null); const [confirming, setConfirming] = useState(false);
  const [handoffDraft, setHandoffDraft] = useState<HandoffDraft>({ persona_entrega: "", persona_recibe_vehiculo: "", observaciones: "" });
  const [inventoryUnsaved, setInventoryUnsaved] = useState(false); const [inventorySaving, setInventorySaving] = useState(false);
  const sheetGuard = useRef(createSubmissionGuard()); const workGuard = useRef(createSubmissionGuard()); const finalizationGuard = useRef(createSubmissionGuard());
  const serviceActionGuard = useRef(createSubmissionGuard());
  const updateAuthorizedWorks = useCallback((works: TrabajoCotizadoAutorizado[], status: "loading" | "ready" | "error" | "unavailable") => { setTrabajosCotizados(works); setEstadoTrabajosCotizados(status); }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      async function load() {
        setLoading(true); setError(""); setWorkError("");
        try {
          const { accessToken } = await token();
          const doc = await getDocumentoCorto({ accessToken, documentoId }); if (!active) return; setDocumento(doc); setServiceTypesDraft(doc.tipos_servicio ?? []);
          if (canReadWorks) {
            try { const rows = await getTrabajos({ accessToken, documentoId }); if (active) setTrabajos(rows); }
            catch (cause) {
              if (!active) return;
              if (cause instanceof ApiError && cause.status === 401) setError(mapHojaError(cause, "edit").message);
              else { setWorkError(mapHojaError(cause, "work").message); setTrabajos([]); }
            }
          } else { setWorkError("Tu cuenta no tiene permiso para consultar los trabajos de esta hoja."); setTrabajos([]); }
        } catch (cause) { if (active) setError(mapHojaError(cause, "edit").message); }
        finally { if (active) setLoading(false); }
      }
      void load();
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [canReadWorks, documentoId, refresh]);
  useEffect(() => {
    const checklistVersionId = documento?.inventario?.checklist_version_id;
    if (!checklistVersionId) return;
    const versionId = checklistVersionId;
    const controller = new AbortController(); let active = true;
    async function loadChecklist() {
      try {
        const { accessToken } = await token();
        const versions = await getInventarioChecklists({ accessToken, signal: controller.signal });
        if (!active) return;
        const matchingVersion = versions.find((version) => version.id === versionId);
        setPrintChecklistResult({ versionId, checklist: matchingVersion ?? null, error: matchingVersion ? "" : "No se pudo recuperar el orden del checklist usado por esta hoja; no se imprimió para evitar alterar su orden histórico." });
      } catch {
        if (active) setPrintChecklistResult({ versionId, checklist: null, error: "No se pudo consultar el checklist para preparar la impresión." });
      }
    }
    void loadChecklist();
    return () => { active = false; controller.abort(); };
  }, [documento?.inventario?.checklist_version_id]);
  useEffect(() => {
    if (!editSheet || !documento) return;
    const controller = new AbortController(); let active = true;
    const customerId = sheetDraft?.cliente_id ?? documento.cliente_id ?? "";
    async function lookups() {
      try { const { accessToken } = await token(); const [clients, units] = await Promise.all([
        getAllClientes({ accessToken, signal: controller.signal }),
        getAllUnidadesForCliente({ accessToken, clienteId: customerId, signal: controller.signal }),
      ]); if (active) { setClientes(clients); setUnidades(units); } }
      catch { if (active) setSheetError("No se pudieron cargar clientes y unidades para editar la hoja."); }
    }
    void lookups(); return () => { active = false; controller.abort(); };
  }, [editSheet, documento, sheetDraft?.cliente_id]);

  async function retry() { if (error.includes("sesión")) { await signOut(); router.replace("/login"); } else setRefresh((v) => v + 1); }
  function updateHandoffField(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>, field: keyof HandoffDraft) {
    const value = event.currentTarget.value;
    setHandoffDraft((draft) => updateHandoffDraft(draft, field, value));
  }

  function startEditSheet() { if (!documento) return; setSheetDraft(hojaToDraft(documento)); setSheetErrors({}); setSheetError(""); setEditSheet(true); }
  async function saveSheet(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!documento || !sheetDraft || sheetSaving || !sheetGuard.current.acquire()) return;
    const errors = validateHojaDraft(sheetDraft); setSheetErrors(errors); if (Object.keys(errors).length) { sheetGuard.current.release(); return; }
    const payload = toUpdateHojaPayload(sheetDraft, documento); if (!Object.keys(payload).length) { sheetGuard.current.release(); setEditSheet(false); return; }
    setSheetSaving(true); setSheetError("");
    try { const { accessToken } = await token(); await updateDocumentoCorto({ accessToken, documentoId, payload }); setEditSheet(false); setSuccess("Los cambios de la hoja se guardaron."); setRefresh((v) => v + 1); }
    catch (cause) { const mapped = mapHojaError(cause, "edit"); setSheetError(mapped.message); if (mapped.folioError) setSheetErrors((v) => ({ ...v, folio_fisico: mapped.folioError })); if (mapped.status === 401) { await signOut(); router.replace("/login"); } }
    finally { sheetGuard.current.release(); setSheetSaving(false); }
  }
  function startWorkEditor(work: Trabajo | "new") { setWorkEditor(work); setWorkDraft(work === "new" ? emptyTrabajoDraft() : trabajoToDraft(work)); setWorkErrors({}); setWorkError(""); }
  async function saveWork(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!documento || !workEditor || workSaving || !workGuard.current.acquire()) return;
    const errors = validateTrabajoDraft(workDraft); setWorkErrors(errors); if (Object.keys(errors).length) { workGuard.current.release(); return; }
    setWorkSaving(true); setWorkError("");
    try {
      const { accessToken } = await token();
      if (workEditor === "new") await createTrabajo({ accessToken, documentoId, payload: toTrabajoPayload(workDraft) });
      else await updateTrabajo({ accessToken, trabajoId: workEditor.id, payload: toTrabajoPayload(workDraft) });
      setWorkEditor(null); setSuccess(workEditor === "new" ? "El trabajo se agregó a la hoja." : "Los cambios del trabajo se guardaron."); setRefresh((v) => v + 1);
    } catch (cause) { const mapped = mapHojaError(cause, "work"); setWorkError(mapped.message); if (mapped.status === 401) { await signOut(); router.replace("/login"); } }
    finally { workGuard.current.release(); setWorkSaving(false); }
  }
  async function handleServiceAction() {
    if (!documento || !canEdit || isClosed || serviceSaving || fabricationCreating) return;
    const linkedOrder = documento.orden_fabricacion;
    const wantsManufacturing = serviceTypesDraft.includes("fabricacion_nueva") && !linkedOrder;
    const retryCreationOnly = creationRetryPending && !linkedOrder;
    const originalTypes = documento.tipos_servicio ?? [];
    const classificationChanged = serviceTypesDraft.length !== originalTypes.length || serviceTypesDraft.some((type) => !originalTypes.includes(type));
    if (wantsManufacturing && !canCreateFabrication) return;
    if (!wantsManufacturing && !classificationChanged) return;
    if (!serviceActionGuard.current.acquire()) return;

    setServiceSaving(true); setServiceError(""); setSuccess("");
    let classificationSaved = !classificationChanged || retryCreationOnly;
    try {
      const { accessToken } = await token();
      if (classificationChanged && !retryCreationOnly) {
        const saved = await replaceSheetServiceTypes({ accessToken, sheetId: documentoId, types: serviceTypesDraft });
        classificationSaved = true;
        setServiceTypesDraft(saved);
        setDocumento((current) => current ? { ...current, tipos_servicio: saved } : current);
      }
      if (wantsManufacturing) {
        setFabricationCreating(true);
        const order = await createFabricationOrder({ accessToken, sheetId: documento.id });
        setCreationRetryPending(false);
        router.push("/fabricacion/" + order.id);
        return;
      }
      setCreationRetryPending(false);
      setSuccess("La clasificación de servicios se guardó.");
    } catch (cause) {
      if (wantsManufacturing && classificationSaved) {
        setCreationRetryPending(true);
        setSuccess("La clasificación de servicios quedó guardada.");
        setServiceError(`No se pudo crear la Orden de Fabricación. Reintenta para continuar únicamente con su creación. ${fabricationErrorMessage(cause, "Error al crear la Orden.")}`);
        setRefresh((value) => value + 1);
      } else {
        setCreationRetryPending(false);
        setServiceError(fabricationErrorMessage(cause, "No se pudo guardar la clasificación de servicios."));
      }
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally {
      serviceActionGuard.current.release();
      setServiceSaving(false); setFabricationCreating(false);
    }
  }
  async function confirmFinalize() {
    if (!confirmTarget || confirming || !finalizationGuard.current.acquire()) return; setConfirming(true); setWorkError("");
    const target = confirmTarget;
    if (target === "sheet" && (!documento || !canRecordVehicleDelivery(documento))) { setWorkError("No se puede registrar la entrega mientras la Orden de Fabricación vinculada siga pendiente."); setConfirmTarget(null); finalizationGuard.current.release(); setConfirming(false); return; }
    try { const { accessToken } = await token();
      if (target === "sheet") {
        const entrega = toHandoffPayload(handoffDraft);
        await finalizeDocumentoCorto({ accessToken, documentoId, ...(entrega ? { entrega } : {}) });
      } else await finalizeTrabajo({ accessToken, trabajoId: target.id });
      setSuccess(target === "sheet" ? "La hoja quedó finalizada." : "El trabajo quedó finalizado."); setConfirmTarget(null); setHandoffDraft({ persona_entrega: "", persona_recibe_vehiculo: "", observaciones: "" }); setRefresh((v) => v + 1);
    } catch (cause) { const mapped = mapHojaError(cause, target === "sheet" ? "finalize" : "work"); setWorkError(mapped.message); if (mapped.status === 401) { await signOut(); router.replace("/login"); } }
    finally { finalizationGuard.current.release(); setConfirming(false); }
  }
  function setSheetField<K extends HojaField>(field: K, value: HojaDraft[K]) { setSheetDraft((current) => current ? ({ ...current, [field]: value }) : current); setSheetErrors((current) => ({ ...current, [field]: undefined })); }
  function setWorkField<K extends TrabajoField>(field: K, value: TrabajoDraft[K]) { setWorkDraft((current) => ({ ...current, [field]: value })); setWorkErrors((current) => ({ ...current, [field]: undefined })); }

  if (!canRead) return <section className="panel access-denied"><Icon name="shield" size={24} /><h2>Sin permiso para consultar hojas</h2><p>Se requiere “documentos_cortos.consultar” y un rol autorizado.</p></section>;
  if (loading) return <section className="panel hoja-detail-state"><span className="spinner" /><p>Cargando Hoja de Ingreso…</p></section>;
  if (error || !documento) return <section className="panel hoja-detail-state" role="alert"><Icon name="info" size={22} /><h2>No se pudo abrir la hoja</h2><p>{error || "La hoja no está disponible."}</p><button className="button-primary" onClick={() => void retry()} type="button">Reintentar</button></section>;
  const isClosed = documento.estado_trabajo === "finalizado" || Boolean(documento.cancelado_en);
  const hasLinkedOrder = Boolean(documento.orden_fabricacion);
  const wantsManufacturing = serviceTypesDraft.includes("fabricacion_nueva") && !hasLinkedOrder;
  const retryCreationOnly = creationRetryPending && !hasLinkedOrder;
  const savedServiceTypes = documento.tipos_servicio ?? [];
  const classificationChanged = serviceTypesDraft.length !== savedServiceTypes.length || serviceTypesDraft.some((type) => !savedServiceTypes.includes(type));
  const serviceActionDisabled = serviceSaving || fabricationCreating || !canEdit || isClosed || (!wantsManufacturing && !classificationChanged) || (wantsManufacturing && !canCreateFabrication);
  const serviceActionLabel = serviceSaving ? (fabricationCreating ? "Creando orden…" : "Guardando clasificación…") : retryCreationOnly ? "Reintentar creación de orden" : wantsManufacturing ? "Guardar y crear orden de fabricación" : "Guardar clasificación";
  const workEditingAllowed = !isClosed;
  const snapshotClient = documento.recepcion ? documento.recepcion.cliente_nombre_snapshot ?? "Sin capturar" : documento.cliente_nombre ?? "Sin cliente asociado";
  const snapshotSerial = documento.recepcion ? documento.recepcion.numero_serie_snapshot ?? "Sin capturar" : documento.numero_serie;
  const checklistVersionId = documento.inventario?.checklist_version_id ?? null;
  const printChecklistMatches = Boolean(checklistVersionId && printChecklistResult?.versionId === checklistVersionId);
  const printChecklist = printChecklistMatches ? printChecklistResult?.checklist ?? null : null;
  const printChecklistError = printChecklistMatches ? printChecklistResult?.error ?? "" : "";
  const printChecklistLoading = Boolean(checklistVersionId && !printChecklistMatches);
  const printData = buildHojaPrintData(documento, trabajos, printChecklist, trabajosCotizados);
  const hasPendingFabrication = !canRecordVehicleDelivery(documento);
  const printQuotesBlocked = permissions.includes("cotizaciones.consultar") && estadoTrabajosCotizados !== "ready";
  const alert = (target: "sheet" | Trabajo) => target === "sheet" ? "¿Finalizar esta hoja? Al hacerlo quedará en consulta para operaciones ordinarias. Los trabajos pendientes podrán finalizarse después." : `¿Marcar como finalizado el trabajo ${target.numero_orden}?`;

  return <>
    <div className="hoja-back-row"><Link className="text-link" href="/hojas-de-trabajo">← Volver a hojas</Link>{printChecklistError && <p className="field-error" role="status">{printChecklistError}</p>}</div>
    <div className="hoja-screen-view">
    <div className="page-heading hoja-detail-heading"><div><p className="page-eyebrow">Hoja de Ingreso</p><h1 className="page-title">{documento.folio_fisico}</h1><p className="page-subtitle">{snapshotClient || "Cliente no asociado"} · {snapshotSerial}</p></div><div className="hoja-heading-actions"><span className={`status-pill hoja-state ${documento.estado_trabajo === "finalizado" ? "is-done" : "is-progress"}`}><i className="status-dot" />{documento.cancelado_en ? "Cancelada" : documento.estado_trabajo === "finalizado" ? "Finalizada" : "En construcción"}</span><button className="button-secondary" disabled={!canReadWorks || Boolean(workError) || printChecklistLoading || Boolean(documento.inventario?.checklist_version_id && !printChecklist) || printQuotesBlocked} onClick={() => window.print()} type="button">{printChecklistLoading || printQuotesBlocked ? "Preparando impresión…" : "Imprimir hoja"}</button>{canEdit && <button className="button-secondary" onClick={startEditSheet} type="button">{isClosed ? "Corregir folio" : "Editar hoja"}</button>}{canEdit && documento.estado_trabajo === "en_construccion" && !documento.cancelado_en && <button className="button-primary" disabled={inventorySaving || hasPendingFabrication} onClick={() => { if (inventoryUnsaved && !window.confirm("Hay cambios del inventario sin guardar. Si registras la entrega ahora, se perderán. ¿Continuar?")) return; setHandoffDraft({ persona_entrega: "", persona_recibe_vehiculo: "", observaciones: "" }); setConfirmTarget("sheet"); }} type="button">Registrar entrega</button>}</div></div>
    {hasPendingFabrication && <div className="hoja-fabrication-delivery-block" role="status"><Icon name="info" size={16} /><span>No se puede registrar la entrega mientras la Orden de Fabricación vinculada siga pendiente.</span></div>}
    {printQuotesBlocked && <p className="hoja-muted-line" role="status">No se puede preparar la impresión hasta consultar los trabajos aceptados de las cotizaciones vinculadas.</p>}
    {success && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><span>{success}</span><button aria-label="Cerrar confirmación" className="notice-dismiss" onClick={() => setSuccess("")} type="button"><Icon name="close" size={15} /></button></div>}
    {workError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><div><strong>No se pudo completar la operación</strong><p>{workError}</p><button className="text-link" onClick={() => setRefresh((v) => v + 1)} type="button">Actualizar</button></div></div>}
    <HojaFisicaPanel key={`${documento.id}-${refresh}`} canEdit={canEdit} documento={documento} onChanged={() => setRefresh((value) => value + 1)} onInventoryUnsavedChange={setInventoryUnsaved} onInventorySavingChange={setInventorySaving}>
    <section aria-labelledby="fabrication-sheet-title" className="panel hoja-service-work-panel">
      <div className="hoja-service-work-heading"><div><p className="page-eyebrow">Sección C · Servicio y trabajos</p><h2 id="fabrication-sheet-title">Servicio solicitado</h2></div></div>
      <fieldset className="service-classification-options" disabled={!canEdit || isClosed || serviceSaving}>
        <legend>Servicios solicitados</legend>
        {SERVICE_OPTIONS.map((option) => <label key={option.value}><input checked={serviceTypesDraft.includes(option.value)} disabled={Boolean(documento.orden_fabricacion) && option.value === "fabricacion_nueva"} onChange={(event) => { const checked = event.currentTarget.checked; setServiceTypesDraft((current) => updateServiceTypes(current, option.value, checked)); setCreationRetryPending(false); setServiceError(""); setSuccess(""); }} type="checkbox" />{option.label}</label>)}
        {documento.orden_fabricacion && <small>La fabricación ya está asociada a esta Hoja.</small>}
      </fieldset>
      {serviceError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{serviceError}</p></div>}
      {!isClosed && canEdit && <div className="fabrication-sheet-actions">
        <button className="button-primary" disabled={serviceActionDisabled} onClick={() => void handleServiceAction()} type="button">{serviceActionLabel}</button>
      </div>}
      {!canEdit && !documento.orden_fabricacion && !isClosed && <p className="fabrication-permission-note">Tu perfil no tiene permiso para cambiar la clasificación.</p>}
      {wantsManufacturing && !canCreateFabrication && !isClosed && <p className="fabrication-permission-note">Tu perfil no tiene permiso para crear Órdenes de Fabricación.</p>}
      {documento.orden_fabricacion ? <div className="fabrication-linked-order">
        <div><span className="page-eyebrow">Orden vinculada</span><strong>{documento.orden_fabricacion.folio_digital}</strong><small>{documento.orden_fabricacion.cancelada ? "Cancelada" : documento.orden_fabricacion.estado === "finalizado" ? "Fabricación terminada" : "Fabricación pendiente"} · {documento.orden_fabricacion.ultima_version ? "V" + documento.orden_fabricacion.ultima_version : "Sin versión confirmada"}</small></div>
        <Link className="button-secondary" href={"/fabricacion/" + documento.orden_fabricacion.id}>Ver orden de fabricación</Link>
        {documento.orden_fabricacion.estado === "en_construccion" && !documento.orden_fabricacion.cancelada && <p role="status">La Hoja no podrá finalizarse mientras la fabricación siga pendiente.</p>}
      </div> : !serviceTypesDraft.includes("fabricacion_nueva") && <p className="fabrication-validation-hint">Selecciona “Fabricación nueva” si el cliente solicita una carrocería nueva.</p>}
      <div className="hoja-request-summary"><div><span>¿Qué trabajo solicita el cliente?</span><p>{documento.observaciones || "Sin capturar."}</p></div>{canEdit && !isClosed && <button className="text-link" onClick={startEditSheet} type="button">Editar</button>}</div>
      <SheetQuotesPanel compact documentoId={documentoId} onAuthorizedWorksChange={updateAuthorizedWorks} />
      <section aria-labelledby="trabajos-title" className="hoja-operational-work"><div className="hoja-subsection-heading"><div><h3 id="trabajos-title">Trabajos operativos adicionales</h3><span>{canReadWorks ? `${trabajos.length} ${trabajos.length === 1 ? "trabajo" : "trabajos"}` : "Vista protegida por permisos de trabajos"}</span></div>{canCreateWork && workEditingAllowed && <button className="button-primary" onClick={() => startWorkEditor("new")} type="button"><Icon name="plus" size={15} />Agregar trabajo</button>}</div>
      {!canReadWorks ? <p className="hoja-work-permission-note">Sin permiso para consultar trabajos. Solicita “trabajos.consultar” para ver el contenido de la Hoja.</p> : !trabajos.length ? <p className="hoja-work-empty-note">No hay trabajos operativos adicionales{trabajosCotizados.length ? "; los trabajos autorizados se muestran arriba." : workEditingAllowed ? "." : " asociados a esta Hoja."}</p> : <div className="table-wrap"><table className="data-table hoja-work-table"><thead><tr><th>#</th><th>Descripción</th><th>Cantidad</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{trabajos.map((work) => <tr key={work.id}><td>{work.numero_orden}</td><td><span className="client-name">{work.descripcion}</span>{work.observaciones && <span className="client-secondary">{work.observaciones}</span>}</td><td>{work.cantidad ? `${work.cantidad}${work.unidad_medida ? ` ${work.unidad_medida}` : ""}` : "—"}</td><td><span className={`status-pill hoja-state ${work.estado === "finalizado" ? "is-done" : "is-progress"}`}><i className="status-dot" />{work.estado === "finalizado" ? "Finalizado" : "En construcción"}</span></td><td><div className="table-actions">{canEditWork && canEditTrabajo(documento, work) && <button className="button-secondary row-edit-button" onClick={() => startWorkEditor(work)} type="button">Editar</button>}{canEditWork && canFinalizeTrabajo(documento, work) && <button className="button-secondary row-edit-button" onClick={() => setConfirmTarget(work)} type="button">Finalizar</button>}</div></td></tr>)}</tbody></table></div>}
      </section>
    </section>
    </HojaFisicaPanel>

    {editSheet && sheetDraft && <div className="dialog-backdrop" role="presentation"><section aria-labelledby="edit-hoja-title" aria-modal="true" className="cliente-dialog hoja-dialog" role="dialog"><header className="cliente-dialog-header"><div><p className="page-eyebrow">Hoja {documento.folio_fisico}</p><h2 id="edit-hoja-title">{isClosed ? "Corregir folio físico" : "Editar Hoja de Ingreso"}</h2><p>{isClosed ? "Los demás campos permanecen bloqueados al finalizar o cancelar." : "Actualiza únicamente datos admitidos por el servicio."}</p></div><button aria-label="Cerrar edición" className="icon-button" disabled={sheetSaving} onClick={() => setEditSheet(false)} type="button"><Icon name="close" size={18} /></button></header><form noValidate onSubmit={(event) => void saveSheet(event)}><div className="cliente-form-fields hoja-form-fields"><div className="cliente-form-field"><label htmlFor="edit-hoja-folio">Folio físico <span className="field-requirement">Obligatorio</span></label><input aria-invalid={Boolean(sheetErrors.folio_fisico)} id="edit-hoja-folio" onChange={(event) => setSheetField("folio_fisico", event.currentTarget.value)} value={sheetDraft.folio_fisico} />{sheetErrors.folio_fisico && <small className="field-error">{sheetErrors.folio_fisico}</small>}</div>{!isClosed && <><div className="cliente-form-field"><label htmlFor="edit-hoja-fecha">Fecha de la hoja</label><input id="edit-hoja-fecha" onChange={(event) => setSheetField("fecha_documento", event.currentTarget.value)} type="date" value={sheetDraft.fecha_documento} /></div><div className="cliente-form-field"><label htmlFor="edit-hoja-cliente">Cliente</label><select id="edit-hoja-cliente" onChange={(event) => { setSheetField("cliente_id", event.currentTarget.value); setSheetField("unidad_id", ""); }} value={sheetDraft.cliente_id}><option value="">Sin cliente asociado</option>{clientes.map((client) => <option key={client.id} value={client.id}>{client.nombre}</option>)}</select></div><div className="cliente-form-field"><label htmlFor="edit-hoja-unidad">Unidad</label><select id="edit-hoja-unidad" onChange={(event) => setSheetField("unidad_id", event.currentTarget.value)} value={sheetDraft.unidad_id}>{unitsForCliente(unidades, sheetDraft.cliente_id).map((unit) => <option key={unit.id} value={unit.id}>{unit.numero_serie}</option>)}</select></div><div className="cliente-form-field hoja-wide"><label htmlFor="edit-hoja-notes">¿Qué trabajo solicita el cliente? <span className="field-requirement">Opcional</span></label><textarea id="edit-hoja-notes" onChange={(event) => setSheetField("observaciones", event.currentTarget.value)} placeholder="Reparar puerta trasera e instalar un estribo" rows={3} value={sheetDraft.observaciones} /></div></>}</div>{sheetError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{sheetError}</p></div>}<footer className="cliente-dialog-footer"><button className="button-secondary" disabled={sheetSaving} onClick={() => setEditSheet(false)} type="button">Cancelar</button><button className="button-primary" disabled={sheetSaving} type="submit">{sheetSaving ? "Guardando…" : "Guardar cambios"}</button></footer></form></section></div>}

    {workEditor && <div className="dialog-backdrop" role="presentation"><section aria-labelledby="trabajo-form-title" aria-modal="true" className="cliente-dialog hoja-dialog" role="dialog"><header className="cliente-dialog-header"><div><p className="page-eyebrow">Hoja {documento.folio_fisico}</p><h2 id="trabajo-form-title">{workEditor === "new" ? "Agregar trabajo operativo" : `Editar trabajo ${workEditor.numero_orden}`}</h2><p>Registra las indicaciones necesarias para esta Hoja.</p></div><button aria-label="Cerrar formulario" className="icon-button" disabled={workSaving} onClick={() => setWorkEditor(null)} type="button"><Icon name="close" size={18} /></button></header><form noValidate onSubmit={(event) => void saveWork(event)}><div className="cliente-form-fields hoja-form-fields"><div className="cliente-form-field hoja-wide"><label htmlFor="trabajo-description">Descripción <span className="field-requirement">Obligatoria</span></label><input aria-invalid={Boolean(workErrors.descripcion)} id="trabajo-description" onChange={(event) => setWorkField("descripcion", event.currentTarget.value)} value={workDraft.descripcion} />{workErrors.descripcion && <small className="field-error">{workErrors.descripcion}</small>}</div><div className="cliente-form-field"><label htmlFor="trabajo-cantidad">Cantidad <span className="field-requirement">Opcional</span></label><input aria-invalid={Boolean(workErrors.cantidad)} id="trabajo-cantidad" min="0.001" onChange={(event) => setWorkField("cantidad", event.currentTarget.value)} step="0.001" type="number" value={workDraft.cantidad} />{workErrors.cantidad && <small className="field-error">{workErrors.cantidad}</small>}</div><div className="cliente-form-field"><label htmlFor="trabajo-unit">Unidad de medida <span className="field-requirement">Opcional</span></label><input id="trabajo-unit" onChange={(event) => setWorkField("unidad_medida", event.currentTarget.value)} value={workDraft.unidad_medida} /></div><div className="cliente-form-field hoja-wide"><label htmlFor="trabajo-notes">Observaciones <span className="field-requirement">Opcionales</span></label><textarea id="trabajo-notes" onChange={(event) => setWorkField("observaciones", event.currentTarget.value)} rows={3} value={workDraft.observaciones} /></div></div>{workError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{workError}</p></div>}<footer className="cliente-dialog-footer"><button className="button-secondary" disabled={workSaving} onClick={() => setWorkEditor(null)} type="button">Cancelar</button><button className="button-primary" disabled={workSaving} type="submit">{workSaving ? "Guardando…" : "Guardar trabajo"}</button></footer></form></section></div>}

    {confirmTarget && <div className="dialog-backdrop" role="presentation"><section aria-labelledby="finalize-title" aria-modal="true" className="cliente-dialog hoja-confirm-dialog hoja-finalize-dialog" role="dialog"><header className="cliente-dialog-header"><div><p className="page-eyebrow">Confirmación</p><h2 id="finalize-title">{confirmTarget === "sheet" ? "Registrar entrega del vehículo" : "Finalizar trabajo"}</h2><p>{alert(confirmTarget)}</p></div></header>{confirmTarget === "sheet" && <div className="hoja-finalize-fields"><p>Los siguientes datos son opcionales. La fecha y el usuario se registran automáticamente.</p><div className="cliente-form-field"><label htmlFor="entrega-persona">Persona que entrega</label><input disabled={confirming} id="entrega-persona" onChange={(event) => updateHandoffField(event, "persona_entrega")} value={handoffDraft.persona_entrega} /></div><div className="cliente-form-field"><label htmlFor="entrega-recibe">Persona que recibe el vehículo</label><input disabled={confirming} id="entrega-recibe" onChange={(event) => updateHandoffField(event, "persona_recibe_vehiculo")} value={handoffDraft.persona_recibe_vehiculo} /></div><div className="cliente-form-field"><label htmlFor="entrega-observaciones">Observaciones de entrega</label><textarea disabled={confirming} id="entrega-observaciones" onChange={(event) => updateHandoffField(event, "observaciones")} rows={3} value={handoffDraft.observaciones} /></div><small>Al registrar la entrega, la edición ordinaria de recepción e inventario se bloqueará. No se requiere firma, inventario completo ni finalizar los trabajos operativos pendientes.</small></div>}<footer className="cliente-dialog-footer"><button className="button-secondary" disabled={confirming} onClick={() => { setConfirmTarget(null); setHandoffDraft({ persona_entrega: "", persona_recibe_vehiculo: "", observaciones: "" }); }} type="button">Cancelar</button><button className="button-primary" disabled={confirming} onClick={() => void confirmFinalize()} type="button">{confirming ? "Procesando…" : confirmTarget === "sheet" ? "Confirmar entrega" : "Confirmar"}</button></footer></section></div>}
    </div>
    <section aria-label="Vista para impresión" className="hoja-print-view">
      <header className="hoja-print-header"><div className="hoja-print-brand"><img alt="" src="/carrocerias-aguirre-logo.png" /><span>Hoja de Ingreso</span></div><h1>{printData.folio}</h1><div className="hoja-print-date"><strong>{dateLabel(printData.fecha)}</strong><span>{printData.estado}</span></div></header>
      <section><h2>A. Información general</h2><dl>{([["Cliente", printData.general.cliente], ["Agencia", printData.general.agencia], ["Vendedor", printData.general.vendedor], ["Teléfono", printData.general.telefono], ["Correo", printData.general.correo]] as Array<[string, string | null]>).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{printValue(value)}</dd></div>)}</dl></section>
      <section><h2>B. Identificación del camión</h2><dl>{([["Tipo", printData.camion.tipo], ["Marca", printData.camion.marca], ["Modelo", printData.camion.modelo], ["Año", printData.camion.anio], ["Número de serie", printData.camion.serie], ["Placas", printData.camion.placas], ["Color", printData.camion.color], ["Chasis", printData.camion.chasis]] as Array<[string, string | number | null]>).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{printValue(value)}</dd></div>)}</dl></section>
      <section><h2>C. Servicio solicitado</h2><p className="hoja-print-notes"><strong>Servicios solicitados:</strong> {printValue(printData.servicios.join(", "))}</p><p className="hoja-print-notes"><strong>¿Qué trabajo solicita el cliente?</strong><br />{printValue(printData.solicitud)}</p>{printData.trabajosCotizados.length > 0 && <div className="hoja-print-work-list"><h3>Trabajos acordados por cotización</h3>{printData.trabajosCotizados.map((work, index) => <article className={`hoja-print-work${work.estado === "Retirado" ? " is-withdrawn" : ""}`} key={`${work.folioCotizacion}-${work.revision}-${index}`}><div className="hoja-print-work-heading"><strong>{work.descripcion}</strong><span>{work.estado}</span></div><div className="hoja-print-work-meta"><span>{work.folioCotizacion} · revisión {work.revision}</span><span>Cantidad: {work.cantidad} · {work.modalidad}</span></div></article>)}</div>}{printData.trabajos.length > 0 && <div className={`hoja-print-work-list${printData.trabajos.length > 3 ? " is-multi" : ""}`}><h3>Trabajos operativos</h3>{printData.trabajos.map((work) => <article className="hoja-print-work" key={work.numero}><div className="hoja-print-work-heading"><strong>{work.numero}. {work.descripcion}</strong><span>{work.estado}</span></div><div className="hoja-print-work-meta"><span>Cantidad: {printValue(work.cantidad)}{work.unidadMedida ? ` ${work.unidadMedida}` : ""}</span></div>{work.observaciones && <p>{work.observaciones}</p>}</article>)}</div>}{!printData.trabajos.length && !printData.trabajosCotizados.length && <p className="hoja-print-muted">Sin trabajos registrados.</p>}</section>
      <section><h2>D. Recepción del vehículo</h2><dl>{([ ["Combustible", printData.recepcion.combustible], ["Nivel", printData.recepcion.nivelCombustible === null ? null : `${printData.recepcion.nivelCombustible}%`], ["Estado del vehículo y observaciones", printData.recepcion.estadoVehiculoObservaciones], ["Persona que recibe", printData.recepcion.recibidoPor]] as Array<[string, string | number | null]>).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{printValue(value)}</dd></div>)}</dl></section>
      <section><h2>E. Inventario de accesorios</h2>{printData.inventarioVersion && <p className="hoja-print-muted">{printData.inventarioVersion}</p>}{printData.inventario.length ? <div className="hoja-print-inventory">{printData.inventario.map((item, index) => <article className="hoja-print-inventory-item" key={`${item.etiqueta}-${index}`}><strong>{item.etiqueta}</strong><span>{item.estado}</span>{item.observaciones && <small>{item.observaciones}</small>}</article>)}</div> : <p className="hoja-print-muted">Sin inventario capturado.</p>}</section>
      <section className="hoja-print-closing"><h2>F. Entrega y firmas</h2><dl>{([["Persona que entrega", printData.entrega.personaEntrega], ["Persona que recibe el vehículo", printData.entrega.personaRecibe], ["Fecha y hora de entrega", printData.entrega.fechaHora ? new Date(printData.entrega.fechaHora).toLocaleString("es-MX") : null], ["Observaciones de entrega", printData.entrega.observaciones]] as Array<[string, string | null]>).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{printValue(value)}</dd></div>)}</dl><div className="hoja-print-signatures"><div><span>Firma de recepción (opcional)</span><i /></div><div><span>Firma de entrega (opcional)</span><i /></div></div></section>
    </section>
  </>;
}
