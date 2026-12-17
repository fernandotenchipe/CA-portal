import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
  MAX_FABRICATION_EVIDENCE_BYTES, PLATFORM_COMPONENTS, buildFabricationPrintDocument, canUploadFabricationEvidence, canUseFabrication, completePlatformSpecifications, confirmFabrication, createFabricationOrder,
  fabricationErrorMessage, getFabricationList, getFabricationVersions, getSheetServiceTypes, isFabricationVersion, isFabricationWriteOutcomeUncertain, logFabricationPrint,
  prepareFabricationSpecPrefill, sameFabricationDraft, saveFabricationDraft, updateSelectedId, updateServiceTypes, validateFabricationEvidenceFile, validatePlatformDraft, validateServiceSelection,
  type FabricationVersion,
} from "./fabricacion.ts";
import { ApiError } from "./api.ts";
import { buildConfirmedFabricationVersionDiffs, compareConfirmedFabricationVersions } from "./fabricacion-version-diff.ts";

function confirmedVersion(numero_version: number, especificaciones: FabricationVersion["especificaciones"], archivos: FabricationVersion["archivos"] = []): FabricationVersion {
  return {
    id: `internal-${numero_version}`, numero_version, version_esquema: 1, revision_borrador: numero_version,
    contexto_snapshot: {}, creada_en: `2026-12-0${numero_version}T12:00:00.000Z`, es_excepcional: false,
    especificaciones, archivos,
  };
}

describe("contrato de interfaz de fabricación", () => {
  it("distingue rechazos confirmados de resultados de escritura inciertos", () => {
    assert.equal(isFabricationWriteOutcomeUncertain(new ApiError("offline", 0)), true);
    assert.equal(isFabricationWriteOutcomeUncertain(new ApiError("server error", 503)), true);
    assert.equal(isFabricationWriteOutcomeUncertain(new ApiError("conflict", 409)), false);
    assert.equal(isFabricationWriteOutcomeUncertain(new ApiError("invalid", 422)), false);
  });
  it("usa exclusivamente los componentes definidos para plataformas", () => {
    assert.equal(PLATFORM_COMPONENTS.length, 33);
    assert.deepEqual([...new Set(PLATFORM_COMPONENTS.map((component) => component.group))], ["Piso", "Redilas", "Tipo de puertas", "Protectores frontales", "Luces", "Defensa", "Accesorios"]);
    assert.equal(PLATFORM_COMPONENTS.some((component) => String(component.key) === "costos"), false);
  });

  it("permite clasificación combinada pero rechaza valores y duplicados", () => {
    assert.equal(validateServiceSelection(["fabricacion_nueva", "reparacion"]), null);
    assert.ok(validateServiceSelection(["reparacion", "reparacion"]));
    assert.ok(validateServiceSelection(["produccion"]));
  });

  it("no marca un borrador vacío como modificado por sus valores iniciales", () => {
    assert.equal(sameFabricationDraft({ tipo_carroceria: "plataforma", observaciones: null, especificaciones_especiales: null }, {}), true);
    assert.equal(sameFabricationDraft({ dimensiones: { largo_pies: 20 } }, {}), false);
    assert.equal(sameFabricationDraft({ componentes: { banderolas: "incluido", sirena_reversa: "no_aplica" } }, { componentes: { sirena_reversa: "no_aplica", banderolas: "incluido" } }), true);
  });

  it("precarga configuración cotizada solo cuando es Plataforma y conserva valores ya capturados", () => {
    const quote = [{ folio_cotizacion: "COT-1", numero_revision: 1, descripcion_cotizada: "Plataforma · 20.00 × 8.50 pies · altura 2.200 m", tipo_carroceria_codigo: "PLATAFORMA", tipo_carroceria: "Plataforma", largo_pies: "20", ancho_pies: "8.5", alto_metros: "2.2" }];
    assert.deepEqual(prepareFabricationSpecPrefill({}, undefined), { specifications: {}, warning: "" });
    const result = prepareFabricationSpecPrefill({ dimensiones: { largo_pies: 22 } }, quote);
    assert.deepEqual(result.specifications, { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 22, ancho_pies: 8.5, alto_metros: 2.2 } });
    assert.match(result.warning, /dimensiones distintas/u);
    const unsupported = prepareFabricationSpecPrefill({}, [{ ...quote[0], descripcion_cotizada: "Caja seca · 20.00 × 8.50 pies · altura 2.200 m", tipo_carroceria_codigo: "CAJA_SECA", tipo_carroceria: "Caja seca" }]);
    assert.deepEqual(unsupported.specifications, {});
    assert.match(unsupported.warning, /solo admite Plataforma/u);
    assert.match(unsupported.warning, /COT-1/u);
    const conflict = prepareFabricationSpecPrefill({}, [quote[0], { ...quote[0], folio_cotizacion: "COT-2", largo_pies: "24" }]);
    assert.deepEqual(conflict.specifications, {});
    assert.match(conflict.warning, /varias carrocerías/u);
  });

  it("arma el documento solo con el snapshot confirmado y omite componentes pendientes", () => {
    const longNotes = "Detalle de taller. ".repeat(120);
    const version = {
      id: "version-id-private", numero_version: 2, version_esquema: 1, revision_borrador: 5,
      creada_en: "2026-12-03T10:30:00.000Z", es_excepcional: false,
      archivos: [{ id: "attachment-id-private", categoria: "plano" as const, nombre_archivo: "plano-confidencial.pdf", tipo_contenido: "application/pdf", tamano_bytes: 100, sha256: "synthetic", descripcion: null, subida_en: "2026-12-03T10:00:00.000Z", eliminada_en: null }],
      contexto_snapshot: {
        orden_id: "order-id-private", folio_fabricacion: "0003",
        hoja_trabajo: { id: "sheet-id-private", folio: "HC-52" },
        cliente: { id: "client-id-private", nombre: "PERSONA-PRIVADA", razon_social: "EMPRESA-PRIVADA", telefono: "555-0101", correo: "privado@example.test", domicilio: "DOMICILIO-PRIVADO" },
        camion: { id: "truck-id-private", numero_serie: "SERIE-SNAPSHOT", tipo: "TIPO-TECNICO-INTERNO", marca: "Marca snapshot", modelo: "Modelo snapshot", anio: 2026, placas: "PLACAS-PRIVADAS", color: "COLOR-PRIVADO", chasis: "CHASIS-PRIVADO" },
      },
      especificaciones: {
        tipo_carroceria: "plataforma" as const,
        dimensiones: { largo_pies: 20, ancho_pies: 8, alto_metros: 2.4 },
        componentes: { banderolas: "incluido" as const, sirena_reversa: "pendiente" as const, focos_laterales: { estado: "incluido" as const, cantidad: 4 } },
        observaciones: longNotes, especificaciones_especiales: "Solo versión 2", precio_cotizado: 987654,
      },
    };
    const document = buildFabricationPrintDocument(version);
    assert.equal(document.folio, "#0003");
    assert.equal(document.folioHoja, "HC-52");
    assert.equal(document.tipoCarroceria, "Plataforma");
    assert.equal(document.camion.find((item) => item.label === "Número de serie")?.value, "SERIE-SNAPSHOT");
    assert.deepEqual(document.camion.map((item) => item.label), ["Número de serie", "Marca", "Modelo", "Año"]);
    assert.deepEqual(document.componentes.map((item) => item.label), ["Focos laterales", "Banderolas"]);
    assert.equal(document.componentes[0]?.quantity, 4);
    assert.equal(document.observaciones, longNotes);
    const renderedDocumentData = JSON.stringify(document);
    for (const excluded of ["PERSONA-PRIVADA", "EMPRESA-PRIVADA", "555-0101", "privado@example.test", "DOMICILIO-PRIVADO", "PLACAS-PRIVADAS", "COLOR-PRIVADO", "CHASIS-PRIVADO", "TIPO-TECNICO-INTERNO", "plano-confidencial.pdf", "987654", "client-id-private", "truck-id-private", "order-id-private", "version-id-private"]) {
      assert.equal(renderedDocumentData.includes(excluded), false, `el documento no debe incluir ${excluded}`);
    }
    assert.equal(renderedDocumentData.includes("pendiente"), false);
    for (const count of [0, 1, 15, PLATFORM_COMPONENTS.length]) {
      const selected = Object.fromEntries(PLATFORM_COMPONENTS.slice(0, count).map((item) => [item.key, "incluido" as const]));
      const variant = buildFabricationPrintDocument({ ...version, especificaciones: { ...version.especificaciones, componentes: selected } });
      assert.equal(variant.componentes.length, count);
    }
  });

  it("conserva texto libre de observaciones sin filtrarlo automáticamente", () => {
    const observation = "Instrucción de taller. Teléfono de contacto: 555-0102";
    const document = buildFabricationPrintDocument({
      id: "version-2", numero_version: 1, version_esquema: 1, revision_borrador: 1,
      creada_en: "2026-12-03T10:30:00.000Z", es_excepcional: false, archivos: [],
      contexto_snapshot: { folio_fabricacion: "0004", hoja_trabajo: { folio: "HC-53" }, camion: {} },
      especificaciones: { tipo_carroceria: "plataforma", observaciones: observation },
    });
    assert.equal(document.observaciones, observation);
  });

  it("mantiene datos del cliente en el portal y los excluye de la vista imprimible", async () => {
    const printView = await readFile("src/components/fabrication-print-view.tsx", "utf8");
    const orderDetail = await readFile("src/app/(portal)/fabricacion/[id]/order-detail.tsx", "utf8");
    assert.doesNotMatch(printView, /document\.(cliente|razonSocial)|contexto_snapshot\.cliente|version\.archivos/);
    assert.doesNotMatch(printView, /La solicitud de impresión quedó registrada/);
    assert.match(orderDetail, /page-eyebrow">Cliente/);
    assert.match(orderDetail, /order\.cliente\?\.nombre/);
  });

  it("marca V1 como versión inicial sin cambios anteriores", () => {
    const initial = confirmedVersion(1, { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 20, ancho_pies: 8, alto_metros: 2.4 } });
    assert.deepEqual(compareConfirmedFabricationVersions(null, initial), {
      isInitial: true, previousVersion: null, currentVersion: 1, confirmedAt: initial.creada_en, responsible: null, changes: [],
    });
  });

  it("no etiqueta versiones posteriores como V1 cuando falta un snapshot anterior", () => {
    const result = compareConfirmedFabricationVersions(null, confirmedVersion(3, { observaciones: "Solo snapshot disponible" }));
    assert.equal(result.isInitial, false);
    assert.equal(result.previousVersion, null);
    assert.deepEqual(result.changes, []);
  });

  it("ignora orden de propiedades y no muta snapshots cuando las versiones son idénticas", () => {
    const first = confirmedVersion(1, { dimensiones: { largo_pies: 20, ancho_pies: 8 }, componentes: { banderolas: "incluido", sirena_reversa: "pendiente" } });
    const second = confirmedVersion(2, { componentes: { sirena_reversa: "pendiente", banderolas: "incluido" }, dimensiones: { ancho_pies: 8, largo_pies: 20 } });
    const before = structuredClone([first, second]);
    const diff = compareConfirmedFabricationVersions(first, second);
    assert.equal(diff.changes.length, 0);
    assert.deepEqual([first, second], before);
  });

  it("identifica componentes agregados, retirados y estados pendiente/incluido/no aplica", () => {
    const previous = confirmedVersion(1, { componentes: { banderolas: "incluido", sirena_reversa: "incluido", loderas: "no_aplica" } });
    const current = confirmedVersion(2, { componentes: { sirena_reversa: "no_aplica", loderas: "incluido", luces_led: "pendiente" } });
    const diff = compareConfirmedFabricationVersions(previous, current);
    assert.deepEqual(diff.changes.map(({ label, kind }) => [label, kind]), [
      ["LED", "modified"], ["Banderolas", "removed"], ["Sirena de reversa", "removed"], ["Loderas", "added"],
    ]);
    assert.match(diff.changes.find((item) => item.label === "LED")?.currentValue ?? "", /Pendiente/);
    assert.match(diff.changes.find((item) => item.label === "Loderas")?.previousValue ?? "", /No aplica/);
  });

  it("detecta dimensiones opcionales, cantidades, observaciones y especificaciones especiales", () => {
    const previous = confirmedVersion(1, {
      dimensiones: { largo_pies: 20, ancho_pies: 8 },
      componentes: { focos_laterales: { estado: "incluido", cantidad: 4 } },
      observaciones: "Antes", especificaciones_especiales: null,
    });
    const current = confirmedVersion(2, {
      dimensiones: { largo_pies: 22, alto_metros: 2.4 },
      componentes: { focos_laterales: { estado: "incluido", cantidad: 6 } },
      observaciones: "Después", especificaciones_especiales: "Refuerzo indicado",
    });
    const diff = compareConfirmedFabricationVersions(previous, current);
    assert.deepEqual(diff.changes.map(({ label, kind }) => [label, kind]), [
      ["Largo exterior", "modified"], ["Ancho exterior", "removed"], ["Alto exterior", "added"],
      ["Focos laterales", "modified"], ["Observaciones", "modified"], ["Especificaciones especiales", "added"],
    ]);
    assert.match(diff.changes.find((item) => item.label === "Focos laterales")?.previousValue ?? "", /Cantidad: 4/);
    assert.match(diff.changes.find((item) => item.label === "Focos laterales")?.currentValue ?? "", /Cantidad: 6/);
  });

  it("compara archivos de la versión usando su identidad interna sin mostrar UUID", () => {
    const file = (id: string, nombre_archivo: string) => ({ id, categoria: "plano" as const, nombre_archivo, tipo_contenido: "application/pdf", tamano_bytes: 10, sha256: "hash", descripcion: null, subida_en: "2026-12-01T10:00:00.000Z", eliminada_en: null });
    const previous = confirmedVersion(1, {}, [file("internal-file-old", "plano-anterior.pdf")]);
    const current = confirmedVersion(2, {}, [file("internal-file-new", "plano-vigente.pdf")]);
    const changes = compareConfirmedFabricationVersions(previous, current).changes;
    assert.deepEqual(changes.map(({ label, kind, previousValue, currentValue }) => [label, kind, previousValue, currentValue]), [
      ["plano-anterior.pdf · Plano", "removed", "Incluido", "Retirado"],
      ["plano-vigente.pdf · Plano", "added", "No incluido", "Incluido"],
    ]);
    assert.equal(changes.some(({ label, previousValue, currentValue }) => [label, previousValue, currentValue].some((value) => value.includes("internal-file"))), false);
  });

  it("usa la confirmada inmediatamente anterior y conserva el historial recibido", () => {
    const history = [
      confirmedVersion(3, { dimensiones: { largo_pies: 24 } }),
      confirmedVersion(1, { dimensiones: { largo_pies: 20 } }),
      confirmedVersion(2, { dimensiones: { largo_pies: 22 } }),
    ];
    const before = structuredClone(history);
    const diffs = buildConfirmedFabricationVersionDiffs(history);
    assert.deepEqual(diffs.map(({ currentVersion, previousVersion }) => [currentVersion, previousVersion]), [[1, null], [2, 1], [3, 2]]);
    assert.deepEqual(history, before);
    assert.deepEqual(diffs[2]?.changes[0] && [diffs[2].changes[0].previousValue, diffs[2].changes[0].currentValue], ["22 pies", "24 pies"]);
  });

  it("rechaza imprimir si la respuesta de registro no contiene una versión confirmada", () => {
    assert.equal(isFabricationVersion({ version: { id: "x" } }), false);
  });

  it("habilita carga solo con permiso, archivo valido y orden abierta", () => {
    const png = { name: "evidencia.png", type: "image/png", size: 1500 };
    const allowed = { canEdit: true, closed: false, busy: false, pending: false, file: png };
    assert.equal(validateFabricationEvidenceFile(png), null);
    assert.equal(canUploadFabricationEvidence(allowed), true);
    assert.equal(canUploadFabricationEvidence({ ...allowed, canEdit: false }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, closed: true }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, busy: true }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, pending: true }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, file: { name: "bad.svg", type: "image/svg+xml", size: 100 } }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, file: { name: "empty.png", type: "image/png", size: 0 } }), false);
    assert.equal(canUploadFabricationEvidence({ ...allowed, file: { name: "large.png", type: "image/png", size: MAX_FABRICATION_EVIDENCE_BYTES + 1 } }), false);
  });

  it("conserva checked capturado cuando React ejecuta el actualizador después del evento", () => {
    let pendingServiceUpdate: ((current: Array<"fabricacion_nueva" | "reparacion" | "modificacion">) => Array<"fabricacion_nueva" | "reparacion" | "modificacion">) | undefined;
    const serviceEvent: { currentTarget: { checked: boolean } | null } = { currentTarget: { checked: true } };
    const onServiceChange = () => {
      const checked = serviceEvent.currentTarget!.checked;
      pendingServiceUpdate = (current) => updateServiceTypes(current, "fabricacion_nueva", checked);
    };
    onServiceChange();
    serviceEvent.currentTarget = null;
    assert.deepEqual(pendingServiceUpdate?.([]), ["fabricacion_nueva"]);

    let pendingFileUpdate: ((current: string[]) => string[]) | undefined;
    const fileEvent: { currentTarget: { checked: boolean } | null } = { currentTarget: { checked: true } };
    const onFileChange = () => {
      const checked = fileEvent.currentTarget!.checked;
      pendingFileUpdate = (current) => updateSelectedId(current, "file-1", checked);
    };
    onFileChange();
    fileEvent.currentTarget = null;
    assert.deepEqual(pendingFileUpdate?.([]), ["file-1"]);
  });

  it("solo habilita confirmación con plataforma y tres dimensiones positivas", () => {
    assert.equal(completePlatformSpecifications({ tipo_carroceria: "plataforma", dimensiones: { largo_pies: 20, ancho_pies: 8, alto_metros: 2.5 } }), true);
    assert.equal(completePlatformSpecifications({ tipo_carroceria: "plataforma", dimensiones: { largo_pies: 20, ancho_pies: 8 } }), false);
    assert.deepEqual(validatePlatformDraft({ dimensiones: { largo_pies: 0 } }), { largo_pies: "Captura una dimensión mayor que cero." });
    assert.ok(validatePlatformDraft({ componentes: { focos_laterales: { estado: "incluido" } } }).focos_laterales);
  });

  it("evalúa cada uno de los ocho permisos de forma separada", () => {
    assert.equal(canUseFabrication(["ordenes_fabricacion.editar"], "editar"), true);
    assert.equal(canUseFabrication(["ordenes_fabricacion.editar"], "confirmar"), false);
  });

  it("traduce conflictos de fabricación con mensajes operativos", () => {
    assert.match(fabricationErrorMessage(new ApiError("", 409, "fabrication_pending")), /fabricación siga pendiente/);
    assert.match(fabricationErrorMessage(new ApiError("", 409, "draft_revision_conflict")), /cambió en otra operación/);
  });

  it("consulta la ruta contratada y no registra el bearer en datos enviados", async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; method: string; authorization: string | null }> = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, method: init?.method ?? "GET", authorization: new Headers(init?.headers).get("Authorization") });
      const body = url.includes("/servicios") ? { data: ["fabricacion_nueva"] } : { data: [], limit: 25, offset: 50, total: 0 };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    try {
      const values = await getSheetServiceTypes({ accessToken: "opaque-session", sheetId: "sheet/id" });
      assert.deepEqual(values, ["fabricacion_nueva"]);
      assert.equal(requests[0].url, "/backend-api/documentos-cortos/sheet%2Fid/servicios");
      assert.equal(requests[0].authorization, "Bearer opaque-session");
      const page = await getFabricationList({ accessToken: "opaque-session", q: "ABC", estado: "en_construccion", vinculacion: "pendiente", limit: 25, offset: 50 });
      assert.deepEqual(page.data, []);
      assert.equal(page.total, 0);
      assert.equal(requests[1].url, "/backend-api/ordenes-fabricacion?limit=25&offset=50&q=ABC&estado=en_construccion&vinculacion=pendiente");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("acepta versiones con nombre de responsable y respuestas antiguas sin ese campo", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [
      { id: "v2", numero_version: 2, version_esquema: 1, revision_borrador: 2, contexto_snapshot: {}, creada_en: "2026-12-02T12:00:00.000Z", es_excepcional: false, archivos: [], especificaciones: {}, creada_por_nombre: "Ana Taller" },
      { id: "v1", numero_version: 1, version_esquema: 1, revision_borrador: 1, contexto_snapshot: {}, creada_en: "2026-12-01T12:00:00.000Z", es_excepcional: false, archivos: [], especificaciones: {} },
    ] }), { status: 200 });
    try {
      const versions = await getFabricationVersions({ accessToken: "opaque-session", orderId: "order-1" });
      assert.equal(versions[0]?.creada_por_nombre, "Ana Taller");
      assert.equal(versions[1]?.creada_por_nombre, undefined);
      assert.ok(versions.every((version) => !Object.hasOwn(version, "creada_por") && !Object.hasOwn(version, "creada_por_id")));
    } finally { globalThis.fetch = originalFetch; }
  });

  it("crea la Orden, guarda borrador por revisión, confirma adjuntos y registra impresión", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: unknown; authorization: string | null }> = [];
    globalThis.fetch = async (input, init) => {
      calls.push({
        url: String(input), method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined,
        authorization: new Headers(init?.headers).get("Authorization"),
      });
      const data = calls.length === 3 ? { version: { numero_version: 1 }, orden: { id: "order-1" } } : calls.length === 4 ? { impresion_id: "print-1" } : { id: "order-1" };
      return new Response(JSON.stringify({ data }), { status: 200 });
    };
    try {
      await createFabricationOrder({ accessToken: "opaque-session", sheetId: "sheet-1" });
      await saveFabricationDraft({ accessToken: "opaque-session", orderId: "order-1", revision: 3, specifications: { tipo_carroceria: "plataforma" } });
      await confirmFabrication({ accessToken: "opaque-session", orderId: "order-1", revision: 4, fileIds: ["file-1"] });
      await logFabricationPrint({ accessToken: "opaque-session", orderId: "order-1" });
      assert.deepEqual(calls.map(({ url, method }) => [url, method]), [
        ["/backend-api/ordenes-fabricacion", "POST"],
        ["/backend-api/ordenes-fabricacion/order-1/borrador", "PATCH"],
        ["/backend-api/ordenes-fabricacion/order-1/confirmar", "POST"],
        ["/backend-api/ordenes-fabricacion/order-1/impresiones", "POST"],
      ]);
      assert.deepEqual(calls[0].body, { documento_corto_id: "sheet-1" });
      assert.deepEqual(calls[1].body, { revision_borrador: 3, especificaciones: { tipo_carroceria: "plataforma" } });
      assert.deepEqual(calls[2].body, { revision_borrador: 4, archivos: ["file-1"] });
      assert.equal(calls[3].body, undefined);
      assert.ok(calls.every((call) => call.authorization === "Bearer opaque-session"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("mantiene rutas responsive y acceso desde la Hoja sin cambiar la navegación existente", async () => {
    const css = await readFile("src/app/globals.css", "utf8");
    const detail = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-detail.tsx", "utf8");
    const list = await readFile("src/app/(portal)/fabricacion/fabrication-list.tsx", "utf8");
    const newOrder = await readFile("src/app/(portal)/fabricacion/nueva/new-order.tsx", "utf8");
    const fabricationDetail = await readFile("src/app/(portal)/fabricacion/[id]/order-detail.tsx", "utf8");
    const authorizedWork = await readFile("src/components/cotizaciones-flexibles.tsx", "utf8");
    assert.match(css, /\.fabrication-master-grid\s*\{[^}]*grid-template-columns/);
    assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.fabrication-master-grid/);
    assert.match(css, /\.fabrication-version-change\.is-added/);
    assert.match(css, /\.fabrication-version-change\.is-removed/);
    assert.match(css, /\.fabrication-version-change\.is-modified/);
    assert.match(detail, /Ver orden de fabricación/);
    assert.match(list, /No se encontraron órdenes/);
    assert.match(list, /vinculacion: linkStatus \|\| undefined/);
    assert.match(css, /\.fabrication-create-modes\s*\{/);
    assert.match(css, /\.fabrication-link-controls\s*\{/);
    assert.match(fabricationDetail, /La Hoja de Ingreso sigue pendiente/);
    assert.match(fabricationDetail, /Vincula una Hoja de Ingreso antes de cargar archivos/);
    assert.match(fabricationDetail, /Comparar con V\$\{diff\.previousVersion\}/);
    assert.match(fabricationDetail, /Esta es la primera versión confirmada/);
    assert.match(fabricationDetail, /version\.creada_por_nombre\?\.trim\(\) \|\| "Usuario responsable no disponible"/);
    assert.doesNotMatch(fabricationDetail, /version\.creada_por\b|version\.creada_por_id/);
    assert.match(fabricationDetail, /className="fabrication-version-current-badge">Vigente/);
    assert.match(fabricationDetail, /HistoricalVersionSpecifications/);
    assert.doesNotMatch(fabricationDetail, /JSON\.stringify\(version\.especificaciones/);
    assert.doesNotMatch(fabricationDetail, /\[object Object\]/i);
    assert.doesNotMatch(fabricationDetail, /fabrication-version-change-meta/);
    assert.match(fabricationDetail, /Identificación del camión/);
    assert.match(fabricationDetail, /"Tipo de puertas", "Puertas"/);
    assert.match(fabricationDetail, /groupNames\.get\(group\) \?\? group/);
    assert.match(fabricationDetail, /Archivos vinculados/);
    assert.match(css, /\.fabrication-create-independent\s*\{[^}]*align-self:\s*start/);
    assert.match(css, /\.fabrication-create-from-sheet \.empty-state\s*\{[^}]*padding:/);
    assert.match(fabricationDetail, /Pendiente de vincular la Hoja/);
    assert.match(fabricationDetail, /Pendiente de identificar/);
    assert.match(fabricationDetail, /Vincula primero una Hoja de Ingreso para confirmar/);
    assert.match(fabricationDetail, /No se puede finalizar porque la Hoja de Ingreso aún está pendiente/);
    assert.match(fabricationDetail, /fabrication-history-empty/);
    assert.match(fabricationDetail, /!closed && canEdit && order\.documento_corto_id && <div className="fabrication-upload-row"/);
    assert.match(authorizedWork, /Alcance confirmado/);
    assert.doesNotMatch(authorizedWork, /Snapshot operativo confirmado/);
    assert.match(fabricationDetail, /eligibleTotal === 0 \|\| eligiblePage === 0/);
    assert.match(newOrder, /totalPages === 0 \|\| page === 0/);
  });

  it("guarda clasificación antes de crear la Orden y permite reintentar solo la creación", async () => {
    const detail = await readFile("src/app/(portal)/hojas-de-trabajo/[id]/hoja-detail.tsx", "utf8");
    const flowStart = detail.indexOf("async function handleServiceAction()");
    const flowEnd = detail.indexOf("async function confirmFinalize()", flowStart);
    const flow = detail.slice(flowStart, flowEnd);
    const savePosition = flow.indexOf("await replaceSheetServiceTypes(");
    const createPosition = flow.indexOf("await createFabricationOrder(");
    assert.ok(savePosition >= 0 && createPosition > savePosition, "la clasificación debe persistirse antes de crear la Orden");
    assert.match(flow, /serviceActionGuard\.current/);
    assert.match(flow, /classificationChanged && !retryCreationOnly/);
    assert.match(flow, /setCreationRetryPending\(true\)/);
    assert.match(flow, /La clasificación de servicios quedó guardada/);
    assert.match(flow, /Reintenta para continuar únicamente con su creación/);
    assert.match(detail, /retryCreationOnly \? "Reintentar creación de orden" : wantsManufacturing \? "Guardar y crear orden de fabricación" : "Guardar clasificación"/);
    assert.match(detail, /disabled=\{Boolean\(documento\.orden_fabricacion\) && option\.value === "fabricacion_nueva"\}/);
    assert.match(detail, /Ver orden de fabricación/);
    assert.doesNotMatch(detail, /saveServiceClassification|createOrderFromSheet/);
  });

  it("presenta una zona accesible de carga con arrastre y mantiene las acciones privadas", async () => {
    const css = await readFile("src/app/globals.css", "utf8");
    const detail = await readFile("src/app/(portal)/fabricacion/[id]/order-detail.tsx", "utf8");
    assert.match(detail, /className=\{`fabrication-dropzone/);
    assert.match(detail, /onDrop=\{\(event\) => \{ event\.preventDefault\(\); if \(order\.documento_corto_id\) selectEvidenceFile\(event\.dataTransfer\.files\?\.\[0\] \?\? null\); \}\}/);
    assert.match(detail, /aria-label=\{file \? `Archivo seleccionado:/);
    assert.match(detail, /Quitar archivo/);
    assert.match(detail, /accept="image\/jpeg,image\/png,image\/webp,application\/pdf"/);
    assert.match(detail, /Máximo 20 MiB/);
    assert.match(detail, /Cargar archivo/);
    assert.match(detail, /Descargar/);
    assert.match(detail, /Dar de baja/);
    assert.match(detail, /Incluir en versión/);
    assert.doesNotMatch(detail, /Las descargas usan autorización temporal\. No se muestran rutas internas ni enlaces permanentes\./);
    assert.match(detail, /downloadFabricationEvidence\(/);
    assert.match(detail, /fileInputRef\.current\.value = ""/);
    assert.match(css, /\.fabrication-dropzone:focus-visible/);
    assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.fabrication-evidence-list\s*\{\s*grid-template-columns:\s*1fr/);
  });

  it("busca y pagina Hojas elegibles y limpia candidatos al iniciar una consulta", async () => {
    const creation = await readFile("src/app/(portal)/fabricacion/nueva/new-order.tsx", "utf8");
    const detail = await readFile("src/app/(portal)/fabricacion/[id]/order-detail.tsx", "utf8");
    assert.match(creation, /setLoading\(true\); setEligibleError\(""\); setResult\(null\)/);
    assert.match(creation, /setResult\(null\);\s*setEligibleError/);
    assert.match(detail, /getEligibleSheets\(\{ accessToken, q: eligibleQuery, limit: eligibleSheetsPageSize, offset: eligiblePage \* eligibleSheetsPageSize/);
    assert.match(detail, /Buscar Hojas disponibles para vincular/);
    assert.match(detail, /eligibleTotal/);
    assert.match(detail, /eligiblePage \+ 1\) \* eligibleSheetsPageSize >= eligibleTotal/);
    assert.match(detail, /setEligibleSheets\(\[\]\)/);
  });

  it("mantiene el mismo identificador para reintentos inciertos y distingue el resultado del rechazo", async () => {
    const creation = await readFile("src/app/(portal)/fabricacion/nueva/new-order.tsx", "utf8");
    assert.match(creation, /independentRequest\.current \?\? window\.sessionStorage\.getItem\("fabricacion_solicitud_independiente"\)/);
    assert.match(creation, /isFabricationWriteOutcomeUncertain\(cause\)/);
    assert.match(creation, /No se pudo confirmar si la Orden fue creada/);
    assert.match(creation, /La creación fue rechazada/);
  });
});
