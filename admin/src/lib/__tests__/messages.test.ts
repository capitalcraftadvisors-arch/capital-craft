import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DOC_TAGS, EDIT_GRANT_COLUMNS, editGrantColumns } from "../messages";

// What a Partner Portal edit re-submit may write for each granted row (edit_allow, 0085).

// The edit-table keys (components/EditTable editGroups) + the edit script's extra keys.
const EDIT_TABLE_KEYS = [
  "aadhaar_front", "aadhaar_back", "pan", "ebill", "rooftop", "selfie", "bank", "extra_bills", "extra_rooftops", "other_docs",
  "coapp_aadhaar_front", "coapp_aadhaar_back", "coapp_pan", "coapp_mobile", "coapp_email",
  "borrower_email", "install_pincode", "system_type", "plant_use_type", "connection_category",
  "quotation", "loan_amount", "loan_config", "lead_owner_name", "lead_owner_phone",
  "aadhaar_mobile", "marital_status", "work", "home", "brands",
];

describe("EDIT_GRANT_COLUMNS", () => {
  it("has an entry for every key the team can grant", () => {
    for (const k of [...EDIT_TABLE_KEYS, ...DOC_TAGS.map((t) => t.value)]) {
      expect(EDIT_GRANT_COLUMNS[k], k).toBeDefined();
    }
  });

  it("opens both Aadhaar sides together", () => {
    expect(EDIT_GRANT_COLUMNS.aadhaar_front).toEqual(EDIT_GRANT_COLUMNS.aadhaar);
    expect(EDIT_GRANT_COLUMNS.aadhaar_back).toEqual(EDIT_GRANT_COLUMNS.aadhaar);
    expect(EDIT_GRANT_COLUMNS.coapp_aadhaar_front).toEqual(EDIT_GRANT_COLUMNS.coapp_aadhaar);
  });

  it("never opens consent, ROI, state subsidy or the applicant's name / mobile", () => {
    const all = editGrantColumns(Object.keys(EDIT_GRANT_COLUMNS));
    for (const c of ["consent_at", "consent_ip", "consent_policies", "roi_percent", "state_subsidy", "borrower_name", "borrower_mobile"]) {
      expect(all.has(c), c).toBe(false);
    }
  });

  it("opens the Credit Fair details by row (same lists as the 0157 grant_map)", () => {
    expect(EDIT_GRANT_COLUMNS.aadhaar_mobile).toEqual(["mobile_aadhaar_linked", "aadhaar_linked_mobile"]);
    expect(EDIT_GRANT_COLUMNS.marital_status).toEqual(["marital_status", "coapp_marital_status"]);
    expect(EDIT_GRANT_COLUMNS.work).toEqual([
      "employment_type", "profession", "profession_other", "organization_name", "monthly_income",
      "coapp_employment_type", "coapp_organization_name", "coapp_monthly_income",
    ]);
    expect(EDIT_GRANT_COLUMNS.home).toEqual(["install_address_status", "lives_at_install", "home_address_status"]);
    expect(EDIT_GRANT_COLUMNS.bank).toContain("bank_branch");
    expect(EDIT_GRANT_COLUMNS.brands).toEqual(["panel_brand", "inverter_brand"]);
    // Read from the quotation, so a new quotation opens them too.
    expect(EDIT_GRANT_COLUMNS.quotation).toEqual(expect.arrayContaining(["panel_brand", "inverter_brand"]));
  });

  it("opens the PAN signed flags with their PAN and the e-bill name tick with the IDs and the bill (0166)", () => {
    expect(EDIT_GRANT_COLUMNS.pan).toContain("pan_signed");
    expect(EDIT_GRANT_COLUMNS.coapp_pan).toContain("coapp_pan_signed");
    expect(EDIT_GRANT_COLUMNS.pan).not.toContain("coapp_pan_signed");
    expect(EDIT_GRANT_COLUMNS.coapp_pan).not.toContain("pan_signed");
    for (const k of ["ebill", "aadhaar", "aadhaar_front", "aadhaar_back", "pan", "coapp_aadhaar", "coapp_aadhaar_front", "coapp_pan"]) {
      expect(EDIT_GRANT_COLUMNS[k], k).toContain("ebill_name_confirmed");
      expect(EDIT_GRANT_COLUMNS[k], k).toContain("ebill_name_confirmed_by");
    }
  });

  it("labels the bank document as the Partner Portal asks for it", () => {
    expect(DOC_TAGS.find((t) => t.value === "bank")?.label).toBe("Bank statement / cheque / passbook photo");
  });

  it("opens exactly the columns of the 0157 grant_map (the database's own lists)", () => {
    const sql = readFileSync(fileURLToPath(new URL("../../../../backend/supabase/migrations/0157_epc_loan_column_guard.sql", import.meta.url)), "utf8");
    const grantMap = JSON.parse(/grant_map constant jsonb := '([\s\S]*?)';/.exec(sql)![1]) as Record<string, string[]>;
    // The database drops _front / _back from a key; a key that opens no column isn't listed there.
    for (const [k, cols] of Object.entries(EDIT_GRANT_COLUMNS)) {
      expect([...(grantMap[k.replace(/_(front|back)$/, "")] ?? [])].sort(), k).toEqual([...cols].sort());
    }
    for (const k of Object.keys(grantMap)) expect(EDIT_GRANT_COLUMNS[k], k).toBeDefined();
  });
});

describe("editGrantColumns", () => {
  it("joins the columns of every granted key", () => {
    const cols = editGrantColumns(["bank", "connection_category"]);
    expect(cols.has("bank_statement_path")).toBe(true);
    expect(cols.has("connection_category")).toBe(true);
    expect(cols.has("aadhaar_number")).toBe(false);
  });

  it("a document kept as rows opens no column", () => {
    expect(editGrantColumns(["selfie", "other_docs"]).size).toBe(0);
  });

  it("unknown keys open nothing", () => {
    expect(editGrantColumns([]).size).toBe(0);
    expect(editGrantColumns(["nope", "constructor", "__proto__", "toString"]).size).toBe(0);
  });
});
