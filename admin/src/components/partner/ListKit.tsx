"use client";

// The Partner Portal's list pages share one look (Loans, Insurance, Document
// pending, Projects, Leads, Quotes, Invoices): the full window width; a toolbar
// with the page's own control on the left and the search box + the main action
// on the right; one card holding the filters as tabs across its top and the
// table (or list) below.

import type { ReactNode } from "react";

/** A primary action beside the search box (its colour comes from the page). */
export const LIST_BTN = "h-11 px-5 rounded-xl text-white text-[13.5px] font-semibold whitespace-nowrap hover:brightness-110 disabled:opacity-60";
export const LIST_THEAD = "bg-bg-soft";
export const LIST_HEAD_ROW = "text-left text-[11.5px] uppercase tracking-wide text-text-muted";
export const LIST_ROW = "border-t border-line hover:bg-cc-wash cursor-pointer transition-colors";

export function ListTitle({ children }: { children: ReactNode }) {
  return <h2 className="font-display text-[20px] font-bold text-cc-ink">{children}</h2>;
}

/** left: the page's title or its own switch; children: the search box and actions, on the right. */
export function ListToolbar({ left, children }: { left?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-4">
      {left && <div className="mr-auto flex flex-wrap items-center gap-3">{left}</div>}
      {children && <div className="ml-auto flex flex-1 sm:flex-none items-center justify-end gap-3">{children}</div>}
    </div>
  );
}

/** The search box: a magnifier, the input and a clear button. */
export function SearchBox({ q, onQ, placeholder, className = "flex-1 sm:flex-none sm:w-[340px]" }: {
  q: string; onQ: (q: string) => void; placeholder: string; className?: string;
}) {
  return (
    <div className={"flex items-center gap-2 bg-white border border-line rounded-xl px-3.5 h-11 focus-within:border-navy focus-within:ring-2 focus-within:ring-navy/15 transition " + className}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input value={q} onChange={(e) => onQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="flex-1 min-w-0 bg-transparent text-[14px] text-text outline-none placeholder:text-text-muted" />
      {q && <button type="button" onClick={() => onQ("")} className="text-text-muted hover:text-text text-[15px] leading-none" aria-label="Clear">✕</button>}
    </div>
  );
}

export type FilterTab<K extends string> = { key: K; label: string; count?: number; alert?: boolean }; // alert: a count above 0 shows red

/** The filters as tabs across the card's top — one line, sideways scroll on a small screen. */
export function FilterTabs<K extends string>({ label, tabs, active, onPick }: {
  label: string; tabs: FilterTab<K>[]; active: K; onPick: (k: K) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex overflow-x-auto border-b border-line px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((t) => {
        const on = active === t.key;
        return (
          <button key={t.key} type="button" aria-pressed={on} onClick={() => onPick(t.key)}
            className={["relative shrink-0 inline-flex items-center gap-1.5 px-3.5 py-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors",
              on ? "text-navy" : "text-text-muted hover:text-text"].join(" ")}>
            {t.label}
            {t.count != null && (
              <span className={["min-w-[20px] text-center text-[11px] leading-[18px] px-1.5 rounded-full",
                on ? "bg-navy text-white" : t.alert && t.count > 0 ? "bg-red-50 text-red-600" : "bg-bg-soft text-text-muted"].join(" ")}>{t.count}</span>
            )}
            {on && <span aria-hidden="true" className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-navy" />}
          </button>
        );
      })}
    </div>
  );
}

/** The card: the filter tabs (optional) over the table or list. */
export function ListCard({ tabs, children }: { tabs?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-line shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
      {tabs}
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}
