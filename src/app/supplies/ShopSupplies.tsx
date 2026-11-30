"use client";

import { SuppliesList } from "@/components/SuppliesList";
import { ToolsTabs, toolsTitle } from "@/components/ToolsTabs";
import { PageHeader } from "@/components/ui";
import type { Supply } from "@/lib/supplyRules";

export function ShopSupplies({ initial }: { initial?: Supply[] }) {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
      <ToolsTabs current="supplies" />
      <PageHeader title={toolsTitle("supplies")} />
      <SuppliesList area="shop" endpoint="/api/supplies" initial={initial} />
    </main>
  );
}
