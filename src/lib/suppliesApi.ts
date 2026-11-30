/**
 * The supplies routes, built once for both areas. SERVER ONLY.
 *   /api/supplies         → shop   (the "supplies" view: every role)
 *   /api/office/supplies  → office (the "office" view: office + admin)
 * Companion-only; nothing here touches JobTread.
 *
 * GET                        → { supplies }
 * POST { name, unit, … }     → { supply }   add (journalled)
 * PUT { id, … }              → { supply }   save the changed fields (journalled)
 * PATCH { id, delta }        → { supply }   a +/- tap
 * PATCH { id, requested }    → { supply }   a requisition was filed for it
 * DELETE ?id=                → { ok }       field accounts cannot (journalled)
 */
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { openJournal } from "@/lib/financialJournal";
import {
  addSupply,
  adjustSupply,
  deleteSupply,
  getSupply,
  listSupplies,
  markRequested,
  updateSupply,
} from "@/lib/supplies";
import { cleanDelta, cleanSupplyInput, type SupplyArea } from "@/lib/supplyRules";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export function suppliesHandlers(area: SupplyArea, source: string) {
  const who = async () => {
    const s = await auth();
    return { email: s?.user?.email ?? "", role: s?.user?.role ?? "field" };
  };

  async function GET() {
    return NextResponse.json({ supplies: await listSupplies(area) });
  }

  async function POST(req: NextRequest) {
    const { values, error } = cleanSupplyInput(await req.json().catch(() => null), true);
    if (error) return fail(error);
    const supply = await addSupply(area, values, (await who()).email);
    const journal = await openJournal(source);
    await journal.record([{ action: "supply.add", entity: "supply", entityId: String(supply.id), after: { area, ...values } }]);
    return NextResponse.json({ supply });
  }

  async function PUT(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const id = Number(body?.id);
    if (!Number.isInteger(id)) return fail("Bad supply id.");
    const { values, error } = cleanSupplyInput(body, false);
    if (error) return fail(error);
    const saved = await updateSupply(area, id, values, (await who()).email);
    if (!saved) return fail("No such supply.", 404);
    if (saved.changed.length > 0) {
      const journal = await openJournal(source);
      await journal.record(
        saved.changed.map((c) => ({
          action: "supply.set",
          entity: "supply",
          entityId: String(id),
          field: c.key,
          before: c.before,
          after: c.after,
          beforeSource: "read" as const,
        })),
      );
    }
    return NextResponse.json({ supply: saved.supply });
  }

  async function PATCH(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const id = Number(body?.id);
    if (!Number.isInteger(id)) return fail("Bad supply id.");
    const { email } = await who();
    let supply;
    if (body?.requested === true) supply = await markRequested(area, id, email);
    else {
      const delta = cleanDelta(body?.delta);
      if (delta === null) return fail("Send a whole-number change.");
      supply = await adjustSupply(area, id, delta, email);
    }
    if (!supply) return fail("No such supply.", 404);
    return NextResponse.json({ supply });
  }

  async function DELETE(req: NextRequest) {
    const id = Number(req.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id)) return fail("Bad supply id.");
    if ((await who()).role === "field") return fail("Field accounts cannot delete supplies.", 403);
    const found = await getSupply(area, id);
    if (!found) return fail("No such supply.", 404);
    await deleteSupply(area, id);
    const journal = await openJournal(source);
    await journal.record([
      { action: "supply.delete", entity: "supply", entityId: String(id), before: found, beforeSource: "read" },
    ]);
    return NextResponse.json({ ok: true });
  }

  return { GET, POST, PUT, PATCH, DELETE };
}
