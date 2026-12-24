import { describe, expect, it } from "vitest";
import {
  ID_CHECK_COLUMNS, PAN_UNSIGNED_TEAM, billConfirmedText, billHolderLabel, billNameNote,
  signedValue, unsignedPanLine, unsignedPanText, unsignedPans,
} from "../id-checks";

// The PAN signature + the e-bill name tick (pointers 1 and 4b, 23/12/2026; 0166).

describe("ID_CHECK_COLUMNS", () => {
  it("are the three 0166 columns", () => {
    expect([...ID_CHECK_COLUMNS]).toEqual(["pan_signed", "coapp_pan_signed", "ebill_name_confirmed"]);
  });
});

describe("signedValue", () => {
  it("keeps a read as the chats keep it", () => {
    expect(signedValue(true)).toBe("true");
    expect(signedValue(false)).toBe("false");
    expect(signedValue(null)).toBe("");
    expect(signedValue(undefined)).toBe("");
    expect(signedValue("false")).toBe("");
  });
});

describe("unsignedPanText", () => {
  it("names whose PAN it is, else the customer", () => {
    expect(unsignedPanText("Sita Devi")).toBe("Sita Devi's PAN card isn't signed. Upload the PAN card signed by Sita Devi.");
    expect(unsignedPanText(" ")).toBe("This PAN card isn't signed. Upload the PAN card signed by the customer.");
    expect(unsignedPanText(null)).toBe("This PAN card isn't signed. Upload the PAN card signed by the customer.");
    expect(unsignedPanText()).toBe("This PAN card isn't signed. Upload the PAN card signed by the customer.");
  });

  it("no em dashes in the words the EPC and the team see", () => {
    for (const s of [unsignedPanText("Ram"), unsignedPanText(), PAN_UNSIGNED_TEAM, unsignedPanLine(["Ram"]), billHolderLabel("Ram"), billNameNote("Ram")]) {
      expect(s).not.toMatch(/—/);
    }
  });
});

describe("unsignedPans", () => {
  it("counts only a read that said not signed", () => {
    expect(unsignedPans({ pan_signed: false })).toEqual(["applicant"]);
    expect(unsignedPans({ pan_signed: null })).toEqual([]);
    expect(unsignedPans({ pan_signed: true })).toEqual([]);
    expect(unsignedPans({})).toEqual([]);
  });

  it("counts the co-applicant's only when the loan has one", () => {
    expect(unsignedPans({ pan_signed: false, coapp_pan_signed: false, bill_on_applicant_name: false })).toEqual(["applicant", "coapp"]);
    expect(unsignedPans({ pan_signed: true, coapp_pan_signed: false, bill_on_applicant_name: false })).toEqual(["coapp"]);
    // No co-applicant (old co-applicant data still on the row).
    expect(unsignedPans({ coapp_pan_signed: false, bill_on_applicant_name: true, coapp_pan_path: "x" })).toEqual([]);
    // A draft not answered yet: a co-applicant document on file counts.
    expect(unsignedPans({ coapp_pan_signed: false, coapp_pan_path: "x" })).toEqual(["coapp"]);
    expect(unsignedPans({ coapp_pan_signed: false })).toEqual([]);
    expect(unsignedPans({ coapp_pan_signed: null, bill_on_applicant_name: false })).toEqual([]);
  });
});

describe("words", () => {
  it("unsignedPanLine lists the names", () => {
    expect(unsignedPanLine(["Ram Kumar", "Sita Devi"])).toBe("PAN card not signed: Ram Kumar, Sita Devi. Take a signed PAN card photo from the customer.");
  });

  it("the e-bill tick and who confirmed it", () => {
    expect(billHolderLabel("Sita Devi")).toBe("This e-bill is in Sita Devi's name");
    expect(billNameNote("MRS SITA DEVI W/O RAM")).toBe("Name on the bill: MRS SITA DEVI W/O RAM");
    expect(billConfirmedText("epc")).toBe("Confirmed by EPC");
    expect(billConfirmedText("admin")).toBe("Confirmed by team");
    expect(billConfirmedText(null)).toBe("Confirmed by team");
  });
});
