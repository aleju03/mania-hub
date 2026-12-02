import { afterEach, describe, expect, it, vi } from "vitest";

import { MANIA_BRIDGE_REPO } from "./mania-bridge";

const VERSION = "1.2.3";
const asset = (file: string) => `https://github.com/${MANIA_BRIDGE_REPO}/releases/download/v${VERSION}/${file}`;

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    version: VERSION,
    notes: "",
    pub_date: "2026-10-02T00:00:00Z",
    platforms: {
      "windows-x86_64": { url: asset("Mania.Bridge_x64-setup.exe"), signature: "s" },
      "linux-x86_64": { url: asset("Mania.Bridge_amd64.AppImage"), signature: "s" },
      "linux-x86_64-deb": { url: asset("Mania.Bridge_amd64.deb"), signature: "s" },
      "linux-x86_64-rpm": { url: asset("Mania.Bridge.x86_64.rpm"), signature: "s" },
    },
    ...overrides,
  };
}

type Answer = { body: unknown; ok?: boolean } | Error;

/** Loads a fresh module whose fetch answers each call with the next answer (the last one repeats). */
async function load(...answers: Answer[]) {
  vi.resetModules();
  const fetch = vi.fn(async () => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    if (answer instanceof Error) throw answer;
    const { body, ok = true } = answer;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: ok ? 200 : 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return { release: await import("./mania-bridge-release"), fetch };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the Hashi release file", () => {
  it("reads the newest published release and its installers by system", async () => {
    const { release, fetch } = await load({ body: manifest() });
    const read = await release.readManiaBridgeManifest();
    expect(fetch).toHaveBeenCalledWith(`https://github.com/${MANIA_BRIDGE_REPO}/releases/latest/download/latest.json`, expect.anything());
    expect(read?.version).toBe(VERSION);
    expect(release.maniaBridgeDownloads(read)).toEqual({
      windows: asset("Mania.Bridge_x64-setup.exe"),
      appImage: asset("Mania.Bridge_amd64.AppImage"),
      deb: asset("Mania.Bridge_amd64.deb"),
      rpm: asset("Mania.Bridge.x86_64.rpm"),
    });
  });

  it("turns away a missing release, an unsigned installer, or one hosted elsewhere", async () => {
    expect(await (await load({ body: "Not Found", ok: false })).release.readManiaBridgeManifest()).toBeNull();
    expect(await (await load({ body: manifest({ platforms: { "windows-x86_64": { url: "https://example.com/x.exe", signature: "s" } } }) })).release.readManiaBridgeManifest()).toBeNull();
    expect(await (await load({ body: manifest({ platforms: { "windows-x86_64": { url: asset("x.exe") } } }) })).release.readManiaBridgeManifest()).toBeNull();
    expect(await (await load({ body: "{not json" })).release.readManiaBridgeManifest()).toBeNull();
  });

  it("keeps the file for five minutes and serves the last good one when GitHub fails", async () => {
    vi.useFakeTimers();
    const { release, fetch } = await load({ body: manifest() }, new Error("down"), { body: "{not json" }, { body: manifest({ version: "1.2.4" }) });
    expect((await release.readManiaBridgeManifest())?.version).toBe(VERSION);
    expect((await release.readManiaBridgeManifest())?.version).toBe(VERSION);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * 60_000);
    expect((await release.readManiaBridgeManifest())?.version).toBe(VERSION);
    vi.advanceTimersByTime(5 * 60_000);
    expect((await release.readManiaBridgeManifest())?.version).toBe(VERSION);
    vi.advanceTimersByTime(5 * 60_000);
    expect((await release.readManiaBridgeManifest())?.version).toBe("1.2.4");
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("answers the update check with the file, or 503 before one has been read", async () => {
    const ok = await (await load({ body: manifest() })).release.maniaBridgeLatestResponse();
    expect(ok.status).toBe(200);
    expect((await ok.json()).version).toBe(VERSION);
    const none = await (await load(new Error("down"))).release.maniaBridgeLatestResponse();
    expect(none.status).toBe(503);
  });
});
