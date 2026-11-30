"use client";

import { useEffect, useState } from "react";

import { Banner, EmptyState, ListCard, ListRow, Loading, SectionHeading } from "@/components/ui";
import type { AskedQuestion } from "@/lib/chatMemory";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * The AscentBot page's question log: every question asked in Google Chat,
 * newest first, with who asked and the answer given. Tap a row to read the
 * answer. Read-only.
 */
export function QuestionLog() {
  const [rows, setRows] = useState<AskedQuestion[] | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/ascentbot/questions")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Request failed (${res.status}).`);
        setRows(body.questions as AskedQuestion[]);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <section>
      <SectionHeading>Questions asked</SectionHeading>
      <p className="mb-3 text-xs text-neutral-500">
        Every question people ask AscentBot in Google Chat, newest first. Commands and refused questions show here too,
        without an answer.
      </p>
      {err && <Banner tone="error">{err}</Banner>}
      {!rows ? (
        err ? null : <Loading />
      ) : rows.length ? (
        <ListCard className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {rows.map((q, i) => (
            <div key={`${q.at}-${i}`}>
              <ListRow
                wrap
                chevron={false}
                onClick={() => setOpen(open === i ? null : i)}
                label={q.text}
                desc={[q.author || "Someone", when(q.at), q.answer ? "" : "No answer saved"].filter(Boolean).join(" · ")}
              />
              {open === i && q.answer && (
                <p className="whitespace-pre-wrap px-3 pb-3 text-sm text-neutral-600 dark:text-neutral-300">{q.answer}</p>
              )}
            </div>
          ))}
        </ListCard>
      ) : (
        <EmptyState>No questions have been asked yet.</EmptyState>
      )}
    </section>
  );
}
