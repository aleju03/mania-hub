/*
 * Hashi release info, read by /hashi and served to the app as /hashi/latest.json (and /bridge/latest.json for 0.1.0).
 * The release itself comes from GitHub's newest published release, so publishing a draft there is the whole release.
 */
export const MANIA_BRIDGE_REPO = "aleju03/hashi";
export const MANIA_BRIDGE_SOURCE_URL = `https://github.com/${MANIA_BRIDGE_REPO}`;

/** The installers of the current release, by system. Null where the release has none. */
export interface ManiaBridgeDownloads {
  windows: string | null;
  appImage: string | null;
  deb: string | null;
  rpm: string | null;
}

/** The current release for /hashi: its version and installers. */
export interface ManiaBridgeRelease {
  version: string;
  downloads: ManiaBridgeDownloads | null;
}

export type ManiaBridgeOs = "windows" | "linux";

/** The system a user agent (or client-hint platform) names, null for anything Hashi doesn't run on. */
export function maniaBridgeOs(platform: string): ManiaBridgeOs | null {
  if (/Android|CrOS/i.test(platform)) return null;
  if (/Windows/i.test(platform)) return "windows";
  if (/Linux/i.test(platform)) return "linux";
  return null;
}
