import { describe, expect, it } from "vitest";
import { parseBankStatement } from "../bank-statement";

// The Vision fallback for the bank document: a statement, a passbook page or a
// cancelled cheque (pointer 5, 23/12/2026). Made-up numbers and names.

describe("parseBankStatement", () => {
  it("reads a statement as before", () => {
    const f = parseBankStatement([
      "State Bank of India",
      "Account Statement",
      "Account Holder Name: Mrs. Sita Devi",
      "Account No: 30123456789",
      "IFSC: SBIN0001234",
      "Savings Account",
    ].join("\n"));
    expect(f.bank_name).toBe("State Bank of India");
    expect(f.account_no).toBe("30123456789");
    expect(f.ifsc).toBe("SBIN0001234");
    expect(f.account_holder).toBe("Sita Devi");
    expect(f.account_type).toBe("Savings");
  });

  it("reads a cheque's Hindi-labelled account number when the statement rules find none", () => {
    const f = parseBankStatement([
      "PAY",
      "खाता सं. 30123456789 302002003",
      "RUPEES",
      "IFSC SBIN0001234",
      "\"000123\" 302002003",
      "10",
    ].join("\n"));
    expect(f.account_no).toBe("30123456789");
    expect(f.ifsc).toBe("SBIN0001234");
    // No bank name printed: named from the IFSC.
    expect(f.bank_name).toBe("State Bank of India");
  });

  it("names a bank off the statement list from the cheque's IFSC", () => {
    const f = parseBankStatement([
      "INDIAN OVERSEAS BANK",
      "IFSC IOBA0001234",
      "A/c No. 123456789012",
      "PAY",
      "\"000123\" 600020011",
    ].join("\n"));
    expect(f.bank_name).toBe("Indian Overseas Bank");
    expect(f.account_no).toBe("123456789012");
    expect(f.ifsc).toBe("IOBA0001234");
  });

  it("never takes a CIF number under a masked account number as the account number", () => {
    const f = parseBankStatement([
      "State Bank of India",
      "A/c No: XXXX1234",
      "CIF No: 85012345678",
      "IFSC: SBIN0001234",
    ].join("\n"));
    expect(f.account_no).toBeNull();
    expect(f.ifsc).toBe("SBIN0001234");
  });

  it("never cuts an account number out of a longer number", () => {
    const f = parseBankStatement(["Transaction", "UTR 12345678901234567890", "Balance", "PAY", "RUPEES"].join("\n"));
    expect(f.account_no).toBeNull();
  });

  it("never takes a helpline or mobile number as the account number", () => {
    const f = parseBankStatement(["Customer care 18004251234", "Call 9876543210", "PAY", "RUPEES"].join("\n"));
    expect(f.account_no).toBeNull();
  });
});
