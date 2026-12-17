import type { AuthenticatedUser } from "./auth.js";
import type { HandoffInput } from "../modules/documentos/fisica-validation.js";

export interface ClienteRecord {
  id: string;
  nombre: string;
  razon_social: string | null;
  rfc: string | null;
  correo: string | null;
  telefono: string | null;
  activo: boolean;
  creado_en: Date | string;
  actualizado_en: Date | string;
}

export interface UnidadRecord {
  id: string;
  cliente_id: string | null;
  cliente_nombre: string | null;
  numero_serie: string;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  placas: string | null;
  tipo_camion: string | null;
  color: string | null;
  chasis: string | null;
  activo: boolean;
  creado_en: Date | string;
  actualizado_en: Date | string;
}

export interface Page<T> {
  data: T[];
  limit: number;
  offset: number;
  total: number;
}

export interface ListFilters {
  q: string | null;
  limit: number;
  offset: number;
  activo: boolean | null;
}

export type ClienteListFilters = ListFilters;

export interface UnidadListFilters extends ListFilters {
  cliente_id?: string;
  numero_serie?: string;
  sin_cliente?: boolean;
}

export interface ClienteModuleContract {
  list(filters: ClienteListFilters): Promise<Page<ClienteRecord>>;
  getById(id: string): Promise<ClienteRecord | null>;
  create(input: unknown, actor: AuthenticatedUser): Promise<ClienteRecord>;
  update(id: string, input: unknown, actor: AuthenticatedUser): Promise<ClienteRecord | null>;
}

export interface UnidadModuleContract {
  list(filters: UnidadListFilters): Promise<Page<UnidadRecord>>;
  getById(id: string): Promise<UnidadRecord | null>;
  create(input: unknown, actor: AuthenticatedUser): Promise<UnidadRecord>;
  update(id: string, input: unknown, actor: AuthenticatedUser): Promise<UnidadRecord | null>;
}

export interface DocumentoCortoRecord {
  id: string;
  folio_fisico: string;
  folio_fisico_normalizado: string;
  unidad_id: string;
  cliente_id: string | null;
  cliente_nombre: string | null;
  numero_serie: string;
  estado_trabajo: "en_construccion" | "finalizado";
  finalizado_en: Date | string | null;
  observaciones: string | null;
  fecha_documento: string | null;
  creado_en: Date | string;
  actualizado_en: Date | string;
  cancelado_en: Date | string | null;
  recepcion?: Record<string, unknown> | null;
  inventario?: Record<string, unknown> | null;
  aceptaciones?: Record<string, unknown>[];
  evidencias?: Record<string, unknown>[];
}

export interface FisicaModuleContract {
  getReception(documentId: string): Promise<Record<string, unknown> | null>;
  updateReception(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown> | null>;
  getInventory(documentId: string): Promise<Record<string, unknown> | null>;
  createInventory(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  getChecklists(): Promise<Record<string, unknown>[]>;
  getInventoryStates(): Promise<Record<string, unknown>[]>;
  updateInventoryElement(documentId: string, elementId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown> | null>;
  addInventoryElement(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  listAcceptances(documentId: string): Promise<Record<string, unknown>[]>;
  createAcceptance(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  listEvidence(documentId: string): Promise<Record<string, unknown>[]>;
  requestEvidenceUpload(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  confirmEvidence(documentId: string, evidenceId: string, ticket: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  createEvidenceDownload(documentId: string, evidenceId: string): Promise<Record<string, unknown>>;
  deleteEvidence(documentId: string, evidenceId: string, actor: AuthenticatedUser): Promise<Record<string, unknown> | null>;
  parseHandoff(input: unknown): HandoffInput;
  parseFinalizeInput(input: unknown): HandoffInput | undefined;
}

export interface TrabajoRecord {
  id: string;
  documento_corto_id: string;
  numero_orden: number;
  descripcion: string;
  estado: "en_construccion" | "finalizado";
  finalizado_en: Date | string | null;
  cantidad: string | null;
  unidad_medida: string | null;
  precio_unitario: string | null;
  importe: string | null;
  observaciones: string | null;
  creado_en: Date | string;
  actualizado_en: Date | string;
}

export interface DocumentoListFilters {
  q: string | null;
  limit: number;
  offset: number;
  folio_fisico: string | null;
  cliente_id: string | null;
  unidad_id: string | null;
  estado_trabajo: "en_construccion" | "finalizado" | null;
  cancelada: boolean | null;
}

export interface DocumentoModuleContract {
  list(filters: DocumentoListFilters): Promise<Page<DocumentoCortoRecord>>;
  getById(id: string): Promise<DocumentoCortoRecord | null>;
  create(input: unknown, actor: AuthenticatedUser): Promise<DocumentoCortoRecord>;
  update(id: string, input: unknown, actor: AuthenticatedUser): Promise<DocumentoCortoRecord | null>;
  finalize(id: string, actor: AuthenticatedUser, handoff?: HandoffInput): Promise<DocumentoCortoRecord | null>;
}

export interface TrabajoModuleContract {
  listByDocument(documentId: string): Promise<TrabajoRecord[]>;
  create(documentId: string, input: unknown, actor: AuthenticatedUser): Promise<TrabajoRecord>;
  update(id: string, input: unknown, actor: AuthenticatedUser): Promise<TrabajoRecord | null>;
  finalize(id: string, actor: AuthenticatedUser): Promise<TrabajoRecord | null>;
}

export interface FabricacionModuleContract {
  list(filters: import("../modules/fabricacion/validation.js").FabricationListFilters): Promise<{ data: Record<string, unknown>[]; limit: number; offset: number; total: number }>;
  getById(id: string): Promise<Record<string, unknown> | null>;
  getByDocumentId(documentId: string): Promise<Record<string, unknown> | null>;
  getEligibleSheets(filters: { q: string | null; limit: number; offset: number }): Promise<{ data: Record<string, unknown>[]; limit: number; offset: number; total: number }>;
  getDocumentSummaries(documentIds: string[]): Promise<Record<string, { tipos_servicio: string[]; orden_fabricacion: Record<string, unknown> | null }>>;
  getServiceTypes(documentId: string): Promise<string[]>;
  replaceServiceTypes(documentId: string, types: import("../modules/fabricacion/validation.js").ServiceType[], actor: AuthenticatedUser): Promise<string[]>;
  createFromDocument(documentId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  createIndependent(requestId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  linkDocument(orderId: string, documentId: string, revision: number, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  saveDraft(orderId: string, revision: number, specifications: Record<string, unknown>, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  confirm(orderId: string, revision: number, fileIds: string[], actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  listVersions(orderId: string): Promise<Record<string, unknown>[]>;
  finalize(orderId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  cancel(orderId: string, reason: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  listEvidence(orderId: string): Promise<Record<string, unknown>[]>;
  requestEvidenceUpload(orderId: string, input: unknown, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  confirmEvidence(orderId: string, evidenceId: string, ticket: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  createEvidenceDownload(orderId: string, evidenceId: string): Promise<Record<string, unknown>>;
  deleteEvidence(orderId: string, evidenceId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
  requestPrint(orderId: string, actor: AuthenticatedUser): Promise<Record<string, unknown>>;
}
