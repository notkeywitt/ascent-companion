# Ascent Mobile & Web Design System (`DESIGN.md`)

Status: in progress — 2026-12-14 (Passes 1–4 and Desktop Passes 1–2 landed; Time & Field Pass queued)

## 1. Visual North Star
- **Reference screen:** The `Home` screen (To-dos + Unpaid Bills) is the benchmark for spacing, typography, and information density.
- **Core rule — Subtract before adding:** Never stack a new header, filter row, or button onto a screen if an existing control already serves that purpose.
- **Theme & Skin safety:** This app supports 4 skins (`Guidelines`, `Website`, `Shop Manual`, `Vice`) and `Light` / `Dark` modes. **Never hardcode hex colors.** Use the theme tokens below; they are CSS variables (`src/app/globals.css`) mapped to Tailwind names (`tailwind.config.ts`), so each skin and mode sets its own values.

| Role | Light | Dark |
|---|---|---|
| Page ground | `bg-page` | `bg-page` |
| Card / raised surface | `bg-white` (via `Card`) | `dark:bg-ink-raised` |
| Menus, sheets, a raised option on a track | `bg-white` | `dark:bg-ink-overlay` |
| Main text | `text-neutral-900` | `dark:text-neutral-100` |
| Quiet text | `text-neutral-500` | `dark:text-neutral-400` |
| Card edge | `border-line` | (same token) |
| Divider between rows | `border-line-soft` | (same token) |
| Form-control edge | `border-line-strong` | (same token) |
| Accent | `bg-accent` / `text-accent`, label on accent `text-accent-fg` | (same tokens) |
| Status text | `text-ok`, `text-warn`, `text-danger` | (same tokens) |

  `neutral-*` is the app's own warm grey ramp (`tailwind.config.ts`), not Tailwind's, so the quiet-text pairs above are allowed. Raw `gray-*`, `slate-*` and `black` / `white` fills outside these pairs are not.

  Corners are tokens too, because Shop Manual is square: `rounded-inner` (an option inside a control), `rounded-control` (buttons, fields), `rounded-card` (cards, menus), `rounded-sheet` (sheets, dialogs), `rounded-pill` (pills, chips). Never `rounded-lg` / `rounded-xl` / `rounded-full` on these.

---

## 2. Global Mobile Shell
- **Top Header (sticky; its height is measured, not fixed, and published as `--appheader-h`):**
  - Left: Brand mark + current view title (or compact Job Switcher pill on Job Detail).
  - Right: Maximum of **2 icon actions** (Search + single global `+` action).
  - **Prohibited in header:** Never render deployment timestamps (`deployed ...`) or secondary sub-headers inside the sticky top bar. Move build/deploy metadata to the footer of the Menu sheet next to `Signed in — access level`.
- **No duplicate `+` buttons:** If the top header has a `+` button, do **not** render a second floating `+` FAB at the bottom of the screen.
- **Bottom Navigation Bar:**
  - Keep the 5 pinned tabs with top active indicator bar + icon + label.
  - Respect iOS safe-area bottom inset (`pb-[env(safe-area-inset-bottom)]`). Anything docked above it offsets by `--tabbar-h`.

---

## 3. Canonical Navigation & Filter Primitives
Use **only** these patterns (all in `src/components/ui.tsx`)—do not invent per-screen variations:

1. **Segmented Control — `Segmented` (2–3 mutually exclusive views, e.g., Time clock / Timesheets / Split View; Record / By hand / Logged miles):**
   - Full width with `fill`. Track: `rounded-control border border-line bg-neutral-100 p-1 dark:bg-ink-raised`.
   - Active segment **must** have a distinct elevated surface fill + primary text weight so state is unmistakable at a glance: `rounded-inner bg-white font-semibold dark:bg-ink-overlay`, with a hairline ring.
2. **Scrollable Tab Bar — `Tabs` (4+ views, e.g., Tools sub-tabs, Job Detail tabs):**
   - Single horizontal row over `border-b border-line`, with a 2px `border-accent` active underline.
   - Hidden scroll bar (`no-scrollbar`) and a right-edge fade on a phone, so labels never hard-clip mid-word.
3. **Filter Bar (replacing stacked pill walls):**
   - Maximum of **1 horizontal scrollable row** (`ChipScroller`) of compact dropdown chips (`h-9 rounded-pill`, e.g., `Type: All ▾`, `Status: All ▾`, `Group: Job ▾`).
   - Bulk actions (e.g., `Create All Invoices`, `Approve & send to QuickBooks`) belong in a single `Actions ▾` or `⋯` menu (`Menu` from `src/components/Menu.tsx`), never stacked as 3 full-width buttons above a list.

---

## 4. Button Hierarchy
All buttons are `Button` (or `btn()` for a link); never a hand-styled `<button>`.
- **Primary Screen CTA** (e.g., `Clock in`, `Start trip`): `Button` variant `primary`, size `lg`, full width (`w-full h-12`), `rounded-control`, `bg-accent text-accent-fg`, `font-semibold`.
- **Toolbar / Inline Action** (e.g., `Approve All`, `Scan tool`): size `sm` (`h-9`, `rounded-control`). Maximum of 1 primary-filled button per toolbar.
- **Secondary / Ghost Action:** variant `secondary` / `outline` (bordered) or `ghost`—never competes visually with the primary CTA.

---

## 5. Mobile Data & Layout Rules
- **Anti-duplication:** A job name, month selector, or `Add note` button may appear **at most once** per viewport.
- **2-Line Financial & Tracking Rows:** Never cram cost codes, rates, hours, totals, and remaining budgets onto a single truncating line.
  - Line 1: Full item/cost-code title (left) + primary dollar amount (right, `tabular-nums`).
  - Line 2: Rate & hours metadata (left, `text-neutral-500 dark:text-neutral-400`) + status/remaining budget badge (right, `tabular-nums`).
- **Mobile filter walls collapse to two rows + a Filters sheet (Labor, 2026-12-14):** Row 1 is the main picker (`flex-1 min-w-0`) + a `Filters` button (a `CountBadge` with how many choices are off their default) + `Tools ▾`. Row 2 is the date stepper (left) + the view `Segmented` (right). Secondary drop-downs, period length and toggles like `Budget` move into a `Sheet` opened by `Filters`. From `pad:` up the full filter bar stays as it was.
- **Group headers on a phone are 2 lines:** Line 1 = chevron + checkbox + name (`min-w-0 flex-1 truncate`) + the group's one action (`+ Add time`, `shrink-0`). Line 2 = totals (`text-xs font-semibold tabular-nums`, left) + the group's link (`text-xs` quiet, right). Cost-code headers follow the 2-line financial row above: code name + dollar total, then `rate · hours` under the name. Labor's job card (`src/app/labor/JobCard.tsx`) is the worked example.
- **Maps & Charts:**
  - Maps on mobile must default to a compact preview height (`max-h-[140px]`) with a tap-to-expand toggle so primary actions and numbers stay above the fold. Jobs is the exception: no map on a phone at all (§8).
  - Charts/sparklines must live in their own container—never bleed behind dates, headings, or status text.
- **Internal / Admin Widgets:** Status cards like `WAITING FOR CLAUDE` must collapse to a single-line compact status strip when `0 waiting`.
- **Menu Sheet:** Do not repeat the 5 pinned bottom-bar items inside the lower link list. Group the remaining links in separate cards that follow the iPad side rail's own groups (no section headings), each row with its subtle line icon (`src/components/NavIcons.tsx`).

---

## 6. Desktop Rules (Desktop Pass 1 — 2026-12-13, queued)
Desktop is `pad:` and up. Every change here is `pad:`/`lg:`/`2xl:`-prefixed; phone layouts stay as Passes 1–4 left them.
- **No floating buttons over content.** The feature-request button lives in the top bar next to `+ Add doc` (admin only, not on `/requests`). Phones keep it in the Menu sheet.
- **Summary cards never clip.** Month totals and donuts size to their content; bulk month actions sit below the metrics, never on top of them.
- **Masthead is three zones:** date left, year sparkline `flex-1` in the middle (its labels clipped to that zone), month picker and close status right.
- **Week-ahead timed events stack.** One full-width chronological list per day: compact time + title wrapping to 2 lines. No time-slot sub-columns.
- **Split pages are real splits.** Tools: header and tabs span the full width; list column on the left, sticky map filling the right column. The `WAITING FOR CLAUDE` strip collapses to one line at `0 waiting` on desktop too.
- **Hub directories, not long tab rows (Admin, 2026-12-14):** A hub with more than about five pages gets a front page that lists them: a `Find …` `Input` that filters live and hides empty groups, then `SectionHeading` + `ListCard` groups of `ListRow`s (icon from `NavIcons`, one-line description), two columns from `lg:`. Each row shows only to someone who holds its view. Its pages draw a quiet `‹ <Hub>` back link above the title instead of the hub's tab row, so a page never stacks two underline tab bars. People and Find keep their `HubTabs` row (four to six pages).
- **Wide tools on a phone (Page Map, 2026-12-14):** Below `pad`, a page whose main view needs a wide screen (a flow chart) opens on its list view; zoom and legend controls show only with the wide view. A filter wall of chips becomes a 2-column row of `Select`s under the find box, and a long intro note becomes one quiet caption line.
- **Desktop Pass 2 (2026-12-13, queued):** Labor, Invoice Status, Roadmap and Office Dashboard. Utility buttons go behind one `Tools ▾` menu; side-by-side secondary + primary actions; wide pages use the screen (no stranding on the left); card footers keep one primary action and put navigation behind `Jump to ▾`; file pickers use the shared themed picker, never the browser's raw one.

---

## 7. Time & Field Pass (2026-12-14)
Phone rules (`< pad`) unless a line says otherwise. Desktop Split View and admin/office Home are untouched.
- **Field & lead Home is a field dashboard, top to bottom:** a Today card (status dot + `Clocked in`/`Clocked out`, active job and elapsed time, today's and this week's hours, a trip-recording mark; the whole card opens Time) → `Clock in`/`Clock out` and `Start trip`/`Stop trip` side by side (`primary`, `lg`, 52px tall, with their outline icons) → notifications only when there is at least one (no "Nothing new." card) → the compact map strip with `Bigger map ▾`, the same one Miles and Jobs use → `KLOI radio` and `Lopez Rocks` as a secondary 2-column row → lead-only shortcuts → one `Request an update or report a bug` row that opens the request form in a `Sheet`. Never a permanently open form on Home.
- **Clock state reads at a glance.** A status heading pairs with a dot: `bg-ok` when clocked in, `bg-neutral-400` when out. Dots are the one place `rounded-full` is allowed.
- **One tap beats a picker.** Where a field holds a short, repeated choice (the Time clock's job, a trip's purpose), offer up to 3–4 `FilterChip`s in a `ChipScroller` under it: recent jobs from the person's own entries, common purposes. A chip that is on clears when tapped again. The full picker stays for everything else.
- **Confirm a save where it happened.** A quiet one-line summary (`text-xs`, quiet text, `tabular-nums`) under the action it confirms, e.g. this week's miles and the last trip under `Start trip`. Not a banner, not a toast that disappears.
- **A calendar on a phone shows one day.** Time grids open on one full-width day under a 7-day strip (tap or swipe to move), with a `Day | 3-Day` `Segmented` for more. Blocks never draw narrower than 64px: an overlap that would folds into one "N entries · h:mm" block that opens a list (`Sheet` on a phone, `Popover` from `pad` up). Titles truncate or `line-clamp-2`, never one letter per line.
- **Copy, don't retype.** Comparing two people's time on a phone is one day at a time: your entries on top, theirs below, each of theirs with a `+ Copy` (`btn("primary","xs")`) that becomes a `✓ On yours` success `Chip`, and the row itself opening the add form pre-filled.

---

## 8. Jobs Phone Pass (2026-12-14)
Phone only (`< pad`). Desktop, the desktop map and Home are untouched.
- **The masthead is one line:** `Sunday the 13th` left, the big month picker right. No year sparkline under it on a phone.
- **On Jobs that month is the page's own.** The top-right picker moves only the month the Jobs page shows (its bills, notes, totals); it never changes the company billing month. Home's picker still sets the billing month. When the page is on another month, a `This month` link sits under the picker and jumps back.
- **One month picker per screen.** The card's `This Month ⇅` switch and its month dropdown, and the month dropdown above All jobs, are gone on a phone.
- **No map on Jobs.** The job picker and the job's dollar summary sit right under the masthead. The map stays from `pad` up.
- **Empty notes are one row:** `NOTES`, a `Nov | All` `Segmented`, and `+ Add note` (`secondary`, `xs`). No tall empty box, no floating button. With notes, the list and the floating `Add note` return.

---

## 9. Invoicing Landing (2026-12-14)
- **No Invoicing hub.** Invoicing is the page that was Invoice Status (`/invoicing-summary`); the menu row and the rail open it, and `/invoicing` redirects to it with `?ym` kept. Its title is `Invoicing`, with no back link.
- **One shared `Tabs` strip** (`InvoicingTabs`) sits above the title on Invoicing, Tracking Sheets, Checks and Client Budget: Invoicing first. A role that can reach only one of them sees no strip.
- **Top controls are one row:** the month `Select` on the left, `Refresh figures` (`btn("ghost","sm")`) on the right, directly above the filter `ChipScroller`. The month close count sits below the chips.

---

## 10. Page Map: Role Flow & Layout Builder (2026-12-15)
- **A tree, not a chart, by default.** The page opens on the navigation one role meets on one device: Phone = Bottom bar (the slots in order), ☰ Menu, Search only; Computer = Side menu, Search only. Each entry expands (an `IconButton` chevron) to its **Top tabs** and its **Linked pages**. Rows are `ListRow`s in `ListCard`s: title, route (quiet, mono), a 30-day views count (`0 views` in `text-warn` so dead pages stand out), and `A O L F` letters only when not every role can open it.
- **Two control rows on a phone.** Row 1: Role `Select` (`Segmented` from `pad`) + `Phone | Computer` `Segmented` + `+ Plan`. Row 2: `Find a page…` `Input` (`flex-1`) + one `Show` `Select` (All, Unused, Not linked, Draft changes). From `pad` the `Show` choices are `FilterChip`s beside the find box. The flow chart is offered only from `lg` (`Tree | Flow chart | Templates`); below that it is never drawn.
- **Edits are drafts.** Tapping a page opens a `Sheet`: what is true today (read-only), where it should open from (a `Select`; Tab under another page adds a parent picker), who should see it (role `FilterChip`s), a layout note (`Textarea`), and `Reset this page`. A staged row gets a dashed accent outline and a `Chip`: `Moved`, `Retire`, `Roles`, `✎ Note`; a planned page is a dashed row with a `New` chip. Nothing changes menus, pages or permissions; the draft lives in the browser (survives a refresh).
- **The commit is a copy.** While anything is staged, a `StickyActionBar` shows `N staged changes`, `Clear draft` (confirmed in a `Dialog`), `Send to Feature Requests` (secondary, opens the request form filled in) and `Copy Plan for Claude` (primary). The plan lists only the staged diff, grouped Navigation & Moves, Pages to Retire, New Planned Pages, Per-Page Layout & UX Notes, each page with its route and 30-day views.
