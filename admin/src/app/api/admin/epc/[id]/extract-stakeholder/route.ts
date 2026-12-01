// POST /api/admin/epc/[id]/extract-stakeholder   multipart { file, kind }
//   kind: 'pan' | 'aadhaar_front' | 'aadhaar_back'
//
// Reads a member's just-uploaded PAN or Aadhaar — Gemini first, Google Vision +
// the regex parsers when Gemini gives nothing — and returns the fields read; the
// client fills that member's EMPTY fields (lib/epc-stakeholders ocrPatch). NO DB
// or storage write here.
//
// Who: the Capital Craft team for any EPC; an EPC only for its own members
// ([id] = its own business — onboarding Step 3 reads the documents first).
//
//   pan           → { name, father_name, dob, pan }
//   aadhaar_front → { name, dob, aadhaar_number, address }   (an e-Aadhaar has both sides)
//   aadhaar_back  → { address, … }

import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { err, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { geminiExtractPan } from "@/lib/doc-extractors";
import { extractAadhaar, geminiExtractAadhaar } from "@/lib/aadhaar";
import { parsePanFields } from "@/lib/pan-parser";
import { visionDocumentText } from "@/lib/vision-server";
import { readDoc } from "@/lib/extract-server";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const KINDS = new Set(["pan", "aadhaar_front", "aadhaar_back"]);

async function compress(file: File): Promise<{ buffer: Buffer; mime: string }> {
  const input = Buffer.from(await file.arrayBuffer());
  if (!file.type.startsWith("image/")) return { buffer: input, mime: file.type };
  const out = await sharp(input).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 75, mozjpeg: true }).toBuffer();
  return { buffer: out, mime: "image/jpeg" };
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    if (!UUID_RE.test(params.id)) return err("Invalid id.", 400);
    if (auth.claims.business_type !== "admin" && auth.claims.business_id !== params.id) return err("forbidden", 403);

    const form = await req.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") ?? "");
    if (!(file instanceof File)) return err("File is required.", 400);
    if (!ACCEPTED.has(file.type)) return err("File must be JPEG, PNG, WebP, or PDF.", 400);
    if (!KINDS.has(kind)) return err("Invalid kind.", 400);

    const doc = await compress(file);
    let fields: Record<string, string | null> = {};

    if (kind === "pan") {
      const { fields: f } = await readDoc(
        doc,
        { pan: null, name: null, father_name: null, dob: null },
        geminiExtractPan,
        async (buf, m) => { const raw_text = await visionDocumentText(buf, m); return { fields: parsePanFields(raw_text), raw_text }; },
        "[extract-stakeholder] pan vision error:",
      );
      fields = { name: f.name, father_name: f.father_name, dob: f.dob, pan: f.pan };
    } else {
      // Either side: whatever is printed on it is returned (an e-Aadhaar PDF in
      // the front slot carries the address too).
      const { fields: f } = await readDoc(
        doc,
        { name: null, dob: null, gender: null, aadhaar_number: null, aadhaar_masked: null, care_of: null, address: null },
        (images) => geminiExtractAadhaar(images, { backOnly: kind === "aadhaar_back" }),
        extractAadhaar,
        "[extract-stakeholder] aadhaar vision error:",
      );
      fields = { name: f.name, dob: f.dob, aadhaar_number: f.aadhaar_number, address: f.address };
    }

    // Drop nulls so the client only fills what was actually read.
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) if (v && String(v).trim()) clean[k] = String(v).trim();

    return NextResponse.json({ ok: true, fields: clean });
  } catch (e) {
    const msg = errText(e);
    console.error("[extract-stakeholder] error:", msg);
    return err(msg, 500);
  }
}
