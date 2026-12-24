"use client";

// Chat kit · a long choice list with a search box over it: the panel and inverter
// brands of both loan chats (admin/app/intake, dashboard/apply/chat). Typing
// narrows the list by name; the pinned choices ("Other") always stay; Enter picks
// the first one left. No autofocus: on a phone the keyboard would cover the list.
// The page draws the buttons with its own choice grid (`children`), so each chat
// keeps its look; the list scrolls inside the dock.

import { useState, type ReactNode } from "react";
import type { ChatTheme } from "./theme";
import type { Choice } from "./types";

/** The choices whose label holds `q` (any case), the pinned ones always kept. */
export function filterChoices(choices: Choice[], q: string, pinned: readonly string[] = []): Choice[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return choices;
  return choices.filter((c) => pinned.includes(c.value) || c.label.toLowerCase().includes(needle));
}

export function ChoiceSearch({ theme, choices, pinned, onPick, children }: {
  theme: ChatTheme; choices: Choice[]; pinned?: readonly string[];
  onPick: (c: Choice) => void; children: (list: Choice[]) => ReactNode;
}) {
  const [q, setQ] = useState("");
  const list = filterChoices(choices, q, pinned);
  return (
    <div className="flex flex-col gap-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search"
        onKeyDown={(e) => { if (e.key === "Enter" && q.trim() && list[0]) { e.preventDefault(); onPick(list[0]); } }}
        className={`w-full border border-line rounded-xl px-3.5 py-2.5 text-[14px] bg-white focus:outline-none ${theme.focusBorder} focus:ring-2 ${theme.focusRing}`} />
      <div className="max-h-[40vh] overflow-y-auto">{children(list)}</div>
    </div>
  );
}
