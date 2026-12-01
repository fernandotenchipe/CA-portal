import type { ChecklistItem, EstadoInventario, InventarioItem } from "./api";

export interface InventarioDraft {
  estado_codigo: EstadoInventario | null;
  observaciones: string;
}

export interface InventarioChange {
  id: string;
  payload: { estado_codigo: EstadoInventario | null; observaciones: string | null };
}

export interface InventarioSaveFailure {
  id: string;
  error: unknown;
}

export interface InventarioSaveResult<T> {
  saved: Array<{ id: string; value: T }>;
  failed: InventarioSaveFailure[];
}

export function draftFromInventoryItem(item: InventarioItem): InventarioDraft {
  return { estado_codigo: item.estado_codigo, observaciones: item.observaciones ?? "" };
}

export function draftsFromInventory(items: InventarioItem[]): Record<string, InventarioDraft> {
  return Object.fromEntries(items.map((item) => [item.id, draftFromInventoryItem(item)]));
}

export interface AdditionalInventoryDraft extends InventarioDraft { id: string; codigo: string; etiqueta: string; }

export function createInventoryElementPayload(checklistItems: ChecklistItem[], drafts: Record<string, InventarioDraft>, additional: AdditionalInventoryDraft[] = []): Array<{ checklist_elemento_id?: string; elemento_adicional?: { codigo: string; etiqueta: string }; estado_codigo: EstadoInventario | null; observaciones: string | null }> {
  const catalog = [...checklistItems].sort((left, right) => left.orden - right.orden).map((item) => {
    const draft = drafts[item.id] ?? { estado_codigo: null, observaciones: "" };
    return { checklist_elemento_id: item.id, estado_codigo: draft.estado_codigo, observaciones: draft.observaciones.trim() || null };
  });
  return [...catalog, ...additional.map((item) => ({ elemento_adicional: { codigo: item.codigo.trim(), etiqueta: item.etiqueta.trim() }, estado_codigo: item.estado_codigo, observaciones: item.observaciones.trim() || null }))];
}

export function patchInventoryDraft(draft: InventarioDraft, patch: Partial<InventarioDraft>): InventarioDraft {
  return { ...draft, ...patch };
}

export function countCapturedInventoryItems(items: InventarioItem[]): number {
  return items.reduce((count, item) => count + (item.estado_codigo === null ? 0 : 1), 0);
}

export function orderInventoryItems(items: InventarioItem[], checklistItems: ChecklistItem[] | undefined): InventarioItem[] {
  if (!checklistItems?.length) return [...items];
  const orderById = new Map(checklistItems.map((item) => [item.id, item.orden]));
  const originalOrder = new Map(items.map((item, index) => [item.id, index]));
  return [...items].sort((left, right) => {
    const leftOrder = left.checklist_elemento_id ? orderById.get(left.checklist_elemento_id) : undefined;
    const rightOrder = right.checklist_elemento_id ? orderById.get(right.checklist_elemento_id) : undefined;
    if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder;
    if (leftOrder !== undefined) return -1;
    if (rightOrder !== undefined) return 1;
    return (originalOrder.get(left.id) ?? 0) - (originalOrder.get(right.id) ?? 0);
  });
}

export function getDirtyInventoryChanges(items: InventarioItem[], drafts: Record<string, InventarioDraft>): InventarioChange[] {
  return items.flatMap((item) => {
    const draft = drafts[item.id] ?? draftFromInventoryItem(item);
    const observations = draft.observaciones.trim() || null;
    if (draft.estado_codigo === item.estado_codigo && observations === item.observaciones) return [];
    return [{ id: item.id, payload: { estado_codigo: draft.estado_codigo, observaciones: observations } }];
  });
}

export async function saveInventoryChanges<T>(
  changes: InventarioChange[],
  save: (change: InventarioChange) => Promise<T>,
  onProgress?: (completed: number, total: number) => void,
  concurrency = 4,
): Promise<InventarioSaveResult<T>> {
  const uniqueChanges = [...new Map(changes.map((change) => [change.id, change])).values()];
  const saved: Array<{ id: string; value: T }> = [];
  const failed: InventarioSaveFailure[] = [];
  let next = 0;
  let completed = 0;
  const workerCount = Math.min(uniqueChanges.length, Math.max(1, Math.floor(concurrency)));

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (next < uniqueChanges.length) {
      const index = next++;
      const change = uniqueChanges[index];
      try {
        const value = await save(change);
        saved.push({ id: change.id, value });
      } catch (error) {
        failed.push({ id: change.id, error });
      } finally {
        completed += 1;
        onProgress?.(completed, uniqueChanges.length);
      }
    }
  }));

  return { saved, failed };
}
