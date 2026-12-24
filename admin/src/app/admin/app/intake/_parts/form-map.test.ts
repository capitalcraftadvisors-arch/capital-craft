import { describe, expect, it } from "vitest";
import { PAN_UNSIGNED_TEAM } from "@/lib/id-checks";
import { mapExtract, prefillFromApp } from "./form-map";
import { brandOtherFlag } from "./form-rules";
import { DOC_UNIT_FIELDS } from "./doc-slots";
import { SCRIPT, type Turn } from "./script";

const quotation = SCRIPT.find((t) => t.id === "quotation")!;
const read = (fields: Record<string, unknown>) =>
  mapExtract(quotation, { ok: true, proforma: { fields: { total_project_cost: 250000, project_size: 3, project_size_unit: "kw", ...fields }, storage_path: "p.pdf" } });

describe("the team chat's quotation read", () => {
  it("fills the panel and inverter brand, each an editable row of the read card", () => {
    const { patch, fields } = read({ panel_brand: "Waaree", inverter_brand: "Sungrow" });
    expect(patch).toMatchObject({ panel_brand: "Waaree", inverter_brand: "Sungrow", [brandOtherFlag("panel_brand")]: "", [brandOtherFlag("inverter_brand")]: "" });
    expect(fields.filter((f) => f.field === "panel_brand" || f.field === "inverter_brand"))
      .toEqual([
        { label: "Panel brand", value: "Waaree", ok: true, field: "panel_brand", optional: true },
        { label: "Inverter brand", value: "Sungrow", ok: true, field: "inverter_brand", optional: true },
      ]);
  });

  it("a quotation naming none keeps the brands on file (no patch, no row), not as a read gap", () => {
    const { patch, fields } = read({});
    expect("panel_brand" in patch).toBe(false);
    expect("inverter_brand" in patch).toBe(false);
    expect(brandOtherFlag("panel_brand") in patch).toBe(false);
    expect(fields.some((f) => f.field === "panel_brand" || f.field === "inverter_brand")).toBe(false);
    expect(fields.filter((f) => !f.ok && !f.optional).map((f) => f.field)).toEqual([]);
  });

  it("a quotation naming one brand replaces that one only", () => {
    const { patch } = read({ panel_brand: "Adani" });
    expect(patch.panel_brand).toBe("Adani");
    expect("inverter_brand" in patch).toBe(false);
  });

  it("an e-bill read leaves the brands alone", () => {
    const { patch } = mapExtract(quotation, { ok: true, ebill: { fields: { discom_name: "JVVNL" }, storage_path: "e.pdf" } });
    expect("panel_brand" in patch).toBe(false);
  });
});

// The PAN reads of the team chat's document table (DocTable callDocRoute). Names are made up.
const panTurn = (applicant: boolean) => ({ id: applicant ? "applicant_pan" : "coapp_pan", bot: "", kind: "docs", extractRoute: "extract-coapp-pan", applicantPan: applicant } as Turn);
const readPan = (applicant: boolean, signed: unknown) =>
  mapExtract(panTurn(applicant), { ok: true, fields: { pan: "ABCDE1234F", name: "Sita Devi", father_name: "Mohan Lal", signed }, storage_path: "pan.jpg" });
const signedRows = (fields: { label: string }[]) => fields.filter((f) => f.label === "Signed");

describe("the team chat's PAN read: signed or not (pointers 23/12/2026)", () => {
  it("an unsigned applicant PAN is kept, saved as pan_signed false and shown as a red row", () => {
    const { patch, fields } = readPan(true, false);
    expect(patch).toMatchObject({ borrower_pan: "ABCDE1234F", pan_signed: "false" });
    expect(signedRows(fields)).toEqual([{ label: "Signed", value: PAN_UNSIGNED_TEAM, ok: true, warn: true }]);
  });

  it("a signed one shows Yes", () => {
    const { patch, fields } = readPan(true, true);
    expect(patch.pan_signed).toBe("true");
    expect(signedRows(fields)).toEqual([{ label: "Signed", value: "Yes", ok: true }]);
  });

  it("a read that couldn't tell saves nothing to act on and shows no row", () => {
    for (const signed of [null, undefined]) {
      const { patch, fields } = readPan(true, signed);
      expect(patch.pan_signed).toBe("");
      expect(signedRows(fields)).toEqual([]);
    }
  });

  it("the co-applicant's PAN is checked the same way, into coapp_pan_signed", () => {
    const { patch, fields } = readPan(false, false);
    expect(patch).toMatchObject({ coapp_pan: "ABCDE1234F", coapp_pan_path: "pan.jpg", coapp_pan_signed: "false" });
    expect("pan_signed" in patch).toBe(false);
    expect(signedRows(fields)[0]).toMatchObject({ warn: true });
  });

  it("the table's PAN rows show the saved answer (a reopened chat too)", () => {
    expect(signedRows(DOC_UNIT_FIELDS.applicant_pan!({ borrower_pan: "ABCDE1234F", pan_signed: "false" }))[0]).toMatchObject({ value: PAN_UNSIGNED_TEAM, warn: true });
    expect(signedRows(DOC_UNIT_FIELDS.coapp_pan!({ coapp_pan: "ABCDE1234F", coapp_pan_signed: "true" }))[0]).toMatchObject({ value: "Yes" });
    expect(signedRows(DOC_UNIT_FIELDS.applicant_pan!({ borrower_pan: "ABCDE1234F" }))).toEqual([]);
  });
});

describe("a saved application opened in the team chat", () => {
  it("brings the PAN signatures and the e-bill tick as \"true\" / \"false\"", () => {
    expect(prefillFromApp({ pan_signed: false, coapp_pan_signed: true, ebill_name_confirmed: true }))
      .toMatchObject({ pan_signed: "false", coapp_pan_signed: "true", ebill_name_confirmed: "true" });
    expect("pan_signed" in prefillFromApp({ pan_signed: null })).toBe(false);
  });

  it("made by an EPC: marked, and the info sheet is never asked", () => {
    const epc = prefillFromApp({ created_by: "epc" });
    expect(epc._epc_made).toBe("1");
    expect(prefillFromApp({ created_by: "admin" })._epc_made).toBeUndefined();
    const sheet = SCRIPT.find((t) => t.id === "info_sheet")!;
    expect(sheet.when?.(epc)).toBe(false);
    expect(sheet.when?.({})).toBe(true);
  });
});

describe("the team chat's e-bill read", () => {
  it("a new bill clears the e-bill name tick (its name is ticked again if it differs)", () => {
    const { patch } = mapExtract(quotation, { ok: true, ebill: { fields: { ebill_name: "Smt. Sita Devi W/O Ram" }, storage_path: "e.pdf" } });
    expect(patch).toMatchObject({ ebill_name: "Smt. Sita Devi W/O Ram", ebill_name_confirmed: "" });
  });

  it("a quotation read leaves the tick alone", () => {
    expect("ebill_name_confirmed" in read({ panel_brand: "Waaree" }).patch).toBe(false);
  });
});
