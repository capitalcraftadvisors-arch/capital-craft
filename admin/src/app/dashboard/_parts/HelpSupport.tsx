"use client";

// Partner dashboard · My Account → Help & Support (the user, 18/12/2026): one
// question bar. The EPC types a question and sees the answers that match it
// (searchHelp: the FAQs and what each part of the portal does). No answer, or not
// the right one → "Message the Capital Craft team": the question + up to 4
// pictures (picked, or a screenshot pasted) → the main admin's Pendings
// (lib/support, 0153). No reads.

import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from "react";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import { sendSupportMessage, SUPPORT_MAX_CHARS, SUPPORT_MAX_MB, SUPPORT_MAX_PHOTOS, SUPPORT_PHOTO_TYPES } from "@/lib/support";
import { searchHelp } from "./help-content";

const Svg = ({ children, size = 20, width = 1.8 }: { children: ReactNode; size?: number; width?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const CHAT = <path d="M21 12a8 8 0 0 1-11.8 7L4 20.5l1.5-5A8 8 0 1 1 21 12Z" />;

export function SupportSection() {
  const [q, setQ] = useState("");
  const [writing, setWriting] = useState(false);
  const ids = useId();
  const asked = q.trim();
  const found = asked ? searchHelp(asked) : [];
  const write = () => setWriting(true);
  return (
    <div className="max-w-3xl mx-auto pb-4">
      <section aria-labelledby={`${ids}-title`} className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy to-navy-ink text-white p-7 sm:p-10 shadow-[0_24px_50px_-16px_rgba(20,35,92,0.55)]">
        <span aria-hidden className="pointer-events-none absolute -top-28 -right-24 w-96 h-96 rounded-full bg-white/10 blur-3xl" />
        <span aria-hidden className="absolute inset-x-8 top-0 h-[3px] rounded-b-full bg-gradient-to-r from-gold via-amber-400 to-gold" />
        <h2 id={`${ids}-title`} className="relative font-display text-[26px] sm:text-[30px] font-bold leading-tight tracking-tight">How can we help?</h2>
        <form role="search" onSubmit={(e) => e.preventDefault()} className="relative mt-5">
          <svg aria-hidden className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus maxLength={200}
            placeholder="Type your question" aria-label="Type your question"
            className="w-full h-14 rounded-2xl bg-white pl-12 pr-4 text-[15.5px] text-text outline-none ring-1 ring-white/20 transition-shadow focus:ring-4 focus:ring-gold/40 placeholder:text-text-muted" />
        </form>
      </section>

      {asked && (found.length ? (
        <div className="mt-6">
          <ul aria-live="polite" className="space-y-3">
            {found.map((h) => (
              <li key={h.q} className="rounded-2xl border border-line bg-white px-5 py-4 shadow-[0_1px_2px_rgba(10,31,46,0.04)]">
                <h3 className="text-[15px] font-semibold leading-snug text-navy-ink">{h.q}</h3>
                <p className="mt-1.5 text-[14px] leading-relaxed text-text-mid">{h.a}</p>
                {h.where && <p className="mt-2 text-[12px] font-semibold text-text-muted">{h.where}</p>}
              </li>
            ))}
          </ul>
          <button type="button" onClick={write} className="mt-4 inline-flex items-center gap-2 text-[14px] font-semibold text-navy hover:text-navy-hover underline-offset-4 hover:underline">
            <Svg size={17} width={2}>{CHAT}</Svg>Message the Capital Craft team
          </button>
        </div>
      ) : (
        <div role="status" className="mt-6 rounded-2xl border border-dashed border-line bg-white px-6 py-8 text-center">
          <p className="text-[15px] font-semibold text-navy-ink">No answer found</p>
          <button type="button" onClick={write}
            className="mt-4 inline-flex items-center justify-center gap-2 h-11 px-6 rounded-xl bg-navy text-white text-[14px] font-semibold shadow-sm hover:bg-navy-hover hover:shadow-md transition-[background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2">
            <Svg size={17} width={2}>{CHAT}</Svg>Message the Capital Craft team
          </button>
        </div>
      ))}
      {writing && <MessageDialog initial={asked} onClose={() => setWriting(false)} />}
    </div>
  );
}

// ── Message the Capital Craft team ────────────────────────────────────────────
type Pic = { file: File; url: string };

function MessageDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const [text, setText] = useState(initial); // the question typed in the bar
  const [pics, setPics] = useState<Pic[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  // The previews' object URLs go when the box closes.
  const picsRef = useRef(pics);
  useEffect(() => { picsRef.current = pics; }, [pics]);
  useEffect(() => () => picsRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  function add(files: File[]) {
    setError(null);
    const room = SUPPORT_MAX_PHOTOS - pics.length;
    if (files.some((f) => !SUPPORT_PHOTO_TYPES.includes(f.type))) { setError("Attach JPG, PNG or WEBP pictures."); return; }
    if (files.some((f) => f.size > SUPPORT_MAX_MB * 1024 * 1024)) { setError(`Each picture must be under ${SUPPORT_MAX_MB} MB.`); return; }
    if (files.length > room) setError(`You can attach up to ${SUPPORT_MAX_PHOTOS} pictures.`);
    setPics((ps) => [...ps, ...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }
  function remove(i: number) {
    setPics((ps) => { URL.revokeObjectURL(ps[i].url); return ps.filter((_, j) => j !== i); });
  }
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    e.preventDefault();
    add(images);
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true); setError(null);
    const res = await sendSupportMessage(text.trim(), pics.map((p) => p.file));
    setBusy(false);
    if ("error" in res) { setError(res.error); return; }
    setSent(true);
  }

  if (sent) {
    return (
      <Modal onClose={onClose} closeOnEscape overlayClassName={OVERLAY.soft} aria-labelledby={`${ids}-done`}
        className="w-full max-w-md bg-white rounded-2xl shadow-xl p-7 text-center">
        <span aria-hidden className="mx-auto w-14 h-14 rounded-full bg-gradient-to-br from-emerald-400 to-cc-green text-white grid place-items-center shadow-[0_8px_20px_-6px_rgba(23,138,92,0.55)]">
          <Svg size={26} width={2.6}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>
        </span>
        <h2 id={`${ids}-done`} className="mt-4 font-display text-[20px] font-bold text-navy-ink">Message sent</h2>
        <p className="mt-1.5 text-[14px] text-text-mid">Thank you. Our team will get back to you soon.</p>
        <button type="button" onClick={onClose} autoFocus className="mt-6 h-11 px-8 rounded-xl bg-navy text-white text-[14px] font-semibold hover:bg-navy-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2">
          Done
        </button>
      </Modal>
    );
  }

  const near = text.length >= SUPPORT_MAX_CHARS - 200;
  return (
    <Modal onClose={onClose} closeOnEscape busy={busy} overlayClassName={OVERLAY.soft} aria-labelledby={`${ids}-title`}
      className="w-full max-w-lg bg-white rounded-2xl shadow-xl p-6 sm:p-7 max-h-[calc(100dvh-2rem)] overflow-y-auto">
      <h2 id={`${ids}-title`} className="font-display text-[20px] font-bold text-navy-ink">Message the Capital Craft team</h2>
      <form onSubmit={(e) => void send(e)} className="mt-5">
        <label htmlFor={`${ids}-text`} className="block text-[13px] font-semibold text-text">What&apos;s the problem?</label>
        <textarea id={`${ids}-text`} value={text} onChange={(e) => setText(e.target.value)} onPaste={onPaste} rows={6} maxLength={SUPPORT_MAX_CHARS}
          placeholder="Tell us what happened and on which page."
          className="mt-1.5 w-full resize-y rounded-xl border border-line px-3.5 py-3 text-[14px] leading-relaxed outline-none transition-[border-color,box-shadow] focus:border-navy focus:ring-4 focus:ring-navy/10" />
        {near && <p className="mt-1 text-right text-[12px] text-text-muted">{text.length.toLocaleString("en-IN")} / {SUPPORT_MAX_CHARS.toLocaleString("en-IN")}</p>}

        <p id={`${ids}-pics`} className="mt-4 text-[13px] font-semibold text-text">Pictures</p>
        <p className="text-[12.5px] text-text-muted">Up to {SUPPORT_MAX_PHOTOS}. You can also paste a screenshot.</p>
        <ul aria-labelledby={`${ids}-pics`} className="mt-2.5 grid grid-cols-4 gap-2.5">
          {pics.map((p, i) => (
            <li key={p.url} className="relative aspect-square rounded-xl overflow-hidden ring-1 ring-line bg-bg-soft">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Picture ${i + 1}`} className="w-full h-full object-cover" />
              <button type="button" onClick={() => remove(i)} disabled={busy} aria-label={`Remove picture ${i + 1}`}
                className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white grid place-items-center hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <Svg size={12} width={2.6}><path d="M6 6l12 12M18 6 6 18" /></Svg>
              </button>
            </li>
          ))}
          {pics.length < SUPPORT_MAX_PHOTOS && (
            <li>
              <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}
                className="w-full aspect-square rounded-xl border-2 border-dashed border-line text-text-muted grid place-items-center content-center gap-1 text-[12px] font-semibold transition-colors hover:border-navy hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy">
                <Svg size={20} width={2}><path d="M12 5v14M5 12h14" /></Svg>
                Add
              </button>
              <input ref={fileRef} type="file" accept={SUPPORT_PHOTO_TYPES.join(",")} multiple hidden
                onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            </li>
          )}
        </ul>

        {error && <p role="alert" className="mt-3 text-[13px] text-red-600">{error}</p>}
        <div className="mt-6 flex justify-end gap-2.5">
          <button type="button" onClick={onClose} disabled={busy} className="h-11 px-5 rounded-xl border border-line text-[14px] font-semibold text-text-mid hover:bg-bg-soft disabled:opacity-60">
            Cancel
          </button>
          <button type="submit" disabled={busy || !text.trim()}
            className="h-11 px-6 rounded-xl bg-navy text-white text-[14px] font-semibold shadow-sm hover:bg-navy-hover hover:shadow-md transition-[background-color,box-shadow] duration-150 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2">
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
