import type { AuthenticatedUser } from "../../types/auth.js";
import { CatalogoCotizacionesRepository } from "./repository.js";

export class CatalogoCotizacionesModule {
  constructor(private readonly repository = new CatalogoCotizacionesRepository()) {}

  listQuotes(filters: { q: string | null; estado: string | null; limit: number; offset: number; includeQa?: boolean }) { return this.repository.listQuotes(filters); }
  listSheetQuotes(documentId: string) { return this.repository.listSheetQuotes(documentId); }
  getUnitCommercialHistory(unitId: string, filters: { limit: number; offset: number }) { return this.repository.getUnitCommercialHistory(unitId, filters); }
  getQuote(id: string, includeQa = false) { return this.repository.getQuote(id, undefined, includeQa); }
  createQuote(input: unknown, actor: AuthenticatedUser) { return this.repository.createQuote(input, actor); }
  saveDraft(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.saveDraft(quoteId, revisionId, input, actor); }
  createRevision(quoteId: string, actor: AuthenticatedUser) { return this.repository.createRevision(quoteId, actor); }
  emitQuote(quoteId: string, revisionId: string, version: number, actor: AuthenticatedUser) { return this.repository.emitQuote(quoteId, revisionId, version, actor); }
  acceptQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.acceptQuote(quoteId, revisionId, input, actor); }
  rejectQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.rejectQuote(quoteId, revisionId, input, actor); }
  cancelQuote(quoteId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.cancelQuote(quoteId, input, actor); }
  linkQuoteToSheet(quoteId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.linkQuoteToSheet(quoteId, input, actor); }
  linkAcceptanceToSheet(acceptanceId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.linkAcceptanceToSheet(acceptanceId, input, actor); }
  listEligibleSheets(filters: { q: string | null; unidad_id: string | null; limit: number; offset: number }) { return this.repository.listEligibleSheets(filters); }
  getCatalog(includeInactive = false) { return this.repository.getCatalog(includeInactive); }
  listPriceHistory() { return this.repository.listPriceHistory(); }
  createFamily(input: unknown, actor: AuthenticatedUser) { return this.repository.createFamily(input, actor); }
  updateFamily(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateFamily(id, input, actor); }
  createModel(input: unknown, actor: AuthenticatedUser) { return this.repository.createModel(input, actor); }
  updateModel(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateModel(id, input, actor); }
  createBody(input: unknown, actor: AuthenticatedUser) { return this.repository.createBody(input, actor); }
  updateBody(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateBody(id, input, actor); }
  createConfiguration(input: unknown, actor: AuthenticatedUser) { return this.repository.createConfiguration(input, actor); }
  setConfigurationActive(id: string, active: boolean, actor: AuthenticatedUser) { return this.repository.setConfigurationActive(id, active, actor); }
  setEntityActive(entity: "family" | "model" | "body" | "accessory" | "assignment", id: string, active: boolean, actor: AuthenticatedUser) { return this.repository.setEntityActive(entity, id, active, actor); }
  createModelRule(input: unknown, actor: AuthenticatedUser) { return this.repository.createModelRule(input, actor); }
  createAccessory(input: unknown, actor: AuthenticatedUser) { return this.repository.createAccessory(input, actor); }
  updateAccessory(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateAccessory(id, input, actor); }
  assignAccessory(input: unknown, actor: AuthenticatedUser) { return this.repository.assignAccessory(input, actor); }
  updateAccessoryAssignment(id: string, input: unknown, actor: AuthenticatedUser) { return this.repository.updateAccessoryAssignment(id, input, actor); }
  createBaseTariff(input: unknown, actor: AuthenticatedUser) { return this.repository.createBaseTariff(input, actor); }
  createAccessoryTariff(input: unknown, actor: AuthenticatedUser) { return this.repository.createAccessoryTariff(input, actor); }
}
