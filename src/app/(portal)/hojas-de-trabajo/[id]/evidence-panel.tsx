"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { usePortalAuth } from "@/components/portal-auth";
import { Icon } from "@/components/icon";
import { ApiError, confirmEvidenceUpload, getEvidenciasHoja, requestEvidenceDownload, requestEvidenceUpload, type EvidenciaHoja, type SolicitudCargaEvidencia } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { createEvidenceOperationGuard, EvidenceUploadFailure, extractEvidenceUploadPath, formatEvidenceSize, isEvidenceEditable, runEvidenceUploadFlow, validateEvidenceUploadFile, type EvidenceUploadStage } from "@/lib/evidencias";

const bucket = "ca-portal-evidencias";

async function currentAccessToken(): Promise<string> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new ApiError("No está configurada la autenticación.", 0);
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new ApiError("No se pudo recuperar la sesión.", 0);
  if (!data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return data.session.access_token;
}

function safeEvidenceError(error: unknown): string {
  const status = error instanceof ApiError || error instanceof EvidenceUploadFailure ? error.status : undefined;
  if (status === 401) return "La sesión venció. Inicia sesión nuevamente.";
  if (status === 403) return "Tu perfil no tiene permiso para esta operación.";
  if (status === 404) return "La hoja o el archivo ya no está disponible.";
  if (status === 409) return "La hoja está finalizada o el archivo no coincide con la solicitud.";
  if (status === 413) return "El archivo excede el tamaño máximo permitido por el servidor.";
  if (status === 415) return "El servidor rechazó el formato o el contenido real del archivo.";
  if (error instanceof EvidenceUploadFailure) return error.message;
  if (error instanceof ApiError && error.status === 0) return "No se pudo conectar con el servicio. Revisa tu conexión.";
  return "No se pudo completar la operación. Inténtalo de nuevo o actualiza la lista antes de repetirla.";
}

async function privateEvidenceBlob(documentId: string, evidenceId: string): Promise<Blob> {
  const accessToken = await currentAccessToken();
  const downloadUrl = await requestEvidenceDownload({ accessToken, documentoId: documentId, evidenciaId: evidenceId });
  let response: Response;
  try { response = await fetch(downloadUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }); }
  catch { throw new ApiError("No se pudo descargar el archivo privado.", 0); }
  if (!response.ok) throw new ApiError("No se pudo descargar el archivo privado.", response.status);
  return response.blob();
}

function EvidencePhoto({ file, onLoad, onOpen }: { file: EvidenciaHoja; onLoad: (file: EvidenciaHoja) => Promise<string>; onOpen: (url: string, name: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const previewRef = useRef("");
  const mountedRef = useRef(true);
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (previewRef.current || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true); setFailed(false);
    try {
      const url = await onLoad(file);
      if (mountedRef.current) { previewRef.current = url; setPreview(url); }
      else URL.revokeObjectURL(url);
    } catch { if (mountedRef.current) setFailed(true); }
    finally { loadingRef.current = false; if (mountedRef.current) setLoading(false); }
  }, [file, onLoad]);

  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    if (typeof IntersectionObserver === "undefined") {
      const frame = window.requestAnimationFrame(() => void load());
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); void load(); }
    }, { rootMargin: "160px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [load]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  return <div className="evidence-photo-card" ref={host}>
    {preview ? <button aria-label={`Ampliar ${file.nombre_archivo}`} className="evidence-photo-preview" onClick={() => onOpen(preview, file.nombre_archivo)} type="button"><Image alt={file.nombre_archivo} fill loading="lazy" sizes="160px" src={preview} unoptimized /></button> : <button className="evidence-photo-placeholder" disabled={loading} onClick={() => void load()} type="button"><Icon name="file" size={22} /><span>{loading ? "Cargando vista…" : failed ? "Reintentar vista" : "Cargar vista"}</span></button>}
    <strong title={file.nombre_archivo}>{file.nombre_archivo}</strong><small>{formatEvidenceSize(file.tamano_bytes)} · {new Date(file.subida_en).toLocaleDateString("es-MX")}</small>
    <button className="button-secondary evidence-action" onClick={() => {
      if (preview) { onOpen(preview, file.nombre_archivo); return; }
      void load().then(() => { if (previewRef.current) onOpen(previewRef.current, file.nombre_archivo); });
    }} type="button">Ampliar</button>
  </div>;
}

export function EvidencePanel({ documentoId, initialEvidence, canEdit, closed, onChanged }: { documentoId: string; initialEvidence: EvidenciaHoja[]; canEdit: boolean; closed: boolean; onChanged: () => void }) {
  const router = useRouter();
  const { signOut } = usePortalAuth();
  const [evidence, setEvidence] = useState(initialEvidence);
  const [file, setFile] = useState<File | null>(null);
  const [selectedPreview, setSelectedPreview] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<EvidenceUploadStage | null>(null);
  const [uploadUncertain, setUploadUncertain] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const pendingConfirm = useRef<SolicitudCargaEvidencia | null>(null);
  const inFlight = useRef(createEvidenceOperationGuard());
  const editable = isEvidenceEditable(canEdit, closed);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const accessToken = await currentAccessToken();
    const rows = await getEvidenciasHoja({ accessToken, documentoId, signal });
    setEvidence(rows);
    return rows;
  }, [documentoId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void refresh(controller.signal).catch(async (cause) => {
      if (!active || controller.signal.aborted) return;
      setError(safeEvidenceError(cause));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [initialEvidence, refresh, router, signOut]);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) { setSelectedPreview(""); return; }
    const url = URL.createObjectURL(file);
    setSelectedPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setLightbox(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const getPreviewUrl = useCallback(async (row: EvidenciaHoja) => URL.createObjectURL(await privateEvidenceBlob(documentoId, row.evidencia_id)), [documentoId]);

  async function reloadList() {
    setLoading(true); setError("");
    try { await refresh(); setNotice("Lista de archivos actualizada."); }
    catch (cause) { setError(safeEvidenceError(cause)); if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); } }
    finally { setLoading(false); }
  }

  async function uploadSelected() {
    if (!editable || !file || uploading) return;
    const invalid = validateEvidenceUploadFile(file);
    if (invalid) { setError(invalid); return; }
    if (!inFlight.current.acquire()) return;
    setUploading(true); setError(""); setNotice("");
    try {
      const accessToken = await currentAccessToken();
      const result = await runEvidenceUploadFlow(file, {
        request: (selected, category) => requestEvidenceUpload({ accessToken, documentoId, payload: { categoria: category, nombre_archivo: selected.name, tipo_contenido: selected.type } }),
        async upload(request, selected) {
          const supabase = getSupabaseBrowserClient();
          const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
          if (!supabase || !supabaseUrl) throw new Error("storage_not_configured");
          const path = extractEvidenceUploadPath(request.upload_url, supabaseUrl, bucket);
          const { error: storageError } = await supabase.storage.from(bucket).uploadToSignedUrl(path, request.token, selected, { contentType: selected.type, upsert: false });
          if (storageError) throw new Error("storage_upload_failed");
        },
        confirm: (request) => confirmEvidenceUpload({ accessToken, documentoId, evidenciaId: request.evidencia_id, uploadTicket: request.upload_ticket }),
      }, setUploadStage);
      pendingConfirm.current = null;
      setFile(null);
      onChanged();
      try { await refresh(); setNotice(`Archivo confirmado: ${result.confirmation.nombre_archivo}.`); }
      catch (cause) {
        setNotice(`Archivo confirmado (${result.confirmation.nombre_archivo}), pero no se actualizó el listado. Usa Actualizar; no repitas la carga.`);
        if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
      }
    } catch (cause) {
      if (cause instanceof EvidenceUploadFailure) {
        if (cause.stage === "confirm" && cause.request) {
          pendingConfirm.current = cause.request;
          try {
            const latest = await refresh();
            if (latest.some((row) => row.evidencia_id === cause.request?.evidencia_id)) {
              pendingConfirm.current = null; setFile(null); onChanged(); setNotice("La confirmación ya aparece en la lista. No se repetirá la carga."); return;
            }
          } catch { /* Se conserva la opción de reintentar solo la confirmación. */ }
          setError(`${safeEvidenceError(cause)} El objeto puede existir en Storage. Puedes reintentar solo la confirmación; no se volverá a subir.`);
        } else if (cause.objectMayExist) {
          setUploadUncertain(true);
          setError(`${safeEvidenceError(cause)} La carga pudo dejar un objeto pendiente sin registro; actualiza la lista o consulta soporte. No se borrará automáticamente.`);
        } else setError(safeEvidenceError(cause));
      } else setError(safeEvidenceError(cause));
      if ((cause instanceof ApiError && cause.status === 401) || (cause instanceof EvidenceUploadFailure && cause.status === 401)) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.release(); setUploading(false); setUploadStage(null); }
  }

  async function retryConfirmation() {
    const request = pendingConfirm.current;
    if (!request || uploading || !inFlight.current.acquire()) return;
    setUploading(true); setError(""); setNotice("");
    try {
      const accessToken = await currentAccessToken();
      const confirmed = await confirmEvidenceUpload({ accessToken, documentoId, evidenciaId: request.evidencia_id, uploadTicket: request.upload_ticket });
      pendingConfirm.current = null; setFile(null); await refresh(); onChanged(); setNotice(`Archivo confirmado: ${confirmed.nombre_archivo}.`);
    } catch (cause) {
        setError(`${safeEvidenceError(cause)} Se reintentó únicamente la confirmación; el archivo no se volvió a subir.`);
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { inFlight.current.release(); setUploading(false); setUploadStage(null); }
  }

  async function download(row: EvidenciaHoja) {
    setError(""); setNotice("");
    try {
      const blob = await privateEvidenceBlob(documentoId, row.evidencia_id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = row.nombre_archivo; anchor.rel = "noopener"; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      setError(safeEvidenceError(cause));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    }
  }

  const photos = evidence.filter((row) => row.categoria === "fotografia");
  const documents = evidence.filter((row) => row.categoria === "documento");
  const signatures = evidence.filter((row) => row.categoria === "firma");

  return <article aria-labelledby="evidence-title" className="panel hoja-physical-panel evidence-panel">
    <div className="panel-header"><div><p className="page-eyebrow">Archivos privados</p><h2 id="evidence-title">Fotografías y documentos</h2><p>Los archivos se cargan y descargan mediante autorizaciones temporales.</p></div><span className="status-pill">{evidence.length}</span></div>
    <div className="evidence-panel-body">
      {editable && <div className="evidence-upload-box">
        <div className="evidence-upload-actions"><label className="button-secondary evidence-file-picker" htmlFor={`evidence-file-${documentoId}`}><Icon name="plus" size={16} />Agregar archivo</label><input accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf" className="visually-hidden" disabled={uploading} id={`evidence-file-${documentoId}`} onChange={(event) => { const selected = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; setError(""); setNotice(""); if (selected) { const invalid = validateEvidenceUploadFile(selected); if (invalid) { setFile(null); setError(invalid); return; } setFile(selected); } }} type="file" />
          <button className="button-primary" disabled={!file || uploading || Boolean(pendingConfirm.current) || uploadUncertain} onClick={() => void uploadSelected()} type="button">{uploading ? uploadStage === "request" ? "Solicitando autorización…" : uploadStage === "upload" ? "Cargando archivo…" : "Confirmando evidencia…" : "Confirmar carga"}</button>
        </div>
        {file && <div className="evidence-selected-file">{selectedPreview ? <Image alt="Vista previa local" height={42} src={selectedPreview} unoptimized width={56} /> : <Icon name="file" size={22} />}<div><strong>{file.name}</strong><small>{file.type === "application/pdf" ? "PDF" : "Fotografía"} · {formatEvidenceSize(file.size)} · el servidor validará contenido y límite configurado</small></div><button aria-label="Quitar archivo seleccionado" className="evidence-remove-selection" disabled={uploading} onClick={() => setFile(null)} type="button">×</button></div>}
        {pendingConfirm.current && <button className="button-secondary evidence-retry-confirm" disabled={uploading} onClick={() => void retryConfirmation()} type="button">{uploading ? "Confirmando…" : "Reintentar solo la confirmación"}</button>}
        {uploadUncertain && <p className="evidence-upload-warning">No se habilita otra carga en esta pantalla porque la transferencia anterior pudo dejar un objeto incompleto. La baja o limpieza debe revisarse según el procedimiento de Storage.</p>}
      </div>}
      {error && <div className="form-error-banner" role="alert"><Icon name="info" size={16} /><p>{error}</p></div>}
      {notice && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><p>{notice}</p></div>}
      <div className="evidence-list-heading"><h3>Archivos registrados</h3><button className="button-secondary evidence-refresh" disabled={loading || uploading} onClick={() => void reloadList()} type="button">{loading ? "Actualizando…" : "Actualizar"}</button></div>
      {loading && !evidence.length ? <p className="hoja-muted-line">Consultando archivos privados…</p> : !evidence.length ? <div className="hoja-empty-notice"><Icon name="info" size={18} /><div><strong>Sin fotografías ni documentos</strong><p>{editable ? "Agrega una fotografía JPG, PNG o WebP, o un documento PDF." : "No hay archivos registrados en esta hoja."}</p></div></div> : <>
        {photos.length > 0 && <section className="evidence-group" aria-labelledby="evidence-photos-title"><h3 id="evidence-photos-title">Fotografías <span>{photos.length}</span></h3><div className="evidence-photo-grid">{photos.map((row) => <EvidencePhoto file={row} key={row.evidencia_id} onLoad={getPreviewUrl} onOpen={(url, name) => setLightbox({ url, name })} />)}</div></section>}
        {documents.length > 0 && <section className="evidence-group" aria-labelledby="evidence-documents-title"><h3 id="evidence-documents-title">Documentos <span>{documents.length}</span></h3><ul className="evidence-document-list">{documents.map((row) => <li key={row.evidencia_id}><span className="evidence-pdf-icon"><Icon name="file" size={19} /></span><span className="evidence-document-info"><strong title={row.nombre_archivo}>{row.nombre_archivo}</strong><small>PDF · {formatEvidenceSize(row.tamano_bytes)} · {new Date(row.subida_en).toLocaleString("es-MX")}</small></span><button className="button-secondary evidence-action" disabled={uploading} onClick={() => void download(row)} type="button">Descargar</button></li>)}</ul></section>}
        {signatures.length > 0 && <section className="evidence-group" aria-labelledby="evidence-signatures-title"><h3 id="evidence-signatures-title">Firmas existentes <span>{signatures.length}</span></h3><ul className="evidence-document-list">{signatures.map((row) => <li key={row.evidencia_id}><span className="evidence-pdf-icon"><Icon name="file" size={19} /></span><span className="evidence-document-info"><strong title={row.nombre_archivo}>{row.nombre_archivo}</strong><small>Firma vinculada · {formatEvidenceSize(row.tamano_bytes)} · {new Date(row.subida_en).toLocaleString("es-MX")}</small></span><button className="button-secondary evidence-action" disabled={uploading} onClick={() => void download(row)} type="button">Descargar</button></li>)}</ul><small className="hoja-private-note">Las firmas existentes se conservan. La captura y baja lógica no se habilitan en esta etapa.</small></section>}
      </>}
    </div>
    {lightbox && <div className="evidence-lightbox" onClick={() => setLightbox(null)} role="presentation"><div aria-label={`Vista ampliada: ${lightbox.name}`} aria-modal="true" className="evidence-lightbox-content" onClick={(event) => event.stopPropagation()} role="dialog"><button aria-label="Cerrar vista ampliada" className="evidence-lightbox-close" onClick={() => setLightbox(null)} type="button">×</button><Image alt={lightbox.name} height={1200} sizes="90vw" src={lightbox.url} unoptimized width={1600} /><p>{lightbox.name}</p></div></div>}
    <small className="hoja-private-note">No se guardan enlaces permanentes ni se habilita eliminar. El backend valida permisos, relación con la hoja, tamaño y contenido real.</small>
  </article>;
}
