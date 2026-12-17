"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { usePortalAuth } from "@/components/portal-auth";
import { ApiError, getDocumentoCorto } from "@/lib/api";
import { canUseFabrication, createFabricationOrder, fabricationErrorMessage, getEligibleSheets, getFabricationOrder, isFabricationWriteOutcomeUncertain, type EligibleSheet } from "@/lib/fabricacion";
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
  const [eligibleError, setEligibleError] = useState("");
  const [creationError, setCreationError] = useState("");
  const [creationNotice, setCreationNotice] = useState("");
  const [creationUncertain, setCreationUncertain] = useState(false);
  const [independentUncertain, setIndependentUncertain] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const guard = useRef(false);
  const independentRequest = useRef<string | null>(null);

  async function createIndependent() {
    if (guard.current || creatingId) return;
    guard.current = true; setCreatingId("independent"); setCreationError(""); setCreationNotice(""); setCreationUncertain(false); setIndependentUncertain(false);
    const requestId = independentRequest.current ?? window.sessionStorage.getItem("fabricacion_solicitud_independiente") ?? crypto.randomUUID();
    independentRequest.current = requestId; window.sessionStorage.setItem("fabricacion_solicitud_independiente", requestId);
    try {
      const order = await createFabricationOrder({ accessToken: await sessionToken(), requestId });
      independentRequest.current = null;
      window.sessionStorage.removeItem("fabricacion_solicitud_independiente");
      router.push("/fabricacion/" + order.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { setCreationError("La creación fue rechazada: " + fabricationErrorMessage(cause)); await signOut(); router.replace("/login"); }
      else if (isFabricationWriteOutcomeUncertain(cause)) {
        setCreationUncertain(true); setIndependentUncertain(true);
        setCreationNotice("No se pudo confirmar si la Orden fue creada. Se conservará la misma solicitud para verificar o reintentar sin duplicarla.");
        try {
          const order = await getFabricationOrder({ accessToken: await sessionToken(), orderId: requestId });
          independentRequest.current = null; window.sessionStorage.removeItem("fabricacion_solicitud_independiente"); router.push("/fabricacion/" + order.id);
        } catch (verificationError) {
          if (verificationError instanceof ApiError && verificationError.status === 404) {
            setCreationNotice("La Orden aún no aparece. Puedes reintentar; se usará la misma solicitud idempotente.");
          } else {
            setCreationNotice("No se pudo confirmar si la Orden fue creada ni consultar su estado. Conservamos la solicitud; vuelve a verificar antes de iniciar otra.");
          }
        }
      } else {
        independentRequest.current = null; window.sessionStorage.removeItem("fabricacion_solicitud_independiente");
        setCreationError("La creación fue rechazada: " + fabricationErrorMessage(cause, "La solicitud no fue aceptada por el backend."));
      }
    } finally { guard.current = false; setCreatingId(""); }
  }

  async function verifyIndependentCreation() {
    const requestId = independentRequest.current ?? window.sessionStorage.getItem("fabricacion_solicitud_independiente");
    if (!requestId || loading) return;
    setLoading(true); setCreationNotice("");
    try {
      const order = await getFabricationOrder({ accessToken: await sessionToken(), orderId: requestId });
      independentRequest.current = null; window.sessionStorage.removeItem("fabricacion_solicitud_independiente");
      router.replace("/fabricacion/" + order.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) setCreationNotice("La Orden aún no aparece. Reintenta con la misma solicitud para conservar la idempotencia.");
      else setCreationNotice("No se pudo comprobar el resultado. La solicitud original se conserva para reintentar sin duplicar.");
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { setLoading(false); }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { setTerm(termInput.trim()); setPage(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [termInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      if (!canCreate) { setLoading(false); return; }
      setLoading(true); setEligibleError(""); setResult(null);
      try {
        const data = await getEligibleSheets({ accessToken: await sessionToken(), q: term, limit: pageSize, offset: page * pageSize, signal: controller.signal });
        if (active) setResult(data);
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        setResult(null);
        setEligibleError(fabricationErrorMessage(cause, "No se pudieron consultar las Hojas elegibles."));
        if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; controller.abort(); };
  }, [canCreate, page, refresh, router, signOut, term]);

  async function create(sheet: EligibleSheet) {
    if (guard.current || uncertainId) return;
    guard.current = true; setCreatingId(sheet.documento_corto_id); setCreationError(""); setCreationNotice(""); setCreationUncertain(false); setIndependentUncertain(false);
    try {
      const order = await createFabricationOrder({ accessToken: await sessionToken(), sheetId: sheet.documento_corto_id });
      router.push("/fabricacion/" + order.id);
    } catch (cause) {
      if (isFabricationWriteOutcomeUncertain(cause)) {
        setCreationUncertain(true);
        setUncertainId(sheet.documento_corto_id);
        setCreationNotice("No se pudo confirmar si la Orden fue creada. Verifica la Hoja antes de reintentar.");
      } else {
        setCreationError("La creación fue rechazada: " + fabricationErrorMessage(cause, "La solicitud no fue aceptada por el backend."));
        if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
        else setRefresh((value) => value + 1);
      }
    } finally { guard.current = false; setCreatingId(""); }
  }

  async function verifyCreation() {
    if (!uncertainId) return;
    setLoading(true); setCreationError(""); setCreationNotice("");
    try {
      const document = await getDocumentoCorto({ accessToken: await sessionToken(), documentoId: uncertainId });
      if (document.orden_fabricacion?.id) {
        router.replace("/fabricacion/" + document.orden_fabricacion.id);
        return;
      }
      setUncertainId("");
      setCreationUncertain(false);
      setCreationNotice("La Hoja sigue elegible y no tiene Orden; puedes reintentar la creación.");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setCreationNotice("No se pudo verificar el resultado: " + fabricationErrorMessage(cause, "intenta nuevamente."));
      if (cause instanceof ApiError && cause.status === 401) { await signOut(); router.replace("/login"); }
    } finally { setLoading(false); }
  }

  const total = result?.total ?? 0;
  const totalPages = Math.ceil(total / pageSize);
  return <>
    <div className="fabrication-back-row"><Link className="text-link" href="/fabricacion">← Volver a órdenes</Link></div>
    <div className="page-heading">
      <div><p className="page-eyebrow">Nueva Orden</p><h1 className="page-title">Crear Orden de Fabricación</h1><p className="page-subtitle">Puedes comenzar sin Hoja de Ingreso y vincularla cuando llegue el camión.</p></div>
    </div>
    {!canCreate ? <div className="fabrication-message fabrication-error"><Icon name="shield" size={18} /><div><strong>Sin permiso para crear</strong><p>Tu perfil no puede crear Órdenes de Fabricación.</p></div></div> : <>
      {creationError && <div className="fabrication-message fabrication-error" role="alert"><Icon name="info" size={18} /><div><strong>La creación fue rechazada</strong><p>{creationError}</p></div></div>}
      {creationNotice && <div className={creationUncertain ? "fabrication-message fabrication-error" : "callout success-callout"} role={creationUncertain ? "alert" : "status"}><Icon name="info" size={16} /><div><strong>{creationUncertain ? "Resultado de creación incierto" : "Estado de la solicitud"}</strong><p>{creationNotice}</p>{independentUncertain && <button className="button-secondary" disabled={loading} onClick={() => void verifyIndependentCreation()} type="button">Verificar resultado</button>}{uncertainId && <button className="button-secondary" disabled={loading} onClick={() => void verifyCreation()} type="button">Verificar en la Hoja</button>}</div></div>}
      {eligibleError && <div className="fabrication-message fabrication-error" role="alert"><Icon name="info" size={18} /><div><strong>No se pudieron consultar las Hojas</strong><p>{eligibleError}</p></div></div>}
      <section className="fabrication-create-modes" aria-label="Modalidad de creación">
      <article className="panel fabrication-create-mode fabrication-create-independent"><div><p className="page-eyebrow">Opción 1</p><h2>Comenzar sin Hoja de Ingreso</h2><p>Registra las instrucciones de la plataforma y guarda un borrador. Vincularás la Hoja cuando llegue el camión.</p></div><button className="button-primary" disabled={Boolean(creatingId)} onClick={() => void createIndependent()} type="button">{creatingId === "independent" ? "Creando…" : independentUncertain ? "Reintentar con la misma solicitud" : "Crear orden independiente"}</button></article>
      <section className="panel fabrication-create-mode fabrication-create-from-sheet">
        <div className="fabrication-panel-heading"><div><p className="page-eyebrow">Opción 2</p><h2>Comenzar desde una Hoja de Ingreso</h2><p>Elige una Hoja abierta que tenga Fabricación nueva y todavía no cuente con una Orden.</p></div></div>
        <div className="fabrication-toolbar">
          <label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar Hojas disponibles" onChange={(event) => setTermInput(event.currentTarget.value)} placeholder="Buscar folio, cliente o serie" type="search" value={termInput} /></label>
          <button aria-label="Actualizar Hojas disponibles" className="button-secondary" disabled={loading || Boolean(uncertainId)} onClick={() => setRefresh((value) => value + 1)} type="button">Actualizar</button>
        </div>
        <div className="table-wrap"><table className="data-table fabrication-eligible-table"><thead><tr><th>Hoja</th><th>Cliente</th><th>Unidad</th><th>Tipo y año</th><th></th></tr></thead><tbody>
          {loading ? <tr><td className="list-state-cell" colSpan={5}><div className="loading-inline"><span className="spinner" />Buscando Hojas disponibles…</div></td></tr>
            : eligibleError ? <tr><td className="list-state-cell" colSpan={5}><div className="empty-state"><strong>No se muestran candidatos porque falló la consulta.</strong><p>Actualiza la lista para volver a consultar.</p></div></td></tr>
            : !result?.data.length ? <tr><td className="list-state-cell" colSpan={5}><div className="empty-state"><span className="empty-icon"><Icon name="clipboard" size={21} /></span><strong>{term ? "No se encontraron Hojas disponibles" : "No hay Hojas disponibles"}</strong><p>Se muestran Hojas abiertas con Fabricación nueva y sin una Orden vinculada.</p>{!term && <Link className="button-secondary" href="/hojas-de-trabajo">Ir a Hojas de Ingreso</Link>}</div></td></tr>
              : result.data.map((sheet) => <tr key={sheet.documento_corto_id}>
                <td><span className="unit-serial">{sheet.folio_fisico}</span></td>
                <td><span className="client-name">{sheet.cliente_nombre || "Sin cliente asociado"}</span></td>
                <td><span className="client-name">{sheet.numero_serie}</span><span className="client-secondary">{[sheet.marca, sheet.modelo].filter(Boolean).join(" ") || "Camión"}</span></td>
                <td>{[sheet.tipo_camion, sheet.anio].filter(Boolean).join(" · ") || "—"}</td>
                <td><button className="button-primary row-edit-button" disabled={Boolean(creatingId) || Boolean(uncertainId)} onClick={() => void create(sheet)} type="button">{creatingId === sheet.documento_corto_id ? "Creando…" : "Crear orden"}</button></td>
              </tr>)}
        </tbody></table></div>
        {result && !loading && <div className="pagination-row"><p className="pagination-summary">{total} {total === 1 ? "Hoja disponible" : "Hojas disponibles"}</p><div className="pagination-controls"><button className="button-secondary" disabled={totalPages === 0 || page === 0} onClick={() => setPage((value) => value - 1)} type="button">Anterior</button><span className="page-number">{totalPages ? (page + 1) + " / " + totalPages : "0 / 0"}</span><button className="button-secondary" disabled={totalPages === 0 || page + 1 >= totalPages} onClick={() => setPage((value) => value + 1)} type="button">Siguiente</button></div></div>}
      </section>
      </section>
    </>}
  </>;
}
