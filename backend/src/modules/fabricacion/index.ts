import type { AuthenticatedUser } from "../../types/auth.js";
import { FabricacionRepository } from "./repository.js";
import type { FabricationListFilters, ServiceType } from "./validation.js";

export class FabricacionModule {
  constructor(private readonly repository = new FabricacionRepository()) {}
  list(filters: FabricationListFilters) { return this.repository.list(filters); }
  getById(id: string) { return this.repository.getById(id); }
  getByDocumentId(documentId: string) { return this.repository.getByDocumentId(documentId); }
  getEligibleSheets(filters: { q: string | null; limit: number; offset: number }) { return this.repository.getEligibleSheets(filters); }
  getDocumentSummaries(ids: string[]) { return this.repository.getDocumentSummaries(ids); }
  getServiceTypes(documentId: string) { return this.repository.getServiceTypes(documentId); }
  replaceServiceTypes(documentId: string, types: ServiceType[], actor: AuthenticatedUser) { return this.repository.replaceServiceTypes(documentId, types, actor); }
  createFromDocument(documentId: string, actor: AuthenticatedUser) { return this.repository.createFromDocument(documentId, actor); }
  createIndependent(requestId: string, actor: AuthenticatedUser) { return this.repository.createIndependent(requestId, actor); }
  linkDocument(orderId: string, documentId: string, revision: number, actor: AuthenticatedUser) { return this.repository.linkDocument(orderId, documentId, revision, actor); }
  saveDraft(orderId: string, revision: number, specifications: Record<string, unknown>, actor: AuthenticatedUser) { return this.repository.saveDraft(orderId, revision, specifications, actor); }
  confirm(orderId: string, revision: number, fileIds: string[], actor: AuthenticatedUser) { return this.repository.confirm(orderId, revision, fileIds, actor); }
  listVersions(orderId: string) { return this.repository.listVersions(orderId); }
  finalize(orderId: string, actor: AuthenticatedUser) { return this.repository.finalize(orderId, actor); }
  cancel(orderId: string, reason: string, actor: AuthenticatedUser) { return this.repository.cancel(orderId, reason, actor); }
  listEvidence(orderId: string) { return this.repository.listEvidence(orderId); }
  requestEvidenceUpload(orderId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.requestEvidenceUpload(orderId, input, actor); }
  confirmEvidence(orderId: string, evidenceId: string, ticket: string, actor: AuthenticatedUser) { return this.repository.confirmEvidence(orderId, evidenceId, ticket, actor); }
  createEvidenceDownload(orderId: string, evidenceId: string) { return this.repository.createEvidenceDownload(orderId, evidenceId); }
  deleteEvidence(orderId: string, evidenceId: string, actor: AuthenticatedUser) { return this.repository.deleteEvidence(orderId, evidenceId, actor); }
  requestPrint(orderId: string, actor: AuthenticatedUser) { return this.repository.requestPrint(orderId, actor); }
}
