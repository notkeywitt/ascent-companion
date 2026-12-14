/**
 * THE HELP TOPICS — the app's own instructions, as data.
 *
 * Pure data (no React, no DB), for the same reason `workspaces.ts` is: two surfaces
 * read it. The `/help` page renders every topic a role can use, and the header's
 * global search offers matching topics as a kind of answer. A topic added here
 * appears in both.
 *
 * ── HOW TO WRITE A TOPIC: ASD-STE100 (Simplified Technical English) ──────────
 *
 * STE-100 is the aerospace writing standard for procedures. It exists because a
 * reader who is tired, in a hurry, or reading in a second language must not have
 * to interpret an instruction. The rules used here:
 *
 *   1. One instruction per step. Two actions are two steps.
 *   2. Start a step with the verb. "Tap **Clock in**." — not "You should now…".
 *   3. Keep a step to 20 words. Keep a note to 25 words.
 *   4. Active voice, present tense. Say who does what.
 *   5. One word for one thing. A button is "tap"; a page is "open"; a value from
 *      a list is "select". Never vary the verb for style.
 *   6. Put the condition first: "If the vendor is wrong, select the vendor."
 *   7. A warning starts with the command, and states one risk one time.
 *   8. Use the article ("the", "a"). Drop no words to save space.
 *   9. No noun stack longer than three words.
 *  10. Name a control by the text on it, in `**bold**`.
 *
 * Approved technical verbs for this app, on top of the STE dictionary: tap,
 * scan, sign in, refresh, save, sync, code (a bill), clock in, clock out.
 *
 * ── ACCURACY ────────────────────────────────────────────────────────────────
 *
 * Every label in `**bold**` below is the text on the control today. When a page
 * changes its wording, this file changes with it. `USER_MANUAL.md` is the long
 * form of the same knowledge — the manual explains a screen, a topic here
 * answers one question. Keep the two in step.
 */

export interface HelpTopic {
  /** Stable slug. It is the anchor (`/help#clock-in`) and the search result id. */
  id: string;
  /** The question, as the reader would ask it. */
  q: string;
  /**
   * The gate id (see lib/views) of the page this topic is about, or null for a
   * topic every role needs. A topic for a page you cannot open is hidden — help
   * for a page that is not there reads as a fault in the app.
   */
  view: string | null;
  /** Where the topic's page lives, when it has one. */
  href?: string;
  /** The procedure. One action per line. */
  steps?: string[];
  /** Conditions, limits and things worth knowing. */
  notes?: string[];
  /** A risk. One sentence, command first. */
  warn?: string[];
  /** Extra words a person may search for. */
  keywords?: string[];
}

export interface HelpSection {
  id: string;
  title: string;
  /** One line, under 25 words, saying what the section answers. */
  blurb: string;
  topics: HelpTopic[];
}

export const HELP: HelpSection[] = [
  /* ───────────────────────────────────────────────────────────── start here */
  {
    id: "start",
    title: "Start here",
    blurb: "Sign in, put the app on your phone, and find your way around.",
    topics: [
      {
        id: "sign-in",
        q: "How do I sign in?",
        view: null,
        keywords: ["login", "log in", "password", "google", "access", "locked out"],
        steps: [
          "Open the app link on your phone or your computer.",
          "Tap **Sign in with Google**.",
          "Select your Ascent Google account.",
        ],
        notes: [
          "Only staff on the access list can sign in.",
          "If the app refuses your address, ask an administrator to add it.",
          "The app keeps you signed in. You sign in one time for each device.",
          "Use **or use the shared password** only when Google sign-in does not work.",
        ],
      },
      {
        id: "install-phone",
        q: "How do I put the app on my phone?",
        view: null,
        keywords: ["install", "home screen", "icon", "app", "iphone", "android", "pwa"],
        steps: [
          "If you have an iPhone, open the app in Safari.",
          "Tap **Share**.",
          "Tap **Add to Home Screen**.",
          "If you have an Android phone, open the app in Chrome.",
          "Tap the **⋮** menu.",
          "Tap **Install app**.",
        ],
        notes: [
          "The app then has its own icon and opens full screen.",
          "The app also works in a normal browser tab.",
        ],
      },
      {
        id: "find-page",
        q: "How do I find a page?",
        view: null,
        keywords: ["home", "menu", "navigate", "buttons", "the rest", "where is", "today", "workspace"],
        steps: [
          "On a phone, tap **☰** at the top left of the screen.",
          "Office staff: on a phone, tap **Account** at the top left, then look under **Pages**.",
          "On an iPad or a computer, use the list on the left side of the screen.",
          "Find the group for the job you are doing, for example **Invoicing**.",
          "Tap the page.",
        ],
        notes: [
          "The bar at the bottom of the screen holds the pages you use most.",
          "You can also type the name of a page in the search box at the top.",
          "**Home** in the bar takes you back to the home page. A field bar has no Home; open it from **☰**.",
          "To put a page on the bar, tap **Pin to bar** in the menu, then tap the page.",
          "Your role decides which pages you see.",
          "This help page is in the **Help** group of the menu.",
        ],
      },
      {
        id: "search",
        q: "How do I search?",
        view: null,
        keywords: ["find", "search box", "vendor", "line item", "bill number"],
        steps: [
          "Tap the search box at the top of the screen.",
          "Type a page name, a vendor name, or a word from a bill line.",
          "Tap a result.",
        ],
        notes: [
          "Type a number alone to look up that bill number.",
          "The box searches pages, vendors, bills, line items and this help page.",
          "Field users have no search box. Use the bar at the bottom of the screen, or **☰**.",
        ],
      },
      {
        id: "theme",
        q: "How do I change the light and dark theme?",
        view: null,
        keywords: ["dark mode", "light mode", "colour", "color", "palette", "appearance"],
        steps: ["Tap the Ascent logo at the top of the screen."],
        notes: [
          "The logo is the only light and dark control.",
          "Open **Appearance** in the **☰** menu (office staff: **Account**) to change the colour palette.",
          "Each device keeps its own theme. A new device starts on Website, dark.",
        ],
      },
      {
        id: "pick-job",
        q: "How do I select a job?",
        view: "recode",
        href: "/trackingsheet",
        keywords: ["job picker", "customer", "which job", "pick a job", "all jobs"],
        steps: [
          "Open **Tracking Sheets**.",
          "Tap the page title.",
          "Type a customer name, a job number, a job name, or an address.",
          "Tap the job.",
        ],
        notes: [
          "The page title is the job selector. The job list opens over the page.",
          "The job you select is the job the financial pages act on.",
          "The job stays selected as you move between pages.",
          "Select **All jobs** to see every job in the month.",
          "If a page tells you to select a job, come back here first.",
        ],
      },
    ],
  },

  /* ─────────────────────────────────────────────────────────────── my work */
  {
    id: "mywork",
    title: "My work",
    blurb: "Your time, your miles, the tools, and what you ask the office for.",
    topics: [
      {
        id: "clock-in",
        q: "How do I clock in?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["time clock", "hours", "start work", "clock"],
        steps: [
          "Open **Time**.",
          "Make sure the **Job**, the **Cost code** and the **Pay type** are correct.",
          "To change one, tap its row and select a new value.",
          "Tap **Clock in**.",
        ],
        notes: [
          "The three rows hold the values you used last, so most days you change nothing.",
          "The clock starts at the current time.",
          "To clock in for an earlier time, tap the day chip or the time chip.",
          "Your clock is in JobTread. You can clock out on a different phone.",
          "If a clock is already running, the app shows that clock. It does not start a second one.",
          "Field crew: the **Clock in** button on **Home** opens Time. When you are on the clock it says **Clock out**.",
        ],
      },
      {
        id: "clock-out",
        q: "How do I clock out?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["stop work", "end shift", "note", "photos", "forgot to clock out"],
        steps: [
          "Open **Time**.",
          "Tap **Clock out**.",
          "Write the **Note**.",
          "Add photos of the work if they help.",
          "Tap the button at the bottom to confirm.",
        ],
        notes: [
          "The note is necessary. The app does not log the time without it.",
          "The limit is 8 photos.",
          "If you forgot to clock out, tap the day chip or the time chip in the same panel.",
          "Set the correct stop time. The panel then shows the new length.",
          "A stop time later than the current time is not permitted.",
        ],
        warn: [
          "Use **Cancel this clock-in** only to throw a clock away. It logs no time.",
        ],
      },
      {
        id: "time-bug",
        q: "How do I switch work or clock out on a computer?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["time bug", "floating clock", "switch job", "desktop", "change cost code"],
        steps: [
          "Clock in on **Time**.",
          "Write the **Notes** for the work you did.",
          "To change work, tap **Switch**.",
          "Select the next job and work, then tap **Start new entry**.",
          "To stop, tap **Clock out**.",
        ],
        notes: [
          "On a computer, a small clock opens in a bottom corner of every page.",
          "Switch closes your entry at the moment you tap it. The new entry starts at the same moment.",
          "The note goes on the entry that closes. The new entry starts with no note.",
          "To correct a late clock-in, change the **Start** time.",
          "To stop at an earlier time, change the **End** time before you tap **Switch** or **Clock out**.",
          "The arrows button moves the clock to the other corner.",
          "In Chrome or Edge, the pop-out button puts the clock in its own window above every app.",
          "That window closes when you close the app's tab.",
          "To bring back a closed clock, open **Time** and tap **Show time bug**.",
        ],
      },
      {
        id: "time-card",
        q: "How do I type my week's hours on a computer?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["time card", "week", "tsheets", "manual time", "timecard", "hours grid"],
        steps: [
          "Open **Time**.",
          "Tap **Time card** at the top of the Time Clock tab.",
          "To add a job, select it in **+ Add a job**, then select its **Work** under the grid.",
          "Type the hours in the cell for the day, for example 2:30 or 2.5.",
          "Write the **Notes** for that cell under the grid.",
          "Tap **Save**.",
        ],
        notes: [
          "Each row is one job and one cost code.",
          "A new entry starts after the last entry of that day, or at 7:00 AM.",
          "To delete an entry, clear its cell and tap **Save**.",
          "A cell with two or more entries, a running clock or an approved entry is locked.",
          "Use the Timesheets tab to change a locked cell.",
        ],
      },
      {
        id: "log-past-time",
        q: "How do I log time I already worked?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["log a range", "add hours", "yesterday", "missed time", "backdate"],
        steps: [
          "Open **Time**.",
          "Tap the **+** button beside **Clock in**.",
          "Select the job, the cost code and the pay type.",
          "Set the start time and the stop time.",
          "Write the note.",
          "Tap **Log time**.",
        ],
        notes: ["This writes one entry. No clock runs."],
      },
      {
        id: "timesheet",
        q: "How do I see the hours I logged?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["timesheet", "pay period", "approved", "pending", "my hours"],
        steps: [
          "Open **Time**.",
          "Tap the **Timesheets** tab.",
          "Use the month arrows to select the month.",
          "Tap the **1–15** pill or the **16–end** pill to select the period.",
        ],
        notes: [
          "Each day shows its total and its state: **Approved**, **Pending** or **Clocked in**.",
          "Tap an entry to open that time in JobTread.",
        ],
      },
      {
        id: "mileage",
        q: "How do I log my miles?",
        view: "mileage",
        href: "/mileage-tracker",
        keywords: ["miles", "trip", "driving", "gps", "mileage"],
        steps: [
          "Open **Miles**.",
          "Make sure the **Driver** is you.",
          "Select a **Job** and a **Purpose** if they apply.",
          "Tap **Start trip** before you drive.",
          "Tap **End trip** when you arrive.",
        ],
        notes: [
          "The app fills in the miles, the time and the two addresses.",
          "Allow location for the start and the end. The app cannot work without it.",
          "You can lock the phone between the two taps.",
          "Field crew: **Start trip** on **Home** starts recording at once. While the trip runs it says **Stop trip**, which ends the trip.",
          "Tap **Add miles** for a trip you forgot.",
          "In **Add miles**, From and To take **Office**, **Shop**, **Sunset**, **Blossom**, **LVM**, **the dump**, a job name or an address.",
          "Tap **View logged miles** to read your history.",
          "Log each stop of a multi-stop trip as its own trip.",
        ],
      },
      {
        id: "tools-move",
        q: "How do I move a tool to a job?",
        view: "tools",
        href: "/tools",
        keywords: ["tool", "scan", "qr", "sticker", "location", "job site"],
        steps: [
          "Open **Tools**.",
          "Tap **Scan a tool**.",
          "Point the camera at the QR sticker on the tool.",
          "Select the job in **Set location to**.",
          "Tap **Update location**.",
        ],
        notes: [
          "Allow the camera for the scan.",
          "Location permission puts the nearest job first in the list.",
          "You can also find the tool by name and edit its location.",
        ],
      },
      {
        id: "tools-new",
        q: "How do I add a new tool?",
        view: "tools",
        href: "/tools",
        keywords: ["new tool", "register", "inventory", "serial", "photo"],
        steps: [
          "Open **Tools** and tap **Add tool**.",
          "Tap **Scan QR** beside **Tool ID** to read its sticker, or keep the next free number.",
          "Add a photo of the tool, and anything you know: name, type, serial.",
          "Tap **Add tool**.",
        ],
        notes: [
          "You need a name or a photo. Claude fills in anything you leave blank, from the photos.",
          "What you type is kept. Claude only fills the empty boxes.",
          "Scanning a new sticker with **Scan tool** opens the camera instead. See \"How do I add many tools fast?\"",
          "The **Scan** button beside **Serial number** reads the serial off the label.",
          "Check a scanned serial yourself. The camera makes mistakes.",
        ],
      },
      {
        id: "tools-batch",
        q: "How do I add many tools fast?",
        view: "tools",
        href: "/tools",
        keywords: ["batch add", "camera", "many tools", "catalog", "inventory", "photo", "serial", "qr"],
        steps: [
          "Open **Tools** on your phone, tap **Scan tool** and scan a sticker that is not on the list yet.",
          "The camera stays open: take a clear picture of the tool, then of its serial number.",
          "Take a clear picture of the tool, then of its serial number.",
          "Tap **Yes** to add more pictures, or **No** to scan the next sticker.",
          "Tap **Done** when you are finished.",
        ],
        notes: [
          "On the next sticker, tap **Skip — no QR code** if a tool has none.",
          "Photos upload in the background. A weak signal only delays them.",
          "Claude fills in the name, type and serial later, on the office Mac.",
          "The office sees every tool under **Waiting for Claude** and taps **Analyze** to start at once. Otherwise it starts 30 minutes after the last capture.",
          "A skipped QR gets an ID that starts with noqr-. Scan the sticker into the tool's **Edit** later.",
          "Scan a tool that is already on the list to update it. Claude fills in only what is missing or wrong.",
          "Each tool gets the nearest job site from your phone's location. Farther than 1 km from every site, it gets none.",
        ],
      },
      {
        id: "tools-ask-claude",
        q: "How do I get Claude to fill in tools that are already on the list?",
        view: "tools",
        href: "/tools",
        keywords: ["update", "fill in", "missing serial", "claude", "photo", "prompt", "copy prompt"],
        steps: [
          "Open **Tools** and tap **Ask Claude to update…** above the list.",
          "Tap the tools that need details, then tap **Ask Claude**.",
          "Wait for the office Mac, or tap **Copy Claude prompt** under **Waiting for Claude**.",
          "Paste the prompt into a new Claude Code session on ascent-companion.",
        ],
        notes: [
          "One tool at a time: open its **Edit** and tap **Ask Claude**.",
          "Claude reads the tool's photo and fills in only what is missing or better.",
          "**Copy Claude prompt** is for the office and admins.",
          "In the Claude app the session needs the REVIEW_AGENT_TOKEN secret, and must allow ascent-companion.vercel.app.",
        ],
      },
      {
        id: "tools-sticker",
        q: "How do I change a tool's ID or QR sticker?",
        view: "tools",
        href: "/tools",
        keywords: ["tool id", "qr", "sticker", "replace", "relabel", "rename"],
        steps: [
          "Open **Tools**.",
          "Find the tool and tap **Edit**.",
          "Tap **Scan QR** beside **Tool ID** and point the camera at the new sticker.",
          "Tap **Save**.",
        ],
        notes: [
          "You can also type the new ID.",
          "The old sticker stops finding the tool after the save.",
          "An ID that another tool already has is refused.",
        ],
      },
      {
        id: "tool-schedule",
        q: "Which tools does each job need, and do we have enough?",
        view: "tool-schedule",
        href: "/tool-schedule",
        keywords: ["tool schedule", "conflict", "missing tool", "gantt", "calendar", "allocate", "short"],
        steps: [
          "Open **Tool Schedule**.",
          "Choose **Gantt**, **Calendar** or **List**.",
          "Choose how far ahead to look: **1 month**, **3 months** or **6 months**.",
          "On the Gantt, tap a task's bar to see its tools.",
          "On the Calendar or List, tap a tool to see who needs it and where each one is now.",
        ],
        notes: [
          "The Gantt groups tasks as JobTread does: each job, then its phases, in JobTread's order.",
          "Tap a job or a phase to collapse it or open it again. The app remembers this on your device.",
          "A bar with a red ring and ⚠ needs a tool that is short on some of its days.",
          "A dashed bar has no tools set yet.",
          "**None owned** means the schedule needs a tool the Tools list does not have.",
          "**Moves coming up** lists jobs that need a tool soon with none there yet.",
          "The schedule comes from JobTread. Change a date in JobTread and the tool schedule follows.",
        ],
      },
      {
        id: "tool-schedule-edit",
        q: "How do I tell the tool schedule which tools a task needs?",
        view: "tool-schedule-edit",
        href: "/tool-schedule",
        keywords: ["tool catalogue", "tool type", "phase", "task", "assign", "book a tool", "booking", "requisition", "leave out", "group"],
        steps: [
          "Open **Tool Schedule** and tap a task's bar on the Gantt.",
          "Under **Add a tool**, choose **This job only**, **Every task of this name** or **Whole phase**.",
          "Choose a tool, **Any** of a type, or a group.",
          "Or open **Tools**, tap **Edit** on a tool and tap **Assign to tasks**.",
        ],
        notes: [
          "It saves at once. A task needs its phase's tools plus its own. Tap **Remove** beside a tool to take it off.",
          "A group is every tool with the same **Tool group** on the Tools page. Assign the group to send them all.",
          "When no tool of a type is free for a task, the app offers to create a requisition.",
          "Tap **Book a tool** to book a tool for a job or a place, such as the Shop, with no task.",
          "**Edit catalogue** holds tool types, groups, every task name, bookings and left-out jobs.",
        ],
      },
      {
        id: "tool-trailer",
        q: "How do I load tools into the job trailer?",
        view: "tools",
        href: "/tools",
        keywords: ["trailer", "job trailer", "load", "rides in", "hold"],
        steps: [
          "Open **Tools** and tap **Edit** on the Job Trailer.",
          "Under **Riding in this trailer**, choose a tool and tap **Add**.",
          "Or edit any tool and choose the trailer under **Rides in**.",
        ],
        notes: [
          "A tool in the trailer goes where the trailer goes. Scan the trailer to a job and its load moves too.",
          "Booking the trailer for a task books everything riding in it.",
        ],
      },
      {
        id: "shop-supplies",
        q: "How do I keep count of shop supplies?",
        view: "supplies",
        href: "/supplies",
        keywords: ["supplies", "shop supplies", "inventory", "stock", "consumables", "running low", "reorder", "count"],
        steps: [
          "Open **Shop Supplies**.",
          "Tap **Add supply** and fill in the **Name**, **On hand**, **Unit**, **Reorder at** and **Where it's kept**.",
          "Tap **Save**.",
          "When you take some or put some back, tap **−** or **+** beside it.",
        ],
        notes: [
          "A supply at or under its **Reorder at** count is marked **Low**, or **Out** at zero, and shows in Needs attention for the office.",
          "Tap **Running low** to see only those.",
          "Tap a supply's name to change it. A low supply has **Request more**, which files a requisition for the office.",
          "The mark goes away once the count is back above **Reorder at**.",
        ],
      },
      {
        id: "office-supplies",
        q: "How do I keep count of office supplies?",
        view: "office",
        href: "/office",
        keywords: ["office supplies", "paper", "toner", "ink", "stamps", "inventory", "stock", "running low", "reorder"],
        steps: [
          "Open the **Office Dashboard** and find the **Office Supplies** card.",
          "Tap **Add supply** and fill in the **Name**, **On hand**, **Unit**, **Reorder at** and **Where it's kept**.",
          "Tap **Save**.",
          "Tap **−** or **+** beside a supply to change its count.",
        ],
        notes: [
          "It works the same way as **Shop Supplies**: a low supply shows in Needs attention, and **Request more** files a requisition.",
        ],
      },
      {
        id: "requisition",
        q: "How do I ask the office to buy something?",
        view: "requisitions",
        href: "/requisitions",
        keywords: ["requisition", "materials", "rental", "purchase", "order", "supplies"],
        steps: [
          "Open **Requisitions**.",
          "Tap **New request**.",
          "Write a short **Title**.",
          "Select the **Job**, the **Type** and the **Priority**.",
          "Write what you need in the **What do you need?** box.",
          "Tap **Submit request**.",
        ],
        notes: [
          "Add **Needed by**, **Est. cost** and **Deliver to** when you know them.",
          "The office sets the status: Requested, Ordered, Received, Denied or Canceled.",
          "Your requests stay on the page with their status.",
        ],
      },
      {
        id: "time-off",
        q: "How do I request time off?",
        view: "time-off",
        href: "/time-off",
        keywords: ["pto", "sick", "vacation", "leave", "balance", "time off"],
        steps: [
          "Open **Time Off**.",
          "Tap **Request time off**.",
          "Select the **Type**.",
          "Write the **Amount** in hours and minutes.",
          "Set the **Start date**.",
          "Tap **Submit request**.",
        ],
        notes: [
          "Set the **End date** for more than one day.",
          "Your balance is at the top of the page.",
          "**My requests** shows what you asked for and its status.",
        ],
      },
      {
        id: "safety-meeting",
        q: "How do I record a safety meeting?",
        view: "safety-meeting",
        href: "/safety-meeting",
        keywords: ["toolbox talk", "signature", "attendance", "roster", "ipad"],
        steps: [
          "Open **Safety Meeting** on the iPad.",
          "Set the **Date**.",
          "Write the **Topic**.",
          "Select the **Meeting lead**.",
          "Select the name of the first person.",
          "Let that person sign on the pad.",
          "Tap **Add attendee**.",
          "Repeat the last three steps for each person.",
          "Tap **Save meeting**.",
        ],
        notes: [
          "The app needs a topic, a lead, and one signed person minimum.",
          "The app files a signed roster PDF in Drive and gives you the link.",
          "The pad needs no camera and no location.",
        ],
      },
    ],
  },

  /* ───────────────────────────────────────────────────── bills and invoices */
  {
    id: "bills",
    title: "Bills and invoices",
    blurb: "A bill arrives, gets a job, gets a cost code, and reaches the client invoice.",
    topics: [
      {
        id: "add-bill",
        q: "How do I add a vendor bill?",
        view: "bill-manage",
        href: "/add-bill",
        keywords: ["add bill", "invoice", "photograph", "upload", "vendor bill", "log bill"],
        steps: [
          "Select the job first.",
          "Tap the **＋** button at the top of the screen.",
          "Select the invoice file.",
          "Select the **Vendor** if you know it.",
          "Tap **Log Bill**.",
        ],
        notes: [
          "On a computer the button says **＋ Add doc**.",
          "You can also open **Bills** and tap **Add doc**.",
          "A PDF or a photo up to 15 MB is permitted.",
          "The app reads the invoice, codes the lines, and makes a draft bill in JobTread.",
          "The app takes the billing month from the upload date, not from the invoice.",
          "The same invoice twice does not make a second bill.",
          "If the app cannot match the vendor, select the vendor and send the bill again.",
          "Tick **Single line — don't itemize** to make one cost item for a long invoice.",
          "A line whose cost code is not in the budget stays uncoded. Code it in **Tracking Sheets**.",
        ],
        warn: [
          "Check the job before you tap **Log Bill**. The bill goes on the job you selected.",
        ],
      },
      {
        id: "add-estimate",
        q: "How do I add a vendor estimate?",
        view: "bill-manage",
        href: "/add-bill",
        keywords: ["estimate", "quote", "proposal", "bid", "bid request", "vendor estimate"],
        steps: [
          "Tap **＋ Add doc** at the top of the screen.",
          "Tap **Estimate** at the top of the form.",
          "Select the job.",
          "Select the estimate file.",
          "Tap **Add Estimate**.",
        ],
        notes: [
          "The app reads the estimate, codes the lines to the budget, and makes a draft Bid Request in JobTread.",
          "An estimate is not a cost. It does not go into the billing month or QuickBooks.",
          "The same estimate twice does not make a second one.",
        ],
        warn: [
          "Check the job before you tap **Add Estimate**. The estimate goes on the job you selected.",
        ],
      },
      {
        id: "code-bill",
        q: "How do I code a vendor bill?",
        view: "recode",
        href: "/trackingsheet",
        keywords: ["code", "cost code", "coding", "recode", "csi", "budget"],
        steps: [
          "Open **Tracking Sheets**.",
          "Tap the page title and select the job.",
          "Tap the bill you must code.",
          "Compare the invoice image against the line items.",
          "Select a cost code for each line.",
          "Tap **Save changes**.",
        ],
        notes: [
          "Use **Apply one code to all lines** for a bill with many lines.",
          "On a computer, the bill opens beside its row. Tap **Next →** or **← Previous** to move through the bills.",
          "Under a code, the page shows the budget left for it. Red means over budget.",
          "The amounts on the page include tax.",
          "Type an amount before tax. The app adds the tax back.",
          "The app warns you if you leave the page with unsaved coding.",
        ],
        warn: [
          "Change amounts in JobTread when a bill is no longer a draft. JobTread locks them.",
        ],
      },
      {
        id: "needs-project",
        q: "How do I give an ingested bill its job?",
        view: "needs-project",
        href: "/email?section=stuck",
        keywords: ["needs project", "not in jobtread", "stuck", "no job", "unassigned", "assign", "ingested"],
        steps: [
          "Open **Bills**, then tap **Inbox**.",
          "Tap **Stuck**.",
          "Tap **Open PDF in Drive ↗** to read the bill.",
          "Select the job in that row.",
          "Tap **Assign**.",
        ],
        notes: [
          "The app pushes the bill to that job and files the PDF in Drive.",
          "Each row has its own job selector.",
          "Tap **Dismiss** for a duplicate, or for mail that is not a bill.",
          "**Dismiss** keeps the row and the PDF. It only stops the row showing here.",
        ],
      },
      {
        id: "email-invoices",
        q: "How do I log an invoice from the office inbox?",
        view: "email",
        href: "/email",
        keywords: ["email", "inbox", "gmail", "log invoice", "attachment"],
        steps: [
          "Open **Bills**, then tap **Inbox**.",
          "Tap **To log**.",
          "Tap **Refresh**.",
          "Select the job for the email.",
          "Tap **PAID** if the invoice is already paid.",
          "Tap **Log Invoice**.",
        ],
        notes: [
          "One invoice takes 15 to 45 seconds. Wait for the green mark.",
          "An email with several PDFs has one job selector for each PDF.",
          "Give every PDF a job, then tap **Log all N invoices**.",
          "Tap **✓ Processed** for an invoice that someone entered in JobTread by hand.",
          "Tap **Not relevant** for mail that is not an invoice.",
          "The **Handled** tray at the bottom holds an **Undo** for each row.",
        ],
      },
      {
        id: "unbilled",
        q: "How do I see what a job has not billed yet?",
        view: "unbilled",
        href: "/unbilled",
        keywords: ["unbilled", "uninvoiced", "at cost", "wip"],
        steps: ["Open **Unbilled**.", "Select the job.", "Read the **Unbilled (at cost)** figure."],
        notes: [
          "The page needs one job. It cannot report every job at once.",
          "The table splits the figure by type and status.",
          "The page only reads. It changes nothing.",
        ],
      },
      {
        id: "invoice-month",
        q: "How do I invoice a job for the month?",
        view: "bill-manage",
        href: "/trackingsheet",
        keywords: ["client invoice", "customer invoice", "stage", "month", "billing"],
        steps: [
          "Open **Tracking Sheets**.",
          "Select the billing month.",
          "Read the card for each job.",
          "Tap the job to open its workbench.",
          "Code every bill that has no cost code.",
          "Read the **Before you send** findings, which the app checks on open and after each save.",
          "Tap a finding's link to open the bill or the labor entries it names.",
          "Fix it, then tap **Re-check** on that finding.",
          "Make the customer invoice in JobTread.",
        ],
        notes: [
          "JobTread makes the invoice. This app prepares the month for it.",
          "**Before you send** runs the invoice-review checks while a fix is still cheap. **Check again** re-runs it.",
          "**Clear** takes a finding off the list on this device only. The monthly invoice review still reports it.",
          "The billing month runs from the 10th to the 10th.",
        ],
      },
      {
        id: "invoice-review",
        q: "How do I check a month of client invoices?",
        view: "invoice-review",
        href: "/invoice-review",
        keywords: ["invoice review", "checks", "audit", "findings", "backup", "check", "bill corrections", "flagged", "taxable"],
        steps: [
          "Open **Invoicing**, then tap the **Checks** tab.",
          "Select the month.",
          "Tap **Run review**.",
          "Read each finding.",
          "Fix each problem in JobTread.",
          "Tap **Check again**.",
        ],
        notes: [
          "**Flagged bills** lists the bills marked Needs review. **Taxable lines** lists the lines the client invoice will not tax.",
          "The review takes about a minute.",
          "The review cross-checks the invoices, the bills behind them, the Drive backup and the mailbox.",
          "**Investigate** has Claude chase each finding and report what it found.",
          "A note that a finding is acceptable stays in this app. JobTread does not see it.",
        ],
      },
      {
        id: "payments",
        q: "How do I pay a Sunset statement?",
        view: "payments",
        href: "/payments",
        keywords: ["sunset", "statement", "tsys", "pay", "payment", "discount"],
        steps: [
          "Open **Sunset Statements**.",
          "Read the **net to pay** on the statement card.",
          "Tap **Copy** for the account and for the statement number.",
          "Tap **Pay at TSYS ↗**.",
          "Pay at the TSYS page.",
          "Tap **Mark paid**.",
        ],
        notes: [
          "The filter opens on **unpaid**.",
          "The card reads the account, the statement number, the total and the discount off the PDF.",
          "Tap **Undo paid** if you marked the wrong statement.",
        ],
      },
      {
        id: "find-bill",
        q: "How do I find a bill?",
        view: "bill-search",
        href: "/bill-search",
        keywords: ["bill search", "invoice number", "2x4", "line item", "history"],
        steps: [
          "Type the vendor, the invoice number, or a word from a line in the search box.",
          "Tap the bill in the results.",
        ],
        notes: [
          "Open **Bill Search** to see every match instead of the first few.",
          "The index holds the years before JobTread as well.",
          "A bill from those years opens its PDF in Drive.",
        ],
      },
    ],
  },

  /* ──────────────────────────────────────────────────────── office and admin */
  {
    id: "office",
    title: "Office and admin",
    blurb: "The roster, the team's notices, access, and the record of what the app did.",
    topics: [
      {
        id: "specs",
        q: "How do I bring in an architect's spec selection list?",
        view: "specs",
        href: "/specs",
        keywords: ["spec", "specification", "selection", "finish schedule", "architect", "links"],
        steps: [
          "Open **Specifications**.",
          "Select the job.",
          "Select the architect's PDF.",
          "Tap **Read PDF**.",
          "Tap a spec to open its product page.",
        ],
        notes: [
          "For a spreadsheet, download it as a PDF first. Its links survive.",
          "Each import is kept. Select an earlier import from the list above the rows.",
          "Tap **PDF** to see the architect's own document, with its links. Tap **App view** to go back.",
          "A row is **Open** while a choice is still to be made. Tap **Mark decided** when it is made.",
          "Reading a long schedule takes about a minute.",
        ],
      },
      {
        id: "specs-to-jobtread",
        q: "How do I send a spec to JobTread?",
        view: "specs",
        href: "/specs",
        keywords: ["specification", "jobtread", "budget line", "approval", "spec"],
        steps: [
          "Open **Specifications** and select the job.",
          "Find the row.",
          "Tap **Save to JobTread**.",
          "If the budget line is wrong, select the correct line.",
          "Tap **Save to JobTread** in the panel.",
        ],
        notes: [
          "The row is added to the line's description, below the estimate note. Nothing above it changes.",
          "The line becomes a Specification that the client must approve.",
          "Save a row again after a revision. Its old entry is replaced, not repeated.",
          "Rows go one at a time. There is no send-all.",
        ],
        warn: ["Check the budget line before you save. The description changes in JobTread at once."],
      },
      {
        id: "time-off-office",
        q: "How do I approve a time-off request?",
        view: "time-off-admin",
        href: "/payroll?section=timeoff",
        keywords: ["time off", "pto", "sick", "approve", "deny", "balance", "accrual"],
        steps: [
          "Open **Payroll**, then tap **Time off**.",
          "Find the request in the queue.",
          "Tap **Approve** or **Deny**.",
        ],
        notes: [
          "**Approve** also posts the time off to JobTread.",
          "**Home** shows how many requests wait.",
          "Balances, accrual, the balance import and policy are on the same page.",
        ],
      },
      {
        id: "employees",
        q: "How do I edit the employee roster?",
        view: "employees",
        href: "/employees",
        keywords: ["roster", "employee", "project database", "jobtread user", "link"],
        steps: [
          "Open **Employees**.",
          "Find the person.",
          "Tap **Edit**.",
          "Change the fields you must change.",
          "Save the row.",
        ],
        notes: [
          "The **JobTread** column offers **Link** when the match is clear.",
          "The app writes only the fields you changed.",
        ],
        warn: ["Check each edit before you save. The roster changes at once, with no undo."],
      },
      {
        id: "view-as-employee",
        q: "How do I see and fix another employee's time?",
        view: "employee-time",
        href: "/employee-time",
        keywords: ["view as", "another employee", "impersonate", "on behalf", "admin", "dan"],
        steps: [
          "Open **Time**.",
          "Tap **View another employee's time**.",
          "Select the person.",
          "Use the **Time clock** and **Timesheets** tabs as they see them.",
          "Tap **Back to my time** when you finish.",
        ],
        notes: [
          "Admin only. The button is not there for other roles.",
          "What you save is filed as that employee and recorded as you.",
          "The **Logged By** column of the Time Entries sheet names you.",
          "Your own PTO and sick balances are hidden while you view someone else.",
          "Closing the page puts the person down. It is not remembered.",
        ],
        warn: [
          "Check the name in the banner before you save. The hours go on that person's timesheet.",
        ],
      },
      {
        id: "time-sync",
        q: "An employee says JobTread has the wrong hours. What do I do?",
        view: "time-sync",
        href: "/payroll?section=sync",
        keywords: [
          "time sync",
          "hours wrong",
          "missing time",
          "not in jobtread",
          "time entry",
          "payroll",
          "clock out failed",
        ],
        steps: [
          "Open **Payroll**, then tap **Sync gaps**.",
          "Find the person and the day in the list.",
          "If the row offers **Retry**, tap it.",
          "If the row offers **Fix in JobTread**, tap it.",
          "Correct the entry on the JobTread page that opens.",
        ],
        notes: [
          "The app saves every logged entry before it contacts JobTread. No record is lost.",
          "**Retry** posts the record to JobTread. The heading over each group says what is wrong.",
          "**Never reached JobTread** is the only group **Retry** can fix.",
          "The full record is the **Time Entries** tab of the Project Database sheet.",
          "An employee sees their own hours as JobTread holds them, on the **Timesheets** tab of **Time**.",
        ],
        warn: [
          "Do not re-post a record JobTread already holds. It makes a second entry and pays the hours twice.",
        ],
      },
      {
        id: "notice",
        q: "How do I tell the whole team something?",
        view: "notices",
        href: "/office",
        keywords: ["notice", "announcement", "banner", "popup", "message the team"],
        steps: [
          "Open **Notices**.",
          "Tap **New notice**.",
          "Write the **Title** and the message.",
          "Select **Banner** or **Popup** in **Show as**.",
          "Select who sees it.",
          "Set the start and the end, or leave both empty.",
          "Save the notice.",
        ],
        notes: [
          "A banner sits under the header. A popup covers the page until the reader closes it.",
          "Each person sees a notice one time. A dismissal follows them to every device.",
          "The **On/Off** switch stops a notice and keeps its read history.",
          "To reach a person again, post a new notice.",
          "To link a page, open it, copy the address from the address bar, and paste it in the message.",
          "Write [Try it](address) to show a word in place of the address.",
          "**Link a page…** under the message adds a link to any page in the menu.",
        ],
        warn: ["Use **Popup** only for something the team must read now."],
      },
      {
        id: "access",
        q: "How do I let a new person sign in?",
        view: "admin",
        href: "/admin/access",
        keywords: ["admin", "access", "allowlist", "add user", "remove user", "role"],
        steps: [
          "Open **Admin Hub** in the menu, then **Access & Roles**.",
          "Type the person's Ascent email address.",
          "Tap **Add**.",
          "Set their role.",
        ],
        notes: [
          "A change takes effect at once.",
          "Founders come from the hosting settings. You cannot remove them.",
          "A role sets the pages a person sees. You can also grant one page to one person.",
        ],
        warn: ["Check the address before you tap **Remove**. There is no confirmation."],
      },
      {
        id: "logs",
        q: "How do I see what the automation did?",
        view: "logs",
        href: "/logs",
        keywords: ["logs", "audit", "error", "sync result", "ingestion"],
        steps: [
          "Open **System Logs**.",
          "Type a word in the search box.",
          "Select a level.",
          "Tap **Search**.",
        ],
        notes: [
          "The feed is newest first, and it only reads.",
          "The search reads the whole log, not the rows on the screen.",
          "Each row carries a time, a level, an action and the detail.",
        ],
      },
      {
        id: "actions",
        q: "How do I run a script job now?",
        view: "actions",
        href: "/email",
        keywords: ["actions", "run", "sync", "script", "schedule", "scan"],
        steps: [
          "For an email scan, open **Bills**, tap **Inbox**, and go to **Scan the mailbox now**.",
          "For a project, vendor or summary sync, open **Tracking Sheets** and go to **Company tools**.",
          "Tap **Run**.",
          "Read the result note.",
        ],
        notes: [
          "**System Logs** records every run.",
          "“Lock busy — nothing ran” means a sync is already running. Wait.",
        ],
        warn: ["Run an action only when you must. Each one acts on production at once."],
      },
      {
        id: "changelog",
        q: "How do I see what changed in the app?",
        view: "changelog",
        href: "/changelog",
        keywords: ["changelog", "release", "what changed", "new", "in flight"],
        steps: ["Open **Changelog**.", "Tap a row to read that session's changes."],
        notes: [
          "The number at the top counts the changes of the last 30 days.",
          "An **in flight** mark means the work is not finished.",
          "The **Next:** line says where that work stopped.",
        ],
      },
      {
        id: "request-change",
        q: "How do I ask for a fix or a new feature?",
        view: "requests",
        href: "/requests",
        keywords: ["request", "feature", "bug", "suggestion", "broken"],
        steps: [
          "Open **Feature Requests**.",
          "Tap **+ Request**.",
          "Write the title.",
          "Write what you expected and what happened.",
          "Tap **Submit**.",
        ],
        notes: [
          "The title is necessary. The detail is not.",
          "Anyone can set a request to open, planned, done or declined.",
        ],
      },
    ],
  },

  /* ───────────────────────────────────────────────────── when it goes wrong */
  {
    id: "trouble",
    title: "If something does not work",
    blurb: "The faults people meet most, and what to do about each one.",
    topics: [
      {
        id: "empty-page",
        q: "The page is empty. What do I do?",
        view: null,
        keywords: ["blank", "empty", "nothing here", "pick a job", "no data"],
        steps: [
          "Read the message on the page.",
          "If it asks for a job, open **Tracking Sheets** and select one.",
          "If the page still shows nothing, refresh it.",
        ],
        notes: [
          "Most financial pages act on one job.",
          "An empty invoicing page also means every approved bill is already invoiced.",
        ],
      },
      {
        id: "permissions",
        q: "The camera or the location does not work. What do I do?",
        view: null,
        keywords: ["camera", "location", "gps", "permission", "denied", "blocked"],
        steps: [
          "Open your browser's settings for this site.",
          "Allow the camera, the location, or both.",
          "Refresh the app.",
        ],
        notes: [
          "**Tools** needs the camera for a scan.",
          "**Miles** needs the location for the start and the end of a trip.",
          "**Tools** and **Time** use the location to guess the nearest job. That use is optional.",
        ],
      },
      {
        id: "sync-busy",
        q: "The sync says “Already running”. What do I do?",
        view: "recode",
        href: "/trackingsheet",
        keywords: ["sync", "already running", "drive", "lock", "15 minutes"],
        steps: ["Wait.", "Read the result in **System Logs**."],
        notes: [
          "One sync runs at a time. A full sync takes about 15 minutes.",
          "The button confirms that the sync started, not that it finished.",
          "More taps start nothing.",
        ],
      },
      {
        id: "preview-mode",
        q: "The app says it did not write to JobTread. Why?",
        view: null,
        keywords: ["writes", "preview", "dry run", "not sent", "banner"],
        notes: [
          "Some deploys turn the JobTread writes off. A banner then says so.",
          "An action shows you what it would do, and sends nothing.",
          "The app still saves your time entries and records. The office can send them later.",
          "Ask an administrator whether writes are on.",
        ],
      },
      {
        id: "wrong-bill",
        q: "A bill is wrong. Where do I fix it?",
        view: null,
        keywords: ["wrong", "fix", "delete", "void", "source of truth", "jobtread"],
        steps: [
          "Fix the bill in JobTread.",
          "Wait for the hourly sync, or tap **Sync to Tracking Sheet**.",
        ],
        notes: [
          "JobTread is the source of truth. The sheets and Drive mirror it.",
          "A re-code, a new date, or a new job in JobTread reaches this app on its own.",
          "Tap **Flag for review** on a bill the app cannot correct.",
        ],
        warn: [
          "Never delete a bill. Ask the office to void it, so the history stays.",
        ],
      },
      {
        id: "side-panel",
        q: "The Chrome side panel will not sign in. What do I do?",
        view: null,
        keywords: ["side panel", "chrome", "extension", "desktop", "jobtread beside"],
        steps: [
          "Tap **Open in a new tab to sign in**.",
          "Sign in in that tab.",
          "Return to the side panel.",
        ],
        notes: [
          "Google sign-in cannot run inside the panel.",
          "The panel then stays signed in.",
          "The panel follows the job you open in JobTread.",
        ],
      },
      {
        id: "still-stuck",
        q: "I am still stuck. Who do I ask?",
        view: null,
        keywords: ["help", "support", "who", "ask", "stuck", "problem"],
        steps: [
          "Open **Feature Requests**.",
          "Write what you did, what you expected, and what happened.",
          "Tap **Submit**.",
        ],
        notes: [
          "Name the page and the job. That is what makes a fault easy to find.",
          "Tell the office at once if the fault stops your work.",
        ],
      },
    ],
  },
];

/** Every topic, flat, in page order. */
export const ALL_TOPICS: HelpTopic[] = HELP.flatMap((s) => s.topics);

/** A topic by id, for a deep link (`/help#clock-in`). */
export function getHelpTopic(id: string): HelpTopic | undefined {
  return ALL_TOPICS.find((t) => t.id === id);
}

/** Can this reader use this topic? A topic with no view is for everyone. */
export function topicVisible(t: HelpTopic, can: (view: string) => boolean): boolean {
  return t.view === null || can(t.view);
}

/**
 * The sections this reader can use, with the topics they cannot dropped, and any
 * section that empties out dropped with them.
 */
export function visibleHelp(can: (view: string) => boolean): HelpSection[] {
  return HELP.map((s) => ({ ...s, topics: s.topics.filter((t) => topicVisible(t, can)) })).filter(
    (s) => s.topics.length > 0,
  );
}

/** The words a search matches against — everything the topic says. */
function haystack(t: HelpTopic): string {
  return [t.q, ...(t.keywords ?? []), ...(t.steps ?? []), ...(t.notes ?? []), ...(t.warn ?? [])]
    .join(" ")
    .toLowerCase()
    // A search for "clock in" must not miss "Tap **Clock in**".
    .replace(/\*\*/g, "");
}

/**
 * Search the topics. Used by the header's global search, so it is deliberately
 * cheap: a substring test over strings that ship with the bundle.
 *
 * A hit on the QUESTION ranks above a hit in the body — "How do I clock in?"
 * is the answer to "clock in", and a step that mentions the clock is not.
 */
export function searchHelp(
  query: string,
  can: (view: string) => boolean,
  limit = 4,
): HelpTopic[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits = ALL_TOPICS.filter((t) => topicVisible(t, can) && haystack(t).includes(q));
  const asked = (t: HelpTopic) => (t.q.toLowerCase().includes(q) ? 0 : 1);
  return hits.sort((a, b) => asked(a) - asked(b)).slice(0, limit);
}
