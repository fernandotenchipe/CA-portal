"use client";

import { Icon } from "@/components/icon";
import { usePortalAuth } from "@/components/portal-auth";

export function IdentityCard() {
  const { state, refresh } = usePortalAuth();

  if (state.status === "loading") {
    return <section className="panel identity-card"><span className="spinner" /><p>Validando la identidad de tu sesión…</p></section>;
  }

  if (state.status !== "authenticated") {
    return <section className="panel identity-card" role="alert"><Icon name="shield" size={22} /><h2>No se pudo confirmar la identidad</h2><p>{state.status === "error" ? state.message : "Inicia sesión para consultar tu identidad."}</p><button className="button-secondary" onClick={() => void refresh()} type="button">Reintentar</button></section>;
  }

  return <>
    <div className="page-heading"><div><p className="page-eyebrow">Consulta temporal</p><h1 className="page-title">Mi identidad en CA-portal</h1><p className="page-subtitle">Datos de la sesión autenticada, validados por el backend.</p></div></div>
    <section aria-labelledby="identity-title" className="panel identity-card">
      <div className="identity-card-heading"><span className="metric-icon"><Icon name="shield" size={19} /></span><div><h2 id="identity-title">Perfil activo</h2><p>El backend resolvió esta identidad desde el token de la sesión.</p></div><span className="status-pill identity-active"><i className="status-dot" />Activo</span></div>
      <dl className="identity-details">
        <div><dt>UUID autenticado</dt><dd><code className="identity-uuid" aria-label="UUID del usuario autenticado">{state.profile.id}</code></dd></div>
        <div><dt>Rol</dt><dd>{state.profile.rol.nombre} <span>({state.profile.rol.codigo})</span></dd></div>
      </dl>
      <p className="identity-note">El UUID es el <code>sub</code> de la sesión validada y coincide con el perfil que el backend encontró en <code>public.usuarios</code>. El backend también comprobó que el perfil y su rol están activos. No se muestra ni se copia ningún token.</p>
    </section>
  </>;
}
