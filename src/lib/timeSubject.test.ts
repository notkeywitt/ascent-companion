import { describe, expect, it } from "vitest";

import { decideTimeSubject, logName } from "./timeSubject";

/**
 * WHOSE TIME A REQUEST MAY TOUCH. This is the whole of the rule that lets an
 * admin open Dan's timesheet and stops everyone else doing the same — so it is
 * tested as a rule, not as a route.
 *
 * The case that matters most is the middle one. Before this existed, `userId`
 * went from the request body straight to `createTimeEntry`, so any signed-in
 * employee could log hours against any colleague by changing one field. The
 * unlinked-person exception is why it was ever loose, and it is kept on purpose.
 */

const DAN = "22_dan";
const ME = "22_me";

describe("decideTimeSubject", () => {
  it("lets anyone act as themselves", () => {
    expect(decideTimeSubject({ requested: ME, ownJtUserId: ME, role: "field" })).toEqual({
      subject: ME,
      acting: false,
    });
  });

  it("defaults to your own JobTread user when none is asked for", () => {
    expect(decideTimeSubject({ requested: "", ownJtUserId: ME, role: "field" })).toEqual({
      subject: ME,
      acting: false,
    });
  });

  it("REFUSES a linked field, lead or unknown role asking for someone else", () => {
    // The hole this closes: a field phone posting { userId: "<Dan>" }.
    for (const role of ["field", "lead", ""]) {
      expect(decideTimeSubject({ requested: DAN, ownJtUserId: ME, role })).toEqual({
        error: "You can only log and edit your own time.",
        status: 403,
      });
    }
  });

  it("lets an admin or the office act as someone else, and marks it", () => {
    for (const role of ["admin", "office"]) {
      expect(decideTimeSubject({ requested: DAN, ownJtUserId: ME, role })).toEqual({
        subject: DAN,
        acting: true,
      });
    }
  });

  it("does not mark an admin acting as themselves", () => {
    // Otherwise every admin's own clock-in would journal as an impersonation.
    expect(decideTimeSubject({ requested: ME, ownJtUserId: ME, role: "admin" })).toEqual({
      subject: ME,
      acting: false,
    });
  });

  it("refuses an UNLINKED non-office person with 403, whether or not they name anyone", () => {
    // No own user means nothing to compare against, so a requested id is NOT
    // taken as self: that let anyone unlinked log time as anyone (fail closed).
    // Checked FIRST, so a blank pick is 403 too, not 400 "pick who you are".
    for (const role of ["field", "lead", ""]) {
      for (const requested of [DAN, "", "  "]) {
        expect(decideTimeSubject({ requested, ownJtUserId: "", role })).toMatchObject({
          status: 403,
          unlinked: true,
        });
      }
    }
  });

  it("lets an UNLINKED admin or office act for someone, marked acting", () => {
    for (const role of ["admin", "office"]) {
      expect(decideTimeSubject({ requested: DAN, ownJtUserId: "", role })).toEqual({ subject: DAN, acting: true });
    }
  });

  it("asks an unlinked admin or office with no pick to say who they are", () => {
    for (const role of ["admin", "office"]) {
      expect(decideTimeSubject({ requested: "", ownJtUserId: "", role })).toMatchObject({ status: 400 });
    }
  });

  it("ignores whitespace on both sides", () => {
    expect(decideTimeSubject({ requested: `  ${ME}  `, ownJtUserId: ME, role: "field" })).toEqual({
      subject: ME,
      acting: false,
    });
    expect(decideTimeSubject({ requested: "   ", ownJtUserId: ME, role: "field" })).toEqual({
      subject: ME,
      acting: false,
    });
  });
});

describe("logName", () => {
  it("never takes the phone's name from field or lead", () => {
    for (const role of ["field", "lead", ""]) {
      expect(logName({ name: "Me", role }, "Dan", "Session", "me@x")).toBe("Me");
      expect(logName({ name: "", role }, "Dan", "Session", "me@x")).toBe("Session");
      expect(logName({ name: "", role }, "Dan", "", "me@x")).toBe("me@x");
    }
  });

  it("lets admin and office fill a missing name from the phone, after the server's", () => {
    for (const role of ["admin", "office"]) {
      expect(logName({ name: "Me", role }, "Dan", "Session", "me@x")).toBe("Me");
      expect(logName({ name: "", role }, "Dan", "Session", "me@x")).toBe("Dan");
    }
  });
});
