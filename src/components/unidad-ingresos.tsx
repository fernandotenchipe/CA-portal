"use client";

import Link from "next/link";
import { useState } from "react";
import { getDocumentosCortos, type DocumentoCorto, type Unidad } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

function dateLabel(value: string | null) {
  if (!value) return "Fecha no disponible";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Fecha no disponible" : new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(date);
}

export function UnidadIngresos({ unidad, canConsultHistory }: { unidad: Unidad; canConsultHistory: boolean }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [items, setItems] = useState<DocumentoCorto[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (loaded || loading) return;
    setLoading(true);
    setError(null);
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("auth");
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError || !data.session?.access_token) throw new Error("auth");
      const rows: DocumentoCorto[] = [];
      let offset = 0;
      let total = 0;
      do {
        const result = await getDocumentosCortos({ accessToken: data.session.access_token, unidadId: unidad.id, limit: 100, offset });
        rows.push(...result.data);
        total = result.total;
        offset += result.data.length;
        if (!result.data.length) break;
      } while (offset < total);
      setItems(rows);
      setLoaded(true);
    } catch {
      setError("No se pudo cargar el historial de ingresos.");
    } finally { setLoading(false); }
  }

  if (!canConsultHistory) return <span className="muted-value">Sin permiso para consultar ingresos</span>;
  return <div className="unit-intake-history">
    <button aria-expanded={open} className="text-button" onClick={() => void toggle()} type="button">{open ? "Ocultar ingresos" : "Historial de ingresos"}</button>
    {open && <div className="unit-intake-history-content" aria-live="polite">
      {loading ? <span>Cargando historial…</span> : error ? <span role="alert">{error}</span> : items.length ? <ul>{items.map((item) => <li key={item.id}><Link href={`/hojas-de-trabajo/${item.id}`}>{item.folio_fisico}</Link><span>{dateLabel(item.fecha_documento ?? item.creado_en)}</span><span>{item.estado_trabajo === "finalizado" ? "Finalizado" : "En construcción"}{item.cancelado_en ? " · Cancelado" : ""}</span></li>)}</ul> : <span>No hay ingresos registrados para este vehículo.</span>}
    </div>}
  </div>;
}
