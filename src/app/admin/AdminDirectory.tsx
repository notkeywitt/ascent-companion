"use client";

import { useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { Input, ListCard, ListRow, PageHeader, SectionHeading } from "@/components/ui";
import {
  BanknoteIcon,
  BoidsIcon,
  CalendarIcon,
  CheckIcon,
  ClipboardIcon,
  ClockIcon,
  ComputerIcon,
  DocumentIcon,
  MailIcon,
  MessageIcon,
  PaletteIcon,
  RoadmapIcon,
  ShieldIcon,
  UserIcon,
} from "@/components/NavIcons";

interface Tool {
  view: string;
  href: string;
  label: string;
  desc: string;
  icon: () => React.ReactNode;
  /** More words the find box matches (the old tab names, mostly). */
  also?: string;
}

/** Every Admin page, in the four groups the owner picked (2026-12-14). A new
 *  admin page gets a row here; nothing else lists them all. */
const GROUPS: { title: string; tools: Tool[] }[] = [
  {
    title: "People & Access",
    tools: [
      { view: "admin", href: "/admin/access", label: "Access & Roles", desc: "Who can sign in, and what each role can open", icon: ShieldIcon, also: "users allowlist side menu bottom bar preview" },
      { view: "skins", href: "/admin/skins", label: "Skins", desc: "Set a person's skin on all their devices", icon: UserIcon },
      { view: "admin", href: "/admin/access?tab=map", label: "Page Map", desc: "Every page, and how each role reaches it", icon: RoadmapIcon, also: "templates flow chart" },
      { view: "admin", href: "/admin/access?tab=digest", label: "Digest & Change Log", desc: "The digest email, and every change to the app", icon: MailIcon, also: "changelog what's new" },
    ],
  },
  {
    title: "AI & Automation",
    tools: [
      { view: "ai-scripts", href: "/ai-scripts", label: "AI Scripts", desc: "The scripts the office Macs run: progress, Run now, Stop", icon: ComputerIcon, also: "claude model" },
      { view: "ascentbot", href: "/ascentbot", label: "AscentBot", desc: "Who can ask the Chat bot, and what each role sees", icon: MessageIcon, also: "google chat" },
      { view: "ai-cost", href: "/ai-cost", label: "AI Cost", desc: "What Claude costs each month, by feature", icon: BanknoteIcon, also: "usage" },
    ],
  },
  {
    title: "Audit & Data",
    tools: [
      { view: "logs", href: "/logs", label: "System Logs", desc: "The automation log: what ran, and what failed", icon: DocumentIcon, also: "audit" },
      { view: "journal", href: "/journal", label: "Financial Journal", desc: "Every change the app made to a money record", icon: ClipboardIcon, also: "audit history" },
      { view: "admin", href: "/admin/activity", label: "Activity", desc: "Visits per page and per person", icon: ClockIcon, also: "usage audit" },
      { view: "historical-cost", href: "/historical-cost", label: "Historical Cost", desc: "Bring a job's pre-JobTread costs in as one draft bill", icon: CalendarIcon, also: "import backfill" },
    ],
  },
  {
    title: "Workspace & Look",
    tools: [
      { view: "owner-todos", href: "/admin/owner-todos", label: "Owner To-Dos", desc: "Steps only you can do; tick each one as you finish", icon: CheckIcon },
      { view: "page-copy", href: "/admin/copy", label: "Look & Text", desc: "Reword the app's on-screen text, and tune the colours", icon: PaletteIcon, also: "page text theme palette wording" },
      { view: "art", href: "/art", label: "Art / Boids", desc: "Pictures the company's own data draws", icon: BoidsIcon, also: "cost cloud" },
    ],
  },
];

export function AdminDirectory() {
  const { can } = useAccess();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    ...g,
    tools: g.tools.filter(
      (t) =>
        can(t.view) &&
        (!needle || `${t.label} ${t.desc} ${t.also ?? ""} ${g.title}`.toLowerCase().includes(needle)),
    ),
  })).filter((g) => g.tools.length > 0);

  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-5xl">
      <PageHeader title="Admin" className="!mb-3" />
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find an admin tool…"
        aria-label="Find an admin tool"
        className="mb-5 w-full"
      />
      <div className="space-y-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
        {groups.map((g) => (
          <section key={g.title}>
            <SectionHeading className="mb-2">{g.title}</SectionHeading>
            <ListCard>
              {g.tools.map((t) => (
                <ListRow key={t.href} href={t.href} icon={<t.icon />} label={t.label} desc={t.desc} />
              ))}
            </ListCard>
          </section>
        ))}
      </div>
      {groups.length === 0 && <p className="text-sm text-neutral-500 dark:text-neutral-400">No admin tool matches “{q.trim()}”.</p>}
    </main>
  );
}
