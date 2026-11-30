import { listCatalogUploadsBy } from "./uploaded-replay-community-server";
import { readUploadedReplayDescription, type UploadedReplayDescription } from "./uploaded-replay-describe";
import { fetchUploadedReplayIndexPage, fetchUploadedReplayIndexRow } from "./uploaded-replay-index";
import type { UploadedReplayParseResult } from "./replay-upload";
import { readUploadedReplay, type StoredUploadedReplay } from "./uploaded-replay-store";

// An uploader sending a file they already uploaded gets that upload back
// instead of a second copy. Only their own uploads are considered, and only a
// byte-for-byte match counts; the summaries just pick which files to read.

// The catalog trails new uploads by up to its refresh, so the newest rows of
// the owner index are looked at too.
const RECENT_UPLOADS = 12;
// Best-effort: a slow index or bucket must not hold the upload up.
const LOOKUP_TIMEOUT_MS = 2_500;
const MAX_FILES_READ = 3;

function isSamePlay(description: UploadedReplayDescription, parsed: UploadedReplayParseResult): boolean {
  const header = parsed.replay.header;
  const judgements = description.judgements;
  return description.beatmapHash === (header.beatmapHash ?? "")
    && description.playerName === header.playerName
    && description.totalScore === header.totalScore
    && description.maxCombo === header.maxCombo
    && judgements.max === header.countGeki
    && judgements.count300 === header.count300
    && judgements.count200 === header.countKatu
    && judgements.count100 === header.count100
    && judgements.count50 === header.count50
    && judgements.miss === header.countMiss;
}

async function lookUp(
  ownerUserId: number,
  buffer: Buffer,
  parsed: UploadedReplayParseResult,
): Promise<StoredUploadedReplay | null> {
  const [known, recent] = await Promise.all([
    listCatalogUploadsBy(ownerUserId),
    fetchUploadedReplayIndexPage({
      viewerUserId: ownerUserId, asAdmin: false, allOwners: false, page: 0, pageSize: RECENT_UPLOADS,
    }),
  ]);
  const knownIds = new Set(known.map((upload) => upload.id));
  const fresh = await Promise.all(recent.uploads
    .filter((row) => !knownIds.has(row.id))
    .map((row) => readUploadedReplayDescription(row.id).catch(() => null)));

  // Oldest first, the copy the gallery shows.
  const candidates = [
    ...known.sort((a, b) => a.uploadedAt - b.uploadedAt),
    ...fresh.filter((description) => description !== null).reverse(),
  ].filter((description) => isSamePlay(description, parsed)).slice(0, MAX_FILES_READ);

  for (const { id } of candidates) {
    // Delete and takedown drop the row, and the catalog may not know yet.
    const [row, stored] = await Promise.all([fetchUploadedReplayIndexRow(id), readUploadedReplay(id)]);
    if (row?.ownerUserId === ownerUserId && stored?.buffer.equals(buffer)) return stored;
  }
  return null;
}

export async function findDuplicateUpload(
  ownerUserId: number,
  buffer: Buffer,
  parsed: UploadedReplayParseResult,
): Promise<StoredUploadedReplay | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS); });
  try {
    return await Promise.race([lookUp(ownerUserId, buffer, parsed).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const inFlight = new Map<string, Promise<unknown>>();

/** Runs one upload of a given file by a given uploader at a time, so a resend
 *  that lands mid-upload finds the first one instead of racing it. */
export async function withUploadLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = inFlight.get(key) ?? Promise.resolve();
  const current = previous.then(run, run);
  inFlight.set(key, current);
  try {
    return await current;
  } finally {
    if (inFlight.get(key) === current) inFlight.delete(key);
  }
}
