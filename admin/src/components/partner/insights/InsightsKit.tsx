"use client";

// Business Insights — the pieces every insights page is built from: the period
// picker, KPI tiles, panels, ranked bars (a meter list), a thin segmented bar
// with its legend, and monthly columns (Recharts).
// Colours: the categorical slots in a fixed order (never cycled; a part keeps its
// slot whatever else is shown), one hue for a single series; text always in the
// text tokens, never in a series colour.

import type { ReactNode } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { INSIGHT_PERIODS, type InsightsPeriod } from "@/lib/insights";

/** Categorical slots, in order (validated as a set: adjacent pairs stay apart for colour-blind readers too). */
export const SLOT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"] as const;
/** A single series. */
export const ONE = SLOT[0];
const GRID = "#e9eef3";
const AXIS = "#6b8294"; // text-muted

// ── Period ────────────────────────────────────────────────────────────────────
export function PeriodPicker({ value, onChange, busy }: { value: InsightsPeriod; onChange: (p: InsightsPeriod) => void; busy?: boolean }) {
  return (
    <div role="group" aria-label="Period" aria-busy={busy || undefined}
      className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-line shadow-sm">
      {INSIGHT_PERIODS.map((p) => {
        const on = p.key === value;
        return (
          <button key={p.label} type="button" aria-pressed={on} onClick={() => onChange(p.key)}
            className={["h-8 px-3 rounded-lg text-[12.5px] font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy",
              on ? "bg-navy text-white shadow-sm" : "text-text-mid hover:bg-navy-soft hover:text-navy"].join(" ")}>
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

// ── KPI tile ──────────────────────────────────────────────────────────────────
export const KPI_ICON = {
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>,
  trophy: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" /></>,
  rupee: <><path d="M6 4h12M6 9h12M14 4c3 0 4 2.5 4 5s-2 5-5 5H6l9 7" /></>,
  bell: <><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16 10" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  wallet: <><path d="M3 7a2 2 0 0 1 2-2h13v4" /><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2" /><circle cx="16" cy="14.5" r="1.2" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  bank: <><path d="M3 10h18M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18" /><path d="M12 3 3 8h18z" /></>,
};

export function KpiTile({ label, value, sub, icon, warn }: {
  label: string; value: string; sub?: ReactNode; icon: keyof typeof KPI_ICON; warn?: boolean;
}) {
  return (
    <div className="bg-white rounded-2xl border border-line p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12.5px] font-semibold text-text-muted">{label}</p>
        <span aria-hidden className={["w-8 h-8 rounded-lg grid place-items-center shrink-0", warn ? "bg-warn-tint text-warn-ink" : "bg-navy-tint text-navy"].join(" ")}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{KPI_ICON[icon]}</svg>
        </span>
      </div>
      <p className="mt-1 font-display text-[26px] font-bold leading-tight text-navy-ink tabular-nums">{value}</p>
      {sub && <p className={["mt-0.5 text-[12.5px]", warn ? "text-warn-ink font-semibold" : "text-text-mid"].join(" ")}>{sub}</p>}
    </div>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">{children}</div>;
}

// ── Panel ─────────────────────────────────────────────────────────────────────
export function Panel({ title, sub, right, children, className = "" }: {
  title: string; sub?: string; right?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`bg-white rounded-2xl border border-line p-5 shadow-sm min-w-0 ${className}`}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h3 className="text-[14.5px] font-semibold text-navy-ink">{title}</h3>
          {sub && <p className="text-[12.5px] text-text-muted mt-0.5">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Nothing({ children = "Nothing in this period." }: { children?: ReactNode }) {
  return <p className="py-8 text-center text-[13px] text-text-muted">{children}</p>;
}

// ── Ranked bars (a meter list) ────────────────────────────────────────────────
// One row per part: its name, a bar against the largest, and its figure (+ a note).
export type RankRow = { label: string; value: number; figure: string; note?: string; color?: string };
export function RankBars({ rows, color = ONE }: { rows: RankRow[]; color?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!rows.length || max <= 0) return <Nothing />;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-[13px]" title={`${r.label}: ${r.figure}${r.note ? ` · ${r.note}` : ""}`}>
          <span className="truncate text-text-mid">{r.label}</span>
          <span className="h-2.5 rounded-full bg-bg-soft overflow-hidden">
            <span className="block h-full rounded-r-[4px] transition-[width] duration-500 ease-out" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: r.color ?? color }} />
          </span>
          <span className="text-right tabular-nums whitespace-nowrap">
            <span className="font-semibold text-text">{r.figure}</span>
            {r.note && <span className="ml-1.5 text-text-muted">{r.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ── Thin segmented bar + legend ───────────────────────────────────────────────
// One whole split into its parts (each with its own slot colour); the legend
// carries the names and figures, so the bar has no text.
export type Part = { label: string; value: number; color: string; figure?: string };
export function SegmentBar({ parts }: { parts: Part[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (total <= 0) return <Nothing />;
  return (
    <div>
      <div className="flex h-3.5 rounded-full overflow-hidden gap-[2px] bg-white" role="img"
        aria-label={parts.map((p) => `${p.label} ${p.figure ?? p.value}`).join(", ")}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.label} title={`${p.label}: ${p.figure ?? p.value}`} className="h-full transition-[flex-grow] duration-500 ease-out" style={{ flexGrow: p.value, background: p.color }} />
        ))}
      </div>
      <ul className="mt-4 grid gap-x-6 gap-y-2.5 sm:grid-cols-2 text-[13px]">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2 min-w-0">
            <span aria-hidden className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ background: p.color }} />
            <span className="truncate text-text-mid">{p.label}</span>
            <span className="ml-auto tabular-nums font-semibold text-text">{p.figure ?? p.value}</span>
            <span className="w-10 text-right tabular-nums text-text-muted">{Math.round((p.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Monthly columns ───────────────────────────────────────────────────────────
// Columns per month; two series stand side by side (2px apart) with a legend.
export type Series = { key: string; label: string; color: string };
export function MonthBars({ data, series, fmt, axisFmt }: {
  data: Record<string, string | number>[]; series: Series[];
  fmt: (v: number) => string; axisFmt?: (v: number) => string;
}) {
  const any = data.some((d) => series.some((s) => Number(d[s.key]) > 0));
  if (!any) return <Nothing />;
  return (
    <div>
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mb-3 text-[12.5px] text-text-mid">
          {series.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="w-2.5 h-2.5 rounded-[3px]" style={{ background: s.color }} />{s.label}
            </li>
          ))}
        </ul>
      )}
      <div className="h-[230px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: AXIS, fontSize: 12 }} interval="preserveStartEnd" />
            <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: AXIS, fontSize: 12 }} allowDecimals={false}
              tickFormatter={(v: number) => (axisFmt ?? fmt)(v)} />
            <Tooltip cursor={{ fill: "rgba(30,58,138,0.06)" }} content={<MonthTip series={series} fmt={fmt} />} />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

type TipProps = { active?: boolean; label?: string; payload?: { dataKey?: string | number; value?: number }[] };
function MonthTip({ active, label, payload, series, fmt }: TipProps & { series: Series[]; fmt: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl bg-white border border-line shadow-lg px-3 py-2 text-[12.5px]">
      <p className="font-semibold text-navy-ink mb-1">{label}</p>
      {series.map((s) => {
        const v = payload.find((p) => p.dataKey === s.key)?.value ?? 0;
        return (
          <p key={s.key} className="flex items-center gap-2 text-text-mid">
            <span aria-hidden className="w-2 h-2 rounded-[2px]" style={{ background: s.color }} />
            {s.label}<span className="ml-auto pl-4 font-semibold text-text tabular-nums">{fmt(Number(v))}</span>
          </p>
        );
      })}
    </div>
  );
}

/** "12K" / "1.2L" / "3.4Cr" — a compact rupee axis tick. */
export const rupeeTick = (v: number) =>
  v >= 1e7 ? `${+(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${+(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${+(v / 1e3).toFixed(0)}K` : String(v);
