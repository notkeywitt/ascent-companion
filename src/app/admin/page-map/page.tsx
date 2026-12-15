import { PageHeader } from "@/components/ui";
import { AdminBackLink } from "../AdminBackLink";
import { PageMapPanel } from "../PageMapPanel";

export const metadata = { title: "Page Map" };

/** Admin → Page Map as its own page (it was a tab of /admin/access until
 *  2026-12-15). Gated by the `admin` view, like the rest of /admin. */
export default function PageMapPage() {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-[1600px]">
      <AdminBackLink />
      <PageHeader title="Page Map" className="!mb-4" />
      <PageMapPanel />
    </main>
  );
}
