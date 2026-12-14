import { redirect } from "next/navigation";

/**
 * The Invoicing hub is retired (owner, 2026-12-14): Invoicing is now the page
 * that was Invoice Status. This stays so old bookmarks and links still land,
 * and carries ?ym along.
 */
export default async function InvoicingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const x of Array.isArray(v) ? v : v ? [v] : []) qs.append(k, x);
  redirect(`/invoicing-summary${qs.size ? `?${qs}` : ""}`);
}
