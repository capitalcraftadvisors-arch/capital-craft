import { describe, expect, it } from "vitest";
import { DOC_TAGS, EDIT_GRANT_COLUMNS, editGrantColumns } from "../messages";

// What a Partner Portal edit re-submit may write for each granted row (edit_allow, 0085).

// The edit-table keys (components/EditTable editGroups) + the edit script's extra keys.
const EDIT_TABLE_KEYS = [
  "aadhaar_front", "aadhaar_back", "pan", "ebill", "rooftop", "selfie", "bank", "extra_bills", "extra_rooftops", "other_docs",
  "coapp_aadhaar_front", "coapp_aadhaar_back", "coapp_pan", "coapp_mobile", "coapp_email",
  "borrower_email", "install_pincode", "system_type", "plant_use_type", "connection_category",
  "quotation", "loan_amount", "loan_config", "lead_owner_name", "lead_owner_phone",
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
