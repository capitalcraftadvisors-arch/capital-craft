// Aadhaar masking — pure, no imports, so light routes can use it without
// loading lib/aadhaar (which pulls in sharp, GCS, Vision and Gemini).

// Example: maskAadhaar("123456789012") -> "xxxxxxxx9012". null unless 12 digits.
export function maskAadhaar(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 12) return null;
  return "xxxxxxxx" + digits.slice(-4);
}

/** A masked Aadhaar number ("xxxxxxxx1234": any case, spaces, dashes or *) as
 *  normalizeAadhaar takes it, else null. A form with no full number sends the masked
 *  copy on file, so a save keeps it (classic Steps 2 and 3, 23/12/2026). */
export function maskedAadhaar(v: unknown): string | null {
  const s = String(v ?? "").replace(/[\s-]/g, "");
  return /^[x*]{8}\d{4}$/i.test(s) ? s : null;
}

// The two columns one Aadhaar writes: the full number (aadhaar_number /
// coapp_aadhaar_number) and its masked copy (*_masked).
export type AadhaarCols = { number: string | null; masked: string | null };
export const AADHAAR_INVALID = "Aadhaar number must be 12 digits.";

// THE rule for writing an Aadhaar number (15/12/2026 — four routes stored it as
// full / masked / NULL / 4 digits). `stored` = the full number already on file.
//   • 12 digits (spaces / dashes allowed) → the full number + its masked copy.
//   • masked "xxxxxxxx1234" (any case, spaces, or *) → the masked copy; the
//     stored full number is kept only when its last 4 match (else it's another
//     card, so the full column is cleared). Never puts a masked value in the
//     full column.
//   • empty → both null (the caller decides whether an absent value clears).
//   • anything else → { error } — the route answers 400.
export function normalizeAadhaar(
  input: string | null | undefined,
  stored?: string | null,
): AadhaarCols | { error: string } {
  const s = String(input ?? "").replace(/[\s-]/g, "");
  if (!s) return { number: null, masked: null };
  if (/^\d{12}$/.test(s)) return { number: s, masked: maskAadhaar(s) };
  const m = /^[x*]{8}(\d{4})$/i.exec(s);
  if (!m) return { error: AADHAAR_INVALID };
  const full = String(stored ?? "").replace(/[\s-]/g, "");
  return { number: /^\d{12}$/.test(full) && full.endsWith(m[1]) ? full : null, masked: "xxxxxxxx" + m[1] };
}
