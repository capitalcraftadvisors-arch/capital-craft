// Server-only OCR helper for bank statements uploaded at Step 4.
//
// Bank statement layouts vary widely by bank + statement type (e-PDF vs
// scanned photocopy vs consolidated statement). The parser is best-effort
// prefill only — the Step 4 UI shows every field as EDITABLE so the
// admin can correct anything OCR gets wrong or misses.
//
// Do NOT import this from client code.

import { visionDocumentText } from "./vision-server";
import { isValidIfsc } from "./doc-validation";
import { MOBILE_RE } from "./validators";
import { parseChequeFields } from "./cheque-parser";

export type BankStatementFields = {
  account_holder: string | null;
  bank_name:      string | null;
  // The branch name (Credit Fair, 23/12/2026) — read off the statement, else
  // looked up from the IFSC by the routes (lib/ifsc-branch).
  branch?:        string | null;
  account_no:     string | null;
  ifsc:           string | null;
  account_type:   string | null;
  mobile:         string | null;
  email:          string | null;
};

// Public entry point — runs Vision on the file then hands off to the
// text parser. Returns the raw OCR text alongside parsed fields so the
// extract-bank-statement route can persist it under ocr_raw_text for
// debugging misreads on real statements.
export async function extractBankStatement(
  buffer: Buffer,
  mimeType: string,
): Promise<{ fields: BankStatementFields; raw_text: string }> {
  const text = await visionDocumentText(buffer, mimeType);
  return { fields: parseBankStatement(text), raw_text: text };
}

// ── Parser ───────────────────────────────────────────────────────────

// Recognised Indian bank names. First case-insensitive whole-word match
// wins; anything not on this list falls through and the admin fills in
// the bank name manually.
const BANKS: string[] = [
  "State Bank of India", "SBI",
  "HDFC Bank", "HDFC",
  "ICICI Bank", "ICICI",
  "Axis Bank", "Axis",
  "Kotak Mahindra Bank", "Kotak",
  "Yes Bank",
  "IndusInd Bank",
  "IDFC First Bank", "IDFC FIRST",
  "IDBI Bank", "IDBI",
  "Punjab National Bank", "PNB",
  "Bank of Baroda", "BoB",
  "Bank of India", "BoI",
  "Union Bank of India", "Union Bank",
  "Canara Bank",
  "Indian Bank",
  "Central Bank of India",
  "UCO Bank",
  "Bank of Maharashtra",
  "Punjab & Sind Bank",
  "Federal Bank",
  "South Indian Bank",
  "Karnataka Bank",
  "Karur Vysya Bank",
  "City Union Bank",
  "Tamilnad Mercantile Bank", "TMB",
  "Dhanlaxmi Bank",
  "RBL Bank",
  "DCB Bank",
  "Bandhan Bank",
  "AU Small Finance Bank",
  "Equitas Small Finance Bank",
  "Ujjivan Small Finance Bank",
  "Jana Small Finance Bank",
  "Suryoday Small Finance Bank",
  "ESAF Small Finance Bank",
  "Utkarsh Small Finance Bank",
  "Fincare Small Finance Bank",
  "Capital Small Finance Bank",
  "Airtel Payments Bank",
  "Paytm Payments Bank",
  "Fino Payments Bank",
  "India Post Payments Bank",
];

// Common account-type labels seen in bank statements.
const ACCOUNT_TYPES: Array<{ re: RegExp; canonical: string }> = [
  { re: /\bsavings?\b/i,            canonical: "Savings" },
  { re: /\b(?:current|CA)\b/,       canonical: "Current" },
  { re: /\bsalary\b/i,              canonical: "Salary" },
  { re: /\bNRE\b/,                  canonical: "NRE" },
  { re: /\bNRO\b/,                  canonical: "NRO" },
  { re: /\boverdraft|\bOD account/i, canonical: "Overdraft" },
  { re: /\bfixed deposit|\bFD\b/i,  canonical: "Fixed Deposit" },
];

export function parseBankStatement(text: string): BankStatementFields {
  const t = text || "";
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // ── Bank name ─────────────────────────────────────────────
  let bank_name: string | null = null;
  for (const name of BANKS) {
    const re = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
    if (re.test(t)) { bank_name = canonicalBank(name); break; }
  }

  // ── IFSC ──────────────────────────────────────────────────
  // Format: 4 letters + 0 + 6 alphanumeric.
  const ifscMatch = t.match(/\b([A-Z]{4}0[A-Z0-9]{6})\b/);
  const ifsc = ifscMatch ? ifscMatch[1] : null;

  // ── Account number ────────────────────────────────────────
  // Prefer labelled hits (Account No, A/c No, Account Number).
  // Fall back to a long digit run (9-18 digits) that isn't another known number:
  // a helpline / toll-free (1800 / 1860, hyphen-grouped), a 10-digit mobile, or a
  // CIF / MICR / customer-ID / nomination value printed on passbooks & cheques.
  let account_no: string | null = null;
  // CIF / MICR / customer-ID / nomination / phone values: never the account number.
  const others = new Set(
    Array.from(t.matchAll(/(?:cif|micr|customer\s*id|cust\.?\s*id|nom(?:ination)?\.?\s*reg(?:n|istration)?\.?\s*no|phone|mobile|helpline)\s*(?:no\.?|number)?\s*[:\-]?\s*(\d[\d \-]{5,24})/gi))
      .map((m) => cleanAccount(m[1])),
  );
  const labelledAccount =
    // (the value may sit on the next line, but never merges two lines' digits)
    t.match(/(?:account\s*(?:no\.?|number|#)|a\/c\s*(?:no\.?|number)?|acct\s*no\.?)\s*[:\-]?\s*([\dX*][\dX* \-]{8,24})/i);
  const labelledDigits = labelledAccount ? cleanAccount(labelledAccount[1]) : "";
  if (labelledDigits.length >= 9 && !isOtherNumber(labelledAccount![1], labelledDigits)) {
    account_no = labelledDigits;
  } else {
    const runs = Array.from(t.matchAll(/\b\d[\d \-]{8,20}\d\b/g))
      .map((m) => ({ raw: m[0], digits: cleanAccount(m[0]) }))
      .filter((r) => r.digits.length >= 9 && r.digits.length <= 18 && !others.has(r.digits) && !isOtherNumber(r.raw, r.digits));
    if (runs.length > 0) account_no = runs[0].digits;
  }

  // ── Account type ──────────────────────────────────────────
  let account_type: string | null = null;
  for (const { re, canonical } of ACCOUNT_TYPES) {
    if (re.test(t)) { account_type = canonical; break; }
  }

  // ── Account holder name ───────────────────────────────────
  // Prefer explicit labels; fall back to the first name-shaped line
  // that isn't the bank name or an obvious noise line.
  let account_holder: string | null = null;
  const labelledHolder = t.match(/(?:account\s*holder(?:\s*name)?|customer\s*name|name\s*of\s*(?:account\s*holder|customer)|holder\s*name)\s*[:\-]\s*([A-Z][A-Za-z .'-]{2,80})/i)
    // Passbooks print a plain "Name :" line (not Branch / Bank / Father's name).
    ?? t.match(/^\s*name\s*[:\-]\s*([A-Za-z][A-Za-z .'-]{2,60})$/im);
  if (labelledHolder) {
    account_holder = titleName(stripHonorific(clean(labelledHolder[1])));
  } else {
    const noise = /(bank|branch|address|ifsc|account|statement|customer id|micr|nomination|balance|opening|closing|period|from|to|page|date|txn|transaction)/i;
    const candidate = lines.find(
      (l) => l.length >= 3 && l.length <= 60 && !noise.test(l) && looksLikeName(l)
        && (!bank_name || !l.toLowerCase().includes(bank_name.toLowerCase())),
    );
    if (candidate) account_holder = clean(candidate);
  }

  // ── Mobile ────────────────────────────────────────────────
  // Prefer labelled hits; fall back to any Indian mobile pattern
  // (starts with 6-9, exactly 10 digits) somewhere in the text.
  let mobile: string | null = null;
  const labelledMobile =
    t.match(/(?:mobile|phone|contact)\s*(?:no\.?|number)?\s*[:\-]?\s*(?:\+?91[\s\-]?)?([6-9]\d{9})\b/i);
  if (labelledMobile) {
    mobile = labelledMobile[1];
  } else {
    const anyMobile = t.match(/\b([6-9]\d{9})\b/);
    if (anyMobile) mobile = anyMobile[1];
  }

  // ── Email ─────────────────────────────────────────────────
  const emailMatch = t.match(/\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/);
  const email = emailMatch ? emailMatch[0] : null;

  // ── A cheque / passbook photo (pointer 5, 23/12/2026) ─────
  // The EPC may upload a cancelled cheque or a passbook page instead of a
  // statement: what the statement rules miss, the cheque reader (lib/cheque-parser:
  // Hindi labels, the MICR band left out, the bank from the IFSC) fills: the
  // account number (never a phone / helpline / CIF / MICR / customer-ID number,
  // nor digits cut out of a longer number), the IFSC, the bank name.
  let ifscOk = isValidIfsc(ifsc) ? ifsc : null;
  if (!account_no || !ifscOk || !bank_name) {
    const cheque = parseChequeFields(t);
    const acc = cheque.accountNumber;
    const standalone = (d: string) => new RegExp(`(?<!\\d)${d}(?!\\d)`).test(t);
    if (!account_no && acc && !others.has(acc) && !isOtherNumber(acc, acc) && standalone(acc)) account_no = acc;
    if (!ifscOk && isValidIfsc(cheque.ifsc)) ifscOk = cheque.ifsc;
    bank_name ??= cheque.bankName;
  }

  return {
    account_holder,
    bank_name,
    account_no,
    // Blank a mis-read IFSC (must match the AAAA0###### shape) rather than
    // save a wrong bank code.
    ifsc: ifscOk,
    account_type,
    mobile,
    email,
  };
}

// ── helpers ──────────────────────────────────────────────────────────

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim().replace(/[,.;:]+$/, "");
}

function cleanAccount(s: string): string {
  return s.replace(/[^\dX*]/gi, "");
}

function canonicalBank(hit: string): string {
  // Prefer the long-form name if the OCR matched the acronym.
  const promoteMap: Record<string, string> = {
    SBI:      "State Bank of India",
    HDFC:     "HDFC Bank",
    ICICI:    "ICICI Bank",
    Axis:     "Axis Bank",
    Kotak:    "Kotak Mahindra Bank",
    PNB:      "Punjab National Bank",
    BoB:      "Bank of Baroda",
    BoI:      "Bank of India",
    "Union Bank": "Union Bank of India",
    TMB:      "Tamilnad Mercantile Bank",
    "IDFC FIRST": "IDFC First Bank",
    IDBI:     "IDBI Bank",
  };
  return promoteMap[hit] ?? hit;
}

function looksLikeName(line: string): boolean {
  if (!line || /\d/.test(line)) return false;
  // Every word capitalised (a printed name) — lower-case OCR noise is rejected.
  const parts = line.split(/\s+/).filter(Boolean);
  const words = parts.filter((w) => /^[A-Z][A-Za-z.'-]+$/.test(w));
  return words.length >= 2 && words.length === parts.length;
}

// A digit run that is a phone / helpline number, never an account number.
function isOtherNumber(raw: string, digits: string): boolean {
  return /^18[06]0/.test(digits)               // toll-free / helpline
    || MOBILE_RE.test(digits)                  // a 10-digit mobile
    || (raw.match(/-/g) ?? []).length >= 2;     // hyphen-grouped phone (1800-11-22-11)
}

// "Mr. / Nr. (OCR'd Mr.) / Smt. / Shri …" off the front of a printed name.
function stripHonorific(name: string): string {
  return name.replace(/^(?:mr|nr|mrs|ms|miss|smt|shri|sri|kumari|km|m\/s)\.?\s+/i, "").trim();
}
function titleName(name: string): string {
  return name.split(/\s+/).map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w)).join(" ");
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
