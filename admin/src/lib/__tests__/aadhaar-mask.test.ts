import { describe, expect, it } from "vitest";
import { AADHAAR_INVALID, maskAadhaar, normalizeAadhaar } from "../aadhaar-mask";

describe("maskAadhaar", () => {
  it("hides all but the last 4 digits", () => {
    expect(maskAadhaar("123456789012")).toBe("xxxxxxxx9012");
  });

  it("ignores spaces and dashes in the number", () => {
    expect(maskAadhaar("1234 5678 9012")).toBe("xxxxxxxx9012");
    expect(maskAadhaar("1234-5678-9012")).toBe("xxxxxxxx9012");
  });

  it("is null unless there are exactly 12 digits", () => {
    expect(maskAadhaar("12345678901")).toBeNull();
    expect(maskAadhaar("1234567890123")).toBeNull();
    expect(maskAadhaar("xxxx xxxx 9012")).toBeNull(); // already masked
    expect(maskAadhaar("")).toBeNull();
    expect(maskAadhaar(null)).toBeNull();
    expect(maskAadhaar(undefined)).toBeNull();
  });
});

describe("normalizeAadhaar", () => {
  const FULL = "123456789012";

  it("stores 12 digits as the full number + its masked copy", () => {
    expect(normalizeAadhaar(FULL)).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("1234 5678 9012")).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("1234-5678-9012", "999999999999")).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
  });

  it("masked input keeps the stored full number when its last 4 match", () => {
    expect(normalizeAadhaar("xxxxxxxx9012", FULL)).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("XXXX XXXX 9012", FULL)).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("********9012", "1234 5678 9012")).toEqual({ number: FULL, masked: "xxxxxxxx9012" });
  });

  it("masked input clears the full number when the last 4 differ or none is stored", () => {
    expect(normalizeAadhaar("xxxxxxxx1111", FULL)).toEqual({ number: null, masked: "xxxxxxxx1111" });
    expect(normalizeAadhaar("xxxxxxxx9012")).toEqual({ number: null, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("xxxxxxxx9012", null)).toEqual({ number: null, masked: "xxxxxxxx9012" });
  });

  it("never treats a masked value on file as a full number", () => {
    expect(normalizeAadhaar("xxxxxxxx9012", "xxxxxxxx9012")).toEqual({ number: null, masked: "xxxxxxxx9012" });
    expect(normalizeAadhaar("xxxxxxxx9012", "9012")).toEqual({ number: null, masked: "xxxxxxxx9012" });
  });

  it("empty input gives both columns null", () => {
    expect(normalizeAadhaar("")).toEqual({ number: null, masked: null });
    expect(normalizeAadhaar("   ", FULL)).toEqual({ number: null, masked: null });
    expect(normalizeAadhaar(null)).toEqual({ number: null, masked: null });
    expect(normalizeAadhaar(undefined)).toEqual({ number: null, masked: null });
  });

  it("rejects anything else (4 digits, 11 or 13 digits, letters)", () => {
    for (const bad of ["9012", "12345678901", "1234567890123", "xxxx9012", "abcd efgh 9012", "xxxxxxxx901"]) {
      expect(normalizeAadhaar(bad, FULL), bad).toEqual({ error: AADHAAR_INVALID });
    }
  });
});
