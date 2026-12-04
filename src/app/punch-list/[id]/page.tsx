import { SheetPunchList } from "../SheetPunchList";

/**
 * One imported punch list — the office's copy of a customer's Google Sheet,
 * worked on a phone (src/lib/punchSheet.ts). Gated by the "punch-list" view.
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SheetPunchList id={id} />;
}
