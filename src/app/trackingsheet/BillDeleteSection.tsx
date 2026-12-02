"use client";

import { useCallback, useEffect, useState } from "react";

import { toast } from "@/components/Toast";
import { Button, MetaLine, SectionLabel, Textarea } from "@/components/ui";
import { canMarkForDeletion, dateLabel, personLabel, type BillDeletion } from "@/lib/billDeletionRules";

/**
 * The bill card's last section: DELETE (owner, 2026-12-01).
 *
 * Only an admin deletes a bill. Office and lead mark it for deletion with a
 * reason, and an admin sees it under Bills → Deletions. A delete removes the
 * bill from JobTread without sending it to QuickBooks (the old void sent a
 * draft there) and keeps a full copy in the app (/api/delete-bill).
 *
 * The admin's delete follows the host: STAGED behind Save on the board and the
 * coding queue (`stageDelete`), at once where the host offers no Save
 * (`onDeleted`). Marking changes nothing in JobTread, so it saves at once.
 */
export function BillDeleteSection({
  docId,
  label,
  role,
  canDelete,
  staged,
  stageDelete,
  onDeleted,
  noteClass,
  btnClass,
}: {
  docId: string;
  label: string;
  role: string;
  /** Admin with JobTread writes on. */
  canDelete: boolean;
  /** The delete is staged behind the host's Save. */
  staged: boolean;
  stageDelete?: () => void;
  onDeleted?: () => void;
  noteClass: string;
  btnClass: string;
}) {
  const [mark, setMark] = useState<BillDeletion | null>(null);
  const [writing, setWriting] = useState(false);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [msg, setMsg] = useState("");
  const canMark = canMarkForDeletion(role);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/bill-deletions?docId=${encodeURIComponent(docId)}`);
      const j = await r.json().catch(() => ({}));
      setMark(r.ok ? (j.mark ?? null) : null);
    } catch {
      setMark(null);
    }
  }, [docId]);

  useEffect(() => {
    setMark(null);
    setAsking(false);
    setReason("");
    setMsg("");
    if (canMark) void load();
  }, [canMark, load]);

  if (!canMark) return null;

  const send = async (method: "POST" | "PATCH", body: unknown) => {
    setWriting(true);
    setMsg("");
    try {
      const r = await fetch("/api/bill-deletions", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) {
        setMsg(j.error ?? "That did not save.");
        return false;
      }
      setMark(method === "POST" ? (j.mark ?? null) : null);
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Network error");
      return false;
    } finally {
      setWriting(false);
    }
  };

  const markIt = async () => {
    if (!reason.trim()) {
      setMsg("Say why it should be deleted.");
      return;
    }
    if (await send("POST", { docId, reason })) {
      setAsking(false);
      setReason("");
      toast("Marked for deletion");
    }
  };

  const unmark = async () => {
    if (mark && (await send("PATCH", { id: mark.id, action: "cancel" }))) toast("Mark taken off");
  };

  const deleteNow = async () => {
    const ok = window.confirm(
      `Delete ${label}?\n\nIt is removed from JobTread and nothing goes to QuickBooks. Its tracking sheet row is kept as deleted, its PDF moves to the quarantine folder, and the app keeps a full copy under Bills → Deletions.`,
    );
    if (!ok) return;
    setWriting(true);
    setMsg("");
    try {
      const r = await fetch("/api/delete-bill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, reason: mark?.reason ?? "" }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) setMsg(j.error ?? "The delete failed.");
      else {
        toast("Bill deleted");
        onDeleted?.();
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setWriting(false);
    }
  };

  return (
    <section>
      <SectionLabel className="mb-2">Delete</SectionLabel>
      {mark && (
        <div className="mb-2">
          <p className="text-xs font-semibold text-warn">Marked for deletion</p>
          <MetaLine
            className="mt-0.5"
            items={[personLabel(mark.markedBy), dateLabel(mark.markedAt), mark.reason].filter(Boolean)}
          />
        </div>
      )}

      {canDelete ? (
        <>
          <p className={noteClass}>
            {stageDelete
              ? "Deletes it from JobTread when you save. Nothing goes to QuickBooks, and the app keeps a full copy under Bills → Deletions."
              : "Deletes it from JobTread. Nothing goes to QuickBooks, and the app keeps a full copy under Bills → Deletions."}
          </p>
          {stageDelete ? (
            <Button variant={staged ? "secondary" : "danger"} size="sm" className={btnClass} onClick={stageDelete}>
              {staged ? "Undo delete" : "Delete this bill"}
            </Button>
          ) : (
            <Button variant="danger" size="sm" className={btnClass} onClick={() => void deleteNow()} disabled={writing}>
              {writing ? "Deleting…" : "Delete this bill"}
            </Button>
          )}
          {staged && <p className="mt-1.5 text-[11px] font-semibold text-warn">Deleted when you save.</p>}
        </>
      ) : mark ? (
        <>
          <p className={noteClass}>An admin will delete it, or take the mark off if it should stay.</p>
          <Button variant="secondary" size="sm" className={btnClass} onClick={() => void unmark()} disabled={writing}>
            {writing ? "Saving…" : "Take the mark off"}
          </Button>
        </>
      ) : asking ? (
        <>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="Why should it be deleted? (a duplicate, the wrong vendor…)"
            aria-label="Why should this bill be deleted?"
            autoFocus
          />
          <div className="mt-2 flex gap-2">
            <Button variant="danger" size="sm" className="flex-1" onClick={() => void markIt()} disabled={writing}>
              {writing ? "Saving…" : "Mark for deletion"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAsking(false)} disabled={writing}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className={noteClass}>Only an admin can delete a bill. Mark it, and an admin will see it under Bills → Deletions.</p>
          <Button variant="secondary" size="sm" className={btnClass} onClick={() => setAsking(true)}>
            Mark for deletion
          </Button>
        </>
      )}

      {canDelete && mark && (
        <Button variant="ghost" size="xs" className="mt-2" onClick={() => void unmark()} disabled={writing}>
          Take the mark off
        </Button>
      )}
      {msg && <p className="mt-1.5 text-[11px] text-danger">{msg}</p>}
    </section>
  );
}
