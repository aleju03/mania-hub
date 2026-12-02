import { createServerFn } from "@tanstack/react-start";

import type { ManiaBridgeRelease } from "./mania-bridge";
import { maniaBridgeDownloads, readManiaBridgeManifest } from "./mania-bridge-release";

/** The current release's version and installers for /hashi, or null while none has been read. */
export const fetchManiaBridgeRelease = createServerFn({ method: "GET" })
  .handler(async (): Promise<ManiaBridgeRelease | null> => {
    const manifest = await readManiaBridgeManifest();
    return manifest ? { version: manifest.version.replace(/^v/, ""), downloads: maniaBridgeDownloads(manifest) } : null;
  });
