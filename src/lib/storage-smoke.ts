export const STORAGE_SMOKE_CANDIDATES = {
  clientName: "QA Storage Integration 20261201",
  unitSerial: "CAQASTORAGE2026120101",
  documentFolio: "QA-STORAGE-20261201-01",
} as const;

export const STORAGE_SMOKE_CONFIRMATION = "CREAR DATOS Y SUBIR PNG";
export const STORAGE_SMOKE_BUCKET = "ca-portal-evidencias";
export const STORAGE_SMOKE_FILE_NAME = "storage-smoke-1x1.png";
export const STORAGE_SMOKE_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qycAAAAASUVORK5CYII=";
export const STORAGE_SMOKE_PNG_SHA256 = "49de3ddf16d6e7782676fe7e84eeece4d5a77d1941a7890c00cdf841f60a2da8";
export const STORAGE_SMOKE_PNG_SIZE = 68;

export const STORAGE_SMOKE_REQUIRED_PERMISSIONS = [
  "clientes.consultar",
  "clientes.crear",
  "unidades.consultar",
  "unidades.crear",
  "documentos_cortos.consultar",
  "documentos_cortos.crear",
  "documentos_cortos.editar",
] as const;

export const STORAGE_SMOKE_STAGES = [
  { id: "preflight", label: "Preflight de registros" },
  { id: "client", label: "Cliente sintético" },
  { id: "unit", label: "Unidad sintética" },
  { id: "document", label: "Hoja Corta sintética" },
  { id: "png", label: "PNG sintético" },
  { id: "upload-request", label: "URL temporal de carga" },
  { id: "upload", label: "Carga privada" },
  { id: "confirm", label: "Confirmación de evidencia" },
  { id: "metadata", label: "Metadatos de evidencia" },
  { id: "download-request", label: "URL temporal de descarga" },
  { id: "download", label: "Descarga y SHA-256" },
  { id: "privacy", label: "Acceso público bloqueado" },
] as const;

export type StorageSmokeStageId = (typeof STORAGE_SMOKE_STAGES)[number]["id"];
export type StorageSmokeStageStatus = "running" | "passed" | "failed";
export type StorageSmokeIds = {
  clientId?: string;
  unitId?: string;
  documentId?: string;
  evidenceId?: string;
  fileId?: string;
};

export interface StorageSmokeProfile {
  roleCode: string;
  permissions: readonly string[];
}

export interface StorageSmokeUploadRequest {
  evidenceId: string;
  uploadUrl: string;
  storageToken: string;
  uploadTicket: string;
}

export interface StorageSmokeMetadata {
  evidenceId: string;
  fileId: string;
  category: string;
  contentType: string;
  size: number | null;
  sha256: string;
}

export interface StorageSmokeDependencies {
  preflight(): Promise<{ conflicts: string[] }>;
  createClient(): Promise<{ id: string }>;
  createUnit(clientId: string): Promise<{ id: string }>;
  createDocument(clientId: string, unitId: string): Promise<{ id: string }>;
  createPng(): Promise<Blob>;
  requestUpload(documentId: string): Promise<StorageSmokeUploadRequest>;
  upload(upload: StorageSmokeUploadRequest, file: Blob): Promise<void>;
  confirm(documentId: string, upload: StorageSmokeUploadRequest): Promise<{ fileId: string; size: number; sha256: string }>;
  getMetadata(documentId: string, evidenceId: string): Promise<StorageSmokeMetadata | null>;
  requestDownload(documentId: string, evidenceId: string): Promise<string>;
  download(url: string): Promise<{ size: number; sha256: string }>;
  isPubliclyAccessible(documentId: string, evidenceId: string, upload: StorageSmokeUploadRequest): Promise<boolean>;
}

export interface StorageSmokeResumeTarget {
  clientId: string;
  unitId: string;
  documentId: string;
  evidenceId: string;
  fileId: string;
}

export interface StorageSmokeExistingRecords {
  clients: Array<{ id: string; nombre: string }>;
  units: Array<{ id: string; cliente_id: string; numero_serie: string }>;
  documents: Array<{ id: string; folio_fisico: string; folio_fisico_normalizado: string; unidad_id: string; cliente_id: string; estado_trabajo: string; cancelado_en: string | null }>;
  evidences: Array<{ evidencia_id: string; archivo_id: string; categoria: string; nombre_archivo: string; tipo_contenido: string; tamano_bytes: unknown; sha256: string }>;
}

export function validateExistingStorageSmokeRecords(records: StorageSmokeExistingRecords): StorageSmokeResumeTarget {
  const clients = records.clients.filter((item) => item.nombre === STORAGE_SMOKE_CANDIDATES.clientName);
  const units = records.units.filter((item) => item.numero_serie.toUpperCase() === STORAGE_SMOKE_CANDIDATES.unitSerial);
  const normalizedFolio = STORAGE_SMOKE_CANDIDATES.documentFolio.replace(/\\s+/g, "").toUpperCase();
  const documents = records.documents.filter((item) => item.folio_fisico_normalizado === normalizedFolio || item.folio_fisico.replace(/\\s+/g, "").toUpperCase() === normalizedFolio);
  if (clients.length !== 1 || units.length !== 1 || documents.length !== 1) throw new Error("target_records_ambiguous");
  const [client] = clients;
  const [unit] = units;
  const [document] = documents;
  if (unit.cliente_id !== client.id || document.cliente_id !== client.id || document.unidad_id !== unit.id || document.estado_trabajo !== "en_construccion" || document.cancelado_en !== null) throw new Error("target_relationship_mismatch");
  const evidences = records.evidences.filter((item) => item.nombre_archivo === STORAGE_SMOKE_FILE_NAME);
  if (evidences.length !== 1) throw new Error("target_evidence_ambiguous");
  const [evidence] = evidences;
  if (!evidence.archivo_id || evidence.categoria !== "fotografia" || evidence.tipo_contenido !== "image/png" || normalizeStorageSmokeSize(evidence.tamano_bytes) !== STORAGE_SMOKE_PNG_SIZE || evidence.sha256 !== STORAGE_SMOKE_PNG_SHA256) throw new Error("target_evidence_mismatch");
  return { clientId: client.id, unitId: unit.id, documentId: document.id, evidenceId: evidence.evidencia_id, fileId: evidence.archivo_id };
}

export interface StorageSmokeResumeDependencies {
  verifyOwnership(): Promise<StorageSmokeResumeTarget>;
  getMetadata(documentId: string, evidenceId: string): Promise<StorageSmokeMetadata | null>;
  requestDownload(documentId: string, evidenceId: string): Promise<string>;
  download(url: string): Promise<{ size: number; sha256: string }>;
  isPubliclyAccessible(documentId: string, evidenceId: string, downloadUrl: string): Promise<boolean>;
}

export class StorageSmokeConflict extends Error {
  readonly conflicts: string[];
  constructor(conflicts: string[]) {
    super("Los identificadores sintéticos ya existen. No se creó ningún registro.");
    this.name = "StorageSmokeConflict";
    this.conflicts = conflicts;
  }
}

export class StorageSmokeFailure extends Error {
  readonly failedStage: StorageSmokeStageId;
  readonly completedStages: StorageSmokeStageId[];
  readonly ids: StorageSmokeIds;
  readonly mayHaveWritten: boolean;
  constructor(
    failedStage: StorageSmokeStageId,
    completedStages: StorageSmokeStageId[],
    ids: StorageSmokeIds,
    mayHaveWritten: boolean,
  ) {
    const label = STORAGE_SMOKE_STAGES.find((stage) => stage.id === failedStage)?.label ?? "la prueba";
    super(`Falló la etapa «${label}». Revisa los resultados parciales antes de volver a intentarlo.`);
    this.name = "StorageSmokeFailure";
    this.failedStage = failedStage;
    this.completedStages = completedStages;
    this.ids = ids;
    this.mayHaveWritten = mayHaveWritten;
  }
}

const writeStages = new Set<StorageSmokeStageId>(["client", "unit", "document", "upload", "confirm"]);

export function isStorageSmokeDevelopmentOnly(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development";
}

export function isStorageSmokeLocalHost(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(hostname.toLowerCase());
}

export function normalizeStorageSmokeSize(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value !== "number" && typeof value !== "string")) return null;
  if (typeof value === "string" && !/^\d+$/.test(value)) return null;
  const size = Number(value);
  return Number.isSafeInteger(size) && size >= 0 ? size : null;
}

export function getStorageSmokePermissionError(profile: StorageSmokeProfile | null): string | null {
  if (!profile) return "No se pudo validar un perfil activo.";
  if (profile.roleCode !== "LOGISTICA") return "Esta prueba requiere una cuenta activa con rol LOGISTICA.";
  const missing = STORAGE_SMOKE_REQUIRED_PERMISSIONS.filter((permission) => !profile.permissions.includes(permission));
  return missing.length ? `Faltan permisos requeridos: ${missing.join(", ")}.` : null;
}

export function createStorageSmokeRunGuard() {
  let running = false;
  return {
    tryStart() {
      if (running) return false;
      running = true;
      return true;
    },
    finish() {
      running = false;
    },
  };
}

export function extractStorageSmokeUploadPath(uploadUrl: string, supabaseUrl: string): string {
  const signed = new URL(uploadUrl);
  const expected = new URL(supabaseUrl);
  const prefix = `/storage/v1/object/upload/sign/${STORAGE_SMOKE_BUCKET}/`;
  if (signed.origin !== expected.origin || !signed.pathname.startsWith(prefix)) {
    throw new Error("La URL temporal no corresponde al bucket esperado.");
  }
  const encodedPath = signed.pathname.slice(prefix.length);
  const path = encodedPath.split("/").map((segment) => decodeURIComponent(segment)).join("/");
  if (!path || path.includes("..") || path.startsWith("/")) {
    throw new Error("La ruta temporal no es válida.");
  }
  return path;
}

export function extractStorageSmokeDownloadPath(downloadUrl: string, supabaseUrl: string): string {
  const signed = new URL(downloadUrl);
  const expected = new URL(supabaseUrl);
  const prefix = `/storage/v1/object/sign/${STORAGE_SMOKE_BUCKET}/`;
  if (signed.origin !== expected.origin || !signed.pathname.startsWith(prefix)) {
    throw new Error("La URL temporal de descarga no corresponde al bucket esperado.");
  }
  const encodedPath = signed.pathname.slice(prefix.length);
  const path = encodedPath.split("/").map((segment) => decodeURIComponent(segment)).join("/");
  if (!path || path.includes("..") || path.startsWith("/")) {
    throw new Error("La ruta temporal de descarga no es válida.");
  }
  return path;
}

export async function runStorageSmoke(
  confirmed: boolean,
  dependencies: StorageSmokeDependencies,
  onStage: (stage: StorageSmokeStageId, status: StorageSmokeStageStatus) => void = () => undefined,
): Promise<{ ids: StorageSmokeIds; sha256: string; size: number }> {
  if (!confirmed) throw new Error("Confirma explícitamente la creación de los datos sintéticos.");

  const completedStages: StorageSmokeStageId[] = [];
  const ids: StorageSmokeIds = {};
  let currentStage: StorageSmokeStageId = "preflight";

  const stage = async <T>(id: StorageSmokeStageId, operation: () => Promise<T>): Promise<T> => {
    currentStage = id;
    onStage(id, "running");
    try {
      const result = await operation();
      completedStages.push(id);
      onStage(id, "passed");
      return result;
    } catch {
      onStage(id, "failed");
      throw new StorageSmokeFailure(id, [...completedStages], { ...ids }, writeStages.has(id));
    }
  };

  try {
    const preflight = await stage("preflight", dependencies.preflight);
    if (preflight.conflicts.length) throw new StorageSmokeConflict(preflight.conflicts);

    ids.clientId = (await stage("client", dependencies.createClient)).id;
    ids.unitId = (await stage("unit", () => dependencies.createUnit(ids.clientId!))).id;
    ids.documentId = (await stage("document", () => dependencies.createDocument(ids.clientId!, ids.unitId!))).id;
    const file = await stage("png", dependencies.createPng);
    if (file.size !== STORAGE_SMOKE_PNG_SIZE) {
      onStage("png", "failed");
      throw new StorageSmokeFailure("png", [...completedStages], { ...ids }, false);
    }

    const upload = await stage("upload-request", () => dependencies.requestUpload(ids.documentId!));
    ids.evidenceId = upload.evidenceId;
    await stage("upload", () => dependencies.upload(upload, file));
    const confirmed = await stage("confirm", () => dependencies.confirm(ids.documentId!, upload));
    ids.fileId = confirmed.fileId;
    if (confirmed.size !== STORAGE_SMOKE_PNG_SIZE || confirmed.sha256 !== STORAGE_SMOKE_PNG_SHA256) {
      onStage("confirm", "failed");
      throw new StorageSmokeFailure("confirm", [...completedStages], { ...ids }, true);
    }

    const metadata = await stage("metadata", () => dependencies.getMetadata(ids.documentId!, upload.evidenceId));
    if (!metadata || metadata.evidenceId !== upload.evidenceId || metadata.fileId !== confirmed.fileId || metadata.category !== "fotografia" || metadata.contentType !== "image/png" || metadata.size !== STORAGE_SMOKE_PNG_SIZE || metadata.sha256 !== STORAGE_SMOKE_PNG_SHA256) {
      onStage("metadata", "failed");
      throw new StorageSmokeFailure("metadata", [...completedStages], { ...ids }, false);
    }

    const downloadUrl = await stage("download-request", () => dependencies.requestDownload(ids.documentId!, upload.evidenceId));
    const download = await stage("download", () => dependencies.download(downloadUrl));
    if (download.size !== STORAGE_SMOKE_PNG_SIZE || download.sha256 !== STORAGE_SMOKE_PNG_SHA256) {
      onStage("download", "failed");
      throw new StorageSmokeFailure("download", [...completedStages], { ...ids }, false);
    }

    const publicAccessible = await stage("privacy", () => dependencies.isPubliclyAccessible(ids.documentId!, upload.evidenceId, upload));
    if (publicAccessible) {
      onStage("privacy", "failed");
      throw new StorageSmokeFailure("privacy", [...completedStages], { ...ids }, false);
    }

    return { ids: { ...ids }, sha256: download.sha256, size: download.size };
  } catch (error) {
    if (error instanceof StorageSmokeConflict || error instanceof StorageSmokeFailure) throw error;
    throw new StorageSmokeFailure(currentStage, [...completedStages], { ...ids }, writeStages.has(currentStage));
  }
}

export async function resumeStorageSmokeFromMetadata(
  confirmed: boolean,
  dependencies: StorageSmokeResumeDependencies,
  onStage: (stage: StorageSmokeStageId, status: StorageSmokeStageStatus) => void = () => undefined,
): Promise<{ ids: StorageSmokeResumeTarget; sha256: string; size: number }> {
  if (!confirmed) throw new Error("Confirma explícitamente la reanudación de la prueba.");

  const completedStages: StorageSmokeStageId[] = [];
  let ids: StorageSmokeIds = {};
  let currentStage: StorageSmokeStageId = "preflight";
  const stage = async <T>(id: StorageSmokeStageId, operation: () => Promise<T>): Promise<T> => {
    currentStage = id;
    onStage(id, "running");
    try {
      const result = await operation();
      completedStages.push(id);
      onStage(id, "passed");
      return result;
    } catch {
      onStage(id, "failed");
      throw new StorageSmokeFailure(id, [...completedStages], { ...ids }, false);
    }
  };

  try {
    const target = await stage("preflight", dependencies.verifyOwnership);
    ids = { clientId: target.clientId, unitId: target.unitId, documentId: target.documentId, evidenceId: target.evidenceId, fileId: target.fileId };
    const metadata = await stage("metadata", () => dependencies.getMetadata(target.documentId, target.evidenceId));
    if (!metadata || metadata.evidenceId !== target.evidenceId || metadata.fileId !== target.fileId || metadata.category !== "fotografia" || metadata.contentType !== "image/png" || metadata.size !== STORAGE_SMOKE_PNG_SIZE || metadata.sha256 !== STORAGE_SMOKE_PNG_SHA256) {
      onStage("metadata", "failed");
      throw new StorageSmokeFailure("metadata", [...completedStages], { ...ids }, false);
    }
    const downloadUrl = await stage("download-request", () => dependencies.requestDownload(target.documentId, target.evidenceId));
    const download = await stage("download", () => dependencies.download(downloadUrl));
    if (download.size !== STORAGE_SMOKE_PNG_SIZE || download.sha256 !== STORAGE_SMOKE_PNG_SHA256) {
      onStage("download", "failed");
      throw new StorageSmokeFailure("download", [...completedStages], { ...ids }, false);
    }
    const publicAccessible = await stage("privacy", () => dependencies.isPubliclyAccessible(target.documentId, target.evidenceId, downloadUrl));
    if (publicAccessible) {
      onStage("privacy", "failed");
      throw new StorageSmokeFailure("privacy", [...completedStages], { ...ids }, false);
    }
    return { ids: target, sha256: download.sha256, size: download.size };
  } catch (error) {
    if (error instanceof StorageSmokeFailure) throw error;
    throw new StorageSmokeFailure(currentStage, [...completedStages], { ...ids }, false);
  }
}
