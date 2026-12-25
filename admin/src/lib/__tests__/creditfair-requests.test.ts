import { describe, expect, it } from "vitest";
import type { CfLoan } from "../creditfair-map";
import {
  CF_DA_MAX_OVER, cfApprovedLender, cfBankBody, cfCoApplicantBody, cfConsentBody, cfCreateCustomerBody, cfDaBase, cfDaBody, cfDaError,
  cfEbillApplies, cfLenderDecided,
  cfEbillBody, cfOfferBody, cfPreviewSections, cfReferencesBody, cfReferencesError, cfUniqueCustomerId, type CfReference,
} from "../creditfair-requests";

// One loan with everything Credit Fair needs (dummy values only).
const loan = (): CfLoan => ({
  id: "11111111-1111-4111-8111-111111111111", loan_display_id: "CC-RES-00001",
  aadhaar_name: " Test Applicant ", borrower_name: "Other Name", aadhaar_care_of: "S/O Test Father",
  borrower_mobile: "9876543210", aadhaar_number: "1234 1234 1234", mobile_aadhaar_linked: true, aadhaar_linked_mobile: "9876543211",
  borrower_email: "test@example.com", aadhaar_gender: "Male", marital_status: "married", borrower_dob: null, aadhaar_dob: "12/04/1985",
  borrower_pan: "abcde1234f",
  aadhaar_address: "S/O Test Father, 12 Test Road, Malviya Nagar, Jaipur, Rajasthan - 302017",
  install_address: null, ebill_address_line: "12 Test Road", install_pincode: "302017", install_state: "Rajasthan", install_city: "Jaipur",
  install_address_status: "owned", lives_at_install: true, home_address_status: null,
  employment_type: "salaried", profession: "Private Sector", organization_name: "Test Pvt Ltd", monthly_income: 50000.4, annual_income: null,
  bill_on_applicant_name: false, coapp_name: "Test Coapp", coapp_mobile: "9876543212", coapp_email: "coapp@example.com",
  coapp_aadhaar_gender: "Female", coapp_marital_status: null, coapp_dob: "05/07/1987", coapp_pan: "abcde1235f",
  coapp_relation: "Spouse", coapp_aadhaar_number: "4321 4321 4321",
  coapp_aadhaar_address: "W/O Test Applicant, 12 Test Road, Malviya Nagar, Jaipur, Rajasthan - 302017",
  coapp_employment_type: "housewife", coapp_organization_name: "Test Home", coapp_monthly_income: 12000,
  project_size: 3.3, project_size_unit: "kw", total_project_cost: 200000.6, central_subsidy: 78000, state_subsidy: 17000.4,
  loan_amount_required: 150000.5, monthly_bill_amount: 2500.4, panel_brand: "Waaree", inverter_brand: "Sungrow",
  plant_use_type: "residential", system_type: "on_grid", discom_name: "JVVNL", ca_number: " 210012345678 ",
  consent_at: "2026-12-23T05:00:00.000Z", consent_ip: "203.0.113.5",
  bank_account_holder: "Test Applicant", bank_name: "Test Bank", bank_branch: "Malviya Nagar", bank_account_no: 123456789012,
  bank_ifsc: "test0001234", bank_account_type: "Savings",
});

const input = { offerId: 3, uniqueCustomerId: "CC-RES-00001", productName: "Test Solar Loan", centreId: 12 };
const perm = { addrLine1: "12 Test Road", addrLine2: "Malviya Nagar", landmark: null, city: "Jaipur", state: "RJ", pincode: "302017", addressStatus: "OWNED" };
const install = { addrLine1: "12 Test Road", addrLine2: "Jaipur", landmark: null, city: "Jaipur", state: "RJ", pincode: "302017", addressStatus: "OWNED" };

describe("cfCreateCustomerBody", () => {
  it("builds every key, the optional ones null, money in whole rupees", () => {
    const { body, problems } = cfCreateCustomerBody(loan(), input);
    expect(problems).toEqual([]);
    expect(body).toEqual({
      name: "Test Applicant", nameChange: false, fatherName: "Test Father", communicationMobileNumber: "9876543210",
      aadharNumber: "123412341234", isCommunicationMobileNumberAadharLinked: true, aadharLinkedMobileNumber: null,
      email: "test@example.com", gender: "M", maritalStatus: "M", dateofBirth: "1985-04-12", panNumber: "ABCDE1234F",
      applicantReligion: null, preferredLanguage: "EN", centreID: 12, uniqueCustomerId: "CC-RES-00001",
      inverterToBeInstalled: "Other", panelToBeInstalled: "Waaree", monthlyPowerBill: 2500, kwInstallation: 3.3,
      grossProjectValue: 200001, subsidyAmount: 95000, typeOfCustomer: 1, solarPowerType: 1, typeOfCustomerApplication: "Individual",
      coApplicant: { name: "Test Coapp", phone: "9876543212", email: "coapp@example.com", gender: "F", maritalStatus: "M", dateofBirth: "1987-07-05", panNumber: "ABCDE1235F" },
      addresses: [{ addrType: "PERMA", ...perm }, { addrType: "CURRES", ...install }, { addrType: "INSTALLATION", ...install }],
      references: [{ name: null, phone: null, relation: null }, { name: null, phone: null, relation: null }],
      profession: {
        professionType: "S",
        professionDetails: {
          company: "Test Pvt Ltd", companyEmail: null, companyPhone: null, monthlyIncome: 50000, designation: null, department: null,
          companyAddress: null, landmark: null, city: null, state: null, pincode: null,
        },
      },
      ebillDetails: { customer_id: "210012345678", service_provider: "JAIPUR", district: null },
      loanAmount: 150001, offerId: 3, productName: "Test Solar Loan",
    });
  });

  it("sends {} without a co-applicant, the Aadhaar-linked mobile when the flag is off, and null for what we lack", () => {
    const { body } = cfCreateCustomerBody({ ...loan(), bill_on_applicant_name: true, mobile_aadhaar_linked: false, aadhaar_number: "XXXX XXXX 1234",
      central_subsidy: null, state_subsidy: null, plant_use_type: "commercial", system_type: null }, { ...input, productName: null, centreId: null });
    expect(body.coApplicant).toEqual({});
    expect(body.aadharLinkedMobileNumber).toBe("9876543211");
    expect(body.aadharNumber).toBeNull();
    expect(body.subsidyAmount).toBe(0);
    expect([body.typeOfCustomer, body.solarPowerType, body.centreID, body.productName]).toEqual([null, null, null, null]);
  });

  it("sends the UP district only for UPPCL, and no e-bill details off-grid or without a K number", () => {
    const up = { ...loan(), install_state: "Uttar Pradesh", discom_name: "PVVNL", install_district: "Allahabad", aadhaar_address: "12 Test Road, Civil Lines, Prayagraj, Uttar Pradesh 211001", install_pincode: "211001" };
    expect(cfCreateCustomerBody(up, input).body.ebillDetails).toEqual({ customer_id: "210012345678", service_provider: "UPPCL", district: "PrayagRaj" });
    expect(cfCreateCustomerBody({ ...loan(), system_type: "off_grid" }, input).body.ebillDetails).toBeNull();
    expect(cfCreateCustomerBody({ ...loan(), ca_number: "" }, input).body.ebillDetails).toBeNull();
  });

  it("lists what it can't make, and sends no addresses then", () => {
    const { body, problems } = cfCreateCustomerBody({ ...loan(), aadhaar_address: "12 Test Road", install_city: null }, input);
    expect(body.addresses).toEqual([]);
    expect(problems).toEqual(["The permanent address can't be read.", "The installation address can't be read."]);
    expect(cfCreateCustomerBody({ ...loan(), install_address_status: null }, input).problems).toEqual(["The house details are missing."]);
  });

  it("uses the display id as our customer id, else the row id", () => {
    expect(cfUniqueCustomerId(loan())).toBe("CC-RES-00001");
    expect(cfUniqueCustomerId({ ...loan(), loan_display_id: null })).toBe("11111111-1111-4111-8111-111111111111");
  });
});

describe("cfCoApplicantBody", () => {
  it("sends the co-applicant, married to the applicant, income as text", () => {
    const { body, problems } = cfCoApplicantBody(loan(), "NB0000001");
    expect(problems).toEqual([]);
    expect(body).toEqual({
      application_number: "NB0000001",
      coApplicant: {
        name: "Test Coapp", phone: "9876543212", email: "coapp@example.com", gender: "F", dateofBirth: "1987-07-05",
        relationShip: "spouse", fatherName: null, aadhar: "432143214321", panNumber: "ABCDE1235F", addressStatus: "OWNED",
        address: "12 Test Road, Malviya Nagar", landmark: null, city: "Jaipur", state: "RJ", pincode: "302017",
        employmentStatus: "HOUSEWIFE", designation: null, workExperience: null, companyName: "Homemaker", taxResidency: "Domestic",
        monthlyIncome: "0",
      },
    });
  });

  it("sends the company name and income every time (Credit Fair's answer)", () => {
    const co = (over: Record<string, unknown>) => cfCoApplicantBody({ ...loan(), ...over }, "NB0000001").body.coApplicant as Record<string, unknown>;
    expect(co({ employment_type: "pensioner" })).toMatchObject({ companyName: "Homemaker", monthlyIncome: "0" });
    expect(co({ coapp_employment_type: "unemployed" })).toMatchObject({ employmentStatus: "UNEMPLOYED", companyName: "Homemaker", monthlyIncome: "0" });
    expect(co({ coapp_employment_type: "salaried" })).toMatchObject({ companyName: "Test Home", monthlyIncome: "12000" });
    expect(co({ coapp_employment_type: "salaried", coapp_monthly_income: null })).toMatchObject({ monthlyIncome: null });
    expect(co({ coapp_employment_type: null })).toMatchObject({ companyName: null, monthlyIncome: null });
  });

  it("sends a homemaker or not working applicant's company as Homemaker (Credit Fair's answer)", () => {
    const prof = (over: Record<string, unknown>) => (cfCreateCustomerBody({ ...loan(), ...over }, input).body.profession as { professionType: string; professionDetails: Record<string, unknown> });
    expect(prof({ employment_type: "housewife", organization_name: null })).toMatchObject({ professionType: "H", professionDetails: { company: "Homemaker" } });
    expect(prof({ employment_type: "unemployed", organization_name: "Old Firm" })).toMatchObject({ professionType: "U", professionDetails: { company: "Homemaker" } });
    expect(prof({ employment_type: "salaried", organization_name: " Acme Ltd " }).professionDetails.company).toBe("Acme Ltd");
  });

  it("can't send a gender Credit Fair has no code for", () => {
    expect(cfCoApplicantBody({ ...loan(), coapp_aadhaar_gender: "Transgender" }, "NB0000001").problems).toEqual(["Credit Fair takes only male or female (co-applicant)"]);
    expect(cfCreateCustomerBody({ ...loan(), aadhaar_gender: "Transgender" }, input).problems).toEqual(["Credit Fair takes only male or female"]);
  });

  it("lists what is missing", () => {
    expect(cfCoApplicantBody({ ...loan(), bill_on_applicant_name: true }, "NB0000001").problems).toEqual(["This loan has no co-applicant."]);
    expect(cfCoApplicantBody({ ...loan(), coapp_aadhaar_address: "9 Hill Road" }, "NB0000001").problems).toEqual(["The co-applicant's address can't be read."]);
    expect(cfCoApplicantBody({ ...loan(), lives_at_install: null }, "NB0000001").problems).toEqual(["The house details are missing."]);
  });
});

describe("cfBankBody", () => {
  it("sends the account, a salary account as SA with salaryAccount true", () => {
    expect(cfBankBody(loan(), 1001)).toEqual({
      body: { cif: 1001, accountHolder: "Test Applicant", bankBranch: "Malviya Nagar", bankName: "Test Bank", accountNumber: "123456789012",
        accountType: "SA", bankIfsc: "TEST0001234", salaryAccount: false },
      problems: [],
    });
    const salary = cfBankBody({ ...loan(), bank_account_type: "Salary" }, 1001).body;
    expect([salary.accountType, salary.salaryAccount]).toEqual(["SA", true]);
  });

  it("needs the CIF and an account type", () => {
    expect(cfBankBody(loan(), 0).problems).toEqual(["Credit Fair's customer number (CIF) is missing."]);
    expect(cfBankBody({ ...loan(), bank_account_type: "Fixed Deposit" }, 1001).problems).toEqual(["The account type is missing."]);
  });
});

describe("cfEbillBody", () => {
  it("sends the K number and DISCOM", () => {
    expect(cfEbillApplies(loan())).toBe(true);
    expect(cfEbillBody(loan(), "NB0000001")).toEqual({
      body: { application_number: "NB0000001", customer_id: "210012345678", mobile_number: "9876543210", monthly_bill_amount: 2500,
        service_provider: "JAIPUR", district: null, other_service_provider: null },
      problems: [],
    });
  });

  it("names a DISCOM not on their list as other_service_provider", () => {
    const b = cfEbillBody({ ...loan(), discom_name: "TANGEDCO" }, "NB0000001");
    expect([b?.body.service_provider, b?.body.other_service_provider]).toEqual(["OTH", "TANGEDCO"]);
    expect(cfEbillBody({ ...loan(), discom_name: "" }, "NB0000001")?.problems).toEqual(["The DISCOM name is missing."]);
  });

  it("is null off-grid or without a K number", () => {
    expect(cfEbillBody({ ...loan(), system_type: "off_grid" }, "NB0000001")).toBeNull();
    expect(cfEbillBody({ ...loan(), ca_number: null }, "NB0000001")).toBeNull();
    expect(cfEbillApplies({ ...loan(), system_type: "hybrid" })).toBe(true);
  });
});

describe("cfConsentBody", () => {
  it("sends both applicant type keys and no location keys while the row has no such columns", () => {
    expect(cfConsentBody(loan(), "NB0000001")).toEqual({
      body: { applicationNo: "NB0000001", applicantType: 1, applicant_type: 1, cif: null, ip: "203.0.113.5", status: "success" },
      problems: [],
    });
  });

  it("sends the applicant's CIF from Create", () => {
    expect(cfConsentBody(loan(), "NB0000001", 9617).body.cif).toBe(9617);
    expect(cfConsentBody(loan(), "NB0000001", 0).body.cif).toBeNull();
    expect(cfConsentBody(loan(), "NB0000001", Number.NaN).body.cif).toBeNull();
  });

  it("adds latitude / longitude once the row has the columns", () => {
    const b = cfConsentBody({ ...loan(), consent_lat: 26.9, consent_lng: null }, "NB0000001").body;
    expect([b.latitude, b.longitude]).toEqual(["26.9", null]);
  });

  it("needs the consent on file", () => {
    expect(cfConsentBody({ ...loan(), consent_at: null, consent_ip: null }, "NB0000001")).toMatchObject({
      body: { ip: null }, problems: ["The customer's consent is not on file."],
    });
  });
});

describe("references", () => {
  const r1: CfReference = { name: "Test Ref One", phone: "9876543213", relation: "Friend" };
  const r2: CfReference = { name: "Test Ref Two", phone: "9876543214", relation: "Neighbour" };

  it("takes one or two complete references with different mobiles", () => {
    expect(cfReferencesError([r1])).toBeNull();
    expect(cfReferencesError([r1, r2])).toBeNull();
    expect(cfReferencesError([])).toBe("Add one or two references.");
    expect(cfReferencesError([r1, r2, r1])).toBe("Add one or two references.");
    expect(cfReferencesError([{ ...r1, name: "Al" }])).toBe("Enter each reference's name.");
    expect(cfReferencesError([{ ...r1, phone: "12345" }])).toBe("Enter a 10-digit mobile for each reference.");
    expect(cfReferencesError([{ ...r1, relation: " " }])).toBe("Enter each reference's relation.");
    expect(cfReferencesError([r1, { ...r2, phone: r1.phone }])).toBe("The two references need different mobiles.");
  });

  it("sends them under relationship", () => {
    expect(cfReferencesBody("NB0000001", [r1])).toEqual({
      applicationNo: "NB0000001", references: [{ name: "Test Ref One", phone: "9876543213", relationship: "Friend" }],
    });
  });
});

describe("DA confirmation", () => {
  it("takes up to the base + 10,000", () => {
    expect(CF_DA_MAX_OVER).toBe(10_000);
    expect(cfDaError(160000, 150000)).toBeNull();
    expect(cfDaError(160000.4, 150000)).toBeNull();
    expect(cfDaError(160001, 150000)).toBe("Enter up to ₹1,60,000.");
    expect(cfDaError(0, 150000)).toBe("Enter the sanctioned amount.");
    expect(cfDaError(150000, null)).toBe("The sanctioned amount isn't saved yet.");
  });

  it("the base is the checked sanctioned amount, never above Credit Fair's approved amount", () => {
    expect(cfDaBase(150000, null)).toBe(150000);
    expect(cfDaBase("150000", undefined)).toBe(150000);
    expect(cfDaBase(150000, 140000)).toBe(140000);
    expect(cfDaBase(150000, 900000)).toBe(150000);
    expect(cfDaBase(150000, 0)).toBe(150000);
    expect(cfDaBase(null, 140000)).toBeNull();
    expect(cfDaBase(0, 140000)).toBeNull();
  });

  it("goes only when Credit Fair is the lender the team approved", () => {
    const approved = { approved_at: "2026-12-20T10:00:00Z", rejected_at: null };
    expect(cfApprovedLender({ ...loan(), approved_lender: "creditfair" }, approved)).toBe(true);
    expect(cfApprovedLender({ ...loan(), approved_lender: "solfin" }, approved)).toBe(false);
    expect(cfApprovedLender({ ...loan(), approved_lender: "creditfair" }, null)).toBe(false);
    expect(cfApprovedLender({ ...loan(), approved_lender: "creditfair" }, { ...approved, rejected_at: "2026-12-21T10:00:00Z" })).toBe(false);
    expect(cfLenderDecided(null)).toBeNull();
    expect(cfLenderDecided({ approved_at: null, rejected_at: null })).toBeNull();
    expect(cfLenderDecided(approved)).toBe("Credit Fair has already approved this application.");
    expect(cfLenderDecided({ approved_at: null, rejected_at: "2026-12-21T10:00:00Z" })).toBe("Credit Fair has already rejected this application.");
  });

  it("sends whole rupees", () => {
    expect(cfDaBody({ applicationNo: "NB0000001", amount: 150000.6, approverName: " Test Approver ", approverDesignation: "Manager", approvedDate: "2026-12-24" }))
      .toEqual({ applicationNo: "NB0000001", sanctionLoanAmount: 150001, approverName: "Test Approver", approverDesignation: "Manager", approvedDate: "2026-12-24" });
  });
});

describe("cfOfferBody", () => {
  it("sends an all-digit id as a number, else as text", () => {
    expect(cfOfferBody("NB0000001", "12")).toEqual({ applicationLoanNo: "NB0000001", offer_id: 12 });
    expect(cfOfferBody("NB0000001", "1_a")).toEqual({ applicationLoanNo: "NB0000001", offer_id: "1_a" });
  });
});

describe("cfPreviewSections", () => {
  const rowsOf = (title: string, l: CfLoan = loan()) => Object.fromEntries(cfPreviewSections(l).find((s) => s.title === title)?.rows ?? []);

  it("lists the sections in order, the e-bill only on the grid", () => {
    expect(cfPreviewSections(loan()).map((s) => s.title))
      .toEqual(["Applicant", "Work", "Addresses", "Co-applicant", "Solar system", "Loan", "Bank", "Electricity bill", "Consent"]);
    expect(cfPreviewSections({ ...loan(), bill_on_applicant_name: true, system_type: "off_grid" }).map((s) => s.title))
      .toEqual(["Applicant", "Work", "Addresses", "Solar system", "Loan", "Bank", "Consent"]);
  });

  it("masks the Aadhaar, shows dates DD/MM/YYYY, money in rupees and — when empty", () => {
    const a = rowsOf("Applicant");
    expect(a.Aadhaar).toBe("xxxxxxxx1234");
    expect(a["Date of birth"]).toBe("12/04/1985");
    expect(a["Aadhaar-linked mobile"]).toBe("—");
    expect(a["Father's name"]).toBe("Test Father");
    expect(JSON.stringify(cfPreviewSections(loan()))).not.toContain("123412341234");
    expect(rowsOf("Loan")["Loan amount"]).toBe("₹1,50,001");
    expect(rowsOf("Solar system")["System size"]).toBe("3.3 kW");
  });

  it("shows the addresses with the house details", () => {
    const a = rowsOf("Addresses");
    expect(a.Permanent).toBe("12 Test Road, Malviya Nagar, Jaipur, RJ 302017 · Owned");
    expect(a.Installation).toBe("12 Test Road, Jaipur, RJ 302017 · Owned");
  });

  it("shows a DISCOM not on their list with its name", () => {
    expect(rowsOf("Electricity bill", { ...loan(), discom_name: "TANGEDCO" }).DISCOM).toBe("TANGEDCO (OTH)");
    expect(rowsOf("Electricity bill")["K number"]).toBe("210012345678");
  });
});
