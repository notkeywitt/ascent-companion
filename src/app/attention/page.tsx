import Link from "next/link";

import { FindingsInbox } from "@/components/FindingsInbox";
import { PageHeader } from "@/components/ui";
import { kindLabel } from "@/lib/attentionKinds";

/**
 * The warnings, item by item: what a Needs attention row opens when no other
 * page lists its items (`?source=` one kind), and "See every warning" (no
 * source). Each item has Fix, Later (hidden from you until tomorrow) and ✕
 * "Not a problem" (hidden from everyone). Gated by the `attention` view; the
 * list shows only the kinds the reader may see (lib/attentionKinds).
 */
export const dynamic = "force-dynamic";
export const metadata = { title: "Warnings" };

export default async function AttentionPage({ searchParams }: { searchParams: Promise<{ source?: string }> }) {
  const source = (await searchParams).source?.trim() || undefined;
  return (
    <main className="w-full max-w-2xl px-4 pb-24 pt-6 pad:px-7">
      <PageHeader title={source ? kindLabel(source) : "Every warning"} />
      {source && (
        <Link href="/attention" className="-mt-2 mb-3 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-2">
          See every warning
        </Link>
      )}
      <FindingsInbox source={source} />
    </main>
  );
}
