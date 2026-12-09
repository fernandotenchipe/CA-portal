"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { PageHeading } from "@/components/ui";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import "./catalogo-admin.css";

type Row = Record<string, unknown>;
type CatalogData = {
  familias: Row[]; modelos: Row[]; tipos_carroceria: Row[]; configuraciones: Row[];
  accesorios: Row[]; accesorios_catalogo: Row[]; reglas_modelo: Row[];
};
type EditorKind = "family" | "model" | "body" | "configuration" | "accessory" | "assignment" | "rule" | "base_tariff" | "accessory_tariff";
type Editor = { kind: EditorKind; record?: Row };
type Values = Record<string, string>;
type Option = { value: string; label: string };
type FieldSpec = { name: string; label: string; type?: "text" | "number" | "date" | "select" | "textarea"; required?: boolean; min?: number | string; max?: number | string; step?: number | "any"; options?: Option[]; help?: string; wide?: boolean; disabled?: boolean };

const currency = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
function mexicoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  const date = new Date(`${part("year")}-${part("month")}-${part("day")}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}
const firstFutureDate = () => mexicoDate(1);
const text = (value: unknown) => value === null || value === undefined ? "" : String(value);
const numberValue = (value: string) => value === "" ? null : Number(value);

async function request(path: string, token: string, method = "GET", body?: unknown) {
  const response = await fetch(`/backend-api${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || "No se pudo completar la operación.");
  return json.data ?? json;
}

function priceParts(gross: unknown, rate: unknown) {
  const total = Number(gross);
  const taxRate = Number(rate);
  if (!Number.isFinite(total) || !Number.isFinite(taxRate) || total < 0 || taxRate < 0 || taxRate > 1) return null;
  const subtotal = total / (1 + taxRate);
  return { subtotal, tax: total - subtotal, total };
}

function PriceBreakdown({ gross, rate, label = "Importe bruto" }: { gross: unknown; rate: unknown; label?: string }) {
  const parts = priceParts(gross, rate);
  if (!parts) return <span className="cat-no-price">Sin precio asignado</span>;
  return <span className="cat-breakdown" aria-label={`${label} ${currency.format(parts.total)}`}>
    <small>Subtotal {currency.format(parts.subtotal)}</small>
    <small>IVA {currency.format(parts.tax)}</small>
    <strong>Total {currency.format(parts.total)}</strong>
  </span>;
}

function Field({ label, children, help, wide = false }: { label: string; children: ReactNode; help?: string; wide?: boolean }) {
  return <label className={`cat-field${wide ? " cat-field-wide" : ""}`}><span>{label}</span>{children}{help && <small>{help}</small>}</label>;
}

function CatalogEditor({ editor, data, onClose, onSave }: { editor: Editor; data: CatalogData; onClose: () => void; onSave: (kind: EditorKind, record: Row | undefined, values: Values) => Promise<void> }) {
  const initial = useMemo(() => initialValues(editor), [editor]);
  const [values, setValues] = useState<Values>(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selectedAccessory = data.accesorios_catalogo.find((item) => item.id === values.accesorio_id);
  const specialCharge = editor.kind === "assignment" && selectedAccessory?.clase === "CARGO_ESPECIAL";
  const set = (name: string, value: string) => setValues((old) => ({ ...old, [name]: value, ...(name === "accesorio_id" && data.accesorios_catalogo.find((item) => item.id === value)?.clase === "CARGO_ESPECIAL" ? { tratamiento: "OBLIGATORIO" } : {}) }));
  const keepCurrent = (rows: Row[], currentId: unknown) => {
    const selected = rows.find((row) => row.id === currentId);
    return selected && selected.activo === false ? [...rows.filter((row) => row.activo !== false), selected] : rows.filter((row) => row.activo !== false);
  };
  const fields = editorFields(editor.kind, values, {
    families: data.familias.map((r) => ({ value: text(r.id), label: text(r.nombre) })),
    activeFamilies: keepCurrent(data.familias, editor.record?.familia_id).map((r) => ({ value: text(r.id), label: `${text(r.nombre)}${r.activo === false ? " · inactiva" : ""}` })),
    bodies: data.tipos_carroceria.map((r) => ({ value: text(r.id), label: text(r.nombre) })),
    activeBodies: keepCurrent(data.tipos_carroceria, editor.record?.tipo_carroceria_id).map((r) => ({ value: text(r.id), label: `${text(r.nombre)}${r.activo === false ? " · inactiva" : ""}` })),
    models: data.modelos.map((r) => ({ value: text(r.id), label: `${text(r.marca)} ${text(r.modelo)} · ${text(r.familia)}` })),
    activeModels: keepCurrent(data.modelos, editor.record?.modelo_id).map((r) => ({ value: text(r.id), label: `${text(r.marca)} ${text(r.modelo)} · ${text(r.familia)}${r.activo === false ? " · inactivo" : ""}` })),
    configs: data.configuraciones.map((r) => ({ value: text(r.id), label: configLabel(r) })),
    activeConfigs: keepCurrent(data.configuraciones, editor.record?.configuracion_id).map((r) => ({ value: text(r.id), label: `${configLabel(r)}${r.activo === false ? " · inactiva" : ""}` })),
    accessories: data.accesorios.filter((r) => r.asignacion_activa !== false && r.accesorio_activo !== false).map((r) => ({ value: text(r.asignacion_id), label: text(r.nombre) + " · " + configLabel(r) })),
    activeAccessories: keepCurrent(data.accesorios_catalogo, editor.record?.accesorio_id).map((r) => ({ value: text(r.id), label: `${text(r.nombre)}${r.activo === false ? " · inactivo" : ""}` })),
  }).filter((field) => !(specialCharge && field.name === "tratamiento")).map((field) => editor.kind === "accessory" && editor.record?.clase_inmutable && field.name === "clase" ? { ...field, disabled: true, help: "La clase ya está referenciada y se conserva para proteger su historial." } : field);
  const pricing = editor.kind === "base_tariff" || editor.kind === "accessory_tariff";
  const hasPrice = values.estado === "CON_PRECIO";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (pricing && values.modo_vigencia === "PROGRAMADA" && Date.parse(`${values.vigente_desde}T00:00:00-06:00`) <= Date.now()) throw new Error("La vigencia programada debe iniciar en una fecha futura.");
      await onSave(editor.kind, editor.record, values);
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : "No se pudo guardar el registro."); }
    finally { setBusy(false); }
  }

  return <div className="cat-drawer-backdrop">
    <aside className="cat-drawer" role="dialog" aria-modal="true" aria-labelledby="cat-drawer-title">
      <header className="cat-drawer-header"><div><span className="page-eyebrow">ADMINISTRACIÓN DEL CATÁLOGO</span><h2 id="cat-drawer-title">{editor.record ? "Editar" : "Nuevo"} {editorTitle(editor.kind)}</h2><p>Los cambios quedan registrados con auditoría.</p></div><button className="cat-icon-button" type="button" onClick={onClose} aria-label="Cerrar panel">×</button></header>
      <form className="cat-editor-form" onSubmit={(event) => void submit(event)}>
        <div className="cat-editor-grid">
          {fields.map((field) => {
            if ((field.name === "tasa_iva" || field.name === "base_bruta" || field.name === "modalidad" || field.name === "precio_bruto") && pricing && !hasPrice) return null;
            if (editor.kind === "accessory" && field.name === "tasa_iva_manual" && values.permite_precio_manual !== "true") return null;
            return <Field key={field.name} label={field.label} help={field.help ?? (specialCharge && field.name === "unidad_medida" ? "Los cargos especiales aplicables deben ser obligatorios." : undefined)} wide={field.wide}>
              {field.type === "select" ? <select disabled={field.disabled} required={field.required} value={values[field.name] ?? ""} onChange={(event) => set(field.name, event.target.value)}>
                <option value="">Seleccionar</option>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select> : field.type === "textarea" ? <textarea disabled={field.disabled} required={field.required} value={values[field.name] ?? ""} maxLength={500} rows={3} onChange={(event) => set(field.name, event.target.value)} /> :
                <input disabled={field.disabled} required={field.required} type={field.type ?? "text"} min={field.min} max={field.max} step={field.step} value={values[field.name] ?? ""} onChange={(event) => set(field.name, event.target.value)} />}
            </Field>;
          })}
        </div>
        {pricing && hasPrice && <div className="cat-price-preview"><strong>Desglose de la tarifa bruta capturada</strong><PriceBreakdown gross={values.base_bruta ?? values.precio_bruto} rate={values.tasa_iva} label="Precio bruto" /></div>}
        {error && <p className="cat-form-error" role="alert">{error}</p>}
        <footer className="cat-drawer-actions"><button className="button-secondary" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="button-primary" type="submit" disabled={busy}>{busy ? "Guardando…" : editor.record ? "Guardar cambios" : "Crear registro"}</button></footer>
      </form>
    </aside>
  </div>;
}

export function CatalogAdminPage() {
  const [token, setToken] = useState("");
  const [data, setData] = useState<CatalogData>({ familias: [], modelos: [], tipos_carroceria: [], configuraciones: [], accesorios: [], accesorios_catalogo: [], reglas_modelo: [] });
  const [history, setHistory] = useState<Row[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [tab, setTab] = useState("vehiculos");
  const [search, setSearch] = useState("");
  const [familyFilter, setFamilyFilter] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const canAdmin = permissions.includes("catalogo.administrar");
  const canPrice = permissions.includes("catalogo.tarifas_modificar");
  const activeFamilies = data.familias.filter((row) => row.activo !== false);
  const activeModels = data.modelos.filter((row) => row.activo !== false);
  const activeBodies = data.tipos_carroceria.filter((row) => row.activo !== false);
  const activeConfigs = data.configuraciones.filter((row) => row.activo !== false);
  const activeAccessories = data.accesorios_catalogo.filter((row) => row.activo !== false);

  const load = useCallback(async (accessToken: string) => {
    setLoading(true);
    try {
      const me = await request("/auth/me", accessToken);
      const perms = me.permisos ?? [];
      const [catalog, prices] = await Promise.all([
        request(perms.includes("catalogo.administrar") ? "/catalogo?incluir_inactivos=1" : "/catalogo", accessToken),
        request("/catalogo/historial-precios", accessToken),
      ]);
      setPermissions(perms); setData(catalog); setHistory(prices); setError("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "No se pudo consultar el catálogo."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let live = true;
    getSupabaseBrowserClient()?.auth.getSession().then(({ data: sessionData }) => {
      if (!live) return;
      const accessToken = sessionData.session?.access_token ?? "";
      setToken(accessToken);
      if (accessToken) void load(accessToken); else setLoading(false);
    });
    return () => { live = false; };
  }, [load]);

  const selectedFamilyName = text(data.familias.find((row) => row.id === familyFilter)?.nombre);
  const inSelectedFamily = (row: Row) => !familyFilter || row.familia_id === familyFilter || row.familia === selectedFamilyName;
  const filteredModels = data.modelos.filter((row) => inSelectedFamily(row) && matches(row, search));
  const filteredConfigs = data.configuraciones.filter((row) => inSelectedFamily(row) && matches(row, search));
  const quoteReady = (row: Row) => row.tarifa_estado === "CON_PRECIO";

  function open(kind: EditorKind, record?: Row) { setError(""); setEditor({ kind, record }); }

  async function save(kind: EditorKind, record: Row | undefined, values: Values) {
    // A tarifa siempre crea una nueva vigencia: su historial es inmutable.
    // El registro usado para precargar la configuración no convierte la acción en edición.
    const appendOnlyTariff = kind === "base_tariff" || kind === "accessory_tariff";
    const editing = Boolean(record) && !appendOnlyTariff;
    const method = editing ? "PATCH" : "POST";
    const payload = payloadFor(kind, values);
    let path = "";
    if (kind === "family") path = editing ? `/catalogo/familias/${text(record?.id)}` : "/catalogo/familias";
    if (kind === "model") path = editing ? `/catalogo/modelos/${text(record?.id)}` : "/catalogo/modelos";
    if (kind === "body") path = editing ? `/catalogo/tipos-carroceria/${text(record?.id)}` : "/catalogo/tipos-carroceria";
    if (kind === "configuration") path = editing ? `/catalogo/configuraciones/${text(record?.id)}` : "/catalogo/configuraciones";
    if (kind === "accessory") path = editing ? `/catalogo/accesorios/${text(record?.id)}` : "/catalogo/accesorios";
    if (kind === "assignment") path = editing ? `/catalogo/asignaciones-accesorios/${text(record?.asignacion_id ?? record?.id)}` : `/catalogo/configuraciones/${values.configuracion_id}/accesorios`;
    if (kind === "rule") path = "/catalogo/reglas-modelo";
    if (kind === "base_tariff") path = "/catalogo/tarifas-fabricacion";
    if (kind === "accessory_tariff") path = "/catalogo/tarifas-accesorios";
    await request(path, token, method, payload);
    setEditor(null); setNotice(appendOnlyTariff ? "Nueva vigencia de tarifa registrada y auditada." : editing ? "Cambios guardados y auditados." : "Registro creado y auditado.");
    await load(token);
  }

  async function toggle(entity: string, row: Row) {
    const identity = text(row.id ?? row.asignacion_id);
    const isActive = row.activo ?? row.asignacion_activa;
    try {
      await request(`/catalogo/${entity}/${identity}/estado`, token, "PATCH", { activo: isActive !== true });
      setNotice(isActive ? "Registro desactivado." : "Registro activado."); await load(token);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "No se pudo cambiar el estado."); }
  }

  const tabs = [
    ["vehiculos", "Vehículos"], ["carrocerias", "Carrocerías y medidas"], ["accesorios", "Accesorios"], ["precios", "Precios"], ["historial", "Historial"],
  ];

  return <div className="cq-page cat-page">
    <PageHeading eyebrow="Ventas · Fabricación" title="Catálogo de fabricación" description="Administración de vehículos, configuraciones, accesorios y tarifas." />
    <div className="cat-toolbar"><div className="cq-tabs cat-tabs" role="tablist" aria-label="Administración del catálogo">{tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); setSearch(""); }}>{label}</button>)}</div><button type="button" className="button-secondary cat-refresh" disabled={!token || loading} onClick={() => void load(token)}>Actualizar</button></div>
    {error && <p className="cat-feedback cat-error" role="alert">{error}</p>}{notice && <p className="cat-feedback" role="status">{notice}</p>}
    {loading ? <section className="panel cat-empty">Cargando catálogo…</section> : !token ? <section className="panel cat-empty">Inicia sesión para consultar el catálogo.</section> : <>
      {tab !== "historial" && <div className="cat-filters"><label className="cat-search">Buscar<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Código, nombre o modelo" /></label><label>Familia<select value={familyFilter} onChange={(event) => setFamilyFilter(event.target.value)}><option value="">Todas las familias</option>{data.familias.map((row) => <option key={text(row.id)} value={text(row.id)}>{text(row.nombre)}</option>)}</select></label></div>}
      {tab === "vehiculos" && <>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">CLASIFICACIÓN</span><h2>Familias de vehículos</h2><p>Organiza modelos por tipo de unidad.</p></div>{canAdmin && <button className="button-secondary" type="button" onClick={() => open("family")}>+ Nueva familia</button>}</header>
          <div className="cat-family-list">{data.familias.filter((row) => matches(row, search)).map((row) => <article className="cat-family-card" key={text(row.id)}><div><strong>{text(row.nombre)}</strong><small>{text(row.codigo)}</small></div><span className={`cat-status${row.activo === false ? " inactive" : ""}`}>{row.activo === false ? "Inactiva" : "Activa"}</span>{canAdmin && <div className="cat-row-actions"><button type="button" className="cat-text-button" onClick={() => open("family", row)}>Editar</button><button type="button" className="cat-text-button" onClick={() => void toggle("familias", row)}>{row.activo === false ? "Activar" : "Desactivar"}</button></div>}</article>)}{!data.familias.length && <p className="cat-empty-note">No hay familias disponibles.</p>}</div>
        </section>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">VEHÍCULOS</span><h2>Modelos</h2><p>Vinculados a su familia y rango de años.</p></div><button className="button-primary" type="button" disabled={!canAdmin || !activeFamilies.length} title={!activeFamilies.length ? "Primero registra o activa una familia." : undefined} onClick={() => open("model")}>+ Agregar modelo</button></header>
          <div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Familia</th><th>Marca</th><th>Modelo</th><th>Años</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{filteredModels.map((row) => <tr key={text(row.id)}><td>{text(row.familia)}</td><td>{text(row.marca)}</td><td>{text(row.modelo)}</td><td>{text(row.anio_desde) || "—"}–{text(row.anio_hasta) || "—"}</td><td><span className={`cat-status${row.activo === false ? " inactive" : ""}`}>{row.activo === false ? "Inactivo" : "Activo"}</span></td><td>{canAdmin && <div className="cat-row-actions"><button className="cat-text-button" type="button" onClick={() => open("model", row)}>Editar</button><button className="cat-text-button" type="button" onClick={() => void toggle("modelos", row)}>{row.activo === false ? "Activar" : "Desactivar"}</button></div>}</td></tr>)}{!filteredModels.length && <EmptyRow columns={6} text="No hay modelos que coincidan con los filtros." />}</tbody></table></div>
        </section>
      </>}
      {tab === "carrocerias" && <>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">TIPOS</span><h2>Carrocerías</h2><p>Tipos disponibles para configuraciones nuevas.</p></div>{canAdmin && <button className="button-secondary" type="button" onClick={() => open("body")}>+ Nueva carrocería</button>}</header><div className="cat-chip-list">{data.tipos_carroceria.filter((row) => matches(row, search)).map((row) => <article className="cat-family-card" key={text(row.id)}><div><strong>{text(row.nombre)}</strong><small>{text(row.codigo)}</small></div><span className={`cat-status${row.activo === false ? " inactive" : ""}`}>{row.activo === false ? "Inactiva" : "Activa"}</span>{canAdmin && <div className="cat-row-actions"><button type="button" className="cat-text-button" onClick={() => open("body", row)}>Editar</button><button type="button" className="cat-text-button" onClick={() => void toggle("tipos-carroceria", row)}>{row.activo === false ? "Activar" : "Desactivar"}</button></div>}</article>)}{!data.tipos_carroceria.length && <p className="cat-empty-note">No hay tipos de carrocería.</p>}</div></section>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">DIMENSIONES</span><h2>Configuraciones</h2><p>Largo y ancho en pies, altura en metros y alargado de chasis en pies. Para corregir dimensiones, registra una configuración nueva y desactiva la anterior.</p></div><button className="button-primary" type="button" disabled={!canAdmin || !activeFamilies.length || !activeBodies.length} title={!activeFamilies.length || !activeBodies.length ? "Se requiere al menos una familia y una carrocería activa." : undefined} onClick={() => open("configuration")}>+ Nueva configuración</button></header>
          <div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Familia</th><th>Carrocería</th><th>Largo</th><th>Ancho</th><th>Altura</th><th>Alargado</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{filteredConfigs.map((row) => <tr key={text(row.id)}><td>{text(row.familia)}</td><td>{text(row.carroceria)}</td><td>{text(row.largo_exterior_pies)} pies</td><td>{text(row.ancho_exterior_pies)} pies</td><td>{text(row.altura_exterior_m)} m</td><td>{text(row.alargado_chasis_pies)} pies</td><td><span className={`cat-status${row.activo === false ? " inactive" : ""}`}>{row.activo === false ? "Inactiva" : "Activa"}</span></td><td>{canAdmin && <div className="cat-row-actions"><button className="cat-text-button" type="button" onClick={() => void toggle("configuraciones", row)}>{row.activo === false ? "Activar" : "Desactivar"}</button></div>}</td></tr>)}{!filteredConfigs.length && <EmptyRow columns={8} text="No hay configuraciones que coincidan con los filtros." />}</tbody></table></div>
        </section>
      </>}
      {tab === "accesorios" && <>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">CATÁLOGO</span><h2>Accesorios y cargos especiales</h2><p>Define el tipo de artículo y si admite captura manual de precio.</p></div><button className="button-primary" type="button" disabled={!canAdmin} onClick={() => open("accessory")}>+ Nuevo accesorio</button></header><div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Código</th><th>Nombre</th><th>Clase</th><th>Precio manual</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{data.accesorios_catalogo.filter((row) => matches(row, search)).map((row) => <tr key={text(row.id)}><td>{text(row.codigo)}</td><td>{text(row.nombre)}</td><td>{row.clase === "CARGO_ESPECIAL" ? "Cargo especial" : "Accesorio"}</td><td>{row.permite_precio_manual ? `Sí · IVA ${Number(row.tasa_iva_manual) * 100}%` : "No"}</td><td><span className={`cat-status${row.activo === false ? " inactive" : ""}`}>{row.activo === false ? "Inactivo" : "Activo"}</span></td><td>{canAdmin && <div className="cat-row-actions"><button className="cat-text-button" type="button" onClick={() => open("accessory", row)}>Editar</button><button className="cat-text-button" type="button" onClick={() => void toggle("accesorios", row)}>{row.activo === false ? "Activar" : "Desactivar"}</button></div>}</td></tr>)}{!data.accesorios_catalogo.length && <EmptyRow columns={6} text="No hay accesorios comerciales registrados." />}</tbody></table></div></section>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">APLICACIÓN</span><h2>Asignaciones y reglas técnicas</h2><p>Configura el tratamiento por configuración y, si aplica, por modelo.</p></div><div className="cat-header-actions"><button className="button-secondary" type="button" disabled={!canAdmin || !activeModels.length || !activeBodies.length} onClick={() => open("rule")}>+ Nueva regla técnica</button><button className="button-secondary" type="button" disabled={!canAdmin || !activeConfigs.length || !activeAccessories.length} title={!activeConfigs.length || !activeAccessories.length ? "Se requiere una configuración y un accesorio activos." : undefined} onClick={() => open("assignment")}>+ Asignar accesorio</button></div></header>
          <div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Accesorio</th><th>Configuración</th><th>Modelo</th><th>Tratamiento</th><th>Unidad</th><th>Cantidad</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{data.accesorios.filter((row) => inSelectedFamily(row) && matches(row, search)).map((row) => <tr key={text(row.asignacion_id)}><td>{text(row.nombre)}</td><td>{text(row.familia)} · {text(row.carroceria)} · {text(row.largo_exterior_pies)} pies</td><td>{text(row.modelo_id) ? `${text(row.modelo_marca)} ${text(row.modelo)}` : "Todos los modelos compatibles"}</td><td>{row.tratamiento === "OBLIGATORIO" ? "Obligatorio" : row.tratamiento === "INCLUIDO" ? "Incluido" : "Opcional"}</td><td>{row.unidad_medida === "PIE_LINEAL" ? "Pie lineal" : row.unidad_medida === "PIEZA" ? "Pieza" : "Fijo"}</td><td>{text(row.cantidad)}</td><td><span className={`cat-status${row.asignacion_activa === false ? " inactive" : ""}`}>{row.asignacion_activa === false ? "Inactiva" : "Activa"}</span></td><td>{canAdmin && <div className="cat-row-actions"><button className="cat-text-button" type="button" onClick={() => open("assignment", row)}>Editar</button><button className="cat-text-button" type="button" onClick={() => void toggle("asignaciones-accesorios", row)}>{row.asignacion_activa === false ? "Activar" : "Desactivar"}</button></div>}</td></tr>)}{!data.accesorios.length && <EmptyRow columns={8} text="Aún no hay accesorios asignados a configuraciones." />}</tbody></table></div>
          <div className="cat-table-wrap cat-rules"><h3>Reglas registradas</h3><table className="data-table cat-table"><thead><tr><th>Modelo</th><th>Carrocería</th><th>Compatibilidad</th><th>Alargado</th><th>Vigencia desde</th><th>Nota técnica</th></tr></thead><tbody>{data.reglas_modelo.filter((row) => matches(row, search)).map((row) => <tr key={text(row.id)}><td>{modelLabel(data, row.modelo_id)}</td><td>{bodyLabel(data, row.tipo_carroceria_id)}</td><td>{row.compatible ? "Compatible" : "No compatible"}</td><td>{row.alargado_permitido === null ? "Sin restricción" : row.alargado_permitido ? "Permitido" : "No permitido"}</td><td>{text(row.vigente_desde).slice(0, 10)}</td><td>{text(row.nota_tecnica) || "—"}</td></tr>)}{!data.reglas_modelo.length && <EmptyRow columns={6} text="No hay reglas técnicas registradas." />}</tbody></table></div>
        </section>
      </>}
      {tab === "precios" && <>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">TARIFAS</span><h2>Precios de fabricación</h2><p>Las tarifas son históricas: los cambios se agregan como una nueva vigencia.</p></div></header><div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Familia</th><th>Carrocería y medidas</th><th>Vigencia</th><th>Modalidad</th><th>Desglose de precio</th><th>Acción</th></tr></thead><tbody>{data.configuraciones.filter((row) => row.activo !== false && matches(row, search)).map((row) => <tr key={text(row.id)}><td>{text(row.familia)}</td><td>{text(row.carroceria)} · {text(row.largo_exterior_pies)} × {text(row.ancho_exterior_pies)} pies · {text(row.altura_exterior_m)} m · alargado {text(row.alargado_chasis_pies)} pies</td><td>{text(row.vigente_desde).slice(0, 10) || "—"}</td><td>{text(row.modalidad) || "—"}</td><td>{quoteReady(row) ? <PriceBreakdown gross={currentBaseTotal(row)} rate={row.tasa_iva} label="Precio vigente" /> : <span className="cat-no-price">Sin precio asignado</span>}{Boolean(row.tarifa_programada_id) && <div className="cat-scheduled-price"><strong>Programada · {dateLabel(row.tarifa_programada_vigente_desde)}</strong>{row.tarifa_programada_estado === "CON_PRECIO" ? <PriceBreakdown gross={scheduledBaseTotal(row)} rate={row.tarifa_programada_tasa_iva} label="Precio programado" /> : <span className="cat-no-price">Sin precio asignado</span>}</div>}</td><td>{canPrice && <button className="button-secondary cat-small-button" type="button" onClick={() => open("base_tariff", row)}>+ Nueva tarifa</button>}</td></tr>)}{!data.configuraciones.length && <EmptyRow columns={6} text="No hay configuraciones para tarifar." />}</tbody></table></div></section>
        <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">TARIFAS</span><h2>Precios de accesorios</h2><p>Importes brutos por unidad configurada.</p></div></header><div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Accesorio</th><th>Configuración</th><th>Unidad</th><th>Cantidad</th><th>Desglose de precio</th><th>Acción</th></tr></thead><tbody>{data.accesorios.filter((row) => row.asignacion_activa !== false && row.accesorio_activo !== false && inSelectedFamily(row) && matches(row, search)).map((row) => <tr key={text(row.asignacion_id)}><td>{text(row.nombre)}</td><td>{text(row.familia)} · {text(row.carroceria)} · {text(row.largo_exterior_pies)} pies</td><td>{text(row.unidad_medida)}</td><td>{text(row.cantidad)}</td><td>{row.tarifa_estado === "CON_PRECIO" ? <PriceBreakdown gross={row.precio_bruto} rate={row.tasa_iva} label="Precio vigente" /> : <span className="cat-no-price">Sin precio asignado</span>}{Boolean(row.tarifa_programada_id) && <div className="cat-scheduled-price"><strong>Programada · {dateLabel(row.tarifa_programada_vigente_desde)}</strong>{row.tarifa_programada_estado === "CON_PRECIO" ? <PriceBreakdown gross={row.tarifa_programada_precio_bruto} rate={row.tarifa_programada_tasa_iva} label="Precio programado" /> : <span className="cat-no-price">Sin precio asignado</span>}</div>}</td><td>{canPrice && <button className="button-secondary cat-small-button" type="button" onClick={() => open("accessory_tariff", row)}>+ Nueva tarifa</button>}</td></tr>)}{!data.accesorios.length && <EmptyRow columns={6} text="Asigna accesorios a configuraciones para administrar sus tarifas." />}</tbody></table></div></section>
      </>}
      {tab === "historial" && <section className="panel cat-panel"><header className="cat-panel-heading"><div><span className="page-eyebrow">TRAZABILIDAD</span><h2>Historial de precios</h2><p>Registros inmutables conservados por vigencia y motivo.</p></div></header><div className="cat-table-wrap"><table className="data-table cat-table"><thead><tr><th>Vigencia</th><th>Tipo</th><th>Familia</th><th>Carrocería o accesorio</th><th>Modalidad</th><th>Estado</th><th>Subtotal</th><th>IVA</th><th>Total bruto</th><th>Motivo</th></tr></thead><tbody>{history.filter((row) => !familyFilter || row.familia === selectedFamilyName).map((row) => { const parts = row.estado === "CON_PRECIO" ? priceParts(row.precio_bruto, row.tasa_iva) : null; return <tr key={`${text(row.tipo)}-${text(row.id)}`}><td>{text(row.vigente_desde).slice(0, 10)}</td><td>{row.tipo === "FABRICACION" ? "Fabricación" : "Accesorio"}</td><td>{text(row.familia)}</td><td>{text(row.accesorio ?? row.carroceria)}</td><td>{text(row.modalidad) || "—"}</td><td>{Date.parse(text(row.vigente_desde)) > Date.now() ? <span className="cat-status cat-scheduled-status">Programada</span> : text(row.estado)}</td><td>{parts ? currency.format(parts.subtotal) : "—"}</td><td>{parts ? currency.format(parts.tax) : "—"}</td><td>{parts ? currency.format(parts.total) : "Sin precio asignado"}</td><td>{text(row.motivo) || "—"}</td></tr>; })}{!history.length && <EmptyRow columns={10} text="Aún no hay historial de tarifas." />}</tbody></table></div></section>}
    </>}
    {editor && <CatalogEditor editor={editor} data={data} onClose={() => setEditor(null)} onSave={save} />}
  </div>;
}

function EmptyRow({ columns, text: message }: { columns: number; text: string }) { return <tr><td className="cat-empty-row" colSpan={columns}>{message}</td></tr>; }
function configLabel(row: Row) { return `${text(row.familia)} · ${text(row.carroceria)} · ${text(row.largo_exterior_pies)} × ${text(row.ancho_exterior_pies)} pies · ${text(row.altura_exterior_m)} m · alargado ${text(row.alargado_chasis_pies)} pies`; }
function matches(row: Row, query: string) { return !query || Object.values(row).some((value) => String(value ?? "").toLocaleLowerCase().includes(query.toLocaleLowerCase())); }
function modelLabel(data: CatalogData, id: unknown) { const row = data.modelos.find((model) => model.id === id); return row ? `${text(row.marca)} ${text(row.modelo)}` : "Modelo"; }
function bodyLabel(data: CatalogData, id: unknown) { return text(data.tipos_carroceria.find((body) => body.id === id)?.nombre); }
function currentBaseTotal(row: Row) { return Number(row.base_bruta) * (row.modalidad === "PIE_LINEAL" ? Number(row.largo_exterior_pies) : 1); }
function scheduledBaseTotal(row: Row) { return Number(row.tarifa_programada_base_bruta) * (row.tarifa_programada_modalidad === "PIE_LINEAL" ? Number(row.largo_exterior_pies) : 1); }
function dateLabel(value: unknown) { const date = new Date(String(value ?? "")); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("es-MX", { timeZone: "America/Mexico_City" }); }

function initialValues(editor: Editor): Values {
  const row = editor.record ?? {};
  const defaults: Record<EditorKind, Values> = {
    family: { codigo: text(row.codigo), nombre: text(row.nombre) },
    model: { familia_id: text(row.familia_id), marca: text(row.marca), modelo: text(row.modelo), anio_desde: text(row.anio_desde), anio_hasta: text(row.anio_hasta) },
    body: { codigo: text(row.codigo), nombre: text(row.nombre) },
    configuration: { familia_id: text(row.familia_id), tipo_carroceria_id: text(row.tipo_carroceria_id), largo_exterior_pies: text(row.largo_exterior_pies), ancho_exterior_pies: text(row.ancho_exterior_pies), altura_exterior_m: text(row.altura_exterior_m), alargado_chasis_pies: text(row.alargado_chasis_pies || 0) },
    accessory: { codigo: text(row.codigo), nombre: text(row.nombre), clase: text(row.clase || "ACCESORIO"), permite_precio_manual: text(row.permite_precio_manual ?? false), tasa_iva_manual: text(row.tasa_iva_manual) },
    assignment: { configuracion_id: text(row.configuracion_id), modelo_id: text(row.modelo_id), accesorio_id: text(row.accesorio_id), tratamiento: text(row.tratamiento || "OPCIONAL"), unidad_medida: text(row.unidad_medida || "PIEZA"), cantidad: text(row.cantidad || 1) },
    rule: { modelo_id: text(row.modelo_id), tipo_carroceria_id: text(row.tipo_carroceria_id), compatible: text(row.compatible ?? true), largo_min_pies: text(row.largo_min_pies), largo_max_pies: text(row.largo_max_pies), ancho_min_pies: text(row.ancho_min_pies), ancho_max_pies: text(row.ancho_max_pies), altura_min_m: text(row.altura_min_m), altura_max_m: text(row.altura_max_m), alargado_permitido: text(row.alargado_permitido), nota_tecnica: text(row.nota_tecnica) },
    base_tariff: { configuracion_id: text(row.id), modo_vigencia: "INMEDIATA", vigente_desde: firstFutureDate(), estado: "CON_PRECIO", base_bruta: "", modalidad: "FIJO", tasa_iva: "", motivo: "" },
    accessory_tariff: { configuracion_accesorio_id: text(row.asignacion_id), modo_vigencia: "INMEDIATA", vigente_desde: firstFutureDate(), estado: "CON_PRECIO", precio_bruto: "", tasa_iva: "", motivo: "" },
  };
  if (editor.kind === "assignment" && row.modelo_id === undefined) defaults.assignment.modelo_id = "";
  return defaults[editor.kind];
}

function editorTitle(kind: EditorKind) {
  return ({ family: "familia", model: "modelo", body: "carrocería", configuration: "configuración", accessory: "accesorio", assignment: "asignación de accesorio", rule: "regla técnica", base_tariff: "tarifa de fabricación", accessory_tariff: "tarifa de accesorio" })[kind];
}

function editorFields(kind: EditorKind, values: Values, lists: Record<string, Option[]>): FieldSpec[] {
  const select = (name: string, label: string, options: Option[], required = true, wide = false): FieldSpec => ({ name, label, type: "select", options, required, wide });
  const input = (name: string, label: string, type: "text" | "number" | "date" = "text", required = true, extra: Partial<FieldSpec> = {}): FieldSpec => ({ name, label, type, required, ...extra });
  const modes = [{ value: "FIJO", label: "Importe fijo" }, { value: "PIEZA", label: "Por pieza" }, { value: "PIE_LINEAL", label: "Por pie lineal" }];
  const validityModes = [{ value: "INMEDIATA", label: "Inmediata al guardar" }, { value: "PROGRAMADA", label: "Programada" }];
  const statuses = [{ value: "CON_PRECIO", label: "Con precio" }, { value: "SIN_PRECIO", label: "Sin precio asignado" }, { value: "RETIRADA", label: "Tarifa retirada" }];
  switch (kind) {
    case "family": return [input("codigo", "Código", "text", true, { help: "Identificador único del catálogo." }), input("nombre", "Nombre")];
    case "model": return [select("familia_id", "Familia", lists.activeFamilies), input("marca", "Marca"), input("modelo", "Modelo"), input("anio_desde", "Año inicial", "number", false, { min: 1886, max: 2200 }), input("anio_hasta", "Año final", "number", false, { min: 1886, max: 2200 })];
    case "body": return [input("codigo", "Código", "text", true, { help: "Identificador único del tipo de carrocería." }), input("nombre", "Nombre")];
    case "configuration": return [select("familia_id", "Familia", lists.activeFamilies), select("tipo_carroceria_id", "Carrocería", lists.activeBodies), input("largo_exterior_pies", "Largo exterior (pies)", "number", true, { min: 0.1, step: 0.01 }), input("ancho_exterior_pies", "Ancho exterior (pies)", "number", true, { min: 0.1, step: 0.01 }), input("altura_exterior_m", "Altura exterior (m)", "number", true, { min: 0.1, step: 0.001 }), input("alargado_chasis_pies", "Alargado de chasis (pies)", "number", true, { min: 0, step: 0.01 })];
    case "accessory": return [input("codigo", "Código"), input("nombre", "Nombre"), select("clase", "Clase", [{ value: "ACCESORIO", label: "Accesorio" }, { value: "CARGO_ESPECIAL", label: "Cargo especial" }]), select("permite_precio_manual", "Permite captura manual", [{ value: "true", label: "Sí" }, { value: "false", label: "No" }]), ...(values.permite_precio_manual === "true" ? [input("tasa_iva_manual", "Tasa de IVA (decimal de 0 a 1)", "number", true, { min: 0, max: 1, step: 0.000001 })] : [])];
    case "assignment": return [select("configuracion_id", "Configuración", lists.activeConfigs, true, true), select("modelo_id", "Modelo específico (opcional)", [{ value: "", label: "Todos los modelos compatibles" }, ...lists.activeModels], false, true), select("accesorio_id", "Accesorio", lists.activeAccessories), select("tratamiento", "Tratamiento", [{ value: "INCLUIDO", label: "Incluido" }, { value: "OPCIONAL", label: "Opcional" }, { value: "OBLIGATORIO", label: "Obligatorio" }]), select("unidad_medida", "Unidad de cobro", [{ value: "FIJO", label: "Importe fijo" }, { value: "PIEZA", label: "Por pieza" }, { value: "PIE_LINEAL", label: "Por pie lineal" }]), input("cantidad", "Cantidad", "number", true, { min: 0.001, step: 0.001 })];
    case "rule": return [select("modelo_id", "Modelo", lists.activeModels, true, true), select("tipo_carroceria_id", "Carrocería", lists.activeBodies), select("compatible", "Compatibilidad", [{ value: "true", label: "Compatible" }, { value: "false", label: "No compatible" }]), input("largo_min_pies", "Largo mínimo (pies)", "number", false, { min: 0, step: 0.01 }), input("largo_max_pies", "Largo máximo (pies)", "number", false, { min: 0, step: 0.01 }), input("ancho_min_pies", "Ancho mínimo (pies)", "number", false, { min: 0, step: 0.01 }), input("ancho_max_pies", "Ancho máximo (pies)", "number", false, { min: 0, step: 0.01 }), input("altura_min_m", "Altura mínima (m)", "number", false, { min: 0, step: 0.001 }), input("altura_max_m", "Altura máxima (m)", "number", false, { min: 0, step: 0.001 }), select("alargado_permitido", "Alargado de chasis", [{ value: "", label: "Sin restricción registrada" }, { value: "true", label: "Permitido" }, { value: "false", label: "No permitido" }], false), { name: "nota_tecnica", label: "Nota técnica", type: "textarea", wide: true }];
    case "base_tariff": return [select("configuracion_id", "Configuración", lists.activeConfigs), select("modo_vigencia", "Vigencia", validityModes, true, true), ...(values.modo_vigencia === "PROGRAMADA" ? [input("vigente_desde", "Fecha de entrada en vigor", "date", true, { min: firstFutureDate(), help: "Elige una fecha futura. La tarifa actual se conserva hasta entonces." })] : []), select("estado", "Estado de tarifa", statuses), ...(values.estado === "CON_PRECIO" ? [input("base_bruta", "Precio bruto (MXN)", "number", true, { min: 0, step: 0.01, help: "Importe capturado con IVA incluido." }), select("modalidad", "Modalidad", modes), input("tasa_iva", "Tasa de IVA (decimal de 0 a 1)", "number", true, { min: 0, max: 1, step: 0.000001 })] : []), input("motivo", "Motivo del registro", "text", true, { wide: true })];
    case "accessory_tariff": return [select("configuracion_accesorio_id", "Accesorio asignado", lists.accessories), select("modo_vigencia", "Vigencia", validityModes, true, true), ...(values.modo_vigencia === "PROGRAMADA" ? [input("vigente_desde", "Fecha de entrada en vigor", "date", true, { min: firstFutureDate(), help: "Elige una fecha futura. La tarifa vigente se conserva hasta entonces." })] : []), select("estado", "Estado de tarifa", statuses), ...(values.estado === "CON_PRECIO" ? [input("precio_bruto", "Precio bruto por unidad (MXN)", "number", true, { min: 0, step: 0.01, help: "Importe capturado con IVA incluido." }), input("tasa_iva", "Tasa de IVA (decimal de 0 a 1)", "number", true, { min: 0, max: 1, step: 0.000001 })] : []), input("motivo", "Motivo del registro", "text", true, { wide: true })];
  }
}

function payloadFor(kind: EditorKind, v: Values): Row {
  const numeric = (key: string) => numberValue(v[key] ?? "");
  const nullableBoolean = (key: string) => v[key] === "" ? null : v[key] === "true";
  switch (kind) {
    case "family": case "body": return { codigo: v.codigo.trim(), nombre: v.nombre.trim() };
    case "model": return { familia_id: v.familia_id, marca: v.marca.trim(), modelo: v.modelo.trim(), anio_desde: numeric("anio_desde"), anio_hasta: numeric("anio_hasta") };
    case "configuration": return { familia_id: v.familia_id, tipo_carroceria_id: v.tipo_carroceria_id, largo_exterior_pies: numeric("largo_exterior_pies"), ancho_exterior_pies: numeric("ancho_exterior_pies"), altura_exterior_m: numeric("altura_exterior_m"), alargado_chasis_pies: numeric("alargado_chasis_pies") };
    case "accessory": return { codigo: v.codigo.trim(), nombre: v.nombre.trim(), clase: v.clase, permite_precio_manual: v.permite_precio_manual === "true", tasa_iva_manual: v.permite_precio_manual === "true" ? numeric("tasa_iva_manual") : null };
    case "assignment": return { configuracion_id: v.configuracion_id, modelo_id: v.modelo_id || null, accesorio_id: v.accesorio_id, tratamiento: v.tratamiento, unidad_medida: v.unidad_medida, cantidad: numeric("cantidad") };
    case "rule": return { modelo_id: v.modelo_id, tipo_carroceria_id: v.tipo_carroceria_id, compatible: v.compatible === "true", largo_min_pies: numeric("largo_min_pies"), largo_max_pies: numeric("largo_max_pies"), ancho_min_pies: numeric("ancho_min_pies"), ancho_max_pies: numeric("ancho_max_pies"), altura_min_m: numeric("altura_min_m"), altura_max_m: numeric("altura_max_m"), alargado_permitido: nullableBoolean("alargado_permitido"), nota_tecnica: v.nota_tecnica.trim() || null };
    case "base_tariff": return { configuracion_id: v.configuracion_id, modo_vigencia: v.modo_vigencia, vigente_desde: v.modo_vigencia === "PROGRAMADA" ? `${v.vigente_desde}T00:00:00-06:00` : null, estado: v.estado, base_bruta: v.estado === "CON_PRECIO" ? numeric("base_bruta") : null, modalidad: v.estado === "CON_PRECIO" ? v.modalidad : null, tasa_iva: v.estado === "CON_PRECIO" ? numeric("tasa_iva") : null, motivo: v.motivo.trim() };
    case "accessory_tariff": return { configuracion_accesorio_id: v.configuracion_accesorio_id, modo_vigencia: v.modo_vigencia, vigente_desde: v.modo_vigencia === "PROGRAMADA" ? `${v.vigente_desde}T00:00:00-06:00` : null, estado: v.estado, precio_bruto: v.estado === "CON_PRECIO" ? numeric("precio_bruto") : null, tasa_iva: v.estado === "CON_PRECIO" ? numeric("tasa_iva") : null, motivo: v.motivo.trim() };
  }
}
