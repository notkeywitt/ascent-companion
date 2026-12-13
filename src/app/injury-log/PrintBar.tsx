"use client";

import { btn, Button, PageHeader } from "@/components/ui";

/** The printable form's title, Back and Print. Hidden on paper. */
export function PrintBar({ title, year }: { title: string; year: number }) {
  return (
    <div className="no-print">
      <PageHeader
        title={title}
        actions={
          <>
            <a href={`/injury-log?year=${year}`} className={btn("outline", "md")}>
              Back
            </a>
            <Button onClick={() => window.print()}>Print</Button>
          </>
        }
      />
    </div>
  );
}
