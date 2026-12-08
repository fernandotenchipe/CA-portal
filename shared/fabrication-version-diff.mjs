import { PLATFORM_COMPONENTS } from "./fabrication-platform-components.mjs";

export function compareConfirmedFabricationVersions(previous, current) {
  const oldSpecs = previous?.especificaciones ?? {};
  const newSpecs = current.especificaciones ?? {};
  const changes = [];
  const dimensions = [
    { key: "largo_pies", label: "Largo exterior", unit: "pies" },
    { key: "ancho_pies", label: "Ancho exterior", unit: "pies" },
    { key: "alto_metros", label: "Alto exterior", unit: "metros" },
  ];
  const plainValue = (value) => value === null || value === undefined || value === "" ? null
    : typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : null;
  const displayValue = (value) => value ?? "Sin capturar";
  const addScalarChange = (key, section, label, oldRaw, newRaw, format = (value) => value) => {
    const oldValue = plainValue(oldRaw);
    const newValue = plainValue(newRaw);
    if (oldValue === newValue) return;
    changes.push({ key, section, label, kind: oldValue === null ? "added" : newValue === null ? "removed" : "modified",
      previousValue: format(displayValue(oldValue)), currentValue: format(displayValue(newValue)) });
  };
  const stateValue = (raw) => {
    if (typeof raw === "string") return { state: raw, quantity: undefined, hasQuantity: false };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { state: null, quantity: undefined, hasQuantity: false };
    return { state: typeof raw.estado === "string" ? raw.estado : null, quantity: raw.cantidad, hasQuantity: Object.hasOwn(raw, "cantidad") };
  };
  const stateLabel = (value) => value === "incluido" ? "Incluido" : value === "no_aplica" ? "No aplica" : value === "pendiente" ? "Pendiente" : "Sin capturar";
  const kindForState = (oldState, newState) => oldState !== "incluido" && newState === "incluido" ? "added"
    : oldState === "incluido" && newState !== "incluido" ? "removed" : "modified";
  const fileCategoryLabel = (value) => value === "fotografia" ? "Fotografía" : value === "plano" ? "Plano" : value === "documento_tecnico" ? "Documento técnico" : "Archivo";
  const fileLabel = (file) => `${plainValue(file.nombre_archivo) ?? "Archivo adjunto"} · ${fileCategoryLabel(file.categoria)}`;
  const fileMap = (version) => new Map((version.archivos ?? []).flatMap((file) => typeof file.id === "string" ? [[file.id, file]] : []));

  if (previous) {
    for (const dimension of dimensions) addScalarChange(`dimension:${dimension.key}`, "Dimensiones exteriores", dimension.label,
      oldSpecs.dimensiones?.[dimension.key], newSpecs.dimensiones?.[dimension.key], (value) => value === "Sin capturar" ? value : `${value} ${dimension.unit}`);
    addScalarChange("tipo_carroceria", "Identificación", "Tipo de carrocería", oldSpecs.tipo_carroceria, newSpecs.tipo_carroceria);
    for (const component of PLATFORM_COMPONENTS) {
      const oldValue = stateValue(oldSpecs.componentes?.[component.key]);
      const newValue = stateValue(newSpecs.componentes?.[component.key]);
      const oldQuantity = plainValue(oldValue.quantity);
      const newQuantity = plainValue(newValue.quantity);
      const quantityChanged = (oldValue.hasQuantity || newValue.hasQuantity) && oldQuantity !== newQuantity;
      if (oldValue.state === newValue.state && !quantityChanged) continue;
      const oldText = `Estado: ${stateLabel(oldValue.state)}${oldValue.hasQuantity || newValue.hasQuantity ? ` · Cantidad: ${displayValue(oldQuantity)}` : ""}`;
      const newText = `Estado: ${stateLabel(newValue.state)}${oldValue.hasQuantity || newValue.hasQuantity ? ` · Cantidad: ${displayValue(newQuantity)}` : ""}`;
      changes.push({ key: `component:${component.key}`, section: component.group, label: component.label,
        kind: kindForState(oldValue.state, newValue.state), previousValue: oldText, currentValue: newText });
    }
    addScalarChange("observaciones", "Instrucciones", "Observaciones", oldSpecs.observaciones, newSpecs.observaciones);
    addScalarChange("especificaciones_especiales", "Instrucciones", "Especificaciones especiales", oldSpecs.especificaciones_especiales, newSpecs.especificaciones_especiales);
    const oldFiles = fileMap(previous);
    const newFiles = fileMap(current);
    for (const [id, file] of oldFiles) {
      const next = newFiles.get(id);
      if (!next) changes.push({ key: `file:removed:${id}`, section: "Archivos de la versión", label: fileLabel(file), kind: "removed", previousValue: "Incluido", currentValue: "Retirado" });
      else if (fileLabel(file) !== fileLabel(next)) changes.push({ key: `file:modified:${id}`, section: "Archivos de la versión", label: "Archivo adjunto", kind: "modified", previousValue: fileLabel(file), currentValue: fileLabel(next) });
    }
    for (const [id, file] of newFiles) if (!oldFiles.has(id)) changes.push({ key: `file:added:${id}`, section: "Archivos de la versión", label: fileLabel(file), kind: "added", previousValue: "No incluido", currentValue: "Incluido" });
  }
  return { isInitial: previous === null && current.numero_version === 1, previousVersion: previous?.numero_version ?? null,
    currentVersion: current.numero_version, confirmedAt: current.creada_en, responsible: null, changes };
}

export function buildConfirmedFabricationVersionDiffs(versions) {
  const ordered = [...versions].sort((a, b) => a.numero_version - b.numero_version);
  return ordered.map((version, index) => compareConfirmedFabricationVersions(index > 0 ? ordered[index - 1] ?? null : null, version));
}
