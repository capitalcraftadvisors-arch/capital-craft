// /api/epc/support — Help & Support messages to the Capital Craft team (0153).
//   POST multipart { message, photos[] }   an EPC login → { ok, id }
//        Each picture (≤ SUPPORT_MAX_PHOTOS, JPG / PNG / WEBP, ≤ SUPPORT_MAX_MB) is
//        stored as a JPEG (lib/image-compress) under support/<business_id>/, then
//        epc_support_send saves the message with the caller's login (it accepts
//        only that EPC's support/ paths). A failed save removes the pictures.
//   GET  ?id=<message>&i=<n>               → { ok, url }: a 1-hour link to picture n.
//        The message is read with the caller's login, so RLS decides who may see
//        it (the Capital Craft team, or the EPC itself).

import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { compressUpload } from "@/lib/image-compress";
import { deleteObject, getSignedReadUrl, uploadBuffer } from "@/lib/gcs";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { SUPPORT_MAX_CHARS, SUPPORT_MAX_MB, SUPPORT_MAX_PHOTOS, SUPPORT_PHOTO_TYPES } from "@/lib/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ERROR: Record<string, string> = {
  not_allowed: "Only a Partner Portal login can send a message.",
  bad_message: `Write your message (up to ${SUPPORT_MAX_CHARS.toLocaleString("en-IN")} characters).`,
  bad_photos: "Couldn't attach the pictures. Please try again.",
  too_many: "You have many open messages already. The Capital Craft team will get back to you on them first.",
};

export async function POST(req: NextRequest) {
  const auth = await requireLogin(req);
  if (auth instanceof Response) return auth;
  const { token, claims } = auth;
  if (claims.business_type === "admin" || !UUID_RE.test(claims.business_id || "")) return err(ERROR.not_allowed, 403);

  const form = await req.formData().catch(() => null);
  const message = String(form?.get("message") ?? "").trim();
  if (!message || message.length > SUPPORT_MAX_CHARS) return err(ERROR.bad_message);
  const files = (form?.getAll("photos") ?? []).filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > SUPPORT_MAX_PHOTOS) return err(`Attach up to ${SUPPORT_MAX_PHOTOS} pictures.`);
  if (files.some((f) => !SUPPORT_PHOTO_TYPES.includes(f.type))) return err("Attach JPG, PNG or WEBP pictures.");
  if (files.some((f) => f.size > SUPPORT_MAX_MB * 1024 * 1024)) return err(`Each picture must be under ${SUPPORT_MAX_MB} MB.`);

  const paths: string[] = [];
  const removeAll = () => Promise.all(paths.map((p) => deleteObject(p).catch(() => {})));
  try {
    for (const f of files) {
      const { output, mime } = await compressUpload(Buffer.from(await f.arrayBuffer()), f.type, 80);
      const path = `support/${claims.business_id}/${randomUUID()}.jpg`;
      await uploadBuffer(path, output, mime);
      paths.push(path);
    }
  } catch (e) {
    console.error("[support] picture:", e);
    await removeAll();
    return err("Couldn't read one of the pictures. Please attach another one.");
  }

  const { data, error } = await dbAs(token).rpc("epc_support_send", { p_message: message, p_photos: paths });
  if (error || !data) {
    await removeAll();
    return err(ERROR[error?.message ?? ""] ?? "Couldn't send your message. Please try again.", error?.message === "not_allowed" ? 403 : 400);
  }
  return NextResponse.json({ ok: true, id: data });
}

export async function GET(req: NextRequest) {
  const auth = await requireLogin(req);
  if (auth instanceof Response) return auth;
  const id = req.nextUrl.searchParams.get("id") || "";
  const i = Number(req.nextUrl.searchParams.get("i"));
  if (!UUID_RE.test(id) || !Number.isInteger(i) || i < 0) return err("not_found", 404);
  const { data } = await dbAs(auth.token).from("epc_support_requests").select("photos").eq("id", id).maybeSingle();
  const path = (data as { photos?: string[] } | null)?.photos?.[i];
  if (!path) return err("not_found", 404);
  try {
    return NextResponse.json({ ok: true, url: await getSignedReadUrl(path, 3600) });
  } catch {
    return err("Couldn't open the picture.", 500);
  }
}
