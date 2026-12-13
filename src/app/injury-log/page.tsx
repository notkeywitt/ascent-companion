import { InjuryLog } from "./InjuryLog";
import { yearParam } from "./yearParam";

export const metadata = { title: "Injury Log" };

export default async function InjuryLogPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = await yearParam(searchParams);
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
      <InjuryLog initialYear={year} />
    </main>
  );
}
