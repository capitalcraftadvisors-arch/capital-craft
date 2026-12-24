// Loan chat roles: the e-bill name tick (_bill_holder) and the person key lists.
// Made-up names only.

import { describe, expect, it } from "vitest";
import type { Form } from "@/components/chat/types";
import { APPLICANT_KEYS, COAPP_KEYS, billName, decide, dropBillHolder, finalDecision, firstDecision, ownerCheck } from "./roles";

// Ages that stay inside / outside 21..60 for years to come.
const ADULT = "01/01/1985";
const OLD = "01/01/1950";

// Person 1 (Ram Kumar, earning) with a bill in another name.
const p1: Form = {
  ebill_name: "Mrs. Sita Devi W/O Ram Kumar", ebill_path: "applications/x/ebill.jpg",
  aadhaar_name: "Ram Kumar", aadhaar_dob: ADULT, applicant_earning: "true",
  borrower_pan: "ABCDE1234F", _pan_name: "RAM KUMAR", borrower_pan_path: "applications/x/pan.jpg", pan_signed: "true",
};
// Person 2 asked for as the bill owner, read as a different name (a wrong reading).
const p2: Form = {
  _p2_role: "owner",
  coapp_aadhaar_name: "Geeta Sharma", coapp_aadhaar_dob: ADULT, coapp_earning: "true",
  coapp_pan: "PQRSX6789K", _coapp_pan_name: "GEETA SHARMA", coapp_pan_path: "applications/x/coapp-pan.jpg", coapp_aadhaar_front_path: "applications/x/a.jpg",
  coapp_pan_signed: "false",
};

describe("loan chat roles · the e-bill name tick", () => {
  it("person 1 is the bill owner once ticked for them", () => {
    expect(decide(p1, false).kind).toBe("need_p2");
    expect(decide({ ...p1, _bill_holder: "p1", ebill_name_confirmed: "true" }, false).kind).toBe("single");
    const s = firstDecision({ ...p1, _bill_holder: "p1", ebill_name_confirmed: "true" });
    expect(s.goto).toBe("coapp_relation");
    expect(s.form.borrower_name).toBe("Ram Kumar");
  });

  it("person 2 ticked as the bill owner passes the owner check and the final decision", () => {
    const f = { ...p1, ...p2 };
    expect(ownerCheck(f).goto).toBe("p2_docs"); // no tick: not the bill owner
    const g = { ...f, _bill_holder: "p2", ebill_name_confirmed: "true" };
    expect(ownerCheck(g)).toEqual({ form: g });
    const d = finalDecision(g);
    expect(d.goto).toBeUndefined();
    expect(d.form._has_coapp).toBe("1");
    expect(d.form.coapp_name).toBe("Geeta Sharma");
    expect(d.form._bill_holder).toBe("p2");
    expect(d.form.ebill_name_confirmed).toBe("true");
  });

  it("the tick moves with its person when the roles swap", () => {
    // Person 1 owns the bill (ticked) but is over 60: person 2 applies, person 1 is the co-applicant.
    const f = { ...p1, aadhaar_dob: OLD, _bill_holder: "p1", ebill_name_confirmed: "true", ...p2, _p2_role: "applicant" };
    const d = finalDecision(f);
    expect(d.form.borrower_name).toBe("Geeta Sharma");
    expect(d.form.coapp_name).toBe("Ram Kumar");
    expect(d.form._bill_holder).toBe("p2");
    expect(d.form.ebill_name_confirmed).toBe("true");
    // The PAN signed flags swap with their PANs.
    expect(d.form.pan_signed).toBe("false");
    expect(d.form.coapp_pan_signed).toBe("true");
  });

  it("dropBillHolder clears the tick only for that person", () => {
    const f = { ...p1, _bill_holder: "p2", ebill_name_confirmed: "true" };
    expect(dropBillHolder(f, "p1")).toBe(f);
    expect(dropBillHolder(f, "p2")).toMatchObject({ _bill_holder: "", ebill_name_confirmed: "" });
    // A tick from an edit (no holder in this browser) stays.
    const e = { ...p1, ebill_name_confirmed: "true" };
    expect(dropBillHolder(e, "p1").ebill_name_confirmed).toBe("true");
  });

  it("billName drops the title and the relation part", () => {
    expect(billName({ ebill_name: "MRS.SITA DEVI W/O RAM" })).toBe("SITA DEVI");
    expect(billName({ ebill_name: "Smt. Sita Devi w/o Ram Kumar" })).toBe("Sita Devi");
    expect(billName({ ebill_name: "" })).toBe("the bill owner");
  });

  it("the person key lists stay index-aligned", () => {
    expect(APPLICANT_KEYS.length).toBe(COAPP_KEYS.length);
    expect(COAPP_KEYS[APPLICANT_KEYS.indexOf("pan_signed")]).toBe("coapp_pan_signed");
    expect(COAPP_KEYS[APPLICANT_KEYS.indexOf("borrower_pan")]).toBe("coapp_pan");
  });
});
