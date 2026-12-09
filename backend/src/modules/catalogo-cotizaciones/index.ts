import type { AuthenticatedUser } from "../../types/auth.js";
import { CatalogoCotizacionesRepository } from "./repository.js";

export class CatalogoCotizacionesModule {
  constructor(private readonly repository = new CatalogoCotizacionesRepository()) {}

  listQuotes(filters: { q: string | null; estado: string | null; limit: number; offset: number }) { return this.repository.listQuotes(filters); }
  getQuote(id: string) { return this.repository.getQuote(id); }
  createQuote(input: unknown, actor: AuthenticatedUser) { return this.repository.createQuote(input, actor); }
  saveDraft(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.saveDraft(quoteId, revisionId, input, actor); }
  createRevision(quoteId: string, actor: AuthenticatedUser) { return this.repository.createRevision(quoteId, actor); }
  emitQuote(quoteId: string, revisionId: string, version: number, actor: AuthenticatedUser) { return this.repository.emitQuote(quoteId, revisionId, version, actor); }
  acceptQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.acceptQuote(quoteId, revisionId, input, actor); }
  rejectQuote(quoteId: string, revisionId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.rejectQuote(quoteId, revisionId, input, actor); }
  cancelQuote(quoteId: string, input: unknown, actor: AuthenticatedUser) { return this.repository.cancelQuote(quoteId, input, actor); }
  getCatalog() { return this.repository.getCatalog(); }
  listPriceHistory() { return this.repository.listPriceHistory(); }
  createFamily(input: unknown, actor: AuthenticatedUser) { return this.repository.createFamily(input, actor); }
  createModel(input: unknown, actor: AuthenticatedUser) { return this.repository.createModel(input, actor); }
  createBody(input: unknown, actor: AuthenticatedUser) { return this.repository.createBody(input, actor); }
  createConfiguration(input: unknown, actor: AuthenticatedUser) { return this.repository.createConfiguration(input, actor); }
  setConfigurationActive(id: string, active: boolean, actor: AuthenticatedUser) { return this.repository.setConfigurationActive(id, active, actor); }
  createModelRule(input: unknown, actor: AuthenticatedUser) { return this.repository.createModelRule(input, actor); }
  createAccessory(input: unknown, actor: AuthenticatedUser) { return this.repository.createAccessory(input, actor); }
  assignAccessory(input: unknown, actor: AuthenticatedUser) { return this.repository.assignAccessory(input, actor); }
  createBaseTariff(input: unknown, actor: AuthenticatedUser) { return this.repository.createBaseTariff(input, actor); }
  createAccessoryTariff(input: unknown, actor: AuthenticatedUser) { return this.repository.createAccessoryTariff(input, actor); }
}
