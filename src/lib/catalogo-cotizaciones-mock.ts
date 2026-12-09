/** Datos exclusivamente demostrativos para la fase visual de Catálogo y Cotizaciones. */
export type VehicleFamily = "Pickups" | "Camiones de 3.5 toneladas";
export type BodyType = "Caja seca" | "Plataforma con redilas" | "Plataforma con frontal tipo Laredo";

export interface CatalogPrice {
  id: string;
  family: VehicleFamily;
  body: BodyType;
  length: number;
  chassisExtension: number;
  price: number;
  updatedAt: string;
}

export interface CatalogAccessory {
  id: string;
  name: string;
  description: string;
  price: number | null;
  updatedAt: string;
}

export interface QuoteLine {
  id: string;
  name: string;
  price: number;
  manual: boolean;
}

export interface MockQuote {
  id: string;
  folio: string;
  client: string;
  brand: string;
  model: string;
  family: VehicleFamily;
  body: BodyType;
  length: number;
  width: number;
  height: number;
  chassisExtension: number;
  accessories: QuoteLine[];
  observations: string;
  validityDays: number;
  createdAt: string;
  status: "Borrador" | "Enviada" | "Aceptada" | "Vencida";
  revision: number;
  proofName?: string;
  previousRevisions?: Omit<MockQuote, "previousRevisions">[];
}

export const vehicleFamilies: VehicleFamily[] = ["Pickups", "Camiones de 3.5 toneladas"];
export const bodyTypes: BodyType[] = ["Caja seca", "Plataforma con redilas", "Plataforma con frontal tipo Laredo"];

// Montos de demostración, no representan precios comerciales ni una cotización válida.
export const demoCatalogPrices: CatalogPrice[] = [
  { id: "p-1", family: "Pickups", body: "Caja seca", length: 2.4, chassisExtension: 0, price: 68400, updatedAt: "2026-12-02" },
  { id: "p-2", family: "Pickups", body: "Caja seca", length: 2.8, chassisExtension: 0.4, price: 76200, updatedAt: "2026-12-02" },
  { id: "p-3", family: "Pickups", body: "Plataforma con redilas", length: 2.4, chassisExtension: 0, price: 53700, updatedAt: "2026-11-26" },
  { id: "p-4", family: "Pickups", body: "Plataforma con redilas", length: 2.8, chassisExtension: 0.4, price: 61200, updatedAt: "2026-12-02" },
  { id: "p-5", family: "Pickups", body: "Plataforma con frontal tipo Laredo", length: 2.4, chassisExtension: 0, price: 59800, updatedAt: "2026-12-02" },
  { id: "p-6", family: "Pickups", body: "Plataforma con frontal tipo Laredo", length: 2.8, chassisExtension: 0.4, price: 67100, updatedAt: "2026-11-20" },
  { id: "c-1", family: "Camiones de 3.5 toneladas", body: "Caja seca", length: 4.2, chassisExtension: 0, price: 198000, updatedAt: "2026-12-02" },
  { id: "c-2", family: "Camiones de 3.5 toneladas", body: "Caja seca", length: 4.8, chassisExtension: 0.6, price: 224000, updatedAt: "2026-12-02" },
  { id: "c-3", family: "Camiones de 3.5 toneladas", body: "Plataforma con redilas", length: 4.2, chassisExtension: 0, price: 139000, updatedAt: "2026-11-26" },
  { id: "c-4", family: "Camiones de 3.5 toneladas", body: "Plataforma con redilas", length: 4.8, chassisExtension: 0.6, price: 158000, updatedAt: "2026-12-02" },
  { id: "c-5", family: "Camiones de 3.5 toneladas", body: "Plataforma con frontal tipo Laredo", length: 4.2, chassisExtension: 0, price: 153000, updatedAt: "2026-12-02" },
  { id: "c-6", family: "Camiones de 3.5 toneladas", body: "Plataforma con frontal tipo Laredo", length: 4.8, chassisExtension: 0.6, price: 176000, updatedAt: "2026-11-20" },
];

export const demoAccessories: CatalogAccessory[] = [
  { id: "a-1", name: "Piso antiderrapante", description: "Lámina antiderrapante", price: 8400, updatedAt: "2026-12-02" },
  { id: "a-2", name: "Cajas de herramienta", description: "Par de cajas laterales", price: 12600, updatedAt: "2026-11-26" },
  { id: "a-3", name: "Porta llanta", description: "Montaje bajo plataforma", price: 3900, updatedAt: "2026-12-02" },
  { id: "a-4", name: "Accesorio especial", description: "Precio por definir con cliente", price: null, updatedAt: "2026-12-02" },
];

export const demoPriceHistory = [
  { date: "2026-12-02", item: "Caja seca · Camión 3.5 t · 4.8 m", previous: 218000, current: 224000, by: "Administración" },
  { date: "2026-11-26", item: "Plataforma con redilas · Pickup · 2.4 m", previous: 51800, current: 53700, by: "Administración" },
  { date: "2026-11-20", item: "Frontal tipo Laredo · Camión 3.5 t · 4.8 m", previous: 169000, current: 176000, by: "Administración" },
];

export const demoQuotes: MockQuote[] = [
  { id: "q-1", folio: "COT-DEMO-026", client: "Transportes del Norte (demo)", brand: "Isuzu", model: "ELF 400", family: "Camiones de 3.5 toneladas", body: "Caja seca", length: 4.2, width: 2.2, height: 2.2, chassisExtension: 0, accessories: [{ id: "a-1", name: "Piso antiderrapante", price: 8400, manual: false }], observations: "Referencia visual de cotización.", validityDays: 15, createdAt: "2026-12-08", status: "Enviada", revision: 1 },
  { id: "q-2", folio: "COT-DEMO-025", client: "Comercializadora Valle (demo)", brand: "Ford", model: "F-350", family: "Pickups", body: "Plataforma con redilas", length: 2.4, width: 1.9, height: 0.45, chassisExtension: 0, accessories: [], observations: "", validityDays: 30, createdAt: "2026-12-06", status: "Aceptada", revision: 2, proofName: "Comprobante opcional adjunto" },
  { id: "q-3", folio: "COT-DEMO-024", client: "Servicios Industriales (demo)", brand: "Hino", model: "300", family: "Camiones de 3.5 toneladas", body: "Plataforma con frontal tipo Laredo", length: 4.8, width: 2.2, height: 0.6, chassisExtension: 0.6, accessories: [], observations: "", validityDays: 15, createdAt: "2026-11-20", status: "Vencida", revision: 1 },
];

const STORAGE_KEY = "ca-portal.cotizaciones.demo.v1";
export function loadMockQuotes(): MockQuote[] {
  if (typeof window === "undefined") return demoQuotes;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return demoQuotes;
    const local = JSON.parse(saved) as MockQuote[];
    return [...demoQuotes.map((demo) => local.find((item) => item.id === demo.id) ?? demo), ...local.filter((item) => !demoQuotes.some((demo) => demo.id === item.id))];
  } catch { return demoQuotes; }
}
export function saveMockQuote(quote: MockQuote) {
  let saved: MockQuote[] = [];
  try { saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as MockQuote[]; } catch { saved = []; }
  const index = saved.findIndex((item) => item.id === quote.id);
  if (index >= 0) saved[index] = quote;
  else saved.unshift(quote);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}
export function updateMockQuote(id: string, update: Partial<MockQuote>) {
  const quotes = loadMockQuotes();
  const quote = quotes.find((item) => item.id === id);
  if (!quote) return;
  saveMockQuote({ ...quote, ...update });
}
