"use client";

import { useEffect, useState } from "react";

import { PageHeader, Tabs } from "@/components/ui";
import { AdminBackLink } from "../AdminBackLink";
import { ChangeLogPanel } from "../ChangeLogPanel";
import { DigestSettingsPanel } from "../DigestSettingsPanel";

type DigestTab = "digest" | "changelog";

const SECTIONS: { id: DigestTab; label: string }[] = [
  { id: "digest", label: "Digest" },
  { id: "changelog", label: "Change Log" },
];

/** Admin → Digest & Change Log as its own page (they were tabs of
 *  /admin/access until 2026-12-15). `?tab=changelog` opens the Change Log.
 *  Gated by the `admin` view, like the rest of /admin. */
export default function DigestPage() {
  const [tab, setTabState] = useState<DigestTab>("digest");
  // Read once on mount (not useSearchParams, which would need a Suspense
  // wrapper), and kept in the address so Back and a shared link reopen it.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "changelog") setTabState("changelog");
  }, []);
  const setTab = (t: DigestTab) => {
    setTabState(t);
    const url = new URL(window.location.href);
    if (t === "digest") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url);
  };
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-[1600px]">
      <AdminBackLink />
      <PageHeader title="Digest & Change Log" className="!mb-4" />
      <Tabs
        label="Digest sections"
        items={SECTIONS.map((t) => ({ key: t.id, label: t.label, active: tab === t.id, onClick: () => setTab(t.id) }))}
      />
      {tab === "changelog" ? <ChangeLogPanel /> : <DigestSettingsPanel />}
    </main>
  );
}
