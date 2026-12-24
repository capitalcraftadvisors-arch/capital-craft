// A row's notes in flow v3 (Sustera, 0169): epc_leads.notes_log and epc_projects.notes_log
// hold every note, oldest first, with the database's time and who wrote it (the database
// writes them, from note_add); notes keeps the latest. A row with a note from before the
// history began, and no history, shows that note alone with no date.

import { fmtDateHM } from "./dates";

/** One note. at: when the database saved it (null: written before the history began); by: the
 *  staff login's member id (null: the company's owner, or none); name: who, as the portal showed them then. */
export type NoteEntry = { at: string | null; by: string | null; name: string | null; text: string };

/** The lines under a Notes box, newest first: the row's history, else its one older note (no date). */
export function noteLines(log: readonly NoteEntry[] | null | undefined, latest: string | null | undefined): NoteEntry[] {
  const kept = Array.isArray(log) ? log.filter((n) => !!n && typeof n.text === "string" && !!n.text.trim()) : [];
  if (kept.length) return [...kept].reverse();
  const was = latest?.trim();
  return was ? [{ at: null, by: null, name: null, text: was }] : [];
}

/** "24/12/2026 17:52 · Ramesh": a note's heading (no name: the time alone); null for a note with no date. */
export function noteHeading(n: Pick<NoteEntry, "at" | "name">): string | null {
  const when = n.at ? fmtDateHM(n.at) : "—";
  if (when === "—") return null;
  const who = n.name?.trim();
  return who ? `${when} · ${who}` : when;
}
