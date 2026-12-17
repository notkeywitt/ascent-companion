/**
 * The single source of truth for role-gated views.
 *
 * Pure constants + pure functions only — NO DB, Node, or React imports — so this
 * module is safe to import from middleware (edge runtime), server components, and
 * client components alike. Both the home launcher and the tab bar filter their
 * links through `resolveAllowedViews`, and the middleware enforces the same rule
 * server-side via `viewIdForPath`.
 *
 * To add a gateable page: add a VIEW entry (with the route prefixes that belong
 * to it) and, if it shouldn't be admin-only, add its id to the relevant role in
 * ROLE_VIEWS. Nav entries reference views by `id`.
 *
 * A view's `paths` may name an API route as well as a page — that's how a
 * control with no page of its own (the Sync button → /api/jt-sync) gets gated
 * server-side by the same middleware rule as everything else.
 */

// "bookkeeper" (owner, 2026-12-15): the outside bookkeeper. One page, the
// Bookkeeper page, read-only. Middleware keeps the role on it (see
// ONE_PAGE_ROLES below), so it cannot reach the pages and routes every other
// signed-in role shares.
export type Role = "admin" | "office" | "lead" | "field" | "bookkeeper";
export const ROLES: Role[] = ["admin", "office", "lead", "field", "bookkeeper"];

export type ViewGroup = "Financials" | "Field" | "Assistant" | "Office" | "System";

export interface ViewDef {
  id: string;
  /** Route prefixes that belong to this view (segment-boundary matched). */
  paths: string[];
  group: ViewGroup;
  /** Short human label for the admin override editor. */
  label: string;
}

/**
 * Every gateable view. `paths[0]` is the canonical route; extra paths are child
 * routes that share the same gate (e.g. /bill + /add-bill live under Coding).
 */
export const VIEWS: ViewDef[] = [
  // Financials / billing. The retired Coding Review (/coding) and Invoicing
  // (/stage) pages, and their "coding" and "stage" view ids, were DELETED
  // 2026-09-29 (owner's ok): Today's "Bills to code" list replaced the one,
  // Tracking Sheets the other. Both routes redirect home (next.config.mjs).
  // Tracking Sheets — the whole billing workflow on one route: the month's
  // invoices across every job, the needs-coding queue, and the per-job coding
  // workbench (which WRITES coding, unlike the read-only pages it absorbed).
  // /bill rides this gate because it is the only surface that reaches it.
  // Since 2026-11-28 this view is VIEW + LINE CODING only: every heavier bill
  // write rides "bill-manage" below, which leads do not hold.
  {
    id: "recode",
    label: "Tracking Sheets",
    group: "Financials",
    paths: [
      "/trackingsheet",
      "/api/trackingsheet",
      "/bill",
      // The Time & labor panel's own write. It rides THIS gate, not
      // "labor-review": the panel is part of the Tracking Sheets workbench, and
      // a longer path wins in viewIdForPath, so listing it here is what makes it
      // reachable for a role that has Tracking Sheets but not Labor Review.
      "/api/time-entry",
      // The job picker's per-job "to be invoiced" figures. /api/jobs itself is
      // ungated (every role picks a job); this SUBPATH carries money, so it
      // rides the same gate as the page whose month it reports — and a longer
      // path wins, so the plain jobs list stays open.
      "/api/jobs/to-be-invoiced",
      // The Jobs page's money subpaths (2026-11-21, field got the Jobs page):
      // the year ribbon (every job's bills and invoices by week), Check for
      // Bills (the Gmail bill scan) and Notes' bill picker (the month's bills
      // with their cost). A longer path wins, so these leave the "jobs-hub"
      // view, which field holds, for this one, which field does not.
      "/api/jobs-hub/ribbon",
      "/api/jobs-hub/scan-bills",
      "/api/notes/month-bills",
      // The bill reads and the line-coding writes. The bill reads joined on
      // 2026-11-24 (security item M-1): /api/bill (+ files, drive, create-file),
      // the "reviewed" flag, the shop job, /api/stage (uninvoiced bills) and
      // /api/job-budget. Every caller already requires this view.
      //
      // /api/coding-queue is the exception among the reads, gated 2026-09-30:
      // it lists EVERY job's draft bills (vendor, amount, job), and its callers
      // (the Bills list and the bill page's pager) already require this view.
      "/api/coding-queue",
      "/api/bill",
      "/api/bill-reviewed",
      "/api/shop-job",
      "/api/stage",
      "/api/job-budget",
      // The Bill Corrections queue. Gated 2026-10-18: GET returned the whole
      // queue to any signed-in role. Every caller (the bill page, the board,
      // Bill Corrections, Today) already requires this view.
      "/api/bill-review",
      // The ✍ handwritten chip on the bill lists (Board, AllBills).
      "/api/bill-handwriting",
      "/api/code",
      "/api/coding-draft",
      // When each month-closing action last ran — the all-jobs cards' stamps.
      "/api/month-actions",
      // Mark a bill for deletion, and read a bill's mark (owner, 2026-12-01).
      // On this view because the bill card a lead codes on carries the button;
      // the route also checks the ROLE (office, lead or admin).
      "/api/bill-deletions",
    ],
  },
  // Bill management (owner, 2026-11-28): every heavy bill/invoice write split
  // out of "recode", so a lead can view Tracking Sheets and re-code lines
  // (/api/code, /api/coding-draft) but cannot add, void, split, move, re-file,
  // re-tax or invoice a bill. Office and admin hold it (OFFICE_VIEWS takes
  // every id outside ADMIN_MENU); leads do not. No page of its own: the
  // controls that call these routes hide without it (useAccess().can).
  {
    id: "bill-manage",
    label: "Bill Management",
    group: "Financials",
    paths: [
      // Add Bill: the page and its write.
      "/add-bill",
      "/api/add-bill",
      // Add Document's Estimate side: a vendor quote as a draft Bid Request.
      "/api/add-estimate",
      // Line structure: add, delete, merge, Shop buyback, split.
      "/api/add-line",
      "/api/delete-line",
      "/api/combine-lines",
      "/api/buyback",
      "/api/split-bill",
      // Moving a bill: job, vendor (void + recreate), void.
      "/api/reassign-job",
      "/api/change-vendor",
      // Void and delete. Both also require the ADMIN role (owner, 2026-12-01):
      // office holds this view but marks a bill for deletion instead.
      "/api/bill-void",
      "/api/delete-bill",
      // Bill header fields: number, dates, tax, Bill/Expense type.
      "/api/bill-number",
      "/api/bill-issuedate",
      "/api/bill-duedate",
      "/api/bill-tax",
      "/api/bill-fields",
      // Customer invoices and deposits (balance read, entry, draw line).
      "/api/invoice-draft",
      "/api/deposits",
      // Pushes uncaptured bills to JobTread, deletes sheet rows, bins PDFs.
      "/api/uncaptured",
      // Bulk client "Document Access" on a month's vendor bills.
      "/api/document-access",
      // Sunset Statements' write panels: Expense → Bill, Create Bills, Link.
      "/api/sunset-expense",
      "/api/sunset-statement-bills",
      "/api/sunset-statement-links",
    ],
  },
  // Labor Review — Tracking Sheets' workbench applied to time entries: the
  // same budget rail, the month's labor in place of the bills, and a coding
  // drawer that re-points a time entry's cost item. It WRITES to JobTread
  // (updateTimeEntry), so the API prefix rides the same gate as the page — a
  // role without the view must not be able to recode labor via the route.
  {
    id: "labor-review",
    label: "Labor Review",
    group: "Financials",
    // /api/labor-report files the whole org's month of hours as the payroll
    // sheet in Drive. It was ungated until 2026-09-29 (any signed-in role could
    // POST it). LaborReportButton hides itself without this view, so the
    // Tracking Sheets copy of the button follows the same gate.
    paths: ["/labor-review", "/api/labor-review", "/api/labor-report"],
  },
  // Approving a bill (draft → pending/approved) can push it to QuickBooks, so it
  // sits behind its own gate rather than riding on "recode". (It was split off
  // when leads still held coding access; since 2026-09-09 they hold neither, so
  // the separate gate now only matters for a per-user grant.) No page of its own.
  { id: "bill-approve", label: "Bill Approval", group: "Financials", paths: ["/api/bill-status"] },
  // Per-project Google tracking sheets. The API prefix is listed alongside the
  // page so a role without the view can't push to a job's sheet by calling the
  // route directly.
  {
    id: "tracking-sheet",
    label: "Finalize",
    group: "Financials",
    paths: ["/tracking-sheet", "/api/tracking-sheet", "/api/month-close"],
  },
  // A tracking sheet's estimate as a JobTread budget: a CSV the office imports
  // in JobTread themselves, or "Import into JT", which WRITES the live budget.
  {
    id: "budget-import",
    label: "Budget Import",
    group: "Financials",
    paths: ["/budget-import", "/api/budget-import"],
  },
  // Specifications — an architect's spec selection list (finish schedule), read
  // out of the PDF into rows with their product links. The API prefix rides the
  // same gate: its import calls the model and writes the companion DB, and
  // /api/specs/jobtread WRITES JobTread — a live updateCostItem on one budget
  // line (description + specification flags), behind writesEnabled(). Leads
  // hold it since 2026-11-03 (a Jobs Hub tab); keep it off field.
  { id: "specs", label: "Specifications", group: "Financials", paths: ["/specs", "/api/specs"] },
  // A job's homeowner's manual, pasted into Squarespace. Reads JobTread and
  // writes only the companion DB (house_manuals).
  {
    id: "house-manual",
    label: "House Manual",
    group: "Financials",
    paths: ["/house-manual", "/api/house-manual"],
  },
  // The month's Invoicing Package doc — the client-billing summary the office
  // reads and edits, written to Drive by Apps Script. The API prefix rides the
  // same gate as the page: the route writes a Google Doc and edits the
  // "Invoicing Summary" tab, so a role without the view must not reach it by
  // calling the route directly.
  {
    id: "invoicing-summary",
    label: "Invoice Status",
    group: "Financials",
    // The job check is the same read the Tracking Sheets card makes; the page
    // shows its per-check marks and the app-versus-JobTread figures.
    // /api/backup-fix is the Fix sheet's "move this stray backup PDF".
    paths: ["/invoicing-summary", "/api/invoicing-summary", "/api/invoice-review/job", "/api/invoice-review/ok", "/api/backup-fix"],
  },
  // The Bookkeeper page: the month's email package for Sara (every link) beside
  // the month's bills and labor. It holds no data of its own: it reads the
  // Invoicing page's month (/api/invoicing-summary, the "invoicing-summary"
  // view) and the Tracking Sheets bill and labor lists, which admin and office
  // both hold. Not in ADMIN_MENU, so office gets it the way it gets Invoicing.
  // Its reads are its own read-only routes under /api/bookkeeper (the month's
  // package, bills and labor), so the bookkeeper role needs no other view.
  { id: "bookkeeper", label: "Bookkeeper", group: "Financials", paths: ["/bookkeeper", "/api/bookkeeper"] },
  // The Invoicing hub (page-template pilot, 2026-11-29). Navigation only: its
  // counts read /api/coding-queue and /api/findings under their own gates.
  { id: "invoicing", label: "Invoicing Hub", group: "Financials", paths: ["/invoicing"] },
  // The queue of bills flagged "Needs review" — billing corrections the app
  // can't make (paid / invoiced / QuickBooks-pushed bills). Office+admin. The
  // /api/bill-review route rides "recode", not this view: every surface that
  // flags a bill is a Tracking Sheets surface.
  { id: "bill-review", label: "Bill Corrections", group: "Financials", paths: ["/needs-review"] },
  // Jobs list + budget, built on the generic /api/pave gateway. Office+admin by
  // default (financial data); not in FIELD/LEAD sets below.
  // /api/jobs/browser gated 2026-10-18 (every job's budget vs spend). Its other
  // caller, Historical Cost, is admin-only. /api/jobs/cost-detail stays OFF this
  // list: a lead's job panel on Home reads it.
  { id: "jobs", label: "Job Cost", group: "Financials", paths: ["/jobs", "/api/jobs/browser"] },
  // Clients & Jobs — the JobTread customer/job DIRECTORY, and the one page that
  // edits those records rather than reporting on them. The /api/clients prefix
  // rides the same gate as the page: those routes read every customer in the org
  // and write to a job, a customer, a contact or a site, so a role without the
  // view must not reach them by calling the route directly. Office + admin, and
  // leads since 2026-11-03 (the Jobs Hub's Job Details tab).
  {
    id: "clients",
    label: "Directory",
    group: "Financials",
    paths: ["/clients", "/api/clients"],
  },
  { id: "unbilled", label: "Unbilled", group: "Financials", paths: ["/unbilled"] },
  // The printable client budget report sent with each invoice. Read only.
  { id: "client-budget", label: "Client Budget", group: "Financials", paths: ["/client-budget", "/api/client-budget"] },
  // Change orders: the log and New CO, which creates a DRAFT customer order in
  // JobTread (owner, 2026-11-23). Office + admin by default.
  { id: "change-orders", label: "Change Orders", group: "Financials", paths: ["/change-orders", "/api/change-orders"] },
  // Receivables — unpaid client invoices, aged. Read-only, and every figure is
  // JobTread's own (it derives balance/amountPaid from QuickBooks). Office +
  // admin by default, like the rest of Financials; the API route is listed
  // alongside the page so the whole org's receivables can't be read by calling
  // it directly.
  {
    id: "ar-aging",
    label: "Receivables",
    group: "Financials",
    paths: ["/ar-aging", "/api/ar-aging"],
  },
  // Deposit checks — photograph the checks, file the photos on the Office job,
  // mark the client invoices they pay as paid, and draft the email to Sara and
  // Casey. Home's button panel opens it. Its routes WRITE to JobTread
  // (createFile, createPayment, createDocumentPayment), so they ride the page's
  // gate. Admin-only by default (owner, 2026-10-26): see ADMIN_MENU.
  {
    id: "deposit-tracker",
    label: "Deposit Checks",
    group: "Financials",
    paths: ["/deposit-tracker", "/api/deposit-tracker"],
  },
  // The monthly client-invoice review — a month's client invoices cross-checked
  // against the vendor bills behind them and the backup PDFs in the Drive
  // invoicing tree. The API prefix rides the same gate as the page: the route
  // returns a whole month of billing, so a role without the view must not be
  // able to read it by calling the route directly. The one write behind it is
  // the office's own "we looked at this and it's fine" note, which stays in the
  // companion DB and never reaches JobTread.
  {
    id: "invoice-review",
    label: "Checks",
    group: "Financials",
    paths: ["/invoice-review", "/api/invoice-review"],
  },
  // Vendor bill search — job, date, amount, status, per vendor or per bill
  // number. A distinct API prefix ("/api/vendor-bills") from the existing
  // shared "/api/vendors" name+id list, which stays ungated (add-bill, RFIs,
  // and Amazon Import all read it regardless of who has this view).
  // /api/vendor-details is the WRITE (a vendor's email, phone and address), so
  // it must ride the same gate as the page — office + admin, never a field role.
  // Bills — the draft bills with the open one beside the list (2026-10-26,
  // owner). It reads /api/coding-queue, which stays on "recode" because the
  // bill page's pager reads it too, and /api/bill, which rides "recode" too.
  { id: "bills-hub", label: "Bills Hub", group: "Financials", paths: ["/bills-hub"] },
  { id: "bills", label: "Bills", group: "Financials", paths: ["/bills"] },
  {
    id: "vendors",
    label: "Vendors",
    group: "Financials",
    paths: ["/vendors", "/api/vendor-bills", "/api/vendor-details", "/api/vendor-coi"],
  },
  // The stuck-vendor alert (popup + home banner) rides on this gate: its API
  // route is listed here so a non-billing user can neither see the warning nor
  // read the bill list behind it by calling the route directly.
  // /api/email is listed as of 2026-09-09. Its `logInvoice` action CREATES a
  // JobTread bill (Apps Script reads the Gmail attachment through Claude), so it
  // is a bill write and belongs behind the same office+admin gate as the page —
  // it was ungated, and `/email` does not prefix-match it.
  {
    id: "email",
    label: "Inbox",
    group: "Financials",
    // /api/vendor-create rides this gate rather than `vendors`, because the
    // button that calls it lives in the stuck-vendor popup, which this view
    // shows — a user who can see the alert must be able to act on it, and one
    // who can't must not reach the route.
    paths: ["/email", "/api/email", "/api/stuck-vendors", "/api/vendor-create"],
  },
  // The home-page count badge + banner ride on this gate too, so its API route is
  // listed here (same reasoning as `email` above): a non-billing user can neither
  // see the indicator nor read the queued bills by calling the route directly.
  {
    id: "needs-project",
    label: "Not in JobTread",
    group: "Financials",
    paths: ["/needs-project", "/api/needs-project", "/api/vendor-bill-count"],
  },
  {
    id: "payments",
    label: "Sunset Statements",
    group: "Financials",
    // The statement routes were ungated until 2026-10-18: any signed-in role
    // could read every statement or mark one paid.
    paths: ["/payments", "/api/sunset-statements", "/api/sunset-duplicates"],
  },
  // The stray-isTaxable worklist. READ-ONLY — it lists bill lines whose flag
  // takes their cost out of a client invoice's tax base, and links out so a
  // person makes each change. The API route is gated alongside the page: it
  // walks the whole org's month, so it is not a thing to leave open.
  {
    id: "taxable-lines",
    label: "Taxable Flags",
    group: "Financials",
    paths: ["/taxable-lines", "/api/taxable-lines"],
  },
  // Fast full-text search across EVERY bill and line item — live JobTread bills
  // plus the seeded pre-JobTread history. All three API prefixes (search,
  // refresh, seed) ride this one gate so a role without the view can neither
  // search the spend history nor trigger an index rebuild by calling the routes
  // directly. The refresh/seed routes only write the companion's own search
  // cache, never JobTread — so they sit outside the write gates.
  {
    id: "bill-search",
    label: "Bill Search",
    group: "Financials",
    paths: ["/bill-search", "/api/bill-search"],
  },
  // The Expenditure sheet's own archive — the pre-JobTread years, which exist
  // nowhere else. Read-only (the Apps Script actions behind it only read), but
  // the API prefix rides the same gate as the page so a role without the view
  // can't pull the whole spend history by calling the route directly.
  {
    id: "expenditure-history",
    label: "Bill Archive",
    group: "Financials",
    paths: ["/expenditure-history", "/api/expenditure-history"],
  },
  // LSWDD (the dump) bills monthly on ONE statement covering many jobs. The
  // sweep stages its charges; this page assigns each to a job and creates one
  // draft bill per job. The API prefix rides the same gate as the page — it
  // pushes bills to JobTread, so a role without the view must not reach it.
  // Accounts Payable — a tab of the Bills dashboard: the month's bills, Sunset
  // and Expenses left out, each marked paid or not. Reads JobTread only; the
  // check-mailed box writes the companion database, not JobTread.
  {
    id: "accounts-payable",
    label: "Accounts Payable",
    group: "Financials",
    paths: ["/accounts-payable", "/api/accounts-payable", "/api/check-mailed"],
  },
  // Lien Waivers — a tab of the Bills dashboard: each tracked vendor's bills
  // with the conditional and unconditional waivers received (src/lib/lienWaivers.ts).
  // Office + admin. Reads JobTread only; /api/lien-waivers writes the companion
  // database (dates, files, the blank form links). /api/lien-waivers/file serves a kept file.
  { id: "lien-waivers", label: "Lien Waivers", group: "Financials", paths: ["/lien-waivers", "/api/lien-waivers"] },
  { id: "lswdd", label: "LSWDD Statement", group: "Financials", paths: ["/lswdd", "/api/lswdd"] },
  // Bill Clones — re-file a vendor's month of Expenses as Bills: clone, switch,
  // approve (pushes to QuickBooks), void the originals. Every step is a live
  // JobTread write, so the route rides the page's gate.
  { id: "bill-clone", label: "Bill Clones", group: "Financials", paths: ["/bill-clone", "/api/bill-clone"] },
  // Bills marked for deletion and the deleted bills' history (owner,
  // 2026-12-01). Office and lead mark; admin deletes. The page reads
  // /api/bill-deletions, which rides "recode" (every role here holds it).
  { id: "bill-deletions", label: "Bill Deletions", group: "Financials", paths: ["/bill-deletions"] },
  {
    id: "amazon-import",
    label: "Amazon Import",
    group: "Financials",
    paths: ["/amazon-import", "/api/amazon-import"],
  },
  // Field
  { id: "safety-meeting", label: "Safety Meeting", group: "Field", paths: ["/safety-meeting", "/api/safety-meeting"] },
  // First aid / CPR cards (2026-12-13): office + admin. Companion DB only.
  { id: "safety-cards", label: "First Aid Cards", group: "Field", paths: ["/safety-cards", "/api/safety-cards"] },
  // Incident reports (2026-12-13): every role files one from the phone. The
  // injury log reads them all and prints the OSHA 300 and 300A: office + admin.
  { id: "incident-report", label: "Incident Report", group: "Field", paths: ["/incident-report", "/api/incidents"] },
  { id: "injury-log", label: "Injury Log", group: "Field", paths: ["/injury-log", "/api/injury-log"] },
  { id: "mileage", label: "Miles", group: "Field", paths: ["/mileage-tracker"] },
  { id: "employee-time", label: "Time", group: "Field", paths: ["/employee-time"] },
  // Final Inspection Punch List for every role (owner, 2026-11-20). Same
  // /api/punch-list as the Jobs hub tab; writes only the companion DB.
  { id: "punch-list", label: "Punch List", group: "Field", paths: ["/punch-list", "/api/punch-list"] },
  // The Jobs page's Precon tab: a job's 27 preconstruction steps. Office, admin
  // and leads tick it (owner, 2026-11-23). Writes only the companion DB.
  { id: "precon", label: "Precon Checklist", group: "Field", paths: ["/api/precon-checklist"] },
  // The Jobs page's Closeout tab: a job's closeout checklist (src/lib/jobCloseout.ts).
  // Office, admin and leads, as Precon. Writes only the companion DB; reads the
  // job's lien waivers (JobTread bills, read-only) for the final-waivers item.
  { id: "closeout", label: "Closeout Checklist", group: "Field", paths: ["/api/job-closeout"] },
  // Batch add (lib/toolBatch.ts): every role captures through /api/tools/batch;
  // only "tools-batch-analyze" (office + admin) asks the office Mac to analyze.
  { id: "tools", label: "Tools", group: "Field", paths: ["/tools", "/tool-tracker", "/api/tools/trailer", "/api/tools/batch", "/api/ocr-serial"] },
  { id: "tools-batch-analyze", label: "Tools (analyze batch)", group: "Field", paths: ["/api/tools/batch/analyze"] },
  // The tool schedule (docs/CODEBASE_DIRS.md, `toolSchedule.ts`): which tools each job
  // needs when, from the JobTread schedules. Everyone sees it (owner,
  // 2026-11-10); only "tool-schedule-edit" changes what it counts. The edit
  // routes are longer prefixes, so they win over "/api/tool-schedule" here.
  { id: "tool-schedule", label: "Tool Schedule", group: "Field", paths: ["/tool-schedule", "/api/tool-schedule"] },
  {
    id: "tool-schedule-edit",
    label: "Tool Schedule (edit)",
    group: "Field",
    paths: [
      "/tool-schedule/edit",
      "/api/tool-schedule/catalog",
      "/api/tool-schedule/rules",
      "/api/tool-schedule/holds",
      "/api/tool-schedule/jobs",
      "/api/tool-schedule/availability",
    ],
  },
  // Shop Supplies (2026-11-30): the shop shelf's counts, every role. Office
  // Supplies is the same list on the Office Dashboard, behind "office".
  { id: "supplies", label: "Shop Supplies", group: "Field", paths: ["/supplies", "/api/supplies"] },
  { id: "rfis", label: "RFIs", group: "Field", paths: ["/rfis", "/api/rfis"] },
  // Time off — the accrual/balance page. Field employees get the self-service
  // view (own balance + request time off, via /api/time-off/me and POST/GET
  // /api/time-off/requests); office/admin additionally get the management
  // controls behind "time-off-admin" below (including PATCH on /requests, which
  // that route authorizes in-handler since middleware can't split by method).
  {
    id: "time-off",
    label: "Time Off",
    group: "Field",
    paths: ["/time-off", "/api/time-off/me", "/api/time-off/requests"],
  },
  // Leads submit; office/admin track. The API route is listed alongside so a
  // role without the view can't reach the data by calling the route directly.
  {
    id: "requisitions",
    label: "Requisitions",
    group: "Field",
    paths: ["/requisitions", "/api/requisitions"],
  },
  // Assistant
  { id: "chat", label: "Assistant", group: "Assistant", paths: ["/chat", "/api/chat"] },
  // Office
  // The Office dashboard — the "Office" JobTread job's to-dos and files, read
  // live on the server, plus links to the office pages. /api/office carries its
  // to-do WRITES (create, edit, delete), so it rides the same gate: a role
  // without the page must not reach them by calling the route directly.
  // /api/jobs-hub/job-folder (the Jobs page's "Make job folder": a new
  // Drive folder from the job template) rides it too, office + admin; a longer
  // path wins, so it leaves the "jobs-hub" gate every role holds.
  { id: "office", label: "Office Dashboard", group: "Office", paths: ["/office", "/api/office", "/api/jobs-hub/job-folder"] },
  // Roadmap — the features the Drive survey (2026-11-17) proposed, ranked by
  // the office. Votes only; office + admin by default.
  // Company renewals calendar — companion DB only (company_details key "renewals").
  { id: "renewals", label: "Renewals", group: "Office", paths: ["/renewals", "/api/renewals"] },
  { id: "roadmap", label: "Roadmap", group: "Office", paths: ["/roadmap", "/api/roadmap"] },
  // SOPs and the Employee Handbook (2026-11-29): office + admin by default.
  // /api/sops is the SOP WRITE (companion DB), so it rides the page's gate.
  { id: "sops", label: "SOPs", group: "Office", paths: ["/sops", "/api/sops"] },
  { id: "handbook", label: "Employee Handbook", group: "Office", paths: ["/handbook"] },
  // Weekly Summary — the office's weekly email to Casey and Ty, read from the
  // files the /weekly-summary skill commits. No API route; office + admin by default.
  { id: "weekly-summary", label: "Weekly Summary", group: "Office", paths: ["/weekly-summary"] },
  // The email-blast API is listed here so it inherits the office/admin gate; the
  // page-less /api/employees (read/edit) stays ungated because /safety-meeting
  // (a field view) reads the Active roster through it.
  {
    id: "employees",
    label: "Employees",
    group: "Office",
    paths: ["/employees", "/api/employees/email", "/api/employees/clock-status", "/api/employees/jt-members", "/api/employees/job-access"],
  },
  // New Hires — the office side of new-hire paperwork: invite a hire, upload
  // the blank forms, download the signed packet for the bookkeeper. Office +
  // admin; the invite itself (it adds a sign-in) is admin-only, checked in
  // /api/onboarding/office. The filled forms hold SSNs and bank numbers.
  {
    id: "new-hires",
    label: "New Hires",
    group: "Office",
    paths: ["/onboarding/office", "/api/onboarding/office"],
  },
  // Lead pipeline — JobTread's "New Lead" customers plus the Companion's
  // follow-up tracking. The API prefix is listed alongside the page so a role
  // without the view can't read customer contact details via the route directly.
  // Office/admin by default (not in FIELD/LEAD sets below).
  { id: "leads", label: "Customers", group: "Office", paths: ["/leads", "/api/leads"] },
  // Jobs — Active jobs, PreCon jobs and leads as kanban rows (schedule now and
  // the newest to-dos per job). Read-only. Its own route, not "/jobs", which is
  // Job Cost. The API prefix rides the same gate, so a role without the page
  // can't read every job's to-dos by calling the route. Office, admin and lead
  // (lead since 2026-11-03: the Jobs Hub's job card reads /api/job-board).
  // /api/jobs/cost-detail rides it too (2026-11-24): a job's cost by division,
  // read by Job Cost, Labor and the lead's job panel. Field never fetches it.
  { id: "job-board", label: "Jobs", group: "Office", paths: ["/job-board", "/api/job-board", "/api/jobs/cost-detail"] },
  // The Schedule page: a Gantt of every open JobTread schedule task
  // (CODEBASE_MAP.md, "The Schedule page"). Office + admin by default.
  { id: "schedule", label: "Schedule", group: "Office", paths: ["/schedule", "/api/schedule"] },
  // The bills and estimates on a schedule task (stage 4). The route READS their
  // amounts and WRITES one thing: a document's task (`updateDocument taskId`).
  // Its own view, so the Schedule can open to a role that sees no money.
  // Office + admin by default. The longer prefix wins over "/api/schedule".
  { id: "schedule-links", label: "Schedule (bills and estimates on tasks)", group: "Office", paths: ["/api/schedule/links"] },
  { id: "labor-import", label: "Labor Import", group: "Office", paths: ["/labor-import"] },
  // The vendor-mail completeness check. The API prefix is listed alongside the
  // page so a role without the view can't read vendor contact details or sweep
  // the office mailbox through the route directly. Office/admin by default.
  {
    id: "vendor-mail",
    label: "Mail Check",
    group: "Office",
    paths: ["/vendor-mail", "/api/vendor-mail"],
  },
  // Pay Rates: the Labor Rates Map, time page defaults, and each employee's pay
  // types. The API prefix gates all /api/labor-rates/* routes (the map, the
  // rules, the member list, and the JobTread write) so a non-office user can't
  // read or edit pay rates via the routes directly.
  {
    id: "labor-rates",
    label: "Pay Rates",
    group: "Office",
    paths: ["/labor-rates", "/api/labor-rates"],
  },
  // The office Time Off console and its APIs — office/admin only (no field
  // grant, not admin-only, so office gets it by default). Its own page since
  // 2026-09-29, /time-off/office: a longer path wins in viewIdForPath, so it is
  // gated here and not by the everyone-view "time-off" that holds /time-off.
  {
    id: "time-off-admin",
    label: "Time Off (Office)",
    group: "Office",
    paths: [
      "/time-off/office",
      "/api/time-off/accrual",
      "/api/time-off/policies",
      "/api/time-off/balances",
      "/api/time-off/ledger",
      // The leave-balance CSV import. It commits balance adjustments, and was
      // ungated until 2026-09-29 (any signed-in role could POST it).
      "/api/time-off/import",
    ],
  },
  // Reconciliation — records captured but not yet in JobTread, with retry.
  // Office/admin (not field, not admin-only).
  // /payroll rides this gate (stage 5): a NEW view id would reach a signed-in
  // person only at their next sign-in (the role base is fixed in the token), so
  // the page borrows the one its first-loaded section already needs. Each
  // section still checks its own view.
  { id: "time-sync", label: "Payroll", group: "Office", paths: ["/payroll", "/time-sync", "/api/time-sync"] },
  // Labor — the weekly / half-month / monthly labor review across every job.
  // Office + admin. Its read is its own route. Its writes are /api/time-entry
  // and /api/time-entry/create, and its budget read is /api/jobs/cost-detail.
  // Those stay OFF this list on purpose: a path belongs to one view (the
  // longest match wins), and listing them here would take them away from
  // Tracking Sheets ("recode"), which leads hold, and from a lead's job panel.
  { id: "labor", label: "Labor", group: "Office", paths: ["/labor", "/api/labor"] },
  // Notices — AUTHORING the announcements every user sees (banner under the
  // header, or popup). Office + admin: telling the team something is office
  // work, so this is deliberately NOT in ADMIN_MENU, unlike the access console.
  // The authoring API rides the same gate as the page. The READER's feed
  // (/api/notices + /api/notices/dismiss) is ungated on purpose — every role
  // must be able to receive a notice and clear it.
  { id: "notices", label: "Notices", group: "Office", paths: ["/api/admin/notices"] },
  // The one inbox for every warning (OVERHAUL_PLAN Phase 5, 2026-11-13).
  // /api/findings also snoozes and dismisses, so it rides the same gate.
  { id: "attention", label: "Needs Attention", group: "Office", paths: ["/attention", "/api/findings"] },
  // System
  // Bulk-writes a real JobTread draft bill — admin only, not office (unlike
  // every other Financials view). The API prefix is listed alongside so a
  // non-admin can't reach it by calling the route directly.
  {
    id: "historical-cost",
    label: "Historical Cost Import",
    group: "System",
    paths: ["/historical-cost", "/api/historical-cost"],
  },
  // No page of its own — this gates the route that hands out Ascent's bank
  // routing/account numbers for the Sunset payment form. /payments itself is a
  // LEAD view, so the numbers can't ride that gate; they get their own,
  // admin-only one (see ADMIN_MENU below) and the chips render only when the
  // route answers. The numbers live in server-only env vars, never in the DB.
  { id: "bank-details", label: "Bank Details", group: "System", paths: ["/api/bank-details"] },
  { id: "requests", label: "Feature Requests", group: "System", paths: ["/requests"] },
  // The Daily Digest card on the home launcher. No page of its own — the card
  // lives on "/", which EVERY role loads, so the gate is what keeps the morning
  // report (unbilled dollars, inbox subject lines, the office calendar) off a
  // field phone. /api/digest is listed here so a non-admin can't read the
  // stored digest by calling the route directly.
  //
  // ADMIN-ONLY as of 2026-09-08, at the owner's request — it is in ADMIN_MENU
  // below. It used to be office + admin, on the reasoning that the digest
  // reports the office's own work. The card on "/" is the ONLY digest surface,
  // so the view and the card are the same thing: dropping office from the view
  // is what takes the card off the office home page, and it closes
  // /api/digest/reply and /api/digest/dismiss to them in the same move. A
  // per-user grant in the admin editor still hands it back to an individual.
  //
  // NOTE /api/digest/run is deliberately NOT gated here: the scheduler that
  // calls it has no session at all, so it is PUBLIC in middleware and does its
  // own authentication (a cron bearer secret, or an admin session). See that
  // route. So "Refresh now" stays ADMIN-ONLY even though the card is shared —
  // the card hides that button for everyone else (see CreateTodo.tsx).
  // /api/todos rides the same gate: it reads and CREATES JobTread to-dos for
  // the card, so it must not be reachable by a role the card is hidden from.
  { id: "digest", label: "To Dos", group: "System", paths: ["/api/digest", "/api/todos"] },
  // The office Home's own reads (2026-11-13, OVERHAUL_PLAN Phase 4): the Today
  // strip, the merged to-do list and the widget layout. Office + admin; field
  // and lead keep their own Home and never call these.
  { id: "home", label: "Office Home", group: "System", paths: ["/api/home"] },
  // Home's Inbox widget (2026-11-23): the office inbox plus mail forwarded from
  // keillor@. Mail is private, so admin-only (ADMIN_MENU); a per-user grant
  // hands it to someone else. The longer prefix wins over "home".
  { id: "office-inbox", label: "Inbox widget", group: "System", paths: ["/api/home/inbox"] },
  // The in-app instructions — /help. EVERY role holds this one (it is in
  // FIELD_VIEWS below, the base every role inherits): a help page a crew member
  // cannot open is worse than no help page. Read-only and self-contained — the
  // topics are a data module compiled into the bundle (src/lib/help.ts) — so
  // there is no API prefix to gate alongside it. The gate exists at all because
  // the launcher and the header's search filter their rows by a view id.
  { id: "help", label: "Help", group: "System", paths: ["/help"] },
  // A new hire's OWN paperwork — /onboarding: the profile, then each form to
  // fill and sign. EVERY role holds it (FIELD_VIEWS below) because a new hire
  // signs in as field; the route answers only for the signed-in email, and
  // someone with no invite sees "nothing waiting". The office side is
  // "new-hires" (a longer prefix, so it wins for /onboarding/office).
  { id: "onboarding", label: "New Hire Paperwork", group: "Field", paths: ["/onboarding", "/api/onboarding/me"] },
  // LopezRocks — Lopez Island's community board (lopezrocks.org), re-drawn for
  // a phone. EVERY role holds it (FIELD_VIEWS below), at the owner's request,
  // and the link to it is at the bottom of the home page. Read-only: it reads
  // a public website and writes nothing, so there is no API prefix to gate.
  { id: "lopezrocks", label: "LopezRocks", group: "System", paths: ["/lopezrocks"] },
  // The in-app Course and its "course" view id were deleted 2026-10-18 at the
  // owner's ask (CONSOLIDATION_PLAN.md stage 6); /course redirects to /help.
  // The API route is listed alongside the page so the Home launcher's admin
  // action bar — buttons on a page EVERY role loads — can't be driven by a
  // non-admin who POSTs /api/actions directly.
  { id: "actions", label: "Actions", group: "System", paths: ["/actions", "/api/actions"] },
  // Skins — set a person's skin on all their devices (/admin/skins, also a tab
  // of /admin). ADMIN-ONLY (ADMIN_MENU below); the route checks admin too.
  { id: "skins", label: "Skins", group: "System", paths: ["/admin/skins", "/api/admin/skins"] },
  // /api/admin rides this gate (2026-11-28): every /api/admin/* route without
  // its own longer prefix (notices, skins, copy) is admin-only in middleware,
  // not only in its handler. A new /api/admin route is admin-only by default.
  { id: "admin", label: "Access", group: "System", paths: ["/admin", "/api/admin"] },
  // Owner To-Dos (2026-12-13): the steps only the owner can do
  // (src/lib/ownerTodos.ts), ticked as "Owner: " to-dos on the Office job.
  // ADMIN-ONLY (ADMIN_MENU below). Its ticks and adds write through
  // /api/office/todos, which stays on the "office" view: listing it here would
  // take it from the Office dashboard, because a longer path wins.
  { id: "owner-todos", label: "Owner To-Dos", group: "System", paths: ["/admin/owner-todos", "/api/admin/owner-todos"] },
  // AscentBot — who may ask the Google Chat bot and which areas (financials,
  // staff records, the office mailbox) each role's answers may draw on.
  // ADMIN-ONLY (ADMIN_MENU below): it hands out money and staff details. The
  // API prefix is listed so a non-admin can't edit the list by calling it.
  { id: "ascentbot", label: "AscentBot", group: "System", paths: ["/ascentbot", "/api/ascentbot"] },
  // Page Text — the office-editable on-screen copy (src/lib/copy.ts). Its own
  // gate rather than riding on "admin": editing wording is a much smaller thing
  // to hand out than the access-control console, so it can be granted to an
  // individual without giving them /admin. The API prefix is listed alongside
  // the page so a non-admin can't rewrite the UI by calling the route directly.
  {
    id: "page-copy",
    label: "Page Text",
    group: "System",
    paths: ["/admin/copy", "/api/admin/copy"],
  },
  { id: "logs", label: "System Logs", group: "System", paths: ["/logs", "/api/logs"] },
  // THE FINANCIAL JOURNAL — every write the app has made to a money record.
  // Admin-only by default (it is in ADMIN_MENU, alongside the other audit
  // surface): it names who changed what, so handing it out is handing out an
  // audit trail over everyone's work. A per-user grant can still give it to an
  // individual — the bookkeeper is the obvious case. The API route is listed
  // alongside the page so a non-admin cannot read the journal by calling it
  // directly.
  {
    id: "journal",
    label: "Financial Journal",
    group: "System",
    paths: ["/journal", "/api/journal"],
  },
  // What the app's Claude calls cost (src/lib/aiUsage.ts). Admin-only by
  // default, alongside the other audit surfaces; the API route is listed so a
  // non-admin cannot read it directly.
  { id: "ai-cost", label: "AI Cost", group: "System", paths: ["/ai-cost", "/api/ai-usage"] },
  // AI Scripts — the Claude Code scripts the Macs run: live progress, Stop,
  // Run now, and each script's model and instructions (src/lib/agentScripts.ts).
  { id: "ai-scripts", label: "AI Scripts", group: "System", paths: ["/ai-scripts", "/api/ai-scripts"] },
  // What reached production — `git log`, rendered. Read-only and
  // self-contained: the page reads the log when it builds, so there is no API
  // route to gate alongside it. Office + admin by
  // default (not in ADMIN_MENU): it answers "what changed in the app and when",
  // which is the office's question as much as anyone's.
  { id: "changelog", label: "Changelog", group: "System", paths: ["/changelog"] },
  // No page of its own — this gates the header's Sync button and the API route
  // behind it, so a non-admin can neither see nor POST the full JT sync.
  { id: "sync", label: "Sync Now", group: "System", paths: ["/api/jt-sync"] },
  // The theme editor. Admin-only (it is in ADMIN_MENU below) because it is a
  // design tool, not a view onto anything. It writes nothing but this device's
  // own localStorage, so the gate is about clutter rather than safety.
  { id: "theme-editor", label: "Theme", group: "System", paths: ["/theme"] },
  // Art that Makes Itself — pictures drawn from the company's own data (the
  // Cost Cloud first). Admin-only (ADMIN_MENU): the cloud names every bill
  // line's cost and every crew member's hours. The API prefix rides along so
  // no other role can read the points by calling the route.
  { id: "art", label: "Art that Makes Itself", group: "System", paths: ["/art", "/api/art"] },
  // The desktop screen for every job at once: a compact job list, the month's
  // rings, one job's overview and the Lopez Island map. Its own routes: the
  // job's files, the Punch List tab (writes only the companion DB,
  // punch_lists) and Notes (job_notes, kept forever; src/lib/notes.ts).
  // EVERY role holds it since 2026-11-21 (owner: a Jobs icon on the field bar,
  // with no dollars). So every path here must answer field without money:
  // /api/jobs-hub/cards is the Job Board's cards (no budget), /api/home/gantt
  // is the Schedule tab's phase chart, and /api/notes drops a note's bill links
  // for a caller without Tracking Sheets. The money subpaths ride "recode".
  {
    id: "jobs-hub",
    label: "Jobs",
    group: "Office",
    paths: ["/jobs-hub", "/api/jobs-hub", "/api/jobs/files", "/api/notes", "/api/home/gantt"],
  },
  // The island heat map page (2026-12-17). It reads only /api/jobs (open, no
  // money), so every role holds it, like the Jobs page.
  { id: "heat-map", label: "Island Heat Map", group: "Office", paths: ["/heat-map"] },
];

export const ALL_VIEW_IDS: string[] = VIEWS.map((v) => v.id);

/**
 * Base view sets, as a nested role hierarchy: field ⊂ lead ⊂ office ⊂ admin.
 * A per-user grant/denial in the admin editor still adjusts any individual on
 * top of these.
 *
 * Field = every employee: the four one-tap launcher buttons plus self-service
 * time off (everyone must be able to request time off) and the help page
 * (everyone must be able to read how to use their own app). Leads add the
 * Financials menu. Office adds everything except the admin consoles. Admin gets
 * all of it.
 */
// The four launcher quick buttons + self-service Time Off + Help + LopezRocks
// (the island's community board) — granted to all.
const FIELD_VIEWS: string[] = [
  "mileage",
  "employee-time",
  "tools",
  "tool-schedule",
  "supplies",
  "requisitions",
  "punch-list",
  "time-off",
  "help",
  "lopezrocks",
  "onboarding",
  // Feature Requests, for every role since 2026-09-29 (owner decision 8): Help
  // already told field and leads to send it. Changing a request's status stays
  // office/admin, checked in /api/feature-requests/[id].
  "requests",
  // The Jobs page, with no dollars (owner, 2026-11-21): the job list, the
  // job's details, map, Schedule, Plans, Photos, Notes and Punch List. Its
  // money reads ride "recode" and "job-board", which field does not hold.
  "jobs-hub",
  "heat-map",
  // Anyone on site can report an injury or a near miss (2026-12-13).
  "incident-report",
];
// Leads additionally see Sunset statements, and the Jobs Hub's money and the
// tabs it draws (owner, 2026-11-03; the hub itself is a field view now): the job card's data ("job-board"), Tracking sheet
// ("recode" — view and line coding only since 2026-11-28; "bill-manage", the
// heavy bill writes, stays off), Job Details ("clients"), Specifications
// ("specs") and House Manual. Budget Import, the Leads board and the month's
// Sync stay off.
const LEAD_VIEWS: string[] = [
  ...FIELD_VIEWS,
  "payments",
  "job-board",
  "recode",
  "bill-deletions",
  "clients",
  "specs",
  "house-manual",
  "precon",
  "closeout",
];
// The admin-only consoles — access control + the audit log. No one below admin
// gets these by default (a per-user grant can still hand them to an individual).
const ADMIN_MENU: string[] = [
  "admin",
  "skins",
  "ascentbot",
  "logs",
  "journal",
  "ai-cost",
  "ai-scripts",
  "historical-cost",
  "bank-details",
  "page-copy",
  "theme-editor",
  "art",
  // The morning report on "/". Admin-only since 2026-09-08 — see the view's own
  // note above for why dropping the view is what removes the card.
  "digest",
  // Deposit checks — the owner asked for it on the ADMIN home screen. A
  // per-user grant in /admin hands it to an office user.
  "deposit-tracker",
  // Home's Inbox widget: the office mailbox and Keillor's forwarded mail.
  "office-inbox",
  // The owner's own to-do list.
  "owner-todos",
];
// Office gets Financials, Office (was HR), and Utilities ("everything else") — i.e. every
// view except the admin consoles, including the header Sync button.
const OFFICE_VIEWS: string[] = ALL_VIEW_IDS.filter((id) => !ADMIN_MENU.includes(id));

/** Base view set granted by each role, before per-user overrides. */
export const ROLE_VIEWS: Record<Role, string[]> = {
  admin: ALL_VIEW_IDS,
  office: OFFICE_VIEWS,
  lead: LEAD_VIEWS,
  field: FIELD_VIEWS,
  bookkeeper: ["bookkeeper"],
};

function asRole(role: string | null | undefined): Role {
  return role === "admin" || role === "office" || role === "lead" || role === "field" || role === "bookkeeper"
    ? role
    : "field";
}

/**
 * The effective set of view ids a user can access:
 *   (role base ∪ per-user grants) \ per-user denials.
 * `allow`/`deny` are the parsed viewsAllow/viewsDeny arrays.
 *
 * `roleBase` overrides the starting point in place of the hardcoded
 * ROLE_VIEWS[role] — pass the DB-resolved per-role default (see auth.ts'
 * `roleBaseFor`) so a per-user override sits on top of what the role ACTUALLY
 * grants today, not the code default. Omit it to fall back to the hardcoded
 * default (e.g. when computing that DB-resolved base itself).
 */
export function resolveAllowedViews(
  role: string | null | undefined,
  allow: string[] = [],
  deny: string[] = [],
  roleBase?: Iterable<string>,
): Set<string> {
  const set = new Set<string>(roleBase ?? ROLE_VIEWS[asRole(role)]);
  for (const id of allow) set.add(id);
  for (const id of deny) set.delete(id);
  // Never grant a view id that no longer exists.
  return new Set([...set].filter((id) => ALL_VIEW_IDS.includes(id)));
}

/** Segment-boundary prefix match: "/tools" matches "/tools" and "/tools/x". */
function pathMatches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

/**
 * Map a pathname to the view id that gates it, or null for ungated routes
 * (home, login, privacy, api/auth, …). Longest matching prefix wins.
 */
export function viewIdForPath(pathname: string): string | null {
  let best: { id: string; len: number } | null = null;
  for (const v of VIEWS) {
    for (const p of v.paths) {
      if (pathMatches(pathname, p) && (!best || p.length > best.len)) {
        best = { id: v.id, len: p.length };
      }
    }
  }
  return best?.id ?? null;
}

/**
 * Routes that skip the session check entirely (middleware step 1). Everything
 * here authenticates ITSELF: being listed removes the session requirement, NOT
 * the authorization. Never add a route that has no credential of its own.
 *
 * - `/api/digest/run`, `/api/invoice-review/run`: called by the scheduler, which
 *   carries no Google session. Each verifies a cron bearer secret (or an admin
 *   session) in its own handler.
 * - `/api/invoice-review/agent`: Claude Code on the office Mac. Checks its own
 *   bearer token, REVIEW_AGENT_TOKEN. Only the `/run` and `/agent` SUBPATHS of
 *   invoice review are public: `/api/invoice-review` itself stays behind its
 *   view, or a prefix match would open the whole month's billing.
 * - `/m`: a published house manual for the Squarespace page
 *   (src/app/m/[token]/route.ts). GET-only, read-only, nothing but the html the
 *   office chose to publish. The unguessable token is its key. Keep anything
 *   else out of `/m/`.
 * - `/api/google-chat`: Google Chat for the bot's spaces. Verifies a
 *   Google-signed token before reading the event, then answers only the emails
 *   on its pilot list.
 * - `/api/widget-summary`: the iPhone Home Screen widget (Scriptable), which
 *   cannot hold a Google sign-in. Checks its own bearer token, WIDGET_TOKEN
 *   (503 if unset), and returns counts only: no names, amounts or ids.
 *   Read-only. No role or view changes for anyone.
 *
 * This list does NOT skip the cross-site check, which runs first. The scheduler
 * sends no Origin header, so it passes that check on its own.
 */
export const PUBLIC_PATHS = [
  "/login",
  "/api/auth",
  "/privacy",
  "/api/digest/run",
  "/api/invoice-review/run",
  "/api/invoice-review/agent",
  "/api/google-chat",
  "/api/widget-summary",
  "/m",
];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathMatches(pathname, p));
}

/**
 * API routes on no view that ANY signed-in role may call (security item M-1,
 * closed 2026-11-24). Middleware refuses every other API route that no view
 * lists, so a new route is closed until it joins a view or this list.
 *
 * Each entry is ONE route, matched exactly (a `[param]` segment matches any one
 * segment), never a prefix: a new route under the same folder stays closed.
 * Each is here because its callers span roles, and the handler itself scopes
 * the answer to the caller or checks the role for anything more.
 */
export const SIGNED_IN_API: { path: string; why: string }[] = [
  { path: "/api/attention", why: "Today's counts; gates each queue by its own view" },
  { path: "/api/reminders", why: "Home's reminder card and pop-up; gates each reminder by its own view" },
  { path: "/api/notices", why: "every role's notices" },
  { path: "/api/notices/dismiss", why: "a reader dismisses their own notice" },
  { path: "/api/version", why: "the new-version notice; build id only" },
  { path: "/api/usage-track", why: "the page-view beacon; records the caller only" },
  { path: "/api/page-guide", why: "every page's help overlay; PUT checks admin" },
  { path: "/api/billing-month", why: "the masthead's month; POST checks admin/office" },
  { path: "/api/feature-requests", why: "App Feedback, every role" },
  { path: "/api/feature-requests/[id]", why: "status change checks admin/office" },
  { path: "/api/jobs", why: "the job list behind every job picker; no money" },
  { path: "/api/vendors", why: "vendor names for pickers and search; no money" },
  { path: "/api/jt-users", why: "the JobTread user list, cut to the caller's role (rosterForRole)" },
  { path: "/api/employees", why: "roster open; full read and edits check the employees view" },
  { path: "/api/employee-time", why: "the caller's own time; acting for others checks admin/office" },
  { path: "/api/employee-time/clock", why: "the caller's own clock" },
  { path: "/api/employee-time/email", why: "checks the role" },
  { path: "/api/employee-time/history", why: "the caller's own history" },
  { path: "/api/employee-time/jobs", why: "jobs to clock into" },
  { path: "/api/employee-time/pay-rules", why: "the caller's own pay rules" },
  { path: "/api/mileage", why: "Miles and Payroll; scoped to the caller (mileageScope)" },
  { path: "/api/mileage/active", why: "the caller's open trip" },
  { path: "/api/mileage/map", why: "a trip's map image" },
  { path: "/api/mileage/report", why: "checks seesAllMileage" },
  { path: "/api/mileage/route-miles", why: "driving miles for a typed trip" },
  { path: "/api/tools", why: "Tools, Miles and the tool schedule; field cannot delete" },
  { path: "/api/tool-tracker", why: "Tools and Miles" },
  { path: "/api/team", why: "checks admin in the handler" },
  { path: "/api/team/menu", why: "checks admin in the handler" },
  { path: "/api/team/bar", why: "checks admin in the handler" },
  { path: "/api/team/roles", why: "checks admin in the handler" },
  { path: "/api/usage", why: "checks admin in the handler" },
];

/**
 * Roles kept on their own pages (middleware). Every other role may open a page
 * on no view (Home, Today, Help) and call SIGNED_IN_API; these may not. A page
 * they cannot open sends them to `home`, and only the routes in `api` join
 * their views' own.
 */
export const ONE_PAGE_ROLES: Partial<Record<Role, { home: string; api: string[] }>> = {
  bookkeeper: {
    home: "/bookkeeper",
    // The app's own plumbing, nothing with data: the new-version notice, the
    // page-view beacon, the help overlay and the reader's own notices.
    api: ["/api/version", "/api/usage-track", "/api/page-guide", "/api/notices", "/api/notices/dismiss"],
  },
};

/** The one-page role's rules for `role`, or null for every other role. */
export function onePageRole(role: string | null | undefined): { home: string; api: string[] } | null {
  return ONE_PAGE_ROLES[role as Role] ?? null;
}

/** True when a one-page role may call the API route `pathname` that no view holds. */
export function onePageApi(rules: { api: string[] }, pathname: string): boolean {
  return rules.api.some((r) => routeMatches(pathname, r));
}

function routeMatches(pathname: string, route: string): boolean {
  const a = pathname.split("/");
  const b = route.split("/");
  return a.length === b.length && b.every((seg, i) => seg === a[i] || (seg.startsWith("[") && a[i] !== ""));
}

/** True when `pathname` is one of the SIGNED_IN_API routes. */
export function isSignedInApi(pathname: string): boolean {
  return SIGNED_IN_API.some((r) => routeMatches(pathname, r.path));
}
