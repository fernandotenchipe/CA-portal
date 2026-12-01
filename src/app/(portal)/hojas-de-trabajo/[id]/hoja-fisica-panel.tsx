"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePortalAuth } from "@/components/portal-auth";
import { Icon } from "@/components/icon";
import { InventoryCaptureList } from "@/components/inventory-capture-list";
import { addInventarioItem, ApiError, createInventarioHoja, getInventarioChecklists, type AceptacionHoja, type ChecklistVersion, type DocumentoCorto, type EstadoInventario, type EvidenciaHoja, type InventarioHoja, type RecepcionHoja, updateInventarioItem, updateRecepcionHoja } from "@/lib/api";
import { emptyRecepcionDraft, mapHojaError, toReceptionUpdatePayload, validateRecepcionDraft, type RecepcionDraft } from "@/lib/hojas-form";
import { countCapturedInventoryItems, draftFromInventoryItem, draftsFromInventory, getDirtyInventoryChanges, orderInventoryItems, patchInventoryDraft, saveInventoryChanges } from "@/lib/inventario-form";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const stateOptions: Array<{ value: EstadoInventario | null; label: string; accessibleLabel: string }> = [
  { value: null, label: "Sin capturar", accessibleLabel: "Sin capturar" },
  { value: "presente", label: "Sí", accessibleLabel: "Sí, presente" },
  { value: "ausente", label: "No", accessibleLabel: "No, ausente" },
  { value: "no_aplica", label: "N/A", accessibleLabel: "No aplica" },
];

function draftFromReception(reception: RecepcionHoja | null | undefined): RecepcionDraft {
  return {
    ...emptyRecepcionDraft(),
    agencia: reception?.agencia ?? "",
    vendedor: reception?.vendedor ?? "",
    tipo_combustible: reception?.tipo_combustible ?? "",
    nivel_combustible_porcentaje: reception?.nivel_combustible_porcentaje == null ? "" : String(reception.nivel_combustible_porcentaje),
    condiciones_ingreso: reception?.condiciones_ingreso ?? "",
    observaciones: reception?.observaciones_recepcion ?? "",
    recibido_por: reception?.recibido_por_nombre ?? "",
  };
}

function display(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === "" ? "Sin capturar" : String(value);
}

async function accessToken(): Promise<string> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new ApiError("No está configurada la conexión de autenticación.", 0);
  const { data, error } = await client.auth.getSession();
  if (error) throw new ApiError("No se pudo recuperar la sesión de Supabase.", 0);
  if (!data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return data.session.access_token;
}

function readableError(error: unknown, operation: "edit" | "create" = "edit"): { status: number; message: string } {
  if (error instanceof ApiError) return mapHojaError(error, operation);
  return { status: 0, message: "No se pudo completar la operación. Revisa la conexión e inténtalo de nuevo." };
}

export function HojaFisicaPanel({ documento, canEdit, onChanged, children, onInventoryUnsavedChange, onInventorySavingChange }: { documento: DocumentoCorto; canEdit: boolean; onChanged: () => void; children?: ReactNode; onInventoryUnsavedChange?: (unsaved: boolean) => void; onInventorySavingChange?: (saving: boolean) => void }) {
  const router = useRouter();
  const { signOut } = usePortalAuth();
  const closed = documento.estado_trabajo !== "en_construccion" || Boolean(documento.cancelado_en);
  const editable = canEdit && !closed;
  const [reception, setReception] = useState<RecepcionHoja | null>(documento.recepcion ?? null);
  const [receptionDraft, setReceptionDraft] = useState(() => draftFromReception(documento.recepcion));
  const [checklists, setChecklists] = useState<ChecklistVersion[]>([]);
  const [checklistError, setChecklistError] = useState("");
  const [checklistLoading, setChecklistLoading] = useState(true);
  const [inventory, setInventory] = useState<InventarioHoja | null>(documento.inventario ?? null);
  const [inventoryDrafts, setInventoryDrafts] = useState(() => draftsFromInventory(documento.inventario?.elementos ?? []));
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [inventoryProgress, setInventoryProgress] = useState<{ completed: number; total: number } | null>(null);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [acceptances] = useState<AceptacionHoja[]>(documento.aceptaciones ?? []);
  const [evidence] = useState<EvidenciaHoja[]>(documento.evidencias ?? []);
  const [savingReception, setSavingReception] = useState(false);
  const [savingInventory, setSavingInventory] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [receptionError, setReceptionError] = useState("");
  const [operationError, setOperationError] = useState("");
  const [success, setSuccess] = useState("");
  const [fuelError, setFuelError] = useState("");
  const [showAdditionalForm, setShowAdditionalForm] = useState(false);
  const [additional, setAdditional] = useState({ codigo: "", etiqueta: "", estado_codigo: "" as EstadoInventario | "", observaciones: "" });
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function loadChecklists() {
      try {
        const token = await accessToken();
        const rows = await getInventarioChecklists({ accessToken: token, signal: controller.signal });
        if (active) {
          setChecklists(rows);
          setChecklistError("");
          const general = rows.find((row) => row.codigo === "CA_GENERAL");
          if (general) setSelectedVersion((current) => current || general.id);
        }
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        const mapped = readableError(cause);
        setChecklistError(mapped.message);
        if (mapped.status === 401) { await signOut(); router.replace("/login"); }
      } finally { if (active) setChecklistLoading(false); }
    }
    void loadChecklists();
    return () => { active = false; controller.abort(); };
  }, [router, signOut]);

  const checklist = useMemo(() => checklists.find((item) => item.id === inventory?.checklist_version_id) ?? null, [checklists, inventory?.checklist_version_id]);
  const inventoryElements = useMemo(() => orderInventoryItems(inventory?.elementos ?? [], checklist?.elementos), [inventory?.elementos, checklist?.elementos]);
  const inventoryChanges = useMemo(() => getDirtyInventoryChanges(inventoryElements, inventoryDrafts), [inventoryElements, inventoryDrafts]);
  const snapshot = reception;

  useEffect(() => { onInventoryUnsavedChange?.(inventoryChanges.length > 0); }, [inventoryChanges.length, onInventoryUnsavedChange]);
  useEffect(() => { onInventorySavingChange?.(savingInventory); }, [savingInventory, onInventorySavingChange]);

  useEffect(() => {
    if (!inventoryChanges.length && !savingInventory) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardNavigation = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      const href = anchor?.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      let destination: URL;
      try { destination = new URL(href, window.location.href); } catch { return; }
      if (destination.origin !== window.location.origin || destination.pathname === window.location.pathname) return;
      if (savingInventory) {
        event.preventDefault(); event.stopPropagation();
        window.alert("El inventario se está guardando. Espera a que termine antes de cambiar de pantalla.");
        return;
      }
      if (window.confirm("Hay cambios del inventario sin guardar. Si sales ahora, esos cambios se descartarán. ¿Quieres salir de todas formas?")) return;
      event.preventDefault(); event.stopPropagation();
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", guardNavigation, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", guardNavigation, true); };
  }, [inventoryChanges.length, savingInventory]);

  async function saveReception(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || savingReception || inFlight.current.has("reception")) return;
    const invalidFuel = validateRecepcionDraft(receptionDraft);
    setFuelError(invalidFuel ?? ""); setReceptionError(""); setOperationError("");
    if (invalidFuel) return;
    const payload = toReceptionUpdatePayload(receptionDraft, reception);
    if (!Object.keys(payload).length) { setSuccess("La recepción ya está actualizada."); return; }
    if (inFlight.current.has("reception")) return;
    inFlight.current.add("reception"); setSavingReception(true);
    try {
      const token = await accessToken();
      const saved = await updateRecepcionHoja({ accessToken: token, documentoId: documento.id, payload });
      setReception(saved); setReceptionDraft(draftFromReception(saved)); setSuccess("Los datos de recepción se guardaron."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause); setReceptionError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete("reception"); setSavingReception(false); }
  }

  async function startInventory() {
    if (!editable || !selectedVersion || savingInventory || inFlight.current.has("inventory")) return;
    inFlight.current.add("inventory"); setSavingInventory(true); setOperationError(""); setSuccess("");
    try {
      const token = await accessToken();
      const created = await createInventarioHoja({ accessToken: token, documentoId: documento.id, checklistVersionId: selectedVersion });
      setInventory(created); setInventoryDrafts(draftsFromInventory(created.elementos)); setItemErrors({}); setSuccess("El inventario quedó inicializado. Los elementos siguen sin capturar hasta que marques su estado."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause, "create"); setOperationError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete("inventory"); setSavingInventory(false); }
  }

  async function saveInventoryBatch() {
    if (!editable || !inventory || !inventoryChanges.length || savingInventory || inFlight.current.has("inventory-batch")) return;
    inFlight.current.add("inventory-batch"); setSavingInventory(true); setInventoryProgress({ completed: 0, total: inventoryChanges.length }); setOperationError(""); setSuccess("");
    try {
      const token = await accessToken();
      const result = await saveInventoryChanges(inventoryChanges, (change) => updateInventarioItem({ accessToken: token, documentoId: documento.id, itemId: change.id, payload: change.payload }), (completed, total) => setInventoryProgress({ completed, total }), 4);
      if (result.saved.length) {
        const savedById = new Map(result.saved.map(({ id, value }) => [id, value]));
        setInventory((current) => current ? { ...current, elementos: current.elementos.map((row) => savedById.get(row.id) ?? row) } : current);
        setInventoryDrafts((current) => {
          const next = { ...current };
          for (const { id, value } of result.saved) next[id] = draftFromInventoryItem(value);
          return next;
        });
        onChanged();
      }
      setItemErrors(Object.fromEntries(result.failed.map(({ id, error: cause }) => [id, readableError(cause).message])));
      if (result.failed.length) setOperationError(`${result.failed.length} elemento${result.failed.length === 1 ? "" : "s"} no se pudo${result.failed.length === 1 ? "" : "dieron"} guardar. Los cambios pendientes siguen en pantalla; vuelve a intentar para reintentar solo esos elementos.`);
      else setSuccess(`${result.saved.length} cambio${result.saved.length === 1 ? "" : "s"} de inventario guardado${result.saved.length === 1 ? "" : "s"}.`);
    } catch (cause) {
      const mapped = readableError(cause);
      setItemErrors(Object.fromEntries(inventoryChanges.map(({ id }) => [id, mapped.message])));
      setOperationError(`No se inició el guardado del inventario. Los cambios siguen en pantalla: ${mapped.message}`);
    } finally {
      inFlight.current.delete("inventory-batch"); setSavingInventory(false); setInventoryProgress(null);
    }
  }

  async function addAdditionalItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || !inventory || addingItem || inFlight.current.has("additional")) return;
    if (!additional.codigo.trim() || !additional.etiqueta.trim()) { setOperationError("Escribe un código y una descripción para el elemento adicional."); return; }
    inFlight.current.add("additional"); setAddingItem(true); setOperationError("");
    try {
      const token = await accessToken();
      const row = await addInventarioItem({ accessToken: token, documentoId: documento.id, payload: { elemento_adicional: { codigo: additional.codigo.trim(), etiqueta: additional.etiqueta.trim() }, estado_codigo: additional.estado_codigo || null, observaciones: additional.observaciones.trim() || null } });
      setInventory((current) => current ? { ...current, elementos: [...current.elementos, row] } : current);
      setInventoryDrafts((current) => ({ ...current, [row.id]: draftFromInventoryItem(row) }));
      setItemErrors((current) => { const next = { ...current }; delete next[row.id]; return next; });
      setAdditional({ codigo: "", etiqueta: "", estado_codigo: "", observaciones: "" }); setSuccess("El elemento adicional se agregó."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause); setOperationError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete("additional"); setAddingItem(false); }
  }

  const generalValues: Array<[string, string | number | null | undefined]> = [
    ["Folio físico", documento.folio_fisico], ["Fecha de la hoja", documento.fecha_documento],
    ["Agencia", snapshot?.agencia], ["Vendedor", snapshot?.vendedor], ["Cliente al recibir", snapshot?.cliente_nombre_snapshot],
    ["Teléfono al recibir", snapshot?.cliente_telefono_snapshot], ["Correo al recibir", snapshot?.cliente_correo_snapshot],
  ];
  const vehicleValues: Array<[string, string | number | null | undefined]> = [
    ["Tipo de camión", snapshot?.tipo_camion_snapshot], ["Marca", snapshot?.marca_snapshot], ["Modelo", snapshot?.modelo_snapshot], ["Año", snapshot?.anio_snapshot],
    ["Número de serie", snapshot?.numero_serie_snapshot], ["Placas", snapshot?.placas_snapshot], ["Color", snapshot?.color_snapshot], ["Chasis", snapshot?.chasis_snapshot],
  ];

  return <div className="hoja-fisica-stack">
    <section aria-labelledby="general-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">A · Hoja de Trabajo</p><h2 id="general-title">Información general</h2><p>Identificación de la hoja y datos guardados al momento de la recepción.</p></div></div>
      {!snapshot && <div className="hoja-history-note"><Icon name="info" size={16} /><span>Esta hoja no tiene snapshots de recepción. Los datos históricos no se completan con los maestros actuales.</span></div>}
      <dl className="hoja-snapshot-grid">{generalValues.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{display(value)}</dd></div>)}<div><dt>Persona que recibió</dt><dd>{display(snapshot?.recibido_por_nombre)}</dd></div></dl>
    </section>

    <section aria-labelledby="vehicle-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">B · Identificación</p><h2 id="vehicle-title">Datos del camión</h2><p>Snapshot del vehículo correspondiente a esta Hoja de Trabajo.</p></div></div>
      <dl className="hoja-snapshot-grid">{vehicleValues.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{display(value)}</dd></div>)}</dl>
    </section>
    {children}

    <section aria-labelledby="recepcion-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">D · Ingreso</p><h2 id="recepcion-title">Recepción del vehículo</h2><p>Condiciones y combustible capturados para esta recepción.</p></div><span className={`status-pill ${closed ? "hoja-state is-done" : "hoja-state is-progress"}`}><i className="status-dot" />{closed ? "Solo lectura" : "Recepción"}</span></div>
      {!snapshot && <div className="hoja-history-note"><Icon name="info" size={16} /><span>Esta hoja anterior no tiene recepción histórica registrada. Al capturar datos ahora, el backend creará sus snapshots con los maestros actuales; no se presentarán como datos originales.</span></div>}
      <form className="hoja-physical-form" onSubmit={(event) => void saveReception(event)}>
        <div className="hoja-section-heading"><span>Datos capturados en recepción</span><small>{closed ? "Bloqueados al cerrar la hoja" : "Opcionales"}</small></div>
        <div className="cliente-form-fields hoja-form-fields hoja-reception-fields">
          <div className="cliente-form-field"><label htmlFor="recepcion-agencia">Agencia</label><input disabled={!editable || savingReception} id="recepcion-agencia" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, agencia: event.currentTarget.value }))} value={receptionDraft.agencia} /></div>
          <div className="cliente-form-field"><label htmlFor="recepcion-vendedor">Vendedor</label><input disabled={!editable || savingReception} id="recepcion-vendedor" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, vendedor: event.currentTarget.value }))} value={receptionDraft.vendedor} /></div>
          <div className="cliente-form-field"><label htmlFor="recepcion-combustible">Tipo de combustible</label><input disabled={!editable || savingReception} id="recepcion-combustible" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, tipo_combustible: event.currentTarget.value }))} value={receptionDraft.tipo_combustible} /></div>
          <div className="cliente-form-field"><label htmlFor="recepcion-nivel">Nivel de combustible <span className="field-hint-inline">0–100%</span></label><div className="hoja-percent-input"><input aria-invalid={Boolean(fuelError)} disabled={!editable || savingReception} id="recepcion-nivel" max="100" min="0" onChange={(event) => { setReceptionDraft((draft) => ({ ...draft, nivel_combustible_porcentaje: event.currentTarget.value })); setFuelError(""); }} step="1" type="number" value={receptionDraft.nivel_combustible_porcentaje} /><span>%</span></div>{fuelError && <small className="field-error">{fuelError}</small>}</div>
          <div className="cliente-form-field hoja-wide"><label htmlFor="recepcion-condiciones">Condiciones de ingreso</label><textarea disabled={!editable || savingReception} id="recepcion-condiciones" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, condiciones_ingreso: event.currentTarget.value }))} rows={2} value={receptionDraft.condiciones_ingreso} /></div>
          <div className="cliente-form-field"><label htmlFor="recepcion-persona">Persona que recibe</label><input disabled={!editable || savingReception} id="recepcion-persona" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, recibido_por: event.currentTarget.value }))} value={receptionDraft.recibido_por} /></div>
          <div className="cliente-form-field hoja-wide"><label htmlFor="recepcion-observaciones">Observaciones de recepción</label><textarea disabled={!editable || savingReception} id="recepcion-observaciones" onChange={(event) => setReceptionDraft((draft) => ({ ...draft, observaciones: event.currentTarget.value }))} rows={2} value={receptionDraft.observaciones} /></div>
        </div>
        {receptionError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{receptionError}</p></div>}
        {editable && <div className="hoja-inline-actions"><button className="button-primary" disabled={savingReception} type="submit">{savingReception ? "Guardando recepción…" : "Guardar recepción"}</button></div>}
      </form>
    </section>

    <section aria-labelledby="inventory-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">E · Checklist versionado</p><h2 id="inventory-title">Inventario de accesorios</h2><p>“Sin capturar” conserva el valor desconocido; no equivale a ausente.</p></div><span className="status-pill">{inventory ? `${countCapturedInventoryItems(inventoryElements)} de ${inventoryElements.length} capturados` : "No iniciado"}</span></div>
      {checklistError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{checklistError}</p></div>}
      {!inventory && (checklistLoading ? <p className="hoja-muted-line">Consultando plantillas publicadas…</p> : checklistError ? <p className="hoja-muted-line">No se pudo confirmar si hay plantillas disponibles. El inventario no se inicializó.</p> : checklists.length ? <div className="hoja-start-inventory"><label className="cliente-form-field" htmlFor="inventory-version"><span>Plantilla</span><select disabled={!editable || savingInventory} id="inventory-version" onChange={(event) => setSelectedVersion(event.currentTarget.value)} value={selectedVersion}><option value="">Selecciona una plantilla</option>{checklists.map((row) => <option key={row.id} value={row.id}>{row.nombre}</option>)}</select></label><button className="button-primary" disabled={!editable || !selectedVersion || savingInventory} onClick={() => void startInventory()} type="button">{savingInventory ? "Inicializando…" : "Iniciar inventario"}</button></div> : <div className="hoja-empty-notice"><Icon name="clipboard" size={19} /><div><strong>No hay plantillas publicadas</strong><p>El inventario podrá iniciarse cuando el checklist aprobado esté disponible. No se muestran accesorios inventados.</p></div></div>)}
      {inventory && <>
        <p className="hoja-inventory-version">Versión utilizada: <strong>{checklist ? checklist.nombre : "Versión histórica no disponible"}</strong></p>
        {checklistLoading && !checklist && <p className="hoja-muted-line">Cargando el orden oficial de la plantilla…</p>}
        {!checklistLoading && checklistError && <p className="hoja-inventory-warning">No se pudo cargar el orden de la plantilla; se conserva el orden recibido por la API.</p>}
        {editable && <div className="hoja-inventory-toolbar"><div aria-live="polite">{inventoryProgress ? `Guardando ${inventoryProgress.completed} de ${inventoryProgress.total}…` : inventoryChanges.length ? `${inventoryChanges.length} elemento${inventoryChanges.length === 1 ? "" : "s"} con cambios pendientes` : "Sin cambios pendientes"}</div><button className="button-primary" disabled={!inventoryChanges.length || savingInventory} onClick={() => void saveInventoryBatch()} type="button">{savingInventory ? "Guardando inventario…" : "Guardar inventario"}</button></div>}
        {editable && <p className="hoja-inventory-save-note">Cada elemento se guarda mediante una solicitud independiente. Si alguno falla, los demás cambios completados permanecen guardados.</p>}
        {(!checklistLoading || checklist) && <InventoryCaptureList disabled={!editable || savingInventory} onObservationsChange={(id, observations) => {
          const item = inventoryElements.find((row) => row.id === id); if (!item) return;
          setInventoryDrafts((current) => ({ ...current, [id]: patchInventoryDraft(current[id] ?? draftFromInventoryItem(item), { observaciones: observations }) }));
          setItemErrors((current) => { const next = { ...current }; delete next[id]; return next; });
        }} onStateChange={(id, state) => {
          const item = inventoryElements.find((row) => row.id === id); if (!item) return;
          setInventoryDrafts((current) => ({ ...current, [id]: patchInventoryDraft(current[id] ?? draftFromInventoryItem(item), { estado_codigo: state }) }));
          setItemErrors((current) => { const next = { ...current }; delete next[id]; return next; }); setOperationError(""); setSuccess("");
        }} rows={inventoryElements.map((item) => {
          const draft = inventoryDrafts[item.id] ?? draftFromInventoryItem(item);
          return { id: item.id, label: item.etiqueta_snapshot, state: draft.estado_codigo, observations: draft.observaciones, additional: !item.checklist_elemento_id };
        })} />}
        {Object.entries(itemErrors).filter(([, message]) => Boolean(message)).map(([id, message]) => <p className="hoja-inventory-item-error" key={id} role="alert">{inventoryElements.find((item) => item.id === id)?.etiqueta_snapshot ?? "Elemento"}: {message}</p>)}
        {editable && <div className="hoja-add-inventory"><button aria-expanded={showAdditionalForm} className="button-secondary" disabled={addingItem || savingInventory} onClick={() => setShowAdditionalForm((open) => !open)} type="button">{showAdditionalForm ? "Cerrar formulario" : "Agregar accesorio adicional"}</button>{showAdditionalForm && <form onSubmit={(event) => void addAdditionalItem(event)}><div className="hoja-add-inventory-grid"><label><span>Código</span><input maxLength={100} onChange={(event) => setAdditional((row) => ({ ...row, codigo: event.currentTarget.value }))} value={additional.codigo} /></label><label><span>Descripción</span><input maxLength={250} onChange={(event) => setAdditional((row) => ({ ...row, etiqueta: event.currentTarget.value }))} value={additional.etiqueta} /></label><label><span>Estado</span><select onChange={(event) => setAdditional((row) => ({ ...row, estado_codigo: event.currentTarget.value as EstadoInventario | "" }))} value={additional.estado_codigo}>{stateOptions.map((option) => <option key={`${option.label}-${option.value ?? "null"}`} value={option.value ?? ""}>{option.label}</option>)}</select></label><label><span>Observaciones</span><input onChange={(event) => setAdditional((row) => ({ ...row, observaciones: event.currentTarget.value }))} value={additional.observaciones} /></label></div><button className="button-primary" disabled={addingItem} type="submit">{addingItem ? "Agregando…" : "Guardar accesorio adicional"}</button></form>}</div>}
      </>}
    </section>

    <section aria-labelledby="delivery-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">F · Cierre</p><h2 id="delivery-title">Cierre y entrega</h2><p>La fecha de finalización la registra PostgreSQL. Los datos de entrega son opcionales.</p></div><span className={`status-pill ${closed ? "hoja-state is-done" : "hoja-state is-progress"}`}><i className="status-dot" />{closed ? "Finalizada" : "Pendiente"}</span></div>
      <dl className="hoja-delivery-summary"><div><dt>Persona que entrega</dt><dd>{display(snapshot?.persona_entrega_nombre)}</dd></div><div><dt>Persona que recibe el vehículo</dt><dd>{display(snapshot?.persona_recibe_vehiculo_nombre)}</dd></div><div><dt>Fecha y hora de finalización</dt><dd>{documento.finalizado_en ? new Date(documento.finalizado_en).toLocaleString("es-MX") : "Sin finalizar"}</dd></div><div className="delivery-notes"><dt>Observaciones de entrega</dt><dd>{display(snapshot?.observaciones_entrega)}</dd></div></dl>
    </section>

    <section className="hoja-acceptance-evidence-grid">
      <article aria-labelledby="acceptance-title" className="panel hoja-physical-panel"><div className="panel-header"><div><p className="page-eyebrow">Historial</p><h2 id="acceptance-title">Aceptaciones</h2></div><span className="status-pill">{acceptances.length}</span></div>{acceptances.length ? <ul className="hoja-history-list">{acceptances.map((row: AceptacionHoja) => <li key={row.id}><strong>{row.version_texto}</strong><span>{row.aceptante_nombre || "Aceptante sin nombre"} · {new Date(row.aceptado_en).toLocaleString("es-MX")}</span><p>{row.texto_aceptado}</p>{row.firma_archivo_id && <small>Firma vinculada · {row.firma_archivo_id}</small>}</li>)}</ul> : <div className="hoja-empty-notice"><Icon name="check" size={18} /><div><strong>Sin aceptaciones registradas</strong><p>No se agrega texto legal ni se requiere aceptación para finalizar.</p></div></div>}</article>
      <article aria-labelledby="evidence-title" className="panel hoja-physical-panel"><div className="panel-header"><div><p className="page-eyebrow">Archivos privados</p><h2 id="evidence-title">Fotografías y documentos</h2></div><span className="status-pill">{evidence.length}</span></div>{evidence.length ? <ul className="hoja-history-list">{evidence.map((file) => <li key={file.evidencia_id}><strong>{file.nombre_archivo}</strong><span>{file.categoria} · {file.tipo_contenido}</span></li>)}</ul> : <div className="hoja-empty-notice"><Icon name="info" size={18} /><div><strong>Disponible próximamente</strong><p>Las cargas y firmas reales permanecerán desactivadas hasta validar Storage privado.</p></div></div>}<small className="hoja-private-note">Los archivos no tienen una URL pública en esta pantalla.</small></article>
    </section>

    {(operationError || success) && <div className={operationError ? "form-error-banner" : "callout success-callout"} role={operationError ? "alert" : "status"}><Icon name={operationError ? "info" : "check"} size={16} /><p>{operationError || success}</p></div>}
  </div>;
}
