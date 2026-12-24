import { describe, expect, it } from "vitest";
import {
  ADDRESS_STATUS_CHOICES, APPLICANT_WORK_CHOICES, BRAND_FIELDS, BRAND_LATER, CF_NEW_COLUMNS, EARNING_WORK, EMPLOYMENT_TYPES,
  BRAND_MAX, MARITAL_CHOICES, OTHER_BRAND, YES_NO_CHOICES, brandChoices, brandErr, brandIn, brandsFirst, brandValue, cfClearCols, readBrand,
  coappWorkDetailsNeeded, companyQuestion, isEarningWork, isEmploymentType, isSpouse, monthlyIncomeErr,
  nameErr, toBool, workChoices, workTypeOf,
} from "../creditfair-fields";
import { INVERTER_BRANDS, MODULE_BRANDS } from "../quotation-brands";

const values = (cs: { value: string }[]) => cs.map((c) => c.value);

describe("work types", () => {
  it("knows the 6 stored values, 4 of them with an income", () => {
    expect(EMPLOYMENT_TYPES).toEqual(["salaried", "self_employed", "professional", "pensioner", "housewife", "unemployed"]);
    expect(EARNING_WORK).toEqual(["salaried", "self_employed", "professional", "pensioner"]);
    expect(isEmploymentType("pensioner")).toBe(true);
    expect(isEmploymentType("Salaried")).toBe(false);
    expect(isEmploymentType(null)).toBe(false);
    expect(isEarningWork("professional")).toBe(true);
    expect(isEarningWork("housewife")).toBe(false);
    expect(isEarningWork(undefined)).toBe(false);
  });

  it("reads an older free-text work type as one of the 6", () => {
    expect(workTypeOf("Salaried")).toBe("salaried");
    expect(workTypeOf("Self-employed")).toBe("self_employed");
    expect(workTypeOf(" self employed ")).toBe("self_employed");
    expect(workTypeOf("Homemaker")).toBe("housewife");
    expect(workTypeOf("business")).toBeNull();
    expect(workTypeOf(null)).toBeNull();
  });

  it("needs the co-applicant's employer and income for their own earning work, or a pensioner / not working applicant", () => {
    expect(coappWorkDetailsNeeded("salaried", "salaried")).toBe(true);
    expect(coappWorkDetailsNeeded("housewife", "salaried")).toBe(false);
    expect(coappWorkDetailsNeeded("housewife", "pensioner")).toBe(true);
    expect(coappWorkDetailsNeeded("unemployed", "Unemployed")).toBe(true);
    expect(coappWorkDetailsNeeded("housewife", null)).toBe(false);
  });

  it("offers the applicant the 4 earning types, with the shared labels", () => {
    expect(APPLICANT_WORK_CHOICES).toEqual([
      { value: "salaried", label: "Salaried" },
      { value: "self_employed", label: "Self-employed" },
      { value: "professional", label: "Professional (Doctor / CA / Lawyer)" },
      { value: "pensioner", label: "Pensioner" },
    ]);
  });

  it("offers the co-applicant choices by their earning answer", () => {
    expect(values(workChoices(true))).toEqual(["salaried", "self_employed", "professional", "pensioner"]);
    expect(workChoices(false)).toEqual([{ value: "housewife", label: "Homemaker" }, { value: "unemployed", label: "Not working" }]);
    expect(values(workChoices(null))).toEqual([...EMPLOYMENT_TYPES]);
  });

  it("asks the employer / business question by work type", () => {
    expect(companyQuestion("salaried", "Ravi")).toBe("Name of Ravi's employer?");
    expect(companyQuestion("self_employed", "Ravi")).toBe("Name of Ravi's business?");
    expect(companyQuestion("professional", "Ravi")).toBe("Name of Ravi's clinic or firm?");
    expect(companyQuestion("pensioner", "Ravi")).toBe("Who pays Ravi's pension?");
    expect(companyQuestion("housewife", "Ravi")).toBe("");
    expect(companyQuestion(null, "Ravi")).toBe("");
  });
});

describe("choices", () => {
  it("stores marital status, house status and yes / no as listed", () => {
    expect(MARITAL_CHOICES).toEqual([{ value: "married", label: "Married" }, { value: "single", label: "Single" }]);
    expect(ADDRESS_STATUS_CHOICES).toEqual([
      { value: "owned", label: "Owned" }, { value: "parents", label: "Parents' house" }, { value: "rented", label: "Rented" },
    ]);
    expect(YES_NO_CHOICES).toEqual([{ value: "true", label: "Yes" }, { value: "false", label: "No" }]);
  });

  it("knows a spouse relation, from the Portal choice or typed text", () => {
    for (const r of ["Spouse", "spouse", " Wife ", "HUSBAND"]) expect(isSpouse(r)).toBe(true);
    for (const r of ["Father", "Spouse's brother", "", null, undefined]) expect(isSpouse(r)).toBe(false);
  });

  it("reads yes / no answers", () => {
    expect([true, "true", "TRUE", " yes ", "Yes"].map(toBool)).toEqual([true, true, true, true, true]);
    expect([false, "false", "no", "No"].map(toBool)).toEqual([false, false, false, false]);
    expect(["", "maybe", null, undefined, 1, 0].map(toBool)).toEqual([null, null, null, null, null, null]);
  });
});

describe("checks", () => {
  it("wants a monthly income of ₹1,000 or more", () => {
    expect(monthlyIncomeErr("")).toBe("Enter the monthly income.");
    expect(monthlyIncomeErr("abc")).toBe("Enter the monthly income.");
    expect(monthlyIncomeErr("999")).toBe("Enter ₹1,000 or more.");
    expect(monthlyIncomeErr("-5000")).toBe("Enter ₹1,000 or more.");
    expect(monthlyIncomeErr("1000")).toBeNull();
    expect(monthlyIncomeErr("50,000")).toBeNull();
    expect(monthlyIncomeErr("₹ 25000.50")).toBeNull();
  });

  it("wants a name of 2 characters or more", () => {
    expect(nameErr("")).toBe("Enter the name.");
    expect(nameErr(" A ")).toBe("Enter the name.");
    expect(nameErr("AB")).toBeNull();
  });
});

describe("cfClearCols", () => {
  it("blanks the Aadhaar-linked mobile when the mobile is linked", () => {
    expect(cfClearCols({ mobile_aadhaar_linked: true })).toEqual(["aadhaar_linked_mobile"]);
    expect(cfClearCols({ mobile_aadhaar_linked: "true" })).toEqual(["aadhaar_linked_mobile"]);
    expect(cfClearCols({ mobile_aadhaar_linked: "false" })).toEqual([]);
  });

  it("blanks the home's status when the applicant lives at the installation", () => {
    expect(cfClearCols({ lives_at_install: "true" })).toEqual(["home_address_status"]);
    expect(cfClearCols({ lives_at_install: false })).toEqual([]);
  });

  it("blanks employer and income for a work type without an income", () => {
    expect(cfClearCols({ employment_type: "housewife" })).toEqual(["organization_name", "monthly_income"]);
    expect(cfClearCols({ coapp_employment_type: "unemployed" }, {})).toEqual(["coapp_organization_name", "coapp_monthly_income"]);
    expect(cfClearCols({ coapp_employment_type: "unemployed" }, { employment_type: "salaried" })).toEqual(["coapp_organization_name", "coapp_monthly_income"]);
    expect(cfClearCols({ employment_type: "salaried", coapp_employment_type: "pensioner" })).toEqual([]);
    expect(cfClearCols({ employment_type: "", coapp_employment_type: null })).toEqual([]);
  });

  it("keeps the co-applicant's employer and income while Credit Fair needs them, or the applicant's work isn't known", () => {
    expect(cfClearCols({ coapp_employment_type: "housewife" }, { employment_type: "pensioner" })).toEqual([]);
    expect(cfClearCols({ coapp_employment_type: "housewife", employment_type: "unemployed" }))
      .toEqual(["organization_name", "monthly_income"]);
    expect(cfClearCols({ coapp_employment_type: "housewife" })).toEqual([]);
  });

  it("lists every blank for a combined save, in order", () => {
    expect(cfClearCols({ mobile_aadhaar_linked: true, lives_at_install: true, coapp_employment_type: "housewife", employment_type: "salaried" }))
      .toEqual(["aadhaar_linked_mobile", "home_address_status", "coapp_organization_name", "coapp_monthly_income"]);
    expect(cfClearCols({ mobile_aadhaar_linked: true, lives_at_install: true, coapp_employment_type: "housewife", employment_type: "unemployed" }))
      .toEqual(["aadhaar_linked_mobile", "home_address_status", "organization_name", "monthly_income"]);
    expect(cfClearCols({})).toEqual([]);
  });
});

describe("panel and inverter brands", () => {
  it("offers the full quotation lists, then Other", () => {
    for (const [field, list] of [["panel_brand", MODULE_BRANDS], ["inverter_brand", INVERTER_BRANDS]] as const) {
      expect(values(brandChoices(field))).toEqual([...new Set(list), OTHER_BRAND]);
    }
    expect([...BRAND_FIELDS]).toEqual(["panel_brand", "inverter_brand"]);
    expect(values(brandChoices("other_field"))).toEqual([OTHER_BRAND]);
  });

  it("puts the saved brand first, a typed one too, never twice", () => {
    const vs = values(brandChoices("panel_brand", "Loom Solar"));
    expect(vs[0]).toBe("Loom Solar");
    expect(vs.filter((v) => v === "Loom Solar")).toHaveLength(1);
    expect(vs).toHaveLength(new Set(MODULE_BRANDS).size + 1);
    expect(values(brandChoices("inverter_brand", " Sunpower X ")).slice(0, 2)).toEqual(["Sunpower X", INVERTER_BRANDS[0]]);
    expect(values(brandChoices("panel_brand", OTHER_BRAND))[0]).toBe(MODULE_BRANDS[0]);
    expect(values(brandChoices("panel_brand", "  "))[0]).toBe(MODULE_BRANDS[0]);
  });

  it("offers Add later after Other only when no brand is saved", () => {
    const vs = values(brandChoices("panel_brand", "", { later: true }));
    expect(vs.slice(-2)).toEqual([OTHER_BRAND, BRAND_LATER]);
    expect(vs).toHaveLength(new Set(MODULE_BRANDS).size + 2);
    expect(values(brandChoices("inverter_brand", null, { later: true })).slice(-2)).toEqual([OTHER_BRAND, BRAND_LATER]);
    // A saved brand is never cleared by it.
    const saved = values(brandChoices("panel_brand", "Waaree", { later: true }));
    expect(saved[0]).toBe("Waaree");
    expect(saved).not.toContain(BRAND_LATER);
    expect(saved[saved.length - 1]).toBe(OTHER_BRAND);
    // Not asked for: no Add later.
    expect(values(brandChoices("panel_brand", ""))).not.toContain(BRAND_LATER);
    expect(values(brandChoices("panel_brand", "", { later: false }))).not.toContain(BRAND_LATER);
    // "Add later" is never a saved brand, nor a typed one.
    expect(values(brandChoices("panel_brand", BRAND_LATER, { later: true })).slice(-2)).toEqual([OTHER_BRAND, BRAND_LATER]);
    expect(values(brandChoices("panel_brand", BRAND_LATER))[0]).toBe(MODULE_BRANDS[0]);
    expect(brandErr(" add later ")).toBe("Enter the brand name.");
  });

  it("puts the brand read from the quotation first, as the current answer", () => {
    const read = readBrand("panel_brand", "WAAREE ENERGIES LTD");
    expect(read).toBe("Waaree");
    const vs = values(brandChoices("panel_brand", read));
    expect(vs[0]).toBe("Waaree");
    expect(vs.filter((v) => v === "Waaree")).toHaveLength(1);
    expect(vs[vs.length - 1]).toBe(OTHER_BRAND);
  });

  it("finds a list brand in text, in the list's spelling", () => {
    expect(brandIn("panel_brand", "Mono PERC 540 Wp, make: ADANI SOLAR")).toBe("Adani Solar");
    expect(brandIn("panel_brand", "Jakson Solar bifacial")).toBe("Jakson Solar");
    expect(brandIn("panel_brand", "Jakson Green Pvt Ltd")).toBe("Jakson Green");
    expect(brandIn("inverter_brand", "SUKAM 5 kW")).toBe("Su-Kam");
    // The one named first.
    expect(brandIn("inverter_brand", "Inverter: Sungrow (or Growatt)")).toBe("Sungrow");
    // Whole words only.
    expect(brandIn("inverter_brand", "SMART metering, Deltaconnection")).toBeNull();
    expect(brandIn("panel_brand", "")).toBeNull();
    expect(brandIn("panel_brand", null)).toBeNull();
    expect(brandIn("other_field", "Waaree")).toBeNull();
  });

  it("reads a printed brand: the list spelling, else as printed; none for a blank or generic make", () => {
    expect(readBrand("inverter_brand", "  sungrow   power ")).toBe("Sungrow");
    expect(readBrand("panel_brand", "Rayzon")).toBe("Rayzon");
    expect(readBrand("panel_brand", "  New   Brand  ")).toBe("New Brand");
    for (const none of [null, undefined, "", " ", "x", "Other", "N/A", "NA", "Tier 1", "tier-I modules", "MNRE approved", "Equivalent", "As per MNRE"]) {
      expect(readBrand("panel_brand", none)).toBeNull();
    }
    expect(readBrand("panel_brand", "y".repeat(200))).toHaveLength(BRAND_MAX);
  });

  it("keeps a brand tidy and within BRAND_MAX", () => {
    expect(brandValue("  Waaree   Energies ")).toBe("Waaree Energies");
    expect(brandValue(null)).toBe("");
    expect(brandValue(undefined)).toBe("");
    expect(brandValue("z".repeat(130))).toHaveLength(BRAND_MAX);
  });

  it("checks a typed brand", () => {
    expect(brandErr("A")).toBe("Enter the brand name.");
    expect(brandErr(" Rayzon ")).toBeNull();
    expect(brandErr("x".repeat(121))).toBe("Enter up to 120 characters.");
    expect(brandErr("x".repeat(120))).toBeNull();
    expect(brandErr(OTHER_BRAND)).toBe("Enter the brand name.");
    expect(brandErr(" other ")).toBe("Enter the brand name.");
    expect(brandErr("Others Solar")).toBeNull();
  });

  it("asks the brands first in a chat saved before they came, on a later turn", () => {
    const ids = ["quotation", "panel_brand", "panel_brand_other", "inverter_brand", "inverter_brand_other", "loan_amount", "consent"];
    expect(brandsFirst(ids, undefined, 5, {})).toBe("loan_amount");
    expect(brandsFirst(ids, null, 6, { panel_brand: "Waaree" })).toBe("consent");
    expect(brandsFirst(ids, undefined, 6, { panel_brand: "Waaree", inverter_brand: " " })).toBe("consent");
  });

  it("leaves a chat alone when it has a turn id, stopped before the brands, has both, or is past the end", () => {
    const ids = ["quotation", "panel_brand", "inverter_brand", "loan_amount", "consent"];
    expect(brandsFirst(ids, "loan_amount", 3, {})).toBeNull();
    expect(brandsFirst(ids, "", 3, {})).toBeNull();
    expect(brandsFirst(ids, undefined, 0, {})).toBeNull();
    expect(brandsFirst(ids, undefined, 1, {})).toBeNull();
    expect(brandsFirst(ids, undefined, 3, { panel_brand: "Waaree", inverter_brand: "Havells" })).toBeNull();
    expect(brandsFirst(ids, undefined, 5, {})).toBeNull();
    expect(brandsFirst(["quotation", "loan_amount"], undefined, 1, {})).toBeNull();
  });
});

it("lists the 12 new columns in order", () => {
  expect(CF_NEW_COLUMNS).toEqual([
    "mobile_aadhaar_linked", "aadhaar_linked_mobile", "marital_status", "coapp_marital_status", "coapp_employment_type",
    "coapp_organization_name", "install_address_status", "lives_at_install", "home_address_status", "panel_brand",
    "inverter_brand", "bank_branch",
  ]);
});
