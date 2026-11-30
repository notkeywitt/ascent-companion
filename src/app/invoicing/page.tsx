import { auth } from "@/auth";
import { readHubLayout } from "@/lib/homeLayoutStore";
import { InvoicingHub } from "./InvoicingHub";

export default async function InvoicingPage() {
  const email = (await auth())?.user?.email ?? "";
  return <InvoicingHub saved={await readHubLayout("invoicing", email)} />;
}
