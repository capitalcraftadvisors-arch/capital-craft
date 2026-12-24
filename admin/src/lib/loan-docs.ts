// Server-only OCR helpers for the loan-application Step 3 documents:
//   - Proforma invoice / quotation  → total_project_cost, project_size,
//                                     panel_brand, inverter_brand
//   - Latest electricity bill       → monthly_bill_amount, discom_name,
//                                     ca_number, pincode, ebill_address,
//                                     ebill_name
//
// Parsing is heuristic — the extracted fields are shown back to the
// admin for review + edit before persistence. If any regex misses, the
// admin fills the field in by hand.
//
// Do NOT import this file from client code.

import { visionDocumentText } from "./vision-server";
import { brandHits, brandIn } from "./creditfair-fields";

// ── Public types ─────────────────────────────────────────────────────

export type ProformaFields = {
  total_project_cost: number | null;
  project_size:       number | null;
  project_size_unit:  "kw" | "mw" | null;
  // The solar panel and inverter make (lib/creditfair-fields): the EPC confirms or
  // changes them in the loan chat.
  panel_brand?:       string | null;
  inverter_brand?:    string | null;
};

export type EbillFields = {
  monthly_bill_amount: number | null;
  discom_name:         string | null;
  ca_number:           string | null;
  pincode:             string | null;
  ebill_address_line:  string | null;
  ebill_name:          string | null;
};

// ── Public helpers ───────────────────────────────────────────────────

export async function extractProforma(
  buffer: Buffer,
  mimeType: string,
): Promise<{ fields: ProformaFields; raw_text: string }> {
  const text = await visionDocumentText(buffer, mimeType);
  return { fields: parseProforma(text), raw_text: text };
}

export async function extractEbill(
  buffer: Buffer,
  mimeType: string,
): Promise<{ fields: EbillFields; raw_text: string }> {
  const text = await visionDocumentText(buffer, mimeType);
  return { fields: parseEbill(text), raw_text: text };
}

// ── Proforma / quotation parser ──────────────────────────────────────

export function parseProforma(text: string): ProformaFields {
  const t = text || "";

  // Grand total: try labelled hits first, then fall back to the LARGEST
  // rupee-shaped number on the page (which is almost always the total).
  const labelledTotals = findAllAmounts(t, [
    /grand\s*total[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
    /total\s*amount(?:\s*payable)?[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
    /amount\s*payable[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
    /total\s*\(inr\)[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
    /net\s*total[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
  ]);
  let total_project_cost: number | null = null;
  if (labelledTotals.length > 0) {
    total_project_cost = Math.max(...labelledTotals);
  } else {
    // Fallback: pick the largest rupee-shaped number that isn't a phone,
    // GST rate, or PIN code. Solar quotes are usually 6-figure or higher.
    const rupees = Array.from(t.matchAll(/(?:INR|Rs\.?|₹)\s*([\d,]+(?:\.\d+)?)/gi))
      .map((m) => Number(m[1].replace(/,/g, "")))
      .filter((n) => Number.isFinite(n) && n >= 10000);
    if (rupees.length > 0) total_project_cost = Math.max(...rupees);
  }

  // Project size: capture a number and its unit (kW / kilowatt / MW / megawatt).
  // Solar quotes usually print "3.5 kW" or "5 kilowatt".
  let project_size:      number | null                 = null;
  let project_size_unit: "kw" | "mw" | null            = null;
  const sizeMatch = t.match(/([\d]+(?:\.\d+)?)\s*(kilowatt|megawatt|kw|mw)\b/i);
  if (sizeMatch) {
    const n = Number(sizeMatch[1]);
    if (Number.isFinite(n)) {
      project_size = n;
      const u = sizeMatch[2].toLowerCase();
      project_size_unit = u.startsWith("m") ? "mw" : "kw";
    }
  }

  // Panel / inverter make: a name from the lists (lib/quotation-brands), read on
  // the line that names the part.
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const panel_brand = brandOnLines("panel_brand", lines);
  const inverter_brand = brandOnLines("inverter_brand", lines);

  return { total_project_cost, project_size, project_size_unit, panel_brand, inverter_brand };
}

// The words naming each part on a quotation line, and those naming any part.
const PART_WORDS: Record<string, RegExp> = { panel_brand: /\b(?:modules?|panels?|spv)\b/gi, inverter_brand: /\binverters?\b/gi };
const ANY_PART = /\b(?:modules?|panels?|spv|inverters?|structures?|cables?|wires?|acdb|dcdb|earthing|batter(?:y|ies)|meters?)\b/gi;
// What ends one item's words on a line: a joining word or sign (the next item
// starts), or a punctuation break (an item's details may run on past one:
// "Mono PERC, make: Adani").
const JOINS = /[&+]|\b(?:and|with)\b/gi;
const BREAKS = /[,;|/]/g;
// A document's title ("Solar Panel Quotation"): the line under it is the letterhead.
const TITLE = /\b(?:quotation|quote|proforma|invoice|estimate|proposal)\b/i;
type Span = { at: number; end: number };
const spans = (s: string, re: RegExp): Span[] => [...s.matchAll(re)].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));

// A part's make on a line naming the part: the brand nearest the part's word within
// its own clause, else within its item; else on the next line when that names no
// part and this line isn't the title (a table's make column often comes out one
// line down). Null when none.
function brandOnLines(field: string, lines: string[]): string | null {
  const own = PART_WORDS[field];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const words = spans(line, own);
    if (!words.length) continue;
    const hits = brandHits(field, line);
    // Where the item ends: another part's word or a joining word; the clause also at a break.
    const others = spans(line, ANY_PART).filter((p) => line.slice(p.at, p.end).search(own) < 0);
    const item = [...others, ...spans(line, JOINS)];
    const clause = [...item, ...spans(line, BREAKS)];
    for (const w of words) {
      const hit = nearestBrand(hits, w, clause, line.length) ?? nearestBrand(hits, w, item, line.length);
      if (hit) return hit;
    }
    const next = lines[i + 1] ?? "";
    const below = TITLE.test(line) || next.search(ANY_PART) >= 0 ? null : brandIn(field, next);
    if (below) return below;
  }
  return null;
}

// The brand of `hits` nearest the part's word `w`, between the `stops` either side of
// it (a line `len` long); the longer where two are as near. Null when none.
function nearestBrand(hits: (Span & { name: string })[], w: Span, stops: Span[], len: number): string | null {
  const lo = Math.max(0, ...stops.filter((s) => s.end <= w.at).map((s) => s.end));
  const hi = Math.min(len, ...stops.filter((s) => s.at >= w.end).map((s) => s.at));
  const gap = (h: Span) => (h.end <= w.at ? w.at - h.end : h.at >= w.end ? h.at - w.end : 0);
  const near = hits.filter((h) => h.at >= lo && h.end <= hi).sort((a, b) => gap(a) - gap(b) || (b.end - b.at) - (a.end - a.at));
  return near[0]?.name ?? null;
}

// ── Electricity bill parser ──────────────────────────────────────────

// Common Indian DISCOM names / regulator abbreviations we scan for.
// Case-insensitive. We match on word boundaries so "MSEDCL" isn't
// mistaken for a substring of another word.
const DISCOMS = [
  "BSES Rajdhani",
  "BSES Yamuna",
  "BSES",
  "Tata Power Delhi",
  "Tata Power",
  "Adani Electricity",
  "Adani",
  "MSEDCL",
  "Torrent Power",
  "TSSPDCL",
  "TSNPDCL",
  "APSPDCL",
  "APEPDCL",
  "APCPDCL",
  "PSPCL",
  "UPPCL",
  "PVVNL",
  "DVVNL",
  "MVVNL",
  "PuVVNL",
  "KSEB",
  "TANGEDCO",
  "TNEB",
  "BESCOM",
  "MESCOM",
  "HESCOM",
  "GESCOM",
  "CESCOM",
  "CESC",
  "DHBVN",
  "UHBVN",
  "KESCO",
  "MPPKVVCL",
  "MP Paschim",
  "MP Madhya",
  "MP Poorv",
  "CSPDCL",
  "JVVNL",
  "AVVNL",
  "JDVVNL",
  "WBSEDCL",
  "APDCL",
];

// Hindi DISCOM headers → canonical short names. Rajasthan's three
// state boards print only the Hindi long-form in the bill header.
const HINDI_DISCOMS: Array<[RegExp, string]> = [
  [/जयपुर\s*विद्युत\s*वितरण/,  "JVVNL"],
  [/अजमेर\s*विद्युत\s*वितरण/,  "AVVNL"],
  [/जोधपुर\s*विद्युत\s*वितरण/, "JDVVNL"],
];

export function parseEbill(text: string): EbillFields {
  const t = text || "";
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // ── Bill amount ─────────────────────────────────────────
  // Layer 1 — Hindi total-consumption label (JVVNL-family bills):
  // "कुल उपभोग राशि (क्रम 11 से 17 तक का योग)". Vision reads these
  // table PDFs in block order, so the value may be a few lines AFTER
  // the label mixed with other rows' zeros — scan the next standalone
  // numeric lines and take the max positive (validated against a real
  // JVVNL bill: picks 3646.89 out of [0.00, 0.00, 0.00, 3646.89]).
  let monthly_bill_amount: number | null = null;
  const hindiAmountIdx = lines.findIndex((l) => /कुल\s*उपभोग\s*राशि/.test(l));
  if (hindiAmountIdx >= 0) {
    const inline = lines[hindiAmountIdx].match(/([\d,]+\.\d{1,4})\s*$/);
    if (inline) {
      const n = Number(inline[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) monthly_bill_amount = n;
    }
    if (monthly_bill_amount === null) {
      const cands: number[] = [];
      for (let i = hindiAmountIdx + 1; i < Math.min(lines.length, hindiAmountIdx + 10) && cands.length < 6; i++) {
        const m = lines[i].match(/^([\d,]+\.\d{1,4})$/);
        if (m) {
          const n = Number(m[1].replace(/,/g, ""));
          if (Number.isFinite(n)) cands.push(n);
        }
      }
      const positive = cands.filter((n) => n > 0);
      if (positive.length > 0) monthly_bill_amount = Math.max(...positive);
    }
  }
  // Layer 2 — English labelled totals (other boards' bills).
  if (monthly_bill_amount === null) {
    const labelled = findAllAmounts(t, [
      /amount\s*payable[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
      /net\s*payable[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
      /net\s*amount[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
      /total\s*amount(?:\s*due)?[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
      /bill\s*amount[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
      /amount\s*due[^\d\n]{0,20}([\d,]+(?:\.\d+)?)/i,
    ]);
    monthly_bill_amount = labelled.length > 0 ? Math.max(...labelled) : null;
  }

  // ── DISCOM ──────────────────────────────────────────────
  // Hindi header mappings first (Rajasthan boards), then the English list.
  let discom_name: string | null = null;
  for (const [re, name] of HINDI_DISCOMS) {
    if (re.test(t)) { discom_name = name; break; }
  }
  if (!discom_name) {
    for (const name of DISCOMS) {
      const re = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
      if (re.test(t)) { discom_name = name; break; }
    }
  }

  // ── CA / Consumer / K number ────────────────────────────
  // Layer 1 — Hindi के.नं with the value on the same line.
  // Layer 2 — standalone 11-14 digit line near the top of the doc
  //   (block-ordered JVVNL PDFs print the K.no value lines away from
  //   its label; 11-14 digits excludes 10-digit mobiles, 9-digit bill
  //   numbers, and 7-digit subdivision codes).
  // Layer 3 — English labels (existing behavior).
  let ca_number: string | null = null;
  const kInline = t.match(/के\.?\s*नं?\.?\s*[:\-]?\s*(\d{6,15})/);
  if (kInline) ca_number = kInline[1];
  if (!ca_number) {
    for (let i = 0; i < Math.min(lines.length, 40); i++) {
      if (/^\d{11,14}$/.test(lines[i])) { ca_number = lines[i]; break; }
    }
  }
  if (!ca_number) {
    const caMatch =
      t.match(/(?:consumer\s*(?:no|number|id|account)|k\.?\s*no|ca\s*no|account\s*(?:no|number)|service\s*(?:no|number)|bp\s*no)\s*[:\-.]?\s*([A-Z0-9][A-Z0-9\-\/]{4,20})/i);
    if (caMatch) ca_number = caMatch[1].trim();
  }

  // ── PIN code ────────────────────────────────────────────
  // Still parsed (harmless) but the Step 3 UI intentionally does NOT
  // prefill from it — the installation pincode is entered manually
  // because the bill's address may differ from the install site.
  const pinMatch = t.match(/\b([1-9]\d{5})\b/);
  const pincode = pinMatch ? pinMatch[1] : null;

  // ── Address line ────────────────────────────────────────
  // Layer 1 — Hindi पता with the value inline.
  // Layer 2 — Latin-uppercase line immediately preceding the मोबाइल
  //   line (block-ordered JVVNL PDFs place the address value there).
  // Layer 3 — English Address label (existing behavior).
  let ebill_address_line: string | null = null;
  const pataInline = t.match(/पता\s*[.:\-]?\s*([A-Z0-9][A-Z0-9\s,.\/\-]{5,150})/);
  if (pataInline) ebill_address_line = clean(pataInline[1]);
  if (!ebill_address_line) {
    const mobileIdx = lines.findIndex((l) => /^मोबाइल/.test(l));
    if (mobileIdx > 0 && /^[A-Z0-9][A-Z0-9\s,.\/\-]{5,}$/.test(lines[mobileIdx - 1])) {
      ebill_address_line = clean(lines[mobileIdx - 1]);
    }
  }
  if (!ebill_address_line) {
    const addrIdx = t.search(/(?:service\s*address|billing\s*address|address)\s*[:\-]/i);
    if (addrIdx >= 0) {
      const tail = t.slice(addrIdx).replace(/^[^:\-]+[:\-]\s*/, "");
      const cutAt = Math.min(
        indexOrEnd(tail, /\n\s*(?:consumer|meter|k\.?\s*no|ca\s*no|bill\s*no|month|reading|discount|rebate)/i),
        indexOrEnd(tail, /\b\d{6}\b/),   // PIN often ends the address block
        200,
      );
      ebill_address_line = clean(tail.slice(0, cutAt).replace(/\s+/g, " "));
      if (ebill_address_line.length < 8) ebill_address_line = null;
    }
  }

  // ── Name on bill ────────────────────────────────────────
  // Layer 1 — Latin-uppercase line between the नाम and पता labels
  //   (block-ordered JVVNL layout).
  // Layer 2 — English name labels (existing behavior).
  let ebill_name: string | null = null;
  const naamIdx = lines.findIndex((l) => /^नाम/.test(l));
  if (naamIdx >= 0) {
    // Value may be inline or on the following line.
    const inline = lines[naamIdx].match(/^नाम\s*[.:\-]?\s*([A-Z][A-Z\s.'-]{2,80})$/);
    if (inline) {
      ebill_name = clean(inline[1]);
    } else if (naamIdx + 1 < lines.length && /^[A-Z][A-Z\s.'-]{2,80}$/.test(lines[naamIdx + 1])) {
      ebill_name = clean(lines[naamIdx + 1]);
    }
  }
  if (!ebill_name) {
    const nameMatch = t.match(/(?:consumer\s*name|customer\s*name|name\s*of\s*consumer|name)\s*[:\-]\s*([A-Z][A-Za-z .'-]{2,60})/i);
    if (nameMatch) ebill_name = clean(nameMatch[1]);
  }

  return {
    monthly_bill_amount,
    discom_name,
    ca_number,
    pincode,
    ebill_address_line,
    ebill_name,
  };
}

// ── Internal helpers ─────────────────────────────────────────────────

function findAllAmounts(text: string, patterns: RegExp[]): number[] {
  const out: number[] = [];
  for (const re of patterns) {
    const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
    const gre = new RegExp(re.source, flags);
    for (const m of text.matchAll(gre)) {
      const n = Number((m[1] ?? "").replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) out.push(n);
    }
  }
  return out;
}

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim().replace(/[,.;:]+$/, "");
}

function indexOrEnd(haystack: string, needle: RegExp): number {
  const i = haystack.search(needle);
  return i < 0 ? haystack.length : i;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
