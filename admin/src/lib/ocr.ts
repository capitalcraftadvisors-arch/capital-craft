import { authHeaders } from "./auth";
import type { StakeholderDocKind } from "./epc-stakeholders";

// PAN / GST / GSTR-3B OCR now goes through the same-origin Node route
// /api/ocr, which reads the document with Gemini (primary) and falls back to
// the Vision Edge Function automatically. The route returns the SAME shapes
// these callers already expect, so the client just forwards the file and
// returns the JSON — the name/address/validation enrichment that used to live
// here now runs server-side. (Cheque OCR goes through /api/epc/extract-cheque.)

export type GstR3bOcrResult =
  | {
      ok: true;
      gstin: string | null;
      legal_name: string | null;
      trade_name: string | null;
      total_taxable_value: number | null;
      month: string | null;        // "Jan" | "Feb" | ... | "Dec" or null
      quarter: string | null;      // "Apr-Jun" | "Jul-Sep" | "Oct-Dec" | "Jan-Mar" or null
      year: number | null;         // 4-digit, e.g. 2024
      period_raw: string | null;   // raw text after "Period" label (debug)
      raw_text: string;
    }
  | { ok: false; error: string };

// file -> base64 -> /api/ocr. Passes mimeType
// through so the function can route PDFs to files:annotate (Vision's PDF
// endpoint) instead of images:annotate.
export async function extractGstR3b(file: File): Promise<GstR3bOcrResult> {
  const base64 = await fileToBase64(file);
  const res = await fetch(`/api/ocr`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ type: "gstr3b", imageBase64: base64, mimeType: file.type }),
  });
  return res.json();
}

// Extended PAN OCR result. The Deno extract-pan Edge Function still
// returns only { ok, pan, raw_text } — we enrich the success payload
// client-side by running parsePanFields on the raw_text to pull the
// name / father's name / DOB off the card. Existing Page 1 callers
// that only read `pan` are unaffected.
export type PanOcrResult =
  | {
      ok: true;
      raw_text: string;
      pan: string | null;
      name: string | null;
      father_name: string | null;
      dob: string | null;
      // The card carries the holder's signature (0166); null = can't tell.
      signed?: boolean | null;
    }
  | { ok: false; error: string };

export async function extractPan(file: File): Promise<PanOcrResult> {
  const base64 = await fileToBase64(file);
  const res = await fetch(`/api/ocr`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ type: "pan", imageBase64: base64, mimeType: file.type }),
  });
  // The route already returns { ok, raw_text, pan, name, father_name, dob, signed }
  // with the PAN validated and the name/father/DOB parsed server-side.
  return res.json();
}

export type GstLegalNameOcrResult =
  | {
      ok: true;
      gstin: string | null;
      legal_name: string | null;
      trade_name: string | null;
      // Principal Place of Business address. May be supplied by the Edge
      // Function directly; if absent we derive it client-side from raw_text
      // (see parseGstAddress) so the field auto-fills without a redeploy.
      address: string | null;
      raw_text: string;
    }
  | { ok: false; error: string };

// Mirrors extractPan / extractGstR3b. PDFs and images both supported via
// the Edge Function's internal mimeType branching.
export async function extractGstLegalName(file: File): Promise<GstLegalNameOcrResult> {
  const base64 = await fileToBase64(file);
  const res = await fetch(`/api/ocr`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ type: "gst", imageBase64: base64, mimeType: file.type }),
  });
  // The route returns { ok, gstin, legal_name, trade_name, address, raw_text }
  // with the GSTIN validated and the address derived server-side.
  return res.json();
}

/** A short AI title for any document ("ITR 2024-25"), or null → keep the file's own name. */
export async function nameDocument(file: File): Promise<string | null> {
  try {
    const base64 = await fileToBase64(file);
    const res = await fetch(`/api/ocr`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ type: "doc_name", imageBase64: base64, mimeType: file.type }),
    });
    const j = await res.json().catch(() => null);
    return j?.ok && typeof j.name === "string" ? j.name : null;
  } catch {
    return null;
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const result = r.result as string;
      // Strip "data:image/png;base64," prefix
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Reads a member's just-uploaded PAN / Aadhaar (an EPC: its own members, onboarding
 *  Step 3; the Capital Craft team: any EPC). The fields read, {} on a miss — never throws;
 *  the fields are simply typed by hand then. */
export async function readStakeholderDoc(epcId: string, kind: StakeholderDocKind, file: File): Promise<Record<string, string>> {
  try {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    const res = await fetch(`/api/admin/epc/${epcId}/extract-stakeholder`, { method: "POST", headers: authHeaders(), body: fd });
    const j = await res.json().catch(() => ({}));
    return res.ok && j?.ok && j.fields ? (j.fields as Record<string, string>) : {};
  } catch {
    return {};
  }
}
