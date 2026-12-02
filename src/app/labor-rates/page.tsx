"use client";

import { useEffect, useState } from "react";

import { Banner, Button, Dialog, Loading, PageHeader, inputCls, tableCls } from "@/components/ui";
import { money } from "@/lib/money";

import { LaborRatesMap } from "./LaborRatesMap";
import { PayTypeRules } from "./PayTypeRules";
import { HubTabs } from "@/components/HubTabs";

interface PayType {
  name: string;
  hourlyRate: number;
}
interface Member {
  membershipId: string;
  userId: string;
  name: string;
  types: PayType[];
  ratesReadable: boolean;
}

// Leave pay types the Time-Off feature posts against — warn before removing one.
const PROTECTED = new Set(["paid time off", "sick pay"]);
const isProtected = (name: string) => PROTECTED.has(name.trim().toLowerCase());
const perHour = (n: number) => `${money(n)}/hr`;

export default function LaborRatesPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [jtErr, setJtErr] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // per-member editor (exact replace of the shown, ORDERED list)
  const [editing, setEditing] = useState<Member | null>(null);
  const [draft, setDraft] = useState<PayType[]>([]);

  async function load() {
    setLoading(true);
    try {
      const mRes = await fetch("/api/labor-rates/members");
      const mJson = await mRes.json();
      if (!mRes.ok) setJtErr(mJson.error || "Could not load employees from JobTread.");
      else setMembers(mJson.members ?? []);
    } catch (e) {
      setJtErr(e instanceof Error ? e.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  // ---- apply response handling ----
  function applyResult(json: { wrote?: boolean; previewed?: boolean; message?: string; results?: { membershipId: string; ok: boolean; error?: string; types?: PayType[] }[] }) {
    if (json.previewed) {
      setNotice({ tone: "warning", text: json.message || "Writes are OFF — nothing was sent to JobTread." });
      return false;
    }
    const results = json.results ?? [];
    setMembers((ms) =>
      ms.map((m) => {
        const r = results.find((x) => x.membershipId === m.membershipId && x.ok && x.types);
        return r ? { ...m, types: r.types as PayType[] } : m;
      }),
    );
    const failed = results.filter((r) => !r.ok);
    if (failed.length) setNotice({ tone: "error", text: `${failed.length} update(s) failed: ${failed.map((f) => f.error).join("; ")}` });
    else setNotice({ tone: "success", text: `Updated ${results.length} employee${results.length === 1 ? "" : "s"} in JobTread.` });
    return failed.length === 0;
  }

  // ---- per-member editor (exact replace, ordered) ----
  function openEditor(m: Member) {
    setEditing(m);
    setDraft(m.types.map((t) => ({ name: t.name, hourlyRate: t.hourlyRate })));
  }
  function move(i: number, dir: -1 | 1) {
    setDraft((d) => {
      const n = [...d];
      const j = i + dir;
      if (j < 0 || j >= n.length) return n;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  }
  async function saveEditor() {
    if (!editing || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/labor-rates/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "set", membershipId: editing.membershipId, types: draft }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed.");
      const ok = applyResult(json);
      if (ok || json.previewed) setEditing(null);
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="w-full max-w-4xl lg:max-w-6xl 2xl:max-w-[1600px] px-4 pad:px-7 pb-24 pt-6">
      <HubTabs hub="people" />
      <PageHeader
        title="Pay Rates"
        className="!mb-3"
      />

      {notice && <Banner tone={notice.tone} className="mb-4">{notice.text}</Banner>}
      <LaborRatesMap />
      {loading && <Loading label="Loading rates…" />}

      {!loading && (
        <div className="xl:grid xl:grid-cols-2 xl:items-start xl:gap-8">
          <div className="min-w-0">
          {/* ---- Employee + job + cost code → pay type, read by the time page ---- */}
          {!jtErr && <PayTypeRules members={members} />}
          </div>

          {/* ---- Employees ---- */}
          {jtErr ? (
            <Banner tone="warning" className="mb-4">Employees couldn’t load from JobTread ({jtErr}).</Banner>
          ) : (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-neutral-500">Employees &amp; their rates</h2>

              <div className="overflow-x-auto rounded-card border border-line bg-white dark:bg-ink-raised">
                <table className={`${tableCls.root} min-w-[40rem]`}>
                  <thead>
                    <tr>
                      <th className={tableCls.th}>Employee</th>
                      <th className={tableCls.th}>Rates (in push order)</th>
                      <th className={tableCls.th} />
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.membershipId} className={tableCls.tr}>
                        <td className={`${tableCls.td} font-medium`}>{m.name}</td>
                        <td className={tableCls.td}>
                          {m.types.length === 0 ? (
                            <span className="text-neutral-400">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {m.types.map((t, i) => (
                                <span key={`${t.name}-${i}`} className="inline-flex items-center gap-1 rounded-pill bg-neutral-100 px-2 py-0.5 text-[11px] dark:bg-white/10">
                                  <span className="font-medium">{t.name}</span>
                                  <span className="tabular-nums text-neutral-500">{perHour(t.hourlyRate)}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className={`${tableCls.td} text-right`}>
                          <button onClick={() => openEditor(m)} className="rounded-control border border-neutral-300 px-3 py-1 text-xs font-semibold transition hover:border-accent hover:text-accent dark:border-neutral-600">
                            Edit rates
                          </button>
                        </td>
                      </tr>
                    ))}
                    {members.length === 0 && (
                      <tr><td colSpan={3} className="px-3 py-6 text-center text-neutral-500">No internal employees found in JobTread.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ---- per-member editor modal (exact replace, ordered) ---- */}
      {editing && (
        <Dialog
          onClose={() => setEditing(null)}
          busy={busy}
          title={editing.name}
          description="Rates in JobTread. Saving sets this employee’s pay types to exactly this list, in this order (removing any you delete here). Use ↑/↓ to set the push order."
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
              <Button onClick={saveEditor} disabled={busy || draft.length > 20}>
                {busy ? "Saving…" : "Save to JobTread"}
              </Button>
            </>
          }
        >

            <div className="space-y-2">
              {draft.map((t, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <div className="flex flex-col">
                    <button onClick={() => move(i, -1)} disabled={i === 0} title="Move up" className="px-1 text-xs text-neutral-500 hover:text-accent disabled:opacity-30">▲</button>
                    <button onClick={() => move(i, 1)} disabled={i === draft.length - 1} title="Move down" className="px-1 text-xs text-neutral-500 hover:text-accent disabled:opacity-30">▼</button>
                  </div>
                  <input
                    value={t.name}
                    onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    className={inputCls + " flex-1"}
                  />
                  <div className="relative w-24">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-neutral-400">$</span>
                    <input
                      value={String(t.hourlyRate)}
                      inputMode="decimal"
                      onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, hourlyRate: Number(e.target.value.replace(/[^0-9.]/g, "")) || 0 } : x)))}
                      className={inputCls + " pl-5"}
                    />
                  </div>
                  <button
                    onClick={() => {
                      if (isProtected(t.name) && !confirm(`“${t.name}” is used to post time off. Remove it anyway?`)) return;
                      setDraft((d) => d.filter((_, j) => j !== i));
                    }}
                    title="Remove"
                    className="rounded-control px-2 py-1 text-xs font-semibold text-danger hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    ✕
                  </button>
                </div>
              ))}
              {draft.length === 0 && <p className="text-sm text-neutral-500">No pay types — add one below.</p>}
            </div>

            <button onClick={() => setDraft((d) => [...d, { name: "", hourlyRate: 0 }])} className="mt-3 text-xs font-semibold text-accent hover:underline">
              + Add a custom rate
            </button>

            {draft.length > 20 && <p className="mt-3 text-[11px] text-danger">JobTread allows at most 20 pay types per employee.</p>}
        </Dialog>
      )}
    </main>
  );
}
