import { buildFabricationPrintDocument, type FabricationVersion } from "@/lib/fabricacion";

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function FabricationPrintView({ version }: { version: FabricationVersion }) {
  const document = buildFabricationPrintDocument(version);
  const grouped = new Map<string, typeof document.componentes>();
  for (const item of document.componentes) grouped.set(item.group, [...(grouped.get(item.group) ?? []), item]);

  return <section aria-label="Documento de fabricación para impresión" className="fabrication-print-view">
    <header className="fabrication-print-header">
      <div className="fabrication-print-brand"><img alt="" src="/carrocerias-aguirre-logo.png" /><span>Orden de Fabricación</span></div>
      <h1>{document.folio}</h1>
      <div><strong>Versión vigente V{document.version}</strong><span>{dateLabel(document.fecha)}</span></div>
    </header>
    <section className="fabrication-print-identification">
      <h2>Identificación</h2>
      <dl>
        <div><dt>Hoja de Ingreso</dt><dd>{document.folioHoja || "—"}</dd></div>
        <div><dt>Tipo de carrocería</dt><dd>{document.tipoCarroceria || "—"}</dd></div>
        {document.camion.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
      </dl>
    </section>
    <section>
      <h2>Dimensiones exteriores</h2>
      <dl className="fabrication-print-dimensions">{document.dimensiones.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
    </section>
    {[...grouped].map(([group, items]) => <section className="fabrication-print-components" key={group}>
      <h2>{group}</h2>
      <ul>{items.map((item) => <li key={item.label}><strong>{item.label}</strong><span>{item.state}{item.quantity === undefined ? "" : ` · Cantidad: ${item.quantity}`}</span></li>)}</ul>
    </section>)}
    {document.observaciones && <section><h2>Observaciones</h2><p className="fabrication-print-notes">{document.observaciones}</p></section>}
    {document.especificacionesEspeciales && <section><h2>Especificaciones especiales</h2><p className="fabrication-print-notes">{document.especificacionesEspeciales}</p></section>}
  </section>;
}
