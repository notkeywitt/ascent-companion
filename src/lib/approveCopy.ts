/**
 * What every bill "Approve" button says (QBO_MONEY_AUDIT 1.2, 2026-12-02).
 *
 * Approving a draft bill is the moment JobTread sends it to QuickBooks, and
 * the screens never said so: two bulk approvals sent 205 bills, many of which
 * the bank feed had already brought in, and the bookkeeper deleted 48 by hand.
 * One wording, everywhere a bill is approved.
 */
export const APPROVE_SEND = "Approve & send to QuickBooks";

/** The button: "Approve & send to QuickBooks" or "… (3)". */
export function approveSendLabel(count?: number): string {
  return typeof count === "number" && count > 0 ? `${APPROVE_SEND} (${count})` : APPROVE_SEND;
}

/** The confirm button inside the dialog: "Approve & send 3 bills". */
export function approveSendConfirm(count: number): string {
  return `Approve & send ${count} bill${count === 1 ? "" : "s"}`;
}

/** The dialog's title. */
export function approveSendTitle(count: number, what = "draft bill"): string {
  return `Approve ${count} ${what}${count === 1 ? "" : "s"} and send to QuickBooks?`;
}

/** The sentence under it. */
export const APPROVE_SEND_NOTE =
  "Approving sends each bill to QuickBooks, except one set not to push. " +
  "QuickBooks keeps its copy even if the bill is voided here later, so check it is not already there (for example from the bank feed).";
