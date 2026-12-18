"use client";

import { useMemo, useState } from "react";

import { billingMonths, monthLabel } from "@/lib/billingMonths";
import { Banner, Button, Card, EmptyState, Label, Loading, Select } from "@/components/ui";
import { monthOf, type JobRef, type MileageTab } from "./mileageModel";
import { AddMilesDialog, TripEditDialog, TripRow } from "./TripParts";

export function MileageHistory({
  tab,
  jobs,
  trips,
  setTrips,
  isAdmin,
  users,
  filterUser,
  setFilterUser,
  filterMonth,
  setFilterMonth,
  loadingHistory,
  historyErr,
  loadHistory,
}: {
  tab: MileageTab;
  jobs: JobRef[];
  trips: Record<string, string>[];
  setTrips: (update: (ts: Record<string, string>[]) => Record<string, string>[]) => void;
  isAdmin: boolean;
  users: string[];
  filterUser: string;
  setFilterUser: (user: string) => void;
  filterMonth: string;
  setFilterMonth: (month: string) => void;
  loadingHistory: boolean;
  historyErr: string;
  loadHistory: () => void;
}) {
  // The logged trip open in the edit dialog.
  const [editing, setEditing] = useState<Record<string, string> | null>(null);
  const [adding, setAdding] = useState(false);

  // Admin-only monthly PDF report.
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfErr, setPdfErr] = useState("");
  const [draftUrl, setDraftUrl] = useState("");
  const [draftErr, setDraftErr] = useState("");

  // The last two years of months for the dropdown, plus the one on screen if
  // it is older than that.
  const historyMonths = useMemo(() => {
    const list = billingMonths(24);
    return !filterMonth || list.some((m) => m.value === filterMonth)
      ? list
      : [{ value: filterMonth, label: monthLabel(filterMonth) }, ...list];
  }, [filterMonth]);

  const totalMiles = useMemo(() => {
    const sum = trips.reduce((s, t) => s + (Number(t["Miles"]) || 0), 0);
    return Math.round(sum * 10) / 10;
  }, [trips]);

  // Admin: render the whole selected month (all drivers) to a PDF in Drive.
  async function createPdf() {
    if (!filterMonth) {
      setPdfErr("Pick a month first.");
      setPdfUrl("");
      return;
    }
    setPdfBusy(true);
    setPdfErr("");
    setPdfUrl("");
    setDraftUrl("");
    setDraftErr("");
    try {
      const res = await fetch("/api/mileage/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: filterMonth }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setPdfErr(json.error || "Could not create the PDF.");
        return;
      }
      setPdfUrl(json.pdfUrl || "");
      setDraftUrl(json.draftUrl || "");
      setDraftErr(json.draftError || "");
    } catch (e) {
      setPdfErr(e instanceof Error ? e.message : "Could not create the PDF.");
    } finally {
      setPdfBusy(false);
    }
  }

  // A new month/driver makes any generated PDF stale — clear it.
  function clearPdf() {
    setPdfUrl("");
    setPdfErr("");
    setDraftUrl("");
    setDraftErr("");
  }

  return (
    <>
      {/* ------------------------------------------------------------ HISTORY */}
      {(
        <div className={`space-y-4 ${tab === "history" ? "" : "max-lg:hidden lg:mt-8 lg:border-t lg:border-neutral-200 lg:pt-6 dark:lg:border-white/10"}`}>
          {isAdmin && (
            <Button type="button" className="w-full" onClick={() => setAdding(true)}>
              Add Miles
            </Button>
          )}
          <Card className="space-y-3">
            {isAdmin && (
              <div>
                <Label htmlFor="mlg-filter-user">Driver</Label>
                <Select
                  id="mlg-filter-user"
                  value={filterUser}
                  onChange={(e) => {
                    setFilterUser(e.target.value);
                    clearPdf();
                  }}
                >
                  <option value="">All drivers</option>
                  {users.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="mlg-filter-month">Month</Label>
              <Select
                id="mlg-filter-month"
                value={filterMonth}
                onChange={(e) => {
                  setFilterMonth(e.target.value);
                  clearPdf();
                }}
              >
                <option value="">All months</option>
                {historyMonths.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
          </Card>

          <Card className="text-center">
            <div className="text-3xl font-bold tabular-nums">
              {totalMiles} <span className="text-base font-semibold">mi</span>
            </div>
            <p className="mt-0.5 text-xs text-neutral-500">
              {trips.length} trip{trips.length === 1 ? "" : "s"}
              {isAdmin ? (filterUser ? ` · ${filterUser}` : " · all drivers") : " · you"}
            </p>
          </Card>

          {isAdmin && (
            <Card className="space-y-2">
              <button
                type="button"
                onClick={createPdf}
                disabled={pdfBusy || !filterMonth}
                className="w-full rounded-card border border-accent px-4 py-3 text-sm font-semibold text-accent transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-accent-soft"
              >
                {pdfBusy ? "Creating PDF…" : "Create PDF — all drivers, this month"}
              </button>
              {!filterMonth && (
                <p className="text-center text-xs text-neutral-500">
                  Pick a month above to export the full report.
                </p>
              )}
              {pdfErr && <Banner tone="error">{pdfErr}</Banner>}
              {pdfUrl && (
                <Banner tone="success">
                  Report ready —{" "}
                  <a
                    href={pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline"
                  >
                    open the PDF
                  </a>
                  .
                  {draftUrl && (
                    <>
                      {" "}
                      An email to Sara is waiting in Drafts —{" "}
                      <a
                        href={draftUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline"
                      >
                        open the draft
                      </a>
                      .
                    </>
                  )}
                </Banner>
              )}
              {pdfUrl && draftErr && (
                <Banner tone="error">The PDF is ready, but the email draft could not be made: {draftErr}</Banner>
              )}
            </Card>
          )}

          {historyErr && <Banner tone="error">{historyErr}</Banner>}

          {loadingHistory ? (
            <Loading label="Loading miles…" />
          ) : trips.length === 0 ? (
            <EmptyState>
              No miles logged{filterMonth || filterUser ? " for this filter" : " yet"}.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {trips.map((t, i) => (
                <TripRow
                  key={`${t["TripID"] || i}-${t["Client Key"] || ""}`}
                  t={t}
                  showDriver={isAdmin}
                  onEdit={() => setEditing(t)}
                />
              ))}
            </ul>
          )}

          {adding && (
            <AddMilesDialog
              onClose={() => setAdding(false)}
              onSaved={() => {
                setAdding(false);
                loadHistory();
              }}
            />
          )}

          {editing && (
            <TripEditDialog
              trip={editing}
              jobs={jobs}
              onClose={() => setEditing(null)}
              onSaved={(updated) => {
                // Swap the row in place; it leaves the list if its new date
                // falls outside the month on screen.
                const month = monthOf(updated["Date"] ?? "");
                setTrips((ts) =>
                  ts
                    .map((x) => (x === editing ? updated : x))
                    .filter((x) => x !== updated || !filterMonth || !month || month === filterMonth),
                );
                setEditing(null);
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
