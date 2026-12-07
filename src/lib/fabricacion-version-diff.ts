import { PLATFORM_COMPONENTS, type FabricationSpecs, type FabricationVersion } from "./fabricacion.ts";

export type FabricationVersionChangeKind = "added" | "removed" | "modified";

export interface FabricationVersionChange {
  key: string;
  section: string;
  label: string;
  kind: FabricationVersionChangeKind;
  previousValue: string;
  currentValue: string;
}

export interface FabricationVersionDiff {
  isInitial: boolean;
  previousVersion: number | null;
  currentVersion: number;
  confirmedAt: string;
  responsible: string | null;
  changes: FabricationVersionChange[];
}

const dimensions = [
  { key: "largo_pies", label: "Largo exterior", unit: "pies" },
  { key: "ancho_pies", label: "Ancho exterior", unit: "pies" },
  { key: "alto_metros", label: "Alto exterior", unit: "metros" },
] as const;

function plainValue(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function displayValue(value: string | null): string {
  return value ?? "Sin capturar";
}

function addScalarChange(
  changes: FabricationVersionChange[],
  key: string,
  section: string,
  label: string,
  previous: unknown,
  current: unknown,
  format: (value: string) => string = (value) => value,
) {
  const oldValue = plainValue(previous);
  const newValue = plainValue(current);
  if (oldValue === newValue) return;
  changes.push({
    key,
    section,
    label,
    kind: oldValue === null ? "added" : newValue === null ? "removed" : "modified",
    previousValue: format(displayValue(oldValue)),
    currentValue: format(displayValue(newValue)),
  });
}

function stateValue(raw: unknown): { state: string | null; quantity: unknown; hasQuantity: boolean } {
  if (typeof raw === "string") return { state: raw, quantity: undefined, hasQuantity: false };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { state: null, quantity: undefined, hasQuantity: false };
  const record = raw as Record<string, unknown>;
  const state = typeof record.estado === "string" ? record.estado : null;
  return { state, quantity: record.cantidad, hasQuantity: Object.hasOwn(record, "cantidad") };
}

function componentStateLabel(value: string | null): string {
  if (value === "incluido") return "Incluido";
  if (value === "no_aplica") return "No aplica";
  if (value === "pendiente") return "Pendiente";
  return "Sin capturar";
}

function changeKind(previous: string | null, current: string | null): FabricationVersionChangeKind {
  if (previous !== "incluido" && current === "incluido") return "added";
  if (previous === "incluido" && current !== "incluido") return "removed";
  return "modified";
}

function fileCategoryLabel(value: unknown): string {
  if (value === "fotografia") return "Fotografía";
  if (value === "plano") return "Plano";
  if (value === "documento_tecnico") return "Documento técnico";
  return "Archivo";
}

function fileLabel(file: Record<string, unknown>): string {
  const name = plainValue(file.nombre_archivo) ?? "Archivo adjunto";
  return `${name} · ${fileCategoryLabel(file.categoria)}`;
}

function fileMap(version: FabricationVersion): Map<string, Record<string, unknown>> {
  return new Map((version.archivos ?? []).flatMap((file) => typeof file.id === "string" ? [[file.id, file as unknown as Record<string, unknown>]] : []));
}

/**
 * Compara dos snapshots confirmados. La UI debe invocarla con las filas de
 * GET /ordenes-fabricacion/:id/versiones, que devuelve solo versiones inmutables.
 */
export function compareConfirmedFabricationVersions(
  previous: FabricationVersion | null,
  current: FabricationVersion,
): FabricationVersionDiff {
  const oldSpecs: FabricationSpecs = previous?.especificaciones ?? {};
  const newSpecs = current.especificaciones ?? {};
  const changes: FabricationVersionChange[] = [];

  if (previous) {
    for (const dimension of dimensions) {
      const oldValue = oldSpecs.dimensiones?.[dimension.key];
      const newValue = newSpecs.dimensiones?.[dimension.key];
      addScalarChange(changes, `dimension:${dimension.key}`, "Dimensiones exteriores", dimension.label, oldValue, newValue,
        (value) => value === "Sin capturar" ? value : `${value} ${dimension.unit}`);
    }
    addScalarChange(changes, "tipo_carroceria", "Identificación", "Tipo de carrocería", oldSpecs.tipo_carroceria, newSpecs.tipo_carroceria);

    for (const component of PLATFORM_COMPONENTS) {
      const oldComponent = stateValue(oldSpecs.componentes?.[component.key]);
      const newComponent = stateValue(newSpecs.componentes?.[component.key]);
      const oldQuantity = plainValue(oldComponent.quantity);
      const newQuantity = plainValue(newComponent.quantity);
      const quantityChanged = (oldComponent.hasQuantity || newComponent.hasQuantity) && oldQuantity !== newQuantity;
      if (oldComponent.state === newComponent.state && !quantityChanged) continue;
      const oldText = `Estado: ${componentStateLabel(oldComponent.state)}${oldComponent.hasQuantity || newComponent.hasQuantity ? ` · Cantidad: ${displayValue(oldQuantity)}` : ""}`;
      const newText = `Estado: ${componentStateLabel(newComponent.state)}${oldComponent.hasQuantity || newComponent.hasQuantity ? ` · Cantidad: ${displayValue(newQuantity)}` : ""}`;
      changes.push({
        key: `component:${component.key}`,
        section: component.group,
        label: component.label,
        kind: changeKind(oldComponent.state, newComponent.state),
        previousValue: oldText,
        currentValue: newText,
      });
    }

    addScalarChange(changes, "observaciones", "Instrucciones", "Observaciones", oldSpecs.observaciones, newSpecs.observaciones);
    addScalarChange(changes, "especificaciones_especiales", "Instrucciones", "Especificaciones especiales", oldSpecs.especificaciones_especiales, newSpecs.especificaciones_especiales);

    const oldFiles = fileMap(previous);
    const newFiles = fileMap(current);
    for (const [id, file] of oldFiles) {
      const next = newFiles.get(id);
      if (!next) {
        changes.push({ key: `file:removed:${id}`, section: "Archivos de la versión", label: fileLabel(file), kind: "removed", previousValue: "Incluido", currentValue: "Retirado" });
      } else if (fileLabel(file) !== fileLabel(next)) {
        changes.push({ key: `file:modified:${id}`, section: "Archivos de la versión", label: "Archivo adjunto", kind: "modified", previousValue: fileLabel(file), currentValue: fileLabel(next) });
      }
    }
    for (const [id, file] of newFiles) {
      if (!oldFiles.has(id)) changes.push({ key: `file:added:${id}`, section: "Archivos de la versión", label: fileLabel(file), kind: "added", previousValue: "No incluido", currentValue: "Incluido" });
    }
  }

  return {
    isInitial: previous === null && current.numero_version === 1,
    previousVersion: previous?.numero_version ?? null,
    currentVersion: current.numero_version,
    confirmedAt: current.creada_en,
    responsible: null,
    changes,
  };
}

export function buildConfirmedFabricationVersionDiffs(versions: FabricationVersion[]): FabricationVersionDiff[] {
  const ordered = [...versions].sort((a, b) => a.numero_version - b.numero_version);
  return ordered.map((version, index) => compareConfirmedFabricationVersions(index > 0 ? ordered[index - 1] ?? null : null, version));
}
