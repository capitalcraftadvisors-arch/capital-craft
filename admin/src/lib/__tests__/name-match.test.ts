import { describe, expect, it } from "vitest";
import { nameReadable, nameTokens, namesLikelySame, personNameOnly, relationOf } from "../name-match";

// Made-up Indian names, as printed on e-bills, Aadhaar and PAN cards (pointer 4, 23/12/2026).

describe("personNameOnly", () => {
  it("drops the titles and the relation part with everything after it", () => {
    expect(personNameOnly("Mrs. Sita Devi W/O Ram")).toBe("Sita Devi");
    expect(personNameOnly("SITA DEVI W/0 RAM")).toBe("SITA DEVI");
    expect(personNameOnly("Sita Devi WO Ram")).toBe("Sita Devi");
    expect(personNameOnly("Sita Devi w / o Ram")).toBe("Sita Devi");
    expect(personNameOnly("SITA DEVI W.O. RAM")).toBe("SITA DEVI");
    expect(personNameOnly("Sita Devi W\\O Ram")).toBe("Sita Devi");
    expect(personNameOnly("Sita Devi, wife of Ram Kumar")).toBe("Sita Devi");
    expect(personNameOnly("Rekha daughter of Ramesh")).toBe("Rekha");
    expect(personNameOnly("RAM S/O SHYAM")).toBe("RAM");
    expect(personNameOnly("Ram Kumar H/O Sita Devi")).toBe("Ram Kumar");
    expect(personNameOnly("SH. RAM KUMAR")).toBe("RAM KUMAR");
    expect(personNameOnly("SMT.SITADEVI W/O RAM")).toBe("SITADEVI");
    expect(personNameOnly("Mrs.Sita Devi")).toBe("Sita Devi");
    expect(personNameOnly("Late Shri Mohan Lal")).toBe("Mohan Lal");
    expect(personNameOnly("M/S Sharma Traders")).toBe("Sharma Traders");
  });

  it("drops the forms OCR and Hindi bills print: W O, WD/O, 5/O, PATNI / PUTRA / PUTRI", () => {
    expect(personNameOnly("Sita Devi W O Ram")).toBe("Sita Devi");
    expect(personNameOnly("Sita Devi WD/O Ram Kumar")).toBe("Sita Devi");
    expect(personNameOnly("Sita Devi Wd/o Ram")).toBe("Sita Devi");
    expect(personNameOnly("Sita Devi widow of Ram")).toBe("Sita Devi");
    expect(personNameOnly("RAM 5/O SHYAM LAL")).toBe("RAM");
    expect(personNameOnly("SITA DEVI PATNI RAM KUMAR")).toBe("SITA DEVI");
    expect(personNameOnly("Mohan Putra Shyam Lal")).toBe("Mohan");
    // A surname Patni (nothing after it), a W initial before a name: kept.
    expect(personNameOnly("Ashok Patni")).toBe("Ashok Patni");
    expect(personNameOnly("W Om Prakash")).toBe("W Om Prakash");
  });

  it("keeps what follows a relation part the name starts with (an Aadhaar care-of)", () => {
    expect(personNameOnly("S/O Ram Prasad")).toBe("Ram Prasad");
    expect(personNameOnly("C/O: Ram Prasad")).toBe("Ram Prasad");
    expect(personNameOnly("W/O - Shri Ram Prasad")).toBe("Ram Prasad");
    expect(personNameOnly("S/O Ram Prasad S/O Hari Ram")).toBe("Ram Prasad");
  });

  it("leaves names that only start like a title alone", () => {
    for (const n of ["Draupadi", "Shyam Lal", "Latesh", "Srinivas", "Mrinal", "Smita", "Kumar Gaurav", "Dolly", "Sonu"]) {
      expect(personNameOnly(n)).toBe(n);
    }
  });

  it("is empty for nothing", () => {
    expect(personNameOnly("")).toBe("");
    expect(personNameOnly(null)).toBe("");
    expect(personNameOnly(undefined)).toBe("");
    expect(personNameOnly("Mr.")).toBe("");
  });
});

describe("relationOf", () => {
  it("names the relation a care-of starts with, null for a person's own name", () => {
    expect(relationOf("W/O Ram Kumar")).toBe("w");
    expect(relationOf("W/0 Ram Kumar")).toBe("w");
    expect(relationOf("W.O. Ram Kumar")).toBe("w");
    expect(relationOf("W\\O Ram Kumar")).toBe("w");
    expect(relationOf("Wife of Ram Kumar")).toBe("w");
    expect(relationOf("WD/O Ram Kumar")).toBe("w");
    expect(relationOf("S/O Ram Prasad")).toBe("s");
    expect(relationOf("5/O Ram Prasad")).toBe("s");
    expect(relationOf("C/O: Ram Prasad")).toBe("c");
    expect(relationOf("D/O Ramesh")).toBe("d");
    expect(relationOf("Sita Devi W/O Ram")).toBeNull();
    expect(relationOf("Shyam Lal")).toBeNull();
    expect(relationOf("")).toBeNull();
  });
});

describe("nameTokens", () => {
  it("lower case, 2+ letters, spellings folded", () => {
    expect(nameTokens("Smt. Seeta Devi W/O Ram")).toEqual(["sita", "devi"]);
    expect(nameTokens("R K Sharma")).toEqual(["sharma"]);
    expect(nameTokens("Om Prakash")).toEqual(["om", "prakash"]);
    expect(nameTokens("Mohd Rafiq")).toEqual(nameTokens("Mohammed Rafiq"));
    expect(nameTokens("Lakshmi")).toEqual(nameTokens("Laxmi"));
  });
});

describe("namesLikelySame", () => {
  it.each([
    ["Mrs. Sita Devi W/O Ram", "Mrs Sita Devi"],
    ["MRS.SITA DEVI W/O RAM", "SITA DEVI"],
    ["SMT.SITADEVI W/O RAM", "Sita Devi"],
    ["Sita Devi", "SITADEVI SHARMA"],
    ["RAMMOHAN", "Ram Mohan"],
    ["SMT SEETA DEVI", "Sita Devi"],
    ["Pooja Sharma", "Puja Sharma"],
    ["Lakshmi Devi", "Laxmi Devi"],
    ["Mohd Rafiq", "Mohammad Rafiq"],
    ["Late Shri Mohan Lal", "Mohan Lal"],
    ["Kumari Rekha D/O Ramesh", "Rekha"],
    ["M/S Sharma Traders", "Sharma Traders"],
    ["S/O Ram Prasad", "Ram Prasad"],
    ["Sita Devi", "Sita Devi Sharma"],
    ["Ram Prasad", "Ram Kumar"],   // given name
    ["R K Sharma", "Ram Kumar Sharma"], // initials
    ["SH. R.K. SHARMA", "Rajesh Kumar Sharma"],
    ["S. Devi", "Sita Devi"],
    ["Md Salim", "Mohammed Salim Khan"],
    ["Syed Ali Hasan", "Ali Hasan"],
    ["SHARMA RAM KUMAR", "Ram Kumar Sharma"],
    ["", "Ram"],                   // unreadable never blocks
  ])("%s ~ %s", (a, b) => {
    expect(namesLikelySame(a, b)).toBe(true);
    expect(namesLikelySame(b, a)).toBe(true);
  });

  it.each([
    ["Sita Devi W/O Ram", "Ram"],         // the husband is not the bill owner
    ["Sita Devi wife of Ram", "Ram"],
    ["SITA DEVI W/0 RAM", "Ram Kumar"],
    ["RAM S/O SHYAM", "Shyam"],
    ["Sunil Kumar", "Anil Kumar"],
    ["Surendra Singh Gaur", "Kiran Devi Kanwar Singh"], // a shared surname only
    ["Ravi", "Sravi Kumar"],
    ["Amit", "Sumit"],
    // A leading Md / Mohd / Syed is not the given name.
    ["Md Salim", "Mohd Rafiq"],
    ["MOHAMMED ALI", "MD SALIM KHAN"],
    ["Mohd. Salim S/O Mohd. Rafiq", "Mohd Rafiq"],
    ["Syed Ali", "Syed Rafiq Ahmed"],
    // One shared word (a surname) is not enough, also when one side has only it.
    ["R K Sharma", "Sunita Sharma"],
    ["S. Devi", "Kamla Devi"],
    ["Sri Devi", "Kamla Devi"],
    ["Shri Kumar", "Anil Kumar"],
    // The relative named after W O / WD/O / PATNI is not the bill owner.
    ["Sita Devi W O Ram Kumar", "Ram Kumar"],
    ["Sita Devi WD/O Ram Kumar", "Ram Kumar"],
    ["SITA DEVI PATNI RAM KUMAR", "Ram Kumar"],
    ["RAM 5/O SHYAM LAL", "Shyam Lal"],
  ])("%s is not %s", (a, b) => {
    expect(namesLikelySame(a, b)).toBe(false);
    expect(namesLikelySame(b, a)).toBe(false);
  });
});

describe("nameReadable", () => {
  it("needs a word and 3+ characters", () => {
    expect(nameReadable("Mr.")).toBe(false);
    expect(nameReadable("Mrs")).toBe(false);
    expect(nameReadable("")).toBe(false);
    expect(nameReadable(null)).toBe(false);
    // Only a relative's name (the holder's own name was lost): not readable.
    expect(nameReadable("W/O Ram")).toBe(false);
    expect(nameReadable("W/O RAM KUMAR")).toBe(false);
    expect(nameReadable("Sita Devi")).toBe(true);
  });
});
