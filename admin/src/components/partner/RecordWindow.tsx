"use client";

// The full-window record of the Partner Portal: a lead, project, invoice or customer
// quotation opened from its list. It fills the window: a navy header, a body of framed
// white cards and a footer for the actions. On a wide screen the cards fit the window,
// so nothing scrolls but a table or list inside a card (a card's body scrolls only when
// the window is too short for it). On a phone the body scrolls, the cards one under another.
//
//   <RecordWindow onClose={close} busy={busy} titleId={id}>
//     <RecordHeader titleId={id} title="Ramesh Kumar" meta={…} onClose={close} busy={busy} />
//     <RecordBody className={`lg:grid-cols-3 ${FILL_ROW}`}>
//       <RecordCard title="Customer">…</RecordCard> …
//     </RecordBody>
//     <RecordFooter error={error}>…buttons (RECORD_PRIMARY etc.)…</RecordFooter>
//   </RecordWindow>
//
// Fields inside take the window's bigger type (RECORD_TYPE: inputs, selects and the
// form-kit / SearchableSelect labels), so each form keeps its own controls.

import type { ReactNode } from "react";
import Modal, { FULL_PANEL, OVERLAY } from "@/components/ui/Modal";

/** The window's type scale for the fields inside it (form-kit Field / input, SearchableSelect). */
const RECORD_TYPE = "text-[15px] [&_input]:text-[15px] [&_select]:text-[15px] [&_textarea]:text-[15px] "
  + "[&_.field-label]:text-[13.5px] [&_.field-control]:text-[15px]";

/** One row that fills the body's height (the cards side by side, each as tall as the window allows). */
export const FILL_ROW = "lg:grid-rows-[minmax(0,1fr)]";

// The footer's buttons, one size for all four windows.
const BTN = "h-11 inline-flex items-center justify-center gap-2 rounded-btn text-[14.5px] font-semibold whitespace-nowrap disabled:opacity-60";
/** Save / Issue / Build: the one main action. */
export const RECORD_PRIMARY = `${BTN} px-6 bg-navy-ink text-white hover:bg-navy-deep`;
/** Cancel / Close. */
export const RECORD_SECONDARY = `${BTN} px-5 border border-line bg-white text-text-mid hover:bg-bg-soft`;
/** Call, WhatsApp, Make quotation, Open loan…: the record's other actions. */
export const RECORD_ACTION = `${BTN} px-4 border border-navy-line bg-navy-soft text-navy hover:bg-navy-wash`;
/** An action outside the plan (LockedAction): greyed, with its lock. */
export const RECORD_ACTION_OFF = `${BTN} px-4 border border-line bg-white text-text-muted`;
/** Delete. */
export const RECORD_DANGER = `${BTN} px-4 text-red-600 hover:bg-red-50`;
/** A button in the navy header. */
export const RECORD_HEADER_BTN = "h-10 px-4 inline-flex items-center gap-2 rounded-btn bg-white/10 text-white text-[14px] font-semibold hover:bg-white/20 disabled:opacity-60";

export function RecordWindow({ onClose, busy = false, closeOnBackdrop = "mousedown", titleId, children }: {
  onClose: () => void;
  busy?: boolean;
  closeOnBackdrop?: "click" | "mousedown" | false;
  titleId: string;
  children: ReactNode;
}) {
  return (
    <Modal onClose={onClose} busy={busy} closeOnBackdrop={closeOnBackdrop} overlayClassName={OVERLAY.full}
      className={`${FULL_PANEL} ${RECORD_TYPE}`} aria-labelledby={titleId}>
      {children}
    </Modal>
  );
}

/** The navy header: the title, a line of facts under it (meta), anything on the right (children), and ×. */
export function RecordHeader({ titleId, title, meta, children, onClose, busy = false }: {
  titleId: string; title: ReactNode; meta?: ReactNode; children?: ReactNode; onClose: () => void; busy?: boolean;
}) {
  return (
    <header className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-3 px-4 sm:px-6 py-3.5 sm:py-4 bg-navy-ink text-white">
      <div className="min-w-0 mr-auto">
        <h2 id={titleId} className="truncate font-display text-[21px] sm:text-[24px] font-bold leading-tight">{title}</h2>
        {meta && <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13.5px] text-white/80">{meta}</div>}
      </div>
      {children}
      <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
        className="shrink-0 w-10 h-10 grid place-items-center rounded-btn text-[26px] leading-none text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-60">×</button>
    </header>
  );
}

/** A chip in the header's meta line (a status, a source, a size). */
export function RecordChip({ children }: { children: ReactNode }) {
  return <span className="px-2.5 py-0.5 rounded-full bg-white/15 text-white text-[12.5px] font-semibold whitespace-nowrap">{children}</span>;
}

/** The body: a grid of cards (className: its columns / rows from lg up). */
export function RecordBody({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5">
      <div className={`grid gap-4 lg:gap-5 lg:h-full ${className}`}>{children}</div>
    </div>
  );
}

/** A framed card. `flush`: the body has no padding (a table edge to edge). Its body scrolls only
 *  when the window is too short for it; give it `lg:...` placement through className. */
export function RecordCard({ title, right, className = "", bodyClassName = "", flush = false, children }: {
  title?: ReactNode; right?: ReactNode; className?: string; bodyClassName?: string; flush?: boolean; children: ReactNode;
}) {
  return (
    <section className={`min-w-0 min-h-0 flex flex-col rounded-card bg-white border border-navy-line/70 shadow-sm overflow-hidden ${className}`}>
      {(title || right) && (
        <div className="shrink-0 flex items-center gap-3 px-5 py-3.5 border-b border-line bg-navy-soft/60">
          {title && <h3 className="text-[15.5px] font-semibold text-navy-ink">{title}</h3>}
          {right && <div className="ml-auto flex items-center gap-3 text-[14px]">{right}</div>}
        </div>
      )}
      <div className={`flex-1 min-h-0 overflow-auto ${flush ? "" : "p-5"} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Facts as label over value: what is known on the record. */
export function RecordFacts({ items, cols = 2 }: { items: [string, ReactNode][]; cols?: 1 | 2 | 3 }) {
  const grid = cols === 1 ? "grid-cols-1" : cols === 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3";
  return (
    <dl className={`grid ${grid} gap-x-6 gap-y-4`}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[13px] text-text-muted">{label}</dt>
          <dd className="mt-0.5 text-[15px] font-semibold text-text break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The footer: an error line over the buttons. */
export function RecordFooter({ error, children }: { error?: string | null; children: ReactNode }) {
  return (
    <footer className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-3.5 bg-white border-t border-line">
      {error && <p role="alert" className="w-full text-[14px] text-red-600">{error}</p>}
      {children}
    </footer>
  );
}
