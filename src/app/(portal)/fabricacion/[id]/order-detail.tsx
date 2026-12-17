"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@/lib/api";
import { Icon } from "@/components/icon";
import { FabricationPrintView } from "@/components/fabrication-print-view";
import { AuthorizedWorkPanel } from "@/components/cotizaciones-flexibles";
import { usePortalAuth } from "@/components/portal-auth";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { buildConfirmedFabricationVersionDiffs } from "@/lib/fabricacion-version-diff";
import {
  PLATFORM_COMPONENTS, canUploadFabricationEvidence, canUseFabrication, cancelFabrication, completePlatformSpecifications, confirmFabrication,
  confirmFabricationEvidence, deleteFabricationEvidence, downloadFabricationEvidence, fabricationErrorMessage,
  finalizeFabrication, getEligibleSheets, getFabricationEvidence, getFabricationOrder, getFabricationVersions, isFabricationVersion, linkFabricationSheet, logFabricationPrint,
  prepareFabricationSpecPrefill, requestFabricationEvidenceUpload, saveFabricationDraft, uploadFabricationEvidence, validatePlatformDraft,
  sameFabricationDraft, updateSelectedId, validateFabricationEvidenceFile,
  type ComponentKey, type ComponentState, type FabricationEvidence, type FabricationOrder, type FabricationSpecs,
  type FabricationVersion, type EvidenceUploadRequest, type EligibleSheet,
} from "@/lib/fabricacion";

const eligibleSheetsPageSize = 20;

const dimensionFields = [
  { key: "largo_pies" as const, label: "Largo exterior", unit: "pies" },
  { key: "ancho_pies" as const, label: "Ancho exterior", unit: "pies" },
  { key: "alto_metros" as const, label: "Alto exterior", unit: "metros" },
];

interface PlatformForm {
  dimensions: Record<"largo_pies" | "ancho_pies" | "alto_metros", string>;
  components: Partial<Record<ComponentKey, ComponentState>>;
  lateralQuantity: string;
  observaciones: string;
  especiales: string;
}

function formFromSpecs(specs: FabricationSpecs | null | undefined): PlatformForm {
  const source = specs ?? {};
  const lights = source.componentes?.focos_laterales;
  const components: Partial<Record<ComponentKey, ComponentState>> = {};
  for (const item of PLATFORM_COMPONENTS) {
    if (item.key === "focos_laterales") {
      if (lights) components.focos_laterales = lights.estado;
    } else {
      const value = source.componentes?.[item.key as Exclude<ComponentKey, "focos_laterales">];
      if (value) components[item.key] = value;
    }
  }
  return {
    dimensions: {
      largo_pies: source.dimensiones?.largo_pies === undefined ? "" : String(source.dimensiones.largo_pies),
      ancho_pies: source.dimensiones?.ancho_pies === undefined ? "" : String(source.dimensiones.ancho_pies),
      alto_metros: source.dimensiones?.alto_metros === undefined ? "" : String(source.dimensiones.alto_metros),
    },
    components,
    lateralQuantity: lights?.cantidad === undefined || lights.cantidad === null ? "" : String(lights.cantidad),
    observaciones: source.observaciones ?? "",
    especiales: source.especificaciones_especiales ?? "",
  };
}

function specsFromForm(form: PlatformForm): FabricationSpecs {
  const dimensions: NonNullable<FabricationSpecs["dimensiones"]> = {};
  for (const key of ["largo_pies", "ancho_pies", "alto_metros"] as const) {
    const value = form.dimensions[key].trim();
    if (value) dimensions[key] = Number(value);
  }
  const components: NonNullable<FabricationSpecs["componentes"]> = {};
  for (const item of PLATFORM_COMPONENTS) {
    const value = form.components[item.key];
    if (value === undefined || value === "pendiente") continue;
    if (item.key === "focos_laterales") {
      const amount = form.lateralQuantity.trim();
      components.focos_laterales = { estado: value, ...(value === "incluido" && amount ? { cantidad: Number(amount) } : {}) };
    } else {
      components[item.key] = value;
    }
  }
  const specs: FabricationSpecs = { tipo_carroceria: "plataforma" };
  if (Object.keys(dimensions).length) specs.dimensiones = dimensions;
  if (Object.keys(components).length) specs.componentes = components;
  specs.observaciones = form.observaciones.trim() || null;
  specs.especificaciones_especiales = form.especiales.trim() || null;
  return specs;
}

function dateLabel(value: string | null | undefined) {
  return value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

function snapshotRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function historicalText(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "Sin capturar";
}

function historicalNote(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "Sin capturar";
}

function historicalComponentValue(value: unknown): { state: string; quantity: string | null } {
  if (typeof value === "string") {
    return { state: value === "incluido" ? "Incluido" : value === "no_aplica" ? "No aplica" : value === "pendiente" ? "Pendiente" : "Sin capturar", quantity: null };
  }
  const item = snapshotRecord(value);
  const state = typeof item.estado === "string" ? item.estado : null;
  return {
    state: state === "incluido" ? "Incluido" : state === "no_aplica" ? "No aplica" : state === "pendiente" ? "Pendiente" : "Sin capturar",
    quantity: typeof item.cantidad === "number" ? `Cantidad: ${item.cantidad}` : null,
  };
}

function historicalFileCategory(category: string) {
  return category === "fotografia" ? "Fotografía" : category === "plano" ? "Plano" : "Documento técnico";
}

function HistoricalVersionSpecifications({ version }: { version: FabricationVersion }) {
  const specifications = version.especificaciones ?? {};
  const truck = snapshotRecord(version.contexto_snapshot?.camion);
  const groupNames = new Map([ ["Tipo de puertas", "Puertas"] ]);
  const grouped = new Map<string, typeof PLATFORM_COMPONENTS>();
  for (const component of PLATFORM_COMPONENTS) grouped.set(component.group, [...(grouped.get(component.group) ?? []), component]);
  const truckFields = [
    ["Número de serie", truck.numero_serie], ["Marca", truck.marca], ["Modelo", truck.modelo], ["Año", truck.anio],
  ] as const;

  return <div className="fabrication-history-specs">
    <section className="fabrication-history-spec-group"><h3>Identificación del camión</h3><dl>{truckFields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{historicalText(value)}</dd></div>)}<div><dt>Tipo de carrocería</dt><dd>{specifications.tipo_carroceria === "plataforma" ? "Plataforma" : historicalText(specifications.tipo_carroceria)}</dd></div></dl></section>
    <section className="fabrication-history-spec-group"><h3>Dimensiones</h3><dl>{dimensionFields.map((field) => { const dimension = specifications.dimensiones?.[field.key]; const value = typeof dimension === "number" && Number.isFinite(dimension) ? `${dimension} ${field.unit}` : "Sin capturar"; return <div key={field.key}><dt>{field.label}</dt><dd>{value}</dd></div>; })}</dl></section>
    {[...grouped].map(([group, components]) => <section className="fabrication-history-spec-group" key={group}><h3>{groupNames.get(group) ?? group}</h3><dl>{components.map((component) => {
      const value = historicalComponentValue(specifications.componentes?.[component.key]);
      return <div key={component.key}><dt>{component.label}</dt><dd>{value.state}{value.quantity ? ` · ${value.quantity}` : ""}</dd></div>;
    })}</dl></section>)}
    <section className="fabrication-history-spec-group"><h3>Observaciones</h3><p className="fabrication-history-note">{historicalNote(specifications.observaciones)}</p></section>
    <section className="fabrication-history-spec-group"><h3>Especificaciones especiales</h3><p className="fabrication-history-note">{historicalNote(specifications.especificaciones_especiales)}</p></section>
    <section className="fabrication-history-spec-group"><h3>Archivos vinculados</h3>{version.archivos.length ? <ul className="fabrication-history-files">{version.archivos.map((file) => <li key={file.id}><span>{historicalText(file.nombre_archivo)}</span><small>{historicalFileCategory(file.categoria)}</small></li>)}</ul> : <p className="fabrication-history-note">Sin archivos vinculados a esta versión.</p>}</section>
  </div>;
}

function formatBytes(value: number | null) {
  if (value === null) return "Tamaño no disponible";
  if (value < 1024) return value + " bytes";
  return value < 1024 * 1024 ? (value / 1024).toFixed(1) + " KB" : (value / (1024 * 1024)).toFixed(1) + " MB";
}

function safeFileError(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return "La sesión venció. Inicia sesión nuevamente.";
  if (error instanceof ApiError && error.status === 403) return "Tu perfil no tiene permiso para esta operación.";
  if (error instanceof ApiError && error.status === 413) return "El archivo excede el tamaño máximo permitido.";
  if (error instanceof ApiError && error.status === 415) return "El servidor rechazó el formato o contenido del archivo.";
  if (error instanceof ApiError && error.status === 409) return fabricationErrorMessage(error);
  return error instanceof ApiError && error.status === 0 ? "No se confirmó la operación. Actualiza el listado antes de repetir una carga." : "No se pudo completar la operación del archivo.";
}

async function currentToken() {
  const client = getSupabaseBrowserClient();
  if (!client) throw new ApiError("No está configurada la autenticación.", 0);
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return data.session.access_token;
}

function statusLabel(order: FabricationOrder) {
  if (order.cancelado_en || order.cancelada) return "Cancelada";
  return order.estado === "finalizado" ? "Fabricación terminada" : "En construcción";
}

export function FabricationOrderDetail({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { state, signOut } = usePortalAuth();
  const permissionList = state.status === "authenticated" ? state.profile.permisos : [];
  const canRead = canUseFabrication(permissionList, "consultar");
  const canEdit = canUseFabrication(permissionList, "editar");
  const canConfirm = canUseFabrication(permissionList, "confirmar");
  const canFinalize = canUseFabrication(permissionList, "finalizar");
  const canCancel = canUseFabrication(permissionList, "cancelar");
  const canDownload = canUseFabrication(permissionList, "descargar");
  const canPrint = canUseFabrication(permissionList, "imprimir");
  const [order, setOrder] = useState<FabricationOrder | null>(null);
  const [eligibleSheets, setEligibleSheets] = useState<EligibleSheet[]>([]);
  const [eligibleSearchInput, setEligibleSearchInput] = useState("");
  const [eligibleQuery, setEligibleQuery] = useState("");
  const [eligiblePage, setEligiblePage] = useState(0);
  const [eligibleTotal, setEligibleTotal] = useState(0);
  const [eligibleLoading, setEligibleLoading] = useState(false);
  const [eligibleError, setEligibleError] = useState("");
  const [eligibleRefresh, setEligibleRefresh] = useState(0);
  const [selectedSheet, setSelectedSheet] = useState("");
  const [linkError, setLinkError] = useState("");
  const [versions, setVersions] = useState<FabricationVersion[]>([]);
  const [evidence, setEvidence] = useState<FabricationEvidence[]>([]);
  const [form, setForm] = useState<PlatformForm>(() => formFromSpecs({ tipo_carroceria: "plataforma" }));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quotedSpecWarning, setQuotedSpecWarning] = useState("");
  const [conflict, setConflict] = useState(false);
  const [versionOpen, setVersionOpen] = useState<string | null>(null);
  const [versionDiffOpen, setVersionDiffOpen] = useState<number | null>(null);
  const [printVersion, setPrintVersion] = useState<FabricationVersion | null>(null);
  const [printPending, setPrintPending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [fileCategory, setFileCategory] = useState<FabricationEvidence["categoria"]>("fotografia");
  const [fileBusy, setFileBusy] = useState(false);
  const [versionFileIds, setVersionFileIds] = useState<string[]>([]);
  const [fileError, setFileError] = useState("");
  const [fileNotice, setFileNotice] = useState("");
  const [pendingUpload, setPendingUpload] = useState<EvidenceUploadRequest | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const operationGuard = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!canRead) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const accessToken = await currentToken();
      const loadedOrder = await getFabricationOrder({ accessToken, orderId, signal });
      const [loadedVersions, loadedEvidence] = await Promise.all([
        getFabricationVersions({ accessToken, orderId, signal }),
        getFabricationEvidence({ accessToken, orderId, signal }),
      ]);
      const prefill = prepareFabricationSpecPrefill(loadedOrder.especificaciones_borrador ?? {}, loadedOrder.especificaciones_cotizadas);
      setOrder(loadedOrder);
      setVersions(loadedVersions);
      setEvidence(loadedEvidence);
      setForm(formFromSpecs(prefill.specifications));
      setQuotedSpecWarning(prefill.warning);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(fabricationErrorMessage(cause, "No se pudo cargar la Orden."));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [canRead, orderId, router, signOut, setError, setEvidence, setForm, setLoading, setOrder, setVersions]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void load(controller.signal); }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, refresh]);

  const unlinkedOrderId = order && !order.documento_corto_id ? order.id : null;
  useEffect(() => {
    const timer = window.setTimeout(() => { setEligibleQuery(eligibleSearchInput.trim()); setEligiblePage(0); setSelectedSheet(""); }, 250);
    return () => window.clearTimeout(timer);
  }, [eligibleSearchInput]);

  useEffect(() => {
    if (!unlinkedOrderId || !canEdit) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setEligibleLoading(true); setEligibleError(""); setEligibleSheets([]); setEligibleTotal(0); setSelectedSheet("");
      void currentToken().then((accessToken) => getEligibleSheets({ accessToken, q: eligibleQuery, limit: eligibleSheetsPageSize, offset: eligiblePage * eligibleSheetsPageSize })).then((result) => {
        if (active) { setEligibleSheets(result.data); setEligibleTotal(result.total); }
      }).catch((cause) => {
        if (active) { setEligibleSheets([]); setEligibleTotal(0); setSelectedSheet(""); setEligibleError(fabricationErrorMessage(cause, "No se pudieron consultar las Hojas elegibles.")); }
      }).finally(() => { if (active) setEligibleLoading(false); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [unlinkedOrderId, canEdit, eligibleQuery, eligiblePage, eligibleRefresh]);

  useEffect(() => {
    if (!printPending || !printVersion) return;
    let active = true;
    const afterPrint = () => { setPrintPending(false); setPrintVersion(null); };
    window.addEventListener("afterprint", afterPrint, { once: true });
    void (async () => {
      if ("fonts" in document) await document.fonts.ready;
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
      if (!active) return;
      if (!document.querySelector(".fabrication-print-view")) {
        setError("No se pudo preparar el documento imprimible. Intenta nuevamente.");
        setPrintPending(false); setPrintVersion(null);
        return;
      }
      window.print();
    })();
    return () => { active = false; window.removeEventListener("afterprint", afterPrint); };
  }, [printPending, printVersion]);

  const savedSpecs = order?.especificaciones_borrador ?? {};
  const formSpecs = useMemo(() => specsFromForm(form), [form]);
  const versionDiffs = useMemo(() => buildConfirmedFabricationVersionDiffs(versions), [versions]);
  const latestVersionNumber = order?.ultima_version_detalle?.numero_version ?? Math.max(0, ...versions.map((version) => version.numero_version));
  const dirty = Boolean(order) && !sameFabricationDraft(formSpecs, savedSpecs);
  const closed = Boolean(order && (order.estado !== "en_construccion" || order.cancelado_en));
  const formErrors = validatePlatformDraft(formSpecs);
  const selectedFileError = file ? validateFabricationEvidenceFile(file) : null;
  const canStartFileUpload = Boolean(order?.documento_corto_id) && canUploadFabricationEvidence({ canEdit, closed, busy: fileBusy, pending: Boolean(pendingUpload), file });
  const complete = completePlatformSpecifications(formSpecs);
  const componentsByGroup = useMemo(() => {
    const groups = new Map<string, typeof PLATFORM_COMPONENTS>();
    for (const item of PLATFORM_COMPONENTS) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
    return [...groups.entries()];
  }, []);

  async function runSave(): Promise<FabricationOrder | null> {
    if (!order || !canEdit || closed) return null;
    if (Object.keys(formErrors).length) { setError(Object.values(formErrors)[0]); return null; }
    setSaving(true); setError(""); setNotice("");
    try {
      const updated = await saveFabricationDraft({ accessToken: await currentToken(), orderId, revision: Number(order.revision_borrador), specifications: formSpecs });
      setOrder(updated); setForm(formFromSpecs(updated.especificaciones_borrador)); setConflict(false); setNotice("Borrador guardado. No se generó una versión.");
      return updated;
    } catch (cause) {
      if (cause instanceof ApiError && (cause.code === "draft_revision_conflict" || cause.code === "concurrent_operation")) setConflict(true);
      setError(fabricationErrorMessage(cause, "No se pudo guardar el borrador."));
      return null;
    } finally { setSaving(false); }
  }

  async function saveDraft() {
    if (operationGuard.current) return;
    operationGuard.current = true;
    try { await runSave(); } finally { operationGuard.current = false; }
  }

  async function confirmVersion() {
    if (!order || !canConfirm || closed || operationGuard.current) return;
    if (!order.documento_corto_id) { setError("Vincula una Hoja de Ingreso antes de confirmar especificaciones."); return; }
    if (!complete) { setError("Para confirmar, captura Plataforma y las tres dimensiones exteriores positivas."); return; }
    operationGuard.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const accessToken = await currentToken();
      let current = order;
      if (dirty || Number(order.revision_borrador) < 1) {
        current = await saveFabricationDraft({ accessToken, orderId, revision: Number(order.revision_borrador), specifications: formSpecs });
        setOrder(current); setForm(formFromSpecs(current.especificaciones_borrador));
      }
      const result = await confirmFabrication({ accessToken, orderId, revision: Number(current.revision_borrador), fileIds: versionFileIds });
      setOrder(result.orden); setForm(formFromSpecs(result.orden.especificaciones_borrador));
      const [history, files] = await Promise.all([getFabricationVersions({ accessToken, orderId }), getFabricationEvidence({ accessToken, orderId })]);
      setVersions(history); setEvidence(files); setVersionFileIds([]); setNotice("Versión V" + result.version.numero_version + " confirmada.");
    } catch (cause) {
      if (cause instanceof ApiError && (cause.code === "draft_revision_conflict" || cause.code === "concurrent_operation")) setConflict(true);
      const reason = fabricationErrorMessage(cause, "No se pudo confirmar la versión.");
      if (cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)) {
        setError(reason + " Se está actualizando el estado para evitar repetir una confirmación ya registrada.");
        setRefresh((value) => value + 1);
      } else setError(reason);
    } finally { operationGuard.current = false; setSaving(false); }
  }

  async function finalizeOrder() {
    if (!order || !canFinalize || closed || !order.ultima_version) return;
    if (!order.documento_corto_id) { setError("Vincula una Hoja de Ingreso antes de finalizar."); return; }
    if (!window.confirm("¿Finalizar la fabricación de esta Orden?")) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const updated = await finalizeFabrication({ accessToken: await currentToken(), orderId });
      setOrder(updated); setNotice("La fabricación quedó finalizada.");
    } catch (cause) { setError(fabricationErrorMessage(cause, "No se pudo finalizar la fabricación.")); }
    finally { setSaving(false); }
  }

  async function cancelOrder() {
    if (!order || !canCancel || closed || !cancelReason.trim()) { setError("Escribe el motivo de cancelación."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const updated = await cancelFabrication({ accessToken: await currentToken(), orderId, reason: cancelReason.trim() });
      setOrder(updated); setCancelOpen(false); setCancelReason(""); setNotice("La Orden quedó cancelada.");
    } catch (cause) { setError(fabricationErrorMessage(cause, "No se pudo cancelar la Orden.")); }
    finally { setSaving(false); }
  }

  function selectEvidenceFile(selected: File | null) {
    setFile(selected);
    setFileError("");
    setFileNotice("");
    setFileDragActive(false);
  }

  async function uploadSelected() {
    if (!order || !file || fileBusy || closed || !canEdit) return;
    if (selectedFileError) { setFileError(selectedFileError); return; }
    setFileBusy(true); setFileError(""); setFileNotice("");
    let confirmationPending = false;
    try {
      const accessToken = await currentToken();
      const upload = await requestFabricationEvidenceUpload({ accessToken, orderId, category: fileCategory, file });
      await uploadFabricationEvidence(upload, file);
      setPendingUpload(upload); confirmationPending = true;
      await confirmFabricationEvidence({ accessToken, orderId, evidenceId: upload.evidencia_id, ticket: upload.upload_ticket });
      setPendingUpload(null); confirmationPending = false; setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setEvidence(await getFabricationEvidence({ accessToken, orderId }));
      setFileNotice("Archivo cargado y confirmado. Permanece privado y vinculado a esta Orden.");
    } catch (cause) {
      setFileError(safeFileError(cause) + (confirmationPending ? " La carga terminó; puedes reintentar solo la confirmación." : ""));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { setFileBusy(false); }
  }

  async function retryUploadConfirmation() {
    if (!order || !pendingUpload || fileBusy) return;
    setFileBusy(true); setFileError(""); setFileNotice("");
    try {
      await confirmFabricationEvidence({ accessToken: await currentToken(), orderId, evidenceId: pendingUpload.evidencia_id, ticket: pendingUpload.upload_ticket });
      setPendingUpload(null); setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setEvidence(await getFabricationEvidence({ accessToken: await currentToken(), orderId }));
      setFileNotice("Archivo confirmado. No se repitió la carga.");
    } catch (cause) { setFileError(safeFileError(cause) + " El archivo no se volvió a subir."); }
    finally { setFileBusy(false); }
  }

  async function downloadFile(row: FabricationEvidence) {
    setFileError("");
    try {
      const url = await downloadFabricationEvidence({ accessToken: await currentToken(), orderId, evidenceId: row.id });
      const response = await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) throw new ApiError("La descarga privada no se completó.", response.status);
      const blob = await response.blob(); const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = objectUrl; anchor.download = row.nombre_archivo; anchor.rel = "noopener"; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (cause) { setFileError(safeFileError(cause)); }
  }

  async function removeFile(row: FabricationEvidence) {
    if (!window.confirm("¿Dar de baja este archivo? La baja será lógica y quedará auditada.")) return;
    setFileBusy(true); setFileError("");
    try {
      await deleteFabricationEvidence({ accessToken: await currentToken(), orderId, evidenceId: row.id });
      setEvidence(await getFabricationEvidence({ accessToken: await currentToken(), orderId }));
    } catch (cause) { setFileError(safeFileError(cause)); }
    finally { setFileBusy(false); }
  }

  async function printOrder() {
    if (!order || !canPrint || !order.ultima_version) return;
    setSaving(true); setError("");
    try {
      const result = await logFabricationPrint({ accessToken: await currentToken(), orderId });
      if (!isFabricationVersion(result.version)) throw new ApiError("El servidor no devolvió el snapshot confirmado para imprimir.", 502, "fabrication_print_snapshot_missing");
      setPrintVersion(result.version);
      setPrintPending(true);
    } catch (cause) { setError(fabricationErrorMessage(cause, "No se pudo registrar la solicitud de impresión.")); }
    finally { setSaving(false); }
  }

  async function linkSheet() {
    if (!order || !canEdit || !selectedSheet || saving || dirty) return;
    setSaving(true); setLinkError("");
    try {
      const linked = await linkFabricationSheet({ accessToken: await currentToken(), orderId, sheetId: selectedSheet, revision: Number(order.revision_borrador) });
      setOrder(linked); setSelectedSheet(""); setRefresh((value) => value + 1); setNotice("Hoja vinculada. Las especificaciones del borrador se conservaron.");
    } catch (cause) { setLinkError(fabricationErrorMessage(cause, "No se pudo vincular la Hoja.")); }
    finally { setSaving(false); }
  }

  if (!canRead) return <section className="panel fabrication-message fabrication-error"><Icon name="shield" size={18} /><div><strong>Sin permiso de consulta</strong><p>Tu perfil no puede consultar esta Orden.</p></div></section>;
  if (loading && !order) return <div className="loading-inline"><span className="spinner" />Cargando Orden de Fabricación…</div>;
  if (!order) return <section className="panel fabrication-message fabrication-error" role="alert"><Icon name="info" size={18} /><div><strong>No se pudo abrir la Orden</strong><p>{error || "La Orden no está disponible."}</p><button className="button-secondary" onClick={() => setRefresh((value) => value + 1)} type="button">Reintentar</button><Link className="text-link" href="/fabricacion">Volver al listado</Link></div></section>;

  return <>
    <div className="fabrication-screen-view">
    <div className="fabrication-back-row"><Link className="text-link" href="/fabricacion">← Volver a órdenes</Link></div>
    <div className="page-heading fabrication-detail-heading">
      <div><p className="page-eyebrow">Fabricación · Plataforma</p><h1 className="page-title">Orden de Fabricación #{order.folio_digital}</h1><p className="page-subtitle">{order.documento_corto_id ? `Hoja ${order.hoja?.folio_fisico ?? order.folio_fisico} · ${order.cliente?.nombre ?? order.cliente_nombre ?? "Sin cliente asociado"} · ${order.camion?.numero_serie ?? order.numero_serie}` : "Hoja de Ingreso pendiente de vincular"}</p></div>
      <div className="fabrication-detail-actions">
        <span className={"status-pill fabrication-status " + (order.cancelada || order.cancelado_en ? "is-canceled" : order.estado === "finalizado" ? "is-done" : "is-progress")}><i className="status-dot" />{statusLabel(order)}</span>
        <button className="button-secondary" disabled={!canPrint || !order.ultima_version || saving} onClick={() => void printOrder()} type="button">Imprimir versión vigente</button>
        <button className="button-secondary" disabled={!canDownload || !canPrint || !order.ultima_version || saving} onClick={() => void printOrder()} title="En el diálogo de impresión elige Guardar como PDF." type="button">Descargar PDF</button>
        <button aria-label="Actualizar Orden" className="button-secondary" disabled={saving || fileBusy} onClick={() => { if (dirty && !window.confirm("Hay cambios del borrador sin guardar. Actualizar reemplazará la captura local. ¿Continuar?")) return; setRefresh((value) => value + 1); }} type="button">Actualizar</button>
      </div>
    </div>
    {notice && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><span>{notice}</span></div>}
    {error && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><div><strong>No se pudo completar la operación</strong><p>{error}</p>{conflict && <button className="button-secondary" onClick={() => { if (window.confirm("Se reemplazará la captura local por el borrador guardado en el servidor. ¿Continuar?")) { setConflict(false); setRefresh((value) => value + 1); } }} type="button">Descartar captura local y cargar la revisión del servidor</button>}</div></div>}

    <section className="fabrication-master-grid" aria-label="Datos vinculados">
      <article className="panel fabrication-master-card"><p className="page-eyebrow">Hoja de Ingreso</p>{order.documento_corto_id ? <><Link className="fabrication-master-link" href={"/hojas-de-trabajo/" + order.documento_corto_id}>{order.hoja?.folio_fisico ?? order.folio_fisico}</Link><dl><div><dt>Estado de la Hoja</dt><dd>{order.estado_hoja === "en_construccion" ? "En construcción" : order.estado_hoja === "finalizado" ? "Finalizada" : order.estado_hoja}</dd></div><div><dt>Servicios</dt><dd>{(order.tipos_servicio ?? []).map((item) => item === "fabricacion_nueva" ? "Fabricación nueva" : item === "reparacion" ? "Reparación" : "Modificación").join(" · ") || "Sin clasificación"}</dd></div></dl></> : <strong>Pendiente de vincular</strong>}</article>
      <article className="panel fabrication-master-card"><p className="page-eyebrow">Cliente</p><strong>{order.cliente?.nombre ?? order.cliente_nombre ?? (order.documento_corto_id ? "Sin cliente asociado" : "Pendiente de vincular la Hoja")}</strong><small>{order.cliente?.razon_social || (order.documento_corto_id ? "Dato asociado al ingreso del camión" : "Se mostrará cuando se vincule la Hoja")}</small></article>
      <article className="panel fabrication-master-card"><p className="page-eyebrow">Camión</p><strong>{order.camion?.numero_serie ?? order.numero_serie ?? (order.documento_corto_id ? "Serie no disponible" : "Pendiente de identificar")}</strong><small>{[order.camion?.tipo_camion ?? order.tipo_camion, order.camion?.marca ?? order.marca, order.camion?.modelo ?? order.modelo, order.camion?.anio ?? order.anio].filter(Boolean).join(" · ") || (order.documento_corto_id ? "Datos del camión no disponibles" : "Se mostrará cuando se vincule la Hoja")}</small><small>Chasis: {order.camion?.chasis ?? order.chasis ?? "—"}</small></article>
    </section>

    {!order.documento_corto_id && !closed && <>
      <div className="fabrication-link-requirement" role="note"><Icon name="info" size={17} /><div><strong>La Hoja de Ingreso sigue pendiente</strong><p>Puedes continuar guardando el borrador. Para confirmar una versión, cargar archivos o finalizar la fabricación, primero vincula la Hoja del camión.</p></div></div>
      <section className="panel fabrication-editor-panel fabrication-link-panel">
        <div className="fabrication-panel-heading"><div><p className="page-eyebrow">Paso siguiente</p><h2>Vincular Hoja de Ingreso</h2><p>Selecciona una Hoja abierta con Fabricación nueva que no tenga otra Orden.</p></div></div>
        <div className="fabrication-link-controls">
          <label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar Hojas disponibles para vincular" onChange={(event) => { setEligibleSearchInput(event.currentTarget.value); setEligibleSheets([]); setEligibleTotal(0); setSelectedSheet(""); }} placeholder="Buscar folio, cliente o serie" type="search" value={eligibleSearchInput} /></label>
          <label className="fabrication-link-select"><span>Hoja disponible</span><select disabled={!canEdit || saving || eligibleLoading || Boolean(eligibleError)} onChange={(event) => setSelectedSheet(event.currentTarget.value)} value={selectedSheet}><option value="">{eligibleLoading ? "Buscando Hojas…" : "Selecciona una Hoja"}</option>{eligibleSheets.map((sheet) => <option key={sheet.documento_corto_id} value={sheet.documento_corto_id}>{sheet.folio_fisico} · {sheet.numero_serie}</option>)}</select></label>
          <div className="fabrication-eligible-controls"><span>{eligibleTotal} {eligibleTotal === 1 ? "Hoja disponible" : "Hojas disponibles"}</span><div><button className="button-secondary" disabled={eligibleLoading || eligibleTotal === 0 || eligiblePage === 0} onClick={() => setEligiblePage((value) => value - 1)} type="button">Anterior</button><span>{eligibleTotal ? `${eligiblePage + 1} / ${Math.ceil(eligibleTotal / eligibleSheetsPageSize)}` : "0 / 0"}</span><button className="button-secondary" disabled={eligibleLoading || eligibleTotal === 0 || (eligiblePage + 1) * eligibleSheetsPageSize >= eligibleTotal} onClick={() => setEligiblePage((value) => value + 1)} type="button">Siguiente</button><button className="button-secondary" disabled={eligibleLoading} onClick={() => setEligibleRefresh((value) => value + 1)} type="button">Actualizar</button></div></div>
          <div className="fabrication-link-actions">{eligibleError && <p role="alert">{eligibleError}</p>}{linkError && <p role="alert">{linkError}</p>}{dirty && <small>Guarda primero los cambios del borrador para conservarlos al vincular.</small>}<button className="button-primary" disabled={!canEdit || saving || eligibleLoading || Boolean(eligibleError) || !selectedSheet || dirty} onClick={() => void linkSheet()} type="button">{saving ? "Vinculando…" : "Vincular Hoja"}</button></div>
        </div>
      </section>
    </>}

    <AuthorizedWorkPanel order={order} />

    {(order.cancelado_en || closed) && <div className="fabrication-message"><Icon name="info" size={18} /><div><strong>Especificaciones confirmadas</strong><p>El borrador está bloqueado por el estado actual de la Orden. Las versiones históricas siguen disponibles abajo.</p></div></div>}
    {!closed && <section className="panel fabrication-editor-panel fabrication-specification-editor">
      <div className="fabrication-panel-heading"><div><p className="page-eyebrow">Instrucciones para fabricar</p><h2>Detalles de la plataforma</h2><p>Las dimensiones son necesarias para confirmar. Los componentes y las observaciones son opcionales.</p></div><div className="fabrication-draft-indicator"><span className={"draft-dot" + (dirty ? " is-dirty" : "")} />{dirty ? "Cambios sin guardar" : "Borrador guardado"}</div></div>
      {quotedSpecWarning && <div className="fabrication-message" role="status"><Icon name="info" size={18} /><div><strong>Revisa las especificaciones cotizadas</strong><p>{quotedSpecWarning}</p></div></div>}
      <div className="fabrication-spec-grid">
        <section className="fabrication-form-section fabrication-dimensions">
          <div className="fabrication-section-title"><h3>Dimensiones exteriores</h3><span>Obligatorias al confirmar</span></div>
          <div className="fabrication-dimension-grid">{dimensionFields.map((field) => <label className="fabrication-field" key={field.key}><span>{field.label}<b>Obligatoria</b></span><div><input disabled={!canEdit || closed || saving} min="0" onChange={(event) => { const value = event.currentTarget.value; setForm((current) => ({ ...current, dimensions: { ...current.dimensions, [field.key]: value } })); }} step="any" type="number" value={form.dimensions[field.key]} /><small>{field.unit}</small></div>{formErrors[field.key] && <small className="field-error">{formErrors[field.key]}</small>}</label>)}</div>
        </section>
        {componentsByGroup.map(([group, items]) => <section className="fabrication-form-section" key={group}>
          <div className="fabrication-section-title"><h3>{group}</h3><span>Opcional</span></div>
          <div className="fabrication-component-list">{items.map((item) => {
            const selected = form.components[item.key] ?? "pendiente";
            return <div className="fabrication-component-row" key={item.key}>
              <label htmlFor={"component-" + item.key}>{item.label}</label>
              <div aria-label={item.label} className="fabrication-component-choices" role="group">{(["pendiente", "incluido", "no_aplica"] as const).map((value) => <button aria-pressed={selected === value} className={selected === value ? "is-selected" : ""} disabled={!canEdit || closed || saving} key={value} onClick={() => setForm((current) => ({ ...current, components: { ...current.components, [item.key]: value } }))} type="button">{value === "pendiente" ? "Pendiente" : value === "incluido" ? "Incluido" : "No aplica"}</button>)}</div>
              {item.key === "focos_laterales" && selected === "incluido" && <label className="fabrication-quantity">Cantidad<input aria-label="Cantidad de focos laterales" disabled={!canEdit || closed || saving} min="1" onChange={(event) => { const value = event.currentTarget.value; setForm((current) => ({ ...current, lateralQuantity: value })); }} step="1" type="number" value={form.lateralQuantity} /></label>}
              {item.key === "focos_laterales" && formErrors.focos_laterales && <small className="field-error">{formErrors.focos_laterales}</small>}
            </div>;
          })}</div>
        </section>)}
        <section className="fabrication-form-section fabrication-text-section"><div className="fabrication-section-title"><h3>Observaciones y especificaciones especiales</h3><span>Opcionales</span></div><label className="fabrication-field"><span>Observaciones</span><textarea disabled={!canEdit || closed || saving} onChange={(event) => { const value = event.currentTarget.value; setForm((current) => ({ ...current, observaciones: value })); }} rows={3} value={form.observaciones} /></label><label className="fabrication-field"><span>Especificaciones especiales</span><textarea disabled={!canEdit || closed || saving} onChange={(event) => { const value = event.currentTarget.value; setForm((current) => ({ ...current, especiales: value })); }} rows={4} value={form.especiales} /></label></section>
      </div>
      <div className="fabrication-editor-footer">
        {!canEdit && <span className="fabrication-permission-note">Tu perfil no tiene permiso para editar borradores.</span>}
        <button className="button-secondary" disabled={!canEdit || !dirty || saving || Object.keys(formErrors).length > 0} onClick={() => void saveDraft()} type="button">{saving ? "Guardando…" : "Guardar borrador"}</button>
        <div className="fabrication-confirm-action"><button className="button-primary" disabled={!canConfirm || saving || !complete || closed || !order.documento_corto_id} onClick={() => void confirmVersion()} title={!order.documento_corto_id ? "Vincula una Hoja de Ingreso antes de confirmar esta versión." : !complete ? "Completa el tipo de carrocería y las dimensiones exteriores." : undefined} type="button">{saving ? "Procesando…" : "Guardar y confirmar versión"}</button>{!order.documento_corto_id && <small>Vincula primero una Hoja de Ingreso para confirmar.</small>}</div>
        {versionFileIds.length > 0 && <span className="fabrication-permission-note">{versionFileIds.length} archivo(s) quedarán vinculados a esta versión.</span>}
      </div>
      {!complete && <p className="fabrication-validation-hint">Para confirmar: selecciona tipo Plataforma y captura largo, ancho y alto con valores mayores que cero. Ningún componente opcional es obligatorio.</p>}
    </section>}

    <section className="panel fabrication-files-panel">
      <div className="fabrication-panel-heading"><div><p className="page-eyebrow">Archivos privados</p><h2>Fotografías y documentos técnicos</h2><p>Adjuntos propios de fabricación; no pertenecen a las evidencias de recepción.</p></div></div>
      {fileNotice && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><span>{fileNotice}</span></div>}
      {fileError && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{fileError}</p></div>}
      {!closed && canEdit && order.documento_corto_id && <div className="fabrication-upload-row">
        <div className="fabrication-upload-file">
          <span id="fabrication-file-picker-label">Agregar archivo</span>
          <input accept="image/jpeg,image/png,image/webp,application/pdf" aria-hidden="true" className="visually-hidden" disabled={!canEdit || fileBusy || !order.documento_corto_id} onChange={(event) => selectEvidenceFile(event.currentTarget.files?.[0] ?? null)} ref={fileInputRef} tabIndex={-1} type="file" />
          <button aria-describedby="fabrication-file-picker-help" aria-label={file ? `Archivo seleccionado: ${file.name}. Activar para reemplazar.` : "Seleccionar o soltar un archivo"} className={`fabrication-dropzone${fileDragActive ? " is-drag-active" : ""}${file ? " has-file" : ""}`} disabled={!canEdit || fileBusy || !order.documento_corto_id} onClick={() => fileInputRef.current?.click()} onDragEnter={(event) => { event.preventDefault(); if (canEdit && !fileBusy && order.documento_corto_id) setFileDragActive(true); }} onDragLeave={(event) => { event.preventDefault(); setFileDragActive(false); }} onDragOver={(event) => { event.preventDefault(); if (canEdit && !fileBusy && order.documento_corto_id) setFileDragActive(true); }} onDrop={(event) => { event.preventDefault(); if (order.documento_corto_id) selectEvidenceFile(event.dataTransfer.files?.[0] ?? null); }} type="button">
            <span className="fabrication-dropzone-icon"><Icon name="arrow-down" size={19} /></span>
            <span className="fabrication-dropzone-copy">{file ? <><strong>{file.name}</strong><small>{formatBytes(file.size)} · Haz clic o suelta otro archivo para reemplazarlo</small></> : <strong>Arrastra un archivo aquí o haz clic para seleccionarlo</strong>}</span>
          </button>
          <small className="fabrication-dropzone-help" id="fabrication-file-picker-help">JPG, PNG, WebP o PDF · Máximo 20 MiB</small>
          {file && <div className="fabrication-selected-file-actions"><button className="button-secondary row-edit-button" disabled={fileBusy} onClick={() => { selectEvidenceFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }} type="button">Quitar archivo</button></div>}
          {selectedFileError && <small className="field-error" role="alert">{selectedFileError}</small>}
        </div>
        <label className="fabrication-filter"><span>Clasificación</span><select disabled={!canEdit || fileBusy || !order.documento_corto_id} onChange={(event) => setFileCategory(event.currentTarget.value as FabricationEvidence["categoria"])} value={fileCategory}><option value="fotografia">Fotografía</option><option value="plano">Plano</option><option value="documento_tecnico">Documento técnico</option></select></label>
        <button className="button-primary" disabled={!canStartFileUpload} onClick={() => void uploadSelected()} title={!order.documento_corto_id ? "Vincula una Hoja de Ingreso antes de cargar archivos." : !canEdit ? "Tu perfil no tiene permiso para cargar archivos." : !file ? "Selecciona un archivo primero." : selectedFileError ?? undefined} type="button">{fileBusy ? "Procesando archivo…" : "Cargar archivo"}</button>
        {pendingUpload && <button className="button-secondary" disabled={fileBusy} onClick={() => void retryUploadConfirmation()} type="button">Reintentar solo confirmación</button>}
      </div>}
      {!closed && (!order.documento_corto_id || !canEdit) && <p className="fabrication-file-blocker">{!order.documento_corto_id ? "La carga estará disponible al vincular la Hoja de Ingreso." : "Tu perfil no tiene permiso para administrar archivos."}</p>}
      {closed && <p className="fabrication-permission-note">La Orden o la Hoja vinculada está finalizada o cancelada; no se admiten nuevas cargas.</p>}
      <div className="fabrication-evidence-list">{evidence.filter((row) => !row.eliminada_en).length === 0 ? <p className="fabrication-empty-inline">No hay archivos activos en esta Orden.</p> : evidence.filter((row) => !row.eliminada_en).map((row) => <article className="fabrication-file-row" key={row.id}>
        {canConfirm && !closed && !row.eliminada_en && <label className="fabrication-file-version-select"><input checked={versionFileIds.includes(row.id)} disabled={saving} onChange={(event) => { const checked = event.currentTarget.checked; setVersionFileIds((current) => updateSelectedId(current, row.id, checked)); }} type="checkbox" /><span>Incluir en versión</span></label>}
        <span className="fabrication-file-icon"><Icon name="file" size={18} /></span><div className="fabrication-file-info"><strong>{row.nombre_archivo}</strong><small>{row.categoria === "fotografia" ? "Fotografía" : row.categoria === "plano" ? "Plano" : "Documento técnico"} · {formatBytes(row.tamano_bytes)} · {dateLabel(row.subida_en)}</small>{row.vinculada_a_version && <span className="fabrication-file-linked">Vinculado a versión confirmada</span>}</div>
        <div className="table-actions"><button className="button-secondary row-edit-button" disabled={!canDownload} onClick={() => void downloadFile(row)} type="button">Descargar</button>{!closed && <button className="button-secondary row-edit-button" disabled={!canEdit || fileBusy || row.vinculada_a_version} onClick={() => void removeFile(row)} title={row.vinculada_a_version ? "El archivo está protegido por una versión confirmada" : "Dar de baja de forma lógica"} type="button">Dar de baja</button>}</div>
      </article>)}</div>
    </section>

    <section className="panel fabrication-history-panel">
      <div className="fabrication-panel-heading"><div><p className="page-eyebrow">Historial de instrucciones</p><h2>Versiones confirmadas</h2><p>Los borradores no cambian este historial. La primera confirmación crea la V1.</p></div><span className="status-pill">{versions.length} {versions.length === 1 ? "versión" : "versiones"}</span></div>
      {!versions.length ? <p className="fabrication-empty-inline fabrication-history-empty">Aún no se ha confirmado una versión.</p> : <ol className="fabrication-version-list">{versions.map((version) => {
        const diff = versionDiffs.find((item) => item.currentVersion === version.numero_version);
        const diffOpen = versionDiffOpen === version.numero_version;
        const specsOpen = versionOpen === version.id;
        const isCurrentVersion = version.numero_version === latestVersionNumber;
        const changeSummary = !diff ? "Comparación no disponible" : diff.isInitial ? "Versión inicial · sin modificaciones anteriores" : diff.previousVersion === null ? "Comparación no disponible" : diff.changes.length ? `${diff.changes.length} ${diff.changes.length === 1 ? "modificación" : "modificaciones"} respecto a V${diff.previousVersion}` : `Sin cambios respecto a V${diff.previousVersion}`;
        return <li className={`fabrication-version-card${isCurrentVersion ? " is-current" : ""}`} key={version.id}>
          <div className="fabrication-version-card-heading">
            <div className="fabrication-version-card-identity"><strong>Versión V{version.numero_version}</strong>{isCurrentVersion && <span className="fabrication-version-current-badge">Vigente</span>}<small>Confirmada {dateLabel(version.creada_en)}</small></div>
            <span className="fabrication-version-responsible">Confirmada por: {version.creada_por_nombre?.trim() || "Usuario responsable no disponible"}</span>
          </div>
          <div className="fabrication-version-priority-diff">
            <div><strong>{changeSummary}</strong>{diff?.isInitial && <small>Esta es la primera versión confirmada.</small>}</div>
            {diff && diff.previousVersion !== null && <button aria-expanded={diffOpen} className="button-secondary row-edit-button" onClick={() => setVersionDiffOpen((current) => current === version.numero_version ? null : version.numero_version)} type="button">{diffOpen ? "Ocultar cambios" : `Comparar con V${diff.previousVersion}`}</button>}
          </div>
          {!diff?.isInitial && diff?.previousVersion === null && <p className="fabrication-empty-inline">No hay una versión confirmada anterior disponible. No se usan borradores como referencia.</p>}
          {diffOpen && diff && <div aria-label={`Cambios de V${diff.currentVersion} frente a V${diff.previousVersion}`} className="fabrication-version-diff-body">
            {!diff.changes.length ? <p className="fabrication-empty-inline">Sin cambios respecto a la versión anterior.</p> : <div className="fabrication-version-diff-list">{diff.changes.map((change) => <article className={`fabrication-version-change is-${change.kind}`} key={change.key}>
              <div className="fabrication-version-change-title"><span className="fabrication-version-change-badge">{change.kind === "added" ? "Agregado" : change.kind === "removed" ? "Retirado" : "Modificado"}</span><strong>{change.label}</strong><small>{change.section}</small></div>
              <div className="fabrication-version-change-value"><small>Anterior · V{diff.previousVersion}</small><span>{change.previousValue}</span></div>
              <div className="fabrication-version-change-value"><small>Nuevo · V{diff.currentVersion}</small><span>{change.currentValue}</span></div>
            </article>)}</div>}
          </div>}
          <button aria-expanded={specsOpen} className="fabrication-version-spec-toggle" onClick={() => setVersionOpen((current) => current === version.id ? null : version.id)} type="button">{specsOpen ? "Ocultar especificaciones" : "Consultar especificaciones completas"}<span>{specsOpen ? "−" : "+"}</span></button>
          {specsOpen && <HistoricalVersionSpecifications version={version} />}
        </li>;
      })}</ol>}
    </section>

    <div className="fabrication-lifecycle-actions">
      {order.estado === "en_construccion" && !order.cancelado_en && <div className="fabrication-action-stack"><button className="button-primary" disabled={!canFinalize || !order.ultima_version || saving || !order.documento_corto_id} onClick={() => void finalizeOrder()} title={!order.documento_corto_id ? "Vincula una Hoja de Ingreso antes de finalizar" : !order.ultima_version ? "Confirma una versión antes de terminar fabricación" : undefined} type="button">Finalizar fabricación</button>{!order.documento_corto_id && <small>No se puede finalizar porque la Hoja de Ingreso aún está pendiente.</small>}</div>}
      {order.estado === "en_construccion" && !order.cancelado_en && !cancelOpen && <button className="button-secondary" disabled={!canCancel || saving} onClick={() => setCancelOpen(true)} type="button">Cancelar Orden</button>}
      {cancelOpen && <div className="fabrication-cancel-form"><label className="fabrication-field"><span>Motivo de cancelación <b>Obligatorio</b></span><textarea maxLength={1000} onChange={(event) => setCancelReason(event.currentTarget.value)} rows={3} value={cancelReason} /></label><button className="button-secondary" disabled={saving} onClick={() => { setCancelOpen(false); setCancelReason(""); }} type="button">Volver</button><button className="button-primary" disabled={saving || !cancelReason.trim() || !canCancel} onClick={() => void cancelOrder()} type="button">{saving ? "Procesando…" : "Confirmar cancelación"}</button></div>}
      {!canFinalize && !closed && <span className="fabrication-permission-note">Sin permiso para finalizar fabricación.</span>}
    </div>
    </div>
    {printVersion && <FabricationPrintView version={printVersion} />}
  </>;
}
