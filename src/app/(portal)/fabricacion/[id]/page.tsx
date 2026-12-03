import { FabricationOrderDetail } from "./order-detail";

export default async function FabricacionDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FabricationOrderDetail orderId={id} />;
}
