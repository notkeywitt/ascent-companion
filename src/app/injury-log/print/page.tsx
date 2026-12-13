import { tableCls } from "@/components/ui";
import { INJURY_TYPES, logRows, type Classification } from "@/lib/incidentRules";
import { listIncidents } from "@/lib/incidents";

import { PrintBar } from "../PrintBar";
import { yearParam } from "../yearParam";

export const metadata = { title: "Injury Log (300)" };
export const dynamic = "force-dynamic";

const CLASSES: Classification[] = ["death", "away", "restricted", "other"];

/** The year's recordable cases in the columns of OSHA Form 300. Print-first. */
export default async function InjuryLogPrint({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = await yearParam(searchParams);
  const rows = logRows(await listIncidents(year), year);
  const th = `${tableCls.th} !px-1.5 align-bottom`;
  const td = `${tableCls.td} !px-1.5 border-b border-line-soft`;
  const mark = `${td} text-center`;
  const total = (c: Classification) => rows.filter((r) => r.classification === c).length;

  return (
    <main className="w-full max-w-[1400px] px-4 pad:px-7 pb-24 pt-6 print:max-w-none print:p-0 print:text-[9px]">
      <style>{`@media print { @page { size: landscape; margin: 0.4in; } }`}</style>
      <PrintBar title="Injury Log (300)" year={year} />

      <header className="mb-3 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-2">
        <div>
          <div className="text-lg font-semibold">OSHA&apos;s Form 300 — Log of Work-Related Injuries and Illnesses</div>
          <div className="text-sm">Ascent Building Co. · Lopez Island, WA</div>
        </div>
        <div className="text-lg font-semibold">Year {year}</div>
      </header>

      <div className="overflow-x-auto">
        <table className={`${tableCls.root} print-table text-xs print:text-[9px]`}>
          <thead>
            <tr>
              <th className={th}>(A) Case no.</th>
              <th className={th}>(B) Employee&apos;s name</th>
              <th className={th}>(C) Job title</th>
              <th className={th}>(D) Date of injury</th>
              <th className={th}>(E) Where the event occurred</th>
              <th className={th}>(F) Describe injury, parts of body affected, and what caused it</th>
              <th className={th}>(G) Death</th>
              <th className={th}>(H) Days away from work</th>
              <th className={th}>(I) Job transfer or restriction</th>
              <th className={th}>(J) Other recordable cases</th>
              <th className={th}>(K) Days away</th>
              <th className={th}>(L) Days on transfer or restriction</th>
              {INJURY_TYPES.map((t, n) => (
                <th key={t.key} className={th}>
                  (M{n + 1}) {t.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td className={td} colSpan={18}>
                  No recordable cases in {year}.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.caseNo}>
                <td className={td}>{r.caseNo}</td>
                <td className={td}>{r.name}</td>
                <td className={td}>{r.title}</td>
                <td className={`${td} whitespace-nowrap`}>{r.date}</td>
                <td className={td}>{r.where}</td>
                <td className={td}>{r.description}</td>
                {CLASSES.map((c) => (
                  <td key={c} className={mark}>
                    {r.classification === c ? "✓" : ""}
                  </td>
                ))}
                <td className={mark}>{r.daysAway || ""}</td>
                <td className={mark}>{r.daysRestricted || ""}</td>
                {INJURY_TYPES.map((t) => (
                  <td key={t.key} className={mark}>
                    {r.type === t.key ? "✓" : ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className={td} colSpan={6}>
                Totals
              </td>
              {CLASSES.map((c) => (
                <td key={c} className={mark}>
                  {total(c)}
                </td>
              ))}
              <td className={mark}>{rows.reduce((n, r) => n + r.daysAway, 0)}</td>
              <td className={mark}>{rows.reduce((n, r) => n + r.daysRestricted, 0)}</td>
              {INJURY_TYPES.map((t) => (
                <td key={t.key} className={mark}>
                  {rows.filter((r) => r.type === t.key).length}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </main>
  );
}
