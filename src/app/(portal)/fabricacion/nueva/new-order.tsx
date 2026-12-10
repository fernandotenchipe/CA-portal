"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { usePortalAuth } from "@/components/portal-auth";
import { ApiError, getDocumentoCorto } from "@/lib/api";
import { canUseFabrication, createFabricationOrder, fabricationErrorMessage, getEligibleSheets, type EligibleSheet } from "@/lib/fabricacion";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const pageSize = 20;

async function sessionToken(): Promise<string> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new ApiError("No está configurada la autenticación.", 0);
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return data.session.access_token;
}

export function NewFabricationOrder() {
  const router = useRouter();
  const { state, signOut } = usePortalAuth();
  const permissions = state.status === "authenticated" ? state.profile.permisos : [];
  const canCreate = canUseFabrication(permissions, "crear");
  const [termInput, setTermInput] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ data: EligibleSheet[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [creatingId, setCreatingId] = useState("");
  const [uncertainId, setUncertainId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const guard = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => { setTerm(termInput.trim()); setPage(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [termInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      if (!canCreate) { setLoading(false); return; }
      setLoading(true); setError("");
      try {
        const data = await getEligibleSheets({ accessToken: await sessionToken(), q: term, limit: pageSize, offset: page * pageSize, signal: controller.signal });
        if (active) setResult(data);
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        setError(fabricationErrorMessage(cause, "No se pudieron consultar las Hojas elegibles."));
        if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; controller.abort(); };
  }, [canCreate, page, refresh, router, signOut, term]);

  async function create(sheet: EligibleSheet) {
    if (guard.current || uncertainId) return;
    guard.current = true; setCreatingId(sheet.documento_corto_id); setError(""); setNotice("");
    try {
      const order = await createFabricationOrder({ accessToken: await sessionToken(), sheetId: sheet.documento_corto_id });
      router.push("/fabricacion/" + order.id);
    } catch (cause) {
      setError(fabricationErrorMessage(cause, "No se pudo crear la Orden."));
      if (cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)) {
        setUncertainId(sheet.documento_corto_id);
        setNotice("La respuesta fue incierta. No vuelvas a crear la Orden hasta verificar el resultado.");
      } else if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
      else setRefresh((value) => value + 1);
    } finally { guard.current = false; setCreatingId(""); }
  }

  async function verifyCreation() {
    if (!uncertainId) return;
    setLoading(true); setError(""); setNotice("");
    try {
      const document = await getDocumentoCorto({ accessToken: await sessionToken(), documentoId: uncertainId });
      if (document.orden_fabricacion?.id) {
        router.replace("/fabricacion/" + document.orden_fabricacion.id);
        return;
      }
      setUncertainId("");
      setNotice("La Hoja sigue elegible y no tiene Orden. Puedes volver a intentarlo.");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(fabricationErrorMessage(cause, "No se pudo comprobar el resultado."));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { setLoading(false); }
  }

  const total = result?.total ?? 0;
  const totalPages = Math.ceil(total / pageSize);
  return <>
    <div className="fabrication-back-row"><Link className="text-link" href="/fabricacion">← Volver a órdenes</Link></div>
    <div className="page-heading">
      <div><p className="page-eyebrow">Nueva Orden</p><h1 className="page-title">Selecciona una Hoja de Ingreso</h1><p className="page-subtitle">Solo aparecen hojas abiertas clasificadas para fabricación nueva y sin orden vinculada.</p></div>
    </div>
    {!canCreate ? <div className="fabrication-message fabrication-error"><Icon name="shield" size={18} /><div><strong>Sin permiso para crear</strong><p>Tu perfil no puede crear Órdenes de Fabricación.</p></div></div> : <>
      {notice && <div className="callout success-callout" role="status"><Icon name="info" size={16} /><span>{notice}</span></div>}
      {error && <div className="fabrication-message fabrication-error" role="alert"><Icon name="info" size={18} /><div><strong>No se pudo crear la Orden</strong><p>{error}</p>{uncertainId && <button className="button-secondary" disabled={loading} onClick={() => void verifyCreation()} type="button">Verificar en la Hoja antes de reintentar</button>}</div></div>}
      <section className="panel fabrication-list-panel">
        <div className="fabrication-toolbar">
          <label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar Hojas elegibles" onChange={(event) => setTermInput(event.currentTarget.value)} placeholder="Buscar folio, cliente o serie" type="search" value={termInput} /></label>
          <button aria-label="Actualizar Hojas elegibles" className="button-secondary" disabled={loading || Boolean(uncertainId)} onClick={() => setRefresh((value) => value + 1)} type="button">Actualizar</button>
        </div>
        <div className="table-wrap"><table className="data-table fabrication-eligible-table"><thead><tr><th>Hoja</th><th>Cliente</th><th>Unidad</th><th>Tipo y año</th><th></th></tr></thead><tbody>
          {loading ? <tr><td className="list-state-cell" colSpan={5}><div className="loading-inline"><span className="spinner" />Buscando Hojas elegibles…</div></td></tr>
            : !result?.data.length ? <tr><td className="list-state-cell" colSpan={5}><div className="empty-state"><span className="empty-icon"><Icon name="clipboard" size={21} /></span><strong>{term ? "No se encontraron Hojas elegibles" : "No hay Hojas elegibles"}</strong><p>La Hoja debe estar abierta, tener Fabricación nueva en su clasificación y no contar ya con una Orden.</p>{!term && <Link className="button-secondary" href="/hojas-de-trabajo">Ir a Hojas de Ingreso</Link>}</div></td></tr>
              : result.data.map((sheet) => <tr key={sheet.documento_corto_id}>
                <td><span className="unit-serial">{sheet.folio_fisico}</span></td>
                <td><span className="client-name">{sheet.cliente_nombre || "Sin cliente asociado"}</span></td>
                <td><span className="client-name">{sheet.numero_serie}</span><span className="client-secondary">{[sheet.marca, sheet.modelo].filter(Boolean).join(" ") || "Camión"}</span></td>
                <td>{[sheet.tipo_camion, sheet.anio].filter(Boolean).join(" · ") || "—"}</td>
                <td><button className="button-primary row-edit-button" disabled={Boolean(creatingId) || Boolean(uncertainId)} onClick={() => void create(sheet)} type="button">{creatingId === sheet.documento_corto_id ? "Creando…" : "Crear orden"}</button></td>
              </tr>)}
        </tbody></table></div>
        {result && !loading && <div className="pagination-row"><p className="pagination-summary">{total} {total === 1 ? "Hoja elegible" : "Hojas elegibles"}</p><div className="pagination-controls"><button className="button-secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)} type="button">Anterior</button><span className="page-number">{totalPages ? (page + 1) + " / " + totalPages : "0 / 0"}</span><button className="button-secondary" disabled={page + 1 >= totalPages} onClick={() => setPage((value) => value + 1)} type="button">Siguiente</button></div></div>}
      </section>
    </>}
  </>;
}
