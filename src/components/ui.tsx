/**
 * Shared UI primitives — the Assistant's design system in one place.
 *
 * Every page previously hand-rolled its buttons, inputs, cards, banners, and
 * empty states, so paddings/radii/colors drifted page by page. These primitives
 * pin the brand look (Brand Guidelines, May 2024) and the dark-mode surface
 * scale (cards sit LIGHTER than the page — bg-ink-raised). OCHRE is the accent
 * in both themes and the theme swaps the ground under it — cream in light,
 * off-black in dark — which the theme-variable `accent` / `brand` colors
 * resolve; see globals.css. Olive is the supporting graphic band (`brand`).
 *
 * Class-string helpers (`btn`, `inputCls`) are exported for the cases where a
 * component wrapper is awkward (e.g. a Next <Link> styled as a button).
 */

import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
import { LinkPendingOverlay } from "@/components/LinkPending";
import { Spinner } from "@/components/Spinner";
import { StickyActionBar } from "@/components/StickyActionBar";
import { Dialog } from "@/components/Dialog";
import { FileDrop } from "@/components/FileDrop";
import { SaveFileLink } from "@/components/SaveFileLink";

// Spinner moved to its own module to keep ui → LinkPending a one-way import
// (see components/Spinner.tsx). Re-exported so existing call sites are unchanged.
export { Spinner };
// StickyActionBar moved out for a different reason: it measures itself with a
// ResizeObserver, so it has to be a client module and ui.tsx is imported by
// server components too. Re-exported, so no call site changes.
export { StickyActionBar };
// Dialog and FileDrop hold state (focus, drag-over), so they are client modules
// too. Re-exported so a page imports every part from one place.
export { Dialog, FileDrop };

/* ------------------------------------------------------------------ buttons */

export type BtnVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type BtnSize = "xs" | "sm" | "md" | "lg";

// `ui-btn` is a styling HOOK, not a class that paints anything here: it is what
// a palette reaches for to restyle every button at once (globals.css gives the
// Website palette its wider tracking through it). Keep it on the base string.
const BTN_BASE =
  "ui-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100";

const BTN_VARIANT: Record<BtnVariant, string> = {
  // Disabled primary: an outline, not a faded fill. A 40%-opacity solid button
  // became a mid-grey slab with a ~2:1 label that looked broken, and was the
  // heaviest thing on the screen while it did nothing (desktop review).
  primary:
    "bg-accent text-accent-fg shadow-sm hover:bg-accent-hover disabled:border disabled:border-line-strong disabled:bg-transparent disabled:text-neutral-500 disabled:opacity-100 disabled:shadow-none dark:disabled:text-neutral-400",
  secondary:
    "border border-neutral-300 text-neutral-700 hover:border-accent hover:text-accent dark:border-neutral-600 dark:text-neutral-300 dark:hover:border-accent",
  outline: "border border-accent text-accent hover:bg-accent/10",
  ghost: "text-neutral-500 hover:text-accent dark:hover:text-accent-soft",
  danger:
    "border border-red-300 text-danger hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/40",
};

const BTN_SIZE: Record<BtnSize, string> = {
  // A dense row's button (a dialog footer beside a line list, a card's corner).
  // Pages used to reach it with `size="sm" className="!py-1.5 !text-xs"`.
  xs: "px-2.5 py-1.5 text-xs",
  sm: "px-3 py-1.5 text-sm",
  md: "px-4 py-2 text-sm",
  lg: "px-4 py-2.5 text-sm",
};

/** Button classes as a string — for <Link>/<a> elements styled as buttons. */
export function btn(variant: BtnVariant = "primary", size: BtnSize = "md", extra = ""): string {
  return `${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]}${extra ? " " + extra : ""}`;
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: BtnSize;
}) {
  return <button type="button" {...props} className={btn(variant, size, className)} />;
}

/* ------------------------------------------------------------- icon button */

export type IconBtnTone = "default" | "danger";

/**
 * Square icon-only button with a thumb-sized hit area. Pages used to hand-roll
 * these as a 14–16px glyph in `p-1`/`p-1.5`, i.e. a 22–28px target — under
 * WCAG 2.5.5's 44×44 (and 22px is under even the 2.5.8 AA floor of 24), which
 * on a phone means the delete and buy-back icons sitting next to each other in
 * a line row were a coin flip to hit. The GLYPH stays small (the caller sizes
 * its own svg), so a dense row still reads light; the 44px comes from padding.
 */
export function IconButton({
  tone = "default",
  label,
  title,
  className = "",
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: IconBtnTone; label: string }) {
  return (
    <button
      type="button"
      {...props}
      aria-label={label}
      title={title ?? label}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 ${
        tone === "danger"
          ? "text-neutral-500 hover:bg-red-50 hover:text-danger dark:text-neutral-400 dark:hover:bg-red-950/40"
          : "text-neutral-500 hover:bg-accent/10 hover:text-accent dark:text-neutral-400 dark:hover:bg-accent/20 dark:hover:text-accent-soft"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ toggles */

/**
 * A labeled on/off switch — the interactive equivalent of a checkbox, styled as
 * a sliding pill (theme accent when on). Uses role="switch" so it is keyboard-
 * and screen-reader-correct. Prefer this over a raw <input type="checkbox">.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
  className = "",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex cursor-pointer items-center gap-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-pill transition ${
          checked ? "bg-accent" : "bg-neutral-300 dark:bg-neutral-600"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-pill bg-white shadow-sm transition ${
            checked ? "translate-x-[1.375rem]" : "translate-x-0.5"
          }`}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}

/* ------------------------------------------------------------------- inputs */

/** Shared text-input / select / textarea classes. */
export const inputCls =
  "w-full rounded-control border border-neutral-300 bg-white px-3 py-2 text-sm transition placeholder:text-neutral-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-600 dark:bg-ink-raised";

export function Input({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${className}`} />;
}

export function Select({
  className = "",
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${className}`} />;
}

/** A button that looks like a closed `Select`: the same border, height and "▾".
 *  For a drop-down whose list is a `Menu` or `Popover` (ticks, search) rather
 *  than a native list. Pass the width as a class. */
export function SelectButton({
  className = "",
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`${inputCls} flex items-center justify-between gap-2 text-left ${className}`}
    >
      <span className="truncate">{children}</span>
      <span aria-hidden className="text-neutral-400">▾</span>
    </button>
  );
}

/**
 * A QUIET field — same size and behaviour as `Input`, but it carries no border
 * of its own until it is focused.
 *
 * A dense editing surface (a bill's line items) puts three or four fields on
 * every row, and a bordered box around each one costs a rectangle per field:
 * eight lines of a bill drew ~30 boxes, which is what made the page read as
 * a wall of edges rather than a list of numbers. A soft fill says "you can
 * type here" just as clearly as a stroke does (the same trade Material's
 * filled fields and GitHub Primer make), and the border returns on focus so
 * the field you are actually in is the only one outlined.
 *
 * `border-transparent` — not "no border" — is what keeps the row from shifting
 * by a pixel when focus adds one.
 *
 * Carries NO width, unlike `inputCls`. Tailwind resolves two competing
 * utilities by their order in the stylesheet, not by the order they are
 * written in the attribute, and `w-full` is emitted after every fixed width —
 * so a base that included it would silently swallow the `w-16` a caller adds
 * for a quantity field. `QuietInput` supplies `w-full` for the ordinary
 * full-width case; a sized caller states its own.
 */
export const quietInputCls =
  "rounded-control border border-transparent bg-neutral-100 px-2.5 py-2 text-sm transition placeholder:text-neutral-400 focus:border-accent focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent/25 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/10 dark:focus:bg-ink";

export function QuietInput({
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`w-full ${quietInputCls} ${className}`} />;
}

export function Textarea({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputCls} ${className}`} />;
}

/** Small uppercase field label — the brand's letter-spaced caption style. */
export function Label({
  children,
  className = "",
  htmlFor,
}: {
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={`ui-caption mb-1 block text-[11px] font-semibold uppercase tracking-[var(--caption-tracking)] text-neutral-500 dark:text-neutral-400 ${className}`}
    >
      {children}
    </label>
  );
}

/** Same caption style for non-label section headings. */
export function SectionLabel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`ui-caption text-[11px] font-semibold uppercase tracking-[var(--caption-tracking)] text-neutral-500 dark:text-neutral-400 ${className}`}
    >
      {children}
    </div>
  );
}

/* ----------------------------------------------------------------- surfaces */

/** Standard raised card. `pad={false}` when the caller manages its own padding. */
export function Card({
  pad = true,
  className = "",
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { pad?: boolean }) {
  return (
    <div
      {...props}
      className={`rounded-card border border-line bg-white dark:bg-ink-raised ${
        pad ? "p-3 " : ""
      }${className}`}
    />
  );
}

/* --------------------------------------------------------------- sections */

/**
 * Section heading: a short ochre rule, the letter-spaced caption, and an
 * optional trailing slot (a count, a segmented control, a "collapse all").
 *
 * The rule is the design system's ONE ornament — it is what tells you a new
 * group started without spending a heavier type size or a boxed header on it.
 * Use this instead of a bare <SectionLabel> whenever the label introduces a
 * block of content rather than labelling a single field.
 */
export function SectionHeading({
  children,
  trailing,
  onToggle,
  open = true,
  className = "",
}: {
  children: React.ReactNode;
  trailing?: React.ReactNode;
  /** Given, the label becomes the show/hide control for the section under it. */
  onToggle?: () => void;
  /** Whether that section is currently showing. Only read when `onToggle` is set. */
  open?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex min-h-[28px] items-center gap-2.5 ${className}`}>
      {/* The heading rule is a GRAPHIC mark, so it reads `brand`, not `accent`.
          Identical under the Guidelines palette (both are ochre) and the reason
          the Website palette keeps its ochre mark while the accent goes black. */}
      <span aria-hidden className="h-0.5 w-5 shrink-0 rounded-pill bg-brand" />
      {onToggle ? (
        // `-my-2` keeps a thumb-sized 44px tap area without making the heading
        // row taller than every other SectionHeading on the page — the same
        // trick the budget rail's Budget toggle uses.
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="-my-2 flex min-h-11 min-w-0 items-center gap-1.5 py-2 text-left"
        >
          <SectionLabel>{children}</SectionLabel>
          <span
            aria-hidden
            className={`shrink-0 text-[9px] text-neutral-500 transition-transform dark:text-neutral-400 ${
              open ? "rotate-90" : ""
            }`}
          >
            ▶
          </span>
        </button>
      ) : (
        <SectionLabel>{children}</SectionLabel>
      )}
      {trailing && <div className="ml-auto shrink-0">{trailing}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------- lists */

/**
 * A card whose children are <ListRow>s, divided by hairlines rather than by
 * gaps — the app's standard way to show a list of destinations or records.
 * `overflow-hidden` is what keeps the first/last row's corners inside the card
 * radius, so callers never have to round the rows themselves.
 */
export function ListCard({ className = "", ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <Card pad={false} {...props} className={`overflow-hidden ${className}`} />;
}

/**
 * One row of a <ListCard>: a name, an optional second line, an optional badge,
 * and a chevron when the row goes somewhere.
 *
 * Pass `href` for a link or `onClick` for an in-page action — the row renders
 * as the correct element either way, which is what keeps a tappable row from
 * being a <div> with a click handler (invisible to a keyboard and to a screen
 * reader). Rows are 56px tall so a thumb hits one and not its neighbour.
 *
 * `wrap` lets the label wrap (and the description run to two lines) instead
 * of being cut off — for a row that carries a sentence, like a post's title,
 * rather than a page name. `external` marks an `href` on another website: it
 * opens in a new tab and the chevron becomes ↗. `download` marks an `href`
 * that is a file to save: the phone saves it under that name instead of
 * opening a bare viewer, and the chevron becomes ↓.
 */
export function ListRow({
  href,
  onClick,
  icon,
  label,
  desc,
  badge,
  trailing,
  chevron,
  wrap = false,
  external = false,
  download,
  selected = false,
  className = "",
}: {
  href?: string;
  onClick?: () => void;
  /** A small mark to the left of the label (the phone menu's page icons). */
  icon?: React.ReactNode;
  label: React.ReactNode;
  desc?: React.ReactNode;
  badge?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Defaults to true for a row that navigates or acts, false for a static one. */
  chevron?: boolean;
  wrap?: boolean;
  external?: boolean;
  /** The file name to save the link's file under. */
  download?: string;
  /** The row whose record is open beside the list (<SplitView>). */
  selected?: boolean;
  className?: string;
}) {
  const interactive = !!href || !!onClick;
  const showChevron = chevron ?? interactive;
  const inner = (
    <>
      {icon && (
        <span aria-hidden className="flex shrink-0 text-neutral-500 dark:text-neutral-400">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block ${wrap ? "break-words" : "truncate"} text-sm font-semibold tracking-tight`}>
          {label}
        </span>
        {desc && (
          // No `block` beside line-clamp: both set `display`, and Tailwind
          // emits `block` later, which would switch the clamp off.
          <span
            className={`mt-0.5 ${wrap ? "line-clamp-2 break-words" : "block truncate"} text-[12px] text-neutral-500 dark:text-neutral-400`}
          >
            {desc}
          </span>
        )}
      </span>
      {badge}
      {trailing}
      {showChevron && (
        <span
          aria-hidden
          className="shrink-0 text-lg leading-none text-neutral-300 transition group-hover:text-accent dark:text-neutral-600"
        >
          {download ? "↓" : external ? "↗" : "›"}
        </span>
      )}
    </>
  );

  // `group` + border-b/last:border-b-0 give the divided-list look without the
  // caller having to know whether its row is the last one.
  const base = `group flex min-h-[56px] w-full items-center gap-3 border-b border-line-soft px-3 py-2.5 text-left last:border-b-0 ${
    interactive ? "transition hover:bg-accent/5 dark:hover:bg-white/5" : ""
  } ${selected ? "bg-accent/10 dark:bg-white/10" : ""} ${className}`;

  if (href && download) {
    return (
      <SaveFileLink href={href} name={download} className={base}>
        {inner}
      </SaveFileLink>
    );
  }
  if (href && external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={base}>
        {inner}
      </a>
    );
  }
  if (href) {
    return (
      <Link href={href} onClick={onClick} className={`relative ${base}`}>
        {inner}
        <LinkPendingOverlay spinnerClassName="h-5 w-5" />
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-current={selected || undefined} className={base}>
        {inner}
      </button>
    );
  }
  return <div className={base}>{inner}</div>;
}

/* -------------------------------------------------------------- split view */

/**
 * A list with the open record's detail in a panel beside it — the layout for
 * any page that is "pick one, see it" (Vendors first).
 *
 * From `lg` up the two sit side by side: the list sticks below the header and
 * scrolls on its own, and the panel scrolls with the page — so a long record,
 * and anything sticky inside it, behaves as it would on its own page. Below `lg` there is
 * no room for both, so an open record takes the screen and a Back link returns
 * to the list. Both columns stay mounted, so the list keeps its search text
 * and scroll position while a record is open.
 *
 * The page owns the selection: pass `detail` while a record is open and null
 * otherwise, and clear it in `onClose`. Mark the open row with
 * <ListRow selected>. The page's <main> needs `lg:max-w-6xl` to give the panel
 * its width. `cols` sets the two column widths from `lg` up.
 */
/** The right end of a split view's phone back row (see SplitView). */
export const SPLIT_ASIDE_SLOT = "split-aside-slot";

export function SplitView({
  list,
  detail,
  onClose,
  empty = "Pick one from the list to see it here.",
  backLabel = "Back",
  cols = "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]",
  bareEmpty = false,
}: {
  list: React.ReactNode;
  /** The open record's panel, or null when none is open. */
  detail: React.ReactNode | null;
  onClose: () => void;
  /** What the panel says on a wide screen while nothing is open. */
  empty?: React.ReactNode;
  backLabel?: string;
  /** A literal Tailwind class, so the build sees it. */
  cols?: string;
  /** Draw `empty` as given, with no dashed box (a map, an illustration). */
  bareEmpty?: boolean;
}) {
  const open = detail != null;
  return (
    <div className={`lg:grid ${cols} lg:items-start lg:gap-8`}>
      <div className={`${open ? "hidden lg:block" : ""} sticky-below-header split-panel lg:sticky`}>
        {list}
      </div>
      <section aria-label="Details" className={`${open ? "" : "hidden lg:block"} min-w-0`}>
        {open ? (
          <div className="space-y-4">
            {/* Phone: the back link, with room at its right for the open
                record's own controls (a bill's ‹ › pager portals into the
                slot), so the two share one 44px row. */}
            <div className="flex min-h-11 items-center gap-2 lg:hidden">
              <button
                type="button"
                onClick={onClose}
                className="-ml-2 inline-flex min-h-11 items-center rounded-control px-2 text-sm font-semibold text-accent transition hover:bg-accent/10"
              >
                ‹ {backLabel}
              </button>
              <div id={SPLIT_ASIDE_SLOT} className="ml-auto flex items-center" />
            </div>
            {detail}
          </div>
        ) : bareEmpty ? (
          empty
        ) : (
          <EmptyState>{empty}</EmptyState>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------- statement */

/**
 * The one figure a page is working toward — the month's total, a balance, a
 * count — set at display size over a heavy ochre rule.
 *
 * Only ONE of these belongs on a page. Its whole job is to be the thing you can
 * read at arm's length, and a second one immediately halves the first one's
 * meaning. `sub` carries the breakdown; `footnote` carries the caveat (what the
 * number excludes, what the other system will actually do with it).
 */
export function StatementBlock({
  label,
  value,
  sub,
  footnote,
  rule = true,
  className = "",
  labelTrailing,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  footnote?: React.ReactNode;
  /** Sits right-aligned on the label's row. */
  labelTrailing?: React.ReactNode;
  /** The accent rule above the label. Drop it (`rule={false}`) where the block
   *  already sits under a heading or a header of its own and the second line
   *  reads as a stray divider. */
  rule?: boolean;
  className?: string;
}) {
  return (
    <div className={`${rule ? "border-t-[3px] border-accent pt-3" : ""} ${className}`}>
      {labelTrailing ? (
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>{label}</SectionLabel>
          {labelTrailing}
        </div>
      ) : (
        <SectionLabel>{label}</SectionLabel>
      )}
      <p className="mt-1 text-[32px] font-bold leading-none tracking-tight tabular-nums">{value}</p>
      {sub && <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">{sub}</p>}
      {footnote && (
        <p className="mt-2.5 border-l-2 border-line pl-2.5 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          {footnote}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- chips */

export type ChipTone = "neutral" | "warning" | "info" | "success" | "danger" | "accent";

const CHIP_TONE: Record<ChipTone, string> = {
  neutral: "bg-neutral-200 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  info: "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  success: "bg-emerald-100 text-ok dark:bg-emerald-950/40",
  danger: "bg-red-100 text-danger dark:bg-red-950/40",
  accent: "bg-accent/15 text-accent dark:text-accent-soft",
};

/**
 * A status mark — draft, No file, invoiced, ✓ Reviewed, over budget.
 *
 * State gets a COLOUR and a shape here rather than a sentence, so a list can be
 * scanned without being read. The semantic tones are deliberately separate from
 * the brand accent: ochre means "this is Ascent", amber/red mean "look at this",
 * and letting the two blur would cost the alert its urgency.
 */
export function Chip({
  tone = "neutral",
  className = "",
  children,
  title,
}: {
  tone?: ChipTone;
  className?: string;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-chip px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[var(--caption-tracking)] ${CHIP_TONE[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/** "Something is waiting here" count pill — a badge means queued work, never a total. */
export function CountBadge({ n, className = "" }: { n: number; className?: string }) {
  return (
    <span
      aria-label={`${n} waiting`}
      className={`shrink-0 rounded-pill bg-amber-100 px-2 py-0.5 text-xs font-bold tabular-nums text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 ${className}`}
    >
      {n}
    </span>
  );
}

/**
 * A row of quiet, dot-separated facts — "draft · uninvoiced · ✓ saved".
 *
 * The counterpart to `Chip`, and the reason chips can stay rare. A list row
 * that spells out every one of its states as a coloured pill ends up with six
 * or seven of them, and once everything is highlighted nothing is: the two
 * that mean "act on this" get exactly as much attention as "uninvoiced", which
 * is the normal case. So ordinary state reads as plain small text here, and a
 * `Chip` is spent only on the exception — flagged, over budget, unsaved work.
 *
 * Falsy entries are dropped, so callers can build the list inline without
 * filtering it first.
 */
export function MetaLine({
  items,
  className = "",
}: {
  items: React.ReactNode[];
  className?: string;
}) {
  const shown = items.filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <span
      className={`flex flex-wrap items-center gap-x-1.5 text-[12px] text-neutral-500 dark:text-neutral-400 ${className}`}
    >
      {shown.map((item, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          {i > 0 && (
            <span aria-hidden className="text-neutral-300 dark:text-neutral-600">
              ·
            </span>
          )}
          {item}
        </span>
      ))}
    </span>
  );
}

/**
 * A horizontal, swipeable row — filter chips, headroom cards, anything that is
 * a set you scan sideways rather than a list you scroll down.
 *
 * The negative margin + matching padding is what lets the row bleed to the
 * screen edges inside a padded page, so the last item is visibly cut off and
 * the row reads as scrollable. `bleed` is the page's own horizontal padding.
 */
export function ChipScroller({
  children,
  bleed = "1rem",
  className = "",
}: {
  children: React.ReactNode;
  bleed?: string;
  className?: string;
}) {
  return (
    <div
      className={`flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
      style={{ marginInline: `-${bleed}`, paddingInline: bleed }}
    >
      {children}
    </div>
  );
}

/** A choice that is on, with a × that turns it off: the strip of active filters under a phone's top card. */
export function DismissChip({
  children,
  onDismiss,
  label,
}: {
  children: React.ReactNode;
  onDismiss: () => void;
  /** Spoken name for the × (default "Clear <text>"). */
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onDismiss}
      aria-label={label ?? (typeof children === "string" ? `Clear ${children}` : "Clear")}
      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border border-accent bg-accent/10 px-3 text-xs font-semibold text-accent transition hover:bg-accent/20"
    >
      {children}
      <span aria-hidden className="text-sm leading-none">
        ×
      </span>
    </button>
  );
}

/** A filter toggle styled as a pill. Filled in the accent when on. */
export function FilterChip({
  on,
  onClick,
  children,
  title,
  className = "",
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3.5 text-[13px] font-semibold transition ${
        on
          ? "border-accent bg-accent text-accent-fg"
          : "border-line bg-white text-neutral-500 hover:border-accent dark:bg-ink-raised dark:text-neutral-400"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ meters */

/**
 * Budget-usage meter — amber past 90%, red past 100%.
 *
 * Dark mode swaps in DESATURATED fills. A full-strength red or amber glows
 * against the off-black card and pulls the eye off the numbers, which are the
 * thing being read; the bar only has to say which band it is in. Dimming the
 * saturated colour with opacity was not enough — the hue still shouted — so
 * these are muted brick and tan, kept far enough apart in hue to tell from
 * each other and from the olive accent.
 *
 * The dark track is `white/10`, NOT `neutral-800`: neutral-800 (#282620) sits
 * within a couple of points of the raised card it's drawn on (#23231E), so the
 * unfilled part of every bar was invisible and a bar at 30% read as one at 100%.
 */
export function Meter({
  budget,
  used,
  label,
  className = "mt-0.5 h-1",
}: {
  budget: number;
  used: number;
  label: string;
  className?: string;
}) {
  const pct = budget > 0 ? used / budget : used > 0 ? 1 : 0;
  const over = budget > 0 && used > budget;
  const near = !over && pct >= 0.9;
  return (
    <div
      className={`w-full overflow-hidden rounded-pill bg-neutral-200 dark:bg-white/10 ${className}`}
      role="progressbar"
      aria-valuenow={Math.round(pct * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${label} budget used`}
    >
      <div
        className={`h-full rounded-pill transition-all ${
          over
            ? "bg-red-500 dark:bg-[#8c544e]"
            : near
              ? "bg-amber-500 dark:bg-[#a3764a]"
              : "bg-accent dark:bg-accent/70"
        }`}
        style={{ width: `${Math.min(pct, 1) * 100}%` }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ banners */

export type BannerTone = "error" | "warning" | "success" | "info" | "neutral";

const BANNER_TONE: Record<BannerTone, string> = {
  // A hairline in the tone on every coloured banner: without one the pale fill
  // vanished on the cream page (light) and the error read as page furniture.
  error: "border border-red-200 bg-red-50 text-danger dark:border-red-900/70 dark:bg-red-950/40",
  warning: "border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
  success: "border border-emerald-200 bg-emerald-50 text-ok dark:border-emerald-900/60 dark:bg-emerald-950/40",
  info: "bg-accent/10 text-accent dark:bg-accent/15 dark:text-accent-soft",
  neutral: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
};

export function Banner({
  tone = "neutral",
  className = "",
  children,
}: {
  tone?: BannerTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-control px-4 py-3 text-sm ${BANNER_TONE[tone]} ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * A `Banner` the user can act on: one action, plus Later (snooze) and ✕
 * (dismiss). The caller owns what dismiss and snooze mean and where they are
 * stored, so Phase 5's one findings store plugs in without changing this.
 * Each control shows only when its handler is given.
 */
export function Notice({
  tone = "warning",
  title,
  action,
  onSnooze,
  onDismiss,
  dismissLabel = "Dismiss",
  className = "",
  children,
}: {
  tone?: BannerTone;
  title?: React.ReactNode;
  action?: { label: string; onClick?: () => void; href?: string; busy?: boolean };
  onSnooze?: () => void;
  onDismiss?: () => void;
  /** What ✕ does, for its tooltip and screen readers. */
  dismissLabel?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <Banner tone={tone} className={`flex items-start gap-2 pr-1 ${className}`}>
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={title ? "mt-0.5" : ""}>{children}</div>}
        {(action || onSnooze) && (
          <div className="-ml-2 mt-1 flex flex-wrap items-center gap-1">
            {action &&
              (action.href ? (
                <Link href={action.href} className="inline-flex min-h-11 items-center px-2 font-semibold underline underline-offset-2">
                  {action.label}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={action.onClick}
                  disabled={action.busy}
                  className="inline-flex min-h-11 items-center gap-1.5 px-2 font-semibold underline underline-offset-2 disabled:opacity-60"
                >
                  {action.busy && <Spinner />}
                  {action.label}
                </button>
              ))}
            {onSnooze && (
              <button type="button" onClick={onSnooze} className="inline-flex min-h-11 items-center px-2 opacity-80 hover:opacity-100">
                Later
              </button>
            )}
          </div>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
          className="-my-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control opacity-70 hover:opacity-100"
        >
          ✕
        </button>
      )}
    </Banner>
  );
}

/* -------------------------------------------------------------- empty state */

export function EmptyState({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-card border border-dashed border-neutral-300 px-6 py-8 text-center dark:border-neutral-700 ${className}`}
    >
      <p className="text-sm text-neutral-500">{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ loading */

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-neutral-500">
      <Spinner />
      {label}
    </p>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`animate-pulse rounded-chip bg-neutral-200/70 dark:bg-white/10 ${className}`}
    />
  );
}

/** Placeholder card list shown while a queue/list loads. */
export function CardSkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="space-y-2" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className="rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
          <div className="flex items-start justify-between gap-3">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-16" />
          </div>
          <Skeleton className="mt-2 h-3 w-1/3" />
        </li>
      ))}
    </ul>
  );
}

/** A page's `loading.tsx`: a title bar and a few cards, in the page's own frame. */
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <main role="status" aria-label="Loading" className="w-full max-w-2xl px-4 pb-10 pt-3 pad:max-w-none pad:px-7 pad:pt-5">
      <Skeleton className="mb-4 h-7 w-44" />
      <CardSkeletonList rows={rows} />
    </main>
  );
}

/* -------------------------------------------------------------- page header */

/**
 * Standard page header: peak-mark title and an optional action slot
 * (buttons/links) that stays top-right at every width. No subtitle line
 * (owner, 2026-12-15): `description` is still accepted but is not drawn.
 * Gives each page the same brand identity whether reached by tab or deep link.
 */
export function PageHeader({
  title,
  titleSlot,
  description,
  actions,
  className = "",
  // A lone button/link never needs to shrink, so shrink-0 is the right default
  // — but a caller with a wider toolbar (many controls) needs it to actually
  // give up space once flex-wrap drops it to its own line below the title,
  // rather than sit at its full unwrapped width and overflow the page.
  actionsClassName = "shrink-0 items-center gap-2",
}: {
  title?: React.ReactNode;
  // A title that draws its OWN heading (peak mark + <h1>) because it is
  // interactive — Tracking Sheets puts the job picker here, so the page name and
  // the control that changes it are one thing. Given a titleSlot, `title` is
  // ignored: the slot owns the <h1>, and nesting one inside another is invalid.
  titleSlot?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  actionsClassName?: string;
}) {
  return (
    <header className={`mb-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {titleSlot ?? <PageTitle className="min-w-0">{title}</PageTitle>}
        {actions && <div className={`flex ml-auto ${actionsClassName}`}>{actions}</div>}
      </div>
    </header>
  );
}

/* --------------------------------------------------------------------- Tabs */

export interface TabItem {
  key: string;
  label: React.ReactNode;
  /** A link tab (another page). */
  href?: string;
  /** A state tab (a section of this page). */
  onClick?: () => void;
  active: boolean;
}

/**
 * THE ONE TAB STYLE (desktop review, 2026-10-19): an underline row. Used for
 * sibling pages (Invoicing, a job's pages, Audit, Look & Text, Help) — placed
 * ABOVE the page title — and for sections of one page (Checks, Inbox, Payroll,
 * Customers) — placed BELOW it. Pills are for filtering a list, never for
 * navigation. Scrolls sideways on a phone rather than wrapping.
 */
export function Tabs({
  items,
  label,
  className = "",
}: {
  items: TabItem[];
  label: string;
  className?: string;
}) {
  if (items.length < 2) return null;
  const cls = (on: boolean) =>
    `-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition ${
      on
        ? "border-accent text-accent"
        : "border-transparent text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
    }`;
  return (
    // Phone: the right edge fades out, so a row too long for the screen shows
    // more tabs past the edge instead of a label cut off mid-letter. A mask,
    // not an overlay, so it suits any ground (a card, a skin's texture).
    <nav
      aria-label={label}
      className={`no-scrollbar mb-5 overflow-x-auto [mask-image:linear-gradient(to_left,transparent,black_1.5rem)] pad:[mask-image:none] ${className}`}
    >
      <div className="flex w-max min-w-full gap-1 border-b border-line">
        {items.map((t) =>
          t.href ? (
            <Link key={t.key} href={t.href} aria-current={t.active ? "page" : undefined} className={cls(t.active)}>
              {t.label}
            </Link>
          ) : (
            <button key={t.key} type="button" onClick={t.onClick} aria-pressed={t.active} className={cls(t.active)}>
              {t.label}
            </button>
          ),
        )}
      </div>
    </nav>
  );
}

/* ---------------------------------------------------------------- Segmented */

/**
 * A choice of two to four views of the SAME content (List / Calendar, By bill /
 * By cost code). One soft track, the chosen segment raised on it. Seven pages
 * drew their own, three of them as a solid accent fill that read as a primary
 * button. Not for navigation (that is `Tabs`) and not for a filter that can be
 * off (that is `FilterChip`).
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "sm",
  fill = false,
  className = "",
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: React.ReactNode }[];
  label: string;
  size?: "sm" | "md";
  /** Stretch across the row, each segment an equal share. */
  fill?: boolean;
  className?: string;
}) {
  const seg =
    size === "md" ? "min-h-11 px-3 text-sm" : "min-h-9 px-2.5 text-xs lg:min-h-7";
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`${fill ? "flex w-full" : "inline-flex"} shrink-0 gap-0.5 rounded-control border border-line bg-neutral-100 p-1 dark:bg-ink-raised ${className}`}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`ui-seg inline-flex items-center justify-center whitespace-nowrap rounded-inner transition ${seg} ${fill ? "flex-1" : ""} ${
              on
                ? "bg-white font-semibold text-neutral-900 shadow-sm ring-1 ring-black/5 dark:bg-ink-overlay dark:text-neutral-100 dark:ring-white/10"
                : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- Checkbox */

/**
 * A tick box drawn in the theme: a hairline square that fills with the accent.
 * The browser's own box ignored the palette (blue on some devices, white on
 * white in the Website dark theme). Takes every `<input>` prop, so it is a
 * drop-in for `<input type="checkbox">`; `className` lands on the wrapper.
 * With `label`, the whole line is the hit area.
 */
export function Checkbox({
  label,
  className = "",
  ref,
  ...input
}: Omit<React.ComponentProps<"input">, "type" | "className"> & {
  label?: React.ReactNode;
  className?: string;
}) {
  const box = (
    <span className="relative inline-flex h-4 w-4 shrink-0">
      <input
        {...input}
        ref={ref}
        type="checkbox"
        className="peer h-4 w-4 cursor-pointer appearance-none rounded-chip border border-line-strong bg-transparent transition checked:border-accent checked:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
      />
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="pointer-events-none absolute inset-0 hidden h-4 w-4 text-accent-fg peer-checked:block"
      >
        <path d="M4 8.5 6.8 11 12 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
  if (label == null) return <span className={`inline-flex ${className}`}>{box}</span>;
  return (
    <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${className}`}>
      {box}
      {label}
    </label>
  );
}

/* ------------------------------------------------------------------- tables */

/**
 * One table style. A table is for comparing numbers across columns; a list of
 * records is a `ListCard`. Header: an 11px caption over a hairline, no fill.
 * Rows: a soft hairline between them, numbers right-aligned in tabular figures
 * (`tableCls.tdNum`). Class strings, not components, because tables carry sticky
 * columns, colspans and print rules a wrapper would have to re-expose.
 */
export const tableCls = {
  /** Put on the <table>. Wrap it in `overflow-x-auto` when it can outgrow a phone. */
  root: "w-full border-collapse text-sm",
  th: "border-b border-line px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[var(--caption-tracking)] text-neutral-500 dark:text-neutral-400",
  thNum: "border-b border-line px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[var(--caption-tracking)] text-neutral-500 dark:text-neutral-400",
  /** Put on each body <tr>: the hairline between rows. */
  tr: "border-b border-line-soft last:border-0",
  td: "px-3 py-2 align-top",
  tdNum: "px-3 py-2 text-right align-top tabular-nums",
  /** A totals row: a firmer rule above, semibold. */
  foot: "border-t border-line font-semibold",
} as const;
