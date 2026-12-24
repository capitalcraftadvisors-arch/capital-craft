import { describe, expect, it } from "vitest";
import { parseProforma } from "../loan-docs";

// The quotation's Vision text reader (the fallback when Gemini reads nothing):
// the panel and inverter make, a name from the lists in the list's spelling.
describe("parseProforma brands", () => {
  it("reads each make on the line naming its part", () => {
    const f = parseProforma([
      "SHAKTI SOLAR ENERGY PVT LTD",
      "Quotation for 5 kW rooftop solar",
      "1. Solar PV Module 540 Wp Mono PERC - WAAREE",
      "2. Grid-tie Inverter 5 kW - Sungrow",
      "3. Structure - HDGI",
      "Grand Total 3,10,000",
    ].join("\n"));
    expect(f.panel_brand).toBe("Waaree");
    expect(f.inverter_brand).toBe("Sungrow");
    expect(f.total_project_cost).toBe(310000);
    expect(f.project_size).toBe(5);
  });

  it("reads both from one line, each from its own word on", () => {
    const f = parseProforma("Solar Panel: Adani Solar 545 Wp, Inverter: Waaree 5 kW");
    expect(f.panel_brand).toBe("Adani Solar");
    expect(f.inverter_brand).toBe("Waaree");
  });

  it("reads a make printed on the line below, not one below another part", () => {
    const f = parseProforma(["Solar Panels", "Rayzon Solar", "Inverter", "Structure Galvanised", "Growatt"].join("\n"));
    expect(f.panel_brand).toBe("Rayzon Solar");
    expect(f.inverter_brand).toBeNull();
  });

  it("takes each part's own make where one line names two parts", () => {
    const a = parseProforma("Growatt inverter with Waaree modules");
    expect(a.inverter_brand).toBe("Growatt");
    expect(a.panel_brand).toBe("Waaree");
    const b = parseProforma("Supply of Waaree 545Wp modules & Growatt 5 kW inverter");
    expect(b.panel_brand).toBe("Waaree");
    expect(b.inverter_brand).toBe("Growatt");
    expect(parseProforma("Inverter with Waaree modules").inverter_brand).toBeNull();
  });

  it("reads a make printed after the item's details", () => {
    expect(parseProforma("Solar Module 540 Wp Mono PERC, make: Adani Solar").panel_brand).toBe("Adani Solar");
  });

  it("reads no make from the letterhead under a title naming a part", () => {
    const f = parseProforma(["Solar Panel Quotation", "Waaree Energies - Authorised Franchise", "Total amount 2,00,000"].join("\n"));
    expect(f.panel_brand).toBeNull();
  });

  it("reads no make from the letterhead or when none is printed", () => {
    const f = parseProforma(["Loom Solar Pvt Ltd", "Solar module 540 Wp Tier 1", "On-grid inverter 3 kW", "Total amount 1,80,000"].join("\n"));
    expect(f.panel_brand).toBeNull();
    expect(f.inverter_brand).toBeNull();
    expect(parseProforma("").panel_brand).toBeNull();
  });
});
