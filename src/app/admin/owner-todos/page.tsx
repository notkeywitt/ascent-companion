import { PageHeader } from "@/components/ui";
import { AdminTabs } from "@/app/admin/AdminTabs";
import { OwnerTodos } from "./OwnerTodos";

export const metadata = { title: "Owner To-Dos" };

/** Admin → Owner To-Dos: the steps only the owner can do, ticked in JobTread.
 *  Gated by the `owner-todos` view (admin only). */
export default function OwnerTodosPage() {
  return (
    <main className="w-full max-w-2xl px-4 pb-24 pt-6 pad:px-7">
      <AdminTabs />
      <PageHeader title="Owner To-Dos" />
      <OwnerTodos />
    </main>
  );
}
