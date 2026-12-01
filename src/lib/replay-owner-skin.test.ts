import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MY_REPLAY_SKIN_MEMORY_TTL_MS,
  appliedCommunityReplaySkinKey,
  dehydrateReplaySkinSettings,
  fetchMyReplaySkinCached,
  fetchUserReplaySkin,
  invalidateMyReplaySkinMemory,
  peekMyReplaySkinMemory,
  readAppliedCommunityReplaySkin,
  rehydrateOwnerReplaySkinSettings,
  replaySkinSettingsEmbedAssets,
  resolveCommunityPresetSave,
  loadOwnerReplaySkinCached,
  loadPresetReplaySkinSettings,
  writeMyReplaySkinMemory,
  writeAppliedCommunityReplaySkin,
} from "./replay-owner-skin";
import { skinOskFileUrl, type SkinSummary } from "./skins";
import { loadOskImageAssetByPath, openOskArchive } from "./replay-skin-import";
import { DEFAULT_REPLAY_SKIN_PROFILE, DEFAULT_REPLAY_SKIN_SETTINGS, EMPTY_REPLAY_SKIN_STAGE_ASSETS, normalizeReplaySkinSettings } from "./replay-skin";
import type { ReplaySkinImageAsset, ReplaySkinSettings } from "./replay-skin";

// 1x1 transparent PNG.
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function importedAsset(name: string, path: string): ReplaySkinImageAsset {
  return {
    name,
    path,
    src: `data:image/png;base64,${PNG_BASE64}`,
    width: 64,
    height: 32,
    scale: 2,
  };
}

function settingsWithAssets(): ReplaySkinSettings {
  return normalizeReplaySkinSettings({
    ...DEFAULT_REPLAY_SKIN_SETTINGS,
    style: "bars",
    keymodeProfiles: {
      4: {
        ...DEFAULT_REPLAY_SKIN_PROFILE,
        columnStart: 218,
        assets: {
          columns: [
            { tap: importedAsset("note1.png", "mania/note1.png"), receptor: importedAsset("key1.png", "mania/key1.png") },
            { tap: importedAsset("note2.png", "mania/note2.png") },
            {},
            {},
          ],
          judgements: { hit300: importedAsset("hit300.png", "hit300.png") },
          combo: null,
          stage: {
            ...EMPTY_REPLAY_SKIN_STAGE_ASSETS,
            hint: importedAsset("stage-hint.png", "mania-stage-hint.png"),
            scorebarColour: importedAsset("scorebar-colour.png", "scorebar-colour.png"),
          },
        },
      },
    },
  });
}

async function buildArchive(paths: string[], skinIni?: string): Promise<Awaited<ReturnType<typeof openOskArchive>>> {
  const zip = new JSZip();
  const bytes = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
  for (const path of paths) zip.file(path, bytes);
  if (skinIni) zip.file("skin.ini", skinIni);
  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  return openOskArchive(buffer);
}

describe("owner replay skin dehydrate/rehydrate", () => {
  it("strips embedded data URLs down to paths and keeps everything else", () => {
    const payload = dehydrateReplaySkinSettings(settingsWithAssets()) as {
      v: number;
      settings: { style: string; keymodeProfiles: Record<string, { assets: { columns: Array<Record<string, { src: string; path: string }>>; judgements: Record<string, { src: string; path: string }>; stage: Record<string, { src?: string; path?: string }> } }> };
    };
    expect(payload.v).toBe(1);
    expect(payload.settings.style).toBe("bars");
    expect(payload.settings.keymodeProfiles["4"]).toMatchObject({ columnStart: 218 });
    const assets = payload.settings.keymodeProfiles["4"].assets;
    expect(assets.columns[0].tap).toMatchObject({ src: "", path: "mania/note1.png", width: 64, height: 32, scale: 2 });
    expect(assets.columns[0].receptor.src).toBe("");
    expect(assets.judgements.hit300.path).toBe("hit300.png");
    expect(assets.stage.scorebarColour?.path).toBe("scorebar-colour.png");
    expect(JSON.stringify(payload)).not.toContain("data:image/");
  });

  it("drops embedded assets that carry no source path", () => {
    const settings = settingsWithAssets();
    const pathless = { ...importedAsset("orphan.png", ""), path: undefined };
    settings.keymodeProfiles["4"].assets.columns[1].lnHead = pathless;
    const payload = dehydrateReplaySkinSettings(settings) as {
      settings: { keymodeProfiles: Record<string, { assets: { columns: Array<Record<string, unknown>> } }> };
    };
    expect(payload.settings.keymodeProfiles["4"].assets.columns[1].lnHead).toBeUndefined();
  });

  it("rehydrates paths back into decodable assets and drops missing files", async () => {
    const payload = dehydrateReplaySkinSettings(settingsWithAssets());
    const archive = await buildArchive([
      "mania/note1.png",
      "mania/key1.png",
      "mania/note2.png",
      "mania-stage-hint.png",
      "scorebar-colour.png",
      // hit300.png deliberately missing from the rebuilt archive.
    ]);
    const settings = await rehydrateOwnerReplaySkinSettings(payload, archive);
    expect(settings).not.toBeNull();
    const profile = settings!.keymodeProfiles["4"];
    expect(profile.assets.columns[0].tap?.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(profile.assets.columns[0].tap?.path).toBe("mania/note1.png");
    expect(profile.assets.columns[1].tap?.src).toContain("base64");
    expect(profile.assets.stage.hint?.src).toContain("base64");
    expect(profile.assets.stage.scorebarColour?.name).toBe("scorebar-colour.png");
    // The missing file fell away instead of surviving as an empty src.
    expect(profile.assets.judgements.hit300).toBeUndefined();
  });

  it("carries animation frames through the wire format and repairs old note timing", async () => {
    const animated: ReplaySkinImageAsset = {
      ...importedAsset("left-0.png", "mania/left-0.png"),
      frames: [importedAsset("left-1.png", "mania/left-1.png"), importedAsset("left-2.png", "mania/left-2.png")],
      frameDurationMs: 125,
    };
    const settings = normalizeReplaySkinSettings({
      ...settingsWithAssets(),
      keymodeProfiles: {
        4: {
          ...DEFAULT_REPLAY_SKIN_PROFILE,
          assets: { columns: [{ tap: animated }, {}, {}, {}], judgements: {}, combo: null, stage: EMPTY_REPLAY_SKIN_STAGE_ASSETS },
        },
      },
    });
    const payload = dehydrateReplaySkinSettings(settings) as {
      settings: { keymodeProfiles: Record<string, { assets: { columns: Array<{ tap?: { src: string; frames?: Array<{ src: string; path: string }>; frameDurationMs?: number } }> } }> };
    };
    const wireTap = payload.settings.keymodeProfiles["4"].assets.columns[0].tap;
    expect(wireTap?.src).toBe("");
    expect(wireTap?.frames?.map((frame) => [frame.src, frame.path])).toEqual([["", "mania/left-1.png"], ["", "mania/left-2.png"]]);
    expect(wireTap?.frameDurationMs).toBeCloseTo(1000 / 60);

    // Published payloads from the old importer also get repaired on read.
    wireTap!.frameDurationMs = 125;

    // left-2 deliberately missing from the rebuilt archive: the loop shortens.
    const archive = await buildArchive(["mania/left-0.png", "mania/left-1.png"]);
    const rehydrated = await rehydrateOwnerReplaySkinSettings(payload, archive);
    const tap = rehydrated?.keymodeProfiles["4"].assets.columns[0].tap;
    expect(tap?.src).toContain("base64");
    expect(tap?.frames?.map((frame) => frame.path)).toEqual(["mania/left-1.png"]);
    expect(tap?.frames?.[0].src).toContain("base64");
    expect(tap?.frameDurationMs).toBeCloseTo(1000 / 60);
  });

  it("decodes only the replay's active keymode for the watch path", async () => {
    const source = settingsWithAssets();
    source.keymodeProfiles["7"] = {
      ...DEFAULT_REPLAY_SKIN_PROFILE,
      assets: {
        columns: Array.from({ length: 7 }, (_, index) => index === 0
          ? { tap: importedAsset("note7.png", "mania/note7.png") }
          : {}),
        judgements: {},
        combo: null,
        stage: EMPTY_REPLAY_SKIN_STAGE_ASSETS,
      },
    };
    const payload = dehydrateReplaySkinSettings(source);
    const archive = await buildArchive(["mania/note1.png", "mania/note7.png"]);

    const settings = await rehydrateOwnerReplaySkinSettings(payload, archive, 7);

    expect(Object.keys(settings?.keymodeProfiles ?? {})).toEqual(["7"]);
    expect(settings?.keymodeProfiles["7"].assets.columns[0].tap?.path).toBe("mania/note7.png");
    // The unused 4K file was never inflated/decoded into the archive cache.
    expect(archive.assetCache.has("mania/note1.png")).toBe(false);
    expect(archive.assetCache.has("mania/note7.png")).toBe(true);
  });

  it("decodes each archive path once and shares the result", async () => {
    const archive = await buildArchive(["mania/note1.png"]);
    const [first, second] = await Promise.all([
      loadOskImageAssetByPath(archive, "mania/note1.png"),
      loadOskImageAssetByPath(archive, "MANIA/NOTE1.PNG"),
    ]);
    expect(first).toBeDefined();
    // Same object, not just equal: rehydration references the same file once
    // per keymode/column, and re-decoding every reference stalls the page.
    expect(second).toBe(first);
  });

  it("forces the bars style on stored art so it actually draws", async () => {
    // The renderer only draws imported art under "bars", so a payload saved
    // while the note shape said circles rebuilt every texture and showed none
    // of them - which is how a player's skin came out looking like the
    // built-in default.
    const payload = dehydrateReplaySkinSettings({ ...settingsWithAssets(), style: "circles" }) as { settings: { style: string } };
    expect(payload.settings.style).toBe("circles");
    const archive = await buildArchive(["mania/note1.png", "mania/key1.png"]);

    const settings = await rehydrateOwnerReplaySkinSettings(payload, archive);
    expect(settings?.style).toBe("bars");
  });

  it("leaves the style alone when the payload carries no art", async () => {
    const payload = dehydrateReplaySkinSettings(normalizeReplaySkinSettings({ ...DEFAULT_REPLAY_SKIN_SETTINGS, style: "arrows" }));
    const archive = await buildArchive([]);

    const settings = await rehydrateOwnerReplaySkinSettings(payload, archive);
    expect(settings?.style).toBe("arrows");
  });

  it("fills per-keymode stage positions a payload saved before them never carried", async () => {
    // The stored payload has the settings-wide value only, so every keymode's
    // stage would be placed from one block's HitPosition; the archive's own
    // skin.ini still knows what each keymode declared.
    const payload = dehydrateReplaySkinSettings(settingsWithAssets());
    const archive = await buildArchive(
      ["mania/note1.png", "mania/note2.png", "mania/key1.png", "hit300.png", "mania-stage-hint.png", "scorebar-colour.png"],
      ["[General]", "Name: TwoModes", "[Mania]", "Keys: 4", "HitPosition: 440", "ComboPosition: 155"].join("\n"),
    );

    const restored = await rehydrateOwnerReplaySkinSettings(payload, archive);

    expect(restored?.keymodeProfiles["4"].hitPosition).toBe(Math.round((480 - 440) * 1.6));
    expect(restored?.keymodeProfiles["4"].comboPosition).toBe(Math.round((480 - 155) * 1.6));
  });

  // A keymode saved by an importer that recorded none of what the skin leaves
  // to the game, with the viewer's own spacing of 2 in it.
  function oldPayload(columnSpacing = 2) {
    const settings = settingsWithAssets();
    settings.keymodeProfiles["4"] = { ...settings.keymodeProfiles["4"], columnSpacing };
    return dehydrateReplaySkinSettings(settings);
  }
  const OLD_SKIN_FILES = ["mania/note1.png", "mania/key1.png", "mania/note2.png", "lightingN-0.png", "lightingN-1.png"];
  const OLD_SKIN_INI = ["[General]", "Version: 2.5", "[Mania]", "Keys: 4", "ColumnWidth: 60,60,60,60", "KeyImage0: mania/key1"];

  it("reads what an old save left out back from the .osk, and undoes the spacing the skin never set", async () => {
    const archive = await buildArchive(OLD_SKIN_FILES, OLD_SKIN_INI.join("\n"));
    const profile = (await rehydrateOwnerReplaySkinSettings(oldPayload(), archive))!.keymodeProfiles["4"];

    expect(profile.columnSpacing).toBe(0);
    expect(profile.lightingScales).toEqual([2, 2, 2, 2]);
    expect(profile.assets.stage.lighting?.frames).toHaveLength(1);
    expect(profile.defaultKeys).toEqual([2, 3, 3, 3]);
    expect(profile.defaultStage).toContain("light");
  });

  it("leaves a spacing alone when the skin sets one or the player picked another", async () => {
    const declared = await buildArchive(OLD_SKIN_FILES, [...OLD_SKIN_INI, "ColumnSpacing: 2"].join("\n"));
    expect((await rehydrateOwnerReplaySkinSettings(oldPayload(), declared))!.keymodeProfiles["4"].columnSpacing).toBe(2);

    const archive = await buildArchive(OLD_SKIN_FILES, OLD_SKIN_INI.join("\n"));
    expect((await rehydrateOwnerReplaySkinSettings(oldPayload(5), archive))!.keymodeProfiles["4"].columnSpacing).toBe(5);

    // Saved again after the repair: a 2 is now the player's.
    const repaired = (await rehydrateOwnerReplaySkinSettings(oldPayload(), archive))!;
    repaired.keymodeProfiles["4"].columnSpacing = 2;
    const again = await rehydrateOwnerReplaySkinSettings(dehydrateReplaySkinSettings(repaired), archive);
    expect(again!.keymodeProfiles["4"].columnSpacing).toBe(2);
    expect(again!.keymodeProfiles["4"].assets.stage.lighting?.frames).toHaveLength(1);
  });

  it("takes nothing from what a private skin's bundle lacks", async () => {
    const bundle = await buildArchive(["mania/note1.png"], OLD_SKIN_INI.join("\n"));
    const profile = (await rehydrateOwnerReplaySkinSettings(oldPayload(), bundle, undefined, true))!.keymodeProfiles["4"];

    expect(profile.columnSpacing).toBe(0);
    expect(profile.defaultKeys).toEqual([]);
    expect(profile.defaultStage).toEqual([]);
    expect(profile.lightingScales).toEqual([]);
  });

  it("rejects unknown payload shapes", async () => {
    const archive = await buildArchive([]);
    expect(await rehydrateOwnerReplaySkinSettings(null, archive)).toBeNull();
    expect(await rehydrateOwnerReplaySkinSettings({ v: 2, settings: {} }, archive)).toBeNull();
    expect(await rehydrateOwnerReplaySkinSettings({ v: 1, settings: "nope" }, archive)).toBeNull();
  });

  it("detects embedded assets in settings", () => {
    expect(replaySkinSettingsEmbedAssets(settingsWithAssets())).toBe(true);
    expect(replaySkinSettingsEmbedAssets(normalizeReplaySkinSettings(DEFAULT_REPLAY_SKIN_SETTINGS))).toBe(false);
  });
});

describe("my replay skin memory cache", () => {
  const userId = 314159;
  const skin = { id: "sk_cache", name: "Cached skin" } as SkinSummary;
  const firstRecord = { skin, settings: { v: 1 }, updatedAt: "2026-08-02T12:00:00.000Z" };

  beforeEach(() => {
    vi.stubEnv("VITE_LIVE_BACKEND_URL", "https://live.test");
    invalidateMyReplaySkinMemory(userId);
  });

  afterEach(() => {
    invalidateMyReplaySkinMemory(userId);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function responseWith(replaySkin: unknown): Response {
    return {
      ok: true,
      json: async () => ({ replaySkin }),
    } as Response;
  }

  it("deduplicates concurrent reads and reuses the result across mounts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseWith(firstRecord));
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([
      fetchMyReplaySkinCached(userId),
      fetchMyReplaySkinCached(userId),
    ]);
    const reopened = await fetchMyReplaySkinCached(userId);

    expect(first).toEqual(firstRecord);
    expect(second).toEqual(firstRecord);
    expect(reopened).toEqual(firstRecord);
    expect(peekMyReplaySkinMemory(userId)).toEqual(firstRecord);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://live.test/api/replay-skin?userId=${userId}`,
      { credentials: "omit", cache: "no-cache" },
    );
  });

  it("uses a just-saved record when the owner opens their own replay", async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseWith(firstRecord));
    vi.stubGlobal("fetch", fetchMock);
    const savedRecord = { ...firstRecord, updatedAt: "2026-08-02T12:03:00.000Z" };

    writeMyReplaySkinMemory(userId, savedRecord);

    expect(await fetchUserReplaySkin(userId)).toEqual(savedRecord);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("distinguishes a synchronously remembered empty result from an unknown owner", async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseWith(null));
    vi.stubGlobal("fetch", fetchMock);

    expect(peekMyReplaySkinMemory(userId)).toBeUndefined();
    expect(await fetchMyReplaySkinCached(userId)).toBeNull();
    expect(peekMyReplaySkinMemory(userId)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refreshes after the memory TTL", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const nextRecord = { ...firstRecord, updatedAt: "2026-08-02T12:01:00.000Z" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(responseWith(firstRecord))
      .mockResolvedValueOnce(responseWith(nextRecord));
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchMyReplaySkinCached(userId)).toEqual(firstRecord);
    now += MY_REPLAY_SKIN_MEMORY_TTL_MS;
    const refresh = fetchMyReplaySkinCached(userId);
    expect(peekMyReplaySkinMemory(userId)).toEqual(firstRecord);
    expect(await refresh).toEqual(nextRecord);
    expect(peekMyReplaySkinMemory(userId)).toEqual(nextRecord);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache transport failures", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false } as Response);
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchMyReplaySkinCached(userId)).toBeNull();
    expect(await fetchMyReplaySkinCached(userId)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a mutation that lands while an older read is in flight", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn().mockReturnValue(new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = fetchMyReplaySkinCached(userId);
    const savedRecord = { ...firstRecord, updatedAt: "2026-08-02T12:02:00.000Z" };
    writeMyReplaySkinMemory(userId, savedRecord);
    resolveFetch(responseWith(firstRecord));

    expect(await pending).toEqual(savedRecord);
    expect(await fetchMyReplaySkinCached(userId)).toEqual(savedRecord);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("saving a community-linked preset", () => {
  it("stores the art as paths, never as pixels", () => {
    // The regression this exists for: the stored copy was derived from the
    // draft whenever the draft still had its art, so applying a skin wrote
    // every data URL into the preset store AND the settings key. Both
    // overflowed the quota and were stripped on the way in - the art was
    // gone on the next load, and the console said so on every Apply.
    const draft = settingsWithAssets();
    expect(replaySkinSettingsEmbedAssets(draft)).toBe(true);

    const { payload, assetFree } = resolveCommunityPresetSave(draft, { v: 1, settings: {} });

    expect(replaySkinSettingsEmbedAssets(assetFree)).toBe(false);
    expect(JSON.stringify(assetFree)).not.toContain("data:image/");
    // Everything that is not a pixel still survives the round trip.
    expect(assetFree.keymodeProfiles["4"].columnStart).toBe(218);
    // The payload keeps the paths that rebuild it.
    expect(JSON.stringify(payload)).toContain("mania/note1.png");
  });

  it("keeps the stored payload when the draft never got its art back", () => {
    // Dehydrating an art-free draft would overwrite a payload that has asset
    // paths with one that has none, and the preset would rebuild as flat
    // shapes forever after.
    const stored = { v: 1, settings: { style: "bars", keymodeProfiles: {} } };

    const { payload, assetFree } = resolveCommunityPresetSave(
      normalizeReplaySkinSettings({ ...DEFAULT_REPLAY_SKIN_SETTINGS, hitPosition: 137 }),
      stored,
    );

    expect(payload).toBe(stored);
    expect(assetFree.style).toBe("bars");
  });
});

describe("applied community replay skin pointer", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        clear: () => storage.clear(),
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips the pointer and clears it", () => {
    const skin = { id: "sk_9", name: "pl0x" } as SkinSummary;
    const payload = { v: 1, settings: { style: "bars" } };
    const written = writeAppliedCommunityReplaySkin({ skin, payload });
    expect(written).not.toBeNull();

    const read = readAppliedCommunityReplaySkin();
    expect(read?.skin.id).toBe("sk_9");
    expect(read?.payload).toEqual(payload);
    expect(appliedCommunityReplaySkinKey(read!)).toBe(appliedCommunityReplaySkinKey(written!));

    writeAppliedCommunityReplaySkin(null);
    expect(readAppliedCommunityReplaySkin()).toBeNull();
  });

  it("rejects malformed stored pointers", () => {
    window.localStorage.setItem("mania-hub-replay-skin-community-v1", JSON.stringify({ skin: {}, payload: {} }));
    expect(readAppliedCommunityReplaySkin()).toBeNull();
    window.localStorage.setItem("mania-hub-replay-skin-community-v1", "{nope");
    expect(readAppliedCommunityReplaySkin()).toBeNull();
  });
});

describe("private replay skins", () => {
  const ownerUserId = 4242;
  const privateSkin = {
    id: "sk_private",
    name: "Hoarded",
    ownerUserId,
    keymodes: [4],
    // What the redacted summary looks like on the wire: no file, no page.
    oskUrl: null,
    slug: null,
    previews: [],
    screenshots: [],
    visibility: "private",
  } as unknown as SkinSummary;

  beforeEach(() => {
    vi.stubEnv("VITE_LIVE_BACKEND_URL", "https://live.test");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("draws a viewer's copy from the bundle endpoint, never from an .osk", async () => {
    const zip = new JSZip();
    const bytes = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
    zip.file("mania/note1.png", bytes);
    zip.file("skin.ini", "[General]\nName: Hoarded\n[Mania]\nKeys: 4\n");
    const bundle = await zip.generateAsync({ type: "arraybuffer" });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => bundle } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const payload = dehydrateReplaySkinSettings(settingsWithAssets());
    const loaded = await loadOwnerReplaySkinCached({
      skin: privateSkin,
      settings: payload,
      updatedAt: "2026-08-03T10:00:00.000Z",
      private: true,
      bundleVersion: "abc123",
    });

    expect(loaded).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://live.test/api/replay-skin/bundle?userId=${ownerUserId}&v=abc123`,
    );
  });

  it("keeps the capability on a private .osk URL when the owner reads their own skin", () => {
    expect(skinOskFileUrl({
      id: "sk_private",
      oskUrl: "https://live.test/api/skins/file/sk_private/hoarded.osk?t=secret-token",
    })).toBe("https://live.test/api/skins/file/sk_private/hoarded.osk?t=secret-token");
    expect(skinOskFileUrl({ id: "sk_public", oskUrl: "https://cdn.test/skins/sk_public/mix.osk" }))
      .toBe("https://live.test/api/skins/file/sk_public/mix.osk");
  });
});

describe("a preset as a skin source", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses a plain preset's own settings and touches no network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const settings = await loadPresetReplaySkinSettings({
      id: "p1",
      name: "Mine",
      settings: normalizeReplaySkinSettings({ ...DEFAULT_REPLAY_SKIN_SETTINGS, hitPosition: 137 }),
      createdAt: 1,
      updatedAt: 2,
    });

    expect(settings.hitPosition).toBe(137);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a community preset's colors and layout when its .osk cannot be downloaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false } as Response));

    const settings = await loadPresetReplaySkinSettings({
      id: "p2",
      name: "pl0x",
      settings: normalizeReplaySkinSettings({ ...DEFAULT_REPLAY_SKIN_SETTINGS, hitPosition: 141 }),
      createdAt: 1,
      updatedAt: 2,
      community: {
        skin: { id: "sk_1", name: "pl0x", oskUrl: "https://cdn.test/skins/sk_1/plox.osk" } as SkinSummary,
        payload: dehydrateReplaySkinSettings(settingsWithAssets()),
      },
    });

    expect(settings.hitPosition).toBe(141);
    expect(replaySkinSettingsEmbedAssets(settings)).toBe(false);
  });
});
