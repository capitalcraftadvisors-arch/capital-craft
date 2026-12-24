import { describe, expect, it } from "vitest";
import { decideRoles, isBillOwner, type PersonFacts } from "../loan-roles";

// The applicant / co-applicant decision with the shared name matcher (pointer 4,
// 23/12/2026). Made-up names; "today" fixed so the ages hold.
const today = new Date(2026, 11, 23);
const person = (name: string, dob = "15/06/1985", earning = true, panName?: string): PersonFacts => ({
  aadhaarName: name, panName: panName ?? name, aadhaarDob: dob, earning,
});

describe("isBillOwner", () => {
  it("matches the bill by the Aadhaar OR the PAN name", () => {
    expect(isBillOwner({ aadhaarName: "Sunita Kumari", panName: "Sita Devi" }, "Mrs. Sita Devi W/O Ram")).toBe(true);
    expect(isBillOwner({ aadhaarName: "Sita Devi", panName: "S Devi" }, "SMT.SITADEVI W/O RAM")).toBe(true);
    expect(isBillOwner({ aadhaarName: "Gita Sharma", panName: "Gita Sharma" }, "Sita Devi")).toBe(false);
  });

  it("is null for an unreadable bill name, true when neither ID name is readable", () => {
    expect(isBillOwner({ aadhaarName: "Sita Devi" }, "Mr.")).toBeNull();
    expect(isBillOwner({ aadhaarName: "", panName: null }, "Sita Devi")).toBe(true);
    // An unreadable Aadhaar name never makes a different PAN name match.
    expect(isBillOwner({ aadhaarName: "", panName: "Ram Kumar" }, "Sita Devi W/O Ram")).toBe(false);
  });

  it("never takes the husband named after W/O for the bill owner", () => {
    expect(isBillOwner(person("Ram"), "Sita Devi W/O Ram")).toBe(false);
    expect(isBillOwner(person("Ram Kumar"), "SITA DEVI W/0 RAM KUMAR")).toBe(false);
  });
});

describe("decideRoles", () => {
  it("asks for the bill owner when person 1 is her husband", () => {
    expect(decideRoles({ ebillName: "Sita Devi W/O Ram", p1: person("Ram"), today }))
      .toEqual({ kind: "need_p2", p2Role: "owner", reason: "bill_other_name" });
  });

  it("takes the bill owner's documents read with a title and a W/O part", () => {
    expect(decideRoles({ ebillName: "MRS.SITA DEVI W/O RAM", p1: person("Ram"), p2: person("Sita Devi"), today }))
      .toEqual({ kind: "pair", applicant: "p1", coapp: "p2", reason: "bill_other_name" });
  });

  it("p2IsOwner (the e-bill tick) overrides a name read wrong", () => {
    const input = { ebillName: "Sita Devi W/O Ram", p1: person("Ram"), p2: person("Gita Sharma"), today };
    expect(decideRoles(input)).toEqual({ kind: "p2_not_owner" });
    expect(decideRoles({ ...input, p2IsOwner: true })).toEqual({ kind: "pair", applicant: "p1", coapp: "p2", reason: "bill_other_name" });
    expect(decideRoles({ ...input, p2IsOwner: false })).toEqual({ kind: "p2_not_owner" });
  });

  it("p1IsOwner (the chat's answer or the tick) makes person 1 the owner", () => {
    expect(decideRoles({ ebillName: "Sita Devi", p1: person("Gita Sharma"), p1IsOwner: true, today }))
      .toEqual({ kind: "single", applicant: "p1", dropP1: false });
  });

  it("keeps the single and pair paths", () => {
    expect(decideRoles({ ebillName: "Smt. Sita Devi", p1: person("Sita Devi"), today }))
      .toEqual({ kind: "single", applicant: "p1", dropP1: false });
    // The owner is over 60: she is the co-applicant beside an eligible applicant.
    const owner = person("Sita Devi", "01/01/1950");
    expect(decideRoles({ ebillName: "Sita Devi", p1: owner, today }))
      .toEqual({ kind: "need_p2", p2Role: "applicant", reason: "owner_over_60" });
    expect(decideRoles({ ebillName: "Sita Devi", p1: owner, p2: person("Ram Kumar"), today }))
      .toEqual({ kind: "pair", applicant: "p2", coapp: "p1", reason: "owner_over_60" });
    // Person 1 can't apply and isn't the owner; the eligible owner applies alone.
    expect(decideRoles({ ebillName: "Sita Devi", p1: person("Ram Kumar", "15/06/1985", false), p2: person("Sita Devi"), today }))
      .toEqual({ kind: "single", applicant: "p2", dropP1: true });
    expect(decideRoles({ ebillName: "Mr.", p1: person("Ram Kumar"), today })).toEqual({ kind: "ask_owner" });
  });
});
