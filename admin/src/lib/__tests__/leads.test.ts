import { describe, expect, it, vi } from "vitest";

vi.mock("../supabase", () => ({ supabase: vi.fn() }));          // no database in a unit test
vi.mock("../auth", () => ({ getBusiness: () => null }));
vi.mock("../dashboard-v2", () => ({ dashboardChanged: vi.fn() }));

import { LEAD_STATUSES_V3, WON_MOVE_MS, followUpTone, inLeads, leadStatusLabel, nextLeadMove, wonMoveIn, wonMoveText } from "../leads";

const T = Date.parse("2026-12-24T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const won = (at: number | null) => ({ status: "won" as const, won_at: at === null ? null : iso(at) });

describe("wonMoveIn: ms until a Quotation won lead leaves Leads", () => {
  it("is null for any other status", () => {
    expect(wonMoveIn({ status: "quoted", won_at: null }, T)).toBeNull();
  });
  it("is null for Quotation won still waiting for its quotation", () => {
    expect(wonMoveIn(won(null), T)).toBeNull();
  });
  it("counts down from the stamp", () => {
    expect(wonMoveIn(won(T), T + 60_000)).toBe(WON_MOVE_MS - 60_000);
  });
  it("is null for a bad date", () => {
    expect(wonMoveIn({ status: "won", won_at: "not a date" }, T)).toBeNull();
  });
});

describe("inLeads: is the lead on the Leads page", () => {
  it("keeps every other status (Quotation sent and Follow up stay)", () => {
    for (const status of ["new", "contacted", "follow_up", "quoted", "lost"] as const) {
      expect(inLeads({ status, won_at: null }, T)).toBe(true);
    }
  });
  it("keeps Quotation won for 5 minutes", () => {
    expect(inLeads(won(T), T + 4 * 60_000 + 59_000)).toBe(true);
  });
  it("moves it at 5 minutes", () => {
    expect(inLeads(won(T), T + 5 * 60_000)).toBe(false);
  });
  it("and after", () => {
    expect(inLeads(won(T), T + 60 * 60_000)).toBe(false);
  });
  it("keeps a Won with no stamp (another company's, or waiting for its quotation)", () => {
    expect(inLeads(won(null), T + 60 * 60_000)).toBe(true);
  });
});

describe("nextLeadMove: the page's one timer", () => {
  it("is the soonest lead still to move", () => {
    const rows = [won(T), won(T + 120_000), { status: "quoted" as const, won_at: null }, won(T - 10 * 60_000)];
    expect(nextLeadMove(rows, T + 60_000)).toBe(240_000);
  });
  it("is null when none will move", () => {
    expect(nextLeadMove([won(T - 10 * 60_000), { status: "new", won_at: null }, won(null)], T)).toBeNull();
  });
  it("is null for no leads", () => {
    expect(nextLeadMove([], T)).toBeNull();
  });
});

describe("leadStatusLabel", () => {
  it("calls Won Quotation won for flow v3 only", () => {
    expect(leadStatusLabel("won", true)).toBe("Quotation won");
    expect(leadStatusLabel("won", false)).toBe("Won");
    expect(leadStatusLabel("quoted", true)).toBe("Quotation sent");
  });
});

describe("LEAD_STATUSES_V3", () => {
  it("has Quotation won right after Quotation sent", () => {
    expect(LEAD_STATUSES_V3).toEqual(["new", "contacted", "follow_up", "quoted", "won", "lost"]);
  });
});

describe("wonMoveText", () => {
  it("says 5 minutes by default", () => {
    expect(wonMoveText("Ramesh")).toBe("Ramesh moves to Quotations in 5 minutes.");
  });
  it("rounds up to whole minutes, at least 1", () => {
    expect(wonMoveText("Ramesh", 60_000)).toBe("Ramesh moves to Quotations in 1 minute.");
    expect(wonMoveText("Ramesh", 61_000)).toBe("Ramesh moves to Quotations in 2 minutes.");
    expect(wonMoveText("Ramesh", 0)).toBe("Ramesh moves to Quotations in 1 minute.");
  });
  it("names the lead when there is no name", () => {
    expect(wonMoveText("  ")).toBe("The lead moves to Quotations in 5 minutes.");
  });
});

describe("followUpTone", () => {
  const today = "2026-12-24";
  it("is muted with no date", () => {
    expect(followUpTone(null, today)).toBe("text-text-mid");
  });
  it("is red before today, amber today, plain later", () => {
    expect(followUpTone("2026-12-23", today)).toContain("text-red-600");
    expect(followUpTone("2026-12-24", today)).toContain("text-amber-700");
    expect(followUpTone("2026-12-25", today)).toBe("text-text");
  });
  it("is muted for a closed lead", () => {
    expect(followUpTone("2026-12-23", today, true)).toBe("text-text-mid");
  });
});
