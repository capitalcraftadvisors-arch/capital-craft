"use client";

// Partner dashboard · My Account → Help & Support. A warm word from Capital Craft
// with the Admin's Call / WhatsApp; what the Partner Portal does (help-content);
// the questions EPCs ask most, by topic, with a search; and "Message the Capital
// Craft team": the EPC's problem + up to 4 pictures (picked, or a screenshot
// pasted) → the main admin's Pendings (lib/support, 0153). No reads.

import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from "react";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import { GROUP_ICON, ICON } from "@/components/partner/PartnerShell";
import { waTel, waUrl } from "@/lib/wa-link";
import { sendSupportMessage, SUPPORT_MAX_CHARS, SUPPORT_MAX_MB, SUPPORT_MAX_PHOTOS, SUPPORT_PHOTO_TYPES } from "@/lib/support";
import { CC_ADMIN } from "./rows";
import { HELP_FAQS, HELP_FEATURES, HELP_TOPICS, type HelpIcon, type HelpTopic } from "./help-content";

const iconOf = (k: HelpIcon): ReactNode =>
  k.startsWith("group.") ? GROUP_ICON[k.slice(6) as keyof typeof GROUP_ICON] : ICON[k as keyof typeof ICON];

const Svg = ({ children, size = 20, width = 1.8 }: { children: ReactNode; size?: number; width?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const CHAT = <path d="M21 12a8 8 0 0 1-11.8 7L4 20.5l1.5-5A8 8 0 1 1 21 12Z" />;
const HEART = <path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10Z" />;

const MESSAGE_BTN = "inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl text-[14.5px] font-semibold shadow-sm transition-[background-color,box-shadow,filter] duration-150 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2";

export function SupportSection() {
  const [writing, setWriting] = useState(false);
  const write = () => setWriting(true);
  return (
    <div className="space-y-10 pb-4">
      <Welcome onWrite={write} />
      <Features />
      <Faqs onWrite={write} />
      <section aria-labelledby="help-more" className="rounded-2xl border border-line bg-white p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5 shadow-[0_1px_2px_rgba(10,31,46,0.04)]">
        <div className="flex items-start gap-4">
          <span aria-hidden className="w-11 h-11 shrink-0 rounded-2xl bg-navy-tint text-navy grid place-items-center"><Svg>{CHAT}</Svg></span>
          <div>
            <h2 id="help-more" className="font-display text-[18px] font-bold text-navy-ink">Didn&apos;t find your answer?</h2>
            <p className="mt-1 text-[14px] text-text-mid">Tell us what&apos;s wrong and attach a screenshot. Our team will get back to you.</p>
          </div>
        </div>
        <button type="button" onClick={write} className={`${MESSAGE_BTN} shrink-0 bg-navy text-white hover:bg-navy-hover focus-visible:ring-navy`}>
          Message the Capital Craft team
        </button>
      </section>
      {writing && <MessageDialog onClose={() => setWriting(false)} />}
    </div>
  );
}

// ── The welcome ───────────────────────────────────────────────────────────────
function Welcome({ onWrite }: { onWrite: () => void }) {
  const r = CC_ADMIN;
  return (
    <section aria-labelledby="help-title" className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy to-navy-ink text-white p-7 sm:p-9 xl:p-11 shadow-[0_24px_50px_-16px_rgba(20,35,92,0.55)]">
      <span aria-hidden className="pointer-events-none absolute -top-28 -right-24 w-96 h-96 rounded-full bg-white/10 blur-3xl" />
      <span aria-hidden className="pointer-events-none absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-navy/60 blur-3xl" />
      <span aria-hidden className="absolute inset-x-8 top-0 h-[3px] rounded-b-full bg-gradient-to-r from-gold via-amber-400 to-gold" />
      <div className="relative grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="max-w-2xl">
          <span aria-hidden className="w-12 h-12 rounded-2xl bg-gold/15 text-gold ring-1 ring-gold/40 grid place-items-center"><Svg size={22} width={1.9}>{HEART}</Svg></span>
          <h2 id="help-title" className="mt-5 font-display text-[28px] sm:text-[34px] font-bold leading-tight tracking-tight">We&apos;re right here with you</h2>
          <p className="mt-3 text-[15.5px] leading-relaxed text-white/80">
            Capital Craft is with your business at every step, from the first lead to the final disbursement.
            Most answers are on this page. If you can&apos;t find yours, write to us and our team will get back to you.
          </p>
        </div>
        <div className="flex flex-col gap-3 lg:min-w-[320px]">
          <button type="button" onClick={onWrite}
            className={`${MESSAGE_BTN} bg-gradient-to-r from-gold to-amber-400 text-navy-ink hover:brightness-105 focus-visible:ring-gold focus-visible:ring-offset-navy-ink`}>
            <Svg size={18} width={2}>{CHAT}</Svg>
            Message the Capital Craft team
          </button>
          <div className="flex items-center justify-between gap-3 rounded-xl bg-white/10 ring-1 ring-white/15 px-4 py-2.5">
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold">{r.name}</span>
              <span className="block text-[12.5px] text-white/65">+{r.phone.slice(0, 2)} {r.phone.slice(2, 7)} {r.phone.slice(7)}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <a href={`tel:+${r.phone}`} className="inline-flex items-center h-9 px-3.5 rounded-lg ring-1 ring-white/30 text-[13px] font-semibold hover:bg-white/10">Call</a>
              <a href={waUrl(waTel(r.phone), "")} target="_blank" rel="noopener noreferrer" className="inline-flex items-center h-9 px-3.5 rounded-lg bg-whatsapp text-white text-[13px] font-semibold hover:brightness-110">WhatsApp</a>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── What the portal does ──────────────────────────────────────────────────────
function Features() {
  return (
    <section aria-labelledby="help-features">
      <h2 id="help-features" className="font-display text-[20px] font-bold text-navy-ink">What you can do on the Partner Portal</h2>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {HELP_FEATURES.map((f) => (
          <li key={f.title} className="flex flex-col rounded-2xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(10,31,46,0.04)] transition-shadow duration-200 hover:shadow-[0_12px_28px_-14px_rgba(10,31,46,0.25)]">
            <span aria-hidden className="w-10 h-10 rounded-xl bg-navy-tint text-navy grid place-items-center"><Svg>{iconOf(f.icon)}</Svg></span>
            <h3 className="mt-3.5 font-display text-[16px] font-bold text-navy-ink">{f.title}</h3>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-text-mid">{f.text}</p>
            <p className="mt-auto pt-3 text-[12px] font-semibold text-text-muted">{f.where}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Frequently asked questions ────────────────────────────────────────────────
function Faqs({ onWrite }: { onWrite: () => void }) {
  const [topic, setTopic] = useState<HelpTopic | "all">("all");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = HELP_FAQS.filter((f) =>
    (topic === "all" || f.topic === topic) && words.every((w) => `${f.q} ${f.a}`.toLowerCase().includes(w)));
  return (
    <section aria-labelledby="help-faq">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="help-faq" className="font-display text-[20px] font-bold text-navy-ink">Frequently asked questions</h2>
        <div className="relative w-full sm:w-80">
          <svg aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your question" aria-label="Search the questions"
            className="w-full h-11 rounded-xl border border-line bg-white pl-9 pr-3 text-[14px] outline-none transition-[border-color,box-shadow] focus:border-navy focus:ring-4 focus:ring-navy/10" />
        </div>
      </div>
      <div role="group" aria-label="Topics" className="mt-4 flex flex-wrap gap-2">
        {HELP_TOPICS.map((t) => (
          <button key={t.key} type="button" aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}
            className={["h-9 px-4 rounded-full text-[13px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2",
              topic === t.key ? "bg-navy text-white" : "bg-white text-text-mid ring-1 ring-line hover:bg-bg-soft"].join(" ")}>
            {t.label}
          </button>
        ))}
      </div>
      {shown.length ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-2 lg:items-start">
          {shown.map((f) => (
            <details key={f.q} className="group rounded-2xl border border-line bg-white transition-shadow open:shadow-[0_8px_24px_-14px_rgba(10,31,46,0.25)]">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-2xl px-5 py-4 text-[14.5px] font-semibold leading-snug text-navy-ink hover:bg-bg-soft/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy [&::-webkit-details-marker]:hidden">
                {f.q}
                <span aria-hidden className="mt-0.5 shrink-0 text-text-muted transition-transform duration-200 group-open:rotate-180">
                  <Svg size={18} width={2}><path d="m6 9 6 6 6-6" /></Svg>
                </span>
              </summary>
              <p className="px-5 pb-4 text-[14px] leading-relaxed text-text-mid">{f.a}</p>
            </details>
          ))}
        </div>
      ) : (
        <div role="status" className="mt-4 rounded-2xl border border-dashed border-line bg-white px-6 py-8 text-center">
          <p className="text-[14.5px] font-semibold text-navy-ink">No answer found</p>
          <button type="button" onClick={onWrite} className="mt-3 text-[14px] font-semibold text-navy underline underline-offset-4 hover:text-navy-hover">
            Message the Capital Craft team
          </button>
        </div>
      )}
    </section>
  );
}

// ── Message the Capital Craft team ────────────────────────────────────────────
type Pic = { file: File; url: string };

function MessageDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState("");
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
