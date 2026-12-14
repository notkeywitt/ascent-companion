import { AdminDirectory } from "./AdminDirectory";

export const metadata = { title: "Admin" };

/** The Admin hub's front page: every admin tool in four groups, with a find
 *  box (owner, 2026-12-14). The Access manager moved to /admin/access. Gated
 *  by the `admin` view; each row shows only to someone who holds its own view. */
export default function AdminPage() {
  return <AdminDirectory />;
}
