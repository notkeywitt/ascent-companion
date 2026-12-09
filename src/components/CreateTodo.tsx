"use client";

import { useEffect, useState } from "react";

import { Banner, Card, Input, Label, SectionLabel, Select, Textarea, btn } from "@/components/ui";
import { JobPicker } from "@/components/JobPicker";

/**
 * The create form for Home's to-do list (POST /api/todos, the `digest` view).
 * It lived in the morning digest card until that card was retired from Home
 * (owner, 2026-12-09).
 */

/** An employee for the "assign to" picker — /api/jt-users. */
interface JtUser {
  id: string;
  name: string;
  isInternal: boolean;
  membershipId?: string;
}

/**
 * Create a JobTread to-do — the write half of this card (POST /api/todos →
 * `createToDo`).
 *
 * A to-do is filed against a JOB, or against the company when no job is picked;
 * JobTread has no "to-do on a document", so a bill or an invoice is named in the
 * details rather than linked. Assignment is by MEMBERSHIP id, which is why the
 * picker is built from /api/jt-users rather than from the Employee roster.
 *
 * The pickers load on first open, not on page load: this is the home screen, and
 * a jobs list plus a user list is a cost only paid by somebody who is adding a
 * to-do.
 */
export function CreateTodo({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [jobId, setJobId] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");

  const [users, setUsers] = useState<JtUser[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  // One load, the first time the form opens. (JobPicker fetches its own list.)
  useEffect(() => {
    if (!open || usersLoaded) return;
    setUsersLoaded(true);
    (async () => {
      try {
        const u = await fetch("/api/jt-users").then((r) => r.json());
        setUsers(((u?.users ?? []) as JtUser[]).filter((x) => x.isInternal && x.membershipId));
      } catch {
        setErr("Couldn't load the employee list.");
      }
    })();
  }, [open, usersLoaded]);

  async function save() {
    const text = name.trim();
    if (!text) return;
    setSaving(true);
    setErr("");
    setDone("");
    try {
      const res = await fetch("/api/todos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: text,
          jobId: jobId || undefined,
          membershipIds: membershipId ? [membershipId] : [],
          dueDate: dueDate || undefined,
          description: description.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error || "Couldn't create that to-do.");
        return;
      }
      setDone(
        json.previewed
          ? "Writes are off, so nothing was sent to JobTread."
          : "Added to JobTread.",
      );
      setName("");
      setDescription("");
      setDueDate("");
      onCreated();
    } catch {
      setErr("Couldn't create that to-do.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-card border border-dashed border-line px-3 py-2.5 text-left text-[13px] font-semibold text-neutral-500 transition hover:border-accent hover:text-accent dark:text-neutral-400"
      >
        + New to-do
      </button>
    );
  }

  return (
    <Card className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>New to-do</SectionLabel>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-[11px] font-semibold text-neutral-500 hover:text-accent"
        >
          Close
        </button>
      </div>

      <div>
        <Label htmlFor="todo-name">What needs doing</Label>
        <Input
          id="todo-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Order the tile for the Bunkhouse bath"
          disabled={saving}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="todo-who">Assign to</Label>
          <Select
            id="todo-who"
            value={membershipId}
            onChange={(e) => setMembershipId(e.target.value)}
            disabled={saving}
          >
            <option value="">Nobody yet</option>
            {users.map((u) => (
              <option key={u.membershipId} value={u.membershipId}>
                {u.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="todo-due">Due</Label>
          <Input
            id="todo-due"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      <div>
        <Label>Job</Label>
        {/* The app's own picker, so this searches jobs the same way every other
            job field does. No job picked = the to-do goes on the company. */}
        <JobPicker
          value={jobId}
          onChange={setJobId}
          allLabel="Company-wide"
          allDescription="A to-do with no job attached"
        />
      </div>

      <div>
        <Label htmlFor="todo-detail">Details</Label>
        <Textarea
          id="todo-detail"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Anything the person doing it needs — a bill number, a phone number, a document to look at."
          disabled={saving}
        />
      </div>

      {err && <Banner tone="error">{err}</Banner>}
      {done && <p className="text-[13px] text-neutral-500">✓ {done}</p>}

      <button
        type="button"
        onClick={save}
        disabled={saving || !name.trim()}
        className={btn("primary", "sm")}
      >
        {saving ? "Adding…" : "Add to JobTread"}
      </button>
    </Card>
  );
}
