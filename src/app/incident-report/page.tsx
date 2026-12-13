import { IncidentReport } from "./IncidentReport";

export const metadata = { title: "Incident Report" };

export default function IncidentReportPage() {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
      <IncidentReport />
    </main>
  );
}
