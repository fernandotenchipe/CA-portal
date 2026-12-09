"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Icon } from "@/components/icon";
import { PageHeading } from "@/components/ui";
import {
  bodyTypes, demoAccessories, demoCatalogPrices, demoPriceHistory, demoQuotes, loadMockQuotes,
  saveMockQuote, updateMockQuote, vehicleFamilies, type BodyType, type CatalogAccessory,
  type CatalogPrice, type MockQuote, type QuoteLine, type VehicleFamily,
} from "@/lib/catalogo-cotizaciones-mock";
import "./catalogo-cotizaciones.css";

const currency = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const dateText = (value: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(`${value}T12:00:00`));
const subtotal = (quote: Pick<MockQuote, "family" | "body" | "length" | "chassisExtension" | "accessories">) => {
  const product = demoCatalogPrices.find((row) => row.family === quote.family && row.body === quote.body && row.length === quote.length && row.chassisExtension === quote.chassisExtension);
  return (product?.price ?? 0) + quote.accessories.reduce((sum, line) => sum + line.price, 0);
};

function DemoNotice() {
  return <div className="cq-demo-notice"><Icon name="info" size={16} /><span><strong>Datos demostrativos.</strong> Estos registros y montos son solo para revisar la interfaz; no son precios comerciales ni cotizaciones válidas.</span></div>;
}

function CatalogTabs({ active, onChange }: { active: string; onChange: (tab: string) => void }) {
  const tabs = [{ id: "carrocerias", label: "Carrocerías y precios", href: "#carrocerias" }, { id: "accesorios", label: "Accesorios y adicionales", href: "#accesorios" }, { id: "historial", label: "Historial de precios", href: "#historial" }];
  return <div aria-label="Secciones del catálogo" className="cq-tabs" role="tablist">{tabs.map((tab) => <button aria-controls="catalog-panel" aria-selected={active === tab.id} className={active === tab.id ? "active" : ""} id={`tab-${tab.id}`} key={tab.id} onClick={() => onChange(tab.id)} role="tab" type="button">{tab.label}</button>)}</div>;
}

export function CatalogPage() {
  const [tab, setTab] = useState("carrocerias");
  const [family, setFamily] = useState<VehicleFamily | "">("");
  const [prices, setPrices] = useState(demoCatalogPrices);
  const [accessories, setAccessories] = useState(demoAccessories);
  const [notice, setNotice] = useState("");

  function editPrice(row: CatalogPrice) {
    const next = window.prompt("Monto demostrativo en MXN", String(row.price));
    if (next === null || !Number.isFinite(Number(next)) || Number(next) < 0) return;
    setPrices((current) => current.map((item) => item.id === row.id ? { ...item, price: Number(next), updatedAt: new Date().toISOString().slice(0, 10) } : item));
    setNotice("Precio de demostración actualizado localmente.");
  }
  function addPrice() {
    const price = window.prompt("Monto demostrativo en MXN para el nuevo registro", "0");
    if (price === null || !Number.isFinite(Number(price)) || Number(price) < 0) return;
    setPrices((current) => [...current, { id: `nuevo-${Date.now()}`, family: family || vehicleFamilies[0], body: bodyTypes[0], length: family === "Camiones de 3.5 toneladas" ? 4.2 : 2.4, chassisExtension: 0, price: Number(price), updatedAt: new Date().toISOString().slice(0, 10) }]);
    setNotice("Registro demostrativo agregado localmente; la familia y carrocería iniciales se pueden editar después.");
  }
  function editAccessory(item: CatalogAccessory) {
    const next = window.prompt("Precio demostrativo en MXN; dejar vacío para captura manual", item.price == null ? "" : String(item.price));
    if (next === null) return;
    const price = next.trim() === "" ? null : Number(next);
    if (price !== null && (!Number.isFinite(price) || price < 0)) return;
    setAccessories((current) => current.map((row) => row.id === item.id ? { ...row, price, updatedAt: new Date().toISOString().slice(0, 10) } : row));
    setNotice("Accesorio de demostración actualizado localmente.");
  }
  function addAccessory() {
    const name = window.prompt("Nombre del adicional");
    if (!name?.trim()) return;
    const rawPrice = window.prompt("Precio demostrativo en MXN; vacío si se captura manualmente", "");
    if (rawPrice === null) return;
    const price = rawPrice.trim() ? Number(rawPrice) : null;
    if (price !== null && (!Number.isFinite(price) || price < 0)) return;
    setAccessories((current) => [...current, { id: `nuevo-${Date.now()}`, name: name.trim(), description: "Registro local de demostración", price, updatedAt: new Date().toISOString().slice(0, 10) }]);
    setNotice("Adicional agregado localmente.");
  }

  return <div className="cq-page">
    <PageHeading eyebrow="Ventas · Fabricación" title="Catálogo de fabricación" description="Consulta de precios de venta y componentes para cotizar fabricación nueva." />
    <DemoNotice />
    {notice && <p className="cq-local-feedback" role="status">{notice}</p>}
    <CatalogTabs active={tab} onChange={setTab} />
    {tab === "carrocerias" && <section aria-labelledby="tab-carrocerias" className="panel cq-panel" id="catalog-panel" role="tabpanel">
      <div className="panel-header cq-panel-header"><div><h2>Matriz de carrocerías</h2><p>Precios de demostración por familia, carrocería, largo y alargado.</p></div><span className="cq-role-note"><Icon name="shield" size={14} />Edición de precios: Administración</span></div>
      <div className="cq-toolbar"><label className="hoja-filter"><span>Familia</span><select onChange={(event) => setFamily(event.target.value as VehicleFamily | "")} value={family}><option value="">Todas</option>{vehicleFamilies.map((item) => <option key={item}>{item}</option>)}</select></label><button className="button-secondary" onClick={addPrice} type="button"><Icon name="plus" size={15} />Agregar registro</button></div>
      <div className="table-wrap"><table className="data-table cq-table"><thead><tr><th>Familia de vehículo</th><th>Tipo de carrocería</th><th>Largo (m)</th><th>Alargado (m)</th><th>Precio demo</th><th>Actualizado</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>{prices.filter((row) => !family || row.family === family).map((row) => <tr key={row.id}><td>{row.family}</td><td><strong>{row.body}</strong></td><td>{row.length.toFixed(1)}</td><td>{row.chassisExtension ? row.chassisExtension.toFixed(1) : "Sin alargado"}</td><td className="cq-price">{currency.format(row.price)}</td><td>{dateText(row.updatedAt)}</td><td><button aria-label={`Editar precio ${row.body} ${row.length} metros`} className="button-secondary cq-small-button" onClick={() => editPrice(row)} type="button">Editar</button></td></tr>)}</tbody></table></div>
      <div className="cq-footnote">Ventas consulta estos montos; no puede cambiarlos. La edición disponible aquí es una demostración local.</div>
    </section>}
    {tab === "accesorios" && <section aria-labelledby="tab-accesorios" className="panel cq-panel" id="catalog-panel" role="tabpanel">
      <div className="panel-header cq-panel-header"><div><h2>Accesorios y adicionales</h2><p>Elementos con precio de referencia o captura manual por cotización.</p></div><button className="button-secondary" onClick={addAccessory} type="button"><Icon name="plus" size={15} />Agregar adicional</button></div>
      <div className="table-wrap"><table className="data-table cq-table"><thead><tr><th>Accesorio</th><th>Descripción</th><th>Precio demo</th><th>Actualizado</th><th>Acciones</th></tr></thead><tbody>{accessories.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.description}</td><td>{item.price == null ? <span className="cq-manual-tag">Captura manual</span> : currency.format(item.price)}</td><td>{dateText(item.updatedAt)}</td><td><button className="button-secondary cq-small-button" onClick={() => editAccessory(item)} type="button">Editar</button></td></tr>)}</tbody></table></div>
    </section>}
    {tab === "historial" && <section aria-labelledby="tab-historial" className="panel cq-panel" id="catalog-panel" role="tabpanel">
      <div className="panel-header cq-panel-header"><div><h2>Historial de precios</h2><p>Referencias de cambios del catálogo (datos simulados).</p></div></div>
      <div className="table-wrap"><table className="data-table cq-table"><thead><tr><th>Fecha</th><th>Concepto</th><th>Anterior</th><th>Actual</th><th>Modificado por</th></tr></thead><tbody>{demoPriceHistory.map((row) => <tr key={row.date + row.item}><td>{dateText(row.date)}</td><td>{row.item}</td><td>{currency.format(row.previous)}</td><td className="cq-price">{currency.format(row.current)}</td><td>{row.by}</td></tr>)}</tbody></table></div>
    </section>}
  </div>;
}

export function QuoteHistoryPage() {
  const [quotes, setQuotes] = useState<MockQuote[]>(demoQuotes);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<MockQuote | null>(null);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuotes(loadMockQuotes()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const visible = quotes.filter((quote) => `${quote.folio} ${quote.client} ${quote.brand} ${quote.model} ${quote.body}`.toLocaleLowerCase("es-MX").includes(query.toLocaleLowerCase("es-MX")));
  function acceptQuote(file?: File) {
    if (!selected) return;
    updateMockQuote(selected.id, { status: "Aceptada", proofName: file?.name });
    setQuotes(loadMockQuotes()); setSelected(null); setFeedback("Aceptación registrada solo en este navegador. El comprobante es opcional.");
  }
  return <div className="cq-page">
    <PageHeading eyebrow="Ventas · Seguimiento" title="Cotizaciones" description="Historial de propuestas de fabricación nueva y sus revisiones." action={<Link className="button-primary" href="/cotizaciones/nueva"><Icon name="plus" size={16} />Nueva cotización</Link>} />
    <DemoNotice />{feedback && <p className="cq-local-feedback" role="status">{feedback}</p>}
    <section className="panel cq-panel"><div className="cq-toolbar"><label className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar cotizaciones" onChange={(event) => setQuery(event.target.value)} placeholder="Buscar folio, cliente, vehículo" type="search" value={query} /></label><span className="cq-count">{visible.length} cotizaciones</span></div>
      <div className="table-wrap"><table className="data-table cq-table cq-history-table"><thead><tr><th>Folio</th><th>Cliente</th><th>Vehículo</th><th>Carrocería</th><th>Fecha</th><th>Vigencia</th><th>Total demo</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{visible.map((quote) => <tr key={quote.id}><td><strong>{quote.folio}</strong><span className="cq-secondary">Rev. {quote.revision}</span></td><td>{quote.client}</td><td>{quote.brand} {quote.model}</td><td>{quote.body}</td><td>{dateText(quote.createdAt)}</td><td>{quote.validityDays} días</td><td className="cq-price">{currency.format(subtotal(quote))}</td><td><span className={`status-pill cq-status cq-status-${quote.status.toLowerCase()}`}><i className="status-dot" />{quote.status}</span></td><td><div className="cq-row-actions"><button className="button-secondary cq-small-button" onClick={() => setSelected(quote)} type="button">Consultar</button><Link className="button-secondary cq-small-button" href={`/cotizaciones/nueva?folio=${encodeURIComponent(quote.folio)}`}>Editar</Link></div></td></tr>)}</tbody></table></div>
      {visible.length === 0 && <div className="cq-empty">No hay resultados para esta búsqueda.</div>}
      <p className="cq-footnote">Editar una cotización emitida crea una nueva revisión en los datos locales de demostración.</p>
    </section>
    {selected && <div className="cq-modal-backdrop" onClick={() => setSelected(null)}><section aria-labelledby="cq-detail-title" aria-modal="true" className="cq-modal" onClick={(event) => event.stopPropagation()} role="dialog"><div className="cq-modal-heading"><div><p className="page-eyebrow">{selected.folio} · Revisión {selected.revision}</p><h2 id="cq-detail-title">Detalle de cotización</h2></div><button aria-label="Cerrar detalle" className="icon-button" onClick={() => setSelected(null)}><Icon name="close" size={18} /></button></div><div className="cq-detail-grid"><span>Cliente</span><strong>{selected.client}</strong><span>Vehículo</span><strong>{selected.brand} {selected.model}</strong><span>Carrocería</span><strong>{selected.body} · {selected.length.toFixed(1)} m</strong><span>Vigencia</span><strong>{selected.validityDays} días desde {dateText(selected.createdAt)}</strong><span>Total demostrativo</span><strong>{currency.format(subtotal(selected))}</strong><span>Observaciones</span><strong>{selected.observations || "Sin observaciones"}</strong></div>{Boolean(selected.previousRevisions?.length) && <div className="cq-version-list"><h3>Revisiones anteriores</h3>{selected.previousRevisions?.map((revision) => <div key={`${revision.id}-${revision.revision}`}><span>Rev. {revision.revision} · {dateText(revision.createdAt)}</span><strong>{currency.format(subtotal(revision))}</strong></div>)}</div>}{selected.status !== "Aceptada" && <div className="cq-accept"><label className="cq-field">Comprobante de aceptación <span className="cq-muted">Opcional</span><input accept="image/*,.pdf" onChange={(event) => { if (event.target.files?.[0]) setSelected({ ...selected, proofName: event.target.files[0].name }); }} type="file" /></label>{selected.proofName && <small>Archivo seleccionado localmente: {selected.proofName}</small>}<button className="button-primary" onClick={() => acceptQuote(selected.proofName ? new File([], selected.proofName) : undefined)} type="button"><Icon name="check" size={15} />Registrar aceptación (demo)</button></div>}</section></div>}
  </div>;
}

const blankForm = { client: "", brand: "", model: "", family: vehicleFamilies[1], body: bodyTypes[0], length: 4.2, width: 2.2, height: 2.2, chassisExtension: 0, observations: "", validityDays: 15 };

export function QuoteFormPage() {
  const [form, setForm] = useState(blankForm);
  const [accessories, setAccessories] = useState<QuoteLine[]>([]);
  const [manualName, setManualName] = useState("");
  const [manualPrice, setManualPrice] = useState("");
  const [editing, setEditing] = useState<MockQuote | null>(null);
  const [feedback, setFeedback] = useState("");
  const [saveState, setSaveState] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const folio = new URLSearchParams(window.location.search).get("folio");
      if (!folio) return;
      const quote = loadMockQuotes().find((item) => item.folio === folio);
      if (!quote) return;
      setEditing(quote); setAccessories(quote.accessories);
      setForm({ client: quote.client, brand: quote.brand, model: quote.model, family: quote.family, body: quote.body, length: quote.length, width: quote.width, height: quote.height, chassisExtension: quote.chassisExtension, observations: quote.observations, validityDays: quote.validityDays });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const product = useMemo(() => demoCatalogPrices.find((row) => row.family === form.family && row.body === form.body && row.length === form.length && row.chassisExtension === form.chassisExtension), [form]);
  const total = (product?.price ?? 0) + accessories.reduce((sum, item) => sum + item.price, 0);
  const lengths = form.family === "Pickups" ? [2.4, 2.8] : [4.2, 4.8];
  function changeFamily(family: VehicleFamily) { const length = family === "Pickups" ? 2.4 : 4.2; setForm((current) => ({ ...current, family, length, chassisExtension: 0 })); }
  function toggleAccessory(id: string) {
    const item = demoAccessories.find((accessory) => accessory.id === id);
    if (!item) return;
    if (accessories.some((line) => line.id === id)) setAccessories((current) => current.filter((line) => line.id !== id));
    else if (item.price === null) { setManualName(item.name); setFeedback("Este accesorio requiere capturar un precio manual para la cotización."); }
    else setAccessories((current) => [...current, { id: item.id, name: item.name, price: item.price!, manual: false }]);
  }
  function addManual(event: FormEvent) { event.preventDefault(); const value = Number(manualPrice); if (!manualName.trim() || !Number.isFinite(value) || value < 0) return; setAccessories((current) => [...current, { id: `manual-${Date.now()}`, name: manualName.trim(), price: value, manual: true }]); setManualName(""); setManualPrice(""); }
  function saveQuote(event: FormEvent) {
    event.preventDefault();
    if (!form.client.trim() || !form.brand.trim() || !form.model.trim()) { setFeedback("Completa cliente, marca y modelo del vehículo."); return; }
    const previousSnapshot = editing ? { ...editing, previousRevisions: undefined } : null;
    const quote: MockQuote = { id: editing?.id ?? `local-${Date.now()}`, folio: editing?.folio ?? `COT-DEMO-${String(Date.now()).slice(-6)}`, client: form.client.trim(), brand: form.brand.trim(), model: form.model.trim(), family: form.family, body: form.body, length: form.length, width: form.width, height: form.height, chassisExtension: form.chassisExtension, accessories, observations: form.observations, validityDays: form.validityDays, createdAt: new Date().toISOString().slice(0, 10), status: editing?.status ?? "Borrador", revision: editing ? editing.revision + 1 : 1, previousRevisions: previousSnapshot ? [...(editing?.previousRevisions ?? []), previousSnapshot] : [] };
    saveMockQuote(quote); setSaveState(`${quote.folio} · Revisión ${quote.revision} guardada localmente.`); setFeedback(""); setEditing(quote);
  }

  return <div className="cq-page">
    <PageHeading eyebrow="Ventas · Fabricación nueva" title={editing ? "Nueva revisión" : "Nueva cotización"} description="Una cotización por camión. No es necesaria una recepción previa de la unidad." action={<Link className="button-secondary" href="/cotizaciones"><Icon name="arrow-right" size={15} />Volver al historial</Link>} />
    <DemoNotice />
    <form className="cq-quote-layout" onSubmit={saveQuote}>
      <div className="panel cq-form-panel"><section className="cq-form-section"><div className="cq-section-title"><span>01</span><div><h2>Cliente y vehículo</h2><p>Datos para identificar la unidad a fabricar.</p></div></div><div className="cq-fields"><label className="cq-field cq-wide">Cliente<input autoComplete="organization" onChange={(event) => setForm({ ...form, client: event.target.value })} placeholder="Nombre o razón social" required value={form.client} /></label><label className="cq-field">Marca<input onChange={(event) => setForm({ ...form, brand: event.target.value })} placeholder="Ej. Isuzu" required value={form.brand} /></label><label className="cq-field">Modelo<input onChange={(event) => setForm({ ...form, model: event.target.value })} placeholder="Ej. ELF 400" required value={form.model} /></label><label className="cq-field">Familia<select onChange={(event) => changeFamily(event.target.value as VehicleFamily)} value={form.family}>{vehicleFamilies.map((item) => <option key={item}>{item}</option>)}</select></label><label className="cq-field">Tipo de carrocería<select onChange={(event) => setForm({ ...form, body: event.target.value as BodyType })} value={form.body}>{bodyTypes.map((item) => <option key={item}>{item}</option>)}</select></label></div></section>
        <section className="cq-form-section"><div className="cq-section-title"><span>02</span><div><h2>Configuración de carrocería</h2><p>Dimensiones en metros y extensión del chasis.</p></div></div><div className="cq-fields cq-dimensions"><label className="cq-field">Largo<select onChange={(event) => setForm({ ...form, length: Number(event.target.value), chassisExtension: Number(event.target.selectedOptions[0].dataset.extension ?? 0) })} value={form.length}>{lengths.map((length) => <option data-extension={length === lengths[0] ? 0 : form.family === "Pickups" ? 0.4 : 0.6} key={length} value={length}>{length.toFixed(1)} m {length === lengths[0] ? "· estándar" : "· alargado"}</option>)}</select></label><label className="cq-field">Ancho<input min="0.5" onChange={(event) => setForm({ ...form, width: Number(event.target.value) })} step="0.01" type="number" value={form.width} /></label><label className="cq-field">Alto<input min="0.2" onChange={(event) => setForm({ ...form, height: Number(event.target.value) })} step="0.01" type="number" value={form.height} /></label><label className="cq-field">Alargado de chasis<input onChange={(event) => setForm({ ...form, chassisExtension: Number(event.target.value) })} step="0.1" type="number" value={form.chassisExtension} /></label></div></section>
        <section className="cq-form-section"><div className="cq-section-title"><span>03</span><div><h2>Accesorios y adicionales</h2><p>Selecciona componentes o agrega un concepto con precio manual.</p></div></div><div className="cq-accessory-options">{demoAccessories.map((item) => <label className="cq-accessory-option" key={item.id}><input checked={accessories.some((line) => line.id === item.id)} onChange={() => toggleAccessory(item.id)} type="checkbox" /><span><strong>{item.name}</strong><small>{item.price == null ? "Requiere precio manual" : currency.format(item.price) + " · demo"}</small></span></label>)}</div><div className="cq-manual-entry"><label className="cq-field">Concepto manual<input onChange={(event) => setManualName(event.target.value)} placeholder="Descripción del adicional" value={manualName} /></label><label className="cq-field">Precio manual (MXN)<input min="0" onChange={(event) => setManualPrice(event.target.value)} placeholder="0" step="1" type="number" value={manualPrice} /></label><button className="button-secondary" onClick={addManual} type="button"><Icon name="plus" size={15} />Agregar</button></div>{accessories.length > 0 && <ul className="cq-line-list">{accessories.map((item) => <li key={item.id}><span>{item.name}{item.manual && <small> · captura manual</small>}</span><strong>{currency.format(item.price)}</strong><button aria-label={`Quitar ${item.name}`} className="cq-remove" onClick={() => setAccessories((current) => current.filter((line) => line.id !== item.id))} type="button">Quitar</button></li>)}</ul>}</section>
        <section className="cq-form-section"><div className="cq-section-title"><span>04</span><div><h2>Condiciones</h2><p>Vigencia configurable y observaciones para el cliente.</p></div></div><div className="cq-fields"><label className="cq-field">Vigencia<select onChange={(event) => setForm({ ...form, validityDays: Number(event.target.value) })} value={form.validityDays}><option value={7}>7 días</option><option value={15}>15 días</option><option value={30}>30 días</option><option value={45}>45 días</option></select></label><label className="cq-field cq-wide">Observaciones<textarea onChange={(event) => setForm({ ...form, observations: event.target.value })} placeholder="Notas o condiciones adicionales" rows={3} value={form.observations} /></label></div></section>
        {feedback && <p className="cq-form-feedback" role="alert">{feedback}</p>}{saveState && <p className="cq-local-feedback" role="status">{saveState} Los datos quedan en este navegador.</p>}
        <div className="cq-form-footer"><span>Guardado local de demostración</span><button className="button-primary" type="submit"><Icon name="check" size={16} />{editing ? "Guardar nueva revisión" : "Guardar cotización"}</button></div>
      </div>
      <aside className="panel cq-summary"><div className="cq-summary-header"><span><Icon name="file" size={17} /></span><div><h2>Resumen económico</h2><p>Montos demostrativos · MXN</p></div></div><div className="cq-summary-body"><div className="cq-summary-product"><span>{form.body}</span><strong>{product ? currency.format(product.price) : "Sin precio de matriz"}</strong><small>{form.family} · {form.length.toFixed(1)} × {form.width.toFixed(2)} × {form.height.toFixed(2)} m</small>{form.chassisExtension > 0 && <small>Alargado de chasis: {form.chassisExtension.toFixed(1)} m</small>}</div>{accessories.map((item) => <div className="cq-summary-line" key={item.id}><span>{item.name}{item.manual && <small> · manual</small>}</span><strong>{currency.format(item.price)}</strong></div>)}<div className="cq-total-row"><span>Total de referencia</span><strong>{currency.format(total)}</strong></div><p className="cq-summary-disclaimer">Estimación visual, no constituye precio aprobado ni propuesta comercial. La aceptación puede llevar comprobante opcional.</p></div><div className="cq-summary-validity"><Icon name="activity" size={15} />Vigencia seleccionada: <strong>{form.validityDays} días</strong></div><div className="cq-summary-revision"><Icon name="layers" size={15} />{editing ? `Al guardar, se genera la revisión ${editing.revision + 1}.` : "Una cotización por camión."}</div></aside>
    </form>
  </div>;
}
