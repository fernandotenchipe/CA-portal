"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { EmptyState, PageHeading } from "@/components/ui";
import { usePortalAuth } from "@/components/portal-auth";
import { ApiError, getAllUnidadesForCliente, getClientes, type ApiPage, type Cliente, type Unidad } from "@/lib/api";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icon";
import { ClienteForm } from "@/components/cliente-form";
import { canEditCliente } from "@/lib/clientes-form";
import { canConsultUnidades } from "@/lib/unidades-form";
import { canUseHojas } from "@/lib/hojas-form";
import { UnidadIngresos } from "@/components/unidad-ingresos";

const pageSize = 20;

function readableDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function asApiError(error: unknown): ApiError {
  return error instanceof ApiError
    ? error
    : new ApiError("No se pudo cargar la información de clientes.", 0);
}

function ClienteUnidades({ clienteId, canConsultHistory }: { clienteId: string; canConsultHistory: boolean }) {
  const [units, setUnits] = useState<Unidad[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const client = getSupabaseBrowserClient();
    void Promise.resolve().then(async () => {
      if (!client) throw new Error("auth");
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError || !data.session?.access_token) throw new Error("session");
      return getAllUnidadesForCliente({ accessToken: data.session.access_token, clienteId, signal: controller.signal });
    }).then(setUnits).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [clienteId]);
  if (error) return <p role="alert">No se pudieron cargar los vehículos asociados.</p>;
  if (!units) return <p aria-live="polite">Cargando vehículos…</p>;
  if (!units.length) return <p>Este cliente aún no tiene vehículos asociados.</p>;
  return <div className="directory-associated-units">{units.map((unit) => <article className="directory-associated-unit" key={unit.id}>
    <strong>{unit.numero_serie}</strong><span>{[unit.tipo_camion, unit.marca, unit.modelo, unit.anio && String(unit.anio), unit.placas && `Placas ${unit.placas}`, unit.color && `Color ${unit.color}`, unit.chasis && `Chasis ${unit.chasis}`].filter(Boolean).join(" · ") || "Sin datos descriptivos"}</span><UnidadIngresos unidad={unit} canConsultHistory={canConsultHistory} />
  </article>)}</div>;
}

export function ClientesList({ embedded = false }: { embedded?: boolean }) {
  const router = useRouter();
  const { state: authState, signOut } = usePortalAuth();
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [result, setResult] = useState<ApiPage<Cliente> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingCliente, setEditingCliente] = useState<Cliente | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [expandedClienteId, setExpandedClienteId] = useState<string | null>(null);

  const canEdit = authState.status === "authenticated" && canEditCliente(authState.profile.permisos);
  const canConsultUnits = authState.status === "authenticated" && canConsultUnidades(authState.profile.permisos);
  const canConsultHistory = authState.status === "authenticated" && canUseHojas(authState.profile.permisos, authState.profile.rol.codigo, "consultar");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextQuery = queryInput.trim();
      setQuery(nextQuery);
      setPageIndex(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadClients() {
      setLoading(true);
      setError(null);
      try {
        const supabase = getSupabaseBrowserClient();
        if (!supabase) throw new ApiError("No está configurada la conexión de autenticación.", 0);

        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw new ApiError("No se pudo recuperar la sesión de Supabase.", 0);
        if (!sessionData.session?.access_token) throw new ApiError("La sesión venció. Inicia sesión nuevamente.", 401);

        let page: ApiPage<Cliente>;
        try {
          page = await getClientes({
            accessToken: sessionData.session.access_token,
            query,
            limit: pageSize,
            offset: pageIndex * pageSize,
            signal: controller.signal,
          });
        } catch (requestError) {
          const apiError = asApiError(requestError);
          if (apiError.status !== 401 || controller.signal.aborted) throw apiError;

          const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
          if (refreshError || !refreshed.session?.access_token) throw apiError;
          page = await getClientes({
            accessToken: refreshed.session.access_token,
            query,
            limit: pageSize,
            offset: pageIndex * pageSize,
            signal: controller.signal,
          });
        }

        if (active) setResult(page);
      } catch (requestError) {
        if (active && !controller.signal.aborted) setError(asApiError(requestError));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadClients();
    return () => {
      active = false;
      controller.abort();
    };
  }, [pageIndex, query, retryCount]);

  const totalPages = result ? Math.ceil(result.total / pageSize) : 0;
  const firstVisible = result && result.data.length > 0 ? result.offset + 1 : 0;
  const lastVisible = result ? Math.min(result.offset + result.data.length, result.total) : 0;

  async function leaveExpiredSession() {
    await signOut();
    router.replace("/login");
  }

  function handleSaved(cliente: Cliente) {
    const wasEditing = editingCliente !== null;
    setFormOpen(false);
    setEditingCliente(null);
    setSuccessNotice(wasEditing ? `Se actualizaron los datos de “${cliente.nombre}”.` : null);
    setQueryInput("");
    setQuery("");
    setPageIndex(0);
    setResult(null);
    setRetryCount((count) => count + 1);
  }

  return (
    <>
      {!embedded && <PageHeading
        description="Consulta y organiza la información de las personas y empresas atendidas por el taller."
        eyebrow="Directorio"
        title="Clientes"
      />}
      {successNotice && <div className="callout success-callout" role="status"><Icon name="check" size={16} /><span>{successNotice}</span><button aria-label="Cerrar confirmación" className="notice-dismiss" onClick={() => setSuccessNotice(null)} type="button"><Icon name="close" size={15} /></button></div>}
      <div className="toolbar-row">
        <label className="search-field">
          <Icon name="search" size={16} />
          <input
            aria-label="Buscar cliente"
            onChange={(event) => setQueryInput(event.currentTarget.value)}
            placeholder="Buscar por nombre, RFC, correo o teléfono"
            type="search"
            value={queryInput}
          />
        </label>
        <p className="list-hint">Busca en nombre, razón social y datos de contacto.</p>
      </div>

      <section aria-labelledby="clientes-list-title" className="panel">
        <div className="panel-header">
          <div><h2 id="clientes-list-title">Directorio de clientes</h2><p>Listado actualizado desde el sistema</p></div>
          <span className="status-pill" aria-live="polite">
            <i className="status-dot" />
            {loading ? "Cargando" : result ? `${result.total} ${result.total === 1 ? "cliente" : "clientes"}` : "Sin datos"}
          </span>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Cliente</th>
                <th scope="col">Razón social</th>
                <th scope="col">Teléfono</th>
                <th scope="col">Correo</th>
                <th scope="col">Estado</th>
                <th scope="col">Registro</th>
                <th scope="col">Vehículos</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="list-state-cell" colSpan={8}><span aria-label="Cargando clientes" className="table-loading"><i className="spinner" />Cargando clientes…</span></td></tr>
              ) : error ? (
                <tr>
                  <td className="list-state-cell" colSpan={8}>
                    <div className="list-error" role="alert">
                      <span className="empty-icon"><Icon name={error.status === 401 || error.status === 403 ? "shield" : "activity"} size={21} /></span>
                      <strong>{error.status === 401 ? "Sesión no disponible" : error.status === 403 ? "Acceso denegado" : "No se pudo cargar el listado"}</strong>
                      <p>{error.message}</p>
                      {error.status === 401
                        ? <button className="button-primary" onClick={() => void leaveExpiredSession()}>Iniciar sesión nuevamente</button>
                        : <button className="button-secondary" onClick={() => setRetryCount((count) => count + 1)}>Reintentar</button>}
                    </div>
                  </td>
                </tr>
              ) : result?.data.length ? (
                result.data.map((cliente) => (
                  <Fragment key={cliente.id}><tr>
                    <td><strong className="client-name">{cliente.nombre}</strong>{cliente.rfc && <span className="client-secondary">RFC: {cliente.rfc}</span>}</td>
                    <td>{cliente.razon_social || <span className="muted-value">—</span>}</td>
                    <td>{cliente.telefono || <span className="muted-value">—</span>}</td>
                    <td>{cliente.correo || <span className="muted-value">—</span>}</td>
                    <td><span className={`status-pill client-status ${cliente.activo ? "is-active" : "is-inactive"}`}><i className="status-dot" />{cliente.activo ? "Activo" : "Inactivo"}</span></td>
                    <td>{readableDate(cliente.creado_en)}</td>
                    <td>{canConsultUnits ? <button aria-expanded={expandedClienteId === cliente.id} className="button-secondary row-edit-button" onClick={() => setExpandedClienteId((current) => current === cliente.id ? null : cliente.id)} type="button">{expandedClienteId === cliente.id ? "Ocultar" : "Ver vehículos"}</button> : <span className="muted-value">Sin permiso</span>}</td>
                    <td><button aria-label={`Editar ${cliente.nombre}`} className="button-secondary row-edit-button" disabled={!canEdit} onClick={() => { setEditingCliente(cliente); setSuccessNotice(null); setFormOpen(true); }} title={canEdit ? `Editar ${cliente.nombre}` : "Tu cuenta no tiene permiso para editar clientes"} type="button">Editar</button></td>
                  </tr>{expandedClienteId === cliente.id && <tr><td className="directory-expansion-cell" colSpan={8}><ClienteUnidades clienteId={cliente.id} canConsultHistory={canConsultHistory} /></td></tr>}</Fragment>
                ))
              ) : (
                <tr>
                  <td className="empty-cell" colSpan={8}>
                    <EmptyState
                      icon="users"
                      title={query ? "No encontramos clientes" : "Aún no hay clientes registrados"}
                      description={query ? "Prueba con otro nombre, RFC, correo o teléfono." : "Cuando se registren clientes, aparecerán en este directorio."}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {result && !error && result.total > 0 && (
          <nav aria-label="Paginación de clientes" className="pagination-row">
            <span className="pagination-summary">Mostrando <strong>{firstVisible}–{lastVisible}</strong> de <strong>{result.total}</strong></span>
            <div className="pagination-controls">
              <button aria-label="Página anterior" className="button-secondary" disabled={loading || pageIndex === 0} onClick={() => setPageIndex((page) => Math.max(0, page - 1))}>← Anterior</button>
              <span aria-live="polite" className="page-number">{pageIndex + 1} / {totalPages}</span>
              <button aria-label="Página siguiente" className="button-secondary" disabled={loading || pageIndex + 1 >= totalPages} onClick={() => setPageIndex((page) => page + 1)}>Siguiente →</button>
            </div>
          </nav>
        )}
      </section>
      {formOpen && editingCliente && <ClienteForm key={editingCliente.id} cliente={editingCliente} mode="edit" onCancel={() => setFormOpen(false)} onSaved={handleSaved} />}
    </>
  );
}
