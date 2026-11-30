"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { usePortalAuth } from "@/components/portal-auth";
import { Icon } from "@/components/icon";
import { addInventarioItem, ApiError, createInventarioHoja, getInventarioChecklists, type AceptacionHoja, type ChecklistVersion, type DocumentoCorto, type EstadoInventario, type EvidenciaHoja, type InventarioHoja, type InventarioItem, type RecepcionHoja, updateInventarioItem, updateRecepcionHoja } from "@/lib/api";
import { emptyRecepcionDraft, mapHojaError, toReceptionUpdatePayload, validateRecepcionDraft, type RecepcionDraft } from "@/lib/hojas-form";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const stateOptions: Array<{ value: EstadoInventario | ""; label: string }> = [
  { value: "", label: "Sin capturar" },
  { value: "presente", label: "Presente" },
  { value: "ausente", label: "Ausente" },
  { value: "no_aplica", label: "No aplica" },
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

export function HojaFisicaPanel({ documento, canEdit, onChanged }: { documento: DocumentoCorto; canEdit: boolean; onChanged: () => void }) {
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
  const [selectedVersion, setSelectedVersion] = useState("");
  const [acceptances] = useState<AceptacionHoja[]>(documento.aceptaciones ?? []);
  const [evidence] = useState<EvidenciaHoja[]>(documento.evidencias ?? []);
  const [savingReception, setSavingReception] = useState(false);
  const [savingInventory, setSavingInventory] = useState(false);
  const [savingItem, setSavingItem] = useState<string | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const [receptionError, setReceptionError] = useState("");
  const [operationError, setOperationError] = useState("");
  const [success, setSuccess] = useState("");
  const [fuelError, setFuelError] = useState("");
  const [additional, setAdditional] = useState({ codigo: "", etiqueta: "", estado_codigo: "" as EstadoInventario | "", observaciones: "" });
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function loadChecklists() {
      try {
        const token = await accessToken();
        const rows = await getInventarioChecklists({ accessToken: token, signal: controller.signal });
        if (active) { setChecklists(rows); setChecklistError(""); }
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
  const snapshot = reception;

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
      setInventory(created); setSuccess("El inventario quedó inicializado. Los elementos siguen sin capturar hasta que marques su estado."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause, "create"); setOperationError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete("inventory"); setSavingInventory(false); }
  }

  async function saveInventoryItem(item: InventarioItem, form: HTMLFormElement) {
    if (!editable || savingItem || inFlight.current.has(item.id)) return;
    const data = new FormData(form);
    const state = String(data.get("estado_codigo") ?? "") as EstadoInventario | "";
    const note = String(data.get("observaciones") ?? "").trim();
    if (item.estado_codigo === (state || null) && (item.observaciones ?? "") === note) return;
    inFlight.current.add(item.id); setSavingItem(item.id); setOperationError("");
    try {
      const token = await accessToken();
      const saved = await updateInventarioItem({ accessToken: token, documentoId: documento.id, itemId: item.id, payload: { estado_codigo: state || null, observaciones: note || null } });
      setInventory((current) => current ? { ...current, elementos: current.elementos.map((row) => row.id === saved.id ? saved : row) } : current);
      setSuccess("El elemento del inventario se actualizó."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause); setOperationError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete(item.id); setSavingItem(null); }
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
      setAdditional({ codigo: "", etiqueta: "", estado_codigo: "", observaciones: "" }); setSuccess("El elemento adicional se agregó."); onChanged();
    } catch (cause) {
      const mapped = readableError(cause); setOperationError(mapped.message);
      if (mapped.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.delete("additional"); setAddingItem(false); }
  }

  const snapshotValues: Array<[string, string | number | null | undefined]> = [
    ["Cliente al recibir", snapshot?.cliente_nombre_snapshot], ["Teléfono", snapshot?.cliente_telefono_snapshot], ["Correo", snapshot?.cliente_correo_snapshot],
    ["Tipo de camión", snapshot?.tipo_camion_snapshot], ["Marca", snapshot?.marca_snapshot], ["Modelo", snapshot?.modelo_snapshot], ["Año", snapshot?.anio_snapshot],
    ["Número de serie", snapshot?.numero_serie_snapshot], ["Placas", snapshot?.placas_snapshot], ["Color", snapshot?.color_snapshot], ["Chasis", snapshot?.chasis_snapshot],
  ];

  return <div className="hoja-fisica-stack">
    <section aria-labelledby="recepcion-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">Registro histórico</p><h2 id="recepcion-title">Recepción y vehículo</h2><p>Los datos de cliente y unidad mostrados aquí son los snapshots guardados para esta hoja.</p></div><span className={`status-pill ${closed ? "hoja-state is-done" : "hoja-state is-progress"}`}><i className="status-dot" />{closed ? "Solo lectura" : "Recepción"}</span></div>
      {!snapshot && <div className="hoja-history-note"><Icon name="info" size={16} /><span>Esta hoja anterior no tiene recepción histórica registrada. Al capturar datos ahora, el backend creará sus snapshots con los maestros actuales; no se presentarán como datos originales.</span></div>}
      <div className="hoja-snapshot-grid">{snapshotValues.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{display(value)}</dd></div>)}</div>
      <form className="hoja-physical-form" onSubmit={(event) => void saveReception(event)}>
        <div className="hoja-section-heading"><span>Datos capturados en recepción</span><small>{closed ? "Bloqueados al cerrar la hoja" : "Opcionales"}</small></div>
        <div className="cliente-form-fields hoja-form-fields">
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
      {snapshot && <p className="hoja-entry-summary"><strong>Agencia:</strong> {display(snapshot.agencia)} <span>·</span> <strong>Vendedor:</strong> {display(snapshot.vendedor)} <span>·</span> <strong>Recibió:</strong> {display(snapshot.recibido_por_nombre)}</p>}
      {snapshot && (snapshot.persona_entrega_nombre || snapshot.persona_recibe_vehiculo_nombre || documento.finalizado_en || snapshot.observaciones_entrega) && <div className="hoja-delivery-summary"><div><dt>Persona que entrega</dt><dd>{display(snapshot.persona_entrega_nombre)}</dd></div><div><dt>Persona que recibe</dt><dd>{display(snapshot.persona_recibe_vehiculo_nombre)}</dd></div><div><dt>Fecha y hora de finalización (automática)</dt><dd>{documento.finalizado_en ? new Date(documento.finalizado_en).toLocaleString("es-MX") : "Sin finalizar"}</dd></div>{snapshot.observaciones_entrega && <div className="delivery-notes"><dt>Observaciones de entrega</dt><dd>{snapshot.observaciones_entrega}</dd></div>}</div>}
    </section>

    <section aria-labelledby="inventory-title" className="panel hoja-physical-panel">
      <div className="panel-header"><div><p className="page-eyebrow">Checklist versionado</p><h2 id="inventory-title">Inventario de accesorios</h2><p>“Sin capturar” conserva el valor desconocido; no equivale a ausente.</p></div><span className="status-pill">{inventory ? `${inventory.elementos.length} elementos` : "No iniciado"}</span></div>
      {checklistError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{checklistError}</p></div>}
      {!inventory && (checklistLoading ? <p className="hoja-muted-line">Consultando plantillas publicadas…</p> : checklistError ? <p className="hoja-muted-line">No se pudo confirmar si hay plantillas disponibles. El inventario no se inicializó.</p> : checklists.length ? <div className="hoja-start-inventory"><label className="cliente-form-field" htmlFor="inventory-version"><span>Versión aprobada</span><select disabled={!editable || savingInventory} id="inventory-version" onChange={(event) => setSelectedVersion(event.currentTarget.value)} value={selectedVersion}><option value="">Selecciona una plantilla</option>{checklists.map((row) => <option key={row.id} value={row.id}>{row.nombre} · v{row.version}</option>)}</select></label><button className="button-primary" disabled={!editable || !selectedVersion || savingInventory} onClick={() => void startInventory()} type="button">{savingInventory ? "Inicializando…" : "Iniciar inventario"}</button></div> : <div className="hoja-empty-notice"><Icon name="clipboard" size={19} /><div><strong>No hay plantillas publicadas</strong><p>El inventario podrá iniciarse cuando el checklist aprobado esté disponible. No se muestran accesorios inventados.</p></div></div>)}
      {inventory && <>
        <p className="hoja-inventory-version">Versión utilizada: <strong>{checklist ? `${checklist.nombre} · v${checklist.version}` : inventory.checklist_version_id}</strong></p>
        <div className="hoja-inventory-list">{inventory.elementos.map((item) => <form className="hoja-inventory-row" key={item.id} onSubmit={(event) => { event.preventDefault(); void saveInventoryItem(item, event.currentTarget); }}>
          <div className="hoja-inventory-name"><strong>{item.etiqueta_snapshot}</strong><small>{item.codigo_snapshot}{item.checklist_elemento_id ? " · Checklist" : " · Adicional"}</small></div>
          <label><span>Estado</span><select defaultValue={item.estado_codigo ?? ""} disabled={!editable || savingItem === item.id} name="estado_codigo">{stateOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="hoja-inventory-observations"><span>Observaciones</span><input defaultValue={item.observaciones ?? ""} disabled={!editable || savingItem === item.id} name="observaciones" placeholder="Daños u otras notas" /></label>
          {editable && <button className="button-secondary" disabled={savingItem === item.id} type="submit">{savingItem === item.id ? "Guardando…" : "Guardar"}</button>}
        </form>)}</div>
        {editable && <form className="hoja-add-inventory" onSubmit={(event) => void addAdditionalItem(event)}><div className="hoja-section-heading"><span>Agregar otro accesorio</span><small>Opcional</small></div><div className="hoja-add-inventory-grid"><label><span>Código</span><input maxLength={100} onChange={(event) => setAdditional((row) => ({ ...row, codigo: event.currentTarget.value }))} value={additional.codigo} /></label><label><span>Descripción</span><input maxLength={250} onChange={(event) => setAdditional((row) => ({ ...row, etiqueta: event.currentTarget.value }))} value={additional.etiqueta} /></label><label><span>Estado</span><select onChange={(event) => setAdditional((row) => ({ ...row, estado_codigo: event.currentTarget.value as EstadoInventario | "" }))} value={additional.estado_codigo}>{stateOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label><span>Observaciones</span><input onChange={(event) => setAdditional((row) => ({ ...row, observaciones: event.currentTarget.value }))} value={additional.observaciones} /></label></div><button className="button-secondary" disabled={addingItem} type="submit">{addingItem ? "Agregando…" : "Agregar accesorio"}</button></form>}
      </>}
    </section>

    <section className="hoja-acceptance-evidence-grid">
      <article aria-labelledby="acceptance-title" className="panel hoja-physical-panel"><div className="panel-header"><div><p className="page-eyebrow">Historial</p><h2 id="acceptance-title">Aceptaciones</h2></div><span className="status-pill">{acceptances.length}</span></div>{acceptances.length ? <ul className="hoja-history-list">{acceptances.map((row: AceptacionHoja) => <li key={row.id}><strong>{row.version_texto}</strong><span>{row.aceptante_nombre || "Aceptante sin nombre"} · {new Date(row.aceptado_en).toLocaleString("es-MX")}</span><p>{row.texto_aceptado}</p>{row.firma_archivo_id && <small>Firma vinculada · {row.firma_archivo_id}</small>}</li>)}</ul> : <div className="hoja-empty-notice"><Icon name="check" size={18} /><div><strong>Sin aceptaciones registradas</strong><p>No se agrega texto legal ni se requiere aceptación para finalizar.</p></div></div>}</article>
      <article aria-labelledby="evidence-title" className="panel hoja-physical-panel"><div className="panel-header"><div><p className="page-eyebrow">Archivos privados</p><h2 id="evidence-title">Fotografías y documentos</h2></div><span className="status-pill">{evidence.length}</span></div>{evidence.length ? <ul className="hoja-history-list">{evidence.map((file) => <li key={file.evidencia_id}><strong>{file.nombre_archivo}</strong><span>{file.categoria} · {file.tipo_contenido}</span></li>)}</ul> : <div className="hoja-empty-notice"><Icon name="info" size={18} /><div><strong>Disponible próximamente</strong><p>Las cargas y firmas reales permanecerán desactivadas hasta validar Storage privado.</p></div></div>}<small className="hoja-private-note">Los archivos no tienen una URL pública en esta pantalla.</small></article>
    </section>

    {(operationError || success) && <div className={operationError ? "form-error-banner" : "callout success-callout"} role={operationError ? "alert" : "status"}><Icon name={operationError ? "info" : "check"} size={16} /><p>{operationError || success}</p></div>}
  </div>;
}
