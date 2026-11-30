import crypto from "node:crypto";
import {
  DeleteObjectsCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  type GetObjectCommandOutput,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { buildAttachmentContentDisposition } from "./content-disposition";
import {
  getPublicBucketBaseUrl,
  getPublicBucketClient,
  PUBLIC_IMAGE_BUCKET,
} from "./public-image-store";
import {
  bugReportVideoMime,
  describeBugReportAttachmentKey,
  safeBugReportAttachmentName,
} from "./bug-report-attachments";

// Cache growth is bounded by R2 lifecycle rules configured per prefix (Cloudflare
// dashboard or the S3 lifecycle API). As of 2026-09-17 the rules are: parsed/ 90d,
// uploaded-replay-desc/ 90d, maniacards/ 90d, blob/ 30d (was 90d until
// 2026-09-17; the bucket is nearly all blobs and the bill is storage only),
// og/ 30d, og-daily/ 2d, signature/ 30d, and the default multipart-abort (7d).
// signature/ needs one because its keys carry a data version: every stat change
// writes a new object and orphans the old one permanently, so without a rule the
// dead versions accumulate forever.
// Expiry is safe there because the URL players paste points at our origin, not
// at the object, so a swept render is a miss that re-renders.
// Everything else (audio/, background/, replays/,
// community-beatmaps/, uploaded-replays/, videos/) never expires; audio/ and
// background/ are zero-byte pointers whose expired blobs read as misses and heal on
// the next put. uploaded-replays/, community-beatmaps/, and videos/ hold user data
// with no other durable copy and must NEVER get a lifecycle rule; the rest is
// re-derivable cache, so adding a rule later is safe (a miss re-uploads and
// refreshes the object's age). Replay endpoint kind rides on S3 object metadata.
// shared-clips/ (at the bucket root, written by the backend's
// shared-clips/r2.ts) wants a 1-day rule: the backend deletes each clip once
// its 24 hours are up, and the rule is the backstop for what that misses.
// maniacards/ here is a leftover: the live pool moved to the public image
// bucket (pack-thumbnail-store.ts) on 2026-08-05, and the stranded copies just
// age out under the existing 90d rule.
const REPLAY_CACHE_BUCKET = "mania-hub-replay-cache";
const REPLAY_CACHE_PREFIX = "replay-cache/";
const SIGNED_URL_EXPIRES_SECONDS = 6 * 60 * 60;
const R2_ADMIN_LIST_LIMIT = 100;
const R2_ADMIN_DELETE_BATCH_SIZE = 1000;
const R2_ADMIN_SEARCH_SCAN_LIMIT = 5000;
const R2_ADMIN_FOLDER_STATS_SCAN_LIMIT = 5000;
const R2_ADMIN_FOLDER_STATS_CONCURRENCY = 4;
// One page of folder rows plus slack; the browser only ever asks for the rows
// it is rendering.
const R2_ADMIN_FOLDER_STATS_LIMIT = 32;
const R2_ADMIN_DESCRIBE_LIMIT = 32;
const R2_ADMIN_DESCRIBE_CONCURRENCY = 8;

export type BeatmapAssetKind = "audio" | "background";
export type ReplayEndpointKind = "legacy" | "modern";

type CachedAsset = {
  storageKey: string;
  sizeBytes: number;
  mimeType: string;
  signedUrl: string;
};

type UploadedReplayVideo = {
  storageKey: string;
  sizeBytes: number;
  mimeType: string;
  url: string;
  signed: boolean;
};

type CachedReplay = {
  scoreId: number;
  storageKey: string;
  endpointKind: ReplayEndpointKind;
  sizeBytes: number;
  mimeType: string;
  buffer: Buffer;
};

type UploadedReplay = {
  id: string;
  storageKey: string;
  sizeBytes: number;
  mimeType: string;
  buffer: Buffer;
  originalFilename?: string;
};

// Folder rows come back without counts: summarizing a prefix costs a full
// paginated scan of it, so the browser lists first and asks for the numbers of
// the rows it actually renders (getR2AdminFolderStats).
export type R2AdminFolder = {
  prefix: string;
  name: string;
};

export type R2AdminObject = {
  key: string;
  name: string;
  sizeBytes: number;
  lastModified: string | null;
  etag: string | null;
};

export type R2AdminListing = {
  configured: boolean;
  bucketId: R2AdminBucketId;
  bucket: string;
  prefix: string;
  query: string;
  folders: R2AdminFolder[];
  objects: R2AdminObject[];
  nextContinuationToken: string | null;
  totalObjectsShown: number;
  totalBytesShown: number;
  scannedObjects: number;
  searchTruncated: boolean;
};

export type R2AdminDeleteResult = {
  ok: true;
  deletedCount: number;
  deletedBytes: number | null;
};

export type R2AdminPrefixSummary = {
  prefix: string;
  objectCount: number;
  sizeBytes: number;
  truncated: boolean;
  /** Name of the file that names the folder, per the root's folderLabelSuffix. */
  sampleName: string | null;
};

export type R2AdminSkinDownload = {
  key: string;
  name: string;
  sizeBytes: number;
  url: string;
};

export type R2AdminObjectUrl = {
  url: string;
  /** True when the URL is the bucket's public CDN address rather than a signed one. */
  isPublic: boolean;
};

export type R2AdminObjectDescription = R2AdminObjectUrl & {
  key: string;
  /** Value of the root's metadataLabelKey, when it declares one. */
  label: string | null;
};

export type R2AdminBucketId = "replay-cache" | "public";

export type R2AdminRoot = {
  prefix: string;
  label: string;
  /** Shown in the delete dialog for anything under this root. */
  deleteWarning: string | null;
  /**
   * Object metadata field worth reading for rows under this root, for prefixes
   * whose keys are content hashes and carry their only human-readable detail in
   * metadata. Costs one HeadObject per row, so it stays opt-in per root.
   */
  metadataLabelKey?: string;
  /**
   * Extension of the file that names a folder under this root (skins/<uuid>/
   * holds one <skin name>.osk). Picked up by the scan that counts the folder,
   * so naming the row costs nothing extra.
   */
  folderLabelSuffix?: string;
};

export type R2AdminBucketInfo = {
  id: R2AdminBucketId;
  label: string;
  bucket: string;
  configured: boolean;
  publicBaseUrl: string | null;
  roots: R2AdminRoot[];
};

let client: S3Client | null | undefined;

function getClient(): S3Client | null {
  if (client !== undefined) return client;

  const endpoint = process.env.R2_ENDPOINT;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    client = null;
    return client;
  }

  if (bucket !== REPLAY_CACHE_BUCKET) {
    throw new Error(`Refusing to use unexpected R2 bucket "${bucket}"`);
  }

  client = new S3Client({
    region: "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return client;
}

export function isR2ReplayCacheConfigured(): boolean {
  return getClient() !== null;
}

function sanitizeFilename(filename: string): string {
  const base = filename.replace(/\\/g, "/").split("/").pop() ?? "asset";
  return base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "asset";
}

function getAudioPlaybackObjectName(filename: string): string {
  const safeSourceName = sanitizeFilename(filename);
  if (!safeSourceName.toLowerCase().endsWith(".mp3")) return safeSourceName;
  const baseName = safeSourceName.includes(".")
    ? safeSourceName.slice(0, safeSourceName.lastIndexOf("."))
    : safeSourceName;
  return `${baseName || "audio"}.mp4`;
}

function getPublicReplayCacheBaseUrl(): string | null {
  const raw = process.env.R2_PUBLIC_BASE_URL
    || process.env.R2_PUBLIC_URL
    || process.env.CLOUDFLARE_R2_PUBLIC_URL;
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function getBeatmapAssetStorageKey(kind: BeatmapAssetKind, beatmapsetId: string, filename: string): string {
  const hash = crypto.createHash("sha256").update(filename).digest("hex").slice(0, 16);
  const objectName = kind === "audio" ? getAudioPlaybackObjectName(filename) : sanitizeFilename(filename);
  return `${REPLAY_CACHE_PREFIX}${kind}/${beatmapsetId}/${hash}-${objectName}`;
}

// Beatmap assets are content-addressed so identical files shared by several
// beatmapsets (tournament re-uploads, uprate packs) are stored once: the payload
// lives at blob/{kind}/{sha256}, and the per-set key holds a zero-byte pointer
// whose `blobkey` metadata names it. Per-set keys written before this scheme
// still hold the payload directly and are served as-is until the one-off
// migration script converts them (scripts/migrate-r2-asset-dedup.mjs). The live
// backend applies the same scheme to blob/audio/ (backend/src/audio/r2-assets.ts).
const BLOB_KEY_METADATA = "blobkey";

export function getBeatmapAssetBlobKey(kind: BeatmapAssetKind, buffer: Buffer, mimeType: string): string {
  const hash = crypto.createHash("sha256").update(buffer).digest("hex");
  return `${REPLAY_CACHE_PREFIX}blob/${kind}/${hash}${getBlobExtension(mimeType)}`;
}

export function getPointerBlobKey(kind: BeatmapAssetKind, metadata: Record<string, string> | undefined): string | null {
  const blobKey = metadata?.[BLOB_KEY_METADATA];
  if (!blobKey || !blobKey.startsWith(`${REPLAY_CACHE_PREFIX}blob/${kind}/`)) return null;
  return blobKey;
}

function getBlobExtension(mimeType: string): string {
  switch (mimeType) {
    case "image/jpeg": return ".jpg";
    case "image/png": return ".png";
    case "image/webp": return ".webp";
    case "image/gif": return ".gif";
    case "audio/mp4": return ".mp4";
    case "audio/mpeg":
    case "audio/mp3": return ".mp3";
    case "audio/ogg": return ".ogg";
    case "audio/wav": return ".wav";
    case "audio/flac": return ".flac";
    default: return ".bin";
  }
}

export function getReplayStorageKey(scoreId: number): string {
  return `${REPLAY_CACHE_PREFIX}replays/${scoreId}.osr`;
}

export function getReplayVideoStorageKey(id: string, filename: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 48) || crypto.randomBytes(6).toString("base64url");
  return `${REPLAY_CACHE_PREFIX}videos/${safeId}/${sanitizeFilename(filename)}`;
}

const UPLOADED_REPLAY_PREFIX = `${REPLAY_CACHE_PREFIX}uploaded-replays/`;

export function getUploadedReplayStorageKey(id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 64);
  if (!safeId) throw new Error("Invalid uploaded replay id.");
  return `${UPLOADED_REPLAY_PREFIX}${safeId}.osr`;
}

export type UploadedReplayObject = { key: string; uploadedAt: number };

// Every object under uploaded-replays/, with its upload time from LastModified.
// The prefix holds a few dozen small .osr files, so a full paginated LIST per
// call is fine; uploaded-replay-store turns keys into ids and callers cache the
// assembled result.
export async function listUploadedReplayObjects(): Promise<UploadedReplayObject[]> {
  const r2 = getClient();
  if (!r2) return [];

  const objects: UploadedReplayObject[] = [];
  let continuationToken: string | undefined;
  do {
    const response = await r2.send(new ListObjectsV2Command({
      Bucket: REPLAY_CACHE_BUCKET,
      Prefix: UPLOADED_REPLAY_PREFIX,
      ContinuationToken: continuationToken,
    }));
    for (const object of response.Contents ?? []) {
      if (!object.Key) continue;
      objects.push({ key: object.Key, uploadedAt: object.LastModified?.getTime() ?? 0 });
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

// Durable user-contributed .osu files for unsubmitted/deleted maps (see
// community-beatmap-store.ts). Content-addressed by MD5, so objects are
// immutable; nothing may evict this prefix (keep it out of any R2 lifecycle
// rule and out of LRU cleanup).
const COMMUNITY_BEATMAP_PREFIX = `${REPLAY_CACHE_PREFIX}community-beatmaps/`;

export function getCommunityBeatmapStorageKey(checksum: string): string {
  return `${COMMUNITY_BEATMAP_PREFIX}${checksum}.osu`;
}

export async function getCommunityBeatmapObject(checksum: string): Promise<string | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getCommunityBeatmapStorageKey(checksum);
  assertReplayCacheKey(storageKey);
  try {
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const buffer = await readObjectBody(object.Body);
    return buffer.length > 0 ? buffer.toString("utf8") : null;
  } catch {
    return null;
  }
}

export async function putCommunityBeatmapObject(checksum: string, content: string): Promise<boolean> {
  const r2 = getClient();
  if (!r2) return false;

  const storageKey = getCommunityBeatmapStorageKey(checksum);
  assertReplayCacheKey(storageKey);
  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: Buffer.from(content, "utf8"),
    ContentType: "text/plain; charset=utf-8",
    CacheControl: "public, max-age=31536000, immutable",
  }));
  return true;
}

// The map's song and background, contributed alongside the .osu from the same
// .osz drop (see community-beatmap-store.ts). Keyed by the chart checksum, one
// object per kind, so a viewer of an unsubmitted map gets the same audio and
// backdrop a submitted one would. First write wins: the objects are as
// immutable as the .osu they belong to.
export type CommunityBeatmapAssetKind = "audio" | "background";

export function getCommunityBeatmapAssetStorageKey(checksum: string, kind: CommunityBeatmapAssetKind): string {
  return `${COMMUNITY_BEATMAP_PREFIX}${checksum}/${kind}`;
}

export type CommunityBeatmapAssetHead = {
  mimeType: string;
  sizeBytes: number;
  originalFilename?: string;
};

export async function headCommunityBeatmapAsset(
  checksum: string,
  kind: CommunityBeatmapAssetKind,
): Promise<CommunityBeatmapAssetHead | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getCommunityBeatmapAssetStorageKey(checksum, kind);
  assertReplayCacheKey(storageKey);
  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    return {
      mimeType: head.ContentType ?? "application/octet-stream",
      sizeBytes: head.ContentLength ?? 0,
      originalFilename: head.Metadata?.originalfilename,
    };
  } catch {
    return null;
  }
}

/** Stores the asset unless one is already there; returns whether this call wrote it. */
export async function putCommunityBeatmapAsset(
  checksum: string,
  kind: CommunityBeatmapAssetKind,
  mimeType: string,
  buffer: Buffer,
  originalFilename: string,
): Promise<boolean> {
  const r2 = getClient();
  if (!r2) return false;

  const storageKey = getCommunityBeatmapAssetStorageKey(checksum, kind);
  assertReplayCacheKey(storageKey);
  if (await headCommunityBeatmapAsset(checksum, kind)) return false;
  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: buffer,
    ContentType: mimeType,
    CacheControl: "public, max-age=31536000, immutable",
    Metadata: { originalfilename: sanitizeFilename(originalFilename) },
  }));
  return true;
}

export type CommunityBeatmapAssetBody = {
  /** 200 for the whole object, 206 for a satisfied byte range. */
  status: 200 | 206;
  mimeType: string;
  contentLength: number;
  contentRange?: string;
  body: ReadableStream<Uint8Array>;
};

// Streams the object, optionally a byte range of it, for the same-origin
// proxy route: an <audio> element seeks with Range requests, and the recovery
// path fetches the whole file, both of which want the bytes to come from this
// origin rather than a signed storage URL with no CORS headers.
export async function getCommunityBeatmapAssetBody(
  checksum: string,
  kind: CommunityBeatmapAssetKind,
  range?: string | null,
): Promise<CommunityBeatmapAssetBody | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getCommunityBeatmapAssetStorageKey(checksum, kind);
  assertReplayCacheKey(storageKey);
  try {
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
      Range: range ?? undefined,
    }));
    const body = object.Body as { transformToWebStream?: () => ReadableStream<Uint8Array> } | undefined;
    if (!body?.transformToWebStream) return null;
    return {
      status: object.ContentRange ? 206 : 200,
      mimeType: object.ContentType ?? "application/octet-stream",
      contentLength: object.ContentLength ?? 0,
      contentRange: object.ContentRange,
      body: body.transformToWebStream(),
    };
  } catch {
    return null;
  }
}

export async function signCommunityBeatmapAssetUrl(
  checksum: string,
  kind: CommunityBeatmapAssetKind,
  mimeType: string,
): Promise<string> {
  return signGetUrl(getCommunityBeatmapAssetStorageKey(checksum, kind), mimeType);
}

// ── Gzipped JSON artifacts ──
// Cross-instance cache tier for expensive server-side computations (parsed replays, uploaded-replay
// descriptions). Content is derived data: age-based lifecycle expiry is fine because a miss just
// recomputes. Stored gzipped; parsed replays are ~100 KB compressed.

const PARSED_REPLAY_PREFIX = `${REPLAY_CACHE_PREFIX}parsed/`;
const UPLOADED_REPLAY_DESC_PREFIX = `${REPLAY_CACHE_PREFIX}uploaded-replay-desc/`;

export function getParsedReplayStorageKey(version: number, scoreId: number, mode: string, keyCount: number): string {
  const safeMode = mode.replace(/[^a-z0-9_-]+/gi, "_") || "mania";
  return `${PARSED_REPLAY_PREFIX}v${version}/${scoreId}-${safeMode}-${keyCount}.json.gz`;
}

export function getUploadedReplayDescStorageKey(id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 64);
  if (!safeId) throw new Error("Invalid uploaded replay id.");
  return `${UPLOADED_REPLAY_DESC_PREFIX}${safeId}.json.gz`;
}

// The packed (server-parsed) form of an uploaded replay, the same artifact an
// ingested replay gets under parsed/. Kept under that prefix on purpose so the
// bucket's age-based lifecycle rule for parsed replays covers it too.
export function getUploadedReplayPackedStorageKey(version: number, id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 64);
  if (!safeId) throw new Error("Invalid uploaded replay id.");
  return `${PARSED_REPLAY_PREFIX}uploads/v${version}/${safeId}.json.gz`;
}

async function getZlib(): Promise<typeof import("node:zlib")> {
  return import("node:zlib");
}

export async function getJsonArtifact<T>(storageKey: string): Promise<T | null> {
  const r2 = getClient();
  if (!r2) return null;

  assertReplayCacheKey(storageKey);
  try {
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const buffer = await readObjectBody(object.Body);
    if (buffer.length === 0) return null;
    const zlib = await getZlib();
    return JSON.parse(zlib.gunzipSync(buffer).toString("utf8")) as T;
  } catch {
    return null;
  }
}

export async function putJsonArtifact(storageKey: string, value: unknown): Promise<boolean> {
  const r2 = getClient();
  if (!r2) return false;

  assertReplayCacheKey(storageKey);
  try {
    const zlib = await getZlib();
    const body = zlib.gzipSync(Buffer.from(JSON.stringify(value), "utf8"));
    await r2.send(new PutObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
      Body: body,
      ContentType: "application/gzip",
      CacheControl: "public, max-age=86400",
    }));
    return true;
  } catch {
    return false;
  }
}

// ── Bug report screenshots ──
// Optional images attached to a report filed on /report. They sit in the
// private bucket and are never given a public URL: a screenshot of a bug can
// hold whatever else was on that person's screen, and the site is not an image
// host. Every read is a short-lived signed URL handed out by a server function
// that has already checked the caller is an admin or the reporter themselves.
//
// The key shape is fixed and mirrored by the backend's own check
// (isBugReportScreenshotKey in backend/src/features/bug-reports.ts), which
// refuses to record anything that does not match. Both sides have to agree, and
// the backend is the one that fails loudly if they ever drift.

export type BugReportImageExt = "png" | "jpg" | "gif" | "webp" | "bmp" | "avif";
export type BugReportScreenshotPutResult = "stored" | "exists" | "unavailable";

/** A follow-up message keeps its images in `m/<messageId>/` under the report's
 *  own folder, so a report still deletes as one prefix. */
export function getBugReportScreenshotKey(
  reportId: string,
  index: number,
  ext: BugReportImageExt | { name: string },
  messageId?: string | null,
): string {
  const id = reportId.replace(/[^A-Za-z0-9-]/g, "");
  if (!id) throw new Error("Bug report id is required for a screenshot key");
  let folder = `${BUG_REPORTS_PREFIX}${id}`;
  if (messageId) {
    const message = messageId.replace(/[^A-Za-z0-9-]/g, "");
    if (!message) throw new Error("Bug report message id is required for a message screenshot key");
    folder += `/m/${message}`;
  }
  const slot = Math.max(0, Math.floor(index));
  // Any other file keeps its (already reduced) name one folder down.
  if (typeof ext === "object") return `${folder}/${slot}/${safeBugReportAttachmentName(ext.name)}`;
  return `${folder}/${slot}.${ext}`;
}

export async function putBugReportScreenshot(
  storageKey: string,
  body: Buffer,
  contentType: string,
): Promise<BugReportScreenshotPutResult> {
  const r2 = getClient();
  if (!r2) return "unavailable";
  assertBucketKey(getAdminBucket("replay-cache"), storageKey);
  if (!storageKey.startsWith(BUG_REPORTS_PREFIX)) {
    throw new Error(`Refusing to write a bug report screenshot outside ${BUG_REPORTS_PREFIX}`);
  }
  try {
    await r2.send(new PutObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
      Body: body,
      ContentType: contentType,
      // A replayed or concurrent request must never replace evidence already
      // attached to the report. R2 implements the S3 conditional-write header.
      IfNoneMatch: "*",
    }));
    return "stored";
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
    if (status === 409 || status === 412) return "exists";
    throw error;
  }
}

/**
 * A signed, short-lived read. Callers must have proved admin or reporter first.
 * Anything that is not an image or a playable video is signed as a download,
 * so a stranger's file never renders in the browser.
 */
export async function getBugReportScreenshotUrl(storageKey: string): Promise<string | null> {
  const r2 = getClient();
  if (!r2) return null;
  if (!storageKey.startsWith(BUG_REPORTS_PREFIX)) return null;
  const attachment = describeBugReportAttachmentKey(storageKey);
  if (!attachment) return null;
  if (attachment.kind === "image") return signGetUrl(storageKey);
  if (attachment.kind === "video") return signGetUrl(storageKey, bugReportVideoMime(attachment.name) ?? undefined);
  return signGetUrl(storageKey, "application/octet-stream", attachment.name);
}

/**
 * Best effort: the report row is already gone by the time this runs, so a
 * failed object delete leaves an orphan nobody can reach a link to, not a
 * broken page.
 */
export async function deleteBugReportScreenshots(storageKeys: string[]): Promise<void> {
  const r2 = getClient();
  if (!r2) return;
  for (const storageKey of storageKeys) {
    if (!storageKey.startsWith(BUG_REPORTS_PREFIX)) continue;
    try {
      await r2.send(new DeleteObjectCommand({ Bucket: REPLAY_CACHE_BUCKET, Key: storageKey }));
    } catch {
      // Orphaned object; Cloudflare lifecycle rules on this prefix are the backstop.
    }
  }
}

export async function getReplayVideoSignedUrl(id: string, filename: string): Promise<string | null> {
  const r2 = getClient();
  if (!r2) return null;
  const storageKey = getReplayVideoStorageKey(id, filename);
  assertReplayCacheKey(storageKey);
  const mimeType = filename.toLowerCase().endsWith(".mp4") ? "video/mp4" : "video/webm";
  return signGetUrl(storageKey, mimeType);
}

/* A shared clip's video or poster (lib/shared-clips.ts), signed for the
   redirect that serves it. The caller has already checked the clip is live. */
export async function getSharedClipSignedUrl(id: string, file: "video" | "poster", contentType: "video/mp4" | "video/webm"): Promise<string | null> {
  if (!/^[a-zA-Z0-9]{10}$/.test(id) || !getClient()) return null;
  if (file === "poster") return signGetUrl(`shared-clips/${id}/poster.jpg`, "image/jpeg");
  return signGetUrl(`shared-clips/${id}/clip.${contentType === "video/webm" ? "webm" : "mp4"}`, contentType);
}

// Reads on a bucket with a custom domain go straight to the CDN address: it is
// the same URL the site hands out, it costs no signing round-trip, and it is
// the one an admin actually wants to copy out of the preview.
export async function getR2AdminObjectUrl(
  bucketId: string | undefined | null,
  keyInput: string,
  mimeType?: string,
): Promise<R2AdminObjectUrl> {
  const { def, client } = requireAdminBucket(bucketId);
  return buildAdminObjectUrl(def, client, normalizeR2AdminObjectKey(def.id, keyInput), mimeType);
}

async function buildAdminObjectUrl(
  def: AdminBucketDef,
  client: S3Client,
  key: string,
  mimeType?: string,
): Promise<R2AdminObjectUrl> {
  const publicBaseUrl = def.getPublicBaseUrl();
  if (publicBaseUrl) {
    const path = key.split("/").map(encodeURIComponent).join("/");
    return { url: `${publicBaseUrl}/${path}`, isPublic: true };
  }
  return {
    url: await signBucketGetUrl(client, def.bucket, key, mimeType),
    isPublic: false,
  };
}

// Rows the browser wants to show inline: a URL it can point an <img> at, plus
// whatever readable detail the root declares. Signing is local HMAC work and
// public URLs are pure string building, so the only R2 operations here are the
// metadata reads, and only for roots that ask for one.
export async function describeR2AdminObjects(options: {
  bucket?: string | null;
  keys: string[];
}): Promise<R2AdminObjectDescription[]> {
  const def = getAdminBucket(options.bucket);
  const client = resolveAdminClient(def);
  if (!client) return [];

  const keys = options.keys
    .slice(0, R2_ADMIN_DESCRIBE_LIMIT)
    .map((key) => normalizeR2AdminObjectKey(def.id, key));

  return mapWithConcurrency(keys, R2_ADMIN_DESCRIBE_CONCURRENCY, async (key) => {
    const metadataLabelKey = def.roots
      .find((root) => key.startsWith(root.prefix))?.metadataLabelKey;
    const label = metadataLabelKey
      ? await client.send(new HeadObjectCommand({ Bucket: def.bucket, Key: key }))
        .then((head) => head.Metadata?.[metadataLabelKey] ?? null, () => null)
      : null;

    return { key, label, ...await buildAdminObjectUrl(def, client, key) };
  });
}

export interface R2AdminScannedObject {
  key: string;
  sizeBytes: number;
  lastModified: string | null;
  contentType: string | null;
  metadata: Record<string, string>;
}

/**
 * Remembers the HEAD of an object that the LIST says has not changed.
 *
 * A put moves LastModified even when the bytes are identical, so size plus
 * timestamp is a sufficient version marker: a hit means nobody has written the
 * key since we read its metadata. Callers opt in, because "unchanged" here is
 * only as precise as R2's second-granularity timestamp - anything acting
 * destructively on the answer should ask for the real read instead.
 */
const adminMetadataMemo = new Map<
  string,
  { version: string; contentType: string | null; metadata: Record<string, string> }
>();
const ADMIN_METADATA_MEMO_LIMIT = 5000;

/**
 * Every object under `prefix`, with its user metadata read.
 *
 * Unlike the paginated browser listing this walks the whole prefix and HEADs
 * each object, which is one class B operation per file - fine for a small,
 * human-scale prefix that an admin tool needs a complete picture of, and not
 * something to point at a prefix with tens of thousands of keys in it. Pass
 * `useMetadataCache` to pay that cost only for objects the listing shows as
 * new or rewritten since the last scan.
 */
export async function scanR2AdminPrefixWithMetadata(options: {
  bucket?: string | null;
  prefix: string;
  maxObjects: number;
  useMetadataCache?: boolean;
}): Promise<{ configured: boolean; objects: R2AdminScannedObject[]; truncated: boolean }> {
  const def = getAdminBucket(options.bucket);
  const client = resolveAdminClient(def);
  if (!client) return { configured: false, objects: [], truncated: false };

  const prefix = normalizeR2AdminPrefix(def.id, options.prefix);
  const listed: Array<{ key: string; sizeBytes: number; lastModified: string | null }> = [];
  let continuationToken: string | undefined;
  let truncated = false;

  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: def.bucket,
      Prefix: prefix,
      MaxKeys: 1000,
      ContinuationToken: continuationToken,
    }));
    for (const object of page.Contents ?? []) {
      if (!object.Key || object.Key.endsWith("/")) continue;
      if (listed.length >= options.maxObjects) {
        truncated = true;
        break;
      }
      listed.push({
        key: object.Key,
        sizeBytes: object.Size ?? 0,
        lastModified: object.LastModified?.toISOString() ?? null,
      });
    }
    continuationToken = !truncated && page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  const objects = await mapWithConcurrency(listed, R2_ADMIN_DESCRIBE_CONCURRENCY, async (entry) => {
    const memoKey = `${def.id}|${entry.key}`;
    const version = `${entry.sizeBytes}|${entry.lastModified ?? ""}`;
    if (options.useMetadataCache) {
      const hit = adminMetadataMemo.get(memoKey);
      if (hit?.version === version) {
        return { ...entry, contentType: hit.contentType, metadata: hit.metadata };
      }
    }

    const head = await client
      .send(new HeadObjectCommand({ Bucket: def.bucket, Key: entry.key }))
      .catch(() => null);
    const described = {
      contentType: head?.ContentType ?? null,
      metadata: head?.Metadata ?? {},
    };
    // Only a real read is worth remembering; a failed HEAD would memoize the
    // absence of metadata and make the next scan agree with it.
    if (head) {
      if (adminMetadataMemo.size >= ADMIN_METADATA_MEMO_LIMIT) adminMetadataMemo.clear();
      adminMetadataMemo.set(memoKey, { version, ...described });
    }
    return { ...entry, ...described };
  });

  return { configured: true, objects, truncated };
}

// The live backend writes exactly one <name>.osk per skins/<id>/ folder (see
// skinOskKey) alongside the preview/screenshot images, so the admin browser can
// resolve a skin's archive without paging into the folder first.
export async function getR2AdminSkinOskDownload(prefixInput: string): Promise<R2AdminSkinDownload | null> {
  const prefix = normalizeR2AdminPrefix("replay-cache", prefixInput);
  if (!prefix.startsWith(SKINS_PREFIX)) {
    throw new Error("Quick download is only available for skin folders.");
  }
  const r2 = getClient();
  if (!r2) throw new Error("R2 replay cache is not configured");

  const response = await r2.send(new ListObjectsV2Command({
    Bucket: REPLAY_CACHE_BUCKET,
    Prefix: prefix,
    Delimiter: "/",
    MaxKeys: R2_ADMIN_LIST_LIMIT,
  }));

  const entry = (response.Contents ?? []).find((item) => /\.osk$/i.test(item.Key ?? ""));
  if (!entry?.Key) return null;

  const key = String(entry.Key);
  const name = objectNameFromKey(key, prefix);
  return {
    key,
    name,
    sizeBytes: Number(entry.Size ?? 0),
    url: await signGetUrl(key, "application/octet-stream", name),
  };
}

function assertReplayCacheKey(storageKey: string): void {
  if (!storageKey.startsWith(REPLAY_CACHE_PREFIX)) {
    throw new Error(`Refusing to touch non replay-cache R2 key "${storageKey}"`);
  }
}

// ── Admin bucket registry ──
// The two buckets the admin browser may read. Each declares the roots it may
// operate on: the private cache bucket exposes the evictable replay cache plus
// the durable skin uploads the live backend writes under skins/, and the public
// CDN bucket (cdn.mania-tracker.com) exposes the BBCode image store and the
// maniacard thumbnail pool. Cache eviction and every non-admin path stay locked
// to replay-cache/ in the private bucket only. A new top-level prefix is
// invisible here until it is listed as a root.
const SKINS_PREFIX = "skins/";
const BUG_REPORTS_PREFIX = "bug-reports/";
const SHARED_CLIPS_PREFIX = "shared-clips/";
/* Frame editor drafts kept on a player's account: frame-drafts/<user id>/<file>. Durable, no lifecycle rule. */
const FRAME_DRAFTS_PREFIX = "frame-drafts/";

type AdminBucketDef = {
  id: R2AdminBucketId;
  label: string;
  bucket: string;
  roots: R2AdminRoot[];
  getClient: () => S3Client | null;
  /** Custom-domain base URL, for buckets served publicly. */
  getPublicBaseUrl: () => string | null;
};

const ADMIN_BUCKETS: AdminBucketDef[] = [
  {
    id: "replay-cache",
    label: "replay cache",
    bucket: REPLAY_CACHE_BUCKET,
    roots: [
      { prefix: REPLAY_CACHE_PREFIX, label: "replay-cache", deleteWarning: null },
      {
        prefix: SKINS_PREFIX,
        label: "skins",
        deleteWarning: "Skin files are indexed by the live backend database; deleting them here strands the skin page. Delete the skin from its own page instead, and keep this for orphan cleanup.",
        folderLabelSuffix: ".osk",
      },
      {
        prefix: BUG_REPORTS_PREFIX,
        label: "bug reports",
        deleteWarning: "Screenshots attached to a bug report. Deleting one leaves the report pointing at nothing; delete the report from /admin/bug-reports instead, which removes both.",
      },
      {
        prefix: FRAME_DRAFTS_PREFIX,
        label: "frame drafts",
        deleteWarning: "A player's frame editor drafts, saved to their account. Deleting one loses their work; they can delete their own drafts from the editor.",
      },
      {
        prefix: SHARED_CLIPS_PREFIX,
        label: "shared clips",
        deleteWarning: "A supporter's shared replay clip, deleted by the backend 24 hours after upload. Deleting one early breaks a link someone may have just posted.",
      },
    ],
    getClient,
    // Private bucket: no public domain is attached to it on purpose, so every
    // read here goes out as a signed URL.
    getPublicBaseUrl: () => null,
  },
  {
    id: "public",
    label: "public cdn",
    bucket: PUBLIC_IMAGE_BUCKET,
    roots: [
      {
        prefix: "bbcode/",
        label: "bbcode",
        deleteWarning: "These URLs are pasted into osu! profiles and there is no other copy of the file. Deleting one breaks every post that embeds it.",
        // storePublicImage stamps every upload with who sent it, which is the
        // only readable thing about a content-hash key.
        metadataLabelKey: "uploaded-by",
      },
      { prefix: "maniacards/", label: "maniacards", deleteWarning: null },
    ],
    getClient: getPublicBucketClient,
    getPublicBaseUrl: getPublicBucketBaseUrl,
  },
];

export function normalizeR2AdminBucketId(value: string | undefined | null): R2AdminBucketId {
  const match = ADMIN_BUCKETS.find((entry) => entry.id === value);
  return match ? match.id : "replay-cache";
}

function getAdminBucket(bucketId: string | undefined | null): AdminBucketDef {
  const id = normalizeR2AdminBucketId(bucketId);
  return ADMIN_BUCKETS.find((entry) => entry.id === id)!;
}

// Resolving a client can throw when the configured bucket name doesn't match
// what the store expects, which is a misconfiguration worth surfacing on the
// bucket itself rather than failing the whole page.
function resolveAdminClient(def: AdminBucketDef): S3Client | null {
  try {
    return def.getClient();
  } catch {
    return null;
  }
}

function requireAdminBucket(bucketId: string | undefined | null): { def: AdminBucketDef; client: S3Client } {
  const def = getAdminBucket(bucketId);
  const client = def.getClient();
  if (!client) throw new Error(`R2 bucket "${def.bucket}" is not configured`);
  return { def, client };
}

export function listR2AdminBuckets(): R2AdminBucketInfo[] {
  return ADMIN_BUCKETS.map((def) => ({
    id: def.id,
    label: def.label,
    bucket: def.bucket,
    configured: resolveAdminClient(def) !== null,
    publicBaseUrl: def.getPublicBaseUrl(),
    roots: def.roots,
  }));
}

function assertBucketKey(def: AdminBucketDef, storageKey: string): void {
  if (!def.roots.some((root) => storageKey.startsWith(root.prefix))) {
    const roots = def.roots.map((root) => root.prefix).join(" or ");
    throw new Error(`Refusing to touch R2 key "${storageKey}" outside ${roots}`);
  }
}

export function normalizeR2AdminPrefix(bucketId: string | undefined | null, prefix?: string | null): string {
  const def = getAdminBucket(bucketId);
  const raw = (prefix ?? "").trim().replace(/^\/+/, "");
  if (!raw) return def.roots[0]!.prefix;
  const normalized = raw.endsWith("/") ? raw : `${raw}/`;
  assertBucketKey(def, normalized);
  return normalized;
}

export function normalizeR2AdminObjectKey(bucketId: string | undefined | null, key: string): string {
  const def = getAdminBucket(bucketId);
  const normalized = key.trim().replace(/^\/+/, "");
  assertBucketKey(def, normalized);
  if (!normalized || normalized.endsWith("/")) {
    throw new Error("Choose a file key, not a folder prefix.");
  }
  return normalized;
}

function isAdminRootPrefix(def: AdminBucketDef, prefix: string): boolean {
  return def.roots.some((root) => root.prefix === prefix);
}

function objectNameFromKey(key: string, prefix: string): string {
  const relative = key.startsWith(prefix) ? key.slice(prefix.length) : key;
  return relative || key.split("/").filter(Boolean).at(-1) || key;
}

function normalizeR2AdminQuery(query: string | undefined | null): string {
  return (query ?? "").trim().slice(0, 120);
}

async function mapWithConcurrency<T, U>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await mapper(items[current]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function signBucketGetUrl(
  r2: S3Client,
  bucket: string,
  storageKey: string,
  mimeType?: string,
  downloadFilename?: string,
): Promise<string> {
  return getSignedUrl(
    r2,
    new GetObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      ResponseContentType: mimeType,
      ResponseContentDisposition: downloadFilename
        ? `attachment; filename="${sanitizeDispositionFilename(downloadFilename)}"`
        : undefined,
    }),
    { expiresIn: SIGNED_URL_EXPIRES_SECONDS },
  );
}

async function signGetUrl(
  storageKey: string,
  mimeType?: string,
  downloadFilename?: string,
): Promise<string> {
  // Read-only signing may reach any root of the private bucket; every mutating
  // cache path still asserts the stricter replay-cache/ guard itself.
  assertBucketKey(getAdminBucket("replay-cache"), storageKey);
  const r2 = getClient();
  if (!r2) throw new Error("R2 replay cache is not configured");

  return signBucketGetUrl(r2, REPLAY_CACHE_BUCKET, storageKey, mimeType, downloadFilename);
}

// Content-Disposition is a signed header, so anything that could break out of
// the quoted filename has to go before it reaches the signature.
function sanitizeDispositionFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._ -]+/g, "_").slice(0, 96) || "download";
}

export async function getCachedBeatmapAssetUrl(
  kind: BeatmapAssetKind,
  beatmapsetId: string,
  filename: string,
): Promise<CachedAsset | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getBeatmapAssetStorageKey(kind, beatmapsetId, filename);
  assertReplayCacheKey(storageKey);

  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));

    const blobKey = getPointerBlobKey(kind, head.Metadata);
    if (!blobKey) {
      const sizeBytes = head.ContentLength ?? 0;
      const mimeType = head.ContentType ?? "application/octet-stream";
      return {
        storageKey,
        sizeBytes,
        mimeType,
        signedUrl: await signGetUrl(storageKey, mimeType),
      };
    }

    // A pointer whose blob is gone (manual delete via the admin UI) must read
    // as a miss so the next put re-uploads the blob and heals the cache.
    const blobHead = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: blobKey,
    }));
    const mimeType = blobHead.ContentType ?? "application/octet-stream";
    return {
      storageKey: blobKey,
      sizeBytes: blobHead.ContentLength ?? 0,
      mimeType,
      signedUrl: await signGetUrl(blobKey, mimeType),
    };
  } catch {
    return null;
  }
}

async function readObjectBody(body: GetObjectCommandOutput["Body"]): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const maybeTransform = body as { transformToByteArray?: () => Promise<Uint8Array> };
  if (typeof maybeTransform.transformToByteArray === "function") {
    return Buffer.from(await maybeTransform.transformToByteArray());
  }

  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function getCachedReplay(scoreId: number): Promise<CachedReplay | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getReplayStorageKey(scoreId);
  assertReplayCacheKey(storageKey);

  try {
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const buffer = await readObjectBody(object.Body);
    if (buffer.length === 0) return null;

    const sizeBytes = object.ContentLength ?? buffer.length;
    const mimeType = object.ContentType ?? "application/octet-stream";
    return {
      scoreId,
      storageKey,
      // Pre-migration .osr objects carry no metadata; "modern" was always the
      // default and self-heals on the next putCachedReplay.
      endpointKind: parseEndpointKindMetadata(object.Metadata) ?? "modern",
      sizeBytes,
      mimeType,
      buffer,
    };
  } catch {
    return null;
  }
}

function parseEndpointKindMetadata(metadata: Record<string, string> | undefined): ReplayEndpointKind | null {
  // S3 lowercases user metadata keys on the wire.
  const value = metadata?.endpointkind;
  return value === "legacy" || value === "modern" ? value : null;
}

export async function getCachedReplayEndpointKind(scoreId: number): Promise<ReplayEndpointKind | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getReplayStorageKey(scoreId);
  assertReplayCacheKey(storageKey);
  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    return parseEndpointKindMetadata(head.Metadata);
  } catch {
    return null;
  }
}

// ----- Rendered OG image cache -----------------------------------------------
// OG cards (`/api/og`) are produced by Satori + resvg rasterization, the most
// CPU-heavy work on the frontend server (multiple seconds per image). The CDN caches
// each URL for a day, but every miss/revalidation re-rasterizes from scratch. We
// persist the rendered PNG in R2 keyed by the card identity plus the server's OG
// version so a miss becomes a cheap object read instead of a full re-render.
// These objects are deliberately kept out of the LRU/size accounting used for
// beatmap assets and replays.
// Cards whose key names their data's version (read with a ttlMs) live under og/
// (30d rule). The rest are dead once the default TTL passes, so they sit under
// og-daily/ with a 2d rule; that prefix must not start with "og/", or the 30d
// rule would match it too.
const OG_IMAGE_CACHE_PREFIX = `${REPLAY_CACHE_PREFIX}og/`;
const OG_DAILY_IMAGE_CACHE_PREFIX = `${REPLAY_CACHE_PREFIX}og-daily/`;
const OG_IMAGE_CONTENT_TYPE = "image/png";
const DEFAULT_OG_IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function getOgImageCacheTtlMs(): number {
  const raw = process.env.OG_R2_CACHE_TTL_MS;
  const parsed = raw ? Number(raw) : DEFAULT_OG_IMAGE_CACHE_TTL_MS;
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_OG_IMAGE_CACHE_TTL_MS;
  return Math.floor(parsed);
}

function getOgImageStorageKey(cacheKey: string, ttlMs?: number): string {
  const hash = crypto.createHash("sha256").update(cacheKey).digest("hex").slice(0, 32);
  return `${ttlMs == null ? OG_DAILY_IMAGE_CACHE_PREFIX : OG_IMAGE_CACHE_PREFIX}${hash}.png`;
}

export async function getCachedOgImage(cacheKey: string, ttlMs?: number): Promise<Buffer | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getOgImageStorageKey(cacheKey, ttlMs);
  assertReplayCacheKey(storageKey);

  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const lastModified = head.LastModified ? head.LastModified.getTime() : 0;
    // Treat aged entries as a miss so the caller re-renders and overwrites,
    // keeping the card's stats roughly as fresh as the CDN's daily TTL. A key
    // that already names its data's version passes a longer ttlMs.
    if (!lastModified || Date.now() - lastModified > (ttlMs ?? getOgImageCacheTtlMs())) {
      return null;
    }

    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const buffer = await readObjectBody(object.Body);
    return buffer.length > 0 ? buffer : null;
  } catch {
    return null;
  }
}

/** `ttlMs` must match the one the card is read with: it picks the prefix. */
export async function putOgImage(cacheKey: string, buffer: Buffer, ttlMs?: number): Promise<void> {
  const r2 = getClient();
  if (!r2 || buffer.length === 0) return;

  const storageKey = getOgImageStorageKey(cacheKey, ttlMs);
  assertReplayCacheKey(storageKey);

  try {
    await r2.send(new PutObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
      Body: buffer,
      ContentType: OG_IMAGE_CONTENT_TYPE,
      CacheControl: "public, max-age=86400, immutable",
    }));
  } catch {
    // Best-effort: a failed store just means the next miss re-renders.
  }
}

/* Dynamic-render (signature) PNGs. Deliberately NOT the OG pair's TTL-on-read
   model: a signature cache key carries the player's data version, so a stored
   object is immutable for its key and there is nothing to expire. A version
   change mints a different key rather than aging out the old one, which is
   what makes an embed on an osu! profile update without a timer.

   Stale keys are reaped by the `expire-signature-30d` lifecycle rule on this
   prefix, which is safe here only because the pasted URL points at our origin
   rather than at an R2 object: an expired object is a cache miss that
   re-renders, not a broken image. (Contrast public-image-store.ts's bbcode/,
   whose URLs address the object itself and must never get a rule.) */
const SIGNATURE_IMAGE_CACHE_PREFIX = `${REPLAY_CACHE_PREFIX}signature/`;

/* Signatures are WebP where the OG pair is PNG. Satori only emits PNG, so this
   is an encode on the way out; it lives here rather than in signature-shared so
   the plain-node scripts that import this module do not pull a lingui macro in
   with it. The pasted url still ends in `.png` - the extension is decoration
   and the browser goes by the header - which is why swapping the encoding had
   to ride a SIGNATURE_RENDER_VERSION bump. */
export const SIGNATURE_IMAGE_CONTENT_TYPE = "image/webp";

function getSignatureImageStorageKey(cacheKey: string): string {
  return `${SIGNATURE_IMAGE_CACHE_PREFIX}${signatureImageDigest(cacheKey)}.webp`;
}

/** The digest is also the ETag body, so both sides derive it here exactly once. */
export function signatureImageDigest(cacheKey: string): string {
  return crypto.createHash("sha256").update(cacheKey).digest("hex").slice(0, 32);
}

export async function getCachedSignatureImage(cacheKey: string): Promise<Buffer | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getSignatureImageStorageKey(cacheKey);
  assertReplayCacheKey(storageKey);

  try {
    // One round trip, no HeadObject: with an immutable key there is no age to
    // check, and this sits on the hot path of every embed that missed the edge.
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }), { abortSignal: AbortSignal.timeout(3_000) });
    const buffer = await readObjectBody(object.Body);
    return buffer.length > 0 ? buffer : null;
  } catch {
    return null;
  }
}

export async function putSignatureImage(cacheKey: string, buffer: Buffer): Promise<void> {
  const r2 = getClient();
  if (!r2 || buffer.length === 0) return;

  const storageKey = getSignatureImageStorageKey(cacheKey);
  assertReplayCacheKey(storageKey);

  try {
    await r2.send(new PutObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
      Body: buffer,
      ContentType: SIGNATURE_IMAGE_CONTENT_TYPE,
      CacheControl: "public, max-age=31536000, immutable",
    }));
  } catch {
    // Best-effort: a failed store just means the next miss re-renders.
  }
}

/* Removes stored renders for good, rather than waiting on the 30-day lifecycle
   rule. Once a signature is blocked the route refuses before it ever reads R2,
   so these objects are already unreachable - this is for the case where
   "unreachable" is not the same as "gone", and somebody needs the bytes off the
   disk today.

   Only the keys the caller names, which are the ones for the versions that were
   live at the moment of the block. Renders under older versions are already
   unaddressable (the URL resolves to the current version) and age out on their
   own. Best-effort per key: one failure must not strand the rest. */
export async function deleteSignatureImages(cacheKeys: string[]): Promise<number> {
  const r2 = getClient();
  if (!r2 || cacheKeys.length === 0) return 0;

  let deleted = 0;
  for (const cacheKey of cacheKeys) {
    const storageKey = getSignatureImageStorageKey(cacheKey);
    assertReplayCacheKey(storageKey);
    try {
      await r2.send(new DeleteObjectCommand({
        Bucket: REPLAY_CACHE_BUCKET,
        Key: storageKey,
      }));
      deleted += 1;
    } catch {
      // A key that was never written 404s here, which is the common case: a
      // player rarely has all twelve variants rendered.
    }
  }
  return deleted;
}

// return correct filename
function readUploadedReplayFilename(metadata: Record<string, string> | undefined): string | undefined {
  let filename = metadata?.originalfilename;
  if (metadata?.originalfilenameutf8) {
    try {
      filename = decodeURIComponent(metadata.originalfilenameutf8);   // convert percent-encoded back to the original name
    } catch {}
  }
  return filename && /^\.osr$/i.test(filename) ? "replay.osr" : filename;
}

export async function getUploadedReplay(id: string): Promise<UploadedReplay | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getUploadedReplayStorageKey(id);
  assertReplayCacheKey(storageKey);

  try {
    const object = await r2.send(new GetObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const buffer = await readObjectBody(object.Body);
    if (buffer.length === 0) return null;

    return {
      id,
      storageKey,
      sizeBytes: object.ContentLength ?? buffer.length,
      mimeType: object.ContentType ?? "application/octet-stream",
      buffer,
      originalFilename: readUploadedReplayFilename(object.Metadata),
    };
  } catch {
    return null;
  }
}

export async function putBeatmapAssetAndGetUrl(
  kind: BeatmapAssetKind,
  beatmapsetId: string,
  filename: string,
  mimeType: string,
  buffer: Buffer,
): Promise<CachedAsset | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getBeatmapAssetStorageKey(kind, beatmapsetId, filename);
  const blobKey = getBeatmapAssetBlobKey(kind, buffer, mimeType);
  assertReplayCacheKey(storageKey);
  assertReplayCacheKey(blobKey);

  const blobExists = await r2.send(new HeadObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: blobKey,
  })).then(() => true, () => false);
  if (!blobExists) {
    await r2.send(new PutObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: blobKey,
      Body: buffer,
      ContentType: mimeType,
      CacheControl: "public, max-age=31536000, immutable",
    }));
  }

  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: Buffer.alloc(0),
    ContentType: mimeType,
    Metadata: { [BLOB_KEY_METADATA]: blobKey },
  }));

  return {
    storageKey: blobKey,
    sizeBytes: buffer.length,
    mimeType,
    signedUrl: await signGetUrl(blobKey, mimeType),
  };
}

export async function putReplayVideoAndGetUrl(
  id: string,
  filename: string,
  mimeType: string,
  buffer: Buffer,
): Promise<UploadedReplayVideo | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getReplayVideoStorageKey(id, filename);
  assertReplayCacheKey(storageKey);
  const safeMimeType = mimeType === "video/mp4" || mimeType === "video/webm" ? mimeType : "video/webm";

  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: buffer,
    ContentType: safeMimeType,
    CacheControl: "public, max-age=31536000, immutable",
    ContentDisposition: `inline; filename="${sanitizeFilename(filename)}"`,
  }));

  const publicBaseUrl = getPublicReplayCacheBaseUrl();
  return {
    storageKey,
    sizeBytes: buffer.length,
    mimeType: safeMimeType,
    url: publicBaseUrl
      ? `${publicBaseUrl}/${storageKey.split("/").map(encodeURIComponent).join("/")}`
      : await signGetUrl(storageKey, safeMimeType),
    signed: !publicBaseUrl,
  };
}

export interface UploadedReplayPutMetadata {
  originalFilename?: string;
  uploaderId?: number | null;
  uploadedAt?: string;
}

export async function putUploadedReplay(id: string, buffer: Buffer, metadata: UploadedReplayPutMetadata = {}): Promise<UploadedReplay | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getUploadedReplayStorageKey(id);
  assertReplayCacheKey(storageKey);
  const mimeType = "application/octet-stream";
  const { originalFilename, uploaderId, uploadedAt } = metadata;
  const objectMetadata: Record<string, string> = {
    ...(originalFilename ? {
      originalfilename: sanitizeFilename(originalFilename),
      originalfilenameutf8: encodeURIComponent(originalFilename),
    } : {}),
    ...(uploaderId != null && Number.isFinite(uploaderId) ? { uploaderid: String(uploaderId) } : {}),
    uploadedat: uploadedAt ?? new Date().toISOString(),
  };
  const filename = readUploadedReplayFilename(objectMetadata);

  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: buffer,
    ContentType: mimeType,
    CacheControl: "private, max-age=31536000, immutable",
    ContentDisposition: buildAttachmentContentDisposition(filename || `${id}.osr`),
    Metadata: objectMetadata,
  }));

  return {
    id,
    storageKey,
    sizeBytes: buffer.length,
    mimeType,
    buffer,
    originalFilename: filename,
  };
}

export interface UploadedReplayOwnerMetadata {
  uploaderId: number | null;
  originalFilename: string | null;
  uploadedAt: string | null;
}

// The uploader stamped on the object at upload time. Only the owner-index
// backfill reads this: every other caller goes through the index in the live
// backend, since a HEAD per upload is not a listing.
export async function headUploadedReplayOwner(id: string): Promise<UploadedReplayOwnerMetadata | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getUploadedReplayStorageKey(id);
  assertReplayCacheKey(storageKey);

  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: REPLAY_CACHE_BUCKET,
      Key: storageKey,
    }));
    const uploaderId = Number(head.Metadata?.uploaderid);
    return {
      uploaderId: Number.isSafeInteger(uploaderId) && uploaderId > 0 ? uploaderId : null,
      originalFilename: readUploadedReplayFilename(head.Metadata) ?? null,
      uploadedAt: head.Metadata?.uploadedat ?? head.LastModified?.toISOString() ?? null,
    };
  } catch {
    return null;
  }
}

// Deleting an upload for real: the .osr the share link serves, and the derived
// description artifact that would otherwise keep describing a file that is
// gone. Throws if the .osr delete fails, so a caller never reports a deletion
// that did not happen.
export async function deleteUploadedReplayObjects(id: string): Promise<void> {
  const r2 = getClient();
  if (!r2) return;

  const storageKey = getUploadedReplayStorageKey(id);
  assertReplayCacheKey(storageKey);
  await r2.send(new DeleteObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
  }));

  const derivedKeys = [
    getUploadedReplayDescStorageKey(id),
    ...UPLOADED_REPLAY_PACKED_VERSIONS.map((version) => getUploadedReplayPackedStorageKey(version, id)),
  ];
  for (const derivedKey of derivedKeys) {
    assertReplayCacheKey(derivedKey);
    try {
      await r2.send(new DeleteObjectCommand({
        Bucket: REPLAY_CACHE_BUCKET,
        Key: derivedKey,
      }));
    } catch {
      // Derived data: an orphaned description describes nothing anyone can reach,
      // and the next write of this id (there is none - ids are random) would
      // replace it anyway.
    }
  }
}

export interface ScoreReplayPurgeResult {
  deleted: number;
  failed: number;
}

// An owner takedown's replay half: the cached .osr of each osu! score and
// every parsed artifact of it, across parsed versions 1..`parsedVersion` and
// every mode/key-count variant (one LIST per version, which a few hundred
// scores keep cheap). `deleted` counts delete requests, a never-cached .osr
// included, since R2 answers a missing key the same; `failed` counts scores.
export async function deleteCachedScoreReplays(scoreIds: readonly number[], parsedVersion: number): Promise<ScoreReplayPurgeResult> {
  const r2 = getClient();
  if (!r2) return { deleted: 0, failed: 0 };
  let deleted = 0;
  let failed = 0;
  const purgeOne = async (scoreId: number) => {
    const keys = [getReplayStorageKey(scoreId)];
    for (let version = 1; version <= parsedVersion; version++) {
      const listed = await r2.send(new ListObjectsV2Command({
        Bucket: REPLAY_CACHE_BUCKET,
        Prefix: `${PARSED_REPLAY_PREFIX}v${version}/${scoreId}-`,
      }));
      for (const entry of listed.Contents ?? []) if (entry.Key) keys.push(entry.Key);
    }
    for (const key of keys) {
      assertReplayCacheKey(key);
      await r2.send(new DeleteObjectCommand({ Bucket: REPLAY_CACHE_BUCKET, Key: key }));
      deleted += 1;
    }
  };
  const queue = scoreIds.filter((id) => Number.isSafeInteger(id) && id > 0);
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      try {
        await purgeOne(next);
      } catch {
        failed += 1;
      }
    }
  });
  await Promise.all(workers);
  return { deleted, failed };
}

// Every packed-artifact version a delete has to sweep; add to it when
// UPLOADED_REPLAY_PACKED_VERSION in uploaded-replay-payload.ts bumps.
const UPLOADED_REPLAY_PACKED_VERSIONS = [1];

export async function putCachedReplay(
  scoreId: number,
  endpointKind: ReplayEndpointKind,
  buffer: Buffer,
): Promise<CachedReplay | null> {
  const r2 = getClient();
  if (!r2) return null;

  const storageKey = getReplayStorageKey(scoreId);
  assertReplayCacheKey(storageKey);
  const mimeType = "application/octet-stream";

  await r2.send(new PutObjectCommand({
    Bucket: REPLAY_CACHE_BUCKET,
    Key: storageKey,
    Body: buffer,
    ContentType: mimeType,
    CacheControl: "private, max-age=31536000, immutable",
    // Which osu! replay endpoint produced this .osr (legacy vs modern timing quirks);
    // read back by getCachedReplay / getCachedReplayEndpointKind.
    Metadata: { endpointkind: endpointKind },
  }));

  return {
    scoreId,
    storageKey,
    endpointKind,
    sizeBytes: buffer.length,
    mimeType,
    buffer,
  };
}

export async function getR2AdminListing(options: {
  bucket?: string | null;
  prefix?: string | null;
  continuationToken?: string | null;
  query?: string | null;
}): Promise<R2AdminListing> {
  const def = getAdminBucket(options.bucket);
  const r2 = resolveAdminClient(def);
  const prefix = normalizeR2AdminPrefix(def.id, options.prefix);
  const query = normalizeR2AdminQuery(options.query);
  const continuationToken = options.continuationToken;
  const bucketName = def.bucket;
  if (!r2) {
    return {
      configured: false,
      bucketId: def.id,
      bucket: bucketName,
      prefix,
      query,
      folders: [],
      objects: [],
      nextContinuationToken: null,
      totalObjectsShown: 0,
      totalBytesShown: 0,
      scannedObjects: 0,
      searchTruncated: false,
    };
  }

  if (query) {
    const queryLower = query.toLowerCase();
    const objects: R2AdminObject[] = [];
    let token = continuationToken?.trim() || undefined;
    let nextContinuationToken: string | null = null;
    let scannedObjects = 0;
    let searchTruncated = false;

    do {
      const response = await r2.send(new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: prefix,
        MaxKeys: R2_ADMIN_LIST_LIMIT,
        ContinuationToken: token,
      }));

      for (const entry of response.Contents ?? []) {
        const key = String(entry.Key ?? "");
        if (!key || key === prefix) continue;
        scannedObjects += 1;
        const name = objectNameFromKey(key, prefix);
        if (key.toLowerCase().includes(queryLower) || name.toLowerCase().includes(queryLower)) {
          objects.push({
            key,
            name,
            sizeBytes: Number(entry.Size ?? 0),
            lastModified: entry.LastModified ? entry.LastModified.toISOString() : null,
            etag: entry.ETag ?? null,
          });
        }
        if (objects.length >= R2_ADMIN_LIST_LIMIT || scannedObjects >= R2_ADMIN_SEARCH_SCAN_LIMIT) break;
      }

      if (objects.length >= R2_ADMIN_LIST_LIMIT || scannedObjects >= R2_ADMIN_SEARCH_SCAN_LIMIT) {
        nextContinuationToken = response.IsTruncated ? response.NextContinuationToken ?? null : null;
        searchTruncated = scannedObjects >= R2_ADMIN_SEARCH_SCAN_LIMIT && Boolean(response.IsTruncated);
        break;
      }

      token = response.IsTruncated ? response.NextContinuationToken : undefined;
      nextContinuationToken = token ?? null;
    } while (token);

    return {
      configured: true,
      bucketId: def.id,
      bucket: bucketName,
      prefix,
      query,
      folders: [],
      objects,
      nextContinuationToken,
      totalObjectsShown: objects.length,
      totalBytesShown: objects.reduce((sum, object) => sum + object.sizeBytes, 0),
      scannedObjects,
      searchTruncated,
    };
  }

  const response = await r2.send(new ListObjectsV2Command({
    Bucket: bucketName,
    Prefix: prefix,
    Delimiter: "/",
    MaxKeys: R2_ADMIN_LIST_LIMIT,
    ContinuationToken: continuationToken?.trim() || undefined,
  }));

  const folders = (response.CommonPrefixes ?? [])
    .map((entry) => entry.Prefix)
    .filter((entry): entry is string => !!entry && entry.startsWith(prefix))
    .map((folderPrefix) => ({
      prefix: folderPrefix,
      name: objectNameFromKey(folderPrefix.replace(/\/$/, ""), prefix),
    }));

  const objects = (response.Contents ?? [])
    .filter((entry) => !!entry.Key && entry.Key !== prefix)
    .map((entry) => {
      const key = String(entry.Key);
      return {
        key,
        name: objectNameFromKey(key, prefix),
        sizeBytes: Number(entry.Size ?? 0),
        lastModified: entry.LastModified ? entry.LastModified.toISOString() : null,
        etag: entry.ETag ?? null,
      };
    });

  return {
    configured: true,
    bucketId: def.id,
    bucket: bucketName,
    prefix,
    query,
    folders,
    objects,
    nextContinuationToken: response.NextContinuationToken ?? null,
    totalObjectsShown: objects.length,
    totalBytesShown: objects.reduce((sum, object) => sum + object.sizeBytes, 0),
    scannedObjects: response.KeyCount ?? objects.length + folders.length,
    searchTruncated: false,
  };
}

// Counts and sizes for the folder rows the browser is showing. Each prefix
// costs a paginated scan of everything under it, which is why this is a
// separate call the page makes per visible page of rows instead of something
// the listing waits on.
export async function getR2AdminFolderStats(options: {
  bucket?: string | null;
  prefixes: string[];
}): Promise<R2AdminPrefixSummary[]> {
  const def = getAdminBucket(options.bucket);
  const r2 = resolveAdminClient(def);
  if (!r2) return [];

  const prefixes = options.prefixes
    .slice(0, R2_ADMIN_FOLDER_STATS_LIMIT)
    .map((prefix) => normalizeR2AdminPrefix(def.id, prefix));
  return mapWithConcurrency(
    prefixes,
    R2_ADMIN_FOLDER_STATS_CONCURRENCY,
    (prefix) => getR2PrefixSummaryInternal(r2, def, prefix, R2_ADMIN_FOLDER_STATS_SCAN_LIMIT),
  );
}

async function getR2PrefixSummaryInternal(
  r2: S3Client,
  def: AdminBucketDef,
  prefixInput: string,
  maxObjects?: number,
): Promise<R2AdminPrefixSummary> {
  const prefix = normalizeR2AdminPrefix(def.id, prefixInput);
  const labelSuffix = def.roots.find((root) => prefix.startsWith(root.prefix))?.folderLabelSuffix;
  let continuationToken: string | undefined;
  let objectCount = 0;
  let sizeBytes = 0;
  let truncated = false;
  let sampleName: string | null = null;

  do {
    const response = await r2.send(new ListObjectsV2Command({
      Bucket: def.bucket,
      Prefix: prefix,
      MaxKeys: R2_ADMIN_DELETE_BATCH_SIZE,
      ContinuationToken: continuationToken,
    }));

    for (const entry of response.Contents ?? []) {
      if (!entry.Key?.startsWith(prefix)) continue;
      objectCount += 1;
      const objectSize = Number(entry.Size ?? 0);
      if (Number.isFinite(objectSize) && objectSize > 0) sizeBytes += objectSize;
      if (labelSuffix && !sampleName && entry.Key.toLowerCase().endsWith(labelSuffix)) {
        sampleName = entry.Key.slice(prefix.length);
      }
      if (maxObjects != null && objectCount >= maxObjects) {
        truncated = Boolean(response.IsTruncated);
        break;
      }
    }

    if (maxObjects != null && objectCount >= maxObjects) break;
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return { prefix, objectCount, sizeBytes, truncated, sampleName };
}

export async function getR2AdminPrefixSummary(
  bucketId: string | undefined | null,
  prefixInput: string,
): Promise<R2AdminPrefixSummary> {
  const { def, client } = requireAdminBucket(bucketId);
  const prefix = normalizeR2AdminPrefix(def.id, prefixInput);
  if (isAdminRootPrefix(def, prefix)) {
    throw new Error("Refusing to summarize a root prefix for deletion.");
  }
  return getR2PrefixSummaryInternal(client, def, prefix);
}

export async function deleteR2AdminObject(
  bucketId: string | undefined | null,
  keyInput: string,
): Promise<R2AdminDeleteResult> {
  const { def, client: r2 } = requireAdminBucket(bucketId);

  const key = normalizeR2AdminObjectKey(def.id, keyInput);
  let sizeBytes: number | null = null;
  try {
    const head = await r2.send(new HeadObjectCommand({
      Bucket: def.bucket,
      Key: key,
    }));
    sizeBytes = Number(head.ContentLength ?? 0);
  } catch {
    sizeBytes = null;
  }

  await r2.send(new DeleteObjectCommand({
    Bucket: def.bucket,
    Key: key,
  }));

  return {
    ok: true,
    deletedCount: 1,
    deletedBytes: sizeBytes !== null && Number.isFinite(sizeBytes) ? sizeBytes : null,
  };
}

export async function deleteR2AdminPrefix(
  bucketId: string | undefined | null,
  prefixInput: string,
): Promise<R2AdminDeleteResult> {
  const { def, client: r2 } = requireAdminBucket(bucketId);

  const prefix = normalizeR2AdminPrefix(def.id, prefixInput);
  if (isAdminRootPrefix(def, prefix)) {
    throw new Error("Refusing to delete a root prefix.");
  }

  let continuationToken: string | undefined;
  let deletedCount = 0;
  let deletedBytes = 0;

  do {
    const listed = await r2.send(new ListObjectsV2Command({
      Bucket: def.bucket,
      Prefix: prefix,
      MaxKeys: R2_ADMIN_DELETE_BATCH_SIZE,
      ContinuationToken: continuationToken,
    }));
    const objects = (listed.Contents ?? [])
      .map((entry) => ({
        key: entry.Key ?? "",
        sizeBytes: Number(entry.Size ?? 0),
      }))
      .filter((entry) => entry.key.startsWith(prefix));

    if (objects.length > 0) {
      const response = await r2.send(new DeleteObjectsCommand({
        Bucket: def.bucket,
        Delete: {
          Objects: objects.map((object) => ({ Key: object.key })),
          Quiet: true,
        },
      }));
      if (response.Errors?.length) {
        const first = response.Errors[0];
        throw new Error(`R2 delete failed for ${first.Key ?? prefix}: ${first.Message ?? first.Code ?? "unknown error"}`);
      }

      deletedCount += objects.length;
      deletedBytes += objects.reduce((sum, object) => (
        Number.isFinite(object.sizeBytes) ? sum + object.sizeBytes : sum
      ), 0);
    }

    continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (continuationToken);

  return {
    ok: true,
    deletedCount,
    deletedBytes,
  };
}

// ── Frame editor drafts ──
// A player's drafts from the avatar frame editor (src/lib/frame-drafts-server.ts):
// an index of them plus one gzipped JSON per draft, under their user id.

function frameDraftKey(userId: number, file: string): string {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(file)) throw new Error("Invalid frame draft key.");
  return `${FRAME_DRAFTS_PREFIX}${userId}/${file}`;
}

export async function getFrameDraftObject(userId: number, file: string): Promise<Buffer | null> {
  const r2 = getClient();
  if (!r2) return null;
  try {
    const object = await r2.send(new GetObjectCommand({ Bucket: REPLAY_CACHE_BUCKET, Key: frameDraftKey(userId, file) }));
    const buffer = await readObjectBody(object.Body);
    return buffer.length ? buffer : null;
  } catch {
    return null;
  }
}

export async function putFrameDraftObject(userId: number, file: string, body: Buffer): Promise<boolean> {
  const r2 = getClient();
  if (!r2) return false;
  await r2.send(new PutObjectCommand({ Bucket: REPLAY_CACHE_BUCKET, Key: frameDraftKey(userId, file), Body: body, ContentType: "application/gzip", CacheControl: "private, no-store" }));
  return true;
}

export async function deleteFrameDraftObject(userId: number, file: string): Promise<void> {
  const r2 = getClient();
  if (!r2) return;
  await r2.send(new DeleteObjectCommand({ Bucket: REPLAY_CACHE_BUCKET, Key: frameDraftKey(userId, file) }));
}
