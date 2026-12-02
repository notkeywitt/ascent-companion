"use client";

/**
 * The admin's "send this to QuickBooks?" dialog. Shown when /api/bill-fields
 * answers 409 with `needsQboPushConfirm`: the document has left draft, so
 * turning Push to QuickBooks on would send it at once. It names the document
 * and its exact amount, and Send passes that amount back so the server can
 * refuse if the bill changed in between (src/lib/qboPushGuard.ts).
 */
import { Dialog } from "@/components/Dialog";
import { Button } from "@/components/ui";
import { qboPushConfirmText, type QboPushConfirm } from "@/lib/qboPushGuard";

export function QboPushConfirmDialog({
  confirm,
  busy,
  onCancel,
  onSend,
}: {
  confirm: QboPushConfirm;
  busy: boolean;
  onCancel: () => void;
  onSend: (amount: number) => void;
}) {
  return (
    <Dialog
      onClose={onCancel}
      busy={busy}
      role="alertdialog"
      size="sm"
      title="Send to QuickBooks?"
      footer={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="secondary" className="min-h-11 w-full" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="min-h-11 w-full"
            onClick={() => onSend(confirm.amount)}
            disabled={busy}
          >
            {busy ? "Sending…" : "Send to QuickBooks"}
          </Button>
        </div>
      }
    >
      <p className="text-sm">{qboPushConfirmText(confirm)}</p>
    </Dialog>
  );
}
