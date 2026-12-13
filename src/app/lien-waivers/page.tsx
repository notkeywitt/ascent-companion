import { Suspense } from "react";
import { BillsDashboard } from "@/app/bills/BillsDashboard";
import { LienWaivers } from "./LienWaivers";

// A tab of the Bills dashboard; this route keeps its own view gate.
export default function Page() {
  return (
    <BillsDashboard section="waivers">
      <Suspense fallback={null}>
        <LienWaivers />
      </Suspense>
    </BillsDashboard>
  );
}
