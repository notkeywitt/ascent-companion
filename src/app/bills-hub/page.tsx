import { auth } from "@/auth";
import { readHubLayout } from "@/lib/homeLayoutStore";
import { BillsHub } from "./BillsHub";

export default async function BillsHubPage() {
  const email = (await auth())?.user?.email ?? "";
  return <BillsHub saved={await readHubLayout("bills", email)} />;
}
