"use client";

import { useState } from "react";
import type { EstadoInventario } from "@/lib/api";

export interface InventoryCaptureRow {
  id: string;
  label: string;
  state: EstadoInventario | null;
  observations: string;
  additional?: boolean;
}

const states: Array<{ value: EstadoInventario | null; label: string; aria: string }> = [
  { value: null, label: "—", aria: "Sin capturar" },
  { value: "presente", label: "Sí", aria: "Presente" },
  { value: "ausente", label: "No", aria: "Ausente" },
  { value: "no_aplica", label: "N/A", aria: "No aplica" },
];

export function InventoryCaptureList({ rows, disabled, onStateChange, onObservationsChange }: {
  rows: InventoryCaptureRow[];
  disabled: boolean;
  onStateChange: (id: string, state: EstadoInventario | null) => void;
  onObservationsChange: (id: string, observations: string) => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return <div className="inventory-capture-grid">
    {rows.map((row) => {
      const hasObservation = Boolean(row.observations.trim());
      const isOpen = Boolean(open[row.id]);
      return <article className="inventory-capture-row" key={row.id}>
        <div className="inventory-capture-heading"><strong>{row.label}</strong>{row.additional && <small>Adicional</small>}</div>
        <div className="inventory-capture-controls">
          <div aria-label={`Estado de ${row.label}`} className="inventory-state-actions" role="group">
            {states.map((state) => <button aria-label={`${row.label}: ${state.aria}`} aria-pressed={row.state === state.value} className={row.state === state.value ? "is-selected" : ""} disabled={disabled} key={state.aria} onClick={() => onStateChange(row.id, state.value)} title={state.aria} type="button">{state.label}</button>)}
          </div>
          <button aria-expanded={isOpen} aria-label={`${hasObservation ? "Editar" : "Agregar"} observación: ${row.label}`} className={`inventory-observation-toggle${hasObservation ? " has-observation" : ""}`} disabled={disabled} onClick={() => setOpen((current) => ({ ...current, [row.id]: !current[row.id] }))} title={hasObservation ? "Ya tiene observación" : "Agregar observación"} type="button">{hasObservation ? "Nota •" : "Nota +"}</button>
        </div>
        {isOpen && <label className="inventory-observation-editor"><span>Observación</span><textarea disabled={disabled} onChange={(event) => onObservationsChange(row.id, event.currentTarget.value)} placeholder="Daños u otras notas" rows={2} value={row.observations} /></label>}
      </article>;
    })}
  </div>;
}
