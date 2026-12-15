import { Suspense } from "react";
import { Bookkeeper } from "./Bookkeeper";

// Suspense because the page reads the month from the address (?ym).
export default function BookkeeperPage() {
  return (
    <Suspense fallback={null}>
      <Bookkeeper />
    </Suspense>
  );
}
