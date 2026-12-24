// GCS client + signed URL helpers.
// Runs on Cloud Run with Application Default Credentials (ADC).
// No service-account key file: V4 signed URLs use IAM SignBlob via the
// `iam.serviceAccountTokenCreator` role the SA holds on itself.

import { Storage } from "@google-cloud/storage";

export const BUCKET = process.env.GCS_BUCKET || "capitalcraft-docs";

// Storage() with no args reads ADC from the Cloud Run metadata server.
const storage = new Storage();
const bucket = storage.bucket(BUCKET);

export async function uploadBuffer(
  path: string,
  buffer: Buffer,
  contentType: string,
): Promise<void> {
  const file = bucket.file(path);
  await file.save(buffer, {
    contentType,
    resumable: false,
    metadata: { contentType },
  });
}

// V4 signed URL for reading. When the auth credentials have no private key
// (Cloud Run / Cloud Functions / GCE), the @google-cloud/storage library
// transparently calls iam.serviceAccounts.signBlob to sign — that's why the
// SA needs serviceAccountTokenCreator on itself.
export async function getSignedReadUrl(
  path: string,
  expiresInSec = 3600,
  opts?: { downloadName?: string },
): Promise<string> {
  const [url] = await bucket.file(path).getSignedUrl({
    version: "v4",
    action: "read",
    expires: Date.now() + expiresInSec * 1000,
    // When a download name is given, force the browser to save (not inline-
    // display) the object under that name via Content-Disposition.
    ...(opts?.downloadName
      ? { responseDisposition: `attachment; filename="${opts.downloadName.replace(/"/g, "")}"` }
      : {}),
  });
  return url;
}

export async function deleteObject(path: string): Promise<void> {
  try {
    await bucket.file(path).delete({ ignoreNotFound: true });
  } catch {
    // best effort
  }
}

// Batch-delete every object under a prefix. Used by /api/admin/delete-epc
// to purge an EPC's entire storage folder ({businessId}/**) and each
// loan-app's folder (applications/{appId}/**) in one call per prefix.
// `force: true` = keep going past a missing file. Empty prefix would be
// catastrophic — callers must always pass a scoped prefix ending in '/'.
export async function deleteFolder(prefix: string): Promise<void> {
  if (!prefix || !prefix.endsWith("/")) {
    throw new Error(`deleteFolder: refusing to delete without trailing slash: '${prefix}'`);
  }
  await bucket.deleteFiles({ prefix, force: true });
}

// Downloads the object at `path` to an in-memory Buffer. Throws if the object
// is missing or unreadable — callers (e.g. /api/epc/[id]/download-zip) catch
// and skip so a single missing file doesn't fail the whole ZIP.
export async function downloadBuffer(path: string): Promise<Buffer> {
  const [buf] = await bucket.file(path).download();
  return buf;
}

// The first `bytes` bytes of the object (a ranged read) — enough to tell a PDF
// from a JPEG for a *_path column, which stores no type (15/12/2026).
export async function readHead(path: string, bytes = 8): Promise<Buffer> {
  const [buf] = await bucket.file(path).download({ start: 0, end: bytes - 1 });
  return buf;
}

// The object's size in bytes (its metadata, no download), or null when it is
// missing or can't be read. Credit Fair uploads check it before reading a file.
export async function objectSize(path: string): Promise<number | null> {
  try {
    const [metadata] = await bucket.file(path).getMetadata();
    const n = Number(metadata.size);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}
