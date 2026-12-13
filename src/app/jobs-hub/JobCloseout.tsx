"use client";

import { useEffect, useState } from "react";
import { Banner, Button, Card, Checkbox, Loading, MetaLine, QuietInput } from "@/components/ui";
import {
  CLOSEOUT_ITEMS,
  applyCloseoutOp,
  type CloseoutKey,
  type CloseoutOp,
  type CloseoutState,
} from "@/lib/jobCloseout";

/**
 * A job's Closeout tab on the Jobs page (src/lib/jobCloseout.ts,
 * /api/job-closeout): each item ticked with a date and who. Final lien waivers
 * tick themselves from the Lien Waivers tab. Writes the companion DB only.
 */

type Waivers = { vendors: number; missing: string[] } | null;

const who = (email: string) => email.split("@")[0];
const todayIso = () => new Date().toLocaleDateString("en-CA");

export function JobCloseout({
  jobId,
  jobName,
  onOpen,
  canManual,
}: {
  jobId: string;
  jobName: string;
  onOpen: (tab: "punch" | "manual") => void;
  canManual: boolean;
}) {
  const [state, setState] = useState<CloseoutState | null>(null);
  const [waivers, setWaivers] = useState<Waivers>(null);
  const [letterUrl, setLetterUrl] = useState("");
  const [letterDraft, setLetterDraft] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/job-closeout?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setError(d.error);
        else {
          setState(d.state);
          setWaivers(d.waivers);
          setLetterUrl(d.letterUrl ?? "");
        }
      })
      .catch(() => !cancelled && setError("Could not load the closeout checklist."));
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const send = async (op: CloseoutOp) => {
    if (!state) return;
    const before = state;
    setState(applyCloseoutOp(state, op, "", new Date().toISOString()));
    setError("");
    try {
      const r = await fetch("/api/job-closeout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, jobName, op }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "Not saved.");
      setState(d.state);
    } catch (e) {
      setState(before);
      setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveLetter = async () => {
    const url = (letterDraft ?? "").trim();
    setLetterDraft(null);
    if (url === letterUrl) return;
    const r = await fetch("/api/job-closeout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ letterUrl: url }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) setError(d.error || "Not saved.");
    else setLetterUrl(url);
  };

  if (!state) return error ? <Banner tone="error">{error}</Banner> : <Loading />;

  const waiversAuto = !!waivers && waivers.vendors > 0 && waivers.missing.length === 0;
  const isDone = (key: CloseoutKey) => !!state.items[key]?.done || (key === "waivers" && waiversAuto);
  const doneCount = CLOSEOUT_ITEMS.filter((i) => isDone(i.key)).length;

  const extra = (key: CloseoutKey): React.ReactNode => {
    switch (key) {
      case "punch":
        return (
          <Button size="xs" variant="ghost" onClick={() => onOpen("punch")}>
            Open punch list
          </Button>
        );
      case "house-manual":
        return canManual ? (
          <Button size="xs" variant="ghost" onClick={() => onOpen("manual")}>
            Open house manual
          </Button>
        ) : null;
      case "waivers":
        if (!waivers) return <span className="text-[12px] text-neutral-500">Could not check the lien waivers</span>;
        if (waivers.vendors === 0) return <span className="text-[12px] text-neutral-500">No vendors that give lien waivers</span>;
        if (waiversAuto) return <span className="text-[12px] text-ok">All in</span>;
        return (
          <span className="text-[12px] text-warn">
            {waivers.missing.length} missing: {waivers.missing.join(", ")}
          </span>
        );
      case "warranty-letter":
        if (letterDraft !== null)
          return (
            <QuietInput
              autoFocus
              type="url"
              aria-label="Warranty letter link"
              placeholder="https://"
              value={letterDraft}
              onChange={(e) => setLetterDraft(e.target.value)}
              onBlur={() => void saveLetter()}
            />
          );
        return (
          <span className="inline-flex items-center gap-2">
            {letterUrl ? (
              <a href={letterUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold text-accent hover:underline">
                Warranty letter
              </a>
            ) : (
              <span className="text-[12px] text-neutral-500">Warranty letter not added yet</span>
            )}
            <Button size="xs" variant="ghost" onClick={() => setLetterDraft(letterUrl)}>
              {letterUrl ? "Change link" : "Add link"}
            </Button>
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <div className="text-[17px] font-semibold">Closeout</div>
        <MetaLine items={[`${doneCount} of ${CLOSEOUT_ITEMS.length} done`]} />
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      <Card pad={false} className="divide-y divide-line-soft">
        {CLOSEOUT_ITEMS.map((item) => {
          const cur = state.items[item.key];
          const done = isDone(item.key);
          const auto = item.key === "waivers" && waiversAuto && !cur?.done;
          const x = extra(item.key);
          return (
            <div key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
              <Checkbox
                className="min-h-11 min-w-0 flex-1 lg:min-h-8"
                checked={done}
                disabled={auto}
                onChange={(e) =>
                  void send({ op: "set", key: item.key, done: e.target.checked, date: e.target.checked ? cur?.date || todayIso() : cur?.date ?? "" })
                }
                label={<span className={done ? "text-neutral-500 dark:text-neutral-400" : ""}>{item.label}</span>}
              />
              <QuietInput
                type="date"
                aria-label={`${item.label}: date`}
                className="!w-auto"
                value={cur?.date ?? ""}
                onChange={(e) =>
                  void send({
                    op: "set",
                    key: item.key,
                    done: item.key === "warranty-start" ? !!e.target.value : !!cur?.done,
                    date: e.target.value,
                  })
                }
              />
              {(x || cur?.by) && (
                <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-6">
                  {x}
                  {cur?.by && <MetaLine items={[who(cur.by)]} />}
                </div>
              )}
            </div>
          );
        })}
      </Card>
    </div>
  );
}
