"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog } from "@/components/Dialog";
import { Button, Notice, btn } from "@/components/ui";
import { cached, forgetFact } from "@/lib/homeFacts";
import type { Reminder } from "@/lib/reminders";

/**
 * REMINDERS (lib/reminders) — the things with a date, the LSWDD way.
 *
 *   RemindersCard  — the stack at the top of Home: each reminder's title, one
 *                    line, its button and Later.
 *   RemindersPopup — mounted once in the root layout: the first reminder that
 *                    is due pops up, at most one per page load, and never on
 *                    the page its button opens.
 *
 * Later (and the pop-up's button) hide a reminder for this person until the
 * next company midnight, on every device. Both read one cached request and
 * re-read together after a Later.
 */

const FACT = "reminders";
const CHANGED = "ascent:reminders-changed";

function loadReminders(): Promise<Reminder[]> {
  return cached(FACT, 10 * 60_000, async () => {
    const r = await fetch("/api/reminders", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    return ((await r.json()).reminders ?? []) as Reminder[];
  });
}

function useReminders(): { items: Reminder[]; later: (id: number) => void } {
  const [items, setItems] = useState<Reminder[]>([]);
  useEffect(() => {
    let alive = true;
    const read = () =>
      loadReminders()
        .then((r) => alive && setItems(r))
        .catch(() => {
          /* a failed read shows nothing — never a false alarm */
        });
    read();
    window.addEventListener(CHANGED, read);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED, read);
    };
  }, []);
  const later = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    forgetFact(FACT);
    fetch("/api/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    })
      .catch(() => {})
      .finally(() => window.dispatchEvent(new Event(CHANGED)));
  }, []);
  return { items, later };
}

const pathOf = (href: string) => href.split("?")[0];

export function RemindersCard({ className = "mb-4" }: { className?: string }) {
  const { items, later } = useReminders();
  if (items.length === 0) return null;
  return (
    <div className={`space-y-2 ${className}`}>
      {items.map((r) => (
        <Notice
          key={r.id}
          tone={r.tone}
          title={r.title}
          action={{ label: r.action, href: r.href }}
          onSnooze={() => later(r.id)}
        >
          <p className="text-[13px]">{r.body}</p>
        </Notice>
      ))}
    </div>
  );
}

export function RemindersPopup() {
  const { items, later } = useReminders();
  const pathname = usePathname() ?? "";
  // One pop-up per page load: after Later, the next one waits for the next load.
  const [done, setDone] = useState(false);
  const r = done ? undefined : items.find((x) => x.popup && pathOf(x.href) !== pathname && !(pathOf(x.href) !== "/" && pathname.startsWith(pathOf(x.href))));
  if (!r) return null;
  const close = () => {
    setDone(true);
    later(r.id);
  };
  return (
    <Dialog
      onClose={close}
      role="alertdialog"
      label={r.title}
      footer={
        <>
          <Link href={r.href} onClick={close} className={btn("primary", "md", "flex-1")}>
            {r.action}
          </Link>
          <Button variant="secondary" onClick={close}>
            Later
          </Button>
        </>
      }
    >
      <h2 className="text-base font-bold tracking-tight">{r.title}</h2>
      <p className="mt-1 text-sm text-neutral-500">{r.body}</p>
    </Dialog>
  );
}
