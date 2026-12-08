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
export interface FabricationVersionSnapshot {
  id?: string;
  numero_version: number;
  creada_en: string;
  creada_por_nombre?: string | null;
  especificaciones: object;
  archivos?: Array<{ id?: string; nombre_archivo?: string; categoria?: string }>;
}
export function compareConfirmedFabricationVersions(previous: FabricationVersionSnapshot | null, current: FabricationVersionSnapshot): FabricationVersionDiff;
export function buildConfirmedFabricationVersionDiffs(versions: FabricationVersionSnapshot[]): FabricationVersionDiff[];
