import { describe, expect, it } from "vitest";
import { noteHeading, noteLines, type NoteEntry } from "../notes-log";

// Local times are built with new Date(y, m, d, h, m), so these tests pass in any time zone.
const at = (h: number, m: number) => new Date(2026, 11, 24, h, m).toISOString();
const n = (text: string, when: string | null = at(10, 0), name: string | null = "Ramesh"): NoteEntry => ({ at: when, by: null, name, text });
const texts = (lines: NoteEntry[]) => lines.map((l) => l.text);

describe("noteLines: the lines under a Notes box", () => {
  it("is empty with no history and no note", () => {
    expect(noteLines(null, null)).toEqual([]);
    expect(noteLines(undefined, "")).toEqual([]);
    expect(noteLines([], "   ")).toEqual([]);
  });

  it("shows the note from before the history began alone, with no date or name", () => {
    expect(noteLines(null, " Called ")).toEqual([{ at: null, by: null, name: null, text: "Called" }]);
    expect(noteLines([], "Called")).toEqual([{ at: null, by: null, name: null, text: "Called" }]);
  });

  it("lists the history newest first, without repeating the latest note", () => {
    expect(texts(noteLines([n("a"), n("b"), n("c")], "c"))).toEqual(["c", "b", "a"]);
  });

  it("leaves a blank entry out", () => {
    expect(texts(noteLines([n("a"), n("  ")], "a"))).toEqual(["a"]);
  });

  it("keeps the older undated note last", () => {
    const lines = noteLines([{ at: null, by: null, name: null, text: "old" }, n("new")], "new");
    expect(texts(lines)).toEqual(["new", "old"]);
    expect(lines[1].at).toBeNull();
  });

  it("keeps the same words twice as two notes", () => {
    expect(noteLines([n("No answer", at(10, 0)), n("No answer", at(11, 0))], "No answer")).toHaveLength(2);
  });

  it("does not change the history it is given", () => {
    const log = [n("a"), n("b")];
    noteLines(log, "b");
    expect(texts(log)).toEqual(["a", "b"]);
  });
});

describe("noteHeading: a note's date, time and who wrote it", () => {
  it("is DD/MM/YYYY HH:MM · name", () => {
    expect(noteHeading(n("x", at(17, 52)))).toBe("24/12/2026 17:52 · Ramesh");
  });

  it("is the time alone with no name", () => {
    expect(noteHeading(n("x", at(17, 52), "  "))).toBe("24/12/2026 17:52");
    expect(noteHeading(n("x", at(17, 52), null))).toBe("24/12/2026 17:52");
  });

  it("is null for a note with no date", () => {
    expect(noteHeading(n("x", null))).toBeNull();
    expect(noteHeading(n("x", "not a date"))).toBeNull();
  });
});
