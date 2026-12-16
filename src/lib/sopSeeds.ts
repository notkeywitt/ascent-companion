import type { Sop, SopStep } from "./sops";

/**
 * Starter SOPs written from the Google Drive "0) Operations" docs, brought up to date for Ascent Assistant + JobTread + QuickBooks.
 * They are copied into the saved list ONCE each (see mergeSeedSops and /api/sops), so an edit or a delete in the app sticks.
 */
const REVIEWED = "2026-12-16";
const st = (text: string, warning = ""): SopStep => ({ text, warning });

const LATE_START =
  "Never mobilize crew or excavators onto a site for early exploratory work or construction until written client approval, permits, and Builder's Risk insurance are confirmed on file.";

export const SOP_SEEDS_BATCH_2: Sop[] = [
  {
    id: "sop-1201",
    title: "SOP-1201 — New Client Intake & Programming Meeting",
    body: "",
    before:
      "Every new inquiry should be logged in Leads right away (website inquiries import automatically) so we respond warmly, set clear island timeline and cost expectations, and capture site details before the Programming Meeting.",
    owner: "Office / Principal",
    reviewed: REVIEWED,
    category: "Sales & Leads",
    roles: ["admin", "office"],
    relatedPage: "/leads",
    sections: [
      {
        id: "1201-1",
        title: "Initial Screening Call or Email",
        steps: [
          st("Reach out promptly to introduce Ascent and learn about the project vision."),
          st("Share realistic Lopez Island / San Juan County benchmarks. Design typically takes about 4 months to reach permit-ready plans (Ascent builds the estimate during design). San Juan County permitting typically takes 6–8 months."),
          st(
            "Share the current cost-per-square-foot ballpark (about $850–$1,300 per sq ft as a benchmark) and our current construction start window.",
            "Always confirm current ballpark $/sq ft ranges and our next open block-schedule window with the Principal before quoting numbers to a new inquiry.",
          ),
          st("Enter the contact details and project site address on the lead card in Leads."),
          st("Record the site utilities and infrastructure status: Water, Septic/Sewer, and OPALCO Electrical."),
          st("Record the desired timeframe, scope, finish tier, fixture and appliance expectations, and current plan and permit status."),
          st("Click Research property on Leads (when the office Mac is online) to pull San Juan County assessor, permit, and parcel records automatically."),
        ],
      },
      {
        id: "1201-2",
        title: "Booking & Preparing for the Programming Meeting",
        steps: [
          st("Send a follow-up email to the prospective client (CC the Principal and PM) summarizing the initial call and proposing times for the Programming Meeting."),
          st("Set the Next action and date on Leads so the lead never goes quiet without a warning."),
          st("Ahead of the Programming Meeting, prepare the draft Preconstruction Services Agreement, a sample cost-plus budget and timeline packet, and the property research notes for the Principal and PM."),
          st("If the client moves forward into Preconstruction, click Push to JobTread on Leads (it checks for duplicates and creates the Customer, Contact, and Location), then create the project Drive folder."),
        ],
      },
    ],
  },
  {
    id: "sop-2100",
    title: "SOP-2100 — Preconstruction Lifecycle (Kickoff to Mobilization)",
    body: "",
    before:
      "Track every active preconstruction job on the Precon tab inside Jobs. Because Ascent bills preconstruction monthly on a cost-plus / retainer basis, keep time and reimbursable costs coded cleanly throughout design.",
    owner: "PM / Principal",
    reviewed: REVIEWED,
    category: "Pre-Construction",
    roles: ["admin", "office", "lead"],
    relatedPage: "/jobs-hub",
    sections: [
      {
        id: "2100-1",
        title: "Agreement, Kickoff & Monthly Precon Billing",
        steps: [
          st("Send the Preconstruction Guide, Preconstruction Services Agreement, and retainer estimate. Collect the signed agreement and retainer payment."),
          st("Set up the JobTread job (Phase = PreCon), generate the project Drive folder, and set up the Preconstruction Tracking Sheet."),
          st("Hold the kickoff meeting with the client and architect to lock in scope priorities, target budget, primary contact, and meeting cadence."),
          st("Bill preconstruction hours and expenses monthly. If cumulative precon costs approach the retainer balance, notify the client in writing with a progress summary and updated projection before exceeding it."),
        ],
      },
      {
        id: "2100-2",
        title: "DD ROM Estimate, Island Feasibility & Permit-Set VE",
        steps: [
          st("When Design Development (DD) plans arrive, apply historical material and labor allowances, present the Rough Order of Magnitude (ROM) estimate to the client and architect, and align on budget before permit drawings."),
          st("Do an on-site constructability visit with key trade partners to verify access, utilities, staging, and island logistics (ferry freight, barge and delivery limits, and long-lead materials)."),
          st("Price any early site investigation work (test pits, brushing, ditching, selective demo) and get written client approval before starting any physical site work.", LATE_START),
          st("When the Permit Set arrives, do takeoffs, issue trade RFPs, update pricing, and lead a Value Engineering (VE) review with the client and architect so scope and budget match before Construction Documents (CDs)."),
        ],
      },
      {
        id: "2100-3",
        title: "Final CD Estimate, Contract & Field Mobilization",
        steps: [
          st("Review the final Construction Documents and parse the architect's specifications in Specs (saving client-approval spec items to JobTread)."),
          st("Finalize the construction estimate in the job's Tracking Sheet and run Budget Import in Jobs to fill the live JobTread budget."),
          st("Present the final construction estimate and Construction Agreement. Once approved, send it via DocuSign and request the 10% construction deposit."),
          st(
            "Before breaking ground, confirm you have the signed contract, the 10% deposit, the client's Builder's Risk insurance, and the issued building permits. Credit any unused preconstruction retainer on the first construction invoice.",
            LATE_START,
          ),
          st("Lock the project into Schedule, confirm the OAC meeting cadence, and hold the on-site handover walk-through with the Lead Carpenter."),
        ],
      },
    ],
  },
  {
    id: "sop-2205",
    title: "SOP-2205 — Communicating with Architects & Plan Control",
    body: "",
    before: "Clear written documentation with the project architect prevents field rework and keeps schedule delays visible.",
    owner: "PM / Lead Carpenter",
    reviewed: REVIEWED,
    category: "Production — Admin",
    roles: ["admin", "office", "lead"],
    relatedPage: "/jobs-hub",
    sections: [
      {
        id: "2205-1",
        title: "Kickoff & Preconstruction Coordination",
        steps: [
          st("At project kickoff, confirm primary contacts and the agreed format for RFIs, submittals, and supplemental sketches (SK / SSK)."),
          st("During preconstruction, send constructability questions and preliminary product submittals (Specs) early, and track open questions until they are resolved."),
        ],
      },
      {
        id: "2205-2",
        title: "Active Construction & OAC Meetings",
        steps: [
          st("Include the architect in the weekly OAC (Owner, Architect, Contractor) meeting. Send written meeting notes covering every decision, action item, and owner or architect directive."),
          st("Document all field clarifications, site-visit walk-throughs, and scope changes in writing. If an architectural revision adds cost or schedule time, flag it right away for a Change Order (Change Orders page)."),
        ],
      },
      {
        id: "2205-3",
        title: "Drawing Revisions & Superseded Plan Control",
        steps: [
          st(
            "File every incoming drawing set, SK/SSK, and spec revision by date and version in the job's Drive folder, and update the Plans tab in Jobs.",
            "Immediately mark replaced drawing sheets or files as SUPERSEDED / OLD so field crews and subcontractors never build from an outdated plan set.",
          ),
          st("Whenever an updated drawing or sketch is approved, right away tell the Lead Carpenter and affected subcontractors in the job's Google Chat space."),
        ],
      },
    ],
  },
  {
    id: "sop-4510",
    title: "SOP-4510 — Office Manager Rhythm, Banking & Overhead Bills",
    body: "",
    before: "Covers daily and weekly Lopez Island office upkeep, incoming client check deposits, vendor bill intake, and recurring company overhead accounts.",
    owner: "Office",
    reviewed: REVIEWED,
    category: "Operations",
    roles: ["admin", "office"],
    relatedPage: "/email",
    sections: [
      {
        id: "4510-1",
        title: "Daily & Weekly Lopez Office Rhythm",
        steps: [
          st("Daily: watch the office inbox and process incoming vendor bills in Bills > Inbox (To log, Stuck, Check mail) so draft bills stay coded in real time."),
          st("Weekly (on island): check both physical mailboxes, 4223 Center Rd (across from OPALCO) and PO Box 664 at the Lopez Post Office. Scan any paper bills or checks right away."),
          st("Weekly (shop/office): put trash out Mondays and recycling out every other Wednesday. Coordinate the bi-weekly Safety Meeting topic and confirm signed rosters are filed in Safety Meeting."),
          st("Monthly supplies: check Supplies and reorder low office essentials (8.5x11 printer paper, 24\" x 150' CAD plotter bond rolls, and QuickBooks laser check stock)."),
        ],
      },
      {
        id: "4510-2",
        title: "Incoming Client Check Deposits",
        steps: [
          st("Open Deposit Checks in the app, photograph the physical check, match it to the client invoice(s) being paid, and save. This files the image to Drive and JobTread, records the payment, and drafts the notification email to Sara and the owners."),
          st("Send the drafted notification email so Sara can match the bank feed."),
          st("Fill out a deposit slip, deposit the physical check at Banner Bank, and file the stamped deposit receipt."),
        ],
      },
      {
        id: "4510-3",
        title: "Vendor Bill Intake & Recurring Overhead Accounts",
        steps: [
          st("For emailed or scanned paper bills not captured automatically, use + Add doc (Add Bill). Check the vendor, job, invoice number, billing month, and CSI cost codes. Split multi-code Sunset or hardware bills across codes, and code Office and Shop overhead bills to General Requirements on the Office/Shop job."),
          st(
            "To remove a duplicate or bad draft bill, click Mark for deletion on the bill so Admin can delete it cleanly from Bills > Deletions. Never rename a bill's job to _trash.",
            "Never void a draft bill in JobTread. Voiding walks the bill through pending and pushes it into QuickBooks Online. Always use the app's Mark for deletion flow instead.",
          ),
          st("Check the Auto-Pay overhead accounts monthly to make sure payments clear and receipts are captured: Lopez Storage, San Juan Sanitation (Shop dumpster), employee Health Insurance, RLI Insurance/Bond, Starr Excavation (porta-potties), and Squarespace / Google Workspace."),
          st("Pay and manage the Manual-Action accounts on schedule: LSWDD / Lopez Solid Waste monthly dump statements (LSWDD Statements), Progressive Auto Insurance (annual fleet policy), San Juan Sanitation job-site dumpsters (open and close per job), and the annual AWB (November renewal) and BIAW / ROII Retro memberships."),
        ],
      },
    ],
  },
  {
    id: "sop-4308",
    title: "SOP-4308 — PM & Lead Monthly Cost Review",
    body: "",
    before:
      "Replaces the old manual spreadsheet copy/paste workflow. The PM and Lead Carpenters review job coding twice a month directly inside Ascent Assistant before Office runs final client invoicing.",
    owner: "PM / Lead Carpenter",
    reviewed: REVIEWED,
    category: "Bookkeeping & Close",
    roles: ["admin", "office", "lead"],
    relatedPage: "/jobs-hub",
    sections: [
      {
        id: "4308-1",
        title: "Mid-Month & Pre-Cutoff Check (Around the 20th–25th)",
        steps: [
          st("Hold a brief mid-month coding review with the Lead Carpenters on each active job's Tracking Sheet (in Jobs). Re-code any misassigned lumber, hardware, or labor lines while the details are fresh."),
          st("One week before month-end, remind active subcontractors and suppliers to submit invoices for work completed during the month so bills arrive before the 10th cutoff."),
        ],
      },
      {
        id: "4308-2",
        title: "First-Week End-of-Month Sign-Off (1st–8th)",
        steps: [
          st("Review Labor for the closing month with the Leads. Confirm all crew hours are logged on the right job and cost code, and sign off on labor for payroll."),
          st("Open each job's Tracking Sheet in Jobs with the Office Manager and confirm all vendor bills and Sunset lines are coded accurately."),
          st("Check Job Cost and Client Budget for any cost codes where actuals have pushed Cost to complete negative. This flags possible overruns or unbilled Change Orders before the client invoice goes out."),
          st(
            "Run Check this job on the Tracking Sheet (or review Job Costing > Checks) and help Office resolve any code-mismatch or margin warnings before the invoice is approved.",
            "Lead Carpenters can re-code lines on the Tracking Sheet, but approving bills (Approve & send to QuickBooks) and creating draft invoices are done by Office/Admin after review.",
          ),
        ],
      },
    ],
  },
  {
    id: "sop-2252",
    title: "SOP-2252 — Shop Manager, Tool Tracking & Fleet Upkeep",
    body: "",
    before: "The shop is our field crews' logistical hub. Keeping tools tracked, batteries charged, consumables stocked, and trucks clean prevents lost morning build time.",
    owner: "Shop Manager",
    reviewed: REVIEWED,
    category: "Production — Crew",
    roles: ["admin", "office", "lead", "field"],
    relatedPage: "/tools",
    sections: [
      {
        id: "2252-1",
        title: "Daily, Weekly & Monthly Shop Rhythm",
        steps: [
          st("Daily: sweep the main shop walkways clear of trip hazards, check that cordless batteries on the charging bank are topped off, and fuel any shop-parked company truck below 1/2 tank."),
          st("Weekly: gather shop trash and debris and coordinate LSWDD dump runs as needed. Inspect fleet trucks for tire pressure, body damage, and cab trash."),
          st("Weekly: run a Friday afternoon or Monday morning Tool Reset, returning loose tools to their shelves."),
          st("Monthly: blow out saw and motor dust, and check oil and wiper fluid on all fleet vehicles."),
          st("Monthly: audit the high-value tools (lasers, generators, compressors, extractors) against Tools."),
          st("Track shop fasteners, blades, gas, and oil in Supplies. When stock hits the reorder level, update Supplies or send a Requisitions request so Office can restock."),
        ],
      },
      {
        id: "2252-2",
        title: "QR Tool Tracking & Red-Tag Broken Equipment Rule",
        steps: [
          st("Whenever company tools move between the shop, trailers, or job sites, scan their QR sticker in Tools (and check Tool Schedule for upcoming reservations) so the crew always knows where every tool is."),
          st("Clean tools (blow off dust, wrap cords neatly) before putting them back on shop shelves."),
          st(
            "Broken tools: attach a Red Tag right away describing what failed, place the tool in the To Be Repaired bin, and tell the PM or Office Manager so it is repaired or replaced. Never put a broken tool back on a shelf.",
            "Never shelve a damaged power tool, frayed cord, or faulty guard without a Red Tag. Untagged broken tools create serious job-site injury hazards.",
          ),
        ],
      },
      {
        id: "2252-3",
        title: "Fleet Schedule, Fuel & Clean Cab Policy",
        steps: [
          st("Follow the assigned truck schedule. Clear any truck swap with the Shop Manager or PM before taking an unassigned vehicle."),
          st("Fuel rule: never park a company truck with the fuel light on, and return a borrowed truck with at least as much fuel as it started with."),
          st("Clean cab rule: remove all lunch trash, coffee cups, and wrappers from truck cabs every evening."),
        ],
      },
    ],
  },
  {
    id: "sop-2255",
    title: "SOP-2255 — Carpenter Personal Tool & PPE Checklist",
    body: "",
    before:
      "Every Ascent carpenter is expected to bring and maintain this baseline personal kit and PPE on site daily. Specialized company tools are reserved and tracked through Tools and Tool Schedule.",
    owner: "Lead Carpenter / Shop Manager",
    reviewed: REVIEWED,
    category: "Production — Crew",
    roles: ["admin", "office", "lead", "field"],
    relatedPage: "/onboarding",
    sections: [
      {
        id: "2255-1",
        title: "Required Safety Gear (PPE) & Carry Setup",
        steps: [
          st("Daily PPE: hard hat, safety glasses, hearing protection, work gloves, steel-toe or composite-toe work boots, high-visibility vest, and knee pads."),
          st("Carry and storage: tool belt or pouches with hammer loop, nail bags, tape clip, and pencil holder, plus a sturdy tool bag or box for hand and cordless tools."),
        ],
      },
      {
        id: "2255-2",
        title: "Required Hand & Layout Tools",
        steps: [
          st("Measuring and layout: 25' tape measure (16' optional for finish/framing), speed square, framing square, combination square, chalk line, torpedo level (minimum), stud finder, plumb bob, carpenter pencils, Sharpie, and lumber crayon."),
          st("Striking, cutting and prying: 16–20 oz claw framing hammer, utility knife with extra blades, cat's-paw pry bar / flat bar, nail set, basic wood chisel set, and hand saw."),
          st("Mechanical and fasteners: wire cutters/pliers, adjustable wrench, screwdriver set, Allen/hex key set, and a basic pouch assortment of common nails and screws."),
        ],
      },
      {
        id: "2255-3",
        title: "Cordless Power Tools (Shared Battery Platform)",
        steps: [
          st("Cordless drill/driver and impact driver."),
          st(
            "Cordless circular saw, reciprocating saw, and oscillating multi-tool, with your personal batteries and charger.",
            "Clearly label all personal cordless tools, batteries, and chargers with your name or initials so personal gear never gets mixed into company Tools inventory.",
          ),
        ],
      },
    ],
  },
];

const norm = (t: string) => t.trim().toLowerCase();

/**
 * Add starter SOPs to a saved list. An SOP that matches a starter by id (or, failing that, by title) is replaced by it;
 * every other SOP keeps its place and its text. Ids in `done` were already added once, so they are skipped:
 * an SOP the office edited or deleted stays as they left it.
 */
export function mergeSeedSops(list: Sop[], seeds: Sop[], done: string[] = []): { list: Sop[]; added: string[] } {
  const out = [...list];
  const added: string[] = [];
  for (const seed of seeds) {
    if (done.includes(seed.id)) continue;
    const at = out.findIndex((s) => s.id === seed.id) >= 0 ? out.findIndex((s) => s.id === seed.id) : out.findIndex((s) => norm(s.title) === norm(seed.title));
    if (at >= 0) out[at] = seed;
    else out.push(seed);
    added.push(seed.id);
  }
  return { list: out, added };
}
