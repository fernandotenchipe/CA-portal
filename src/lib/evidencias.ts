import type { ConfirmacionEvidencia, SolicitudCargaEvidencia } from "@/lib/api";

export const EVIDENCE_MIME_CATEGORIES = {
  "image/jpeg": "fotografia",
  "image/png": "fotografia",
  "image/webp": "fotografia",
  "application/pdf": "documento",
} as const;

export type EvidenceUploadFile = Pick<File, "name" | "type" | "size">;
export type EvidenceUploadStage = "request" | "upload" | "confirm";

export class EvidenceUploadFailure extends Error {
  readonly stage: EvidenceUploadStage;
  readonly objectMayExist: boolean;
  readonly request?: SolicitudCargaEvidencia;
  readonly status?: number;

  constructor(stage: EvidenceUploadStage, objectMayExist: boolean, request?: SolicitudCargaEvidencia, status?: number) {
    super(stage === "request" ? "No se pudo solicitar la autorización temporal." : stage === "upload" ? "No se pudo completar la transferencia del archivo." : "La transferencia terminó, pero no se pudo confirmar el registro del archivo.");
    this.name = "EvidenceUploadFailure";
    this.stage = stage;
    this.objectMayExist = objectMayExist;
    this.request = request;
    this.status = status;
  }
}

function statusOf(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : undefined;
}

export function validateEvidenceUploadFile(file: EvidenceUploadFile): string | null {
  if (!file.size) return "El archivo está vacío.";
  if (!Object.hasOwn(EVIDENCE_MIME_CATEGORIES, file.type)) return "Formato no permitido. Selecciona JPG, PNG, WebP o PDF.";
  return null;
}

export function evidenceCategoryForMime(mime: string): "fotografia" | "documento" | null {
  return Object.hasOwn(EVIDENCE_MIME_CATEGORIES, mime) ? EVIDENCE_MIME_CATEGORIES[mime as keyof typeof EVIDENCE_MIME_CATEGORIES] : null;
}

export function formatEvidenceSize(size: number | null): string {
  if (size === null) return "Tamaño no disponible";
  if (!Number.isFinite(size) || size < 0) return "Tamaño desconocido";
  if (size < 1024) return `${size} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function isEvidenceEditable(canEdit: boolean, closed: boolean): boolean {
  return canEdit && !closed;
}

export function createEvidenceOperationGuard() {
  let active = false;
  return {
    acquire() { if (active) return false; active = true; return true; },
    release() { active = false; },
  };
}

export function extractEvidenceUploadPath(uploadUrl: string, supabaseUrl: string, bucket = "ca-portal-evidencias"): string {
  const signed = new URL(uploadUrl);
  const expected = new URL(supabaseUrl);
  const prefix = `/storage/v1/object/upload/sign/${bucket}/`;
  if (signed.origin !== expected.origin || !signed.pathname.startsWith(prefix)) throw new Error("upload_url_mismatch");
  const path = signed.pathname.slice(prefix.length).split("/").map((segment) => decodeURIComponent(segment)).join("/");
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "." || part === "..")) throw new Error("upload_path_invalid");
  return path;
}

export async function runEvidenceUploadFlow<TFile extends EvidenceUploadFile>(file: TFile, dependencies: {
  request(file: TFile, category: "fotografia" | "documento"): Promise<SolicitudCargaEvidencia>;
  upload(request: SolicitudCargaEvidencia, file: TFile): Promise<void>;
  confirm(request: SolicitudCargaEvidencia): Promise<ConfirmacionEvidencia>;
}, onStage: (stage: EvidenceUploadStage) => void = () => undefined): Promise<{ request: SolicitudCargaEvidencia; confirmation: ConfirmacionEvidencia }> {
  const invalid = validateEvidenceUploadFile(file);
  if (invalid) throw new Error("invalid_evidence_file");
  const category = evidenceCategoryForMime(file.type)!;
  let request: SolicitudCargaEvidencia;
  onStage("request");
  try { request = await dependencies.request(file, category); }
  catch (error) { throw new EvidenceUploadFailure("request", false, undefined, statusOf(error)); }
  onStage("upload");
  try { await dependencies.upload(request, file); }
  catch (error) { throw new EvidenceUploadFailure("upload", true, undefined, statusOf(error)); }
  onStage("confirm");
  try { return { request, confirmation: await dependencies.confirm(request) }; }
  catch (error) { throw new EvidenceUploadFailure("confirm", true, request, statusOf(error)); }
}
