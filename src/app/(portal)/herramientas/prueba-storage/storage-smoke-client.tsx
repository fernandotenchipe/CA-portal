"use client";

import { useRef, useState } from "react";
import { createCliente, createDocumentoCorto, createUnidad, verifyAccessToken, type AuthProfile } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  createStorageSmokeRunGuard,
  extractStorageSmokeDownloadPath,
  extractStorageSmokeUploadPath,
  getStorageSmokePermissionError,
  isStorageSmokeLocalHost,
  normalizeStorageSmokeSize,
  runStorageSmoke,
  resumeStorageSmokeFromMetadata,
  STORAGE_SMOKE_BUCKET,
  STORAGE_SMOKE_CANDIDATES,
  STORAGE_SMOKE_CONFIRMATION,
  STORAGE_SMOKE_FILE_NAME,
  STORAGE_SMOKE_PNG_BASE64,
  STORAGE_SMOKE_STAGES,
  StorageSmokeConflict,
  StorageSmokeFailure,
  validateExistingStorageSmokeRecords,
  type StorageSmokeStageId,
  type StorageSmokeStageStatus,
  type StorageSmokeUploadRequest,
  type StorageSmokeResumeTarget,
} from "@/lib/storage-smoke";

type ApiPage<T> = { data: T[]; total: number };
type CandidateStatus = { client: boolean; unit: boolean; document: boolean; checkedAt: string };
type StepResults = Partial<Record<StorageSmokeStageId, StorageSmokeStageStatus>>;
type TestIds = { clientId?: string; unitId?: string; documentId?: string; evidenceId?: string; fileId?: string };

function safeFailureMessage(error: unknown): string {
  if (error instanceof Error && error.message === "session_missing") return "No hay una sesión activa. Inicia sesión en CA-portal y vuelve a comprobar.";
  if (error instanceof Error && error.message === "local_only") return "Esta herramienta solo funciona desde localhost en desarrollo local.";
  if (error instanceof Error && error.message.startsWith("http_401")) return "La sesión venció o no es válida. Vuelve a iniciar sesión.";
  if (error instanceof Error && error.message.startsWith("http_403")) return "El perfil activo no cuenta con los permisos requeridos.";
  if (error instanceof Error && error.message === "auth_unavailable") return "No se pudo validar el perfil con el backend.";
  return "No se pudo completar la comprobación. No se muestran detalles técnicos ni credenciales.";
}

async function apiJson<T>(path: string, accessToken: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/backend-api${path}`, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: { Authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("backend_unavailable");
  }
  if (!response.ok) throw new Error(`http_${response.status}`);
  try { return await response.json() as T; }
  catch { throw new Error("invalid_response"); }
}

async function getFreshAuth(): Promise<{ accessToken: string; profile: AuthProfile }> {
  if (!isStorageSmokeLocalHost(window.location.hostname)) throw new Error("local_only");
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new Error("auth_unavailable");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("session_missing");
  const profile = await verifyAccessToken(data.session.access_token);
  const permissionError = getStorageSmokePermissionError({ roleCode: profile.rol.codigo, permissions: profile.permisos });
  if (permissionError) throw new Error("missing_smoke_permissions");
  return { accessToken: data.session.access_token, profile };
}

async function listAll<T>(path: string, accessToken: string): Promise<T[]> {
  const items: T[] = [];
  let total = Number.POSITIVE_INFINITY;
  while (items.length < total) {
    const params = new URLSearchParams({ limit: "100", offset: String(items.length) });
    const separator = path.includes("?") ? "&" : "?";
    const page = await apiJson<ApiPage<T>>(`${path}${separator}${params}`, accessToken);
    if (!Array.isArray(page.data) || !Number.isInteger(page.total)) throw new Error("invalid_response");
    total = page.total;
    if (!page.data.length) break;
    items.push(...page.data);
  }
  return items;
}

async function checkCandidates(accessToken: string): Promise<{ conflicts: string[]; status: CandidateStatus }> {
  const [clients, units, documents] = await Promise.all([
    listAll<{ nombre: string }>(`/clientes?q=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.clientName)}`, accessToken),
    listAll<{ numero_serie: string }>(`/unidades?numero_serie=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.unitSerial)}`, accessToken),
    listAll<{ folio_fisico: string; folio_fisico_normalizado: string }>(`/documentos-cortos?folio_fisico=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.documentFolio)}`, accessToken),
  ]);
  const clientExists = clients.some((client) => client.nombre === STORAGE_SMOKE_CANDIDATES.clientName);
  const unitExists = units.some((unit) => unit.numero_serie.toUpperCase() === STORAGE_SMOKE_CANDIDATES.unitSerial);
  const normalizedFolio = STORAGE_SMOKE_CANDIDATES.documentFolio.replace(/\s+/g, "").toUpperCase();
  const documentExists = documents.some((document) => document.folio_fisico_normalizado === normalizedFolio || document.folio_fisico.replace(/\s+/g, "").toUpperCase() === normalizedFolio);
  const conflicts = [clientExists && "cliente", unitExists && "unidad", documentExists && "folio/hoja"].filter((value): value is string => Boolean(value));
  return { conflicts, status: { client: clientExists, unit: unitExists, document: documentExists, checkedAt: new Date().toISOString() } };
}

async function verifyExistingSmokeTarget(accessToken: string): Promise<StorageSmokeResumeTarget> {
  const [clients, units, documents] = await Promise.all([
    listAll<{ id: string; nombre: string }>(`/clientes?q=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.clientName)}`, accessToken),
    listAll<{ id: string; cliente_id: string; numero_serie: string }>(`/unidades?numero_serie=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.unitSerial)}`, accessToken),
    listAll<{ id: string; folio_fisico: string; folio_fisico_normalizado: string; unidad_id: string; cliente_id: string; estado_trabajo: string; cancelado_en: string | null }>(`/documentos-cortos?folio_fisico=${encodeURIComponent(STORAGE_SMOKE_CANDIDATES.documentFolio)}`, accessToken),
  ]);
  const normalizedFolio = STORAGE_SMOKE_CANDIDATES.documentFolio.replace(/\s+/g, "").toUpperCase();
  const targetDocuments = documents.filter((item) => item.folio_fisico_normalizado === normalizedFolio || item.folio_fisico.replace(/\s+/g, "").toUpperCase() === normalizedFolio);
  if (targetDocuments.length !== 1) throw new Error("target_records_ambiguous");
  const response = await apiJson<{ data: Array<{ evidencia_id: string; archivo_id: string; categoria: string; nombre_archivo: string; tipo_contenido: string; tamano_bytes: number | string | null; sha256: string }> }>(`/documentos-cortos/${encodeURIComponent(targetDocuments[0].id)}/evidencias`, accessToken);
  return validateExistingStorageSmokeRecords({ clients, units, documents, evidences: response.data });
}

function makeSyntheticPng(): Blob {
  const binary = atob(STORAGE_SMOKE_PNG_BASE64);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes.buffer], { type: "image/png" });
}

async function fetchPrivateDownload(url: string): Promise<{ size: number; sha256: string }> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    throw new Error("download_failed");
  }
  if (!response.ok) throw new Error("download_failed");
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
  return { size: bytes.byteLength, sha256 };
}

async function isPubliclyAccessible(documentId: string, evidenceId: string, upload: StorageSmokeUploadRequest): Promise<boolean> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) throw new Error("storage_unavailable");
  const path = extractStorageSmokeUploadPath(upload.uploadUrl, base);
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const publicUrl = new URL(`/storage/v1/object/public/${STORAGE_SMOKE_BUCKET}/${encodedPath}`, new URL(base).origin);
  void documentId;
  void evidenceId;
  let response: Response;
  try {
    response = await fetch(publicUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    throw new Error("privacy_check_failed");
  }
  if (response.ok) return true;
  if ([400, 401, 403, 404].includes(response.status)) return false;
  throw new Error("privacy_check_failed");
}

async function isPublicStoragePathAccessible(path: string): Promise<boolean> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) throw new Error("storage_unavailable");
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const publicUrl = new URL(`/storage/v1/object/public/${STORAGE_SMOKE_BUCKET}/${encodedPath}`, new URL(base).origin);
  let response: Response;
  try {
    response = await fetch(publicUrl, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    throw new Error("privacy_check_failed");
  }
  if (response.ok) return true;
  if ([400, 401, 403, 404].includes(response.status)) return false;
  throw new Error("privacy_check_failed");
}

export function StorageSmokeClient() {
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [preflight, setPreflight] = useState<CandidateStatus | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState("");
  const [checking, setChecking] = useState(false);
  const [running, setRunning] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [steps, setSteps] = useState<StepResults>({});
  const [ids, setIds] = useState<TestIds>({});
  const [result, setResult] = useState<{ size: number; sha256: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resumeTarget, setResumeTarget] = useState<StorageSmokeResumeTarget | null>(null);
  const [resumeConfirmation, setResumeConfirmation] = useState("");
  const runGuard = useRef(createStorageSmokeRunGuard());
  const permissionError = profile ? getStorageSmokePermissionError({ roleCode: profile.rol.codigo, permissions: profile.permisos }) : null;
  const preflightClear = Boolean(preflight && !preflight.client && !preflight.unit && !preflight.document && conflicts.length === 0);
  const canStart = preflightClear && confirmation === STORAGE_SMOKE_CONFIRMATION && !running && !attempted && !permissionError;

  async function verifyAndPreflight() {
    if (checking || running) return;
    setChecking(true);
    setMessage(null);
    setPreflight(null);
    setConflicts([]);
    try {
      const auth = await getFreshAuth();
      setProfile(auth.profile);
      const checked = await checkCandidates(auth.accessToken);
      setPreflight(checked.status);
      setConflicts(checked.conflicts);
      setMessage(checked.conflicts.length ? "Hay identificadores ocupados. La página no permitirá crear ningún registro." : "Sesión y permisos confirmados; los identificadores están libres en este preflight.");
    } catch (error) {
      setMessage(error instanceof Error && error.message === "missing_smoke_permissions" ? "La cuenta no tiene el rol o todos los permisos necesarios para esta prueba." : safeFailureMessage(error));
    } finally {
      setChecking(false);
    }
  }

  async function verifyResumeTarget() {
    if (checking || running) return;
    setChecking(true);
    setResumeTarget(null);
    setResumeConfirmation("");
    setMessage(null);
    try {
      const auth = await getFreshAuth();
      setProfile(auth.profile);
      const target = await verifyExistingSmokeTarget(auth.accessToken);
      setResumeTarget(target);
      setMessage("Los registros, relaciones y metadatos existentes coinciden. La reanudación consultará metadatos, descarga y privacidad; no creará ni cargará nada.");
    } catch {
      setMessage("No se pudo verificar una única cadena de registros y evidencia sintética vinculada. No se reanudó ninguna operación.");
    } finally {
      setChecking(false);
    }
  }

  async function resumeTest() {
    if (!resumeTarget || resumeConfirmation !== "REANUDAR DESDE METADATOS" || running || !runGuard.current.tryStart()) return;
    setRunning(true);
    setMessage(null);
    setSteps({});
    setIds({ ...resumeTarget });
    setResult(null);
    try {
      const auth = await getFreshAuth();
      setProfile(auth.profile);
      const verifiedTarget = await verifyExistingSmokeTarget(auth.accessToken);
      if (JSON.stringify(verifiedTarget) !== JSON.stringify(resumeTarget)) throw new Error("target_changed");
      const outcome = await resumeStorageSmokeFromMetadata(true, {
        async verifyOwnership() { return verifiedTarget; },
        async getMetadata(documentId, evidenceId) {
          const response = await apiJson<{ data: Array<{ evidencia_id: string; archivo_id: string; categoria: string; tipo_contenido: string; tamano_bytes: number | string | null; sha256: string }> }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias`, auth.accessToken);
          const row = response.data.find((entry) => entry.evidencia_id === evidenceId);
          return row ? { evidenceId: row.evidencia_id, fileId: row.archivo_id, category: row.categoria, contentType: row.tipo_contenido, size: normalizeStorageSmokeSize(row.tamano_bytes), sha256: row.sha256 } : null;
        },
        async requestDownload(documentId, evidenceId) {
          const response = await apiJson<{ data: { download_url: string } }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias/${encodeURIComponent(evidenceId)}/descarga`, auth.accessToken, "POST");
          return response.data.download_url;
        },
        download: fetchPrivateDownload,
        async isPubliclyAccessible(_documentId, _evidenceId, downloadUrl) {
          const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
          if (!base) throw new Error("storage_unavailable");
          return isPublicStoragePathAccessible(extractStorageSmokeDownloadPath(downloadUrl, base));
        },
      }, (stage, status) => setSteps((current) => ({ ...current, [stage]: status })));
      setIds(outcome.ids);
      setResult({ size: outcome.size, sha256: outcome.sha256 });
      setMessage("Reanudación completada: se verificaron metadatos, descarga, SHA-256 y acceso privado sobre los registros existentes; no se crearon registros ni se subió o confirmó otro archivo.");
    } catch (error) {
      if (error instanceof StorageSmokeFailure) {
        setIds(error.ids);
        setMessage(`${error.message} No se realizaron escrituras durante la reanudación.`);
      } else {
        setMessage("No se pudo reanudar la comprobación. No se realizaron escrituras.");
      }
    } finally {
      runGuard.current.finish();
      setRunning(false);
    }
  }

  async function startTest() {
    if (!canStart || !runGuard.current.tryStart()) return;
    setRunning(true);
    setAttempted(true);
    setMessage(null);
    setSteps({});
    setIds({});
    setResult(null);
    try {
      const auth = await getFreshAuth();
      setProfile(auth.profile);
      const outcome = await runStorageSmoke(true, {
        preflight: async () => {
          const checked = await checkCandidates(auth.accessToken);
          setPreflight(checked.status);
          setConflicts(checked.conflicts);
          return { conflicts: checked.conflicts };
        },
        createClient: async () => createCliente({ accessToken: auth.accessToken, payload: {
          nombre: STORAGE_SMOKE_CANDIDATES.clientName,
          razon_social: null,
          rfc: null,
          correo: null,
          telefono: null,
          activo: true,
        } }),
        createUnit: async (clientId) => createUnidad({ accessToken: auth.accessToken, payload: {
          cliente_id: clientId,
          numero_serie: STORAGE_SMOKE_CANDIDATES.unitSerial,
          numero_serie_confirmacion: STORAGE_SMOKE_CANDIDATES.unitSerial,
          marca: "Prueba sintética",
          modelo: "Storage 1x1",
          anio: 2026,
          placas: null,
          activo: true,
        } }),
        createDocument: async (clientId, unitId) => createDocumentoCorto({ accessToken: auth.accessToken, payload: {
          folio_fisico: STORAGE_SMOKE_CANDIDATES.documentFolio,
          unidad_id: unitId,
          cliente_id: clientId,
          observaciones: "Registro sintético para prueba de Storage privada.",
          fecha_documento: "2026-12-01",
        } }),
        createPng: async () => makeSyntheticPng(),
        requestUpload: async (documentId) => {
          const response = await apiJson<{ data: { evidencia_id: string; upload_url: string; token: string; upload_ticket: string } }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias/cargas`, auth.accessToken, "POST", {
            categoria: "fotografia", nombre_archivo: STORAGE_SMOKE_FILE_NAME, tipo_contenido: "image/png",
          });
          return { evidenceId: response.data.evidencia_id, uploadUrl: response.data.upload_url, storageToken: response.data.token, uploadTicket: response.data.upload_ticket };
        },
        upload: async (upload, file) => {
          const supabase = getSupabaseBrowserClient();
          const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
          if (!supabase || !base) throw new Error("storage_unavailable");
          const uploadPath = extractStorageSmokeUploadPath(upload.uploadUrl, base);
          const { error } = await supabase.storage.from(STORAGE_SMOKE_BUCKET).uploadToSignedUrl(uploadPath, upload.storageToken, file, { contentType: "image/png" });
          if (error) throw new Error("upload_failed");
        },
        confirm: async (documentId, upload) => {
          const response = await apiJson<{ data: { archivo_id: string; tamano_bytes: number; sha256: string } }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias/${encodeURIComponent(upload.evidenceId)}/confirmar`, auth.accessToken, "POST", { upload_ticket: upload.uploadTicket });
          return { fileId: response.data.archivo_id, size: response.data.tamano_bytes, sha256: response.data.sha256 };
        },
        getMetadata: async (documentId, evidenceId) => {
          const response = await apiJson<{ data: Array<{ evidencia_id: string; archivo_id: string; categoria: string; tipo_contenido: string; tamano_bytes: number | string | null; sha256: string }> }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias`, auth.accessToken);
          const row = response.data.find((entry) => entry.evidencia_id === evidenceId);
          return row ? { evidenceId: row.evidencia_id, fileId: row.archivo_id, category: row.categoria, contentType: row.tipo_contenido, size: normalizeStorageSmokeSize(row.tamano_bytes), sha256: row.sha256 } : null;
        },
        requestDownload: async (documentId, evidenceId) => {
          const response = await apiJson<{ data: { download_url: string } }>(`/documentos-cortos/${encodeURIComponent(documentId)}/evidencias/${encodeURIComponent(evidenceId)}/descarga`, auth.accessToken, "POST");
          return response.data.download_url;
        },
        download: fetchPrivateDownload,
        isPubliclyAccessible: async (documentId, evidenceId, upload) => isPubliclyAccessible(documentId, evidenceId, upload),
      }, (stage, status) => setSteps((current) => ({ ...current, [stage]: status })));
      setIds(outcome.ids);
      setResult({ size: outcome.size, sha256: outcome.sha256 });
      setMessage("Prueba completada: la descarga coincide y la ruta pública no entregó el archivo.");
    } catch (error) {
      if (error instanceof StorageSmokeConflict) {
        setConflicts(error.conflicts);
        setMessage("El preflight inmediato encontró un identificador ocupado. No se hicieron nuevas escrituras.");
      } else if (error instanceof StorageSmokeFailure) {
        setIds(error.ids);
        const mayRemain = error.mayHaveWritten || Boolean(error.ids.clientId || error.ids.unitId || error.ids.documentId || error.ids.evidenceId);
        setMessage(`${error.message}${mayRemain ? " Puede haber datos u objeto parcial en Supabase; no vuelvas a ejecutar ni se borrará automáticamente." : " No se completó ninguna escritura."}`);
      } else {
        setMessage(safeFailureMessage(error));
      }
    } finally {
      runGuard.current.finish();
      setRunning(false);
    }
  }

  return (
    <div className="storage-smoke-page">
      <div className="page-heading">
        <div><p className="page-eyebrow">Solo desarrollo local</p><h1 className="page-title">Prueba privada de Storage</h1><p className="page-subtitle">Esta utilidad crea datos sintéticos y un PNG en Supabase de desarrollo únicamente después de tu confirmación.</p></div>
        <span className="status-pill">Sin limpieza automática</span>
      </div>

      <section className="panel storage-smoke-panel" aria-labelledby="storage-smoke-effects-title">
        <div className="panel-header"><div><p>Antes de iniciar</p><h2 id="storage-smoke-effects-title">Efectos que dejará la prueba</h2></div></div>
        <div className="panel-body">
          <p>Se crearán un cliente sintético, una unidad sintética, una Hoja Corta con reserva de folio, un objeto privado y sus metadatos de evidencia. Las operaciones de negocio dejarán auditoría. Nada se elimina automáticamente.</p>
          <dl className="storage-smoke-candidates">
            <div><dt>Cliente</dt><dd>{STORAGE_SMOKE_CANDIDATES.clientName}</dd></div>
            <div><dt>Serie</dt><dd>{STORAGE_SMOKE_CANDIDATES.unitSerial}</dd></div>
            <div><dt>Folio</dt><dd>{STORAGE_SMOKE_CANDIDATES.documentFolio}</dd></div>
            <div><dt>Archivo</dt><dd>{STORAGE_SMOKE_FILE_NAME} · PNG 1×1 · 68 bytes</dd></div>
            <div><dt>Bucket</dt><dd>{STORAGE_SMOKE_BUCKET} · privado</dd></div>
          </dl>
          <p className="storage-smoke-warning">La secuencia no es atómica. Si una etapa falla, los registros anteriores pueden permanecer y una carga sin confirmar podría dejar un objeto. La página informará el avance y bloqueará reintentos durante esta sesión.</p>
          <button className="button-secondary" disabled={checking || running || attempted} onClick={() => void verifyAndPreflight()} type="button">{checking ? "Comprobando…" : "Comprobar sesión y registros (solo lectura)"}</button>
          <button className="button-secondary" disabled={checking || running} onClick={() => void verifyResumeTarget()} type="button">{checking ? "Verificando…" : "Verificar registros existentes para reanudar (solo lectura)"}</button>
        </div>
      </section>

      {profile && <section className="panel storage-smoke-panel" aria-labelledby="storage-smoke-profile-title"><div className="panel-body"><h2 id="storage-smoke-profile-title">Sesión validada</h2><p>{profile.nombre} · {profile.rol.codigo} · UUID de perfil: <code>{profile.id}</code></p><p>El backend confirmó un perfil activo y los permisos necesarios para consultar/crear clientes, unidades y Hojas Cortas.</p>{permissionError && <p className="storage-smoke-warning">{permissionError}</p>}</div></section>}

      {preflight && <section className="panel storage-smoke-panel" aria-labelledby="storage-smoke-preflight-title"><div className="panel-body"><h2 id="storage-smoke-preflight-title">Preflight de registros</h2><ul className="storage-smoke-checks">
        <li>Cliente sintético: {preflight.client ? "existe; bloqueado" : "no existe"}</li>
        <li>Unidad sintética: {preflight.unit ? "existe; bloqueada" : "no existe"}</li>
        <li>Hoja o folio: {preflight.document ? "existe; bloqueado" : "no existe"}</li>
      </ul><p>Consultado: {new Date(preflight.checkedAt).toLocaleString("es-MX")}</p>{conflicts.length > 0 && <p className="storage-smoke-warning">Conflicto: {conflicts.join(", ")}. No se permite crear registros.</p>}</div></section>}

      {preflightClear && !permissionError && !attempted && <section className="panel storage-smoke-panel" aria-labelledby="storage-smoke-confirm-title"><div className="panel-body"><h2 id="storage-smoke-confirm-title">Confirmación requerida</h2><label className="storage-smoke-confirm-label" htmlFor="storage-smoke-confirm">Escribe <strong>{STORAGE_SMOKE_CONFIRMATION}</strong> para autorizar esta ejecución manual.</label><input autoComplete="off" id="storage-smoke-confirm" onChange={(event) => setConfirmation(event.currentTarget.value)} value={confirmation} /><button className="button-primary" disabled={!canStart} onClick={() => void startTest()} type="button">{running ? "Ejecutando prueba…" : "Crear registros y probar Storage"}</button></div></section>}

      {resumeTarget && <section className="panel storage-smoke-panel" aria-labelledby="storage-smoke-resume-title"><div className="panel-body"><h2 id="storage-smoke-resume-title">Reanudar desde metadatos</h2><p>Se verificó que cliente, unidad, Hoja Corta, evidencia y archivo pertenecen a la cadena sintética esperada. No se repetirán creación, carga ni confirmación.</p><label className="storage-smoke-confirm-label" htmlFor="storage-smoke-resume-confirm">Escribe <strong>REANUDAR DESDE METADATOS</strong> para autorizar consultas de metadatos, descarga y privacidad.</label><input autoComplete="off" id="storage-smoke-resume-confirm" onChange={(event) => setResumeConfirmation(event.currentTarget.value)} value={resumeConfirmation} /><button className="button-primary" disabled={running || resumeConfirmation !== "REANUDAR DESDE METADATOS"} onClick={() => void resumeTest()} type="button">Reanudar verificación</button></div></section>}

      {(Object.keys(steps).length > 0 || message) && <section className="panel storage-smoke-panel" aria-live="polite"><div className="panel-body"><h2>Resultados por etapa</h2>{STORAGE_SMOKE_STAGES.filter((stage) => steps[stage.id]).map((stage) => <p className={`storage-smoke-step ${steps[stage.id]}`} key={stage.id}><span aria-hidden="true">{steps[stage.id] === "passed" ? "✓" : steps[stage.id] === "failed" ? "!" : "…"}</span>{stage.label}: {steps[stage.id] === "passed" ? "completado" : steps[stage.id] === "failed" ? "falló" : "en curso"}</p>)}{message && <p className="storage-smoke-result">{message}</p>}{Object.values(ids).some(Boolean) && <dl className="storage-smoke-candidates">{ids.clientId && <div><dt>ID cliente sintético</dt><dd>{ids.clientId}</dd></div>}{ids.unitId && <div><dt>ID unidad sintética</dt><dd>{ids.unitId}</dd></div>}{ids.documentId && <div><dt>ID Hoja Corta sintética</dt><dd>{ids.documentId}</dd></div>}{ids.evidenceId && <div><dt>ID evidencia</dt><dd>{ids.evidenceId}</dd></div>}{ids.fileId && <div><dt>ID archivo</dt><dd>{ids.fileId}</dd></div>}</dl>}{result && <p>Archivo verificado: {result.size} bytes · SHA-256 <code>{result.sha256}</code></p>}</div></section>}

      <section className="panel storage-smoke-panel"><div className="panel-body"><h2>Sin secretos visibles</h2><p>El JWT se obtiene de la sesión Supabase y permanece en memoria para las solicitudes autenticadas. La página no lo muestra, no lo guarda en el DOM ni lo escribe en consola. Las URLs firmadas y los tokens de Storage solo se usan en memoria y no se presentan en pantalla.</p></div></section>
    </div>
  );
}
