import { QuoteDetailPage } from "@/components/cotizaciones-flexibles";

export default async function CotizacionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <QuoteDetailPage cotizacionId={id} />;
}
