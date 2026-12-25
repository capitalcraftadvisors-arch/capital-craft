import { describe, expect, it } from "vitest";
import {
  CF_CHECK_FIELDS, CF_DISCOM_CODES, CF_PREFERRED_LANGUAGE, CF_VENDORS, cfAccountType, cfAddressStatus, cfAddressStatuses,
  cfAadhaar12, cfAddresses, cfCoappAddress, cfDiscom, cfEmploymentStatus, cfFatherName, cfGender, cfInstallAddress, cfIsoDob, cfKw,
  cfMarital, cfMaritalStatuses, cfMissing, cfMonthlyIncome, cfPermAddress, cfProfessionType, cfReady, cfSolarPowerType, cfSplitAddress,
  cfState, cfTypeOfCustomer, cfUpDistrict, cfVendor, CF_UP_DISTRICTS, type CfLoan,
} from "../creditfair-map";

describe("cfState", () => {
  it("gives Credit Fair's code for a state name, in any case", () => {
    expect(cfState("Rajasthan")).toBe("RJ");
    expect(cfState("rajasthan")).toBe("RJ");
    expect(cfState("  MAHARASHTRA ")).toBe("MH");
    expect(cfState("Jammu & Kashmir")).toBe("JK");
    expect(cfState("Andaman & Nicobar Islands")).toBe("AN");
  });

  it("uses Credit Fair's codes where ours differ", () => {
    expect(cfState("Odisha")).toBe("OR");
    expect(cfState("Orissa")).toBe("OR");
    expect(cfState("Telangana")).toBe("TS");
    expect(cfState("Uttarakhand")).toBe("UL");
    expect(cfState("Uttaranchal")).toBe("UL");
    expect(cfState("Pondicherry")).toBe("PY");
    expect(cfState("Dadra & Nagar Haveli")).toBe("DN");
    expect(cfState("Daman & Diu")).toBe("DD");
  });

  it("takes a code too, ours or theirs", () => {
    expect(cfState("rj")).toBe("RJ");
    expect(cfState("OD")).toBe("OR");
    expect(cfState("TG")).toBe("TS");
    expect(cfState("UL")).toBe("UL");
  });

  it("is null for Ladakh (no Credit Fair code) and anything unknown", () => {
    expect(cfState("Ladakh")).toBeNull();
    expect(cfState("LA")).toBeNull();
    expect(cfState("Atlantis")).toBeNull();
    expect(cfState("ZZ")).toBeNull();
    expect(cfState("")).toBeNull();
    expect(cfState(null)).toBeNull();
  });
});

describe("person codes", () => {
  it("maps gender and marital status", () => {
    expect([cfGender("Male"), cfGender("female"), cfGender("M"), cfGender("Transgender"), cfGender(null)]).toEqual(["M", "F", "M", null, null]);
    expect([cfMarital("married"), cfMarital("Single"), cfMarital("S"), cfMarital("divorced"), cfMarital("")]).toEqual(["M", "S", "S", null, null]);
    expect(CF_PREFERRED_LANGUAGE).toBe("EN");
  });
});

describe("work codes", () => {
  it("maps each work type to professionType and the co-applicant's employmentStatus", () => {
    const rows = ["salaried", "self_employed", "professional", "pensioner", "housewife", "unemployed"]
      .map((t) => [cfProfessionType(t), cfEmploymentStatus(t)]);
    expect(rows).toEqual([
      ["S", "SALARIED"],
      ["SB", "Self Employed - Business"],
      ["SP", "Self Employed - Professional"],
      ["P", "PENSIONER"],
      ["H", "HOUSEWIFE"],
      ["U", "UNEMPLOYED"],
    ]);
  });

  it("sends a self-employed professional as SP", () => {
    expect(cfProfessionType("self_employed", "Professional (Doctor / CA / Lawyer)")).toBe("SP");
    expect(cfEmploymentStatus("self_employed", "Professional (Doctor / CA / Lawyer)")).toBe("Self Employed - Professional");
    expect(cfProfessionType("self_employed", "Trader")).toBe("SB");
    expect(cfProfessionType("salaried", "Professional (Doctor / CA / Lawyer)")).toBe("S");
  });

  it("reads older free-text work types, and nothing else", () => {
    expect(cfProfessionType("Self-employed")).toBe("SB");
    expect(cfProfessionType("Salaried")).toBe("S");
    expect(cfProfessionType("Homemaker")).toBe("H");
    expect(cfProfessionType("Business")).toBeNull();
    expect(cfProfessionType(null)).toBeNull();
    expect(cfEmploymentStatus("")).toBeNull();
  });
});

describe("address status", () => {
  it("maps our house answers", () => {
    expect([cfAddressStatus("owned"), cfAddressStatus("parents"), cfAddressStatus("rented")]).toEqual(["OWNED", "PARENTS HOUSE", "RENTED"]);
    expect([cfAddressStatus("Parents' house"), cfAddressStatus("PARENTS HOUSE"), cfAddressStatus("Rent")]).toEqual(["PARENTS HOUSE", "PARENTS HOUSE", "RENTED"]);
    expect([cfAddressStatus("company"), cfAddressStatus(null)]).toEqual([null, null]);
  });

  it("uses the installation for CURRES / PERMA when the applicant lives there", () => {
    expect(cfAddressStatuses({ install_address_status: "parents", lives_at_install: true, home_address_status: "rented" }))
      .toEqual({ installation: "PARENTS HOUSE", current: "PARENTS HOUSE", permanent: "PARENTS HOUSE", coapp: "OWNED" });
  });

  it("uses the home for CURRES / PERMA otherwise; a rented home makes the co-applicant's rented", () => {
    expect(cfAddressStatuses({ install_address_status: "owned", lives_at_install: false, home_address_status: "rented" }))
      .toEqual({ installation: "OWNED", current: "RENTED", permanent: "RENTED", coapp: "RENTED" });
    expect(cfAddressStatuses({ install_address_status: "rented", lives_at_install: "false", home_address_status: "owned" }).coapp).toBe("OWNED");
  });

  it("is null where the answer is missing", () => {
    expect(cfAddressStatuses({ install_address_status: "owned" }))
      .toEqual({ installation: "OWNED", current: null, permanent: null, coapp: null });
  });
});

describe("cfAccountType", () => {
  it("maps our bank account types", () => {
    expect(cfAccountType("Savings")).toEqual({ accountType: "SA", salaryAccount: false });
    expect(cfAccountType("Current")).toEqual({ accountType: "CA", salaryAccount: false });
    expect(cfAccountType("Salary")).toEqual({ accountType: "SA", salaryAccount: true });
    expect(cfAccountType("Overdraft")).toEqual({ accountType: "CC", salaryAccount: false });
    expect(cfAccountType("NRE")).toEqual({ accountType: "NRE", salaryAccount: false });
    expect(cfAccountType("nro")).toEqual({ accountType: "NRO", salaryAccount: false });
    expect(cfAccountType("savings account")).toEqual({ accountType: "SA", salaryAccount: false });
  });

  it("is null for a fixed deposit or nothing", () => {
    expect(cfAccountType("Fixed Deposit")).toBeNull();
    expect(cfAccountType("")).toBeNull();
    expect(cfAccountType(null)).toBeNull();
  });
});

describe("vendors", () => {
  it("lists Credit Fair's vendors once each, with Other", () => {
    expect(new Set(CF_VENDORS).size).toBe(CF_VENDORS.length);
    expect(CF_VENDORS).toContain("Other");
    expect(CF_VENDORS).toContain("Pixon Green Energy");
    expect(CF_VENDORS.length).toBe(26);
  });

  it("matches a brand to their name, in any case or punctuation", () => {
    expect(cfVendor("Adani")).toBe("Mundra Solar PV (Adani Solar)");
    expect(cfVendor("ADANI SOLAR 540Wp Bifacial")).toBe("Mundra Solar PV (Adani Solar)");
    expect(cfVendor("Tata")).toBe("TATA Power Solar");
    expect(cfVendor("tata power solar")).toBe("TATA Power Solar");
    expect(cfVendor("waaree energies ltd")).toBe("Waaree");
    expect(cfVendor("Navitas Green")).toBe("Navitas Green Solutions");
    expect(cfVendor("Navitas")).toBe("Navitas Solar");
    expect(cfVendor("Sova Solar")).toBe("M/s Sova Solar Ltd");
    expect(cfVendor("m/s rayzon green")).toBe("M/s Rayzon Green");
    expect(cfVendor("Emmvee PV Power")).toBe("Emmvee PV Power");
    expect(cfVendor("Websol Energy Systems")).toBe("Websol Energy Systems");
    expect(cfVendor("540 Wp Waaree mono")).toBe("Waaree");
    expect(cfVendor("Other")).toBe("Other");
  });

  it("sends any other brand as Other (Credit Fair's answer); null when blank", () => {
    expect(cfVendor("  Sungrow ")).toBe("Other");
    expect(cfVendor("Growatt")).toBe("Other");
    expect(cfVendor("")).toBeNull();
    expect(cfVendor(null)).toBeNull();
  });
});

describe("amounts", () => {
  it("gives the monthly income in whole rupees, else the annual ÷ 12", () => {
    expect(cfMonthlyIncome(45000, null)).toBe(45000);
    expect(cfMonthlyIncome("45000.6", 0)).toBe(45001);
    expect(cfMonthlyIncome(null, 600000)).toBe(50000);
    expect(cfMonthlyIncome("", "100000")).toBe(8333);
    expect(cfMonthlyIncome(0, 120000)).toBe(10000);
  });

  it("is null under ₹1,000 or with nothing", () => {
    expect(cfMonthlyIncome(999, null)).toBeNull();
    expect(cfMonthlyIncome(null, 11000)).toBeNull();
    expect(cfMonthlyIncome(null, null)).toBeNull();
    expect(cfMonthlyIncome("abc", undefined)).toBeNull();
  });

  it("gives the size in kW", () => {
    expect(cfKw(3.3, "kw")).toBe(3.3);
    expect(cfKw("0.5", "mw")).toBe(500);
    expect(cfKw(5, null)).toBe(5);
    expect(cfKw(0, "kw")).toBeNull();
    expect(cfKw(null, "kw")).toBeNull();
  });
});

describe("cfDiscom", () => {
  it("maps Rajasthan's three state DISCOMs, from short codes, printed names or Hindi", () => {
    expect(cfDiscom("JVVNL")).toBe("JAIPUR");
    expect(cfDiscom("Jaipur Vidyut Vitran Nigam Ltd")).toBe("JAIPUR");
    expect(cfDiscom("AVVNL")).toBe("AJMER");
    expect(cfDiscom("Ajmer Vidyut Vitran Nigam Limited")).toBe("AJMER");
    expect(cfDiscom("JDVVNL")).toBe("JODHPUR");
    expect(cfDiscom("JdVVNL")).toBe("JODHPUR");
    expect(cfDiscom("जयपुर विद्युत वितरण निगम लिमिटेड")).toBe("JAIPUR");
    expect(cfDiscom("जोधपुर विद्युत वितरण निगम")).toBe("JODHPUR");
  });

  it("sends Rajasthan's private franchisees as OTH", () => {
    expect(cfDiscom("Tata Power Ajmer Distribution Ltd")).toBe("OTH");
    expect(cfDiscom("CESC", "Rajasthan")).toBe("OTH");
    expect(cfDiscom("Kota Electricity Distribution Ltd")).toBe("OTH");
    expect(cfDiscom("CESC Bikaner")).toBe("OTH");
  });

  it("maps the other keyword rules", () => {
    expect(cfDiscom("MSEDCL")).toBe("MAHAVITRAN");
    expect(cfDiscom("Mahavitaran")).toBe("MAHAVITRAN");
    expect(cfDiscom("BEST")).toBe("BEST_MH");
    expect(cfDiscom("BSES Rajdhani")).toBe("BSES_DL");
    expect(cfDiscom("Tata Power", "Delhi")).toBe("TATA_DL");
    expect(cfDiscom("Tata Power-DDL")).toBe("TATA_DL");
    expect(cfDiscom("Tata Power", "Maharashtra")).toBe("TATA_MUMBAI");
    expect(cfDiscom("TPCODL")).toBe("ORISSA");
    expect(cfDiscom("WBSEDCL")).toBe("WBENGAL");
    expect(cfDiscom("PVVNL")).toBe("UPPCL");
    expect(cfDiscom("Dakshinanchal Vidyut Vitran Nigam Ltd")).toBe("UPPCL");
    expect(cfDiscom("KESCO")).toBe("KESCO");
    expect(cfDiscom("MP Paschim")).toBe("MPWZ");
    expect(cfDiscom("Madhya Pradesh Madhya Kshetra Vidyut Vitaran Co Ltd")).toBe("MPCZ");
    expect(cfDiscom("MP Poorv Kshetra VVCL")).toBe("MPEZ");
    expect(cfDiscom("UGVCL")).toBe("UGVCL");
    expect(cfDiscom("Madhya Gujarat Vij Company Ltd")).toBe("MGVCL");
    expect(cfDiscom("CESC")).toBe("CESC");
    expect(cfDiscom("CESC Mysore")).toBe("CESCOM");
    expect(cfDiscom("KSEB")).toBe("KERALA");
    expect(cfDiscom("TSSPDCL")).toBe("TSSPCL");
    expect(cfDiscom("Torrent Power Ahmedabad")).toBe("TORRENT_AHD");
  });

  it("takes Credit Fair's own code as it is", () => {
    expect(cfDiscom("jaipur")).toBe("JAIPUR");
    expect(cfDiscom("meecl")).toBe("MeECL");
    expect(cfDiscom("UPPCL")).toBe("UPPCL");
    for (const c of CF_DISCOM_CODES) expect(cfDiscom(c)).toBe(c);
  });

  it("is OTH when the DISCOM isn't on their list or can't be told apart", () => {
    expect(cfDiscom("TANGEDCO")).toBe("OTH");
    expect(cfDiscom("MPPKVVCL")).toBe("OTH");
    expect(cfDiscom("Adani Electricity Mumbai")).toBe("OTH");
    expect(cfDiscom("Tata Power")).toBe("OTH");
    expect(cfDiscom("")).toBe("OTH");
    expect(cfDiscom(null)).toBe("OTH");
  });
});

// A loan with everything Credit Fair needs (dummy values).
const fullLoan = (): CfLoan => ({
  aadhaar_name: "Test Applicant", borrower_name: "Test Applicant", borrower_mobile: "9000000001",
  mobile_aadhaar_linked: true, aadhaar_linked_mobile: null, borrower_email: "test@example.com", aadhaar_gender: "Male",
  marital_status: "married", borrower_dob: "1985-04-12", aadhaar_dob: null, borrower_pan: "ABCDE1234F",
  aadhaar_address: "1 Test Road, Malviya Nagar, Jaipur, Rajasthan - 302001", install_address: null, ebill_address_line: "1 Test Road",
  install_pincode: "302001", install_state: "Rajasthan", install_city: "Jaipur", ca_number: "210012345678", discom_name: "JVVNL",
  install_address_status: "owned", lives_at_install: true,
  home_address_status: null, employment_type: "salaried", profession: "Private Sector", organization_name: "Test Pvt Ltd",
  monthly_income: 50000, annual_income: null,
  bill_on_applicant_name: false, coapp_name: "Test Coapp", coapp_mobile: "9000000002", coapp_email: "coapp@example.com",
  coapp_aadhaar_gender: "Female", coapp_marital_status: "married", coapp_dob: "05/07/1987", coapp_pan: "ABCDE1235F",
  coapp_relation: "Spouse", coapp_aadhaar_address: "1 Test Road, Malviya Nagar, Jaipur, Rajasthan - 302001", coapp_employment_type: "salaried",
  coapp_organization_name: "Test Two Ltd", coapp_monthly_income: 30000,
  project_size: 3.3, project_size_unit: "kw", total_project_cost: 200000, loan_amount_required: 150000,
  monthly_bill_amount: 2500, panel_brand: "Waaree", inverter_brand: "Sungrow",
  consent_at: "2026-12-23T05:00:00.000Z",
  bank_account_holder: "Test Applicant", bank_name: "Test Bank", bank_branch: "Malviya Nagar", bank_account_no: "123456789012",
  bank_ifsc: "TEST0001234", bank_account_type: "Savings",
});

const keys = (fs: { key: string }[]) => fs.map((f) => f.key);

describe("the Credit Fair details check", () => {
  it("has unique keys, and every editable item has an input", () => {
    expect(new Set(keys([...CF_CHECK_FIELDS])).size).toBe(CF_CHECK_FIELDS.length);
    for (const f of CF_CHECK_FIELDS) expect(f.column == null || f.input != null).toBe(true);
    const nullCols = CF_CHECK_FIELDS.filter((f) => f.column == null).map((f) => f.key);
    expect(nullCols).toEqual(["consent"]);
  });

  it("is ready when everything is in", () => {
    const l = fullLoan();
    expect(cfMissing(l)).toEqual([]);
    const r = cfReady(l);
    expect(r.have).toBe(r.total);
  });

  it("lists what is missing, in order", () => {
    const l = { ...fullLoan(), coapp_relation: "Brother", marital_status: null, panel_brand: " ", bank_branch: null, consent_at: null, borrower_pan: "bad" };
    expect(keys(cfMissing(l))).toEqual(["marital", "pan", "panel", "consent", "branch"]);
    const r = cfReady(l);
    expect(r.total - r.have).toBe(5);
  });

  it("asks the co-applicant's details only when there is one", () => {
    const l = { ...fullLoan(), bill_on_applicant_name: true, coapp_name: null, coapp_email: null, coapp_marital_status: null };
    expect(cfMissing(l)).toEqual([]);
    expect(cfReady(l).total).toBeLessThan(cfReady(fullLoan()).total);
  });

  it("asks the co-applicant's employer and income for a work type with an income", () => {
    const l = { ...fullLoan(), coapp_employment_type: "housewife", coapp_organization_name: null, coapp_monthly_income: null };
    expect(cfMissing(l)).toEqual([]);
    expect(keys(cfMissing({ ...l, coapp_employment_type: "pensioner" }))).toEqual(["coapp_company", "coapp_income"]);
  });

  it("never asks a homemaker co-applicant's employer or income, whatever the applicant's work", () => {
    const l = { ...fullLoan(), employment_type: "pensioner", coapp_employment_type: "housewife", coapp_organization_name: null, coapp_monthly_income: null };
    expect(keys(cfMissing(l))).toEqual([]);
  });

  it("never asks a gender Credit Fair has no code for (it counts as filled)", () => {
    expect(keys(cfMissing({ ...fullLoan(), aadhaar_gender: "Transgender" }))).toEqual([]);
    expect(keys(cfMissing({ ...fullLoan(), coapp_aadhaar_gender: "T" }))).toEqual([]);
    expect(keys(cfMissing({ ...fullLoan(), aadhaar_gender: null }))).toEqual(["gender"]);
    const full = cfReady(fullLoan());
    expect(cfReady({ ...fullLoan(), aadhaar_gender: "Transgender" })).toEqual(full);
  });

  it("never asks a homemaker or not working applicant's employer; the income still", () => {
    const l = { ...fullLoan(), employment_type: "housewife", organization_name: null, monthly_income: null, annual_income: null };
    expect(keys(cfMissing(l))).toEqual(["income"]);
    expect(keys(cfMissing({ ...l, employment_type: "unemployed" }))).toEqual(["income"]);
    expect(keys(cfMissing({ ...l, employment_type: "salaried" }))).toEqual(["company", "income"]);
  });

  it("asks the applicant's employer for earning work only (a homemaker goes as Homemaker)", () => {
    expect(keys(cfMissing({ ...fullLoan(), employment_type: "housewife", organization_name: null }))).toEqual([]);
    expect(keys(cfMissing({ ...fullLoan(), employment_type: "pensioner", organization_name: null }))).toEqual(["company"]);
  });

  it("takes both as married when the co-applicant is the spouse", () => {
    const l = { ...fullLoan(), coapp_relation: "Wife", marital_status: null, coapp_marital_status: null };
    expect(cfMissing(l)).toEqual([]);
    expect(cfMaritalStatuses(l)).toEqual({ applicant: "M", coapp: "M" });
    expect(cfMaritalStatuses({ ...l, coapp_relation: "Father", marital_status: "single" })).toEqual({ applicant: "S", coapp: null });
    expect(keys(cfMissing({ ...l, coapp_relation: "Father" }))).toEqual(["marital", "coapp_marital"]);
  });

  it("asks the Aadhaar-linked mobile and the home only when they apply", () => {
    const l = { ...fullLoan(), mobile_aadhaar_linked: false, lives_at_install: false };
    expect(keys(cfMissing(l))).toEqual(["aadhaar_mobile", "home_status"]);
    expect(cfMissing({ ...l, aadhaar_linked_mobile: "9000000003", home_address_status: "rented" })).toEqual([]);
  });

  it("asks an installation district from Credit Fair's list for a UPPCL bill only", () => {
    const up = { ...fullLoan(), install_state: "Uttar Pradesh", discom_name: "PVVNL", install_district: null };
    expect(keys(cfMissing(up))).toContain("up_district");
    expect(keys(cfMissing({ ...up, install_district: "Not A District" }))).toContain("up_district");
    expect(keys(cfMissing({ ...up, install_district: CF_UP_DISTRICTS[0] }))).not.toContain("up_district");
    expect(keys(cfMissing({ ...up, system_type: "off_grid" }))).not.toContain("up_district");
    expect(keys(cfMissing(fullLoan()))).not.toContain("up_district");
  });

  it("counts the fallbacks: Aadhaar DOB, e-bill address, annual income", () => {
    const l = { ...fullLoan(), borrower_dob: null, aadhaar_dob: "12/04/1985", monthly_income: null, annual_income: 600000 };
    expect(cfMissing(l)).toEqual([]);
  });

  it("needs a state Credit Fair knows for the installation pincode", () => {
    expect(keys(cfMissing({ ...fullLoan(), install_state: "Ladakh" }))).toEqual(["install_pincode"]);
  });

  it("lists a new loan's gaps, grouped by who they belong to", () => {
    const missing = cfMissing({ bill_on_applicant_name: false });
    const groups = [...new Set(missing.map((f) => f.who))];
    expect(groups).toEqual(["applicant", "coapp", "loan", "bank"]);
    expect(keys(missing)).not.toContain("aadhaar_mobile");
    expect(keys(missing)).not.toContain("home_status");
    expect(keys(missing)).toContain("company");
  });
});

describe("cfSplitAddress", () => {
  it("reads a comma Aadhaar address and drops the care-of part", () => {
    expect(cfSplitAddress("S/O Ram Kumar, 12 Gandhi Path, Vaishali Nagar, Jaipur, Rajasthan - 302021")).toEqual({
      line1: "12 Gandhi Path", line2: "Vaishali Nagar", city: "Jaipur", state: "RJ", pincode: "302021",
    });
  });

  it("reads the labelled VTC / District / State / PIN Code text", () => {
    expect(cfSplitAddress("House No 5, Main Bazar, VTC: Sanganer, District: Jaipur, State: Rajasthan, PIN Code: 302029")).toEqual({
      line1: "House No 5, Main Bazar", line2: "Sanganer", city: "Jaipur", state: "RJ", pincode: "302029",
    });
  });

  it("finds the state by name, an older name, or with the city in the same part", () => {
    expect(cfSplitAddress("Plot 7, Saheed Nagar, Bhubaneswar, Orissa 751007")).toEqual({
      line1: "Plot 7", line2: "Saheed Nagar", city: "Bhubaneswar", state: "OR", pincode: "751007",
    });
    expect(cfSplitAddress("12 MG Road, Jaipur Rajasthan 302001")).toEqual({
      line1: "12 MG Road", line2: "Jaipur", city: "Jaipur", state: "RJ", pincode: "302001",
    });
    expect(cfSplitAddress("Address: 4 Lake View, Andheri East, Mumbai, Maharashtra, India 400069")?.state).toBe("MH");
  });

  it("fills a missing state / city from the install site only when the PIN is the same", () => {
    const install = { pincode: "302017", state: "Rajasthan", city: "Jaipur" };
    expect(cfSplitAddress("1 Test Road, Malviya Nagar 302017", install)).toEqual({
      line1: "1 Test Road", line2: "Malviya Nagar", city: "Jaipur", state: "RJ", pincode: "302017",
    });
    expect(cfSplitAddress("1 Test Road, Malviya Nagar 302017", { ...install, city: "" })).toEqual({
      line1: "1 Test Road", line2: "Malviya Nagar", city: "Malviya Nagar", state: "RJ", pincode: "302017",
    });
    expect(cfSplitAddress("1 Test Road, Malviya Nagar 302018", install)).toBeNull();
  });

  it("is null with no state, no PIN or nothing", () => {
    expect(cfSplitAddress("1 Test Road, Jaipur 302001")).toBeNull();
    expect(cfSplitAddress("1 Test Road, Jaipur, Rajasthan")).toBeNull();
    expect(cfSplitAddress("")).toBeNull();
    expect(cfSplitAddress(null)).toBeNull();
  });
});

describe("cfAddresses", () => {
  it("sends PERMA from the Aadhaar text and CURRES = the installation when the applicant lives there", () => {
    const a = cfAddresses(fullLoan());
    expect(a?.map((x) => x.addrType)).toEqual(["PERMA", "CURRES", "INSTALLATION"]);
    expect(a?.[0]).toEqual({ addrType: "PERMA", addrLine1: "1 Test Road", addrLine2: "Malviya Nagar", landmark: null, city: "Jaipur", state: "RJ", pincode: "302001", addressStatus: "OWNED" });
    expect(a?.[1]).toEqual({ ...a?.[2], addrType: "CURRES" });
    expect(a?.[2]).toEqual({ addrType: "INSTALLATION", addrLine1: "1 Test Road", addrLine2: "Jaipur", landmark: null, city: "Jaipur", state: "RJ", pincode: "302001", addressStatus: "OWNED" });
  });

  it("sends CURRES = PERMA with the home's status otherwise", () => {
    const a = cfAddresses({ ...fullLoan(), lives_at_install: false, home_address_status: "rented" });
    expect(a?.[1]).toEqual({ ...a?.[0], addrType: "CURRES" });
    expect(a?.map((x) => x.addressStatus)).toEqual(["RENTED", "RENTED", "OWNED"]);
  });

  it("is null when an address or a status can't be had", () => {
    expect(cfAddresses({ ...fullLoan(), aadhaar_address: "1 Test Road" })).toBeNull();
    expect(cfAddresses({ ...fullLoan(), install_city: null })).toBeNull();
    expect(cfAddresses({ ...fullLoan(), install_address_status: null })).toBeNull();
  });

  it("takes the install district for the city, and the co-applicant's address from theirs", () => {
    expect(cfInstallAddress({ ...fullLoan(), install_city: null, install_district: "Jaipur" })?.city).toBe("Jaipur");
    expect(cfPermAddress({ ...fullLoan(), aadhaar_address: null, borrower_address: "7 Park Lane, Jaipur, Rajasthan 302001" })?.line1).toBe("7 Park Lane");
    expect(cfCoappAddress({ ...fullLoan(), coapp_aadhaar_address: "9 Hill Road, Ajmer, Rajasthan 305001" })?.city).toBe("Ajmer");
    expect(cfCoappAddress({ ...fullLoan(), coapp_aadhaar_address: "9 Hill Road, Shastri Nagar 302001" })?.state).toBe("RJ");
  });
});

describe("cfUpDistrict", () => {
  it("gives Credit Fair's spelling, older names too", () => {
    expect(cfUpDistrict("Lucknow")).toBe("Lucknow");
    expect(cfUpDistrict("ALLAHABAD")).toBe("PrayagRaj");
    expect(cfUpDistrict("Prayagraj")).toBe("PrayagRaj");
    expect(cfUpDistrict("Faizabad")).toBe("Ayodhya");
    expect(cfUpDistrict("Etawah")).toBe("Etawa");
    expect(cfUpDistrict("Kanpur")).toBe("Kanpur Nagar");
    expect(cfUpDistrict("Noida")).toBe("Gautam Buddha Nagar");
    expect(cfUpDistrict("Hapur")).toBe("Hapur District");
    expect(cfUpDistrict("Rae Bareli")).toBe("Raebareli");
    expect(cfUpDistrict("Bhadohi")).toBe("Sant Ravidas Nagar Bhadohi");
  });

  it("is null for a district outside UP or nothing", () => {
    expect(cfUpDistrict("Jaipur")).toBeNull();
    expect(cfUpDistrict("")).toBeNull();
    expect(cfUpDistrict(null)).toBeNull();
    expect(new Set(CF_UP_DISTRICTS).size).toBe(CF_UP_DISTRICTS.length);
  });
});

describe("person and plant fields", () => {
  it("takes the father's name on file, else an S/O or D/O care-of, never W/O", () => {
    expect(cfFatherName({ borrower_father_name: "Ram Kumar", aadhaar_care_of: "S/O Other Name" }, "applicant")).toBe("Ram Kumar");
    expect(cfFatherName({ aadhaar_care_of: "S/O Ram Kumar" }, "applicant")).toBe("Ram Kumar");
    expect(cfFatherName({ coapp_aadhaar_care_of: "D/O Shyam Lal" }, "coapp")).toBe("Shyam Lal");
    expect(cfFatherName({ aadhaar_care_of: "W/O Ram Kumar" }, "applicant")).toBeNull();
    expect(cfFatherName({}, "coapp")).toBeNull();
  });

  it("reads a full Aadhaar number, a date of birth, the customer and system types", () => {
    expect(cfAadhaar12("1234 5678 9012")).toBe("123456789012");
    expect(cfAadhaar12("XXXX XXXX 9012")).toBeNull();
    expect(cfIsoDob(null, "12/04/1985")).toBe("1985-04-12");
    expect(cfIsoDob("", undefined)).toBeNull();
    expect([cfTypeOfCustomer({ plant_use_type: "Residential" }), cfTypeOfCustomer({ plant_use_type: "commercial" })]).toEqual([1, null]);
    expect([cfSolarPowerType("on_grid"), cfSolarPowerType("Off-Grid"), cfSolarPowerType("hybrid"), cfSolarPowerType(null)]).toEqual([1, 2, 3, null]);
  });
});

describe("the Credit Fair details check (stage 3 items)", () => {
  it("asks the K number, except for an off-grid plant", () => {
    expect(keys(cfMissing({ ...fullLoan(), ca_number: null }))).toEqual(["k_number"]);
    expect(cfMissing({ ...fullLoan(), ca_number: null, system_type: "off_grid" })).toEqual([]);
  });

  it("lists an address it can't read as missing", () => {
    expect(keys(cfMissing({ ...fullLoan(), aadhaar_address: "1 Test Road", coapp_aadhaar_address: "9 Hill Road, Ajmer, Rajasthan 305001" }))).toEqual(["perm_address"]);
    expect(keys(cfMissing({ ...fullLoan(), coapp_aadhaar_address: "9 Hill Road" }))).toEqual(["coapp_address"]);
  });

  it("asks the DISCOM of a grid-connected plant", () => {
    expect(keys(cfMissing({ ...fullLoan(), discom_name: " " }))).toEqual(["discom"]);
    expect(cfMissing({ ...fullLoan(), discom_name: null, ca_number: null, system_type: "off_grid" })).toEqual([]);
  });

  it("lists an installation address with no city as missing, and only the pincode while the PIN is wrong", () => {
    const noCity = { ...fullLoan(), install_city: null, install_district: null, ebill_address_line: "1 Test Road" };
    expect(keys(cfMissing(noCity))).toEqual(["install_address"]);
    expect(cfMissing({ ...noCity, install_address: "1 Test Road, Malviya Nagar, Jaipur" })).toEqual([]);
    expect(keys(cfMissing({ ...noCity, install_pincode: "30200" }))).toEqual(["install_pincode"]);
  });
});
