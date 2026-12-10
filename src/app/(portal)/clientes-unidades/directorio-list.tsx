"use client";

import { useState } from "react";
import { Icon } from "@/components/icon";
import { ClientesList } from "../clientes/clientes-list";
import { UnidadesList } from "../unidades/unidades-list";

type Section = "clientes" | "vehiculos";

export function DirectorioList({ defaultSection = "clientes" }: { defaultSection?: Section }) {
  const [section, setSection] = useState<Section>(defaultSection);
  return <>
    <div className="page-heading"><div><p className="page-eyebrow">Directorio</p><h1 className="page-title">Clientes y unidades</h1><p className="page-subtitle">Consulta y edita clientes y vehículos, y revisa el historial de ingresos por vehículo.</p></div></div>
    <div aria-label="Secciones del directorio" className="directory-tabs" role="tablist">
      <button aria-selected={section === "clientes"} className={`directory-tab${section === "clientes" ? " is-active" : ""}`} id="directory-clients-tab" onClick={() => setSection("clientes")} role="tab" type="button"><Icon name="users" size={17} />Clientes</button>
      <button aria-selected={section === "vehiculos"} className={`directory-tab${section === "vehiculos" ? " is-active" : ""}`} id="directory-units-tab" onClick={() => setSection("vehiculos")} role="tab" type="button"><Icon name="truck" size={17} />Vehículos</button>
    </div>
    <section aria-labelledby={section === "clientes" ? "directory-clients-tab" : "directory-units-tab"} className="directory-tab-panel" role="tabpanel">
      {section === "clientes" ? <ClientesList embedded /> : <UnidadesList embedded />}
    </section>
  </>;
}
