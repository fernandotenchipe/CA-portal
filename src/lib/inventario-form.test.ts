import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ChecklistItem, InventarioItem } from "./api.ts";
import { countCapturedInventoryItems, createInventoryElementPayload, draftsFromInventory, getDirtyInventoryChanges, orderInventoryItems, patchInventoryDraft, saveInventoryChanges } from "./inventario-form.ts";

function item(id: string, checklistId: string | null, state: InventarioItem["estado_codigo"] = null, notes: string | null = null): InventarioItem {
  return { id, checklist_elemento_id: checklistId, codigo_snapshot: `INTERNAL_${id}`, etiqueta_snapshot: `Accesorio ${id}`, estado_codigo: state, estado_etiqueta_snapshot: state, observaciones: notes };
}

test("ordena por el orden publicado y conserva adicionales al final sin ordenar por código", () => {
  const items = [item("late", "catalog-2"), item("extra-z", null), item("early", "catalog-1"), item("extra-a", null)];
  const checklist: ChecklistItem[] = [
    { id: "catalog-1", codigo: "VESTIDURAS", etiqueta: "Vestiduras", orden: 1 },
    { id: "catalog-2", codigo: "TAPETES", etiqueta: "Tapetes", orden: 2 },
  ];
  assert.deepEqual(orderInventoryItems(items, checklist).map(({ id }) => id), ["early", "late", "extra-z", "extra-a"]);
});

test("conserva los 20 elementos y respeta el orden aunque la respuesta llegue invertida", () => {
  const checklist: ChecklistItem[] = Array.from({ length: 20 }, (_, index) => ({ id: `catalog-${index + 1}`, codigo: `CODE_${index + 1}`, etiqueta: `Elemento ${index + 1}`, orden: index + 1 }));
  const returned = [...checklist].reverse().map((element) => ({ ...item(element.etiqueta.replace("Elemento ", "id-"), element.id), etiqueta_snapshot: element.etiqueta }));
  const ordered = orderInventoryItems(returned, checklist);
  assert.equal(ordered.length, 20);
  assert.deepEqual(ordered.map(({ etiqueta_snapshot }) => etiqueta_snapshot), checklist.map(({ etiqueta }) => etiqueta));
});

test("prepara la captura de Nueva hoja en el orden oficial y conserva NULL y observaciones", () => {
  const checklist: ChecklistItem[] = Array.from({ length: 20 }, (_, index) => ({ id: `item-${index + 1}`, codigo: `INTERNAL_${index + 1}`, etiqueta: `Accesorio ${index + 1}`, orden: index + 1 }));
  const drafts = { "item-1": { estado_codigo: "presente" as const, observaciones: "" }, "item-2": { estado_codigo: null, observaciones: "Vidrio estrellado" } };
  const payload = createInventoryElementPayload([...checklist].reverse(), drafts);
  assert.equal(payload.length, 20);
  assert.deepEqual(payload.map(({ checklist_elemento_id }) => checklist_elemento_id), checklist.map(({ id }) => id));
  assert.equal(payload[0].estado_codigo, "presente");
  assert.equal(payload[1].estado_codigo, null);
  assert.equal(payload[1].observaciones, "Vidrio estrellado");
  assert.equal(payload[2].estado_codigo, null);
});

test("agrega accesorios adicionales al final sin alterar el checklist oficial", () => {
  const checklist: ChecklistItem[] = [{ id: "item-1", codigo: "A", etiqueta: "A", orden: 1 }, { id: "item-2", codigo: "B", etiqueta: "B", orden: 2 }];
  const payload = createInventoryElementPayload(checklist, {}, [{ id: "additional-0", codigo: "EXTRA", etiqueta: "Accesorio extra", estado_codigo: "no_aplica", observaciones: "" }]);
  assert.deepEqual(payload.map((row) => row.checklist_elemento_id ?? row.elemento_adicional?.codigo), ["item-1", "item-2", "EXTRA"]);
  assert.deepEqual(payload[2], { elemento_adicional: { codigo: "EXTRA", etiqueta: "Accesorio extra" }, estado_codigo: "no_aplica", observaciones: null });
});

test("cuenta NULL como pendiente y presente, ausente y no_aplica como capturados", () => {
  const items = [item("0", "a"), item("1", "b", "presente"), item("2", "c", "ausente"), item("3", "d", "no_aplica")];
  assert.equal(countCapturedInventoryItems(items), 3);
});

test("actualizar estado conserva observaciones y el borrador las conserva al construir cambios", () => {
  const original = item("one", "cat-1", null, "Golpe lateral");
  const drafts = draftsFromInventory([original]);
  drafts.one = patchInventoryDraft(drafts.one, { estado_codigo: "ausente" });
  assert.equal(drafts.one.observaciones, "Golpe lateral");
  assert.deepEqual(getDirtyInventoryChanges([original], drafts), [{ id: "one", payload: { estado_codigo: "ausente", observaciones: "Golpe lateral" } }]);
});

test("guarda cambios con concurrencia limitada, elimina duplicados y reporta fallos individuales para reintento", async () => {
  const changes = ["ok-1", "bad", "ok-2", "bad"].map((id) => ({ id, payload: { estado_codigo: "presente" as const, observaciones: null } }));
  const calls: string[] = [];
  let active = 0;
  let peak = 0;
  const progress: number[] = [];
  const first = await saveInventoryChanges(changes, async ({ id }) => {
    calls.push(id); active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    if (id === "bad") throw new Error("fallo individual");
  }, (done) => progress.push(done), 2);
  assert.equal(peak, 2);
  assert.deepEqual(new Set(calls), new Set(["ok-1", "bad", "ok-2"]));
  assert.deepEqual(new Set(first.saved.map(({ id }) => id)), new Set(["ok-1", "ok-2"]));
  assert.deepEqual(first.failed.map(({ id }) => id), ["bad"]);
  assert.equal(progress.at(-1), 3);

  const retryCalls: string[] = [];
  const retryChanges = changes.filter(({ id }) => first.failed.some((failure) => failure.id === id));
  const retry = await saveInventoryChanges(retryChanges, async ({ id }) => { retryCalls.push(id); }, undefined, 2);
  assert.deepEqual(retryCalls, ["bad"]);
  assert.deepEqual(retry, { saved: [{ id: "bad", value: undefined }], failed: [] });
});

test("la grilla de captura declara dos columnas de escritorio y una columna móvil", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const form = readFileSync(new URL("../app/(portal)/hojas-de-trabajo/hojas-list.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/(portal)/hojas-de-trabajo/nueva/page.tsx", import.meta.url), "utf8");
  assert.match(css, /\.inventory-capture-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.inventory-capture-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(css, /\.inventory-capture-row\s*\{[^}]*min-height:\s*43px/);
  assert.match(css, /\.hoja-create-fields\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
  assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.hoja-create-fields\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /@media\s*\(max-width:\s*430px\)[\s\S]*?\.hoja-create-fields\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(route, /<HojasList createPage\s*\/>/);
  for (const label of ["Escribe manualmente la serie dos veces", "Teléfono", "Correo", "Número de serie", "Tipo de camión", "Marca", "Modelo", "Año", "Placas", "Color", "Chasis"]) assert.ok(form.includes(label), `falta el dato ${label}`);
  assert.match(form, /version\.codigo === "CA_GENERAL"/);
  assert.doesNotMatch(form, /version\.codigo === "CA_GENERAL" && version\.version === 1/);
  assert.doesNotMatch(form, /\{version\.nombre\} · v\{version\.version\}/);
});
