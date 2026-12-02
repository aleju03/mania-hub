import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import { maniaBridgeOs, type ManiaBridgeOs, type ManiaBridgeRelease } from "./mania-bridge";
import { maniaBridgeDownloads, readManiaBridgeManifest } from "./mania-bridge-release";

export interface ManiaBridgePage {
  /** The current release, or null while none has been read. */
  release: ManiaBridgeRelease | null;
  /** The visitor's system from the request, so the first render already shows its download button. */
  os: ManiaBridgeOs | null;
}

/** What /hashi needs from the server: the current release and the visitor's system. */
export const fetchManiaBridgePage = createServerFn({ method: "GET" })
  .handler(async (): Promise<ManiaBridgePage> => {
    const headers = getRequest().headers;
    const os = maniaBridgeOs(`${headers.get("sec-ch-ua-platform") ?? ""} ${headers.get("user-agent") ?? ""}`);
    const manifest = await readManiaBridgeManifest();
    const release = manifest ? { version: manifest.version.replace(/^v/, ""), downloads: maniaBridgeDownloads(manifest) } : null;
    return { release, os };
  });
