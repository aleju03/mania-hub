import { MANIA_BRIDGE_REPO, type ManiaBridgeDownloads } from "./mania-bridge";

/*
 * The current Hashi release's update file, the latest.json the release workflow uploads (Tauri's updater
 * format: version, notes, and a signed installer URL per platform). Server only. Read from GitHub's newest
 * published release (the latest/download URL redirects there and skips drafts and pre-releases), so publishing a
 * draft releases it with no site deploy. Kept for five minutes; when GitHub fails or serves a bad file, the last good
 * one stays in use, and before any has been read /hashi/latest.json answers 503, which the app takes as no update.
 * The app installs only builds signed with its own key, so this only decides when an update is offered.
 */

const CACHE_MS = 5 * 60_000;
const MAX_BYTES = 64 * 1024;
const RELEASE_PREFIX = `https://github.com/${MANIA_BRIDGE_REPO}/releases/download/`;
const LATEST_URL = `https://github.com/${MANIA_BRIDGE_REPO}/releases/latest/download/latest.json`;

export interface ManiaBridgeManifest {
  version: string;
  platforms: Record<string, { url: string; signature: string }>;
  [key: string]: unknown;
}

let checkedAt = 0;
let lastGood: ManiaBridgeManifest | null = null;

function parseManifest(text: string): ManiaBridgeManifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const manifest = value as Record<string, unknown>;
  if (typeof manifest.version !== "string" || !manifest.version) return null;
  const platforms = manifest.platforms;
  if (!platforms || typeof platforms !== "object") return null;
  // Every installer must be this repository's own release asset, so the page never links anywhere else.
  for (const entry of Object.values(platforms as Record<string, unknown>)) {
    const platform = entry as { url?: unknown; signature?: unknown } | null;
    if (typeof platform?.url !== "string" || !platform.url.startsWith(RELEASE_PREFIX) || typeof platform.signature !== "string") return null;
  }
  return manifest as ManiaBridgeManifest;
}

export async function readManiaBridgeManifest(): Promise<ManiaBridgeManifest | null> {
  const now = Date.now();
  if (checkedAt && now - checkedAt < CACHE_MS) return lastGood;
  checkedAt = now;
  try {
    const response = await fetch(LATEST_URL, { signal: AbortSignal.timeout(5_000) });
    if (response.ok) {
      const text = await response.text();
      const manifest = text.length <= MAX_BYTES ? parseManifest(text) : null;
      if (manifest) lastGood = manifest;
    }
  } catch {
    // Keep the last good file.
  }
  return lastGood;
}

export function maniaBridgeDownloads(manifest: ManiaBridgeManifest | null): ManiaBridgeDownloads | null {
  if (!manifest) return null;
  const url = (...keys: string[]) => keys.map((key) => manifest.platforms[key]?.url).find((value) => typeof value === "string") ?? null;
  const downloads: ManiaBridgeDownloads = {
    windows: url("windows-x86_64-nsis", "windows-x86_64"),
    appImage: url("linux-x86_64-appimage", "linux-x86_64"),
    deb: url("linux-x86_64-deb"),
    rpm: url("linux-x86_64-rpm"),
  };
  return downloads.windows || downloads.appImage || downloads.deb || downloads.rpm ? downloads : null;
}

/** The update check's answer: the release file as published, or a 503 before one has been read. */
export async function maniaBridgeLatestResponse(): Promise<Response> {
  const manifest = await readManiaBridgeManifest();
  if (!manifest) {
    return new Response(JSON.stringify({ error: "no release" }), {
      status: 503,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "300" },
    });
  }
  return new Response(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
