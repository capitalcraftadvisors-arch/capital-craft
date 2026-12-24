import { describe, expect, it } from "vitest";
import { loanChecks } from "../loan-verification";

// The loan Checks panel: the e-bill owner (with the e-bill name tick) and the PAN
// signature rows (pointers 1, 4 and 4b, 23/12/2026; 0166). Made-up names.
const opts = { approved: false, decided: false, duplicates: null };
const row = (l: Record<string, unknown>, key: string) => loanChecks(l, [], opts).find((c) => c.key === key);

describe("Electricity bill owner", () => {
  it("passes a bill printed with a title and a W/O part", () => {
    expect(row({ ebill_name: "MRS.SITA DEVI W/O RAM", aadhaar_name: "Sita Devi" }, "bill")).toMatchObject({ status: "pass", value: "Applicant" });
    // By the PAN name when the Aadhaar name differs.
    expect(row({ ebill_name: "Sita Devi", aadhaar_name: "Sunita", borrower_name: "Sita Devi" }, "bill")).toMatchObject({ status: "pass" });
  });

  it("a mismatch with no co-applicant fails, unless it was ticked in a chat", () => {
    const l = { ebill_name: "Sita Devi W/O Ram", aadhaar_name: "Ram", bill_on_applicant_name: true };
    expect(row(l, "bill")).toMatchObject({ status: "fail", value: "No co-applicant" });
    expect(row({ ...l, ebill_name_confirmed: true, created_by: "epc" }, "bill")).toMatchObject({ status: "partial", value: "Confirmed by EPC" });
    expect(row({ ...l, ebill_name_confirmed: true, created_by: "admin" }, "bill")).toMatchObject({ status: "partial", value: "Confirmed by team" });
    expect(row({ ...l, ebill_name_confirmed: false, created_by: "epc" }, "bill")).toMatchObject({ status: "fail", value: "No co-applicant" });
    // Who ticked, when saved (0166 ebill_name_confirmed_by), over who made the loan.
    expect(row({ ...l, ebill_name_confirmed: true, ebill_name_confirmed_by: "team", created_by: "epc" }, "bill")).toMatchObject({ value: "Confirmed by team" });
    expect(row({ ...l, ebill_name_confirmed: true, ebill_name_confirmed_by: "epc", created_by: "admin" }, "bill")).toMatchObject({ value: "Confirmed by EPC" });
  });

  it("a co-applicant whose name differs shows who confirmed it", () => {
    const l = { ebill_name: "Sita Devi", aadhaar_name: "Ram Kumar", bill_on_applicant_name: false, coapp_aadhaar_name: "Gita Sharma" };
    expect(row(l, "bill")).toMatchObject({ status: "partial", value: "Name differs" });
    expect(row({ ...l, ebill_name_confirmed: true, created_by: "epc" }, "bill")).toMatchObject({ status: "partial", value: "Confirmed by EPC" });
    expect(row({ ...l, coapp_aadhaar_name: "Smt Seeta Devi" }, "bill")).toMatchObject({ status: "pass", value: "Co-applicant" });
  });
});

describe("PAN signed", () => {
  it("fails for an unsigned PAN, naming whose", () => {
    expect(row({ pan_signed: false }, "pan_signed")).toMatchObject({ label: "PAN signed", status: "fail", value: "Applicant not signed" });
    expect(row({ pan_signed: true, coapp_pan_signed: false, bill_on_applicant_name: false }, "pan_signed"))
      .toMatchObject({ status: "fail", value: "Co-applicant not signed" });
    expect(row({ pan_signed: false, coapp_pan_signed: false, bill_on_applicant_name: false }, "pan_signed"))
      .toMatchObject({ status: "fail", value: "Applicant, co-applicant not signed" });
  });

  it("passes when every PAN on file was read signed", () => {
    expect(row({ pan_signed: true }, "pan_signed")).toMatchObject({ status: "pass", value: "" });
    expect(row({ pan_signed: true, bill_on_applicant_name: true, coapp_pan_signed: false }, "pan_signed")).toMatchObject({ status: "pass" });
    expect(row({ pan_signed: true, coapp_pan_signed: true, bill_on_applicant_name: false }, "pan_signed")).toMatchObject({ status: "pass" });
  });

  it("is not checked when a read is missing or couldn't tell", () => {
    expect(row({}, "pan_signed")).toMatchObject({ status: "na", value: "Not checked" });
    expect(row({ pan_signed: null }, "pan_signed")).toMatchObject({ status: "na" });
    expect(row({ pan_signed: true, coapp_pan_signed: null, bill_on_applicant_name: false }, "pan_signed")).toMatchObject({ status: "na" });
  });

  it("comes right after the bill owner", () => {
    const keys = loanChecks({}, [], opts).map((c) => c.key);
    expect(keys.indexOf("pan_signed")).toBe(keys.indexOf("bill") + 1);
  });
});
