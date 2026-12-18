/**
 * QBO_MONEY_AUDIT 1.2: every bill Approve button says it sends to QuickBooks.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { APPROVE_SEND, approveSendConfirm, approveSendLabel, approveSendTitle } from "./approveCopy";

describe("approve wording", () => {
  it("names QuickBooks", () => {
    expect(approveSendLabel()).toBe("Approve & send to QuickBooks");
    expect(approveSendLabel(3)).toBe("Approve & send to QuickBooks (3)");
    expect(approveSendLabel(0)).toBe(APPROVE_SEND);
    expect(approveSendConfirm(1)).toBe("Approve & send 1 bill");
    expect(approveSendConfirm(2)).toBe("Approve & send 2 bills");
    expect(approveSendTitle(2)).toBe("Approve 2 draft bills and send to QuickBooks?");
  });

  const screens = [
    "app/trackingsheet/BoardClosing.tsx",
    "app/trackingsheet/BoardOverlays.tsx",
    "app/trackingsheet/BillCodingCard.tsx",
    "app/payments/SunsetStatements.tsx",
    "components/ApproveAllBills.tsx",
    "app/bills/BillsBrowser.tsx",
    "app/lswdd/StatementBills.tsx",
  ];
  it.each(screens)("%s uses the shared wording", (f) => {
    const s = readFileSync(join(__dirname, "..", f), "utf8");
    expect(s).toMatch(/from "@\/lib\/approveCopy"/);
    expect(s).not.toMatch(/"Approve Draft Bills"|"Approve All Bills"|"Approve this bill"|`Approve all \(/);
  });
});
