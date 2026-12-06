import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { DEFAULT_REPLAY_SKIN_PROFILE, DEFAULT_REPLAY_SKIN_SETTINGS, skinJudgementAnimation, listSkinAssetFrames, pickSkinLightingFrame, getReplaySkinComboArt, getReplaySkinJudgementArt, getReplaySkinKeyAsset, getReplaySkinNoteArt, getReplaySkinStageAsset } from "./replay-skin";
import { applyTextureCap, decodeUncompressedTiff, importReplaySkinFromOsk, loadOskImageAssetByPath, openOskArchive, planTextureCap, readOskRankingArt } from "./replay-skin-import";

// Builds a minimal little-endian uncompressed TIFF the way Photoshop lays it
// out: header, pixel strip, then one IFD. Enough to cover the renamed-TIFF
// skin assets (Percy LN bodies) that the importer transcodes to PNG.
function buildTiff(options: {
  width: number;
  height: number;
  samples: 3 | 4;
  pixels: number[];
  compression?: number;
  extraSamples?: number;
}): Uint8Array {
  const { width, height, samples, pixels } = options;
  const strip = Uint8Array.from(pixels);
  const stripOffset = 8;
  const ifdOffset = stripOffset + strip.length;
  const entries: Array<[number, number, number, number]> = [
    [256, 4, 1, width],
    [257, 4, 1, height],
    [259, 3, 1, options.compression ?? 1],
    [262, 3, 1, 2],
    [273, 4, 1, stripOffset],
    [277, 3, 1, samples],
    [278, 4, 1, height],
    [279, 4, 1, strip.length],
    [284, 3, 1, 1],
  ];
  if (options.extraSamples != null) entries.push([338, 3, 1, options.extraSamples]);
  // BitsPerSample: values inline for count<=2, otherwise stored after the IFD.
  const bitsInline = samples <= 2;
  const bitsOffset = ifdOffset + 2 + (entries.length + 1) * 12 + 4;
  entries.push([258, 3, samples, bitsInline ? 8 : bitsOffset]);
  entries.sort((a, b) => a[0] - b[0]);

  const size = bitsOffset + samples * 2;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x49;
  bytes[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  bytes.set(strip, stripOffset);
  view.setUint16(ifdOffset, entries.length, true);
  entries.forEach(([tag, type, count, value], index) => {
    const at = ifdOffset + 2 + index * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
  });
  for (let i = 0; i < samples; i += 1) view.setUint16(bitsOffset + i * 2, 8, true);
  return bytes;
}

describe("decodeUncompressedTiff", () => {
  it("decodes an uncompressed RGBA strip", () => {
    const tiff = buildTiff({
      width: 2,
      height: 1,
      samples: 4,
      pixels: [255, 0, 0, 255, 0, 128, 0, 128],
    });
    const decoded = decodeUncompressedTiff(tiff);
    expect(decoded).not.toBeNull();
    expect(decoded?.width).toBe(2);
    expect(decoded?.height).toBe(1);
    expect([...decoded!.rgba]).toEqual([255, 0, 0, 255, 0, 128, 0, 128]);
  });

  it("un-premultiplies associated alpha (ExtraSamples 1, the Photoshop default)", () => {
    const tiff = buildTiff({
      width: 1,
      height: 1,
      samples: 4,
      pixels: [64, 32, 16, 128],
      extraSamples: 1,
    });
    const decoded = decodeUncompressedTiff(tiff);
    expect(decoded).not.toBeNull();
    expect([...decoded!.rgba]).toEqual([128, 64, 32, 128]);
  });

  it("expands RGB to opaque RGBA", () => {
    const tiff = buildTiff({
      width: 1,
      height: 2,
      samples: 3,
      pixels: [10, 20, 30, 40, 50, 60],
    });
    const decoded = decodeUncompressedTiff(tiff);
    expect(decoded).not.toBeNull();
    expect([...decoded!.rgba]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  });

  it("rejects compressed TIFFs and non-TIFF bytes", () => {
    const compressed = buildTiff({
      width: 1,
      height: 1,
      samples: 4,
      pixels: [1, 2, 3, 4],
      compression: 5,
    });
    expect(decodeUncompressedTiff(compressed)).toBeNull();
    expect(decodeUncompressedTiff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeNull();
  });
});

describe("oversized skin texture cap", () => {
  // A strip whose first rows carry art (the Percy cap) over a uniform run.
  function stripRgba(width: number, height: number, artRows: number): Uint8ClampedArray<ArrayBuffer> {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4;
        rgba[at] = y < artRows ? y : 0;
        rgba[at + 3] = 255;
      }
    }
    return rgba;
  }

  it("crops a Percy-style LN body strip instead of scaling it", () => {
    const width = 2;
    const height = 40000;
    const plan = planTextureCap(width, height);
    // Scaling would shrink the cap 10x, and because stable cascades bodies at
    // natural aspect the whole pattern would then repeat inside one hold.
    expect(plan).toEqual({ width: 2, height: 4096, crop: true });

    const capped = applyTextureCap({ width, height, rgba: stripRgba(width, height, 200) }, plan!);
    expect(capped.height).toBe(4096);
    // Row for row with the source, not resampled: the cap keeps its pixels.
    expect(capped.rgba[0]).toBe(0);
    expect(capped.rgba[(150 * width) * 4]).toBe(150);
    expect(capped.rgba[(300 * width) * 4]).toBe(0);
  });

  it("scales down oversized art that is not a strip", () => {
    const plan = planTextureCap(6000, 5000);
    expect(plan).toEqual({ width: 4096, height: 4096, crop: false });
  });

  it("leaves art within the cap alone", () => {
    expect(planTextureCap(4096, 4096)).toBeNull();
    expect(planTextureCap(138, 900)).toBeNull();
  });

  it("supports the lower mobile cap without changing desktop imports", () => {
    expect(planTextureCap(3000, 1800)).toBeNull();
    expect(planTextureCap(3000, 1800, 2048)).toEqual({
      width: 2048,
      height: 1800,
      crop: false,
    });
    expect(planTextureCap(138, 40000, 2048)).toEqual({
      width: 138,
      height: 2048,
      crop: true,
    });
  });
});

// 1x1 transparent PNG.
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function buildOsk(skinIni: string, imagePaths: string[], textFiles: Record<string, string> = {}): Promise<File> {
  const zip = new JSZip();
  zip.file("skin.ini", skinIni);
  const bytes = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
  for (const path of imagePaths) zip.file(path, bytes);
  for (const [path, content] of Object.entries(textFiles)) zip.file(path, content);
  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  return new File([buffer], "test-skin.osk");
}

// One mania HUD component, laid out the way lazer writes it: TopCentre anchor
// (17), position measured down from that edge, uniform scale.
function hudComponentsJson(entry: { scale?: number; y?: number; anchor?: number }): string {
  return JSON.stringify({
    Version: 1,
    DrawableInfo: {
      mania: [
        {
          Type: "osu.Game.Rulesets.Mania.Skinning.Legacy.LegacyManiaComboCounter, osu.Game.Rulesets.Mania",
          Position: { x: 0, y: entry.y ?? 0 },
          Scale: { x: entry.scale ?? 1, y: entry.scale ?? 1 },
          Anchor: entry.anchor ?? 17,
          Origin: entry.anchor ?? 17,
        },
      ],
    },
  });
}

describe("importReplaySkinFromOsk keymode synthesis", () => {
  it("reuses a caller-opened archive and leaves its decoded asset cache warm", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Warm", "[Mania]", "Keys: 4", "NoteImage0: mania/custom1"].join("\n"),
      ["mania/custom1.png"],
    );
    const archive = await openOskArchive(await file.arrayBuffer());
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4, archive });
    const cachedPromise = archive.assetCache.get("mania/custom1.png");

    expect(archive.assetCache.size).toBeGreaterThan(0);
    expect(cachedPromise).toBeDefined();
    expect(await loadOskImageAssetByPath(archive, "mania/custom1.png")).toBe(await cachedPromise);
    expect(result.settings.keymodeProfiles["4"].assets.columns[0].tap?.path).toBe("mania/custom1.png");
  });

  it("resolves references from skin.ini's folder when the archive wraps the skin in one", async () => {
    const zip = new JSZip();
    const root = "-    # Wrapped Skin/";
    zip.file(`${root}Skin.ini`, ["[General]", "Name: Wrapped", "[Mania]", "Keys: 4", "NoteImage0: 4K/1", "KeyImage0: 4K/key"].join("\n"));
    const bytes = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
    for (const path of ["4K/1.png", "4K/key.png"]) zip.file(`${root}${path}`, bytes);
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "wrapped.osk");
    const archive = await openOskArchive(await file.arrayBuffer());
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4, archive });

    const column = result.settings.keymodeProfiles["4"].assets.columns[0];
    expect(column.tap?.path).toBe(`${root}4K/1.png`);
    expect(column.receptor?.path).toBe(`${root}4K/key.png`);
    expect(await loadOskImageAssetByPath(archive, `${root}4K/1.png`)).toBeDefined();
  });

  it("reads the skin.ini nearest the top when an old copy sits in a subfolder", async () => {
    const zip = new JSZip();
    const root = "Skin/";
    const bytes = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
    // Zip order lists the stale copy first.
    zip.file(`${root}mania/old/Skin.ini`, ["[General]", "Name: Old", "[Mania]", "Keys: 4", "NoteImage0: stale"].join("\n"));
    zip.file(`${root}skin.ini`, ["[General]", "Name: Current", "[Mania]", "Keys: 4", "NoteImage0: mania/note"].join("\n"));
    zip.file(`${root}mania/note.png`, bytes);
    zip.file(`${root}mania/old/stale.png`, bytes);
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "nested.osk");
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].assets.columns[0].tap?.path).toBe(`${root}mania/note.png`);
  });

  it("synthesizes undeclared keymodes from stable's default filenames", async () => {
    const file = await buildOsk(
      ["[General]", "Name: FourOnly", "[Mania]", "Keys: 4", "NoteImage0: mania/custom1"].join("\n"),
      ["mania/custom1.png", "mania-note1.png", "mania-note2.png", "mania-noteS.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 7 });

    expect(result.summary.keymodes).toEqual([4]);
    expect(result.summary.assetKeymodes).toContain(7);
    const profile7 = result.settings.keymodeProfiles["7"];
    expect(profile7).toBeDefined();
    // Stable's 7K layout is 1,2,1,S,1,2,1: the middle lane resolves noteS.
    expect(profile7.assets.columns[3].tap?.name).toBe("mania-noteS.png");
    expect(profile7.assets.columns[0].tap?.name).toBe("mania-note1.png");
    expect(profile7.assets.columns[1].tap?.name).toBe("mania-note2.png");
    expect(profile7.assets.columns[0].receptor?.name).toBe("mania-key1.png");
    // The declared 4K block still wins its own explicit reference.
    expect(result.settings.keymodeProfiles["4"].assets.columns[0].tap?.name).toBe("custom1.png");
  });

  it("marks the keys a skin leaves to the game's defaults, per column and state", async () => {
    const file = await buildOsk(
      [
        "[General]", "Name: NotesOnly",
        "[Mania]", "Keys: 4", "NoteImage0: note", "KeyImage1: own", "KeyImage2: gone",
      ].join("\n"),
      ["note.png", "own.png"],
    );
    const profile = (await importReplaySkinFromOsk(file, { targetKeyCount: 4 })).settings.keymodeProfiles["4"];

    // Column 1 ships its idle key only; column 2 names a file that is missing,
    // which the game does not replace with the default.
    expect(profile.defaultKeys).toEqual([3, 2, 2, 3]);
    // The defaults are drawn, never stored as the skin's own art.
    expect(profile.assets.columns[0].receptor).toBeUndefined();
    expect(getReplaySkinKeyAsset(profile, 4, 0, false)?.src).toBe("/images/default-skin/mania-key1@2x.png");
    expect(getReplaySkinKeyAsset(profile, 4, 1, false)?.name).toBe("own.png");
    expect(getReplaySkinKeyAsset(profile, 4, 1, true)?.src).toBe("/images/default-skin/mania-key2D@2x.png");
    expect(getReplaySkinKeyAsset(profile, 4, 2, false)).toBeUndefined();
  });

  it("marks the stage pieces a skin leaves to the game's defaults", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Stage", "[Mania]", "Keys: 4", "NoteImage0: note", "StageHint: gone"].join("\n"),
      ["note.png", "mania-stage-left.png"],
    );
    const profile = (await importReplaySkinFromOsk(file, { targetKeyCount: 4 })).settings.keymodeProfiles["4"];

    expect(profile.defaultStage).toEqual(["right", "light", "lighting", "lightingHold"]);
    expect(profile.assets.stage.right).toBeUndefined();
    expect(getReplaySkinStageAsset(profile, "right")?.src).toBe("/images/default-skin/mania-stage-right@2x.png");
    expect(getReplaySkinStageAsset(profile, "left")?.name).toBe("mania-stage-left.png");
    expect(getReplaySkinStageAsset(profile, "hint")).toBeUndefined();
  });

  it("leaves the combo to the game's digits only under the default prefix", async () => {
    const importFonts = async (fonts: string[], files: string[]) => {
      const file = await buildOsk(
        ["[General]", "Name: Combo", "[Fonts]", ...fonts, "[Mania]", "Keys: 4", "NoteImage0: note"].join("\n"),
        ["note.png", ...files],
      );
      return (await importReplaySkinFromOsk(file, { targetKeyCount: 4 })).settings.keymodeProfiles["4"];
    };

    const none = await importFonts(["ComboOverlap: 5"], []);
    expect(none.assets.combo).toBeNull();
    expect(none.defaultCombo).toBe(5);
    expect(getReplaySkinComboArt(none)?.digits[7]?.src).toBe("/images/stable-results/score-7@2x.png");

    // A missing custom font is not replaced, and a skin's own digit wins.
    expect((await importFonts(["ComboPrefix: fancy"], [])).defaultCombo).toBeNull();
    expect(getReplaySkinComboArt(await importFonts([], ["score-7.png"]))?.digits[7]?.name).toBe("score-7.png");
    const digits = Array.from({ length: 10 }, (_, digit) => `score-${digit}.png`);
    expect((await importFonts([], digits)).defaultCombo).toBeNull();
  });

  it("fills the judgements a skin does not ship with the game's, one by one", async () => {
    const profile = (await importReplaySkinFromOsk(
      await buildOsk(["[General]", "Name: Judge", "[Mania]", "Keys: 4", "NoteImage0: note"].join("\n"), ["note.png", "mania-hit300.png"]),
      { targetKeyCount: 4 },
    )).settings.keymodeProfiles["4"];

    expect(profile.assets.judgements.hit300g).toBeUndefined();
    expect(getReplaySkinJudgementArt(profile).hit300?.name).toBe("mania-hit300.png");
    expect(getReplaySkinJudgementArt(profile).hit300g?.src).toBe("/images/stable-results/mania-hit300g-0@2x.png");
    // Nothing was imported here, so the viewer's own look stands.
    expect(getReplaySkinJudgementArt(DEFAULT_REPLAY_SKIN_PROFILE)).toEqual({});
  });

  it("takes neither the combo size nor its hold colour from the skin imported before", async () => {
    const ini = ["[General]", "Name: Plain", "[Mania]", "Keys: 4", "NoteImage0: note"];
    const before = {
      ...DEFAULT_REPLAY_SKIN_SETTINGS,
      keymodeProfiles: { 4: { ...DEFAULT_REPLAY_SKIN_PROFILE, comboScale: 0.74, comboHoldColor: "#123456" } },
    };
    const importWith = async (lines: string[]) => (await importReplaySkinFromOsk(
      await buildOsk(lines.join("\n"), ["note.png"]), { targetKeyCount: 4, baseSettings: before },
    )).settings.keymodeProfiles["4"];

    expect(await importWith(ini)).toMatchObject({ comboScale: 1, comboHoldColor: "#ffbf33" });
    expect((await importWith([...ini, "ColourHold: 0,255,255"])).comboHoldColor).toBe("#00ffff");
  });

  it("rests a judgement at 0.7 after its pop", () => {
    expect(skinJudgementAnimation(40, false).scale).toBeCloseTo(0.85);
    expect(skinJudgementAnimation(39.9, false).scale).toBeCloseTo(1, 1);
    expect(skinJudgementAnimation(120, false)).toEqual({ scale: 0.7, alpha: 1 });
    expect(skinJudgementAnimation(220, false).alpha).toBe(0);
    expect(skinJudgementAnimation(120, true).scale).toBe(1);
  });

  it("imports no column gaps when the skin sets no ColumnSpacing", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Tight", "[Mania]", "Keys: 4", "NoteImage0: note"].join("\n"),
      ["note.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].columnSpacing).toBe(0);
  });

  it("sizes hit lighting from LightingNWidth and keeps its frames", async () => {
    const frames = Array.from({ length: 9 }, (_, frame) => `lightingN-${frame}.png`);
    const ini = (version: string) => ["[General]", "Name: Glow", `Version: ${version}`, "[Mania]", "Keys: 4", "ColumnWidth: 60", "LightingNWidth: 45"].join("\n");
    const modern = (await importReplaySkinFromOsk(await buildOsk(ini("2.5"), ["mania-note1.png", ...frames]), { targetKeyCount: 4 })).settings.keymodeProfiles["4"];

    const lighting = modern.assets.stage.lighting!;
    expect(listSkinAssetFrames(lighting)).toHaveLength(9);
    // 80ms into nine frames over 170ms; a hit stays on its last frame, a hold loops.
    expect(pickSkinLightingFrame(lighting, 80, false).name).toBe("lightingN-4.png");
    expect(pickSkinLightingFrame(lighting, 500, false).name).toBe("lightingN-8.png");
    expect(pickSkinLightingFrame(lighting, 180, true).name).toBe("lightingN-0.png");
    // Columns the list does not reach are 30 wide, and light at their own width.
    expect(modern.columnWidths).toEqual([60, 30, 30, 30]);
    expect(modern.lightingScales).toEqual([1.5, 1, 1, 1]);
    expect(modern.holdLightingScales).toEqual([2, 1, 1, 1]);

    const old = (await importReplaySkinFromOsk(await buildOsk(ini("2.4"), ["mania-note1.png"]), { targetKeyCount: 4 })).settings.keymodeProfiles["4"];
    expect(old.lightingScales).toEqual([1, 1, 1, 1]);
  });

  it("marks the note art a skin leaves to the game, and keeps it off the skin", async () => {
    const profile = (await importReplaySkinFromOsk(
      await buildOsk(["[General]", "Name: Taps", "[Mania]", "Keys: 4", "NoteImage0: own", "NoteImage1H: gone"].join("\n"), ["own.png", "mania-note2L.png"]),
      { targetKeyCount: 4 },
    )).settings.keymodeProfiles["4"];

    expect(profile.defaultNotes).toEqual([6, 1, 3, 7]);
    expect(profile.assets.columns[3].tap).toBeUndefined();
    expect(getReplaySkinNoteArt(profile, 4, 0).tap?.name).toBe("own.png");
    expect(getReplaySkinNoteArt(profile, 4, 0).lnHead?.src).toBe("/images/default-skin/mania-note1H@2x.png");
    expect(getReplaySkinNoteArt(profile, 4, 1).lnHead).toBeUndefined();
    expect(getReplaySkinNoteArt(profile, 4, 2).lnBody?.name).toBe("mania-note2L.png");
  });

  it("leaves no default keys where the skin ships the default filenames", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Named", "[Mania]", "Keys: 4"].join("\n"),
      ["mania-note1.png", "mania-key1.png", "mania-key1D.png", "mania-key2.png", "mania-key2D.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].defaultKeys).toEqual([]);
  });

  it("plays the first [Mania] block when a keymode is declared twice, like stable", async () => {
    const file = await buildOsk(
      [
        "[General]", "Name: Repeated",
        "[Mania]", "Keys: 4", "HitPosition: 455", "NoteImage0: mania/notes/orb",
        "[Mania]", "Keys: 4", "HitPosition: 444",
      ].join("\n"),
      ["mania/notes/orb.png", "mania-note1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.summary.keymodes).toEqual([4]);
    expect(result.settings.keymodeProfiles["4"].assets.columns[0].tap?.name).toBe("orb.png");
    expect(result.settings.keymodeProfiles["4"].hitPosition).toBe(Math.round((480 - 455) * 1.6));
  });

  it("retries -0 judgement frames and falls through combo prefixes like the game does", async () => {
    const file = await buildOsk(
      [
        "[General]",
        "Name: LazerEdit",
        "[Fonts]",
        "ComboPrefix: c\\combo",
        "[Mania]",
        "Keys: 4",
        // Points at digits that do not exist at the root; the [Fonts] prefix
        // is what the game actually shows.
        "FontCombo: combo",
        // Only the animated -0 frame exists on disk.
        "Hit300: judge\\mania-hit300",
      ].join("\n"),
      ["c/combo-0.png", "c/combo-1.png", "judge/mania-hit300-0.png", "mania-note1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });
    const profile = result.settings.keymodeProfiles["4"];

    expect(profile.assets.judgements.hit300?.path).toBe("judge/mania-hit300-0.png");
    expect(profile.assets.combo?.digits[0]?.path).toBe("c/combo-0.png");
    expect(profile.assets.combo?.digits[1]?.path).toBe("c/combo-1.png");
  });

  it("collects animated note frames at 60 FPS, ignoring AnimationFramerate", async () => {
    const file = await buildOsk(
      [
        "[General]",
        "Name: Spinner",
        "AnimationFramerate: 10",
        "[Mania]",
        "Keys: 4",
        "NoteImage0: mania/arrows/left",
        "NoteImage0H: mania/arrows/leftLN",
        "NoteImage0L: mania/arrows/body",
        "NoteImage1: mania/arrows/up",
      ].join("\n"),
      [
        // A static copy next to the frames: the animation wins, as in game.
        "mania/arrows/left.png",
        "mania/arrows/left-0.png",
        "mania/arrows/left-1.png",
        "mania/arrows/left-2.png",
        // A gap ends the sequence.
        "mania/arrows/left-4.png",
        "mania/arrows/leftLN-0.png",
        "mania/arrows/leftLN-1.png",
        // Bodies stay on their first frame: no frames collected.
        "mania/arrows/body-0.png",
        "mania/arrows/body-1.png",
        "mania/arrows/up.png",
      ],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });
    const columns = result.settings.keymodeProfiles["4"].assets.columns;

    expect(columns[0].tap?.path).toBe("mania/arrows/left-0.png");
    expect(columns[0].tap?.frames?.map((frame) => frame.path)).toEqual(["mania/arrows/left-1.png", "mania/arrows/left-2.png"]);
    expect(columns[0].tap?.frameDurationMs).toBeCloseTo(1000 / 60);
    expect(columns[0].lnHead?.frames?.map((frame) => frame.path)).toEqual(["mania/arrows/leftLN-1.png"]);
    expect(columns[0].lnHead?.frameDurationMs).toBeCloseTo(1000 / 60);
    expect(columns[0].lnBody?.path).toBe("mania/arrows/body-0.png");
    expect(columns[0].lnBody?.frames).toBeUndefined();
    expect(columns[1].tap?.path).toBe("mania/arrows/up.png");
    expect(columns[1].tap?.frames).toBeUndefined();
  });

  it.each(["", "AnimationFramerate: -1"])("uses 60 FPS for seven-frame notes with default framerate (%s)", async (framerate) => {
    const file = await buildOsk(
      ["[General]", "Name: Spinner", framerate, "[Mania]", "Keys: 4", "NoteImage0: mania/arrows/left"].join("\n"),
      Array.from({ length: 7 }, (_, i) => `mania/arrows/left-${i}.png`),
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });
    const tap = result.settings.keymodeProfiles["4"].assets.columns[0].tap;
    expect(tap?.frames).toHaveLength(6);
    expect(tap?.frameDurationMs).toBeCloseTo(1000 / 60);
  });

  it("keeps undeclared keymodes untouched when no default-named art exists", async () => {
    const file = await buildOsk(
      ["[General]", "Name: FourOnly", "[Mania]", "Keys: 4", "NoteImage0: mania/custom1"].join("\n"),
      ["mania/custom1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 7 });

    expect(result.summary.assetKeymodes).toEqual([4]);
    expect(result.settings.keymodeProfiles["7"]).toBeUndefined();
  });
});

describe("importReplaySkinFromOsk column lines", () => {
  it("keeps the boundaries a repeated ColumnLineWidth never reaches", async () => {
    // "moj skin zielony" (and the SIGMA MEAL edit off the same ini) turns all
    // five 4K boundaries off and then leaves a stray two-entry list at the end
    // of the block. osu! rewrites only the two slots that list names, so the
    // stage stays lineless; last-wins dropped the trailing zeros and padded
    // boundaries 2-4 back to the 2-unit default, boxing in the last two lanes.
    const file = await buildOsk(
      [
        "[General]", "Name: DupeLines",
        "[Mania]", "Keys: 4",
        "ColumnWidth: 74,74,74,74",
        "ColumnLineWidth: 0,0,0,0,0",
        "//Keys",
        "ColumnLineWidth: 0,0",
      ].join("\n"),
      ["mania-note1.png", "mania-note2.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].columnLineWidths).toEqual([0, 0, 0, 0, 0]);
    expect(result.settings.keymodeProfiles["4"].columnWidths).toEqual([74, 74, 74, 74]);
  });

  it("still pads a short list with stable's 2-unit default", async () => {
    const file = await buildOsk(
      ["[General]", "Name: ShortLines", "[Mania]", "Keys: 4", "ColumnLineWidth: 0,0"].join("\n"),
      ["mania-note1.png", "mania-note2.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].columnLineWidths).toEqual([0, 0, 2, 2, 2]);
  });
});

describe("importReplaySkinFromOsk per-keymode stage positions", () => {
  it("keeps each [Mania] block's own hit, score and combo positions", async () => {
    // The Teto edit's shape: a lower hit line for 4K than for 7K. Key art is
    // padded to land on its own keymode's line, so one shared value drew the
    // 7K key deck tens of units away from where its notes are judged.
    const file = await buildOsk(
      [
        "[General]", "Name: TwoModes",
        "[Mania]", "Keys: 4", "HitPosition: 440", "ScorePosition: 185", "ComboPosition: 155",
        "[Mania]", "Keys: 7", "HitPosition: 393", "ScorePosition: 150", "ComboPosition: 300",
      ].join("\n"),
      ["mania-note1.png", "mania-note2.png", "mania-noteS.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 7 });

    const toReplay = (value: number) => Math.round((480 - value) * 1.6);
    expect(result.settings.keymodeProfiles["4"].hitPosition).toBe(toReplay(440));
    expect(result.settings.keymodeProfiles["7"].hitPosition).toBe(toReplay(393));
    expect(result.settings.keymodeProfiles["4"].scorePosition).toBe(toReplay(185));
    expect(result.settings.keymodeProfiles["7"].comboPosition).toBe(toReplay(300));
  });

  it("ignores a position outside the stage instead of pinning it to the edge", async () => {
    // The Teto edit's 7K block asks for ComboPosition 800 on a 480-unit stage.
    // Clamped, that drew the counter along the bottom edge; undeclared, the
    // keymode keeps the position the rest of the skin uses.
    const file = await buildOsk(
      [
        "[General]", "Name: OffStage",
        "[Mania]", "Keys: 4", "ComboPosition: 155",
        "[Mania]", "Keys: 7", "ComboPosition: 800",
      ].join("\n"),
      ["mania-note1.png", "mania-note2.png", "mania-noteS.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 7 });

    expect(result.settings.keymodeProfiles["7"].comboPosition).toBeNull();
    // Off the bottom of the stage is how a skin turns the counter off, so the
    // keymode is marked hidden rather than inheriting a spot.
    expect(result.settings.keymodeProfiles["7"].comboHidden).toBe(true);
    expect(result.settings.keymodeProfiles["4"].comboHidden).toBe(false);
    expect(result.settings.keymodeProfiles["4"].comboPosition).toBe(Math.round((480 - 155) * 1.6));
    // Nothing usable in the imported keymode's block, so the settings-wide
    // value stays at the viewer's default rather than borrowing 4K's.
    expect(result.settings.comboPosition).toBe(Math.round((480 - 177) * 1.6));
  });

  it("leaves a keymode the skin never positioned on the settings-wide value", async () => {
    const file = await buildOsk(
      ["[General]", "Name: FourOnly", "[Mania]", "Keys: 4", "HitPosition: 440"].join("\n"),
      ["mania-note1.png", "mania-note2.png", "mania-noteS.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 7 });

    expect(result.settings.keymodeProfiles["4"].hitPosition).toBe(Math.round((480 - 440) * 1.6));
    expect(result.settings.keymodeProfiles["7"]?.hitPosition ?? null).toBeNull();
  });
});

describe("importReplaySkinFromOsk stage flags and lazer HUD layout", () => {
  const iniLines = [
    "[General]", "Name: Deck", "[Mania]", "Keys: 4", "KeysUnderNotes: 1",
    "ComboPosition: 150", "ColourJudgementLine: 0,0,0,128",
  ];

  it("reads KeysUnderNotes and leaves the combo alone without a lazer layout file", async () => {
    const file = await buildOsk(iniLines.join("\n"), ["mania-note1.png", "mania-key1.png"]);
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].keysUnderNotes).toBe(true);
    expect(result.settings.keymodeProfiles["4"].judgementLineColor).toBe("#00000080");
    expect(result.settings.keymodeProfiles["4"].comboScale).toBe(1);
    // skin.ini ComboPosition 150 (top-down 480-space) in replay coordinates.
    expect(result.settings.comboPosition).toBe(Math.round((480 - 150) * 1.6));
  });

  it("takes the combo counter's size and spot from lazer's MainHUDComponents.json", async () => {
    const file = await buildOsk(
      iniLines.join("\n"),
      ["mania-note1.png", "mania-key1.png"],
      { "MainHUDComponents.json": hudComponentsJson({ scale: 0.74, y: 258.42 }) },
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    // Applied to every keymode: the file has no per-keymode form.
    expect(result.settings.keymodeProfiles["4"].comboScale).toBeCloseTo(0.74, 5);
    // Anchored to the top of lazer's 768-tall HUD, kept from the bottom here.
    expect(result.settings.comboPosition).toBe(Math.round(768 - 258.42));

    // A keymode whose block places no counter carries the editor's spot itself.
    const unplaced = await importReplaySkinFromOsk(await buildOsk(
      iniLines.filter((line) => !line.startsWith("ComboPosition")).join("\n"),
      ["mania-note1.png", "mania-key1.png"],
      { "MainHUDComponents.json": hudComponentsJson({ scale: 0.74, y: 258.42 }) },
    ), { targetKeyCount: 4 });
    expect(unplaced.settings.keymodeProfiles["4"].comboPosition).toBe(Math.round(768 - 258.42));
  });

  it("ignores a layout file with no mania combo counter", async () => {
    const file = await buildOsk(
      iniLines.join("\n"),
      ["mania-note1.png", "mania-key1.png"],
      { "MainHUDComponents.json": JSON.stringify({ Version: 1, DrawableInfo: { mania: [], global: [] } }) },
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].comboScale).toBe(1);
    expect(result.settings.comboPosition).toBe(Math.round((480 - 150) * 1.6));
  });

  it("survives a corrupt layout file", async () => {
    const file = await buildOsk(
      iniLines.join("\n"),
      ["mania-note1.png", "mania-key1.png"],
      { "MainHUDComponents.json": "{not json" },
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].comboScale).toBe(1);
  });
});

describe("importReplaySkinFromOsk NoteBodyStyle", () => {
  it("fans the block value out per column and lets NoteBodyStyle# override one", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Fnf", "[Mania]", "Keys: 4", "NoteBodyStyle: 0", "NoteBodyStyle2: 1"].join("\n"),
      ["mania-note1.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].noteBodyStyles).toEqual([0, 0, 1, 0]);
  });

  it("leaves the list empty when the skin never declares a style", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Fnf", "[Mania]", "Keys: 4"].join("\n"),
      ["mania-note1.png", "mania-key1.png"],
    );
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].noteBodyStyles).toEqual([]);
  });
});

describe("importReplaySkinFromOsk lazer LN bodies", () => {
  const ini = ["[General]", "Name: Percy", "[Mania]", "Keys: 4", "NoteBodyStyle: 2"].join("\n");

  it("flags every keymode when the archive carries lazer's editor files", async () => {
    const file = await buildOsk(ini, ["mania-note1.png", "mania-key1.png"], { "skininfo.json": "{}" });
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(Object.values(result.settings.keymodeProfiles).every((profile) => profile.lazerBodies)).toBe(true);
  });

  it("flags a skin.ini lazer rewrote", async () => {
    const file = await buildOsk(`// This configuration file was automatically added by osu!lazer\n${ini}`, ["mania-note1.png", "mania-key1.png"]);
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4 });

    expect(result.settings.keymodeProfiles["4"].lazerBodies).toBe(true);
  });

  it("follows a client picked by hand over the archive's own files", async () => {
    const plain = await buildOsk(ini, ["mania-note1.png", "mania-key1.png"]);
    const asLazer = await importReplaySkinFromOsk(plain, { targetKeyCount: 4, lazerBodies: true });
    expect(asLazer.settings.keymodeProfiles["4"].lazerBodies).toBe(true);

    const edited = await buildOsk(ini, ["mania-note1.png", "mania-key1.png"], { "skininfo.json": "{}" });
    const asStable = await importReplaySkinFromOsk(edited, { targetKeyCount: 4, lazerBodies: false });
    expect(asStable.settings.keymodeProfiles["4"].lazerBodies).toBe(false);
  });

  it("leaves a stable skin unflagged, even over a lazer skin's base settings", async () => {
    const lazer = await importReplaySkinFromOsk(
      await buildOsk(ini, ["mania-note1.png", "mania-key1.png"], { "skininfo.json": "{}" }),
      { targetKeyCount: 4 },
    );
    const file = await buildOsk(ini, ["mania-note1.png", "mania-key1.png"]);
    const result = await importReplaySkinFromOsk(file, { targetKeyCount: 4, baseSettings: lazer.settings });

    expect(result.settings.keymodeProfiles["4"].lazerBodies).toBe(false);
  });
});

describe("readOskRankingArt", () => {
  it("reads the ranking screen by stable's filenames and lookup order", async () => {
    const file = await buildOsk(
      ["[General]", "Name: Ranked", "Version: 2.5", "[Fonts]", "ScorePrefix: fonts/score", "ScoreOverlap: 310"].join("\n"),
      [
        "ranking-panel@2x.png",
        "ranking-A.png",
        "ranking-A-0.png",
        "mania-hit300.png",
        "mania-hit300-0.png",
        "fonts/score-0.png",
        "score-1.png",
        "pause-replay.png",
        "ranking-replay.png",
        "selection-mod-hidden.png",
        "menu-back-0.png",
        "menu-back-1.png",
        "menu-back-2.png",
        "menu-back-3.png",
        "menu-back-4.png",
      ],
    );
    const art = await readOskRankingArt(await openOskArchive(await file.arrayBuffer()), ["selection-mod-hidden"]);

    expect(art.version).toBe(2.5);
    expect(art.scoreOverlap).toBe(310);
    expect(art.images["ranking-panel"]?.path).toBe("ranking-panel@2x.png");
    expect(art.images["ranking-panel"]?.scale).toBe(2);
    // The ranking screen takes a static image over an animation's first
    // frame, judgements included.
    expect(art.images["ranking-A"]?.path).toBe("ranking-A.png");
    expect(art.images["mania-hit300"]?.path).toBe("mania-hit300.png");
    // Digits come from ScorePrefix only: a stray default-named digit is not
    // the skin's score font.
    expect(art.images["score-0"]?.path).toBe("fonts/score-0.png");
    expect(art.images["score-1"]).toBeUndefined();
    expect(art.images["pause-replay"]?.path).toBe("pause-replay.png");
    expect(art.images["ranking-replay"]?.path).toBe("ranking-replay.png");
    expect(art.images["selection-mod-hidden"]?.path).toBe("selection-mod-hidden.png");
    expect(art.images["ranking-title"]).toBeUndefined();
    // An animated back button shows the middle of its loop, not a blank start.
    expect(art.images["menu-back"]?.path).toBe("menu-back-2.png");
  });

  it("reads a skin without a Version as 1.0 and \"latest\" as the newest layout", async () => {
    const old = await buildOsk(["[General]", "Name: Old"].join("\n"), []);
    const latest = await buildOsk(["[General]", "Name: New", "Version: latest"].join("\n"), []);
    expect((await readOskRankingArt(await openOskArchive(await old.arrayBuffer()))).version).toBe(1);
    expect((await readOskRankingArt(await openOskArchive(await latest.arrayBuffer()))).version).toBeGreaterThanOrEqual(2);
  });
});
