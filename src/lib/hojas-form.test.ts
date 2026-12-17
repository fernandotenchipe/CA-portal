import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { ApiError, addInventarioItem, createDocumentoCorto, createInventarioHoja, createTrabajo, finalizeDocumentoCorto, finalizeTrabajo, getAllClientes, getDocumentoCorto, getDocumentosCortos, getInventarioChecklists, getTrabajos, updateInventarioItem, updateRecepcionHoja, updateDocumentoCorto, updateTrabajo, type DocumentoCorto, type Trabajo, type Unidad } from "./api.ts";
import { canEditTrabajo, canFinalizeTrabajo, canRecordVehicleDelivery, canUseHojas, canUseTrabajos, createSubmissionGuard, emptyHojaDraft, emptyHojaIngresoDraft, emptyRecepcionDraft, emptyTrabajoDraft, formatEstadoVehiculoObservaciones, intakeSerialsMatch, mapHojaError, normalizeFolio, toCreateHojaIngresoPayload, toCreateHojaPayload, toHandoffPayload, toRecepcionPayload, toReceptionUpdatePayload, toTrabajoPayload, toUpdateHojaPayload, unitsForCliente, updateHandoffDraft, updateReceptionDraft, validateHojaIngresoDraft, validateHojaDraft, validateRecepcionDraft, validateTrabajoDraft } from "./hojas-form.ts";

const doc: DocumentoCorto = { id: "d-1", folio_fisico: "AB-001", folio_fisico_normalizado: "AB-001", unidad_id: "u-1", cliente_id: "c-1", cliente_nombre: "Cliente", numero_serie: "SERIE1", estado_trabajo: "en_construccion", finalizado_en: null, observaciones: null, fecha_documento: null, creado_en: "2026-11-25", actualizado_en: "2026-11-25", cancelado_en: null };
const work: Trabajo = { id: "t-1", documento_corto_id: doc.id, numero_orden: 1, descripcion: "Reparación", estado: "en_construccion", finalizado_en: null, cantidad: "2", unidad_medida: "pieza", precio_unitario: "100.00", importe: "200.00", observaciones: null, creado_en: "2026-11-25", actualizado_en: "2026-11-25" };

describe("Hojas cortas y trabajos: reglas de formulario", () => {
  it("muestra tres opciones claras de cliente y registra uno nuevo en la misma Hoja de Ingreso", async () => {
    const intake = await readFile("src/app/(portal)/hojas-de-trabajo/hojas-list.tsx", "utf8");
    const clientEditor = await readFile("src/components/cliente-form.tsx", "utf8");
    const unitEditor = await readFile("src/components/unidad-form.tsx", "utf8");
    assert.match(intake, /Continuar sin cliente/);
    assert.match(intake, /Seleccionar cliente existente/);
    assert.match(intake, /Registrar nuevo cliente/);
    assert.match(intake, /draft\.modo_cliente === "nuevo"/);
    assert.match(intake, /cliente_nuevo: \{/);
    assert.doesNotMatch(intake, /<select id="hoja-cliente-mode"/);
    assert.doesNotMatch(intake, /directorio\s+de\s+Unidades/);
    assert.doesNotMatch(clientEditor, /createCliente\(|Registrar cliente/);
    assert.doesNotMatch(unitEditor, /createUnidad\(|Registrar unidad/);
  });

  it("valida doble captura manual y arma ingreso de unidad sin cliente con campos opcionales", () => {
    const draft = { ...emptyHojaIngresoDraft(), folio_fisico: "AG-2", numero_serie: " ab123 ", numero_serie_confirmacion: "AB123" };
    assert.equal(intakeSerialsMatch("ab123", "AB123"), true);
    assert.equal(intakeSerialsMatch("AB 123", "AB 123"), false);
    assert.equal(validateHojaIngresoDraft(draft, "new").numero_serie, "Captura únicamente letras y números, sin espacios ni guiones.");
    const valid = { ...draft, numero_serie: "ab123" };
    assert.deepEqual(validateHojaIngresoDraft(valid, "new"), {});
    assert.deepEqual(toCreateHojaIngresoPayload(valid, null), {
      folio_fisico: "AG-2", numero_serie: "AB123", numero_serie_confirmacion: "AB123",
      observaciones: null, fecha_documento: null,
      unidad: { tipo_camion: null, marca: null, modelo: null, anio: null, placas: null, color: null, chasis: null },
    });
    assert.equal(validateHojaIngresoDraft({ ...valid, numero_serie_confirmacion: "AB124" }, "new").numero_serie_confirmacion, "Los números de serie no coinciden.");
    assert.equal(validateHojaIngresoDraft(valid, "checking").numero_serie, "Espera a que se verifique el número de serie.");
  });

  it("habilita cada acción solo con permiso y rol aprobado", () => {
    assert.equal(canUseHojas(["documentos_cortos.consultar"], "LOGISTICA", "consultar"), true);
    assert.equal(canUseHojas(["documentos_cortos.crear"], "VENTAS", "crear"), true);
    assert.equal(canUseHojas(["documentos_cortos.editar"], "OTRO", "editar"), false);
    assert.equal(canUseTrabajos(["trabajos.editar"], "ADMINISTRACION", "editar"), true);
    assert.equal(canUseTrabajos(["trabajos.crear"], "LOGISTICA", "editar"), false);
  });

  it("normaliza folio quitando espacios y conservando guiones", () => {
    assert.equal(normalizeFolio(" ab - 001 "), "AB-001");
    assert.deepEqual(validateHojaDraft({ ...emptyHojaDraft(), folio_fisico: " A B-02 ", cliente_id: "c1", unidad_id: "u1" }), {});
    assert.equal(validateHojaDraft({ ...emptyHojaDraft(), folio_fisico: "AB/2", cliente_id: "c1", unidad_id: "u1" }).folio_fisico, "Usa únicamente letras A–Z, números y guiones.");
  });

  it("valida datos obligatorios y construye payload sin campos extra", () => {
    assert.deepEqual(validateHojaDraft(emptyHojaDraft()), { folio_fisico: "El folio físico es obligatorio.", unidad_id: "Selecciona una unidad del cliente." });
    const payload = toCreateHojaPayload({ ...emptyHojaDraft(), folio_fisico: " ag - 9 ", cliente_id: "c1", unidad_id: "u1", observaciones: " nota " });
    assert.deepEqual(payload, { folio_fisico: "AG-9", cliente_id: "c1", unidad_id: "u1", observaciones: "nota", fecha_documento: null });
  });

  it("limita las unidades seleccionables al cliente elegido", () => {
    const units = [{ id: "u1", cliente_id: "c1" }, { id: "u2", cliente_id: "c2" }] as Unidad[];
    assert.deepEqual(unitsForCliente(units, "c1").map((unit) => unit.id), ["u1"]);
    assert.deepEqual(unitsForCliente(units, "inexistente"), []);
  });

  it("construye la edición permitida y reserva el folio al corregir hojas cerradas", () => {
    const draft = { ...emptyHojaDraft(), folio_fisico: " AB - 2 ", cliente_id: "c2", unidad_id: "u2", observaciones: "Nota", fecha_documento: "2026-11-25" };
    const openChanges = toUpdateHojaPayload(draft, doc);
    assert.deepEqual(openChanges, { folio_fisico: "AB-2", cliente_id: "c2", unidad_id: "u2", observaciones: "Nota", fecha_documento: "2026-11-25" });
    const closedChanges = toUpdateHojaPayload(draft, { ...doc, estado_trabajo: "finalizado" });
    assert.deepEqual(closedChanges, { folio_fisico: "AB-2" });
    assert.deepEqual(toUpdateHojaPayload({ ...draft, folio_fisico: doc.folio_fisico }, doc), { cliente_id: "c2", unidad_id: "u2", observaciones: "Nota", fecha_documento: "2026-11-25" });
  });

  it("permite editar datos de trabajo en hoja abierta y solo finalizar trabajo pendiente en hoja cerrada", () => {
    assert.equal(canEditTrabajo(doc, work), true);
    assert.equal(canFinalizeTrabajo({ ...doc, estado_trabajo: "finalizado" }, work), true);
    assert.equal(canEditTrabajo({ ...doc, estado_trabajo: "finalizado" }, work), false);
    assert.equal(canFinalizeTrabajo({ ...doc, cancelado_en: "2026-11-25" }, work), false);
    assert.equal(canFinalizeTrabajo(doc, { ...work, estado: "finalizado" }), false);
  });

  it("valida indicaciones operativas sin exponer campos comerciales", () => {
    assert.deepEqual(validateTrabajoDraft(emptyTrabajoDraft()), { descripcion: "La descripción del trabajo es obligatoria." });
    assert.equal(validateTrabajoDraft({ ...emptyTrabajoDraft(), descripcion: "Piso", cantidad: "0" }).cantidad, "La cantidad debe ser mayor que cero.");
    assert.deepEqual(toTrabajoPayload({ ...emptyTrabajoDraft(), descripcion: " Reparación ", cantidad: "2" }), { descripcion: "Reparación", cantidad: 2, unidad_medida: null, observaciones: null });
  });

  it("valida combustible entero de 0 a 100 y arma la recepción opcional", () => {
    const empty = emptyRecepcionDraft();
    assert.equal(validateRecepcionDraft(empty), null);
    assert.equal(validateRecepcionDraft({ ...empty, nivel_combustible_porcentaje: "0" }), null);
    assert.equal(validateRecepcionDraft({ ...empty, nivel_combustible_porcentaje: "100" }), null);
    for (const value of ["-1", "101", "12.5", "abc"]) assert.ok(validateRecepcionDraft({ ...empty, nivel_combustible_porcentaje: value }));
    assert.equal(toRecepcionPayload(empty), undefined);
    assert.deepEqual(toRecepcionPayload({ ...empty, agencia: " Aguirre ", tipo_combustible: "Diésel", nivel_combustible_porcentaje: "75", estado_vehiculo_observaciones: " Golpes en puerta ", recibido_por: " Ana " }), {
      agencia: "Aguirre", combustible: { tipo: "Diésel", nivel_combustible_porcentaje: 75 }, observaciones: "Golpes en puerta", recibido_por: { nombre: "Ana" },
    });
  });

  it("edita campos de recepción sin reconstruir snapshots históricos", () => {
    const original = { agencia: "Agencia", vendedor: "Vendedor", tipo_combustible: "Diésel", nivel_combustible_porcentaje: 50, condiciones_ingreso: "Correcto", observaciones_recepcion: "Inicial", recibido_por_nombre: "Recepción", cliente_nombre_snapshot: "Cliente histórico", cliente_telefono_snapshot: "5550001", cliente_correo_snapshot: "old@example.invalid", tipo_camion_snapshot: "Torton", marca_snapshot: "Marca antigua", modelo_snapshot: "Modelo antiguo", anio_snapshot: 2020, numero_serie_snapshot: "SERIE1", placas_snapshot: "AAA-001", color_snapshot: "Blanco", chasis_snapshot: "CH-1", persona_entrega_nombre: null, persona_recibe_vehiculo_nombre: null, fecha_hora_entrega_efectiva: null, observaciones_entrega: null };
    const unchanged = { ...emptyRecepcionDraft(), agencia: "Agencia", vendedor: "Vendedor", tipo_combustible: "Diésel", nivel_combustible_porcentaje: "50", estado_vehiculo_observaciones: "Correcto\nInicial", recibido_por: "Recepción" };
    assert.deepEqual(toReceptionUpdatePayload(unchanged, original), {});
    assert.equal(formatEstadoVehiculoObservaciones(original.condiciones_ingreso, original.observaciones_recepcion), "Correcto\nInicial");
    assert.deepEqual(toReceptionUpdatePayload({ ...unchanged, estado_vehiculo_observaciones: "Todo en una sola nota libre" }, original), { condiciones_ingreso: "Todo en una sola nota libre", observaciones: null });
    assert.equal(original.condiciones_ingreso, "Correcto");
    assert.equal(original.observaciones_recepcion, "Inicial");
    assert.equal(original.marca_snapshot, "Marca antigua");
  });

  it("bloquea la entrega hasta que fabricación termine o se cancele", () => {
    assert.equal(canRecordVehicleDelivery(doc), true);
    assert.equal(canRecordVehicleDelivery({ ...doc, orden_fabricacion: { id: "o1", folio_digital: "OF-1", estado: "en_construccion", cancelada: false, revision_borrador: 1, ultima_version: null } }), false);
    assert.equal(canRecordVehicleDelivery({ ...doc, orden_fabricacion: { id: "o1", folio_digital: "OF-1", estado: "finalizado", cancelada: false, revision_borrador: 1, ultima_version: 1 } }), true);
    assert.equal(canRecordVehicleDelivery({ ...doc, orden_fabricacion: { id: "o1", folio_digital: "OF-1", estado: "en_construccion", cancelada: true, revision_borrador: 1, ultima_version: null } }), true);
  });

  it("presenta un solo campo de servicio y otro de estado del vehículo en creación y edición", async () => {
    const form = await readFile("src/app/(portal)/hojas-de-trabajo/hojas-list.tsx", "utf8");
    const detail = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-detail.tsx", "utf8");
    const reception = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-fisica-panel.tsx", "utf8");
    const evidence = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/evidence-panel.tsx", "utf8");
    assert.match(form, /C · Servicio solicitado[\s\S]*Selecciona uno o más servicios[\s\S]*¿Qué trabajo solicita el cliente\?/);
    assert.match(form, /Estado del vehículo y observaciones[\s\S]*Golpes, rayones, daños existentes o incidencias durante la recepción/);
    assert.doesNotMatch(form, /Condiciones de ingreso|Observaciones de recepción/);
    assert.match(detail, /className="panel hoja-service-work-panel"[\s\S]*<h2 id="fabrication-sheet-title">Servicio solicitado<\/h2>[\s\S]*¿Qué trabajo solicita el cliente\?/);
    assert.match(detail, /<label htmlFor="edit-hoja-notes">¿Qué trabajo solicita el cliente\?/);
    assert.match(reception, /Estado del vehículo y observaciones/);
    assert.match(reception, /formatEstadoVehiculoObservaciones/);
    assert.match(reception, /Editar recepción/);
    assert.match(reception, /!editingReception \? <dl/);
    assert.doesNotMatch(reception, /Conserva los títulos visibles/);
    assert.doesNotMatch(reception, /<label htmlFor="recepcion-condiciones">|<label htmlFor="recepcion-observaciones">/);
    assert.match(detail, /<SheetQuotesPanel compact[\s\S]*<h3 id="trabajos-title">Trabajos operativos adicionales<\/h3>/);
    assert.match(detail, /No hay trabajos operativos adicionales/);
    assert.doesNotMatch(detail, /className="panel hoja-work-panel"/);
    const quotePanel = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    assert.match(quotePanel, /<h3>Trabajos autorizados<\/h3>/);
    assert.doesNotMatch(quotePanel, /Trabajos acordados por cotización/);
    assert.doesNotMatch(detail, /Precio unitario|<th>Importe/);
    assert.match(detail, /Registrar entrega/);
    assert.match(detail, /No se puede registrar la entrega mientras la Orden de Fabricación vinculada siga pendiente/);
    assert.match(detail, /F\. Entrega y firmas/);
    assert.match(evidence, /F · Fotografías y documentos/);
    assert.match(reception, /G · Entrega/);
    assert.match(reception, /Historial de aceptación de condiciones de ingreso/);
  });

  it("captura valores de entrega y recepción antes de ejecutar actualizadores diferidos", async () => {
    const detail = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-detail.tsx", "utf8");
    const physicalPanel = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-fisica-panel.tsx", "utf8");
    assert.match(detail, /function updateHandoffField\(event: React\.ChangeEvent[\s\S]{0,180}const value = event\.currentTarget\.value;\s*setHandoffDraft\(\(draft\) => updateHandoffDraft\(draft, field, value\)\)/);
    assert.match(physicalPanel, /function updateReceptionField\(event: ChangeEvent[\s\S]{0,180}const value = event\.currentTarget\.value;\s*setReceptionDraft\(\(draft\) => updateReceptionDraft\(draft, field, value\)\)/);
    assert.doesNotMatch(detail, /setHandoffDraft\(\(draft\) => \(\{[^}]*event\.currentTarget/);
    assert.doesNotMatch(physicalPanel, /setReceptionDraft\(\(draft\) => \(\{[^}]*event\.currentTarget/);

    let handoff = { persona_entrega: "", persona_recibe_vehiculo: "", observaciones: "" };
    for (const [field, value] of [["persona_entrega", "Técnico"], ["persona_recibe_vehiculo", "Cliente"], ["observaciones", "Se entrega sin pendientes"]] as const) {
      const event: { currentTarget: { value: string } | null } = { currentTarget: { value } };
      const captured = event.currentTarget!.value;
      const deferred = (draft: typeof handoff) => updateHandoffDraft(draft, field, captured);
      event.currentTarget = null;
      handoff = deferred(handoff);
      assert.equal(handoff[field], value);
    }
    assert.deepEqual(toHandoffPayload(handoff), { persona_entrega: { nombre: "Técnico" }, persona_recibe_vehiculo: { nombre: "Cliente" }, observaciones: "Se entrega sin pendientes" });
    assert.equal(toHandoffPayload({ persona_entrega: " ", persona_recibe_vehiculo: "", observaciones: "" }), undefined);

    let reception = emptyRecepcionDraft();
    for (const [field, value] of [["agencia", "Agencia prueba"], ["nivel_combustible_porcentaje", "75"], ["estado_vehiculo_observaciones", "Ingreso capturado"]] as const) {
      const event: { currentTarget: { value: string } | null } = { currentTarget: { value } };
      const captured = event.currentTarget!.value;
      const deferred = (draft: typeof reception) => updateReceptionDraft(draft, field, captured);
      event.currentTarget = null;
      reception = deferred(reception);
      assert.equal(reception[field], value);
    }
  });

  it("bloquea doble envío y mapea permisos, conflictos y conexión", () => {
    const guard = createSubmissionGuard(); assert.equal(guard.acquire(), true); assert.equal(guard.acquire(), false); guard.release(); assert.equal(guard.acquire(), true);
    assert.match(mapHojaError(new ApiError("reserved", 409, "physical_folio_reserved"), "create").folioError ?? "", /reservado/);
    assert.match(mapHojaError(new ApiError("", 409, "fabrication_pending"), "finalize").message, /Fabricación siga pendiente/);
    assert.match(mapHojaError(new ApiError("", 409, "unit_linked_to_fabrication"), "edit").message, /cambiar la unidad/);
    assert.equal(mapHojaError(new ApiError("forbidden", 403), "work").status, 403);
    assert.equal(mapHojaError(new ApiError("offline", 503), "edit").status, 503);
  });
});

describe("Cliente API de hojas y trabajos (fetch simulado)", () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; init?: RequestInit }[] = [];
  function mockResponse(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }); }
  it("envía filtros y paginación con sesión al proxy", async () => {
    globalThis.fetch = async (input, init) => { calls.push({ url: String(input), init }); return mockResponse({ data: [], limit: 10, offset: 20, total: 0 }); };
    const response = await getDocumentosCortos({ accessToken: "mock-session", q: "AB-1", clienteId: "c1", unidadId: "u1", estado: "finalizado", limit: 10, offset: 20 });
    const call = calls.at(-1)!; const url = new URL(call.url, "http://localhost");
    assert.equal(response.total, 0); assert.equal(url.pathname, "/backend-api/documentos-cortos");
    assert.equal(url.searchParams.get("q"), "AB-1"); assert.equal(url.searchParams.get("cliente_id"), "c1"); assert.equal(url.searchParams.get("unidad_id"), "u1");
    assert.equal(url.searchParams.get("estado_trabajo"), "finalizado"); assert.equal(url.searchParams.get("offset"), "20");
    assert.equal(new Headers(call.init?.headers).get("Authorization"), "Bearer mock-session");
  });

  it("recorre páginas del API para cargar todos los clientes existentes", async () => {
    let requestCount = 0;
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init }); requestCount++;
      const url = new URL(String(input), "http://localhost"); const offset = Number(url.searchParams.get("offset"));
      const row = { id: `c${offset}`, nombre: `Cliente ${offset}`, razon_social: null, rfc: null, correo: null, telefono: null, activo: true, creado_en: "2026-11-25", actualizado_en: "2026-11-25" };
      return mockResponse({ data: [row], limit: 100, offset, total: 2 });
    };
    const clients = await getAllClientes({ accessToken: "mock" });
    assert.equal(clients.length, 2); assert.equal(requestCount, 2);
    assert.equal(new URL(calls.at(-1)!.url, "http://localhost").searchParams.get("offset"), "1");
  });

  it("registra y finaliza hojas usando endpoints protegidos, sin enviar identidad del actor", async () => {
    globalThis.fetch = async (input, init) => { calls.push({ url: String(input), init }); return mockResponse({ data: doc }); };
    await createDocumentoCorto({ accessToken: "mock", payload: { folio_fisico: "AB-001", unidad_id: "u1", cliente_id: "c1", observaciones: null, fecha_documento: null } });
    const created = calls.at(-1)!; assert.equal(created.url, "/backend-api/documentos-cortos"); assert.equal(created.init?.method, "POST");
    assert.equal(JSON.parse(String(created.init?.body)).actor_id, undefined);
    await finalizeDocumentoCorto({ accessToken: "mock", documentoId: doc.id });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/finalizar`); assert.equal(calls.at(-1)?.init?.method, "POST");
    await updateDocumentoCorto({ accessToken: "mock", documentoId: doc.id, payload: { folio_fisico: "AB-2" } });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}`); assert.equal(calls.at(-1)?.init?.method, "PATCH");
  });

  it("usa recepción, checklist publicado, inventario y entrega con los contratos de Fase 7", async () => {
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith("/inventarios/checklists")) return mockResponse({ data: [] });
      if (String(input).endsWith("/finalizar")) return mockResponse({ data: doc });
      if (String(input).endsWith("/inventario")) return mockResponse({ data: { id: "i-1", documento_corto_id: doc.id, checklist_version_id: "v-1", creado_en: "2026-11-27", elementos: [] } });
      if (String(input) === `/backend-api/documentos-cortos/${doc.id}`) return mockResponse({ data: { ...doc, inventario: { id: "i-1", documento_corto_id: doc.id, checklist_version_id: "v-1", creado_en: "2026-11-27", elementos: [{ id: "item-1", checklist_elemento_id: "el-1", codigo_snapshot: "INTERNAL", etiqueta_snapshot: "Vestiduras", estado_codigo: "presente", estado_etiqueta_snapshot: "Presente", observaciones: "Sin daño" }] } } });
      if (String(input).includes("/inventario/elementos")) return mockResponse({ data: { id: "e-1", checklist_elemento_id: null, codigo_snapshot: "EXTRA", etiqueta_snapshot: "Extra", estado_codigo: "presente", estado_etiqueta_snapshot: "Presente", observaciones: null } });
      return mockResponse({ data: doc });
    };
    assert.deepEqual(await getInventarioChecklists({ accessToken: "mock" }), []);
    const createCallsBefore = calls.filter((call) => call.url === "/backend-api/documentos-cortos").length;
    await createDocumentoCorto({ accessToken: "mock", payload: { ...toCreateHojaPayload({ ...emptyHojaDraft(), folio_fisico: "AB-001", cliente_id: "c-1", unidad_id: "u-1" }), recepcion: { agencia: "Agencia", combustible: { tipo: "Diésel", nivel_combustible_porcentaje: 0 } }, inventario: { checklist_version_id: "v-1", elementos: [{ checklist_elemento_id: "el-1", estado_codigo: "presente", observaciones: null }, { checklist_elemento_id: "el-2", estado_codigo: null, observaciones: "Rayón" }, { elemento_adicional: { codigo: "EXTRA", etiqueta: "Accesorio libre" }, estado_codigo: "no_aplica", observaciones: null }] } } });
    const createCall = calls.at(-1)!;
    const createBody = JSON.parse(String(createCall.init?.body));
    assert.equal(createBody.recepcion.combustible.nivel_combustible_porcentaje, 0);
    assert.deepEqual(createBody.inventario.elementos, [{ checklist_elemento_id: "el-1", estado_codigo: "presente", observaciones: null }, { checklist_elemento_id: "el-2", estado_codigo: null, observaciones: "Rayón" }, { elemento_adicional: { codigo: "EXTRA", etiqueta: "Accesorio libre" }, estado_codigo: "no_aplica", observaciones: null }]);
    assert.equal(calls.filter((call) => call.url === "/backend-api/documentos-cortos").length - createCallsBefore, 1, "hoja, recepción e inventario se mandan en un único POST");
    const restored = await getDocumentoCorto({ accessToken: "mock", documentoId: doc.id });
    assert.equal(restored.inventario?.elementos[0].estado_codigo, "presente");
    assert.equal(restored.inventario?.elementos[0].observaciones, "Sin daño");
    await createInventarioHoja({ accessToken: "mock", documentoId: doc.id, checklistVersionId: "v-1" });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/inventario`);
    assert.deepEqual(JSON.parse(String(calls.at(-1)?.init?.body)).elementos, []);
    await updateInventarioItem({ accessToken: "mock", documentoId: doc.id, itemId: "e-1", payload: { estado_codigo: "ausente", observaciones: "Daño observado" } });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/inventario/elementos/e-1`);
    assert.equal(calls.at(-1)?.init?.method, "PATCH");
    await addInventarioItem({ accessToken: "mock", documentoId: doc.id, payload: { elemento_adicional: { codigo: "EXTRA", etiqueta: "Extra" }, estado_codigo: null } });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/inventario/elementos`);
    await updateRecepcionHoja({ accessToken: "mock", documentoId: doc.id, payload: { observaciones: "Nueva nota" } });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/recepcion`);
    await finalizeDocumentoCorto({ accessToken: "mock", documentoId: doc.id, entrega: { persona_entrega: { nombre: "Técnico" }, persona_recibe_vehiculo: { nombre: "Cliente" }, observaciones: "Entrega" } });
    assert.deepEqual(JSON.parse(String(calls.at(-1)?.init?.body)), { entrega: { persona_entrega: { nombre: "Técnico" }, persona_recibe_vehiculo: { nombre: "Cliente" }, observaciones: "Entrega" } });
  });

  it("consulta trabajos y actualiza trabajos por su endpoint propio", async () => {
    globalThis.fetch = async (input, init) => { calls.push({ url: String(input), init }); return !init?.method && String(input).endsWith("/trabajos") ? mockResponse({ data: [work] }) : mockResponse({ data: work }); };
    assert.deepEqual(await getTrabajos({ accessToken: "mock", documentoId: doc.id }), [work]);
    await createTrabajo({ accessToken: "mock", documentoId: doc.id, payload: { descripcion: "Reparación", cantidad: 1, unidad_medida: null, precio_unitario: 20, observaciones: null } });
    assert.equal(calls.at(-1)?.url, `/backend-api/documentos-cortos/${doc.id}/trabajos`); assert.equal(calls.at(-1)?.init?.method, "POST");
    await updateTrabajo({ accessToken: "mock", trabajoId: work.id, payload: { descripcion: "Ajuste" } });
    assert.equal(calls.at(-2)?.url, `/backend-api/documentos-cortos/${doc.id}/trabajos`); assert.equal(calls.at(-1)?.url, `/backend-api/trabajos/${work.id}`);
    await finalizeTrabajo({ accessToken: "mock", trabajoId: work.id });
    assert.equal(calls.at(-1)?.url, `/backend-api/trabajos/${work.id}/finalizar`); assert.equal(calls.at(-1)?.init?.method, "POST");
  });

  it("propaga 401, 403, 404, 409 y 503 para estados visibles en interfaz", async () => {
    for (const status of [401, 403, 404, 409, 503]) {
      globalThis.fetch = async () => mockResponse({ error: "API test" }, status);
      await assert.rejects(getDocumentosCortos({ accessToken: "mock", limit: 20, offset: 0 }), (error: unknown) => error instanceof ApiError && error.status === status);
    }
  });
  it("restaura fetch global al final de los tests", () => { globalThis.fetch = originalFetch; assert.equal(typeof globalThis.fetch, "function"); });
});
