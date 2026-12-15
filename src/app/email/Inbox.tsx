"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAccess } from "@/components/AccessProvider";
import { Segmented } from "@/components/ui";
import { setUrlParam } from "@/lib/urlParam";
import { EmailInvoices } from "./EmailInvoices";
import { NotInJobTread } from "@/app/needs-project/NotInJobTread";
import VendorMail from "@/app/vendor-mail/VendorMail";
import { ScriptJobs } from "@/components/ScriptJobs";

/**
 * INCOMING BILLS — ONE INBOX (CONSOLIDATION_PLAN.md stage 3). Three stages of
 * the same bill, which used to be three pages:
 *   To log      — invoice emails not yet logged (was Email Invoices)
 *   Stuck       — captured bills that did not reach JobTread (was Not in JobTread)
 *   Check mail  — every vendor email and whether it was captured (was Mail Check)
 * Each section shows only to someone who holds its view, and only the open one
 * loads: Check mail's sweep can take two minutes. ?section= picks one;
 * /needs-project and /vendor-mail redirect here. It is the Bills dashboard's
 * Inbox tab, so the dashboard draws the page frame.
 */
const SECTIONS = [
  { id: "log", label: "To log", view: "email" },
  { id: "stuck", label: "Stuck", view: "needs-project" },
  { id: "mail", label: "Check mail", view: "vendor-mail" },
];

export function Inbox() {
  const { can } = useAccess();
  const search = useSearchParams();
  const sections = SECTIONS.filter((x) => can(x.view));
  const [section, setSection] = useState(() => {
    const want = search.get("section") ?? "";
    return sections.some((x) => x.id === want) ? want : sections[0]?.id ?? "log";
  });

  // One tab row on the Bills page: these three sit as a compact switch in the
  // open section's header, beside its Refresh button.
  const switcher =
    sections.length > 1 ? (
      <Segmented
        label="Inbox sections"
        value={section}
        options={sections.map((x) => ({ value: x.id, label: x.label }))}
        onChange={(id) => {
          setSection(id);
          setUrlParam("section", id === sections[0].id ? "" : id);
        }}
      />
    ) : undefined;

  return (
    <>
      {section === "log" && can("email") && <EmailInvoices embedded switcher={switcher} />}
      {/* The email scans, from the retired Actions page (stage 6). */}
      {section === "log" && can("actions") && (
        <div className="mt-8 lg:max-w-4xl">
          <ScriptJobs
            title="Scan the mailbox now"
            keys={["frequentEmailScan", "scanJtInvoiceCaptureTags", "scanJtTodoCaptureTags"]}
          />
        </div>
      )}
      <div className="lg:max-w-4xl">
        {section === "stuck" && can("needs-project") && <NotInJobTread embedded switcher={switcher} />}
        {section === "mail" && can("vendor-mail") && <VendorMail embedded switcher={switcher} />}
      </div>
    </>
  );
}
