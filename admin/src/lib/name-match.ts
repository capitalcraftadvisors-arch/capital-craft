// Fuzzy "same person?" check for names read off ID cards and bills by OCR, the
// ONE matcher of both loan chats, the applicant / co-applicant role decision
// (lib/loan-roles), the loan Checks (lib/loan-verification) and the team's
// combined-PDF read (bundle-docs). Pure: safe in the browser and on the server.
//
// Pointer 4 (23/12/2026): an e-bill printed "Mrs. Sita Devi W/O Ram" and an
// Aadhaar "Sita Devi" are one person; the husband "Ram" is not. So a name loses
// its titles and its relation part (W/O, S/O, … and everything after it) before
// it is compared, joined letters and common spellings match ("SITADEVI",
// "Seeta", "Laxmi", "Mohd"), initials match a word's first letter ("R K Sharma"
// = "Ram Kumar Sharma") and the given-name rule stays. One shared word is never
// enough: not a surname ("R K Sharma" is not "Sunita Sharma"), and not a name's
// leading Md / Syed / Sheikh ("Md Salim" is not "Mohd Rafiq").

// Leading titles, repeated ("Late Shri"): a title is a whole word followed by a
// dot or a space ("Mrs.Sita", "Smt Sita"), so "Draupadi", "Shyam", "Latesh" and
// "Srinivas" keep their letters. Longer spellings first.
const TITLE_RE = /^(?:m\s*\/\s*s|mrs|mr|miss|ms|smt|shrimati|shri|sushri|sri|sh|kumari|kum|km|dr|late)(?:\s*\.\s*|\s+|$)/i;
// A relation part: W/O, S/O, D/O, C/O, H/O and WD/O (widow of) with a slash, a
// backslash or a dot, or a space ("W O"); "0" for an OCR'd "O" and "5" for an OCR'd
// "S"; the bare words WO / SO / DO; or "wife of", "son of", … Group 1 is what comes
// before it (the start, or a non-letter: no lookbehind, which older Safari can't
// parse), group 2 the part itself.
const RELATION_RE = new RegExp(
  "(^|[^a-z])(" + [
    String.raw`w\s*d\s*[\/\\.]\s*[o0]\.?`,
    String.raw`[wsdch5]\s*[\/\\]\s*[o0]\.?`,
    String.raw`[wsdch5]\s*\.\s*[o0]\.?(?![a-z])`,
    String.raw`[wsdch5]\s+[o0](?![a-z0-9])`,
    String.raw`(?:wo|so|do)(?![a-z])`,
    String.raw`(?:wife|son|daughter|care|husband|widow)\s+of(?![a-z])`,
  ].join("|") + ")",
  "i",
);
// Hindi relation words a bill may print transliterated ("SITA DEVI PATNI RAM
// KUMAR"): a relation only between two names, so a surname "Patni" stays.
const HINDI_RELATION_RE = /\s+(?:patni|putra|putri)\s+\p{L}[\s\S]*$/iu;
// The relation each part names: its word, else its first letter ("5" = "s").
const RELATION_WORD: Record<string, Relation> = { wife: "w", widow: "w", wd: "w", son: "s", daughter: "d", care: "c", husband: "h" };
export type Relation = "w" | "s" | "d" | "c" | "h";
// What may sit before a name, or between a title / relation part and the name
// ("C/O: Ram", "W/O - Ram"); a "5" stays (it may be an OCR'd S of "S/O").
const LEAD_RE = /^[^\p{L}5]+/u;

function stripTitles(s: string): string {
  let rest = s.replace(LEAD_RE, ""), before = "";
  while (before !== rest) {
    before = rest;
    rest = rest.replace(TITLE_RE, "").replace(LEAD_RE, "");
  }
  return rest;
}

/** The relation a name STARTS with (an Aadhaar care-of: "W/O Ram Kumar" → "w",
 *  "S/O Ram" → "s", "Wife of Ram" → "w"), else null (a person's own name). */
export function relationOf(s: string | null | undefined): Relation | null {
  const m = RELATION_RE.exec(stripTitles(String(s ?? "")));
  if (!m || m.index + m[1].length !== 0) return null;
  const part = m[2].toLowerCase();
  const word = part.match(/^[a-z]+/)?.[0] ?? "";
  return RELATION_WORD[word] ?? ((part[0] === "5" ? "s" : part[0]) as Relation);
}

/** A person's own name from a name as printed: leading titles and a relation part
 *  (W/O, S/O, D/O, C/O, H/O, WD/O, WO, SO, DO, "wife of", "son of", "daughter of",
 *  "care of", "husband of", "widow of", and PATNI / PUTRA / PUTRI between two names)
 *  and EVERYTHING after it removed; punctuation runs become one space; letters and
 *  case kept. A name that STARTS with a relation part (an Aadhaar care-of: "S/O Ram
 *  Prasad", "C/O: Ram Prasad") keeps what follows it (see relationOf).
 *  "Mrs. Sita Devi W/O Ram" → "Sita Devi"; "SMT.SITADEVI W/O RAM" → "SITADEVI";
 *  "S/O Ram Prasad" → "Ram Prasad"; "" / null → "". */
export function personNameOnly(s: string | null | undefined): string {
  let rest = String(s ?? "");
  for (let guard = 0; guard < 10; guard++) {
    rest = stripTitles(rest);
    const m = RELATION_RE.exec(rest);
    if (!m) break;
    const at = m.index + m[1].length;
    if (at > 0) { rest = rest.slice(0, at); break; }
    // Starts with the relation part: the name is what follows it.
    rest = rest.slice(m[2].length).replace(LEAD_RE, "");
  }
  return rest.replace(HINDI_RELATION_RE, "").replace(/[^\p{L}\p{M}]+/gu, " ").trim();
}

// One spelling for the common variants: Mohd / Md / Mohammed → Mohammad, then
// ksh → x (Lakshmi = Laxmi), ph → f, w → v, ee → i (Seeta = Sita), oo → u
// (Pooja = Puja), any doubled letter → one.
const ALIASES: Record<string, string> = {
  md: "mohammad", mohd: "mohammad", mohamed: "mohammad", mohammed: "mohammad", muhammad: "mohammad", mohamad: "mohammad",
};
const single = (w: string) => w.replace(/([a-z])\1+/g, "$1");
function fold(word: string): string {
  const w = ALIASES[word] ?? word;
  return single(w.replace(/ksh/g, "x").replace(/ph/g, "f").replace(/w/g, "v").replace(/ee/g, "i").replace(/oo/g, "u"));
}
// Words many names start with that are not the given name ("Md Salim", "Syed
// Ali", "Sk Rafiq"): skipped by the given-name rule, never counted as a shared word.
const PREFIXES = new Set(["mohammad", "syed", "sayed", "saiyad", "shaikh", "sheikh", "shekh", "sk", "mirza", "khwaja", "haji", "hafiz"].map(fold));

// A name's words: `key` the folded word ("" for a 1-letter initial), `first` the
// letter as printed (an initial matches a word by it).
type Word = { key: string; first: string };
function nameWords(s: string | null | undefined): Word[] {
  return personNameOnly(s).toLowerCase().split(/[^a-z]+/).filter(Boolean)
    .map((t) => ({ key: t.length >= 2 ? fold(t) : "", first: t[0] }));
}

/** Comparable words of personNameOnly(s): lower case, letters only, words of 2+
 *  letters, each spelling-folded (above). */
export function nameTokens(s: string | null | undefined): string[] {
  return nameWords(s).filter((w) => w.key).map((w) => w.key);
}

// One side's words joined equal a run of the other's joined ("sitadevi" =
// "sita" + "devi"); a letter doubled across the join counts once. One word equal
// to one word is not a join (that is the one-shared-word case).
function joinedIn(whole: string[], words: string[]): boolean {
  const target = single(whole.join(""));
  for (let i = 0; i < words.length; i++) {
    let run = "";
    for (let j = i; j < words.length && single(run).length < target.length; j++) {
      run += words[j];
      if (single(run) === target && (whole.length > 1 || j > i)) return true;
    }
  }
  return false;
}

// Every word of `x` is in `y`, in order, with at least one initial: an initial
// matches a word (or an initial) with its first letter ("R K Sharma" in "Ram
// Kumar Sharma"). Needs a whole word and two words.
function initialsIn(x: Word[], y: Word[]): boolean {
  if (x.length < 2 || x.every((w) => w.key) || !x.some((w) => w.key)) return false;
  let j = 0;
  for (const w of x) {
    while (j < y.length && !(w.key ? y[j].key === w.key : y[j].first === w.first)) j++;
    if (j++ >= y.length) return false;
  }
  return true;
}

/** Same person? true when either side has no word (unreadable never blocks), when
 *  both have the same words, when the given names (the first word after any Md /
 *  Syed / … prefix) are equal, when every word of one (two words or more, prefixes
 *  not counted) is in the other, when one side's initials and words fit the other
 *  in order ("R K Sharma" = "Ram Kumar Sharma"), or when one side's words joined
 *  equal a run of the other side's words joined ("sitadevi" = "sita"+"devi").
 *  Sharing one word only (a surname: Singh / Devi / Sharma; a prefix: Md) is NOT
 *  enough: "Surendra Singh Gaur" and "Kiran Devi Kanwar Singh" are two people. */
export function namesLikelySame(a: string | null | undefined, b: string | null | undefined): boolean {
  const wa = nameWords(a), wb = nameWords(b);
  const ta = wa.filter((w) => w.key).map((w) => w.key), tb = wb.filter((w) => w.key).map((w) => w.key);
  if (ta.length === 0 || tb.length === 0) return true; // unreadable → don't force a co-applicant
  if (ta.join(" ") === tb.join(" ")) return true;
  const ra = wa.filter((w) => !PREFIXES.has(w.key)), rb = wb.filter((w) => !PREFIXES.has(w.key));
  if (ra[0]?.key && ra[0].key === rb[0]?.key) return true; // the given name (an initial isn't one)
  const contained = (x: Word[], y: string[]) => {
    const own = x.filter((w) => w.key).map((w) => w.key);
    return own.length >= 2 && own.every((t) => y.includes(t));
  };
  if (contained(ra, tb) || contained(rb, ta)) return true;
  if (initialsIn(ra, rb) || initialsIn(rb, ra)) return true;
  return joinedIn(ta, tb) || joinedIn(tb, ta);
}

/** A person's own name with at least one word and 3+ characters (anything less
 *  can't be compared, so callers ask instead of guessing). A name that starts with
 *  a relation part ("W/O Ram Kumar": the holder's own name was lost) is not one. */
export function nameReadable(s: string | null | undefined): boolean {
  return relationOf(s) === null && nameTokens(s).length > 0 && (s || "").trim().length >= 3;
}
