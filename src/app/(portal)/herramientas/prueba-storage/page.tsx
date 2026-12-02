import { notFound } from "next/navigation";
import { StorageSmokeClient } from "./storage-smoke-client";
import { isStorageSmokeDevelopmentOnly } from "@/lib/storage-smoke";

export const dynamic = "force-dynamic";

export default function StorageSmokePage() {
  if (!isStorageSmokeDevelopmentOnly(process.env.NODE_ENV)) notFound();
  return <StorageSmokeClient />;
}
