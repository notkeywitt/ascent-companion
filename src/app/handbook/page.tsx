import { PageHeader } from "@/components/ui";

export const metadata = { title: "Employee Handbook" };

/** The handbook is a Google Doc, shown in place. Edit it in Google Docs. */
const DOC_ID = "11ksJDLOb0YDRBUCnPVNLMorn94kX06rK4A4Tql0qr78";

export default function HandbookPage() {
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 lg:max-w-6xl pb-24 pt-6">
      <PageHeader
        title="Employee Handbook"
        actions={
          <a
            href={`https://docs.google.com/document/d/${DOC_ID}/edit`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold text-accent dark:text-accent-soft"
          >
            Google Docs ↗
          </a>
        }
      />
      <iframe
        title="Employee Handbook"
        src={`https://docs.google.com/document/d/${DOC_ID}/preview`}
        className="h-[78vh] w-full rounded-card border border-line bg-white"
      />
    </main>
  );
}
