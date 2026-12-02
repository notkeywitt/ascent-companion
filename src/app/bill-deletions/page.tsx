import { BillsDashboard } from "@/app/bills/BillsDashboard";
import { BillDeletions } from "./BillDeletions";

// A tab of the Bills dashboard; this route keeps its own view gate.
export default function Page() {
  return (
    <BillsDashboard section="deletions">
      <BillDeletions />
    </BillsDashboard>
  );
}
