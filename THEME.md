# THEME.md — the app's colour palettes

**Read only the section your task needs.** Most of this file is palette
history. List the sections with `grep -n '^## ' THEME.md`, then read that range.

| Task | Section |
|---|---|
| Build or change any UI | "Rules for writing UI" (enough for most tasks) |
| Light/dark or palette switching | "Palette vs. theme" |
| A skin's type, corners or paper | "Skins — palette plus type, corners and paper" |
| Tune a colour value | "Editing a palette — `/theme`" |
| One palette's exact values or reasoning | That palette's or skin's own section |

A record of each named palette, its exact values, and the reasoning that fixed
them. Add a palette here when you add one; change a value here in the same
commit that changes it in the code.

The values live in two files and nowhere else:

| What | Where |
|---|---|
| Brand constants + the `neutral` ramp | `tailwind.config.ts` |
| Theme roles (`accent`, `brand`, `line`, surfaces) | `src/app/globals.css` |

## Rules for writing UI

Moved here from `CLAUDE.md` so they load only for UI work.

- **Dock to the bar, not to a number.** The bottom bar's height is
  `--tabbar-h` (`globals.css`). Anything docked to the bottom of the screen
  offsets by that variable. From `pad` up the bar is a left rail of width
  `--rail-w`: a `fixed inset-x-0` element also sets `left: var(--rail-w)`, or
  it runs under the rail.
- **No page subtitle.** A new page's `PageHeader` has a title and no
  `description`. Put help in the page body only when a task needs it.
- **UI design system:** `src/components/ui.tsx` — **build every UI on these
  primitives**, never hand-rolled styles (`PageHeader`, `Card`, `Input`, `Select`,
  `Textarea`, `Button`, `Banner`, `Loading`, `EmptyState`, `SectionLabel`, `Toggle`),
  plus the "Ledger" set: `SectionHeading` (brand rule + caption), `ListCard`/`ListRow`
  (hairline-divided rows), `StatementBlock` (the page's ONE display figure), `Chip`
  (status marks), `MetaLine` (dot-separated quiet state — the reason chips stay rare),
  `QuietInput`/`quietInputCls` (a field with no border until focus, for dense editing
  rows), `CountBadge`, `FilterChip`/`ChipScroller` (swipeable filter pills),
  `Meter` (spend vs budget), `StickyActionBar` (a page's commit action, docked),
  and the controls: `Tabs` (sibling pages above the title, sections below it),
  `Segmented` (two to four views of the same content), `Checkbox`, `FileDrop`
  (the file picker), `Dialog` (every modal — never a hand-rolled `fixed inset-0`
  overlay), Button `size="xs"` (never `!py-… !text-xs`), and `tableCls` (one
  table style).
- **Touch sizes and motion are set once, in `globals.css`.** On a touch
  screen every field's text is 16px (smaller makes iOS zoom on focus), and
  every `Button` (hook `ui-btn`) and `Segmented` option (hook `ui-seg`) is at
  least 44px tall. `Toggle` is 24px tall. Under `prefers-reduced-motion`,
  transitions and animations end at once. Do not add per-page overrides; a
  new control that must meet 44px carries one of the hooks or its own
  `min-h-11`. Quiet text in dark is lifted by rule too: bare
  `text-neutral-500` and `dark:text-neutral-500` both paint #94928c (4.58:1 or
  better on every dark surface). `dark:text-neutral-600` is for decoration only.
- **Anything that slides in or drops down is a Base UI build** (`@base-ui/react`,
  pinned to an exact version). `Sheet` (a place to browse: bottom sheet on a
  phone, opens at half height and drags to full; side panel from `pad`),
  `Menu` with `MenuItem`/`MenuLink`/`MenuSeparator`/`MenuLabel` (a list of
  actions or links), `Popover` (any other content under a button), and
  `toast("Saved")` (the one save confirmation; a failure the user must fix is a
  `Notice` in place, not a toast). Never hand-roll an open state, an
  outside-click listener and an Escape handler again. `Notice` is a `Banner`
  with one action, Later and ✕; the caller owns where dismissal is stored.
  **Why Base UI over the native Popover API (owner,
  2026-11-13):** the native API gives top-layer stacking and light dismiss, but not
  anchor placement on iOS Safari before 26, not arrow-key or typeahead
  navigation of menu items, and no drawer swipe or snap points. Base UI covers
  all four in one dependency, is unstyled (so the tokens above still apply),
  and ships Drawer, Menu, Popover and Toast from the same package.
  Import them from their own modules (`@/components/Sheet`, `@/components/Menu`,
  `@/components/Toast`), never through `ui.tsx`: a re-export there put Base UI
  in every page's bundle (+21 KB each, measured 2026-11-13).
  Two traps: this is Tailwind 3, so Base UI's state attributes are written
  `data-[highlighted]:`, not `data-highlighted:`; and the global
  `:focus-visible` ring needs `focus-visible:outline-none` on a part that
  already shows its own highlight.
- **Status text is a token: `text-warn`, `text-danger`, `text-ok`** — never
  `text-amber-600 dark:text-amber-400` by hand. Values in `globals.css`. Money
  goes through `money` / `money0` (`src/lib/money.ts`); dates read
  "Oct 19, 2026" (`en-US`, short month), never the browser's default format.
- **Prefer a hairline to a box, and text to a pill.** A list of records is ONE
  `Card pad={false}` with `divide-y divide-line-soft` rows — never a bordered card
  per record. Ordinary state goes in a `MetaLine`; a `Chip` is spent only on the
  exception (flagged, over budget, unsaved). A dense editing row uses quiet fields,
  not a stroke around every input.
- **One left edge, three widths.** Every page shell starts at `px-4 pad:px-7`,
  so the header, notices and content share one edge. Fixed bottom docks follow
  it. Widths: form `max-w-2xl`, read `max-w-4xl`, wide (`110rem` or none: Today,
  Job Board, Job Cost, the Jobs page's board, Specifications). Login, Privacy
  and LopezRocks stay centred.
- **No second heading in a section.** A page embedded under a tab keeps its
  title for screen readers only and drops its description. The tab names it.
- **The first screen shows the list.** Tools and settings fold, or sit below it.
- **A new alert is a reminder, a warning or a to-do — never a fourth kind.**
  Something with a date is a reminder (`src/lib/reminders.ts`), something to fix
  is a warning counted once in Needs attention (`src/lib/attentionKinds.ts`), a
  task is a to-do. No new pop-up, banner or count of its own. The rules: the
  findings section of `docs/CODEBASE_DIRS.md`.
- **A warning is a `Notice` or a `Banner`, never a hand-tinted box.** Do not
  write `bg-amber-50` or `bg-red-50` boxes. About 27 pages still carry old ones;
  convert a page's boxes when you edit that page.
- **One save rule.** An edit that changes money (a line added or deleted, a
  buyback, a void, coding) stages behind **Save Changes**. Anything else
  (approve, billing month, due date, bill number) saves at once with a `toast`.
  The board follows it (`trackingsheet/useLineOps.ts`). The bill page
  `/bill/<id>` does not yet: it still writes delete, add, buyback and void at once.
- **A job that runs on a timer shows its last run, not a Run button.** Use
  `LastRun` (`src/components/LastRun.tsx`): "updated 3 min ago" plus a small
  retry link.
- **Name things in the office's words.**
  1. Name a page for the work done there. Keep a name people already use
     (Tracking Sheets, Invoicing Package, LSWDD) unless it collides.
  2. One word for one thing: "job", never "project". "Sync" only for the
     JobTread mirror. "Push to sheet" for tracking sheets. "Save" for every
     JobTread write. "Void" for a void.
  3. Never give a retired name to a different page. That is why Requisitions
     kept its name and Requests became App Feedback.
  4. A tab label must make sense alone: in search, the browser title, a link.
  5. One label per page on every surface: bar, title, Help.
  6. Title Case for page and tab names. Sentence case for descriptions.
  7. No variable names on screen.

  A rename is a copy-registry label change; the route stays. **Read production
  `page_copy` first**: an old override there hides a rename on some screens.
- **Two Tailwind utilities for the same property are resolved by STYLESHEET order,
  not attribute order.** `` `${quietInputCls} w-16` `` only works because the base
  carries no width — if a base class string and a caller's extra both set one, the
  one Tailwind emits later silently wins. Check the built CSS when overriding.
- **Hairlines are tokens, not Tailwind neutrals.** Use `border-line` (card edge),
  `border-line-soft` (divider between rows inside one card) and `border-line-strong`
  (form controls). They're theme variables, so they flip light/dark on their own —
  writing `border-neutral-200 dark:border-neutral-700/60` again spells out by hand
  what the token already does.
- **TWO palettes, and every colour rule below describes the GUIDELINES one —
  which is no longer the default.** `data-palette` on `<html>` names the palette
  and is always present. **`website` is what a new device gets** (2026-09-06):
  the set read off ascentbuildingco.com, **black and white with no chroma at
  all** — the accent AND the mark. `guidelines` is the ochre-on-cream set the
  rules below describe, now the opt-in; its tokens are the bare `:root` block,
  so its attribute value matches no rule and needs none. It is a per-device
  choice (Appearance, in the ☰ menu). What this means when you write a
  component:
  reach for the TOKEN (`accent`, `brand`, `line`, `ink`, `accent-fg`), never the
  literal (`ochre`, `offblack`), or your view will only be right in one palette
  — and never assume `brand` is a hue, because in one palette it is black.
  `THEME.md` carries both palettes and how to add a third. **To change a value,
  tune it in `/theme`** (the admin-only editor — pickers, H/S/L sliders, live
  contrast) and paste its Copy CSS output into `globals.css`; the editor writes
  the tokens as inline styles, so the whole app is its own live preview.
- **One brand hue, two grounds.** OCHRE is BOTH the interactive accent and the
  graphic `brand` hue, in BOTH themes; the theme swaps the ground, not the color
  (guide p.15 passes ochre on off-black at 6.70:1, and blocks it on cream at
  2.41:1 — which is why light mode redirects `text-accent` to black). The logo
  square, peak mark and marquee rules are `brand`; a filled accent takes an
  off-black label (`accent-fg`), and so does the logo's knocked-out peak — p.17
  pairs an ochre square with black, never cream.
- **OLIVE is currently unpainted.** It stays in the palette as `olive`, but no
  surface uses it: the owner asked for ochre marks in dark (2026-09-05), and a
  brand ramp on the cost rings was tried and reverted (2026-09-10) — a chart
  wants a neutral categorical set, which is `--viz-*` (Tableau 10, muted),
  mirrored in `MIS_VIZ_COLORS` on the appscript side. If a future view wants
  olive back as a supporting band (p.14's website ratio), it passes for
  GRAPHICS and large text only — 4.31:1 on off-black — never body copy.
- **`neutral-*` is a warm ramp, not Tailwind's.** `tailwind.config.ts` overrides
  every `neutral` step with a brand-warm equivalent solved to the same relative
  luminance, so contrast is unchanged and the grey stops reading blue. Keep using
  `text-neutral-500` / `dark:text-neutral-400` for quiet text — they're warm now.
- **No colour emoji. Every mark is flat monochrome, in both palettes and both
  themes.** A mark paints in `currentColor` and gets its colour from the text
  around it — so it is a text glyph (`→ ↗ ✓ ✕ ⚠ ⚑ ★`) or an inline SVG, never
  an emoji. Two traps: a U+FE0F variation selector after a dual-presentation
  glyph (`⚠️`) forces the colour form, so leave it off; and an emoji-ONLY
  codepoint (📎 📷 🎉 👤 🌐 ➕ ❗ ✅ ❌) has no text form at all and will render in
  colour whatever the CSS says — `font-variant-emoji: text` on `body` cannot
  save it. If the neighbouring words already say it, drop the mark; that is what
  the site does, which uses no icons at all.

## Palette vs. theme

They are two independent choices, both **per device** (localStorage, never the
account — the office desktop and a phone in the field can differ).

| | What it picks | How it is set | Where the user changes it |
|---|---|---|---|
| **Palette** | which set of colours | `data-palette` on `<html>` | Appearance, in the ☰ menu |
| **Theme** | light or dark within it | `.dark` on `<html>` | the same card, or tap the header logo |

Every palette defines BOTH themes, so all four combinations are real.

**Website · Dark is the default** (palette 2026-09-06, dark 2026-10-16). A device
with no stored choice gets it, whatever the OS prefers; Guidelines and light are the
opt-ins. On 2026-10-16 the `appearanceReset` stamp in `layout.tsx`'s pre-paint
script cleared every device's stored choice once, so everyone started there. Two constants say so, and they are not the same thing:

| Constant | Answers |
|---|---|
| `DEFAULT_PALETTE` = `website` | what a device with no stored choice gets |
| `ROOT_PALETTE` = `guidelines` | whose tokens are the bare `:root` block in `globals.css` |

They used to be one constant, because the default was also the one in `:root`.
Moving the default split them. `data-palette` is now ALWAYS written, naming the
palette either way — `[data-palette="guidelines"]` matches no rule, so the
`:root` tokens keep applying and the result is identical.

`src/lib/palette.ts` owns the key, the attribute and the storage. The inline
script in `src/app/layout.tsx` applies both before the first paint; a React
effect would run one frame late and flash the wrong ground.

**To add a palette:** write a `[data-palette="<id>"]` block (and its `.dark`
sibling) in `globals.css`, add the id to `PALETTES` in `src/lib/palette.ts`,
match it in the layout.tsx script, and record it here. No component changes.

## Skins — palette plus type, corners and paper

A **skin** is a palette plus everything that is not colour. The user picks
one under **Skin** in Appearance. In code a skin is still a palette: the
attribute stays `data-palette` and the storage key stays `palette`, so no
device loses its stored choice.

The non-colour tokens live in the "Skin tokens" block of `globals.css`. The
`:root` values reproduce the look from before skins existed.

| Token | Default | Read by |
|---|---|---|
| `--font-body` | `var(--font-roboto)` | Tailwind `font-sans` (all text) |
| `--font-display` | `var(--font-body)` | `.ui-display` (`PageTitle`, `HeaderTitle`), Tailwind `font-display` |
| `--display-weight` | `700` | `.ui-display` |
| `--display-tracking` | `-0.025em` | `.ui-display` |
| `--display-case` | `none` | `.ui-display` (`uppercase` for caps titles) |
| `--caption-tracking` | `0.025em` (Website: `0.1em`) | `SectionLabel`, `Label`, `Chip`, `tableCls` heads |
| `--radius-chip` | `0.25rem` | `rounded-chip`: `Chip`, `Checkbox` |
| `--radius-inner` | `0.375rem` | `rounded-inner`: a control inside a control (`Segmented` option, joined field halves) |
| `--radius-control` | `0.5rem` | `rounded-control`: `Button`, fields, `Banner`, `Segmented` |
| `--radius-card` | `0.75rem` | `rounded-card`: `Card`, `EmptyState`, `Menu`, `Popover`, `Toast`, `StickyActionBar` |
| `--radius-sheet` | `1rem` | `rounded-sheet`: `Dialog`, `Sheet` |
| `--radius-pill` | `9999px` | `rounded-pill`: `FilterChip`, `Toggle`, `Meter`, `CountBadge` |
| `--page-texture` | `none` | `body` background image, over `--page` |
| `--map-land` | `#F5F5F4` / dark `#272624` | the island on the job map (`LopezMap`); coast is `line-strong` |
| `--map-road` | `#E5E5E4` / dark `#41403D` | roads on the job map, one step off the land |

`--map-*` are per theme. A skin that sets them in its light block must also
set them in its `.dark` block, or its light values win in dark.

Skin values: Website `#F2EEE4`/`#E4DED0`, dark `#1F1F1F`/`#333333`. Shop
Manual `#E7DDC7`/`#D8CBAE`, dark `#2C2821`/`#423C31`. Vice `#FBE1E6`/`#F0C9D3`,
dark `#26174A`/`#3A2766`.

Two more skin hooks, outside the token block:

- **`bg-page`** paints the skin's page colour as a fill. The rail, sticky
  bars and full-screen loaders use it. The app header and the Home/Jobs
  masthead (the ribbon band) have NO fill, in every skin (owner, 2026-11-21):
  the page and its texture show through, and `backdrop-blur` keeps them
  readable over scrolled content. Never paint a surface
  `bg-cream`: that is the fixed brand constant, and it is wrong in any skin
  whose paper is not `#FAF7EE`.
- **Flat skins.** Add a skin's selector to the `:is()` list of the flat-skin
  rule in `globals.css` to drop every drop shadow in it.

Rules when you write UI:

- Every corner uses a token: `rounded-chip|inner|control|card|sheet|pill`.
  Never write `rounded`, `rounded-md`, `-lg`, `-xl` or `-2xl` (swept
  2026-11-20; old `md→inner`, `lg→control`, `xl→card`, `2xl→sheet`,
  bare `rounded→chip`).
- `rounded-full` is for a true circle only (a dot, an avatar, a ring of equal
  width and height). Anything longer than tall is a pill: `rounded-pill`, so a
  square-cornered skin squares it too.
- A title uses `ui-display`, never `font-bold tracking-tight`.
- A caption uses `tracking-[var(--caption-tracking)]`, never `tracking-wide`.

**To add a skin:** do the palette steps below, then set only the skin tokens
that change in the same `[data-palette="<id>"]` block. A new font is an
SIL-licensed `.woff2` in `src/app/fonts`, loaded in `layout.tsx` with
`localFont({ …, preload: false })` and its `variable` added to `<html>`. The
skin block points `--font-body` or `--font-display` at that variable. A
texture is a faint CSS gradient or a small tiled file in `/public`.

The `/theme` editor tunes colour tokens only. Skin tokens are edited in
`globals.css`.

**An admin can set one person's skin** (/admin → Skins, table `user_skins`).
Each set is a PUSH: every device that person signs in on switches to it once
(the `data-skin-set` stamp vs localStorage `skinPushed`). After that the person
picks any skin they like. Setting it again, or "Again", switches them back.
Light/dark stays per device.

## Editing a palette — `/theme`

**Tune it with the editor, then paste the result into `globals.css`.** The
editor is admin-only and reachable from Appearance in the ☰ menu.

Why it works: every value above is a CSS variable on `<html>`, so the editor
writes them as INLINE styles, which beat any stylesheet rule. One change
repaints the whole app on the next frame. There is no preview pane because the
app itself is the preview — open a draft, navigate to Tracking Sheets, and the
draft is still on.

| It gives you | |
|---|---|
| A row per token | native colour picker, hex field, and H/S/L sliders |
| Live WCAG ratios | the eight pairs that actually decide a palette, recomputed as you drag |
| A sampler | every `ui.tsx` primitive on one card |
| **Copy CSS** | the token block to paste into `globals.css`, listing only what changed |

A draft is **per device and never committed** — it is localStorage, like the
palette and theme choices beside it. Shipping means pasting the Copy CSS output
into the matching block here and in `globals.css`, in one commit.

Two files back it: `src/lib/paletteDraft.ts` (the token list, the hex/HSL and
contrast maths, the draft store) and `src/app/theme/page.tsx` (the UI). The
token list in that lib IS the editor's rows, so a new token in `globals.css`
needs a line there too.

---

## Marks are monochrome — every palette, every theme

No colour emoji anywhere in the app (owner, 2026-09-06). A mark paints in
`currentColor` and takes its colour from the text around it, so it is a text
glyph (`→ ↗ ✓ ✕ ⚠ ⚑ ★`) or an inline SVG — never an emoji.

Two traps, both silent:

- A **U+FE0F variation selector** after a dual-presentation glyph (`⚠️` rather
  than `⚠`) forces the colour form. Leave it off.
- An **emoji-only codepoint** (📎 📷 🎉 👤 🌐 ➕ ❗ ✅ ❌) has no text form at all
  and renders in colour whatever the CSS says. `font-variant-emoji: text` on
  `body` covers the first case and cannot save this one.

Where the neighbouring words already say it, the mark is dropped rather than
replaced — which is also what the site does, using no icons at all.

---

## Palette 1 — "Guidelines" (shipped 2026-09-05; the default until 2026-09-06)

Built from **ASCENT - Brand Guidelines - 2024** (Claiborne Colombo, May 2024),
Drive id `1c4QiE61j9-K-7d7JdfSz7JtVeKekifpH9-WGSeNEFNk`.

Recoverable at commit `cab6303`, or by restoring the two files above. Its
tokens are the bare `:root` block (`ROOT_PALETTE`), so
`[data-palette="guidelines"]` matches no rule and does not need one. It is no
longer the DEFAULT — see the two constants above.

### The brand constants — fixed, never theme-dependent

| Token | Hex | Guide |
|---|---|---|
| `cream` | `#FAF7EE` | p.13 |
| `offblack` | `#1B1B17` | p.13 |
| `olive` | `#878054` | p.13 — **currently unpainted**, see below |
| `ochre` | `#CF9803` | p.13 |
| `webgrey` | `#8D8D8B` | p.13 |

### The one rule this palette turns on

**Ochre is the accent in BOTH themes. The theme swaps the ground, not the
colour you click.** p.15 passes "Ochre on Black" (6.70:1) and blocks ochre on
cream (2.41:1), so light mode redirects `text-accent` to black and uses ochre
for fills only. Dark mode uses ochre for both.

A filled accent always takes an **off-black** label — "Black on Ochre", p.15.
That includes the logo's knocked-out peak: p.17 pairs an ochre square with
black, never cream.

### Theme roles

| Var | Light | Dark | Note |
|---|---|---|---|
| `--accent` | `#CF9803` | `#CF9803` | same hue both themes |
| `--accent-hover` | `#B98803` | `#E5AC17` | deeper on cream, brighter on off-black |
| `--accent-soft` | `#CF9803` | `#E8B84A` | dark-only lift; a Chip's `bg-accent/15` tint eats contrast |
| `--accent-fg` | `#1B1B17` | `#1B1B17` | declared once — same in both |
| `--brand` | `#CF9803` | `#CF9803` | graphics only: logo square, peak mark, rules |
| `--line` | `#E7E1D1` | `#38352A` | card edge |
| `--line-soft` | `#F0EBDD` | `#2B2921` | row divider inside a card |
| `--line-strong` | `#D6CDB6` | `#4A4637` | form controls |

### Surfaces

| | Light | Dark |
|---|---|---|
| Page | `#FAF7EE` (`--page`) | `#1B1B17` (`--page`, `ink`) |
| Raised card | `#FFFFFF` (`bg-white`) | `#23231E` (`ink-raised`) |
| Overlay | `#FFFFFF` | `#2B2B25` (`ink-overlay`) |
| Body text | `#1B1B17` (`--page-fg`) | `#ECE8DB` (`--page-fg`) |

Dark cards sit **lighter** than the page, never darker.

### The `neutral` ramp

Not Tailwind's. Tailwind's stock `neutral` is a pure grey (R=G=B) and reads
cold and blue on warm grounds. This is the same ramp on the brand's warm axis
(hue 48°, between ochre's 44° and olive's 52°) at saturation **0.035** — enough
to kill the blue cast, not enough to have a colour of its own.

| Step | Hex | Step | Hex |
|---|---|---|---|
| 50 | `#FAFAFA` | 500 | `#75736D` |
| 100 | `#F5F5F4` | 600 | `#53524E` |
| 200 | `#E5E5E4` | 700 | `#41403D` |
| 300 | `#C3C2BF` | 800 | `#272624` |
| 400 | `#94928C` | 900 | `#171716` |
| | | 950 | `#0A0A09` |

**Only 300 and 400 sit darker than the stock ramp** (−0.075 HSL). They are what
dark mode paints as quiet text, and they were bright enough to compete with the
body copy. Every other step holds the stock step's relative luminance, for
reasons that are load-bearing:

- **500** is written bare, with no `dark:` sibling, at ~390 sites, so it renders
  in dark mode too, where it is already only 3.64:1.
- **600/700/800** are dark mode's borders and fills, not its text. They must
  stay lighter than the page (`#1B1B17`) or a card sinks below its own
  background and ~70 borders stop being visible.
- **50–200** are light-mode surfaces.

### Measured contrast

| Pair | Ratio | |
|---|---|---|
| Ochre on off-black | 6.70:1 | AA |
| Off-black on ochre | 6.70:1 | AA |
| Cream on off-black | 16.12:1 | AA |
| `accent-soft` on a `bg-accent/15` chip | 6.65:1 | AA |
| `neutral-400` quiet text on the dark page | 5.55:1 | AA |
| `neutral-300` quiet text on the dark page | 9.70:1 | AA |
| `neutral-500` bare, on the dark page | 3.64:1 | large text only |
| Olive on off-black | 4.31:1 | graphics + large text only |
| Ochre on cream | 2.41:1 | **restricted, p.16** |

### Why olive is unpainted

Olive is a real brand colour and stays in the palette, but no surface uses it.
Dark mode's marks were olive until the owner asked for ochre (2026-09-05). It
was briefly painted on the bills cost ring (2026-09-10) and taken back off the
same day: a chart wants a neutral categorical set, and a brand tint there read
as decoration rather than as data. If a future view wants olive back as a
supporting band — p.14's website ratio gives it a narrow one — it passes for
**graphics and large text only** at 4.31:1 on off-black. Never body copy.

---

## Palette 2 — "Website" (shipped 2026-09-06)

Built from **www.ascentbuildingco.com** itself, read on 2026-09-06. Earlier
sessions could not reach the site; this one could, so the guesses the stub here
carried are replaced by the site's own values.

### What the site actually is

A Squarespace 7.1 build running ONE section theme (`light-bold`) on every
section of every page. Its palette resolves to:

| Squarespace slot | Value | Painted as |
|---|---|---|
| `lightAccent` | `#FAF7EE` | the ground, every section |
| `accent` | `#1B1B1B` | body copy, nav links |
| `safeDarkAccent` | `#1B1B1B` | headings, every button fill |
| `white` | `#FFFFFF` | a block on the cream ground |
| `black` slot | `#CF9803` | ochre — the logo, and nothing else |
| `darkAccent` | `#878054` | olive — defined, painted nowhere |

Two things the stub predicted are wrong. There is **no olive band** — olive is
in the palette and unused, the same as in the app. And the site's off-black is
`#1B1B1B`, a **neutral** grey, not the print guide's warm `#1B1B17`.

Typography (custom CSS + theme vars): headings in LL Medium Regular at `.03em`,
body in LL Medium Book weight 500 at `.06em`, `h4` captions at `.175em`, list
titles uppercase at `.3em`, buttons uppercase at `.15em` with a 6.8px radius.

### The one rule this palette turns on

**Black and white, with no chroma at all.** Same two grounds as palette 1, and
nothing else. On the site the button is a solid off-black block with a cream
label; the accent follows it, and the MARK follows the accent.

It shipped on 2026-09-06 with ochre kept as `brand` — the logo square, the peak
and the heading rules — because that is the one place the site itself still
uses it. The owner removed it the same day. There is now no hue in this palette.

That costs the usual way of showing a link, so the accent sits a step **past**
the body copy rather than equal to it: pure black under `#1B1B1B` text in light,
pure white over `#FAF7EE` text in dark. A link separates by value, not by hue —
which is what the site itself does, where a link is simply the ink.

### Theme roles

| Var | Light | Dark | Note |
|---|---|---|---|
| `--accent` | `#000000` | `#FFFFFF` | fills, borders, rings, tints |
| `--accent-hover` | `#2B2B2B` | `#E8E4D8` | one step off the fill |
| `--accent-soft` | `#000000` | `#FFFFFF` | no lifted variant: b/w needs none |
| `--accent-fg` | `#FAF7EE` | `#1B1B1B` | the label ON a fill — inverted from palette 1 |
| `--brand` | `#000000` | `#FFFFFF` | the logo square, the peak mark, heading rules |
| `text-accent` | `#000000` | `#FFFFFF` | one step past the body copy — see below |
| `--line` | `#ECE7DB` | `#242424` | card edge |
| `--line-soft` | `#F4F0E7` | `#232323` | row divider inside a card |
| `--line-strong` | `#DBD3C2` | `#333333` | form controls |

Hairlines are lighter than palette 1's in light and much darker in dark. The
site draws none at all — it separates with space — and a phone app cannot go
that far, so this is as close as it gets while a dense list stays readable.

Two dark hairlines are **redirected**, not retokened. About 40 call sites spell
a dark border as Tailwind's warm `neutral-600` or `neutral-700` rather than
`border-line`. Both are lighter than this palette's whole surface scale and
warm, so on a neutral black they read as a grey stroke in the wrong colour
family. `globals.css` points them at `--line-strong` and `--line` under this
palette, the same way light mode redirects `text-accent`.

### Surfaces

| | Light | Dark |
|---|---|---|
| Page | `#FAF7EE` | `#0A0A0A` |
| Raised card | `#FFFFFF` | `#1B1B1B` — the site's own black |
| Overlay | `#FFFFFF` | `#262626` — menus and sheets only |
| Body text | `#1B1B1B` | `#FAF7EE` |

Light surfaces **do not move**: cream ground, white card. Both are the site's
own values, and its `light` theme puts a white block on the cream ground in
exactly this way.

Dark **inverts palette 1's arrangement**. There the page IS the brand off-black
and the card lifts off it. Here the site's black is the CARD and the ground goes
deeper than it, because the site uses no grey as a surface: a `#242424` card on
a `#1B1B1B` page read as one (owner, 2026-09-06). Cards cover most of a phone
screen, so putting `#1B1B1B` on them makes the black the thing you see, and the
grey that was the card demotes to the overlay. Cards still sit lighter than the
page — that direction never changes.

Palette 1's dark is untouched and still the guide's warm brown-black; this is
the neutral one.

### Dark is derived, not read

The site has no dark mode. This half inverts the rule the site does state:
there the ground is cream and the thing you click is the ink, so here the
ground is the ink and the thing you click is the light — a white button with an
off-black label.

**White, not the cream of the body copy.** With no hue to fall back on, the
accent earns its separation from the surrounding sentence by value alone, so it
sits one step brighter than the text — the mirror of light, where it is one step
darker.

### Type

Two hook classes carry the site's spacing without touching a page:

| Hook | On | Website palette does |
|---|---|---|
| `ui-caption` | every `Label` and `SectionLabel` | `letter-spacing: .18em` |
| `ui-btn` | every `Button` (`BTN_BASE`) | `letter-spacing: .06em`, weight 500 |

Buttons take the tracking and the lighter weight but **not** the site's caps.
The site sets three words per button; this app sets "Save coding and post to
JobTread", and upper-casing that wraps it on a phone.

### Measured contrast

| Pair | Ratio | |
|---|---|---|
| Black link on cream | 19.60:1 | AAA |
| Cream label on a black fill | 19.60:1 | AAA |
| Black on the white card | 21.00:1 | AAA |
| Cream body copy on the dark page | 18.48:1 | AAA |
| Cream body copy on a dark card | 16.08:1 | AAA |
| White link on the dark page | 19.80:1 | AAA |
| White link on a dark card | 17.22:1 | AAA |
| Off-black label on a white fill | 17.22:1 | AAA |

Nothing in this palette is near a limit — which is the point of dropping the
hue. Palette 1's tight pairings were all ochre's.

### The mark

The logo's square is `brand` and its knocked-out peak is `accent-fg` — the same
pair every filled accent in the app uses. `AscentLogo` names no colour of its
own, so the mark is right in any palette: an ochre square with an off-black
peak under palette 1, black-on-cream here, white-on-black in the dark. It used
to hardcode that peak as off-black, which painted a near-invisible peak the
moment the square went black.

### What is unpainted

Olive and **ochre**, both. Olive the site defines and never paints; ochre it
paints on the logo, and this palette does not. Palette 1 is where the brand hue
lives.

## Skin 3 — "Shop Manual" (shipped 2026-11-20)

Read off photos of Willis H. Wagner, *Modern Woodworking* (1970s textbook).
One spot colour, burnt orange, on warm paper with black ink. Titles and
captions are Futura in spaced capitals. Figures are flat hairline drawings
with hard corners. It is opt-in; the default stays Website · Dark.

| Role | Light | Dark |
|---|---|---|
| Page | `#F1EBDC` paper, faint grain | `#1C1A16` brown-black, faint grain |
| Body text | `#1E1C19` ink | `#EEE6D4` |
| Accent fill, `brand` | `#B4532A` (4.19:1 on paper: fills only) | `#D9774A` (5.53:1) |
| Accent text | `#A84B24` (4.78:1 on paper, 5.68:1 on white) | `#E08A5F` (5.94:1 on a card) |
| Label on a fill | `#FFF8EC` (4.80:1) | `#1C1A16` (5.53:1) |
| Hairlines | `#DCD2BC` / `#E8E0CE` / `#C4B79B` | `#3A352C` / `#2E2A23` / `#4D463A` |

Skin tokens: Jost (SIL OFL Futura revival, `src/app/fonts`, not preloaded)
for body and titles; titles uppercase, weight 500, tracking 0.08em; captions
0.12em; every corner radius 0. The grain is an inline SVG noise tile.

The skin is FLAT: it is on the `:is()` list of the flat-skin rule in
`globals.css`, which zeroes every Tailwind drop shadow and keeps focus rings.

Cards and the phone tab bar stay white on the paper, like a pasted label.

## Skin 4 — "Vice" (shipped 2026-11-21)

A nod to the GTA VI key art: a Vice City sunset. Hot pink on peach sand in
light, neon pink on night purple in dark. It is opt-in; the default stays
Website · Dark.

| Role | Light | Dark |
|---|---|---|
| Page | `#FFF4EE` peach, pink-orange glow at top | `#120A21` night purple, pink-orange-teal glow at top |
| Raised card | `#FFFFFF` | `#1D1233` (overlay `#291A45`) |
| Body text | `#1D1029` (16.77:1) | `#F6ECF7` (16.74:1 page, 15.39:1 card) |
| Accent fill | `#D6246E` (4.48:1 on page: fills only) | `#FF5FA2` (6.79:1 page, 6.25:1 card) |
| Accent text | `#B8195A` (5.84:1 page, 6.32:1 white) | `#FF7AB3` (7.32:1 card, 6.54:1 overlay) |
| Label on a fill | `#FFFFFF` (4.84:1) | `#120A21` (6.79:1) |
| `brand` | `#E62E7B` | `#FF5FA2` |
| Hairlines | `#F2DCE0` / `#F8E9EC` / `#E3C3CB` | `#33234D` / `#271A3D` / `#4A3668` |

Skin tokens: titles in Anton (SIL OFL, `src/app/fonts`, not preloaded),
uppercase, weight 400, tracking 0.02em. Body stays Roboto: Anton is
unreadable at body size. Captions 0.1em. Corners and shadows are the
defaults. The glow is a `radial-gradient` in `--page-texture`, sized to the
top 520–560px.

Dark redirects `dark:border-neutral-600/700` to the skin's hairlines, the same
as Website: the warm neutrals read brown on purple.
