import { describe, expect, it } from "vitest";
import type { CfLoan } from "../creditfair-map";
import {
  CF_DOC_MAX_BYTES, CF_DOC_SKIP_CATEGORIES, cfDocFormat, cfDocInLoan, cfDocList, cfDocRefForPath, cfDocSkipReason, cfUploadBody,
  type CfDocRow,
} from "../creditfair-docs";

const APP = "11111111-1111-4111-8111-111111111111";
const p = (name: string) => `applications/${APP}/${name}`;

// A loan's columns (dummy values) and its document rows.
const loan = (): CfLoan => ({
  id: APP, created_at: "2026-12-01T05:00:00Z", borrower_pan: "abcde1234f", aadhaar_number: "1234 1234 1234",
  coapp_pan: "abcde1235f", coapp_aadhaar_number: "4321 4321 4321", bill_on_applicant_name: false,
  discom_name: "JVVNL", install_state: "Rajasthan", ca_number: "210012345678", bank_name: "Test Bank",
  customer_photo_path: null, aadhaar_face_path: p("face.jpg"),
  aadhaar_front_path: p("aadhaar-front.jpg"), aadhaar_back_path: p("aadhaar-back.jpg"),
  coapp_pan_path: p("coapp-pan.jpg"), coapp_aadhaar_front_path: p("coapp-front.jpg"), coapp_aadhaar_back_path: p("coapp-back.jpg"),
  coapp_aadhaar_face_path: p("coapp-face.jpg"),
  ebill_path: p("ebill.pdf"), bank_statement_path: p("bank.pdf"), proforma_invoice_path: null, rooftop_photo_path: p("roof.jpg"),
});

let n = 0;
const row = (category: string, file: string, over: Partial<CfDocRow> = {}): CfDocRow => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, category, storage_path: p(file), file_name: file,
  mime_type: "application/pdf", stored_size_bytes: 1000, created_at: "2026-12-10T05:00:00Z", ...over,
});

const names = (items: { label: string }[]) => items.map((i) => i.label);

describe("cfDocList", () => {
  it("lists both stores in order, each file once", () => {
    const docs = [
      row("borrower_pan", "pan.pdf"), row("customer_photo", "photo.jpg"), row("electricity_bill", "ebill-2.pdf"),
      row("bank_statement", "bank.pdf"),   // the same file as bank_statement_path: sent once
      row("quotation", "quote.pdf"), row("mmr_advance_receipt", "receipt.pdf"), row("feasibility_report", "feasibility.pdf"),
      row("rooftop_photo_extra", "roof-2.jpg"),
    ];
    const items = cfDocList(loan(), docs, { epcName: "Test Solar" });
    expect(names(items)).toEqual([
      "PAN card", "Applicant photo", "Aadhaar (front)", "Aadhaar (back)", "Co-applicant PAN card", "Co-applicant Aadhaar (front)",
      "Co-applicant Aadhaar (back)", "Electricity bill 1", "Electricity bill 2", "Bank statement", "Quotation", "Advance receipt",
      "Feasibility report", "Rooftop photo 1", "Rooftop photo 2",
    ]);
    expect(new Set(items.map((i) => i.source.path)).size).toBe(items.length);
    expect(items.find((i) => i.label === "Bank statement")?.source).toEqual({ kind: "col", column: "bank_statement_path", path: p("bank.pdf") });
  });

  it("fills each item's Credit Fair fields", () => {
    const items = cfDocList(loan(), [row("borrower_pan", "pan.pdf"), row("quotation", "quote.pdf")], { epcName: "Test Solar" });
    const by = (label: string) => items.find((i) => i.label === label);
    expect(by("PAN card")).toMatchObject({ docName: "PAN", docCategory: "KYC", applicantType: 1, issuedAuth: "NSDL", docNo: "ABCDE1234F" });
    expect(by("Aadhaar (front)")).toMatchObject({ docName: "APPLICANT_AADHAAR_FRONT", issuedAuth: "UIDAI", docNo: "123412341234" });
    expect(by("Co-applicant Aadhaar (back)")).toMatchObject({ docName: "CO_APPLICANT_AADHAAR_BACK", applicantType: 2, docNo: "432143214321" });
    expect(by("Co-applicant PAN card")).toMatchObject({ applicantType: 2, docNo: "ABCDE1235F" });
    expect(by("Electricity bill")).toMatchObject({ docName: "ELECTRICITY_BILL", docCategory: "Oth", issuedAuth: "JAIPUR", docNo: "210012345678" });
    expect(by("Bank statement")).toMatchObject({ docName: "BANK_STATEMENT", docCategory: "Banking", issuedAuth: "Test Bank" });
    expect(by("Quotation")).toMatchObject({ docName: "SOLAR_QUOTATION", issuedAuth: "Test Solar" });
    expect(by("Rooftop photo")).toMatchObject({ docName: "OTH", docCategory: "Oth", issuedAuth: "SELF" });
    const oth = cfDocList({ ...loan(), discom_name: "TANGEDCO", bank_name: "AB" }, []);
    expect(oth.find((i) => i.label === "Electricity bill")?.issuedAuth).toBe("TANGEDCO");
    expect(oth.find((i) => i.label === "Bank statement")?.issuedAuth).toBe("BANK");
    expect(cfDocList(loan(), [row("quotation", "quote.pdf")]).find((i) => i.label === "Quotation")?.issuedAuth).toBe("EPC");
  });

  it("takes the newest row of a one-file category", () => {
    const old = row("borrower_pan", "pan-old.pdf", { created_at: "2026-12-01T05:00:00Z" });
    const now = row("borrower_pan", "pan-new.pdf", { created_at: "2026-12-12T05:00:00Z" });
    const pan = cfDocList(loan(), [now, old]).filter((i) => i.docName === "PAN");
    expect(pan.map((i) => i.ref)).toEqual([now.id]);
  });

  it("sends the co-applicant's KYC only when there is one", () => {
    const items = cfDocList({ ...loan(), bill_on_applicant_name: true }, []);
    expect(items.some((i) => i.applicantType === 2)).toBe(false);
  });

  it("takes the Aadhaar face as the photo only for a loan before the cutover", () => {
    expect(cfDocList(loan(), []).some((i) => i.docName === "APPLICANT_PHOTO")).toBe(false);
    const old = cfDocList({ ...loan(), created_at: "2026-07-01T05:00:00Z" }, []).find((i) => i.docName === "APPLICANT_PHOTO");
    expect(old?.source).toEqual({ kind: "col", column: "aadhaar_face_path", path: p("face.jpg") });
    const col = cfDocList({ ...loan(), created_at: "2026-07-01T05:00:00Z", customer_photo_path: p("photo-col.jpg") }, []);
    expect(col.find((i) => i.docName === "APPLICANT_PHOTO")?.source.path).toBe(p("photo-col.jpg"));
    expect(cfDocList(loan(), []).some((i) => i.source.path === p("coapp-face.jpg"))).toBe(false);
  });

  it("leaves out every skipped category", () => {
    const skipped = [...CF_DOC_SKIP_CATEGORIES].map((c) => row(c, `${c}.pdf`));
    expect(CF_DOC_SKIP_CATEGORIES.has("sanction_letter")).toBe(true);
    expect(CF_DOC_SKIP_CATEGORIES.has("completion_dcr")).toBe(true);
    expect(cfDocList(loan(), skipped).filter((i) => i.source.kind === "row")).toEqual([]);
  });

  it("names the other rows by their file name", () => {
    const docs = [
      row("other", "ITR 2025.pdf"), row("income_proof", "Salary slip Nov.pdf"), row("other", "GST certificate.pdf"),
      row("property_doc", "Rent agreement.pdf"), row("property_doc", "Sale deed.pdf"), row("other", "Passbook.jpg"),
      row("borrower_aadhaar", "aadhaar-extra.jpg"), row("other", "letter.pdf"),
    ];
    const other = cfDocList(loan(), docs).filter((i) => i.source.kind === "row");
    expect(other.map((i) => [i.label, i.docName, i.docCategory, i.issuedAuth])).toEqual([
      ["ITR 2025", "ITR", "Profession", "ITD"],
      ["Salary slip Nov", "SALARY_SLIP", "Profession", "EMPLOYER"],
      ["GST certificate", "GST_CERTIFICATE", "Profession", "GSTN"],
      ["Rent agreement", "RENT_AGREEMENT", "Oth", "SELF"],
      ["Sale deed", "SALE_DEED", "Oth", "SELF"],
      ["Passbook", "PASSBOOK", "Banking", "Test Bank"],
      ["aadhaar-extra", "OTH", "Oth", "SELF"],
      ["letter", "OTH", "Oth", "SELF"],
    ]);
  });

  it("keeps a column's ref stable, and gives a new path a new ref", () => {
    const ref = (l: CfLoan) => cfDocList(l, []).find((i) => i.label === "Aadhaar (front)")?.ref;
    expect(ref(loan())).toBe(ref(loan()));
    expect(ref(loan())).toBe(cfDocRefForPath("aadhaar_front_path", p("aadhaar-front.jpg")));
    expect(ref(loan())).toMatch(/^c-aadhaar_front_path-[0-9a-f]{8}$/);
    expect(ref({ ...loan(), aadhaar_front_path: p("aadhaar-front-2.jpg") })).not.toBe(ref(loan()));
    const r = row("borrower_pan", "pan.pdf");
    expect(cfDocList(loan(), [r])[0].ref).toBe(r.id);
  });
});

describe("file checks", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it("tells the format from the first bytes, else from the mime type", () => {
    expect(cfDocFormat(bytes(0x25, 0x50, 0x44, 0x46, 0x2d), "image/png")).toBe("pdf");
    expect(cfDocFormat(bytes(0xff, 0xd8, 0xff, 0xe0), null)).toBe("jpg");
    expect(cfDocFormat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d), null)).toBe("png");
    expect(cfDocFormat(bytes(0x50, 0x4b, 0x03, 0x04), "application/pdf")).toBeNull();
    expect(cfDocFormat(null, "image/jpeg")).toBe("jpg");
    expect(cfDocFormat(null, "Application/PDF; charset=binary")).toBe("pdf");
    expect(cfDocFormat(null, "image/heic")).toBeNull();
    expect(cfDocFormat(null, null)).toBeNull();
  });

  it("skips a file over 18 MB (Credit Fair's limit) or of another type", () => {
    expect(CF_DOC_MAX_BYTES).toBe(18_000_000);
    expect(cfDocSkipReason(CF_DOC_MAX_BYTES, "pdf")).toBeNull();
    expect(cfDocSkipReason(CF_DOC_MAX_BYTES + 1, "pdf")).toBe("Over 18 MB");
    expect(cfDocSkipReason(1000, null)).toBe("File type not accepted");
    expect(cfDocSkipReason(null, undefined)).toBeNull();
  });

  it("accepts only a path of this loan", () => {
    expect(cfDocInLoan(APP, p("pan.pdf"))).toBe(true);
    expect(cfDocInLoan(APP, p("sub/pan.pdf"))).toBe(true);
    expect(cfDocInLoan(APP, `applications/${APP}/`)).toBe(false);
    expect(cfDocInLoan(APP, `applications/${APP}/../other/pan.pdf`)).toBe(false);
    expect(cfDocInLoan(APP, "applications/22222222-2222-4222-8222-222222222222/pan.pdf")).toBe(false);
    expect(cfDocInLoan("not-a-uuid", "applications/not-a-uuid/pan.pdf")).toBe(false);
    expect(cfDocInLoan(APP, `applications\\${APP}\\pan.pdf`)).toBe(false);
  });
});

describe("cfUploadBody", () => {
  it("sends every key", () => {
    const item = cfDocList(loan(), [row("borrower_pan", "pan.pdf")])[0];
    expect(cfUploadBody(item, "NB0000001", "pdf", "JVBERi0=")).toEqual({
      applicationNo: "NB0000001", applicantType: 1, custDocNo: "ABCDE1234F", docCategory: "KYC", custDocIssuedCountry: "IN",
      custDocIssuedAuth: "NSDL", docFormat: "pdf", docRefId: item.ref, custDocIssuedOn: null, custDocExpDate: null, docName: "PAN",
      custDocPassword: "", docContent: "JVBERi0=",
    });
  });
});
