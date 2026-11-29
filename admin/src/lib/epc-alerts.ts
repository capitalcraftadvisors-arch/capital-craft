"use client";

// The Capital Craft team's alerts about what EPCs did on their portal — My Day's
// lists and the bell: 2nd-tranche documents (lib/tranche2) and files the EPC
// submitted (lib/epc-filed). Each list is built from rows a page ALREADY loads
// (My Day, the Loans list, the bell when opened) and kept in this browser, so the
// bell shows the count on every page without asking the database.
//
// "Mark read" is per person (the user, 25/11) and kept in this browser: an item
// leaves that person's list and bell until the EPC acts on the file again.

import { useEffect, useMemo, useState } from "react";
import { getBusiness } from "@/lib/auth";

/** at = when the EPC last acted on the file (a newer `at` brings a read item back). */
export type EpcAlert = { id: string; at: string };
type Marks = Record<string, string>; // id → when it was marked read (ISO)

/** One alert list's store: name keys its browser storage and events. */
export function epcAlertStore<T extends EpcAlert>(name: string) {
  const EVT = `cc-${name}`, READ_EVT = `cc-${name}-read`;
  const key = () => `cc_${name}:` + (getBusiness()?.id ?? "anon");
  const readKey = () => `cc_${name}_read:` + (getBusiness()?.id ?? "anon");
  const readMarks = (): Marks => { try { return JSON.parse(localStorage.getItem(readKey()) || "{}") as Marks; } catch { return {}; } };

  return {
    read(): T[] {
      try { return JSON.parse(localStorage.getItem(key()) || "[]") as T[]; } catch { return []; }
    },
    /** Save the list a page just loaded and tell the bell (same tab). CC accounts only. */
    publish(list: T[]): void {
      if (getBusiness()?.business_type !== "admin") return;
      const sorted = [...list].sort((a, b) => b.at.localeCompare(a.at));
      try { localStorage.setItem(key(), JSON.stringify(sorted)); } catch { /* private mode */ }
      window.dispatchEvent(new CustomEvent<T[]>(EVT, { detail: sorted }));
    },
    on(fn: (list: T[]) => void): () => void {
      const h = (e: Event) => fn((e as CustomEvent<T[]>).detail);
      window.addEventListener(EVT, h);
      return () => window.removeEventListener(EVT, h);
    },
    /** Marks these items read — they leave this person's list and bell. */
    markRead(ids: string[]): void {
      const marks = readMarks();
      const now = new Date().toISOString();
      for (const id of ids) marks[id] = now;
      try { localStorage.setItem(readKey(), JSON.stringify(marks)); } catch { /* private mode */ }
      window.dispatchEvent(new Event(READ_EVT));
    },
    /** The items not marked read since the EPC last acted — live across the list and the bell. */
    useUnread(list: T[]): T[] {
      const [marks, setMarks] = useState<Marks>(() => (typeof window === "undefined" ? {} : readMarks()));
      useEffect(() => {
        const load = () => setMarks(readMarks());
        window.addEventListener(READ_EVT, load);
        return () => window.removeEventListener(READ_EVT, load);
      }, []);
      return useMemo(() => list.filter((t) => !marks[t.id] || marks[t.id] < t.at), [list, marks]);
    },
  };
}
