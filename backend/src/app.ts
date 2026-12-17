import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { HttpError, publicDatabaseError } from "./errors.js";
import { authenticateBearer } from "./middleware/authentication.js";
import { businessPermissions, hasPermission } from "./middleware/authorization.js";
import { AuthService } from "./services/auth-service.js";
import { ClientesModule } from "./modules/clientes/index.js";
import { UnidadesModule } from "./modules/unidades/index.js";
import { DocumentosModule } from "./modules/documentos/index.js";
import { TrabajosModule } from "./modules/documentos/trabajos.js";
import { DatosFisicosModule } from "./modules/documentos/fisica.js";
import { FabricacionModule } from "./modules/fabricacion/index.js";
import { CatalogoCotizacionesModule } from "./modules/catalogo-cotizaciones/index.js";
import type { AuthServiceContract, AuthenticatedUser } from "./types/auth.js";
import type { ClienteModuleContract, DocumentoModuleContract, FabricacionModuleContract, FisicaModuleContract, TrabajoModuleContract, UnidadModuleContract } from "./types/business.js";
import { normalizeNumeroSerie, parseDocumentoListQuery, parseListQuery, validateUuid } from "./validations/index.js";
import { parseFabricationListQuery, validateCancellation, validateConfirm, validateCreateOrder, validateDraft, validateLinkOrder, validateServiceTypes } from "./modules/fabricacion/validation.js";
import { parseQuoteListQuery } from "./modules/catalogo-cotizaciones/validation.js";

const maxBodyBytes = 32 * 1024;

interface AppDependencies {
  clientes?: ClienteModuleContract;
  unidades?: UnidadModuleContract;
  documentos?: DocumentoModuleContract;
  fisica?: FisicaModuleContract;
  trabajos?: TrabajoModuleContract;
  fabricacion?: FabricacionModuleContract;
  comercial?: CatalogoCotizacionesModule;
}

type BusinessRoute =
  | { resource: "clientes"; action: "list" | "get" | "create" | "update"; id?: string; permission: string }
  | { resource: "unidades"; action: "list" | "get" | "create" | "update"; id?: string; clientId?: string; permission: string }
  | { resource: "documentos_cortos"; action: "list" | "get" | "create" | "update" | "finalize"; id?: string; permission: string }
  | { resource: "fisica"; action: "reception_get" | "reception_update" | "inventory_get" | "inventory_create" | "inventory_element_update" | "inventory_element_create" | "checklists" | "inventory_states" | "acceptances_get" | "acceptance_create" | "evidence_list" | "evidence_upload" | "evidence_confirm" | "evidence_download" | "evidence_delete"; id?: string; childId?: string; permission: string }
  | { resource: "trabajos"; action: "list" | "create" | "update" | "finalize"; id?: string; documentId?: string; permission: string }
  | { resource: "fabricacion"; action: "list" | "eligible" | "create" | "get" | "draft" | "link_sheet" | "confirm" | "versions" | "finalize" | "cancel" | "evidence_list" | "evidence_upload" | "evidence_confirm" | "evidence_download" | "evidence_delete" | "print"; id?: string; childId?: string; permission: string }
  | { resource: "documento_servicios"; action: "get" | "replace"; id: string; permission: string };

type CommercialRoute =
  | { resource: "catalogo"; action: "get" | "history" | "create_family" | "update_family" | "create_model" | "update_model" | "create_body" | "update_body" | "create_configuration" | "set_configuration_active" | "set_entity_active" | "create_rule" | "create_accessory" | "update_accessory" | "assign_accessory" | "update_accessory_assignment" | "create_base_tariff" | "create_accessory_tariff"; id?: string; entity?: "family" | "model" | "body" | "accessory" | "assignment"; permission: string }
  | { resource: "cotizaciones"; action: "list" | "eligible_sheets" | "sheet_quotes" | "unit_history" | "get" | "create" | "draft" | "new_revision" | "emit" | "accept" | "reject" | "cancel" | "link_sheet" | "link_acceptance"; id?: string; revisionId?: string; permission: string };

type ResolvedBusinessRoute = BusinessRoute | CommercialRoute;

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    vary: "Authorization",
  });
  response.end(JSON.stringify(body));
}

function requestSegments(path: string): string[] {
  try {
    return path.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment));
  } catch {
    throw new HttpError(400, "La ruta contiene codificación inválida.", "invalid_path");
  }
}

function resolveBusinessRoute(segments: string[], method: string): ResolvedBusinessRoute | null {
  if (segments[0] !== "api") return null;
  const verb = method.toUpperCase();
  const [resource, id, nested] = segments.slice(1);

  if (resource === "catalogo") {
    const read = businessPermissions.catalogo.consultar;
    const administer = businessPermissions.catalogo.administrar;
    const prices = businessPermissions.catalogo.tarifasModificar;
    if (segments.length === 2 && verb === "GET") return { resource, action: "get", permission: read };
    if (segments.length === 3 && id === "historial-precios" && verb === "GET") return { resource, action: "history", permission: read };
    if (segments.length === 3 && verb === "POST") {
      if (id === "familias") return { resource, action: "create_family", permission: administer };
      if (id === "modelos") return { resource, action: "create_model", permission: administer };
      if (id === "tipos-carroceria") return { resource, action: "create_body", permission: administer };
      if (id === "configuraciones") return { resource, action: "create_configuration", permission: administer };
      if (id === "reglas-modelo") return { resource, action: "create_rule", permission: administer };
      if (id === "accesorios") return { resource, action: "create_accessory", permission: administer };
      if (id === "tarifas-fabricacion") return { resource, action: "create_base_tariff", permission: prices };
      if (id === "tarifas-accesorios") return { resource, action: "create_accessory_tariff", permission: prices };
    }
    if (segments.length === 4 && verb === "PATCH") {
      const editActions = {
        familias: "update_family", modelos: "update_model", "tipos-carroceria": "update_body",
        accesorios: "update_accessory", "asignaciones-accesorios": "update_accessory_assignment",
      } as const;
      const action = editActions[id as keyof typeof editActions];
      if (action) return { resource, action, id: segments[3], permission: administer };
    }
    if (segments.length === 5 && segments[4] === "estado" && verb === "PATCH") {
      const activeEntities = { familias: "family", modelos: "model", "tipos-carroceria": "body", accesorios: "accessory", "asignaciones-accesorios": "assignment" } as const;
      const entity = activeEntities[id as keyof typeof activeEntities];
      if (entity) return { resource, action: "set_entity_active", id: segments[3], entity, permission: administer };
    }
    if (segments.length === 5 && id === "configuraciones" && segments[4] === "estado" && verb === "PATCH") return { resource, action: "set_configuration_active", id: nested, permission: administer };
    if (segments.length === 5 && id === "configuraciones" && segments[4] === "accesorios" && verb === "POST") return { resource, action: "assign_accessory", id: nested, permission: administer };
    throw new HttpError(405, "Método o ruta de catálogo no permitidos.", "method_not_allowed");
  }

  if (resource === "cotizaciones") {
    const permissions = businessPermissions.cotizaciones;
    if (segments.length === 2 && verb === "GET") return { resource, action: "list", permission: permissions.consultar };
    if (segments.length === 3 && id === "hojas-elegibles" && verb === "GET") return { resource, action: "eligible_sheets", permission: permissions.consultar };
    if (segments.length === 5 && id === "aceptaciones" && segments[4] === "vincular-hoja" && verb === "POST") return { resource, action: "link_acceptance", id: segments[3], permission: permissions.aceptar };
    if (segments.length === 2 && verb === "POST") return { resource, action: "create", permission: permissions.crear };
    if (segments.length === 3 && verb === "GET") return { resource, action: "get", id, permission: permissions.consultar };
    if (segments.length === 4 && id && nested === "vincular-hoja" && verb === "POST") return { resource, action: "link_sheet", id, permission: permissions.aceptar };
    if (segments.length === 4 && id && nested === "cancelar" && verb === "POST") return { resource, action: "cancel", id, permission: permissions.cancelar };
    if (segments.length === 4 && id && nested === "revisiones" && verb === "POST") return { resource, action: "new_revision", id, permission: permissions.editar };
    if (id && segments.length === 6 && segments[3] === "revisiones" && segments[5] === "borrador" && verb === "PATCH") return { resource, action: "draft", id, revisionId: segments[4], permission: permissions.editar };
    if (id && segments.length === 6 && segments[3] === "revisiones" && segments[5] === "emitir" && verb === "POST") return { resource, action: "emit", id, revisionId: segments[4], permission: permissions.emitir };
    if (id && segments.length === 6 && segments[3] === "revisiones" && segments[5] === "aceptar" && verb === "POST") return { resource, action: "accept", id, revisionId: segments[4], permission: permissions.aceptar };
    if (id && segments.length === 6 && segments[3] === "revisiones" && segments[5] === "rechazar" && verb === "POST") return { resource, action: "reject", id, revisionId: segments[4], permission: permissions.rechazar };
    throw new HttpError(405, "Método o ruta de cotizaciones no permitidos.", "method_not_allowed");
  }

  if (resource === "documentos-cortos" && id && segments.length === 4 && nested === "cotizaciones" && verb === "GET") {
    return { resource: "cotizaciones", action: "sheet_quotes", id, permission: businessPermissions.cotizaciones.consultar };
  }

  if (resource === "unidades" && id && segments.length === 4 && nested === "historial-comercial" && verb === "GET") {
    return { resource: "cotizaciones", action: "unit_history", id, permission: businessPermissions.cotizaciones.consultar };
  }

  if (resource === "ordenes-fabricacion") {
    const permissions = businessPermissions.fabricacion;
    if (segments.length === 2 && verb === "GET") return { resource: "fabricacion", action: "list", permission: permissions.consultar };
    if (segments.length === 2 && verb === "POST") return { resource: "fabricacion", action: "create", permission: permissions.crear };
    if (segments.length === 3 && id === "hojas-elegibles" && verb === "GET") return { resource: "fabricacion", action: "eligible", permission: permissions.consultar };
    if (id && segments.length === 3 && verb === "GET") return { resource: "fabricacion", action: "get", id, permission: permissions.consultar };
    if (id && segments.length === 4) {
      if (nested === "borrador" && verb === "PATCH") return { resource: "fabricacion", action: "draft", id, permission: permissions.editar };
      if (nested === "vincular-hoja" && verb === "POST") return { resource: "fabricacion", action: "link_sheet", id, permission: permissions.editar };
      if (nested === "confirmar" && verb === "POST") return { resource: "fabricacion", action: "confirm", id, permission: permissions.confirmar };
      if (nested === "versiones" && verb === "GET") return { resource: "fabricacion", action: "versions", id, permission: permissions.consultar };
      if (nested === "finalizar" && verb === "POST") return { resource: "fabricacion", action: "finalize", id, permission: permissions.finalizar };
      if (nested === "cancelar" && verb === "POST") return { resource: "fabricacion", action: "cancel", id, permission: permissions.cancelar };
      if (nested === "evidencias" && verb === "GET") return { resource: "fabricacion", action: "evidence_list", id, permission: permissions.consultar };
      if (nested === "impresiones" && verb === "POST") return { resource: "fabricacion", action: "print", id, permission: permissions.imprimir };
    }
    if (id && segments.length === 5 && segments[3] === "evidencias" && segments[4] === "cargas" && verb === "POST") {
      return { resource: "fabricacion", action: "evidence_upload", id, permission: permissions.editar };
    }
    if (id && segments.length === 6 && segments[3] === "evidencias" && segments[4]) {
      if (segments[5] === "confirmar" && verb === "POST") return { resource: "fabricacion", action: "evidence_confirm", id, childId: segments[4], permission: permissions.editar };
      if (segments[5] === "descarga" && verb === "POST") return { resource: "fabricacion", action: "evidence_download", id, childId: segments[4], permission: permissions.descargar };
      if (segments[5] === "eliminar" && verb === "POST") return { resource: "fabricacion", action: "evidence_delete", id, childId: segments[4], permission: permissions.editar };
    }
    if (segments.length >= 2) throw new HttpError(405, "Método o ruta de fabricación no permitidos.", "method_not_allowed");
  }

  if (resource === "documentos-cortos" && id && segments.length === 4 && nested === "servicios") {
    if (verb === "GET") return { resource: "documento_servicios", action: "get", id, permission: businessPermissions.documentosCortos.consultar };
    if (verb === "PUT") return { resource: "documento_servicios", action: "replace", id, permission: businessPermissions.documentosCortos.editar };
  }

  if (resource === "inventarios" && segments.length === 3 && verb === "GET") {
    if (id === "checklists" && nested === undefined) return { resource: "fisica", action: "checklists", permission: businessPermissions.documentosCortos.consultar };
    if (id === "estados" && nested === undefined) return { resource: "fisica", action: "inventory_states", permission: businessPermissions.documentosCortos.consultar };
  }
  if (resource === "documentos-cortos" && id && segments.length >= 4) {
    const [sub, elementId, action] = segments.slice(3);
    const read = businessPermissions.documentosCortos.consultar;
    const edit = businessPermissions.documentosCortos.editar;
    if (sub === "recepcion" && segments.length === 4 && verb === "GET") return { resource: "fisica", action: "reception_get", id, permission: read };
    if (sub === "recepcion" && segments.length === 4 && verb === "PATCH") return { resource: "fisica", action: "reception_update", id, permission: edit };
    if (sub === "inventario" && segments.length === 4 && verb === "GET") return { resource: "fisica", action: "inventory_get", id, permission: read };
    if (sub === "inventario" && segments.length === 4 && verb === "POST") return { resource: "fisica", action: "inventory_create", id, permission: edit };
    if (sub === "inventario" && elementId === "elementos" && segments.length === 5 && verb === "POST") return { resource: "fisica", action: "inventory_element_create", id, permission: edit };
    if (sub === "inventario" && elementId === "elementos" && action && segments.length === 6 && verb === "PATCH") return { resource: "fisica", action: "inventory_element_update", id, childId: action, permission: edit };
    if (sub === "aceptaciones" && segments.length === 4 && verb === "GET") return { resource: "fisica", action: "acceptances_get", id, permission: read };
    if (sub === "aceptaciones" && segments.length === 4 && verb === "POST") return { resource: "fisica", action: "acceptance_create", id, permission: edit };
    if (sub === "evidencias" && segments.length === 4 && verb === "GET") return { resource: "fisica", action: "evidence_list", id, permission: read };
    if (sub === "evidencias" && elementId === "cargas" && segments.length === 5 && verb === "POST") return { resource: "fisica", action: "evidence_upload", id, permission: edit };
    if (sub === "evidencias" && elementId && action === "confirmar" && segments.length === 6 && verb === "POST") return { resource: "fisica", action: "evidence_confirm", id, childId: elementId, permission: edit };
    if (sub === "evidencias" && elementId && action === "descarga" && segments.length === 6 && verb === "POST") return { resource: "fisica", action: "evidence_download", id, childId: elementId, permission: read };
    if (sub === "evidencias" && elementId && action === "eliminar" && segments.length === 6 && verb === "POST") return { resource: "fisica", action: "evidence_delete", id, childId: elementId, permission: edit };
  }

  if (resource === "clientes") {
    if (segments.length === 2 && verb === "GET") return { resource, action: "list", permission: businessPermissions.clientes.consultar };
    if (segments.length === 2 && verb === "POST") return { resource, action: "create", permission: businessPermissions.clientes.crear };
    if (segments.length === 3 && verb === "GET") return { resource, action: "get", id, permission: businessPermissions.clientes.consultar };
    if (segments.length === 3 && verb === "PATCH") return { resource, action: "update", id, permission: businessPermissions.clientes.editar };
    if (segments.length === 4 && nested === "unidades" && verb === "GET") {
      return { resource: "unidades", action: "list", clientId: id, permission: businessPermissions.unidades.consultar };
    }
    if (segments.length === 2 || segments.length === 3 || (segments.length === 4 && nested === "unidades")) {
      throw new HttpError(405, "Método no permitido.", "method_not_allowed");
    }
  }

  if (resource === "unidades") {
    if (segments.length === 2 && verb === "GET") return { resource, action: "list", permission: businessPermissions.unidades.consultar };
    if (segments.length === 2 && verb === "POST") return { resource, action: "create", permission: businessPermissions.unidades.crear };
    if (segments.length === 3 && verb === "GET") return { resource, action: "get", id, permission: businessPermissions.unidades.consultar };
    if (segments.length === 3 && verb === "PATCH") return { resource, action: "update", id, permission: businessPermissions.unidades.editar };
    if (segments.length === 2 || segments.length === 3) {
      throw new HttpError(405, "Método no permitido.", "method_not_allowed");
    }
  }

  if (resource === "documentos-cortos") {
    if (segments.length === 2 && verb === "GET") return { resource: "documentos_cortos", action: "list", permission: businessPermissions.documentosCortos.consultar };
    if (segments.length === 2 && verb === "POST") return { resource: "documentos_cortos", action: "create", permission: businessPermissions.documentosCortos.crear };
    if (segments.length === 3 && verb === "GET") return { resource: "documentos_cortos", action: "get", id, permission: businessPermissions.documentosCortos.consultar };
    if (segments.length === 3 && verb === "PATCH") return { resource: "documentos_cortos", action: "update", id, permission: businessPermissions.documentosCortos.editar };
    if (segments.length === 4 && nested === "finalizar" && verb === "POST") return { resource: "documentos_cortos", action: "finalize", id, permission: businessPermissions.documentosCortos.editar };
    if (segments.length === 4 && nested === "trabajos" && verb === "GET") return { resource: "trabajos", action: "list", documentId: id, permission: businessPermissions.trabajos.consultar };
    if (segments.length === 4 && nested === "trabajos" && verb === "POST") return { resource: "trabajos", action: "create", documentId: id, permission: businessPermissions.trabajos.crear };
    if (segments.length === 2 || segments.length === 3 || (segments.length === 4 && ["finalizar", "trabajos"].includes(nested ?? ""))) {
      throw new HttpError(405, "Método no permitido.", "method_not_allowed");
    }
  }

  if (resource === "trabajos") {
    if (segments.length === 3 && verb === "PATCH") return { resource: "trabajos", action: "update", id, permission: businessPermissions.trabajos.editar };
    if (segments.length === 4 && nested === "finalizar" && verb === "POST") return { resource: "trabajos", action: "finalize", id, permission: businessPermissions.trabajos.editar };
    if (segments.length === 3 || (segments.length === 4 && nested === "finalizar")) {
      throw new HttpError(405, "Método no permitido.", "method_not_allowed");
    }
  }
  return null;
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const contentType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new HttpError(415, "El cuerpo debe enviarse como application/json.", "unsupported_media_type");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBodyBytes) {
      throw new HttpError(413, "El cuerpo de la solicitud excede el tamaño permitido.", "body_too_large");
    }
    chunks.push(buffer);
  }
  if (totalBytes === 0) throw new HttpError(400, "El cuerpo JSON está vacío.", "empty_body");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "El cuerpo no contiene JSON válido.", "invalid_json");
  }
}

async function readOptionalJsonBody(request: IncomingMessage): Promise<unknown | undefined> {
  const contentLength = request.headers["content-length"];
  if (contentLength === "0" || (contentLength === undefined && request.headers["transfer-encoding"] === undefined)) return undefined;
  return readJsonBody(request);
}

function parseError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const databaseError = error as { code?: string };
  if (typeof databaseError?.code === "string") return publicDatabaseError(error);
  return new HttpError(500, "No se pudo completar la operación.", "internal_error");
}

function jsonError(response: ServerResponse, error: unknown): void {
  const httpError = parseError(error);
  sendJson(response, httpError.status, { error: httpError.message, code: httpError.code });
}

async function dispatchBusinessRoute(
  route: ResolvedBusinessRoute,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  user: AuthenticatedUser,
  clientes: ClienteModuleContract,
  unidades: UnidadModuleContract,
  documentos: DocumentoModuleContract,
  fisica: FisicaModuleContract,
  trabajos: TrabajoModuleContract,
  fabricacion: FabricacionModuleContract,
  comercial: CatalogoCotizacionesModule,
): Promise<void> {
  if (!hasPermission(user, route.permission)) {
    sendJson(response, 403, { error: "No tienes permiso para realizar esta operación.", code: "permission_denied" });
    return;
  }

  if (route.resource === "catalogo") {
    if (route.action === "get") { const includeInactive = url.searchParams.get("incluir_inactivos") === "1"; if (includeInactive && !user.permisos.includes(businessPermissions.catalogo.administrar)) throw new HttpError(403, "Solo Administración puede consultar registros inactivos del catálogo.", "forbidden"); sendJson(response, 200, { data: await comercial.getCatalog(includeInactive) }); return; }
    if (route.action === "history") { sendJson(response, 200, { data: await comercial.listPriceHistory() }); return; }
    if (route.action === "create_family") { sendJson(response, 201, { data: await comercial.createFamily(await readJsonBody(request), user) }); return; }
    if (route.action === "update_family") { const result = await comercial.updateFamily(validateUuid(route.id ?? "", "familia_id"), await readJsonBody(request), user); if (!result) throw new HttpError(404, "No existe la familia indicada.", "catalog_family_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "create_model") { sendJson(response, 201, { data: await comercial.createModel(await readJsonBody(request), user) }); return; }
    if (route.action === "update_model") { const result = await comercial.updateModel(validateUuid(route.id ?? "", "modelo_id"), await readJsonBody(request), user); if (!result) throw new HttpError(404, "No existe el modelo indicado.", "catalog_model_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "create_body") { sendJson(response, 201, { data: await comercial.createBody(await readJsonBody(request), user) }); return; }
    if (route.action === "update_body") { const result = await comercial.updateBody(validateUuid(route.id ?? "", "tipo_carroceria_id"), await readJsonBody(request), user); if (!result) throw new HttpError(404, "No existe el tipo de carrocería indicado.", "catalog_body_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "create_configuration") { sendJson(response, 201, { data: await comercial.createConfiguration(await readJsonBody(request), user) }); return; }
    if (route.action === "create_rule") { sendJson(response, 201, { data: await comercial.createModelRule(await readJsonBody(request), user) }); return; }
    if (route.action === "create_accessory") { sendJson(response, 201, { data: await comercial.createAccessory(await readJsonBody(request), user) }); return; }
    if (route.action === "update_accessory") { const result = await comercial.updateAccessory(validateUuid(route.id ?? "", "accesorio_id"), await readJsonBody(request), user); if (!result) throw new HttpError(404, "No existe el accesorio indicado.", "catalog_accessory_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "create_base_tariff") { sendJson(response, 201, { data: await comercial.createBaseTariff(await readJsonBody(request), user) }); return; }
    if (route.action === "create_accessory_tariff") { sendJson(response, 201, { data: await comercial.createAccessoryTariff(await readJsonBody(request), user) }); return; }
    if (route.action === "assign_accessory") { const body = await readJsonBody(request); if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "El cuerpo debe ser un objeto JSON.", "invalid_body"); sendJson(response, 201, { data: await comercial.assignAccessory({ ...(body as Record<string, unknown>), configuracion_id: validateUuid(route.id ?? "", "configuracion_id") }, user) }); return; }
    if (route.action === "update_accessory_assignment") { const result = await comercial.updateAccessoryAssignment(validateUuid(route.id ?? "", "asignacion_id"), await readJsonBody(request), user); if (!result) throw new HttpError(404, "No existe la asignación indicada.", "accessory_assignment_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "set_entity_active") { const body = await readJsonBody(request); if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).activo !== "boolean" || !route.entity) throw new HttpError(422, "activo debe ser booleano.", "invalid_field"); const result = await comercial.setEntityActive(route.entity, validateUuid(route.id ?? "", "registro_id"), (body as { activo: boolean }).activo, user); if (!result) throw new HttpError(404, "No existe el registro indicado.", "catalog_record_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "set_configuration_active") { const body = await readJsonBody(request); if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).activo !== "boolean") throw new HttpError(422, "activo debe ser booleano.", "invalid_field"); const result = await comercial.setConfigurationActive(validateUuid(route.id ?? "", "configuracion_id"), (body as { activo: boolean }).activo, user); if (!result) throw new HttpError(404, "No existe la configuración indicada.", "configuration_not_found"); sendJson(response, 200, { data: result }); return; }
  }
  if (route.resource === "cotizaciones") {
    if (route.action === "list") { const includeQa = user.rol.codigo === "ADMINISTRACION" && user.permisos.includes("catalogo.administrar"); sendJson(response, 200, await comercial.listQuotes({ ...parseQuoteListQuery(url.searchParams), includeQa })); return; }
    if (route.action === "eligible_sheets") {
      const query = parseQuoteListQuery(url.searchParams);
      const rawUnit = url.searchParams.get("unidad_id");
      sendJson(response, 200, await comercial.listEligibleSheets({ q: query.q, unidad_id: rawUnit ? validateUuid(rawUnit,"unidad_id") : null, limit: query.limit, offset: query.offset }));
      return;
    }
    if (route.action === "sheet_quotes") {
      const documentId = validateUuid(route.id ?? "", "documento_corto_id");
      const result = await comercial.listSheetQuotes(documentId);
      if (!result) throw new HttpError(404, "No existe la Hoja de Ingreso indicada.", "document_not_found");
      sendJson(response, 200, { data: result });
      return;
    }
    if (route.action === "unit_history") {
      const unitId = validateUuid(route.id ?? "", "unidad_id");
      const query = parseQuoteListQuery(url.searchParams);
      const result = await comercial.getUnitCommercialHistory(unitId, { limit: query.limit, offset: query.offset });
      if (!result) throw new HttpError(404, "No existe el vehículo indicado.", "unit_not_found");
      sendJson(response, 200, { data: result });
      return;
    }
    if (route.action === "link_acceptance") { const acceptanceId = validateUuid(route.id ?? "","aceptacion_id"); sendJson(response,200,{ data: await comercial.linkAcceptanceToSheet(acceptanceId,await readJsonBody(request),user) }); return; }
    if (route.action === "create") { sendJson(response, 201, { data: await comercial.createQuote(await readJsonBody(request), user) }); return; }
    const quoteId = validateUuid(route.id ?? "", "cotizacion_id");
    if (route.action === "get") { const includeQa = user.rol.codigo === "ADMINISTRACION" && user.permisos.includes("catalogo.administrar"); const result = await comercial.getQuote(quoteId, includeQa); if (!result) throw new HttpError(404, "No existe la cotización indicada.", "quote_not_found"); sendJson(response, 200, { data: result }); return; }
    if (route.action === "link_sheet") { sendJson(response,200,{ data: await comercial.linkQuoteToSheet(quoteId,await readJsonBody(request),user) }); return; }
    if (route.action === "cancel") { await comercial.cancelQuote(quoteId, await readJsonBody(request), user); const includeQa = user.rol.codigo === "ADMINISTRACION" && user.permisos.includes("catalogo.administrar"); sendJson(response, 200, { data: await comercial.getQuote(quoteId, includeQa) }); return; }
    if (route.action === "new_revision") { sendJson(response, 201, { data: await comercial.createRevision(quoteId, user) }); return; }
    const revisionId = validateUuid(route.revisionId ?? "", "revision_id");
    if (route.action === "draft") { sendJson(response, 200, { data: await comercial.saveDraft(quoteId, revisionId, await readJsonBody(request), user) }); return; }
    if (route.action === "emit") { const body = await readJsonBody(request) as Record<string, unknown>; if (!Number.isInteger(body?.version_borrador)) throw new HttpError(422, "version_borrador es obligatorio.", "invalid_field"); sendJson(response, 200, { data: await comercial.emitQuote(quoteId, revisionId, body.version_borrador as number, user) }); return; }
    if (route.action === "accept") { sendJson(response, 200, { data: await comercial.acceptQuote(quoteId, revisionId, await readOptionalJsonBody(request), user) }); return; }
    if (route.action === "reject") { await comercial.rejectQuote(quoteId, revisionId, await readJsonBody(request), user); const includeQa = user.rol.codigo === "ADMINISTRACION" && user.permisos.includes("catalogo.administrar"); sendJson(response, 200, { data: await comercial.getQuote(quoteId, includeQa) }); return; }
  }
  if (route.resource === "catalogo" || route.resource === "cotizaciones") throw new HttpError(405, "Operación comercial no permitida.", "method_not_allowed");

  if (route.resource === "documento_servicios") {
    const documentId = validateUuid(route.id, "documento_corto_id");
    if (!await documentos.getById(documentId)) throw new HttpError(404, "No existe la Hoja de Trabajo indicada.", "document_not_found");
    if (route.action === "get") {
      sendJson(response, 200, { data: await fabricacion.getServiceTypes(documentId) });
      return;
    }
    sendJson(response, 200, { data: await fabricacion.replaceServiceTypes(documentId, validateServiceTypes(await readJsonBody(request)), user) });
    return;
  }

  if (route.resource === "fabricacion") {
    if (route.action === "list") {
      sendJson(response, 200, await fabricacion.list(parseFabricationListQuery(url.searchParams)));
      return;
    }
    if (route.action === "eligible") {
      const filters = parseFabricationListQuery(url.searchParams);
      sendJson(response, 200, await fabricacion.getEligibleSheets({ q: filters.q, limit: filters.limit, offset: filters.offset }));
      return;
    }
    if (route.action === "create") {
      const input = validateCreateOrder(await readJsonBody(request));
      sendJson(response, 201, { data: input.documento_corto_id ? await fabricacion.createFromDocument(input.documento_corto_id, user) : await fabricacion.createIndependent(input.solicitud_id!, user) });
      return;
    }
    const orderId = validateUuid(route.id ?? "", "orden_fabricacion_id");
    if (route.action === "link_sheet") {
      const input = validateLinkOrder(await readJsonBody(request));
      sendJson(response, 200, { data: await fabricacion.linkDocument(orderId, input.documento_corto_id, input.revision_borrador, user) });
      return;
    }
    if (route.action === "get") {
      const result = await fabricacion.getById(orderId);
      if (!result) throw new HttpError(404, "No existe la Orden de Fabricación indicada.", "fabrication_order_not_found");
      sendJson(response, 200, { data: result });
      return;
    }
    if (route.action === "draft") {
      const draft = validateDraft(await readJsonBody(request));
      sendJson(response, 200, { data: await fabricacion.saveDraft(orderId, draft.revision_borrador, draft.especificaciones, user) });
      return;
    }
    if (route.action === "confirm") {
      const input = validateConfirm(await readJsonBody(request));
      sendJson(response, 200, { data: await fabricacion.confirm(orderId, input.revision_borrador, input.archivos, user) });
      return;
    }
    if (route.action === "versions") {
      sendJson(response, 200, { data: await fabricacion.listVersions(orderId) });
      return;
    }
    if (route.action === "finalize") {
      if (await readOptionalJsonBody(request) !== undefined) throw new HttpError(400, "La finalización de fabricación no admite cuerpo.", "unexpected_body");
      sendJson(response, 200, { data: await fabricacion.finalize(orderId, user) });
      return;
    }
    if (route.action === "cancel") {
      sendJson(response, 200, { data: await fabricacion.cancel(orderId, validateCancellation(await readJsonBody(request)).motivo, user) });
      return;
    }
    if (route.action === "evidence_list") {
      const order = await fabricacion.getById(orderId);
      if (!order) throw new HttpError(404, "No existe la Orden indicada.", "fabrication_order_not_found");
      sendJson(response, 200, { data: await fabricacion.listEvidence(orderId) });
      return;
    }
    if (route.action === "evidence_upload") {
      sendJson(response, 201, { data: await fabricacion.requestEvidenceUpload(orderId, await readJsonBody(request), user) });
      return;
    }
    if (route.action === "print") {
      if (await readOptionalJsonBody(request) !== undefined) throw new HttpError(400, "La solicitud de impresión no admite cuerpo.", "unexpected_body");
      sendJson(response, 201, { data: await fabricacion.requestPrint(orderId, user) });
      return;
    }
    const evidenceId = validateUuid(route.childId ?? "", "archivo_id");
    if (route.action === "evidence_confirm") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "upload_ticket")) {
        throw new HttpError(400, "El cuerpo solo admite upload_ticket.", "invalid_body");
      }
      sendJson(response, 200, { data: await fabricacion.confirmEvidence(orderId, evidenceId, (body as { upload_ticket?: string }).upload_ticket ?? "", user) });
      return;
    }
    if (route.action === "evidence_download") {
      sendJson(response, 200, { data: await fabricacion.createEvidenceDownload(orderId, evidenceId) });
      return;
    }
    sendJson(response, 200, { data: await fabricacion.deleteEvidence(orderId, evidenceId, user) });
    return;
  }

  if (route.resource === "fisica") {
    if (route.action === "checklists") { sendJson(response, 200, { data: await fisica.getChecklists() }); return; }
    if (route.action === "inventory_states") { sendJson(response, 200, { data: await fisica.getInventoryStates() }); return; }
    const id = validateUuid(route.id ?? "", "documento_corto_id");
    const document = await documentos.getById(id);
    if (!document) throw new HttpError(404, "No existe la hoja de trabajo indicada.", "document_not_found");
    if (route.action === "reception_get") { sendJson(response, 200, { data: await fisica.getReception(id) }); return; }
    if (route.action === "reception_update") {
      const result = await fisica.updateReception(id, await readJsonBody(request), user);
      if (!result) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      sendJson(response, 200, { data: result }); return;
    }
    if (route.action === "inventory_get") { sendJson(response, 200, { data: await fisica.getInventory(id) }); return; }
    if (route.action === "inventory_create") { sendJson(response, 201, { data: await fisica.createInventory(id, await readJsonBody(request), user) }); return; }
    if (route.action === "inventory_element_create") { sendJson(response, 201, { data: await fisica.addInventoryElement(id, await readJsonBody(request), user) }); return; }
    if (route.action === "inventory_element_update") {
      const elementId = validateUuid(route.childId ?? "", "elemento_id");
      const result = await fisica.updateInventoryElement(id, elementId, await readJsonBody(request), user);
      if (!result) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
      sendJson(response, 200, { data: result }); return;
    }
    if (route.action === "acceptances_get") { sendJson(response, 200, { data: await fisica.listAcceptances(id) }); return; }
    if (route.action === "acceptance_create") { sendJson(response, 201, { data: await fisica.createAcceptance(id, await readJsonBody(request), user) }); return; }
    if (route.action === "evidence_list") { sendJson(response, 200, { data: await fisica.listEvidence(id) }); return; }
    if (route.action === "evidence_upload") { sendJson(response, 201, { data: await fisica.requestEvidenceUpload(id, await readJsonBody(request), user) }); return; }
    const evidenceId = validateUuid(route.childId ?? "", "evidencia_id");
    if (route.action === "evidence_confirm") {
      const body = await readJsonBody(request) as { upload_ticket?: unknown };
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "upload_ticket")) throw new HttpError(400, "El cuerpo solo admite upload_ticket.", "invalid_body");
      const result = await fisica.confirmEvidence(id, evidenceId, body.upload_ticket as string, user);
      sendJson(response, 200, { data: result }); return;
    }
    if (route.action === "evidence_download") { sendJson(response, 200, { data: await fisica.createEvidenceDownload(id, evidenceId) }); return; }
    const result = await fisica.deleteEvidence(id, evidenceId, user);
    if (!result) throw new HttpError(404, "No existe la hoja indicada.", "document_not_found");
    sendJson(response, 200, { data: result }); return;
  }

  if (route.resource === "documentos_cortos") {
    if (route.action === "list") {
      const page = await documentos.list(parseDocumentoListQuery(url.searchParams));
      const summaries = await fabricacion.getDocumentSummaries(page.data.map((row) => row.id));
      sendJson(response, 200, { ...page, data: page.data.map((row) => ({ ...row, ...(summaries[row.id] ?? { tipos_servicio: [], orden_fabricacion: null }) })) });
      return;
    }
    if (route.action === "create") {
      sendJson(response, 201, { data: await documentos.create(await readJsonBody(request), user) });
      return;
    }
    const id = validateUuid(route.id ?? "", "documento_corto_id");
    if (route.action === "get") {
      const result = await documentos.getById(id);
      if (!result) throw new HttpError(404, "No existe la hoja de trabajo indicada.", "document_not_found");
      const [inventario, aceptaciones, evidencias] = await Promise.all([
        fisica.getInventory(id), fisica.listAcceptances(id), fisica.listEvidence(id),
      ]);
      const summaries = await fabricacion.getDocumentSummaries([id]);
      sendJson(response, 200, { data: { ...result, ...(summaries[id] ?? { tipos_servicio: [], orden_fabricacion: null }), inventario, aceptaciones, evidencias } });
      return;
    }
    let result;
    if (route.action === "finalize") {
      const body = await readOptionalJsonBody(request);
      const handoff = body === undefined ? undefined : fisica.parseFinalizeInput(body);
      result = await documentos.finalize(id, user, handoff);
    } else {
      result = await documentos.update(id, await readJsonBody(request), user);
    }
    if (!result) throw new HttpError(404, "No existe la hoja de trabajo indicada.", "document_not_found");
    sendJson(response, 200, { data: result });
    return;
  }

  if (route.resource === "trabajos") {
    if (route.action === "list" || route.action === "create") {
      const documentId = validateUuid(route.documentId ?? "", "documento_corto_id");
      const document = await documentos.getById(documentId);
      if (!document) throw new HttpError(404, "No existe la hoja de trabajo indicada.", "document_not_found");
      if (route.action === "list") {
        sendJson(response, 200, { data: await trabajos.listByDocument(documentId) });
        return;
      }
      sendJson(response, 201, { data: await trabajos.create(documentId, await readJsonBody(request), user) });
      return;
    }
    const id = validateUuid(route.id ?? "", "trabajo_id");
    const result = route.action === "finalize"
      ? await trabajos.finalize(id, user)
      : await trabajos.update(id, await readJsonBody(request), user);
    if (!result) throw new HttpError(404, "No existe el trabajo indicado.", "work_not_found");
    sendJson(response, 200, { data: result });
    return;
  }

  if (route.resource === "clientes") {
    if (route.action === "list") {
      sendJson(response, 200, await clientes.list(parseListQuery(url.searchParams)));
      return;
    }
    if (route.action === "create") {
      throw new HttpError(403, "Los clientes nuevos solo se registran desde una Hoja de Ingreso.", "intake_only_creation");
    }
    const id = validateUuid(route.id ?? "", "cliente_id");
    if (route.action === "get") {
      const result = await clientes.getById(id);
      if (!result) throw new HttpError(404, "No existe el cliente indicado.", "client_not_found");
      sendJson(response, 200, { data: result });
      return;
    }
    const result = await clientes.update(id, await readJsonBody(request), user);
    if (!result) throw new HttpError(404, "No existe el cliente indicado.", "client_not_found");
    sendJson(response, 200, { data: result });
    return;
  }

  if (route.action === "list") {
    const filters = parseListQuery(url.searchParams);
    const clientIdParam = route.clientId ?? url.searchParams.get("cliente_id");
    const clientId = clientIdParam === null || clientIdParam === undefined
      ? undefined
      : validateUuid(clientIdParam, "cliente_id");
    const rawUnassigned = url.searchParams.get("sin_cliente");
    if (rawUnassigned !== null && rawUnassigned !== "true" && rawUnassigned !== "false") {
      throw new HttpError(400, "sin_cliente debe ser true o false.", "invalid_unassigned_filter");
    }
    const sinCliente = rawUnassigned === "true";
    if (sinCliente && clientId) throw new HttpError(400, "No combines sin_cliente=true con cliente_id.", "ambiguous_customer_filter");
    const serialParam = url.searchParams.get("numero_serie");
    if (serialParam !== null && filters.q !== null) {
      throw new HttpError(400, "Usa q o numero_serie, no ambos en la misma búsqueda.", "ambiguous_search");
    }
    const numeroSerie = serialParam === null ? undefined : normalizeNumeroSerie(serialParam);
    if (route.clientId) {
      const client = await clientes.getById(clientId!);
      if (!client) throw new HttpError(404, "No existe el cliente indicado.", "client_not_found");
    }
    sendJson(response, 200, await unidades.list({ ...filters, cliente_id: clientId, numero_serie: numeroSerie, sin_cliente: sinCliente }));
    return;
  }
  if (route.action === "get") {
    const id = validateUuid(route.id ?? "", "unidad_id");
    const result = await unidades.getById(id);
    if (!result) throw new HttpError(404, "No existe la unidad indicada.", "unit_not_found");
    sendJson(response, 200, { data: result });
    return;
  }
  if (route.action === "create") {
    throw new HttpError(403, "Los vehículos nuevos solo se registran desde una Hoja de Ingreso.", "intake_only_creation");
  }
  const id = validateUuid(route.id ?? "", "unidad_id");
  const result = await unidades.update(id, await readJsonBody(request), user);
  if (!result) throw new HttpError(404, "No existe la unidad indicada.", "unit_not_found");
  sendJson(response, 200, { data: result });
}

export function createApp(
  authService: AuthServiceContract = new AuthService(),
  dependencies: AppDependencies = {},
) {
  const clientes = dependencies.clientes ?? new ClientesModule();
  const unidades = dependencies.unidades ?? new UnidadesModule();
  const documentos = dependencies.documentos ?? new DocumentosModule();
  const fisica = dependencies.fisica ?? new DatosFisicosModule();
  const trabajos = dependencies.trabajos ?? new TrabajosModule();
  const fabricacion = dependencies.fabricacion ?? new FabricacionModule();
  const comercial = dependencies.comercial ?? new CatalogoCotizacionesModule();

  return createServer(async (request, response) => {
    let url: URL;
    let segments: string[];
    try {
      url = new URL(request.url ?? "/", "http://localhost");
      segments = requestSegments(url.pathname);
    } catch (error) {
      jsonError(response, error instanceof HttpError ? error : new HttpError(400, "Solicitud inválida.", "invalid_request"));
      return;
    }

    if (segments[0] !== "api") {
      sendJson(response, 404, { error: "Recurso no encontrado.", code: "not_found" });
      return;
    }

    try {
      let authentication;
      try {
        authentication = await authenticateBearer(request.headers.authorization, authService);
      } catch {
        sendJson(response, 503, { error: "Servicio de autenticación temporalmente no disponible." });
        return;
      }
      if (authentication.status === "missing_token" || authentication.status === "invalid_token") {
        sendJson(response, 401, { error: "Autenticación requerida." });
        return;
      }
      if (authentication.status === "forbidden") {
        sendJson(response, 403, { error: "Acceso no autorizado." });
        return;
      }

      const path = `/${segments.join("/")}`;
      const method = (request.method ?? "GET").toUpperCase();
      if (path === "/api/auth/check" || path === "/api/auth/me") {
        if (method !== "GET") {
          sendJson(response, 405, { error: "Método no permitido.", code: "method_not_allowed" });
          return;
        }
        if (path === "/api/auth/check") {
          sendJson(response, 200, { authenticated: true, active: true });
          return;
        }
        const { user } = authentication;
        sendJson(response, 200, { id: user.id, nombre: user.nombre, rol: user.rol, permisos: user.permisos });
        return;
      }

      const route = resolveBusinessRoute(segments, method);
      if (!route) {
        sendJson(response, 404, { error: "Recurso no encontrado.", code: "not_found" });
        return;
      }
      await dispatchBusinessRoute(route, url, request, response, authentication.user, clientes, unidades, documentos, fisica, trabajos, fabricacion, comercial);
    } catch (error) {
      jsonError(response, error);
    }
  });
}

export const app = createApp();
