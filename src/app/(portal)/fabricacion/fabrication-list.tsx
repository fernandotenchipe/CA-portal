"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePortalAuth } from "@/components/portal-auth";
import { Icon } from "@/components/icon";
import { ApiError } from "@/lib/api";
import { canUseFabrication, fabricationErrorMessage, getFabricationList, type FabricationListRow } from "@/lib/fabricacion";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const pageSize = 20;

async function accessToken(): Promise<string> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new ApiError("No está configurada la autenticación.", 0);
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);
  return data.session.access_token;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(value));
}

function stateLabel(row: FabricationListRow) {
  if (row.cancelada) return "Cancelada";
  return row.estado === "finalizado" ? "Fabricación terminada" : "En construcción";
}

export function FabricationList() {
  const router = useRouter();
  const { state, signOut } = usePortalAuth();
  const permissions = state.status === "authenticated" ? state.profile.permisos : [];
  const canRead = canUseFabrication(permissions, "consultar");
  const canCreate = canUseFabrication(permissions, "crear");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [cancelled, setCancelled] = useState("");
  const [linkStatus, setLinkStatus] = useState<"" | "vinculada" | "pendiente">("");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<FabricationListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(queryInput.trim()); setPage(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      if (!canRead) { setLoading(false); return; }
      setLoading(true); setError("");
      try {
        const result = await getFabricationList({
          accessToken: await accessToken(), q: query, estado: status || undefined,
          cancelada: cancelled === "" ? "" : cancelled === "true", vinculacion: linkStatus || undefined,
          limit: pageSize, offset: page * pageSize, signal: controller.signal,
        });
        if (active) { setRows(result.data); setTotal(result.total); }
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        setError(fabricationErrorMessage(cause, "No se pudo cargar el listado."));
        if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; controller.abort(); };
  }, [canRead, cancelled, linkStatus, page, query, refresh, router, signOut, status]);

  const totalPages = Math.ceil(total / pageSize);
  return <>
    <div className="page-heading">
      <div><p className="page-eyebrow">Producción</p><h1 className="page-title">Órdenes de fabricación</h1><p className="page-subtitle">Consulta las órdenes y su avance, vinculadas o pendientes de vincular a una Hoja de Ingreso.</p></div>
      <Link aria-disabled={!canCreate} className={"button-primary" + (canCreate ? "" : " is-disabled")} href={canCreate ? "/fabricacion/nueva" : "/fabricacion"} onClick={(event) => { if (!canCreate) event.preventDefault(); }} title={canCreate ? "Crear desde una Hoja disponible" : "Tu cuenta no tiene permiso para crear órdenes"}><Icon name="plus" size={16} />Nueva orden</Link>
    </div>
    <section className="panel fabrication-list-panel" aria-label="Listado de órdenes">
      <div className="fabrication-toolbar">
        <label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar órdenes" onChange={(event) => setQueryInput(event.currentTarget.value)} placeholder="Buscar folio, cliente o serie" type="search" value={queryInput} /></label>
        <label className="fabrication-filter"><span>Estado</span><select onChange={(event) => { setStatus(event.currentTarget.value); setPage(0); }} value={status}><option value="">Todos</option><option value="en_construccion">En construcción</option><option value="finalizado">Fabricación terminada</option></select></label>
        <label className="fabrication-filter"><span>Cancelación</span><select onChange={(event) => { setCancelled(event.currentTarget.value); setPage(0); }} value={cancelled}><option value="">Todas</option><option value="false">No canceladas</option><option value="true">Canceladas</option></select></label>
        <label className="fabrication-filter"><span>Hoja de Ingreso</span><select onChange={(event) => { setLinkStatus(event.currentTarget.value as "" | "vinculada" | "pendiente"); setPage(0); }} value={linkStatus}><option value="">Todas</option><option value="vinculada">Vinculadas</option><option value="pendiente">Pendientes de vincular</option></select></label>
        <button aria-label="Actualizar listado" className="button-secondary fabrication-refresh" disabled={loading} onClick={() => setRefresh((value) => value + 1)} type="button">Actualizar</button>
      </div>
      {!canRead ? <div className="fabrication-message fabrication-error"><Icon name="shield" size={18} /><div><strong>Sin permiso de consulta</strong><p>Se requiere el permiso de consulta de Órdenes de Fabricación.</p></div></div>
        : error ? <div className="fabrication-message fabrication-error" role="alert"><Icon name="info" size={18} /><div><strong>No se pudo cargar</strong><p>{error}</p><button className="text-link" onClick={() => setRefresh((value) => value + 1)} type="button">Reintentar consulta</button></div></div>
          : <div className="table-wrap"><table className="data-table fabrication-table"><thead><tr><th>Orden</th><th>Hoja vinculada</th><th>Cliente y camión</th><th>Carrocería</th><th>Estado</th><th>Versión</th><th>Creación</th><th></th></tr></thead>
            <tbody>{loading ? <tr><td className="list-state-cell" colSpan={8}><div className="loading-inline"><span className="spinner" />Cargando órdenes…</div></td></tr>
              : !rows.length ? <tr><td className="list-state-cell" colSpan={8}><div className="empty-state"><span className="empty-icon"><Icon name="factory" size={22} /></span><strong>{query || status || cancelled || linkStatus ? "No se encontraron órdenes" : "Aún no hay órdenes"}</strong><p>{query || status || cancelled || linkStatus ? "Prueba otra búsqueda o cambia los filtros." : "Las órdenes aparecerán aquí al crearlas, desde una Hoja de Ingreso o de forma independiente."}</p></div></td></tr>
                : rows.map((row) => <tr key={row.id}>
                  <td><span className="unit-serial">{row.folio_digital}</span><span className="client-secondary">Actualizada {dateLabel(row.actualizado_en)}</span></td>
                  <td>{row.documento_corto_id ? <Link className="text-link" href={"/hojas-de-trabajo/" + row.documento_corto_id}>{row.folio_fisico}</Link> : <span className="status-pill is-progress">Pendiente de vincular</span>}</td>
                  <td><span className="client-name">{row.cliente_nombre || "Sin cliente asociado"}</span><span className="client-secondary">{row.numero_serie ? `${row.numero_serie} · ` : ""}{[row.marca, row.modelo].filter(Boolean).join(" ") || (row.numero_serie ? "Camión" : "Vehículo pendiente")}</span></td>
                  <td>Plataforma</td>
                  <td><span className={"status-pill fabrication-status " + (row.cancelada ? "is-canceled" : row.estado === "finalizado" ? "is-done" : "is-progress")}><i className="status-dot" />{stateLabel(row)}</span></td>
                  <td>{row.ultima_version ? "V" + row.ultima_version : <span className="muted-value">Sin confirmar</span>}</td>
                  <td>{dateLabel(row.creado_en)}</td>
                  <td><Link className="button-secondary row-edit-button" href={"/fabricacion/" + row.id}>Abrir</Link></td>
                </tr>)}
            </tbody>
          </table></div>}
      {canRead && !error && !loading && <div className="pagination-row"><p className="pagination-summary">Mostrando <strong>{rows.length ? page * pageSize + 1 : 0}–{Math.min(page * pageSize + rows.length, total)}</strong> de <strong>{total}</strong></p><div className="pagination-controls"><button className="button-secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)} type="button">Anterior</button><span className="page-number">{totalPages ? (page + 1) + " / " + totalPages : "0 / 0"}</span><button className="button-secondary" disabled={page + 1 >= totalPages} onClick={() => setPage((value) => value + 1)} type="button">Siguiente</button></div></div>}
    </section>
  </>;
}
