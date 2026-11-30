import { listSupplies } from "@/lib/supplies";
import type { Supply } from "@/lib/supplyRules";
import { ShopSupplies } from "./ShopSupplies";

/**
 * Shop Supplies — what is on the shop shelf and what is running low, in the
 * Tools group's tab row. Companion database only (src/lib/supplies.ts); writes
 * go to /api/supplies. Gated by the "supplies" view (every role). The Office
 * Dashboard's Office Supplies card is the same list for the office.
 */
export const dynamic = "force-dynamic";
export const metadata = { title: "Shop Supplies" };

export default async function SuppliesPage() {
  // A failed read leaves the list to load itself and show its own error.
  const initial: Supply[] | undefined = await listSupplies("shop").catch(() => undefined);
  return <ShopSupplies initial={initial} />;
}
