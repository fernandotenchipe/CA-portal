import type { AuthenticatedUser } from "../../types/auth.js";
import type { FisicaModuleContract } from "../../types/business.js";
import { validateFinalizeInput, validateHandoff, type HandoffInput } from "./fisica-validation.js";
import { FisicaRepository } from "./fisica-repository.js";

export class DatosFisicosModule implements FisicaModuleContract {
  constructor(private readonly repository = new FisicaRepository()) {}
  getReception(id: string) { return this.repository.getReception(id); }
  updateReception(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateReception(id, input, actor); }
  getInventory(id: string) { return this.repository.getInventory(id); }
  createInventory(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.createInventory(id, input, actor); }
  getChecklists() { return this.repository.getChecklists(); }
  getInventoryStates() { return this.repository.getInventoryStates(); }
  updateInventoryElement(id: string, elementId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateInventoryElement(id, elementId, input, actor); }
  addInventoryElement(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.addInventoryElement(id, input, actor); }
  listAcceptances(id: string) { return this.repository.listAcceptances(id); }
  createAcceptance(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.createAcceptance(id, input, actor); }
  listEvidence(id: string) { return this.repository.listEvidence(id); }
  requestEvidenceUpload(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.requestEvidenceUpload(id, input, actor); }
  confirmEvidence(id: string, evidenceId: string, ticket: string, actor: AuthenticatedUser) { return this.repository.confirmEvidence(id, evidenceId, ticket, actor); }
  createEvidenceDownload(id: string, evidenceId: string) { return this.repository.createEvidenceDownload(id, evidenceId); }
  deleteEvidence(id: string, evidenceId: string, actor: AuthenticatedUser) { return this.repository.deleteEvidence(id, evidenceId, actor); }
  parseHandoff(input: unknown): HandoffInput { return validateHandoff(input); }
  parseFinalizeInput(input: unknown): HandoffInput | undefined { return validateFinalizeInput(input); }
}
