import { Suspense } from "react";
import { InvoicingSummary } from "./InvoicingSummary";

// Suspense because the page's tab strip reads ?ym (useSearchParams).
export default function InvoicingSummaryPage() {
  return (
    <Suspense fallback={null}>
      <InvoicingSummary />
    </Suspense>
  );
}
