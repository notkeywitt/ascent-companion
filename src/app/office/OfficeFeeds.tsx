"use client";

import { FindingsInbox } from "@/components/FindingsInbox";
import { NoticesAdmin } from "@/components/NoticesAdmin";
import { useAccess } from "@/components/AccessProvider";
import { ListCard, ListRow, SectionHeading } from "@/components/ui";
import { WORKSPACES } from "@/lib/workspaces";
import { MobileSection } from "./MobileSection";

/** The Office workspace's other pages — the menu box lists these. */
const OFFICE_LINKS = WORKSPACES.find((w) => w.id === "office")!.tabs.filter((t) => t.href !== "/office");

/**
 * The Office dashboard's first column: a menu of links to the Office pages,
 * then the warnings inbox, and the notices authoring panel (they were
 * /attention and /notices). Each keeps its own view gate, so a person with one
 * view still sees only that one. A link shows only to someone who holds its view.
 */
export function OfficeFeeds() {
  const { can } = useAccess();
  const links = OFFICE_LINKS.filter((t) => can(t.view));
  return (
    <>
      <div className="contents min-w-0 lg:block">
        {links.length > 0 && (
          <section className="mb-6 min-w-0">
            <SectionHeading>Menu</SectionHeading>
            <ListCard>
              {links.map((t) => (
                <ListRow key={t.href} href={t.href} label={t.label} desc={t.desc} />
              ))}
            </ListCard>
          </section>
        )}
        {can("attention") && (
          <MobileSection id="attention" title="Needs attention">
            <FindingsInbox />
          </MobileSection>
        )}
      </div>
      {can("notices") && (
        <MobileSection id="notices" title="Notices">
          <NoticesAdmin />
        </MobileSection>
      )}
    </>
  );
}
