// Help & Support messages (0153). An EPC login writes to the Capital Craft team
// from My Account → Help & Support — its problem, with up to SUPPORT_MAX_PHOTOS
// pictures — through /api/epc/support (which stores the pictures, then saves the
// message); it waits in the main admin's Pendings → "Support requests" until
// Resolved. No reads on the EPC side; nothing polls.

import { supabase } from "./supabase";
import { authHeaders } from "./auth";

export const SUPPORT_MAX_PHOTOS = 4;
export const SUPPORT_MAX_CHARS = 2000;
/** Per picture: 4 × 7 MB stays under Cloud Run's 32 MB request limit. */
export const SUPPORT_MAX_MB = 7;
/** The picture types the box takes (the server stores each as a JPEG). */
export const SUPPORT_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Send the message (+ pictures) → its id, or the reason it failed. */
export async function sendSupportMessage(message: string, photos: File[]): Promise<{ id: string } | { error: string }> {
  const form = new FormData();
  form.append("message", message);
  photos.forEach((p) => form.append("photos", p));
  try {
    const res = await fetch("/api/epc/support", { method: "POST", headers: authHeaders(), body: form });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string };
    return data.ok && data.id ? { id: data.id } : { error: data.error || "Couldn't send your message. Please try again." };
  } catch {
    return { error: "Couldn't send your message. Check your internet and try again." };
  }
}

/** A 1-hour link to picture `i` of a message (the team, or the EPC itself). */
export async function supportPhotoUrl(id: string, i: number): Promise<string | null> {
  const res = await fetch(`/api/epc/support?id=${encodeURIComponent(id)}&i=${i}`, { headers: authHeaders() }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string };
  return data.ok && data.url ? data.url : null;
}

/** The main admin's Resolved (Pendings) → null, or the error. */
export async function resolveSupportRequest(id: string): Promise<string | null> {
  const { error } = await supabase().rpc("admin_support_resolve", { p_id: id });
  return error ? error.message : null;
}
