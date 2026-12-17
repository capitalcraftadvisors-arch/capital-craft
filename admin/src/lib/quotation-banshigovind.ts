// Server-only. Banshigovind Energy & Infra's quotation — their own 2-page Word PDF is
// the template (templates/banshigovind-template.pdf), filled in place by
// lib/pdf-template. Page 1: the date, "Mr. / Mrs. <name>", the subject (system type
// + segment), the kW, the plant cost, the subsidy, the effective cost and the
// material lines (a line is rewritten only where it differs from the sample).
// Page 2 (benefits, bank details, terms) is unchanged. The template's text is Book
// Antiqua Bold, which can't be written into (a subset), so new values are in
// Times Bold — the nearest standard face.

import { PDFDocument, StandardFonts } from "pdf-lib";
import { editPage, inr, num, type Edit, type Fonts } from "./pdf-template";
import { BANSHIGOVIND, BANSHIGOVIND_MATERIAL, banshigovindLine } from "./quotation-brands";

export type BanshigovindInput = {
  date: string;            // DD/MM/YYYY
  customer_name: string;
  segment: "residential" | "commercial";
  system_type: string;     // On-Grid / Off-Grid / Hybrid
  kw: number;
  price: number;           // the plant cost
  subsidy: number;         // 0 = "NOT APPLICABLE"
  material: Record<string, string>;
};

/** The form values + today's date → the builder's input. */
export function banshigovindInput(b: Record<string, unknown>, date: string): BanshigovindInput {
  const s = (k: string) => String(b[k] ?? "").trim();
  const kw = Number(b.kw) || 0;
  const picked = b.material && typeof b.material === "object" ? (b.material as Record<string, unknown>) : {};
  return {
    date, customer_name: s("customer_name"), kw,
    segment: s("segment") === "commercial" ? "commercial" : "residential",
    system_type: BANSHIGOVIND.systemTypes.includes(s("system_type")) ? s("system_type") : BANSHIGOVIND.systemTypes[0],
    price: Math.max(0, Number(b.price) || 0), subsidy: Math.max(0, Number(b.subsidy) || 0),
    material: Object.fromEntries(BANSHIGOVIND_MATERIAL.map((r) => [r.key, banshigovindLine(r.key, kw, picked).replace(/\s+/g, " ").trim()])),
  };
}

// Page 1: each material line's value — where it starts (after "Item – ") and where
// the sample's line ends.
const LINES: Record<string, { at: [number, number]; to: number }> = {
  module: { at: [131.06, 352.61], to: 524 },
  inverter: { at: [131.78, 335.93], to: 352 },
  meter: { at: [135.62, 319.37], to: 298 },
  dc_cable: { at: [114.86, 302.69], to: 186 },
  ac_cable: { at: [114.26, 286.13], to: 321 },
  structure: { at: [106.58, 269.45], to: 475 },
  bos: { at: [116.30, 252.77], to: 457 },
};
const RIGHT = 560; // the text's right margin

/** Fills the Banshigovind template (readBundledTemplate("bundled:banshigovind")) → PDF bytes. */
export async function buildBanshigovindQuotation(i: BanshigovindInput, template: Buffer): Promise<Uint8Array> {
  const doc = await PDFDocument.load(template);
  const times = await doc.embedFont(StandardFonts.TimesRomanBold);
  const fonts: Fonts = { reg: times, bold: times };
  const [d, m, y] = i.date.split("/");
  const cell = (at: [number, number], to: number | undefined, text: string): Edit => ({ kind: "text", at, to, text, align: "center", fit: 160 });
  const edits: Edit[] = [
    { kind: "text", at: [463.18, 579.91], to: 531, text: `${d} / ${m} / ${y}` },
    { kind: "text", at: [95.66, 539.47], text: i.customer_name.toUpperCase(), fit: RIGHT - 95.66 },
    { kind: "text", at: [125.54, 513.55], to: 483, align: "center", fit: RIGHT - 40,
      text: `Sub: Quotation For ${i.system_type} Rooftop Solar System (${i.segment === "commercial" ? "Commercial" : "Residential"})` },
    cell([374.71, 493.03], 412, `${num(i.kw)} KW`),
    cell([373.39, 467.59], 413, inr(i.price)),
    cell([339.07, 442.15], undefined, i.subsidy > 0 ? inr(i.subsidy) : "NOT APPLICABLE"),
    cell([373.39, 416.59], 413, inr(Math.max(0, i.price - i.subsidy))),
  ];
  for (const r of BANSHIGOVIND_MATERIAL) {
    const text = i.material[r.key] ?? "";
    if (text === banshigovindLine(r.key, BANSHIGOVIND.sampleKw)) continue; // as printed in the sample
    const { at, to } = LINES[r.key];
    edits.push({ kind: "text", at, to, text, fit: RIGHT - at[0] });
  }
  editPage(doc, doc.getPages()[0], edits, fonts);
  return doc.save();
}
