/* The navigation icons, shared by the bottom bar, the rail and the phone menu.
   Flat 2px line icons on a 24x24 grid, painted in currentColor. */

export const IconBase = ({ children }: { children: React.ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-[19px] w-[19px] shrink-0"
    aria-hidden
  >
    {children}
  </svg>
);

/** A house — Jobs (the rail entry and the Jobs page). */
export const HomeIcon = () => (
  <IconBase>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
  </IconBase>
);
export const BanknoteIcon = () => (
  <IconBase>
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6 12h.01M18 12h.01" />
  </IconBase>
);
export const ClockIcon = () => (
  <IconBase>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </IconBase>
);
export const RouteIcon = () => (
  <IconBase>
    <circle cx="6" cy="19" r="3" />
    <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
    <circle cx="18" cy="5" r="3" />
  </IconBase>
);
export const WrenchIcon = () => (
  <IconBase>
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  </IconBase>
);
export const ComputerIcon = () => (
  <IconBase>
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M8 21h8M12 17v4" />
  </IconBase>
);
export const InboxIcon = () => (
  <IconBase>
    <path d="M3 13h5l1.5 3h5L16 13h5" />
    <path d="M5.5 5h13L21 13v6H3v-6z" />
  </IconBase>
);
export const BriefcaseIcon = () => (
  <IconBase>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" />
  </IconBase>
);
export const CalendarIcon = () => (
  <IconBase>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </IconBase>
);
export const BadgeIcon = () => (
  <IconBase>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <circle cx="12" cy="10" r="3" />
    <path d="M8 17a4 4 0 0 1 8 0" />
  </IconBase>
);
export const UserIcon = () => (
  <IconBase>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </IconBase>
);
export const SearchIcon = () => (
  <IconBase>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </IconBase>
);
/** The Ascent mark: the notched double peak, drawn as a line. Home. */
export const MountainIcon = () => (
  <IconBase>
    <path d="M3 18 8.7 7.6l1.8.9L14.1 6 21 18z" />
  </IconBase>
);
export const ToolCalendarIcon = () => (
  <IconBase>
    <path d="M20 12V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h6M8 2v4M16 2v4M4 10h16" />
    <path d="m21.7 16.3-3.1 3.1a1.4 1.4 0 0 1-2-2l3.1-3.1a3 3 0 0 0-3.5 3.5l-3 3a1.4 1.4 0 0 0 2 2l3-3" />
  </IconBase>
);
export const ShieldIcon = () => (
  <IconBase>
    <path d="M12 3 4 6v6c0 4.5 3.4 8.1 8 9 4.6-.9 8-4.5 8-9V6z" />
  </IconBase>
);
/** A painter's palette — Look & Text (the Admin directory). */
export const PaletteIcon = () => (
  <IconBase>
    <path d="M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3c2.6 0 4.7-2.1 4.7-4.7C22 5.9 17.5 3 12 3z" />
    <path d="M7.5 11h.01M10 7h.01M14.5 7h.01M17 10.5h.01" />
  </IconBase>
);
/** A pinned page, which has no icon of its own. */
/** KLOI — play triangle, or pause bars while it plays. */
export const RadioIcon = ({ playing }: { playing: boolean }) => (
  <IconBase>{playing ? <path d="M9 5v14M15 5v14" /> : <path d="M7 5l12 7-12 7z" />}</IconBase>
);
/** LopezRocks — the island's rocks. */
export const RocksIcon = () => (
  <IconBase>
    <path d="M3 20 9 10l4 6 3-4 5 8z" />
  </IconBase>
);
/** Boids — a small flock of arrowheads. */
export const BoidsIcon = () => (
  <IconBase>
    <path d="M4 8l5 2-5 2zM12 4l5 2-5 2zM13 14l6 2.5-6 2.5z" />
  </IconBase>
);
export const PinIcon = () => (
  <IconBase>
    <path d="M12 17v5M8 3h8l-1 6 3 3v2H6v-2l3-3z" />
  </IconBase>
);
export const ClipboardIcon = () => (
  <IconBase>
    <rect x="8" y="3" width="8" height="4" rx="1" />
    <path d="M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3" />
    <path d="M9 12h6M9 16h4" />
  </IconBase>
);

export const CheckIcon = () => (
  <IconBase>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="m8 12 3 3 5-6" />
  </IconBase>
);
export const DocumentIcon = () => (
  <IconBase>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h6" />
  </IconBase>
);
export const UserPlusIcon = () => (
  <IconBase>
    <circle cx="9" cy="8" r="4" />
    <path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6" />
  </IconBase>
);
export const PayrollIcon = () => (
  <IconBase>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M14.5 9.5h-3.25a1.75 1.75 0 0 0 0 3.5h1.5a1.75 1.75 0 0 1 0 3.5H9.5M12 8v1.5M12 16.5V18" />
  </IconBase>
);
export const MessageIcon = () => (
  <IconBase>
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </IconBase>
);
export const MapPinIcon = () => (
  <IconBase>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </IconBase>
);
export const RoadmapIcon = () => (
  <IconBase>
    <path d="M4 20V4" />
    <path d="M4 5h13l-2.5 3.5L17 12H4" />
  </IconBase>
);
export const MailIcon = () => (
  <IconBase>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </IconBase>
);
export const SafetyIcon = () => (
  <IconBase>
    <path d="M4 15a8 8 0 0 1 16 0M2 15h20v3H2zM12 7V4M9 15V9.5M15 15V9.5" />
  </IconBase>
);
/** A claw hammer — the Jobs page. */
export const HammerIcon = () => (
  <IconBase>
    <path d="m15 12-8.373 8.373a1 1 0 1 1-3-3L12 9" />
    <path d="m18 15 4-4" />
    <path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172V7l-1.26-1.26a6 6 0 0 0-4.202-1.756L9 4l.92.82A6.18 6.18 0 0 1 12 9.42V11l2 2h2.172a2 2 0 0 1 1.414.586L19.5 15.5" />
  </IconBase>
);

/** A half-built house: roof and studs on the left, finished wall on the right. */
export const HalfHouseIcon = () => (
  <IconBase>
    <path d="M3 11 12 3l9 8M5 10v11h14V10" />
    <path d="M12 3v18M5 14h7M5 18h7M8 10v11" />
  </IconBase>
);

/** A storefront — the Vendors page. */
export const StoreIcon = () => (
  <IconBase>
    <path d="M3 9l1.5-5h15L21 9M3 9h18M3 9v0a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v8h14v-8M10 20v-5h4v5" />
  </IconBase>
);

/** A hard hat — the Labor page, apart from the Time clock. */
export const HardHatIcon = () => (
  <IconBase>
    <path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 6v6M8.5 8.5 9 12M15.5 8.5 15 12" />
  </IconBase>
);

/** A slot's icon, by its key (a workspace id, a view id, or "today"). */
export const ICONS: Record<string, () => React.ReactNode> = {
  today: MountainIcon,
  "jobs-hub": HomeIcon,
  close: BanknoteIcon,
  costing: ClipboardIcon,
  incoming: InboxIcon,
  office: ComputerIcon,
  mywork: BriefcaseIcon,
  clients: HomeIcon,
  people: BadgeIcon,
  employees: UserIcon,
  search: SearchIcon,
  admin: ShieldIcon,
  time: ClockIcon,
  "employee-time": ClockIcon,
  mileage: RouteIcon,
  tools: WrenchIcon,
  "tool-schedule": ToolCalendarIcon,
  requisitions: ClipboardIcon,
  "job-board": HalfHouseIcon,
  vendors: StoreIcon,
  "time-off": CalendarIcon,
  "time-sync": PayrollIcon,
  labor: HardHatIcon,
  "invoice-review": CheckIcon,
  "invoicing-summary": DocumentIcon,
  bookkeeper: DocumentIcon,
  "new-hires": UserPlusIcon,
  "labor-rates": PayrollIcon,
  "safety-meeting": SafetyIcon,
  bills: InboxIcon,
  "bills-hub": InboxIcon,
  email: MailIcon,
  "bill-search": SearchIcon,
  leads: UserPlusIcon,
  requests: MessageIcon,
  roadmap: RoadmapIcon,
  chat: MessageIcon,
  lopezrocks: MapPinIcon,
};
