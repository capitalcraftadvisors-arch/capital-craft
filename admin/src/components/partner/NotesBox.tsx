"use client";

// A row's notes in flow v3's Lead and Project windows (Sustera, 0169): type a note and press
// Enter to save it at once (Shift+Enter: a new line; blank: nothing). Every note stays in the
// list under the box, newest first, with the database's date and time and who wrote it
// (lib/notes-log). The window saves it (onSave): the box clears at once and the note shows
// first, faded, until the database answers; on a failed save it goes back in the box. No read.

import { useEffect, useRef, useState } from "react";
import { input, Field } from "@/components/quotation/form-kit";
import { noteHeading, type NoteEntry } from "@/lib/notes-log";

export default function NotesBox({ lines, value, onChange, onSave, readOnly = false, className = "", fill = false }: {
  lines: NoteEntry[];                           // noteLines(row.notes_log, row.notes): newest first
  value: string; onChange: (v: string) => void; // the box (the window's Save adds what is typed too)
  /** Enter: true = saved (the window holds the new history); false = not saved (the window says
   *  why); a throw = not saved (its message shows under the box). */
  onSave: (text: string) => Promise<boolean>;
  readOnly?: boolean;                           // no box (a Viewer): the notes only
  className?: string;
  fill?: boolean;                               // the list fills the height it is given (a RecordWindow card) and scrolls there
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(value); // the box now: a failed note goes back in front of what was typed since
  useEffect(() => { typed.current = value; }, [value]);
  // After a save, once the window has drawn its answer (a new row's Save disables its fieldset for a
  // moment): the box gets the focus back when nothing else took it.
  const refocus = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!refocus.current || !el || el.matches(":disabled")) return;
    refocus.current = false;
    const a = document.activeElement;
    if (!a || a === document.body || a === el) el.focus({ preventScroll: true });
  });

  async function send() {
    const text = value.trim();
    if (!text || pending !== null) return;
    setPending(text); setError(null); onChange("");
    const back = () => onChange(typed.current.trim() ? `${text}\n${typed.current}` : text);
    try {
      if (!(await onSave(text))) back();
    } catch (e) {
      back();
      setError((e as Error)?.message || "Couldn't save the note.");
    } finally {
      refocus.current = true;
      setPending(null);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Not the Enter that picks a word on an Indian-language keyboard (Safari sends it as 229 after composing).
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    e.preventDefault();
    if (!e.repeat) void send();
  }

  if (readOnly && !lines.length) return null;
  const line = (n: NoteEntry, key: string | number, saving = false) => {
    const head = noteHeading(n);
    return (
      <li key={key} aria-busy={saving || undefined} className={saving ? "px-3.5 py-2.5 opacity-60" : "px-3.5 py-2.5"}>
        {head && <div className={`${fill ? "text-[13px]" : "text-[12px]"} text-text-muted`}>{head}</div>}
        <p className={`${fill ? "text-[15px]" : "text-[13.5px]"} text-text whitespace-pre-line break-words`}>{n.text}</p>
      </li>
    );
  };
  return (
    <div className={`flex flex-col gap-2 ${fill ? "h-full min-h-0" : ""} ${className}`}>
      {readOnly ? <span className="text-[12.5px] font-medium text-text-mid">Notes</span> : (
        <Field l="Notes">
          <textarea ref={box} className={input + " min-h-[64px] resize-y"} value={value} aria-label="Notes" enterKeyHint="send"
            onChange={(e) => { onChange(e.target.value); setError(null); }} onKeyDown={onKeyDown} />
        </Field>
      )}
      {error && <p role="alert" className="text-[12.5px] text-red-600">{error}</p>}
      {(pending !== null || lines.length > 0) && (
        <ol aria-live="polite" className={`${fill ? "flex-1 min-h-0" : "max-h-[320px]"} overflow-y-auto rounded-xl border border-line divide-y divide-line bg-white`}>
          {pending !== null && line({ at: null, by: null, name: null, text: pending }, "saving", true)}
          {lines.map((n, i) => line(n, lines.length - i))}
        </ol>
      )}
    </div>
  );
}
