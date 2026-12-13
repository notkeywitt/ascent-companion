import { INJURY_TYPES, logRows, summarize } from "@/lib/incidentRules";
import { listIncidents } from "@/lib/incidents";

import { PrintBar } from "../PrintBar";
import { yearParam } from "../yearParam";

export const metadata = { title: "Injury Summary (300A)" };
export const dynamic = "force-dynamic";

function Total({ code, label, n }: { code: string; label: string; n: number }) {
  return (
    <div className="flex items-end justify-between gap-3 border-b border-line-soft py-1.5">
      <span className="text-sm">{label}</span>
      <span className="shrink-0 text-sm">
        <span className="mr-2 text-neutral-500">({code})</span>
        <span className="inline-block min-w-12 border-b border-line-strong text-center text-base font-semibold tabular-nums">{n}</span>
      </span>
    </div>
  );
}

function Blank({ label, value = "" }: { label: string; value?: string }) {
  return (
    <div className="flex items-end gap-2 py-1.5">
      <span className="shrink-0 text-sm">{label}</span>
      <span className="min-h-6 flex-1 border-b border-line-strong text-sm">{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-[var(--caption-tracking)]">{title}</h2>
      {children}
    </section>
  );
}

/** The year's totals in the shape of OSHA Form 300A, to post Feb 1 – Apr 30. Print-first. */
export default async function InjurySummaryPrint({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = await yearParam(searchParams);
  const s = summarize(logRows(await listIncidents(year), year));

  return (
    <main className="w-full max-w-4xl px-4 pad:px-7 pb-24 pt-6 print:max-w-none print:p-0">
      <PrintBar title="Injury Summary (300A)" year={year} />

      <article className="space-y-5 print:text-black">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-2">
          <div className="text-lg font-semibold">OSHA&apos;s Form 300A — Summary of Work-Related Injuries and Illnesses</div>
          <div className="text-lg font-semibold">Year {year}</div>
        </header>

        <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
          <div className="space-y-5">
            <Section title="Number of cases">
              <Total code="G" label="Total number of deaths" n={s.cases.death} />
              <Total code="H" label="Total cases with days away from work" n={s.cases.away} />
              <Total code="I" label="Total cases with job transfer or restriction" n={s.cases.restricted} />
              <Total code="J" label="Total other recordable cases" n={s.cases.other} />
            </Section>
            <Section title="Number of days">
              <Total code="K" label="Total days away from work" n={s.daysAway} />
              <Total code="L" label="Total days of job transfer or restriction" n={s.daysRestricted} />
            </Section>
            <Section title="Injury and illness types">
              {INJURY_TYPES.map((t, n) => (
                <Total key={t.key} code={`M${n + 1}`} label={t.label} n={s.types[t.key]} />
              ))}
            </Section>
          </div>

          <div className="space-y-5">
            <Section title="Establishment information">
              <Blank label="Name" value="Ascent Building Co." />
              <Blank label="Street" />
              <Blank label="City, state, ZIP" value="Lopez Island, WA" />
              <Blank label="Industry description" />
              <Blank label="NAICS code" />
            </Section>
            <Section title="Employment information">
              <Blank label="Annual average number of employees" />
              <Blank label="Total hours worked by all employees last year" />
            </Section>
            <Section title="Sign here">
              <p className="py-1.5 text-sm">
                I certify that I have examined this document and that to the best of my knowledge the entries are true,
                accurate, and complete.
              </p>
              <Blank label="Company executive" />
              <Blank label="Title" />
              <Blank label="Phone" />
              <Blank label="Date" />
            </Section>
          </div>
        </div>
      </article>
    </main>
  );
}
