import { QuoteFormPage } from "@/components/cotizaciones-flexibles";

export default async function NuevaCotizacionPage({ searchParams }: { searchParams: Promise<{ cotizacion?: string; origen?: string }> }) {
  return <QuoteFormPage searchParams={await searchParams} />;
}
