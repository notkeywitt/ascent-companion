/**
 * THE RULE: whose time may this request touch?
 *
 *   Your own JobTread user            → always allowed.
 *   Someone else's, ADMIN or OFFICE   → allowed, and marked `acting`. Reads
 *                                        and writes alike (owner, 2026-10-18):
 *                                        the office fixes crew time too.
 *   Someone else's, and you are not   → refused, 403.
 *
 * NO OWN USER: a person whose login resolves to NO JobTread user (no roster
 * link, and no JobTread membership under their email — see actingAs.ts) has
 * nothing to compare a requested id against. That used to accept any org user
 * from them as "self", which let anyone unlinked log time as anyone. Now it
 * fails closed: admin and office still act (marked `acting`, roster-checked);
 * everyone else is refused until an admin links them on the Employees page.
 *
 * Its own module, with NO imports, because `actingAs.ts` around it reads the
 * session and the JobTread roster — and the rule has to be testable without
 * either. `lib/actingAs.ts` is what applies it to a real request.
 */

/**
 * The decision, with no I/O — given who is asking and what they asked for.
 *
 * Split out from `resolveTimeIdentity` so the rule above is unit-testable
 * without a session, a database or JobTread. `ownJtUserId` is "" for a person
 * whose roster link names no JobTread user.
 */
export function decideTimeSubject(args: {
  requested: string;
  ownJtUserId: string;
  role: string;
}): { subject: string; acting: boolean } | { error: string; status: number; unlinked?: true } {
  const requested = (args.requested ?? "").trim();
  const own = (args.ownJtUserId ?? "").trim();
  const subject = requested || own;
  const office = args.role === "admin" || args.role === "office";

  // Unlinked and not office: refused first, whatever was (or wasn't) asked for.
  // `unlinked` lets a READ answer "not linked yet" instead of an error.
  if (!own && !office) {
    return {
      error: "Your login isn't linked to a JobTread user yet. Ask an admin to link you on the Employees page.",
      status: 403,
      unlinked: true,
    };
  }
  if (!subject) {
    return { error: "No JobTread user — pick who you are in JobTread first.", status: 400 };
  }
  if (subject === own) return { subject, acting: false };

  if (!office) return { error: "You can only log and edit your own time.", status: 403 };
  return { subject, acting: true };
}

/**
 * The employee name on a Time Entries log row. The server's answer wins: the
 * resolved identity's name, then the session's name, then its email. The
 * phone's own `employee` field is used only for admin and office, and only when
 * the server has no name — anyone else could type any name into it.
 */
export function logName(
  identity: { name: string; role: string },
  clientName: unknown,
  sessionName: unknown,
  email: string,
): string {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const office = identity.role === "admin" || identity.role === "office";
  return s(identity.name) || (office ? s(clientName) : "") || s(sessionName) || s(email);
}
