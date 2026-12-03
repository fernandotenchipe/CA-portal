import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
  MAX_FABRICATION_EVIDENCE_BYTES, PLATFORM_COMPONENTS, buildFabricationPrintDocument, canUploadFabricationEvidence, canUseFabrication, completePlatformSpecifications, confirmFabrication, createFabricationOrder,
  fabricationErrorMessage, getFabricationList, getSheetServiceTypes, isFabricationVersion, logFabricationPrint,
  sameFabricationDraft, saveFabricationDraft, updateSelectedId, updateServiceTypes, validateFabricationEvidenceFile, validatePlatformDraft, validateServiceSelection,
} from "./fabricacion.ts";
import { ApiError } from "./api.ts";

describe("contrato de interfaz de fabricación", () => {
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

  it("arma el documento solo con el snapshot confirmado y omite componentes pendientes", () => {
    const longNotes = "Detalle de taller. ".repeat(120);
    const version = {
      id: "version-id-private", numero_version: 2, version_esquema: 1, revision_borrador: 5,
      creada_en: "2026-12-03T10:30:00.000Z", es_excepcional: false, archivos: [],
      contexto_snapshot: {
        orden_id: "order-id-private", folio_fabricacion: "0003",
        hoja_trabajo: { id: "sheet-id-private", folio: "HC-52" },
        cliente: { id: "client-id-private", nombre: "Cliente del snapshot", razon_social: "Razón del snapshot" },
        camion: { id: "truck-id-private", numero_serie: "SERIE-SNAPSHOT", marca: "Marca snapshot", modelo: "Modelo snapshot" },
      },
      especificaciones: {
        tipo_carroceria: "plataforma" as const,
        dimensiones: { largo_pies: 20, ancho_pies: 8, alto_metros: 2.4 },
        componentes: { banderolas: "incluido" as const, sirena_reversa: "pendiente" as const, focos_laterales: { estado: "incluido" as const, cantidad: 4 } },
        observaciones: longNotes, especificaciones_especiales: "Solo versión 2",
      },
    };
    const document = buildFabricationPrintDocument(version);
    assert.equal(document.folio, "#0003");
    assert.equal(document.folioHoja, "HC-52");
    assert.equal(document.cliente, "Cliente del snapshot");
    assert.equal(document.camion.find((item) => item.label === "Número de serie")?.value, "SERIE-SNAPSHOT");
    assert.deepEqual(document.componentes.map((item) => item.label), ["Focos laterales", "Banderolas"]);
    assert.equal(document.componentes[0]?.quantity, 4);
    assert.equal(document.observaciones, longNotes);
    assert.equal(JSON.stringify(document).includes("private"), false);
    assert.equal(JSON.stringify(document).includes("pendiente"), false);
    for (const count of [0, 1, 15, PLATFORM_COMPONENTS.length]) {
      const selected = Object.fromEntries(PLATFORM_COMPONENTS.slice(0, count).map((item) => [item.key, "incluido" as const]));
      const variant = buildFabricationPrintDocument({ ...version, especificaciones: { ...version.especificaciones, componentes: selected } });
      assert.equal(variant.componentes.length, count);
    }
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
      const page = await getFabricationList({ accessToken: "opaque-session", q: "ABC", estado: "en_construccion", limit: 25, offset: 50 });
      assert.deepEqual(page.data, []);
      assert.equal(page.total, 0);
      assert.equal(requests[1].url, "/backend-api/ordenes-fabricacion?limit=25&offset=50&q=ABC&estado=en_construccion");
    } finally {
      globalThis.fetch = originalFetch;
    }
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
    assert.match(css, /\.fabrication-master-grid\s*\{[^}]*grid-template-columns/);
    assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.fabrication-master-grid/);
    assert.match(detail, /Ver orden de fabricación/);
    assert.match(list, /No se encontraron órdenes/);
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
    assert.match(detail, /onDrop=\{\(event\) => \{ event\.preventDefault\(\); selectEvidenceFile\(event\.dataTransfer\.files\?\.\[0\] \?\? null\); \}\}/);
    assert.match(detail, /aria-label=\{file \? `Archivo seleccionado:/);
    assert.match(detail, /Quitar archivo/);
    assert.match(detail, /accept="image\/jpeg,image\/png,image\/webp,application\/pdf"/);
    assert.match(detail, /Máximo 20 MiB/);
    assert.match(detail, /Cargar archivo privado/);
    assert.match(detail, /Descargar/);
    assert.match(detail, /Dar de baja/);
    assert.match(detail, /Incluir en versión/);
    assert.doesNotMatch(detail, /Las descargas usan autorización temporal\. No se muestran rutas internas ni enlaces permanentes\./);
    assert.match(detail, /downloadFabricationEvidence\(/);
    assert.match(detail, /fileInputRef\.current\.value = ""/);
    assert.match(css, /\.fabrication-dropzone:focus-visible/);
    assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.fabrication-evidence-list\s*\{\s*grid-template-columns:\s*1fr/);
  });
});
