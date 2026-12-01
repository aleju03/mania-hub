import type { SkinSummary } from "./skins";

export const REPLAY_SKIN_STORAGE_KEY = "mania-hub-replay-skin-v1";
export const REPLAY_SKIN_PRESETS_STORAGE_KEY = "mania-hub-replay-skin-presets-v1";

export type ReplaySkinStyle = "bars" | "circles" | "arrows";
export type ReplayJudgementSet =
  | "skin"
  | "set01"
  | "set02"
  | "set03"
  | "set06"
  | "set07"
  | "set08"
  | "set09"
  | "set10"
  | "set12"
  | "set14"
  | "set18"
  | "set19"
  | "set20"
  | "set23"
  | "set24"
  | "set25"
  | "set26"
  | "set27"
  | "set28"
  | "set29"
  | "set30"
  | "set31"
  | "set32"
  | "set34";
export type ReplayComboFontSet =
  | "set1"
  | "set2"
  | "set3"
  | "set4"
  | "set5"
  | "set6"
  | "set7"
  | "set8"
  | "set9"
  | "set10"
  | "set11"
  | "set12"
  | "set13"
  | "set14"
  | "set15"
  | "set16"
  | "set17"
  | "set18"
  | "set19"
  | "set20"
  | "set21"
  | "set22"
  | "set23";

export interface ReplayComboFontStyle {
  family: string;
  weight: "300" | "400" | "500" | "600" | "700" | "800" | "900";
  style?: "normal" | "italic";
}

export interface ReplaySkinImageAsset {
  name: string;
  src: string;
  path?: string;
  width?: number;
  height?: number;
  // The art's height before the importer cropped a tall strip to fit the GPU
  // (width/height describe the cropped texture). Only set on cropped strips;
  // lazer sizes a body by its full height, so the cropped one alone is wrong.
  sourceHeight?: number;
  scale?: number;
  // The rest of an animated element ("name-1", "name-2", ...); the asset
  // itself is frame 0. Only note art and hit lighting carry these: stable
  // animates taps, hold heads and hold tails from "-N" frames, keys never
  // animate, and a body's animation is press-driven, so it stays on its first
  // frame here.
  frames?: ReplaySkinImageAsset[];
  // Retained in stored/wire assets for compatibility. Mania note animations
  // always run at 60 FPS, ignoring the general skin.ini AnimationFramerate.
  frameDurationMs?: number;
}

// LegacyNotePiece.GetAnimationFromLookup does not enable applyConfigFrameRate:
// https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyNotePiece.cs
export const REPLAY_SKIN_NOTE_FRAME_DURATION_MS = 1000 / 60;

// The most frames one element keeps. Rotating-arrow skins ship 6 to 12; a
// cap bounds the textures a column can ask for.
export const REPLAY_SKIN_MAX_ANIMATION_FRAMES = 60;

// The frame an animated asset shows `elapsedMs` after its animation started
// (negative before it starts, which wraps like a running loop). A static
// asset is its own answer. Callers pass the note's own clock, since stable
// starts each note's animation when the note spawns rather than sharing one
// clock, so two notes a few rows apart sit on different frames.
export function pickSkinAnimationFrame(asset: ReplaySkinImageAsset, elapsedMs: number): ReplaySkinImageAsset {
  const frames = asset.frames;
  if (!frames || frames.length === 0) return asset;
  const count = frames.length + 1;
  // Ignore durations persisted by the old importer, which incorrectly applied
  // the general skin animation rate (or one loop per second) to mania notes.
  const duration = REPLAY_SKIN_NOTE_FRAME_DURATION_MS;
  if (!Number.isFinite(elapsedMs)) return asset;
  const index = ((Math.floor(elapsedMs / duration) % count) + count) % count;
  return index === 0 ? asset : frames[index - 1];
}

// lazer's LegacyHitExplosion and LegacyBodyPiece: the glow is full 80ms in and
// gone 120ms after, over frames of at least a 60th of a second that otherwise
// split 170ms between them.
export const SKIN_LIGHTING_FADE_IN_MS = 80;
export const SKIN_LIGHTING_FADE_OUT_MS = 120;

export function pickSkinLightingFrame(asset: ReplaySkinImageAsset, elapsedMs: number, looping: boolean): ReplaySkinImageAsset {
  const frames = listSkinAssetFrames(asset);
  const index = Math.max(0, Math.floor(elapsedMs / Math.max(1000 / 60, 170 / frames.length)));
  return frames[looping ? index % frames.length : Math.min(index, frames.length - 1)];
}

// Every image an asset draws: itself, then its animation frames.
export function listSkinAssetFrames(asset: ReplaySkinImageAsset): ReplaySkinImageAsset[] {
  return asset.frames && asset.frames.length > 0 ? [asset, ...asset.frames] : [asset];
}

export interface ReplaySkinColumnAssets {
  tap?: ReplaySkinImageAsset;
  lnHead?: ReplaySkinImageAsset;
  lnBody?: ReplaySkinImageAsset;
  lnTail?: ReplaySkinImageAsset;
  receptor?: ReplaySkinImageAsset;
  receptorPressed?: ReplaySkinImageAsset;
}

export interface ReplaySkinJudgementAssets {
  hit0?: ReplaySkinImageAsset;
  hit50?: ReplaySkinImageAsset;
  hit100?: ReplaySkinImageAsset;
  hit200?: ReplaySkinImageAsset;
  hit300?: ReplaySkinImageAsset;
  hit300g?: ReplaySkinImageAsset;
}

export interface ReplaySkinComboAssets {
  prefix: string;
  overlap: number;
  digits: Array<ReplaySkinImageAsset | null>;
  x?: ReplaySkinImageAsset;
}

// The stage furniture skin.ini declares per keymode: the frame either side of
// the columns, the deck under them, the hit-position hint, the column light
// that flashes under a pressed key, and the hit glow. Skins like RESIDENT are
// mostly this art, so a playfield drawn without it barely resembles them.
export interface ReplaySkinStageAssets {
  left?: ReplaySkinImageAsset;
  right?: ReplaySkinImageAsset;
  bottom?: ReplaySkinImageAsset;
  hint?: ReplaySkinImageAsset;
  light?: ReplaySkinImageAsset;
  // LightingN, the glow of a hit note, and LightingL, the one a held note keeps.
  lighting?: ReplaySkinImageAsset;
  lightingHold?: ReplaySkinImageAsset;
  // scorebar-bg / scorebar-colour / scorebar-marker: the HP bar art. Global
  // skin files rather than [Mania] keys, but kept per keymode with the rest of
  // the furniture so one import pass fills everything.
  scorebarBg?: ReplaySkinImageAsset;
  scorebarColour?: ReplaySkinImageAsset;
  scorebarMarker?: ReplaySkinImageAsset;
  // pause-overlay / pause-continue / pause-retry / pause-back: stable's pause
  // screen. Global files too, and a skin that ships the buttons gets its own
  // pause menu over the stage.
  pauseOverlay?: ReplaySkinImageAsset;
  pauseContinue?: ReplaySkinImageAsset;
  pauseRetry?: ReplaySkinImageAsset;
  pauseBack?: ReplaySkinImageAsset;
  // skin.ini LightingNWidth, per column, in 480-space units. Empty means the
  // key was absent and the glow keeps the art's own width.
  lightingWidths: number[];
  // skin.ini ColourLight{n} as #rrggbb, the tint for the column light.
  lightColors: string[];
}

// The stage pieces the game has default art for. It ships no default
// mania-stage-bottom.
export const REPLAY_SKIN_DEFAULT_STAGE_PIECES = ["left", "right", "hint", "light", "lighting", "lightingHold"] as const;
export type ReplaySkinDefaultStagePiece = (typeof REPLAY_SKIN_DEFAULT_STAGE_PIECES)[number];

export interface ReplaySkinKeymodeAssets {
  columns: ReplaySkinColumnAssets[];
  judgements: ReplaySkinJudgementAssets;
  combo: ReplaySkinComboAssets | null;
  stage: ReplaySkinStageAssets;
}

export interface ReplaySkinKeymodeProfile {
  tapColor: string;
  tapColors: string[];
  lnHeadColor: string;
  lnHeadColors: string[];
  columnWidth: number;
  columnSpacing: number;
  columnWidths: number[];
  columnSpacings: number[];
  // skin.ini ColumnLineWidth: keys+1 boundary line widths in 480-space units
  // (outer edges included). Empty means the key was absent, which in stable
  // falls back to 2-unit lines at every boundary.
  columnLineWidths: number[];
  // skin.ini ColourColumnLine as #rrggbb or #rrggbbaa; "" means skin default
  // (opaque white).
  columnLineColor: string;
  // skin.ini Colour{n}: the column BACKGROUND, as #rrggbb or #rrggbbaa. Kept
  // apart from the note palette on purpose - skins routinely set these black,
  // and feeding them to the flat-fallback notes made those invisible. "" means
  // the skin said nothing, so the playfield default applies.
  columnBackgrounds: string[];
  // skin.ini JudgementLine: the white line at HitPosition. Circle/arrow skins
  // almost always turn it off; stable defaults it on.
  judgementLine: boolean;
  // skin.ini ColourJudgementLine as #rrggbb or #rrggbbaa. An explicit black
  // is how circle skins commonly keep the default-on line invisible.
  judgementLineColor: string;
  // skin.ini ColumnStart: the stage's left edge in osu!pixels from the left
  // edge of the screen (853.33 units wide at 16:9). Skins centre themselves
  // with 427 - width/2; BMS-style skins sit at the left on purpose. null
  // means the key was absent, which in stable is 136 - left of centre.
  columnStart: number | null;
  // skin.ini LightPosition: where the column light's bottom edge sits, in the
  // same top-down 480-space as HitPosition. null falls back to stable's 413
  // (11 units below the default hit position, overlapping the key tops).
  lightPosition: number | null;
  // skin.ini HitPosition / ScorePosition / ComboPosition, per keymode like the
  // rest of the [Mania] block: skins routinely set a different hit line for 4K
  // and 7K (the Teto edit uses 440 and 393), and key art is padded to land on
  // its own keymode's line. Stored in the settings' 768-space, measured up
  // from the stage's bottom edge; null means the block never said, so the
  // settings-wide value stands.
  hitPosition: number | null;
  scorePosition: number | null;
  comboPosition: number | null;
  // skin.ini ComboPosition past the bottom of the stage, which is how skins
  // turn the counter off (the Teto edit's 7K block asks for 800 of 480). The
  // spot itself is meaningless, so it is kept as this flag instead of a
  // position no drawer could use.
  comboHidden: boolean;
  // skin.ini KeysUnderNotes: the key area draws below the notes instead of
  // over them. Stable defaults it off.
  keysUnderNotes: boolean;
  // Per column, which key images the skin leaves to the game: 1 idle, 2
  // pressed, 3 both. Set when the block names no KeyImage for it and the skin
  // ships no file under the default name, which is when the game shows its own
  // default keys. Empty on anything that never went through the importer.
  defaultKeys: number[];
  // The stage pieces the skin leaves to the game, by the same rule as
  // defaultKeys.
  defaultStage: ReplaySkinDefaultStagePiece[];
  // Per column, which note images the skin leaves to the game: 1 tap, 2 hold
  // head, 4 hold body, summed. The game has no default tail. Only the catalog
  // previews draw these; the viewer keeps the player's own note colours.
  defaultNotes: number[];
  // Scales the game draws LightingN / LightingL at, per column: LightingNWidth
  // (or the column's own width) over 30, or 1 on skins before version 2.5.
  // Empty on anything that never went through the importer.
  lightingScales: number[];
  holdLightingScales: number[];
  // Set to the skin's ComboOverlap when its combo digits come from the game:
  // ComboPrefix is the default "score" and the skin ships none, or not all, of
  // those digits. null otherwise.
  defaultCombo: number | null;
  // skin.ini NoteBodyStyle per column (the block-level key fanned out, the
  // NoteBodyStyle# override applied): 0 stretches one copy of the body art
  // over the hold, 1 cascades it at natural aspect from the tail end
  // (stable's default, and what Percy-style bodies are authored for), 2
  // cascades from the head end. Empty means nothing was declared anywhere,
  // which every renderer reads as all-1.
  noteBodyStyles: number[];
  // The skin carries lazer's own files, so its LN bodies are drawn lazer's
  // way: any NoteBodyStyle but 0 stretches one copy of the art to 32800 units
  // from the tail end instead of cascading it at natural aspect, and the body
  // runs half a tail cap past the end line. Lazer also ignores ColumnStart
  // and centres the stage, so renderers centre these skins. Same value in
  // every keymode.
  lazerBodies: boolean;
  // Multiplier on the combo counter's drawn size, from the lazer skin's
  // MainHUDComponents.json (LegacyManiaComboCounter Scale). 1 means the skin
  // never resized it.
  comboScale: number;
  // skin.ini ColourHold, stable's combo tint while a hold is held (its default
  // where the skin sets none). "" on anything that never went through the
  // importer. Lazer never tints it.
  comboHoldColor: string;
  noteHeightScale: number;
  assets: ReplaySkinKeymodeAssets;
}

export interface ReplaySkinSettings {
  version: 2;
  style: ReplaySkinStyle;
  tapColor: string;
  tapColors: string[];
  lnHeadColor: string;
  lnHeadColors: string[];
  lnBodyColor: string;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  percy: boolean;
  upscroll: boolean;
  columnWidth: number;
  columnSpacing: number;
  noteHeightScale: number;
  hitPosition: number;
  scorePosition: number;
  comboPosition: number;
  comboFontSet: ReplayComboFontSet;
  judgementSet: ReplayJudgementSet;
  judgementScale: number;
  judgementScales: Partial<Record<ReplayJudgementSet, number>>;
  keymodeProfiles: Record<string, ReplaySkinKeymodeProfile>;
}

// A preset backed by a published community skin. `payload` is the dehydrated
// owner-skin format (assets referenced by path inside the catalog .osk, no
// pixels), so the preset stays a few KB in localStorage; loading it re-fetches
// the archive and rehydrates. `settings` on the preset itself holds the
// asset-free normalization of that payload as an offline fallback.
export interface ReplaySkinPresetCommunityLink {
  skin: SkinSummary;
  payload: unknown;
}

export interface ReplaySkinPreset {
  id: string;
  name: string;
  settings: ReplaySkinSettings;
  createdAt: number;
  updatedAt: number;
  community?: ReplaySkinPresetCommunityLink;
}

export interface ReplaySkinSharePayload {
  type: "mania-hub-replay-settings";
  version: 1;
  name: string;
  settings: ReplaySkinSettings;
  // Set when the exported art came from a public community skin: the code
  // carries this rebuild pointer instead of megabytes of pixels, and the
  // importer recreates the same community-linked preset the exporter had.
  community?: ReplaySkinPresetCommunityLink;
}

export const REPLAY_SKIN_MAX_COLUMNS = 10;
export const REPLAY_SKIN_MIN_COLUMN_WIDTH = 20;
export const REPLAY_SKIN_MAX_COLUMN_WIDTH = 160;
export const REPLAY_SKIN_DEFAULT_COLUMN_WIDTH = 50;
export const REPLAY_SKIN_MIN_COLUMN_SPACING = 0;
export const REPLAY_SKIN_MAX_COLUMN_SPACING = 40;
export const REPLAY_SKIN_DEFAULT_COLUMN_SPACING = 0;
// Per-gap spacings come from skin.ini, which the game draws as written; the
// editor's own slider keeps the 40 limit above.
export const REPLAY_SKIN_MAX_SKIN_COLUMN_SPACING = 400;
export const REPLAY_SKIN_MIN_NOTE_HEIGHT_SCALE = 10;
export const REPLAY_SKIN_MAX_NOTE_HEIGHT_SCALE = 200;
export const REPLAY_SKIN_MIN_OUTLINE_WIDTH = 1;
export const REPLAY_SKIN_MAX_OUTLINE_WIDTH = 8;
export const REPLAY_SKIN_DEFAULT_OUTLINE_WIDTH = 2;
export const REPLAY_SKIN_DEFAULT_HIT_POSITION = 110;
export const OSU_MANIA_DEFAULT_SCORE_POSITION = 206;
export const OSU_MANIA_DEFAULT_COMBO_POSITION = 177;
// What the game uses when a [Mania] block leaves the key out (lazer's
// LegacyManiaSkinConfiguration). The two above are the viewer's own placement.
export const OSU_MANIA_UNSET_COLUMN_WIDTH = 30;
export const OSU_MANIA_UNSET_HIT_POSITION = 402;
export const OSU_MANIA_UNSET_SCORE_POSITION = 300;
export const OSU_MANIA_UNSET_COMBO_POSITION = 111;
export const REPLAY_SKIN_DEFAULT_JUDGEMENT_SCALE = 100;
export const REPLAY_SKIN_MIN_JUDGEMENT_SCALE = 50;
export const REPLAY_SKIN_MAX_JUDGEMENT_SCALE = 250;
export const OSU_MANIA_MIN_HIT_POSITION = 0;
export const OSU_MANIA_MAX_HIT_POSITION = 480;
const OSU_MANIA_COORDINATE_SCALE = 768 / 480;

export const REPLAY_COMBO_FONT_SETS: ReplayComboFontSet[] = [
  "set1",
  "set2",
  "set3",
  "set4",
  "set6",
  "set7",
  "set8",
  "set9",
  "set10",
  "set11",
  "set13",
  "set14",
  "set15",
  "set16",
  "set17",
  "set18",
  "set22",
];

export const DEFAULT_REPLAY_COMBO_FONT_SET: ReplayComboFontSet = "set1";
export const DEFAULT_REPLAY_JUDGEMENT_SET: ReplayJudgementSet = "skin";

const REPLAY_COMBO_FONT_STYLES: Record<ReplayComboFontSet, ReplayComboFontStyle> = {
  set1: { family: "Tracker Round, sans-serif", weight: "700" },
  set2: { family: "\"Fredoka One\", Fredoka, \"Baloo 2\", \"Arial Rounded MT Bold\", sans-serif", weight: "800" },
  set3: { family: "Roboto, Arial, sans-serif", weight: "700" },
  set4: { family: "Knewave, \"Comic Sans MS\", cursive", weight: "700" },
  set5: { family: "Tracker Round, sans-serif", weight: "700" },
  set6: { family: "\"DSEG7 Classic\", \"Digital-7\", \"Courier New\", monospace", weight: "700" },
  set7: { family: "\"PT Sans\", \"Source Sans 3\", sans-serif", weight: "400" },
  set8: { family: "\"Courier New\", monospace", weight: "700" },
  set9: { family: "Lato, sans-serif", weight: "600" },
  set10: { family: "\"Nimbus Sans Narrow\", \"Arial Narrow\", Arial, sans-serif", weight: "700" },
  set11: { family: "Nunito, \"Fredoka One\", Fredoka, \"Arial Rounded MT Bold\", sans-serif", weight: "800" },
  set12: { family: "Tracker Round, sans-serif", weight: "700" },
  set13: { family: "\"Roboto Condensed\", Roboto, Arial, sans-serif", weight: "300" },
  set14: { family: "GeosansLight, \"Century Gothic\", sans-serif", weight: "400" },
  set15: { family: "\"Open Sans\", \"Noto Sans\", sans-serif", weight: "800", style: "italic" },
  set16: { family: "Lato, \"DejaVu Sans Condensed\", sans-serif", weight: "700" },
  set17: { family: "\"Comic Sans MS\", \"Comic Neue\", cursive", weight: "700", style: "italic" },
  set18: { family: "Roboto, \"Helvetica Neue\", Arial, sans-serif", weight: "300" },
  set19: { family: "\"Fredoka One\", Fredoka, \"Arial Rounded MT Bold\", sans-serif", weight: "700" },
  set20: { family: "Roboto, \"Helvetica Neue\", Arial, sans-serif", weight: "300" },
  set21: { family: "\"PT Sans\", sans-serif", weight: "400" },
  set22: { family: "\"Noto Sans\", Lato, sans-serif", weight: "600" },
  set23: { family: "\"Noto Sans\", \"Open Sans\", sans-serif", weight: "600" },
};

export const REPLAY_JUDGEMENT_SETS: ReplayJudgementSet[] = [
  "set01",
  "set02",
  "set03",
  "set06",
  "set07",
  "set08",
  "set09",
  "set10",
  "set12",
  "set14",
  "set18",
  "set19",
  "set20",
  "set23",
  "set24",
  "set25",
  "set26",
  "set27",
  "set28",
  "set29",
  "set30",
  "set31",
  "set32",
  "set34",
];

const REPLAY_JUDGEMENT_SET_ASSETS: Record<Exclude<ReplayJudgementSet, "skin">, ReplaySkinJudgementAssets> = {
  set01: judgementSetAssets("01", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set02: judgementSetAssets("02", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set03: judgementSetAssets("03", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set06: judgementSetAssets("06", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set07: judgementSetAssets("07", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set08: judgementSetAssets("08", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set09: judgementSetAssets("09", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set10: judgementSetAssets("10", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set12: judgementSetAssets("12", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set14: judgementSetAssets("14", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set18: judgementSetAssets("18", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set19: judgementSetAssets("19", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set20: judgementSetAssets("20", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set23: judgementSetAssets("23", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set24: judgementSetAssets("24", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set25: judgementSetAssets("25", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set26: judgementSetAssets("26", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set27: judgementSetAssets("27", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set28: judgementSetAssets("28", ["hit0", "hit100", "hit200", "hit300", "hit50"]),
  set29: judgementSetAssets("29", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set30: judgementSetAssets("30", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set31: judgementSetAssets("31", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set32: judgementSetAssets("32", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
  set34: judgementSetAssets("34", ["hit0", "hit100", "hit200", "hit300", "hit300g", "hit50"]),
};

export const EMPTY_REPLAY_SKIN_STAGE_ASSETS: ReplaySkinStageAssets = {
  lightingWidths: [],
  lightColors: [],
};

export const EMPTY_REPLAY_SKIN_ASSETS: ReplaySkinKeymodeAssets = {
  columns: [],
  judgements: {},
  combo: null,
  stage: EMPTY_REPLAY_SKIN_STAGE_ASSETS,
};

export const DEFAULT_REPLAY_SKIN_PROFILE: ReplaySkinKeymodeProfile = {
  tapColor: "#9cf2ae",
  tapColors: [],
  lnHeadColor: "#dfffe6",
  lnHeadColors: [],
  columnWidth: REPLAY_SKIN_DEFAULT_COLUMN_WIDTH,
  columnSpacing: REPLAY_SKIN_DEFAULT_COLUMN_SPACING,
  columnWidths: [],
  columnSpacings: [],
  columnLineWidths: [],
  columnLineColor: "",
  columnBackgrounds: [],
  judgementLine: true,
  judgementLineColor: "",
  columnStart: null,
  lightPosition: null,
  hitPosition: null,
  scorePosition: null,
  comboPosition: null,
  comboHidden: false,
  keysUnderNotes: false,
  defaultKeys: [],
  defaultStage: [],
  defaultCombo: null,
  defaultNotes: [],
  lightingScales: [],
  holdLightingScales: [],
  noteBodyStyles: [],
  lazerBodies: false,
  comboScale: 1,
  comboHoldColor: "",
  noteHeightScale: REPLAY_SKIN_DEFAULT_COLUMN_WIDTH,
  assets: EMPTY_REPLAY_SKIN_ASSETS,
};

export const REPLAY_SKIN_MAX_COLUMN_LINE_WIDTH = 20;
// osu!stable draws 2-unit column lines at every boundary when a skin does not
// set ColumnLineWidth at all.
export const OSU_MANIA_DEFAULT_COLUMN_LINE_WIDTH = 2;

// One spacing per gap (keys - 1). A skin's ColumnSpacing list leaves the gaps
// it does not reach at 0, as lazer does; an empty list means the editor's
// single spacing, applied to every gap.
export function resolveColumnSpacings(
  profile: Pick<ReplaySkinKeymodeProfile, "columnSpacing" | "columnSpacings">,
  keyCount: number,
): number[] {
  const gaps = Math.max(0, Math.floor(keyCount) - 1);
  const listed = profile.columnSpacings.length > 0;
  return Array.from({ length: gaps }, (_, gap) =>
    Math.max(0, listed ? (profile.columnSpacings[gap] ?? 0) : profile.columnSpacing),
  );
}

// Column lines as lazer draws them: each column carries its left line
// (ColumnLineWidth[i]) and right line (ColumnLineWidth[i + 1]) inside its own
// edges, so two touching columns put a double-width line on their boundary
// and a ColumnSpacing gap shows one line on each side of it. The widths are
// 768-space units (column widths are 480-space), hence the 480/768.
export function skinColumnLineRects(
  lineWidth: (boundary: number) => number,
  laneXs: readonly number[],
  laneWidths: readonly number[],
  pxPer480Unit: number,
): Array<{ x: number; width: number }> {
  const rects: Array<{ x: number; width: number }> = [];
  const px = (units: number) => Math.max(1, units * pxPer480Unit * (480 / 768));
  laneWidths.forEach((laneWidth, col) => {
    const left = lineWidth(col);
    if (left > 0) rects.push({ x: laneXs[col], width: px(left) });
    const right = lineWidth(col + 1);
    if (right > 0) {
      const width = px(right);
      rects.push({ x: laneXs[col] + laneWidth - width, width });
    }
  });
  return rects;
}
// Stable's stage defaults when skin.ini stays silent: columns start 136
// osu!pixels from the screen's left edge, and the column light's bottom edge
// sits at 413 of 480.
export const OSU_MANIA_DEFAULT_COLUMN_START = 136;
export const OSU_MANIA_DEFAULT_LIGHT_POSITION = 413;
// Skin units span the screen's height 480 times over, so a 16:9 screen is
// 853.33 units wide. ColumnStart is measured across that.
export const OSU_MANIA_SCREEN_WIDTH = (480 * 16) / 9;

export const DEFAULT_REPLAY_SKIN_SETTINGS: ReplaySkinSettings = {
  version: 2,
  style: "circles",
  tapColor: DEFAULT_REPLAY_SKIN_PROFILE.tapColor,
  tapColors: [],
  lnHeadColor: DEFAULT_REPLAY_SKIN_PROFILE.lnHeadColor,
  lnHeadColors: [],
  lnBodyColor: "#8b8b93",
  outlineEnabled: false,
  outlineColor: "#ffffff",
  outlineWidth: REPLAY_SKIN_DEFAULT_OUTLINE_WIDTH,
  percy: true,
  upscroll: false,
  columnWidth: DEFAULT_REPLAY_SKIN_PROFILE.columnWidth,
  columnSpacing: DEFAULT_REPLAY_SKIN_PROFILE.columnSpacing,
  noteHeightScale: DEFAULT_REPLAY_SKIN_PROFILE.noteHeightScale,
  hitPosition: 48,
  scorePosition: osuManiaStagePositionToReplayPosition(OSU_MANIA_DEFAULT_SCORE_POSITION),
  comboPosition: osuManiaStagePositionToReplayPosition(OSU_MANIA_DEFAULT_COMBO_POSITION),
  comboFontSet: "set11",
  judgementSet: "set18",
  judgementScale: 102,
  judgementScales: {
    set09: 102,
    set10: 102,
    set08: 181,
    set12: 102,
    set06: 102,
    set18: 102,
    set02: 102,
    set26: 199,
    set30: 199,
  },
  keymodeProfiles: {
    4: {
      ...DEFAULT_REPLAY_SKIN_PROFILE,
      lnHeadColors: ["#e3a5de", "#e3a5de", "#e3a5de", "#e3a5de", "#e3a5de"],
      columnWidth: 75,
      columnSpacing: 2,
    },
  },
};

function judgementSetAssets(set: string, keys: Array<keyof ReplaySkinJudgementAssets>): ReplaySkinJudgementAssets {
  return keys.reduce<ReplaySkinJudgementAssets>((assets, key) => {
    assets[key] = {
      name: key,
      src: `/images/replay-judgements/set-${set}/${key}.webp`,
    };
    return assets;
  }, {});
}

function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const short = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (short) {
    return `#${short[1].split("").map((c) => c + c).join("").toLowerCase()}`;
  }
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

// Column lines keep their skin.ini alpha, so #rrggbbaa is allowed here on top
// of the #rrggbb the other colour fields use.
function normalizeLineColor(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(trimmed) ? trimmed : "";
}

function normalizeColumnColors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, REPLAY_SKIN_MAX_COLUMNS)
    .map((color) => normalizeHexColor(color) ?? "")
    .map((color) => color || "");
}

function normalizeColumnWidth(value: unknown, persistedVersion = 2): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_REPLAY_SKIN_PROFILE.columnWidth;
  const migrated = persistedVersion < 2 ? parsed / 2 : parsed;
  return Math.max(REPLAY_SKIN_MIN_COLUMN_WIDTH, Math.min(REPLAY_SKIN_MAX_COLUMN_WIDTH, Math.round(migrated)));
}

function normalizeColumnSpacing(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_REPLAY_SKIN_PROFILE.columnSpacing;
  return Math.max(REPLAY_SKIN_MIN_COLUMN_SPACING, Math.min(REPLAY_SKIN_MAX_COLUMN_SPACING, Math.round(parsed)));
}

function normalizeNumberList(value: unknown, min: number, max: number, limit = REPLAY_SKIN_MAX_COLUMNS): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, limit)
    .map((entry) => Math.round(Number(entry)))
    .filter((entry) => Number.isFinite(entry))
    .map((entry) => Math.max(min, Math.min(max, entry)));
}

function normalizeScaleList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, REPLAY_SKIN_MAX_COLUMNS).map((entry) => {
    const parsed = Number(entry);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(40, parsed) : 1;
  });
}

function normalizeNoteHeightScale(value: unknown, fallback = DEFAULT_REPLAY_SKIN_PROFILE.noteHeightScale): number {
  const parsed = typeof value === "number" ? value : Number(value);
  const source = Number.isFinite(parsed) ? parsed : fallback;
  return Math.max(REPLAY_SKIN_MIN_NOTE_HEIGHT_SCALE, Math.min(REPLAY_SKIN_MAX_NOTE_HEIGHT_SCALE, Math.round(source)));
}

function normalizeOutlineWidth(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  const source = Number.isFinite(parsed) ? parsed : REPLAY_SKIN_DEFAULT_OUTLINE_WIDTH;
  return Math.max(REPLAY_SKIN_MIN_OUTLINE_WIDTH, Math.min(REPLAY_SKIN_MAX_OUTLINE_WIDTH, Math.round(source)));
}

function normalizeJudgementScale(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  const source = Number.isFinite(parsed) ? parsed : REPLAY_SKIN_DEFAULT_JUDGEMENT_SCALE;
  return Math.max(REPLAY_SKIN_MIN_JUDGEMENT_SCALE, Math.min(REPLAY_SKIN_MAX_JUDGEMENT_SCALE, Math.round(source)));
}

function normalizeJudgementScales(value: unknown): Partial<Record<ReplayJudgementSet, number>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Partial<Record<ReplayJudgementSet, number>> = {};
  for (const [set, scale] of Object.entries(value)) {
    const normalizedSet = normalizeReplayJudgementSet(set);
    if (normalizedSet !== set) continue;
    const normalizedScale = normalizeJudgementScale(scale);
    if (normalizedScale !== REPLAY_SKIN_DEFAULT_JUDGEMENT_SCALE) {
      out[normalizedSet] = normalizedScale;
    }
  }
  return out;
}

function normalizeHitPosition(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return REPLAY_SKIN_DEFAULT_HIT_POSITION;
  return Math.max(0, Math.min(768, Math.round(parsed)));
}

function normalizeReplayComboFontSet(value: unknown): ReplayComboFontSet {
  return typeof value === "string" && REPLAY_COMBO_FONT_SETS.includes(value as ReplayComboFontSet)
    ? value as ReplayComboFontSet
    : DEFAULT_REPLAY_COMBO_FONT_SET;
}

function normalizeReplayJudgementSet(value: unknown): ReplayJudgementSet {
  return typeof value === "string" && (value === "skin" || REPLAY_JUDGEMENT_SETS.includes(value as ReplayJudgementSet))
    ? value as ReplayJudgementSet
    : DEFAULT_REPLAY_JUDGEMENT_SET;
}

export function getReplayComboFontStyle(value: unknown): ReplayComboFontStyle {
  return REPLAY_COMBO_FONT_STYLES[normalizeReplayComboFontSet(value)];
}

export function getReplayJudgementSetAssets(value: unknown): ReplaySkinJudgementAssets | null {
  const set = normalizeReplayJudgementSet(value);
  return set === "skin" ? null : REPLAY_JUDGEMENT_SET_ASSETS[set];
}

export function osuManiaStagePositionToReplayPosition(position: number): number {
  const normalized = Math.max(OSU_MANIA_MIN_HIT_POSITION, Math.min(OSU_MANIA_MAX_HIT_POSITION, Math.round(position)));
  return Math.round((OSU_MANIA_MAX_HIT_POSITION - normalized) * OSU_MANIA_COORDINATE_SCALE);
}

export function replayStagePositionToOsuManiaPosition(position: number): number {
  const normalized = normalizeHitPosition(position);
  return Math.round(OSU_MANIA_MAX_HIT_POSITION - (normalized / OSU_MANIA_COORDINATE_SCALE));
}

export const osuManiaHitPositionToReplayHitPosition = osuManiaStagePositionToReplayPosition;
export const replayHitPositionToOsuManiaHitPosition = replayStagePositionToOsuManiaPosition;

function normalizeImageAsset(value: unknown, allowFrames = false): ReplaySkinImageAsset | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Partial<Record<keyof ReplaySkinImageAsset, unknown>>;
  const src = typeof raw.src === "string" && raw.src.startsWith("data:image/") ? raw.src : null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 160) : null;
  if (!src || !name) return undefined;
  const width = Math.round(Number(raw.width));
  const height = Math.round(Number(raw.height));
  const sourceHeight = Math.round(Number(raw.sourceHeight));
  const scale = Number(raw.scale);
  const asset: ReplaySkinImageAsset = {
    name,
    src,
    path: typeof raw.path === "string" && raw.path.trim() ? raw.path.trim().slice(0, 320) : undefined,
    width: Number.isFinite(width) && width > 0 ? Math.min(4096, width) : undefined,
    height: Number.isFinite(height) && height > 0 ? Math.min(4096, height) : undefined,
    sourceHeight: Number.isFinite(sourceHeight) && sourceHeight > 0 ? Math.min(65536, sourceHeight) : undefined,
    scale: Number.isFinite(scale) && scale > 0 ? Math.min(4, scale) : undefined,
  };
  // Frames nest one level: a frame of a frame is nothing stable has.
  if (allowFrames && Array.isArray(raw.frames)) {
    const frames = raw.frames
      .slice(0, REPLAY_SKIN_MAX_ANIMATION_FRAMES - 1)
      .map((frame) => normalizeImageAsset(frame, false))
      .filter((frame): frame is ReplaySkinImageAsset => Boolean(frame));
    if (frames.length > 0) {
      asset.frames = frames;
      asset.frameDurationMs = REPLAY_SKIN_NOTE_FRAME_DURATION_MS;
    }
  }
  return asset;
}

function normalizeColumnAsset(value: unknown): ReplaySkinColumnAssets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Partial<Record<keyof ReplaySkinColumnAssets, unknown>>;
  const normalized: ReplaySkinColumnAssets = {};
  const tap = normalizeImageAsset(raw.tap, true);
  const lnHead = normalizeImageAsset(raw.lnHead, true);
  const lnBody = normalizeImageAsset(raw.lnBody);
  const lnTail = normalizeImageAsset(raw.lnTail, true);
  const receptor = normalizeImageAsset(raw.receptor);
  const receptorPressed = normalizeImageAsset(raw.receptorPressed);
  if (tap) normalized.tap = tap;
  if (lnHead) normalized.lnHead = lnHead;
  if (lnBody) normalized.lnBody = lnBody;
  if (lnTail) normalized.lnTail = lnTail;
  if (receptor) normalized.receptor = receptor;
  if (receptorPressed) normalized.receptorPressed = receptorPressed;
  return normalized;
}

function normalizeJudgementAssets(value: unknown): ReplaySkinJudgementAssets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Partial<Record<keyof ReplaySkinJudgementAssets, unknown>>;
  const normalized: ReplaySkinJudgementAssets = {};
  for (const key of ["hit0", "hit50", "hit100", "hit200", "hit300", "hit300g"] as const) {
    const asset = normalizeImageAsset(raw[key]);
    if (asset) normalized[key] = asset;
  }
  return normalized;
}

function normalizeComboAssets(value: unknown): ReplaySkinComboAssets | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<Record<keyof ReplaySkinComboAssets, unknown>>;
  const prefix = typeof raw.prefix === "string" && raw.prefix.trim() ? raw.prefix.trim().slice(0, 160) : "combo";
  const overlap = Math.max(-80, Math.min(80, Math.round(Number(raw.overlap) || 0)));
  const digits = Array.isArray(raw.digits)
    ? raw.digits.slice(0, 10).map((asset) => normalizeImageAsset(asset) ?? null)
    : [];
  while (digits.length < 10) digits.push(null);
  const x = normalizeImageAsset(raw.x);
  if (!digits.some(Boolean) && !x) return null;
  return { prefix, overlap, digits, x };
}

function normalizeKeymodeAssets(value: unknown): ReplaySkinKeymodeAssets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return EMPTY_REPLAY_SKIN_ASSETS;
  const raw = value as Partial<Record<keyof ReplaySkinKeymodeAssets, unknown>>;
  return {
    columns: Array.isArray(raw.columns)
      ? raw.columns.slice(0, REPLAY_SKIN_MAX_COLUMNS).map(normalizeColumnAsset)
      : [],
    judgements: normalizeJudgementAssets(raw.judgements),
    combo: normalizeComboAssets(raw.combo),
    stage: normalizeStageAssets(raw.stage),
  };
}

function normalizeStageAssets(value: unknown): ReplaySkinStageAssets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return EMPTY_REPLAY_SKIN_STAGE_ASSETS;
  const raw = value as Partial<Record<keyof ReplaySkinStageAssets, unknown>>;
  return {
    left: normalizeImageAsset(raw.left),
    right: normalizeImageAsset(raw.right),
    bottom: normalizeImageAsset(raw.bottom),
    hint: normalizeImageAsset(raw.hint),
    light: normalizeImageAsset(raw.light),
    lighting: normalizeImageAsset(raw.lighting, true),
    lightingHold: normalizeImageAsset(raw.lightingHold, true),
    scorebarBg: normalizeImageAsset(raw.scorebarBg),
    scorebarColour: normalizeImageAsset(raw.scorebarColour),
    scorebarMarker: normalizeImageAsset(raw.scorebarMarker),
    pauseOverlay: normalizeImageAsset(raw.pauseOverlay),
    pauseContinue: normalizeImageAsset(raw.pauseContinue),
    pauseRetry: normalizeImageAsset(raw.pauseRetry),
    pauseBack: normalizeImageAsset(raw.pauseBack),
    lightingWidths: normalizeNumberList(raw.lightingWidths, 1, 400, REPLAY_SKIN_MAX_COLUMNS),
    lightColors: normalizeColumnColors(raw.lightColors),
  };
}

function normalizeKeymodeProfile(value: unknown, fallback?: Partial<ReplaySkinKeymodeProfile>, persistedVersion = 2): ReplaySkinKeymodeProfile {
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<Record<keyof ReplaySkinKeymodeProfile, unknown>>
    : {};
  const columnWidth = normalizeColumnWidth(raw.columnWidth ?? fallback?.columnWidth, persistedVersion);
  const columnWidths = normalizeNumberList(raw.columnWidths, REPLAY_SKIN_MIN_COLUMN_WIDTH, REPLAY_SKIN_MAX_COLUMN_WIDTH);
  const smallestColumnWidth = columnWidths.length > 0 ? Math.min(...columnWidths) : columnWidth;
  return {
    tapColor: normalizeHexColor(raw.tapColor) ?? fallback?.tapColor ?? DEFAULT_REPLAY_SKIN_PROFILE.tapColor,
    tapColors: normalizeColumnColors(raw.tapColors),
    lnHeadColor: normalizeHexColor(raw.lnHeadColor) ?? fallback?.lnHeadColor ?? DEFAULT_REPLAY_SKIN_PROFILE.lnHeadColor,
    lnHeadColors: normalizeColumnColors(raw.lnHeadColors),
    columnWidth,
    columnSpacing: normalizeColumnSpacing(raw.columnSpacing ?? fallback?.columnSpacing),
    columnWidths,
    columnSpacings: normalizeNumberList(raw.columnSpacings, REPLAY_SKIN_MIN_COLUMN_SPACING, REPLAY_SKIN_MAX_SKIN_COLUMN_SPACING),
    columnLineWidths: normalizeNumberList(raw.columnLineWidths, 0, REPLAY_SKIN_MAX_COLUMN_LINE_WIDTH, REPLAY_SKIN_MAX_COLUMNS + 1),
    columnLineColor: normalizeLineColor(raw.columnLineColor),
    columnBackgrounds: normalizeColumnColors(raw.columnBackgrounds),
    judgementLine: typeof raw.judgementLine === "boolean" ? raw.judgementLine : true,
    judgementLineColor: normalizeLineColor(raw.judgementLineColor),
    columnStart: normalizeNullableStagePosition(raw.columnStart, 853),
    lightPosition: normalizeNullableStagePosition(raw.lightPosition, 480),
    hitPosition: normalizeNullableStagePosition(raw.hitPosition, 768),
    scorePosition: normalizeNullableStagePosition(raw.scorePosition, 768),
    comboPosition: normalizeNullableStagePosition(raw.comboPosition, 768),
    comboHidden: raw.comboHidden === true,
    keysUnderNotes: raw.keysUnderNotes === true,
    defaultKeys: normalizeNumberList(raw.defaultKeys, 0, DEFAULT_KEY_IDLE | DEFAULT_KEY_PRESSED),
    defaultStage: REPLAY_SKIN_DEFAULT_STAGE_PIECES.filter((piece) => Array.isArray(raw.defaultStage) && raw.defaultStage.includes(piece)),
    defaultNotes: normalizeNumberList(raw.defaultNotes, 0, DEFAULT_NOTE_TAP | DEFAULT_NOTE_HEAD | DEFAULT_NOTE_BODY),
    lightingScales: normalizeScaleList(raw.lightingScales),
    holdLightingScales: normalizeScaleList(raw.holdLightingScales),
    defaultCombo: typeof raw.defaultCombo === "number" && Number.isFinite(raw.defaultCombo) ? raw.defaultCombo : null,
    noteBodyStyles: normalizeNumberList(raw.noteBodyStyles, 0, 2),
    lazerBodies: raw.lazerBodies === true,
    comboScale: normalizeComboScale(raw.comboScale),
    comboHoldColor: normalizeHexColor(raw.comboHoldColor) ?? "",
    noteHeightScale: normalizeNoteHeightScale(raw.noteHeightScale ?? fallback?.noteHeightScale, smallestColumnWidth),
    assets: normalizeKeymodeAssets(raw.assets),
  };
}

// Players shrink the combo counter far more often than they grow it, so the
// range is generous downwards and capped where the digits would swallow the
// stage.
function normalizeComboScale(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_REPLAY_SKIN_PROFILE.comboScale;
  return Math.max(0.1, Math.min(4, parsed));
}

// ColumnStart / LightPosition: nullable and fractional (O2Jam FHD centres 7K
// at 313.5), where null means the skin never set the key and stable's default
// applies at draw time.
function normalizeNullableStagePosition(value: unknown, max: number): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.min(max, parsed));
}

function normalizeKeymodeProfiles(value: unknown, fallback: ReplaySkinKeymodeProfile, persistedVersion: number): Record<string, ReplaySkinKeymodeProfile> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const profiles: Record<string, ReplaySkinKeymodeProfile> = {};
  for (const [key, profile] of Object.entries(value)) {
    const keyCount = Number(key);
    if (!Number.isInteger(keyCount) || keyCount < 1 || keyCount > REPLAY_SKIN_MAX_COLUMNS) continue;
    profiles[String(keyCount)] = normalizeKeymodeProfile(profile, fallback, persistedVersion);
  }
  return profiles;
}

export function getReplaySkinProfile(settings: ReplaySkinSettings, keyCount: number): ReplaySkinKeymodeProfile {
  const normalized = normalizeReplaySkinSettings(settings);
  const fallback = normalizeKeymodeProfile({
    tapColor: normalized.tapColor,
    tapColors: normalized.tapColors,
    lnHeadColor: normalized.lnHeadColor,
    lnHeadColors: normalized.lnHeadColors,
    columnWidth: normalized.columnWidth,
    columnSpacing: normalized.columnSpacing,
    columnWidths: [],
    columnSpacings: [],
    noteHeightScale: normalized.noteHeightScale,
    assets: EMPTY_REPLAY_SKIN_ASSETS,
  });
  return normalized.keymodeProfiles[String(keyCount)] ?? fallback;
}

// Bits of ReplaySkinKeymodeProfile.defaultKeys.
export const DEFAULT_KEY_IDLE = 1;
export const DEFAULT_KEY_PRESSED = 2;
// Bits of ReplaySkinKeymodeProfile.defaultNotes.
export const DEFAULT_NOTE_TAP = 1;
export const DEFAULT_NOTE_HEAD = 2;
export const DEFAULT_NOTE_BODY = 4;

// Stable's default column layout: alternating 1/2 mirrored from the outer
// edges in, with the middle column of odd keymodes as the special "S" lane
// (mania-noteS / mania-keyS). 4K = 1,2,2,1; 7K = 1,2,1,S,1,2,1.
export function defaultManiaImageSuffix(keys: number, column: number): "1" | "2" | "S" {
  if (keys % 2 === 1 && column === Math.floor(keys / 2)) return "S";
  const mirrored = column < keys / 2 ? column : keys - 1 - column;
  return mirrored % 2 === 0 ? "1" : "2";
}

function defaultSkinAsset(name: string, width: number, height: number, scale = 2): ReplaySkinImageAsset {
  return { name: `${name}.png`, src: `/images/default-skin/${name}@2x.png`, width, height, scale };
}

// A column's note art as the game shows it, its defaults filled in.
export function getReplaySkinNoteArt(
  profile: Pick<ReplaySkinKeymodeProfile, "assets" | "defaultNotes">,
  keyCount: number,
  column: number,
): ReplaySkinColumnAssets {
  const own = profile.assets.columns[column] ?? {};
  const missing = profile.defaultNotes[column] ?? 0;
  const name = `mania-note${defaultManiaImageSuffix(keyCount, column)}`;
  return {
    ...own,
    tap: own.tap ?? (missing & DEFAULT_NOTE_TAP ? defaultSkinAsset(name, 512, 164) : undefined),
    lnHead: own.lnHead ?? (missing & DEFAULT_NOTE_HEAD ? defaultSkinAsset(`${name}H`, 512, 164) : undefined),
    lnBody: own.lnBody ?? (missing & DEFAULT_NOTE_BODY ? defaultSkinAsset(`${name}L-0`, 512, 164) : undefined),
  };
}

// Stable's mania HP bar: 0.7 of its size, this many stage units right of the
// stage (over its border). Measured on stable screenshots.
export const SKIN_HEALTH_BAR_SCALE = 0.7;
export const SKIN_HEALTH_BAR_GAP = 0.9;

// Where the fill starts inside the bar, in its native pixels. A skin with a
// scorebar-marker gets the newer layout.
export function skinHealthBarFill(marker: ReplaySkinImageAsset | undefined): { newStyle: boolean; fillX: number; fillY: number } {
  const newStyle = Boolean(marker && /^scorebar-marker/i.test(marker.name));
  return { newStyle, fillX: (newStyle ? 7.5 : 3) * 1.6, fillY: (newStyle ? 7.8 : 10) * 1.6 };
}

// The HP bar, whose three parts come from whichever skin has the background.
export const DEFAULT_SCOREBAR = {
  bg: defaultSkinAsset("scorebar-bg", 1390, 88),
  colour: defaultSkinAsset("scorebar-colour", 1290, 20),
  marker: defaultSkinAsset("scorebar-marker", 48, 48),
} as const;

function defaultKeyAsset(name: string): ReplaySkinImageAsset {
  return defaultSkinAsset(name, 100, 214);
}

// osu!'s own key images (its "classic" skin), what the game falls back to.
const DEFAULT_KEY_ASSETS = {
  "1": { idle: defaultKeyAsset("mania-key1"), pressed: defaultKeyAsset("mania-key1D") },
  "2": { idle: defaultKeyAsset("mania-key2"), pressed: defaultKeyAsset("mania-key2D") },
  S: { idle: defaultKeyAsset("mania-keyS"), pressed: defaultKeyAsset("mania-keySD") },
} as const;

// The key image a column draws: the skin's own, else the game's default where
// the skin leaves it to the game. A pressed key with neither keeps its idle
// image. The defaults are resolved at draw time and never stored with the
// skin, so nothing that reads the skin's assets takes them for its art.
export function getReplaySkinKeyAsset(
  profile: Pick<ReplaySkinKeymodeProfile, "assets" | "defaultKeys">,
  keyCount: number,
  column: number,
  pressed: boolean,
): ReplaySkinImageAsset | undefined {
  const assets = profile.assets.columns[column];
  const own = pressed ? assets?.receptorPressed : assets?.receptor;
  if (own) return own;
  if ((profile.defaultKeys[column] ?? 0) & (pressed ? DEFAULT_KEY_PRESSED : DEFAULT_KEY_IDLE)) {
    const defaults = DEFAULT_KEY_ASSETS[defaultManiaImageSuffix(keyCount, column)];
    return pressed ? defaults.pressed : defaults.idle;
  }
  return pressed ? getReplaySkinKeyAsset(profile, keyCount, column, false) : undefined;
}

// The scale lazer's LegacyHitTarget draws a hint's height at, the skin's or the
// default one. Its width is the stage's.
export const SKIN_HINT_HEIGHT_SCALE = 0.9 * 1.6025;

const DEFAULT_STAGE_ASSETS: Record<ReplaySkinDefaultStagePiece, ReplaySkinImageAsset> = {
  left: defaultSkinAsset("mania-stage-left", 14, 1536),
  right: defaultSkinAsset("mania-stage-right", 14, 1536),
  hint: defaultSkinAsset("mania-stage-hint", 420, 52),
  light: defaultSkinAsset("mania-stage-light", 100, 500),
  lighting: defaultSkinAsset("lightingN", 340, 340),
  lightingHold: defaultSkinAsset("lightingL-0", 384, 384),
};

// A stage piece as drawn: the skin's own, else the game's default where the
// skin leaves it to the game. Resolved at draw time like the keys.
export function getReplaySkinStageAsset(
  profile: Pick<ReplaySkinKeymodeProfile, "assets" | "defaultStage">,
  piece: ReplaySkinDefaultStagePiece,
): ReplaySkinImageAsset | undefined {
  return profile.assets.stage[piece] ?? (profile.defaultStage.includes(piece) ? DEFAULT_STAGE_ASSETS[piece] : undefined);
}

// The same classic-skin files the stable results screen draws.
// A judgement as lazer's LegacyManiaJudgementPiece animates it, which follows
// stable's overlapping transforms: it pops to full size for an instant, then
// rests at 0.7 until it fades.
export const SKIN_JUDGEMENT_REST_SCALE = 0.7;
export const SKIN_JUDGEMENT_DURATION_MS = 220;

export function skinJudgementAnimation(elapsedMs: number, miss: boolean): { scale: number; alpha: number } {
  const fade = Math.max(0, Math.min(1, (elapsedMs - 180) / 40));
  const alpha = Math.min(1, Math.max(0, elapsedMs) / 20) * (1 - fade * fade);
  if (miss) return { scale: 1.2 - 0.2 * Math.min(1, Math.max(0, elapsedMs) / 100), alpha };
  if (elapsedMs < 40) return { scale: 0.8 + 0.2 * (Math.max(0, elapsedMs) / 40), alpha };
  if (elapsedMs < 80) return { scale: 0.85 - 0.15 * ((elapsedMs - 40) / 40), alpha };
  return { scale: SKIN_JUDGEMENT_REST_SCALE - 0.3 * fade * fade, alpha };
}

function defaultJudgementAsset(name: string, width: number, height: number): ReplaySkinImageAsset {
  return { name: `${name}.png`, src: `/images/stable-results/${name}@2x.png`, width, height, scale: 2 };
}

const DEFAULT_JUDGEMENT_ASSETS: Required<ReplaySkinJudgementAssets> = {
  hit0: defaultJudgementAsset("mania-hit0", 362, 198),
  hit50: defaultJudgementAsset("mania-hit50", 284, 226),
  hit100: defaultJudgementAsset("mania-hit100", 364, 232),
  hit200: defaultJudgementAsset("mania-hit200", 414, 240),
  hit300: defaultJudgementAsset("mania-hit300", 452, 262),
  hit300g: defaultJudgementAsset("mania-hit300g-0", 376, 182),
};

// The judgements as the game shows them: the skin's own, and the game's default
// for each one it does not ship. A keymode no skin was imported into (it has no
// lighting scales) has none to fill.
export function getReplaySkinJudgementArt(
  profile: Pick<ReplaySkinKeymodeProfile, "assets" | "lightingScales">,
): ReplaySkinJudgementAssets {
  const own = profile.assets.judgements;
  if (profile.lightingScales.length === 0) return own;
  return {
    hit0: own.hit0 ?? DEFAULT_JUDGEMENT_ASSETS.hit0,
    hit50: own.hit50 ?? DEFAULT_JUDGEMENT_ASSETS.hit50,
    hit100: own.hit100 ?? DEFAULT_JUDGEMENT_ASSETS.hit100,
    hit200: own.hit200 ?? DEFAULT_JUDGEMENT_ASSETS.hit200,
    hit300: own.hit300 ?? DEFAULT_JUDGEMENT_ASSETS.hit300,
    hit300g: own.hit300g ?? DEFAULT_JUDGEMENT_ASSETS.hit300g,
  };
}

const DEFAULT_COMBO_DIGITS: ReplaySkinImageAsset[] = [
  [66, 92], [34, 92], [62, 90], [62, 92], [64, 92], [62, 90], [68, 92], [62, 92], [68, 92], [68, 90],
].map(([width, height], digit) => ({
  name: `score-${digit}.png`, src: `/images/stable-results/score-${digit}@2x.png`, width, height, scale: 2,
}));

// The combo digits as the game shows them: the skin's own, with the game's
// default digits where the skin leaves them to it.
export function getReplaySkinComboArt(
  profile: Pick<ReplaySkinKeymodeProfile, "assets" | "defaultCombo">,
): { overlap: number; digits: Array<ReplaySkinImageAsset | null> } | null {
  const own = profile.assets.combo;
  if (profile.defaultCombo == null) return own;
  return {
    overlap: profile.defaultCombo,
    digits: DEFAULT_COMBO_DIGITS.map((digit, index) => own?.digits[index] ?? digit),
  };
}

export type ReplaySkinStagePositionKey = "hitPosition" | "scorePosition" | "comboPosition";

// The stage position in force for a keymode: the [Mania] block's own value
// when the skin declared one, otherwise the settings-wide value the Layout
// tab edits. Every surface that places the hit line, the key area or the HUD
// has to resolve it the same way or they drift apart on a skin that sets a
// different hit position per keymode.
export function getReplaySkinStagePosition(
  profile: ReplaySkinKeymodeProfile,
  settings: ReplaySkinSettings,
  key: ReplaySkinStagePositionKey,
): number {
  return profile[key] ?? settings[key];
}

export function getReplaySkinColumnColor(
  settings: ReplaySkinSettings,
  kind: "tap" | "lnHead",
  column: number,
  keyCount = 4,
): string {
  const profile = getReplaySkinProfile(settings, keyCount);
  const colors = kind === "tap" ? profile.tapColors : profile.lnHeadColors;
  const fallback = kind === "tap" ? profile.tapColor : profile.lnHeadColor;
  return colors[column] || fallback;
}

export function normalizeReplaySkinSettings(value: unknown): ReplaySkinSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return DEFAULT_REPLAY_SKIN_SETTINGS;
  }

  const raw = value as Partial<Record<keyof ReplaySkinSettings, unknown>>;
  const persistedVersion = raw.version === 1 ? 1 : 2;
  const fallbackProfile = normalizeKeymodeProfile({
    tapColor: raw.tapColor,
    tapColors: raw.tapColors,
    lnHeadColor: raw.lnHeadColor,
    lnHeadColors: raw.lnHeadColors,
    columnWidth: raw.columnWidth,
    columnSpacing: raw.columnSpacing,
    noteHeightScale: raw.noteHeightScale,
  }, undefined, persistedVersion);
  const judgementSet = normalizeReplayJudgementSet(raw.judgementSet ?? DEFAULT_REPLAY_SKIN_SETTINGS.judgementSet);
  const judgementScale = normalizeJudgementScale(raw.judgementScale);
  const judgementScales = normalizeJudgementScales(raw.judgementScales);
  if (
    judgementScale !== REPLAY_SKIN_DEFAULT_JUDGEMENT_SCALE &&
    judgementScales[judgementSet] == null
  ) {
    judgementScales[judgementSet] = judgementScale;
  }
  return {
    version: 2,
    style: raw.style === "circles" || raw.style === "bars" || raw.style === "arrows"
      ? raw.style
      : DEFAULT_REPLAY_SKIN_SETTINGS.style,
    tapColor: fallbackProfile.tapColor,
    tapColors: fallbackProfile.tapColors,
    lnHeadColor: fallbackProfile.lnHeadColor,
    lnHeadColors: fallbackProfile.lnHeadColors,
    lnBodyColor: normalizeHexColor(raw.lnBodyColor) ?? DEFAULT_REPLAY_SKIN_SETTINGS.lnBodyColor,
    outlineEnabled: typeof raw.outlineEnabled === "boolean" ? raw.outlineEnabled : DEFAULT_REPLAY_SKIN_SETTINGS.outlineEnabled,
    outlineColor: normalizeHexColor(raw.outlineColor) ?? DEFAULT_REPLAY_SKIN_SETTINGS.outlineColor,
    outlineWidth: normalizeOutlineWidth(raw.outlineWidth),
    percy: typeof raw.percy === "boolean" ? raw.percy : DEFAULT_REPLAY_SKIN_SETTINGS.percy,
    upscroll: typeof raw.upscroll === "boolean" ? raw.upscroll : DEFAULT_REPLAY_SKIN_SETTINGS.upscroll,
    columnWidth: fallbackProfile.columnWidth,
    columnSpacing: fallbackProfile.columnSpacing,
    noteHeightScale: fallbackProfile.noteHeightScale,
    hitPosition: normalizeHitPosition(raw.hitPosition ?? DEFAULT_REPLAY_SKIN_SETTINGS.hitPosition),
    scorePosition: normalizeHitPosition(raw.scorePosition ?? DEFAULT_REPLAY_SKIN_SETTINGS.scorePosition),
    comboPosition: normalizeHitPosition(raw.comboPosition ?? DEFAULT_REPLAY_SKIN_SETTINGS.comboPosition),
    comboFontSet: normalizeReplayComboFontSet(raw.comboFontSet ?? DEFAULT_REPLAY_SKIN_SETTINGS.comboFontSet),
    judgementSet,
    judgementScale: getReplayJudgementScale({ judgementSet, judgementScales } as ReplaySkinSettings),
    judgementScales,
    keymodeProfiles: normalizeKeymodeProfiles(raw.keymodeProfiles, fallbackProfile, persistedVersion),
  };
}

export function getReplayJudgementScale(
  settings: Pick<ReplaySkinSettings, "judgementSet" | "judgementScales">,
  set: ReplayJudgementSet = settings.judgementSet,
): number {
  return settings.judgementScales[set] ?? REPLAY_SKIN_DEFAULT_JUDGEMENT_SCALE;
}

export function readReplaySkinSettings(): ReplaySkinSettings {
  if (typeof window === "undefined") return DEFAULT_REPLAY_SKIN_SETTINGS;

  try {
    const raw = window.localStorage.getItem(REPLAY_SKIN_STORAGE_KEY);
    if (!raw) return DEFAULT_REPLAY_SKIN_SETTINGS;
    return normalizeReplaySkinSettings(JSON.parse(raw));
  } catch (error) {
    console.warn("[replay] failed to read replay skin settings", error);
    return DEFAULT_REPLAY_SKIN_SETTINGS;
  }
}

export const REPLAY_SKIN_SETTINGS_CHANGE_EVENT = "mania-hub:replay-skin-settings-change";

// A skin's decoded art rides in the settings as data: URLs, several MB for a
// Percy-style body and more than the whole localStorage quota on its own. The
// callers that know they are holding a skin persist the asset-free copy plus a
// pointer that rebuilds it; the ones that do not used to hand the whole thing
// to setItem and lose the ENTIRE write to a QuotaExceededError - colors,
// layout, hit position and all - not just the art it could not fit.
//
// So this is the floor under those callers: art that will not fit is dropped
// and everything else is kept. Nothing is lost for good, because every art
// source in the editor is a skin that can be re-fetched (the catalog .osk, the
// owner-skin record), which is the same rebuild the pointer path already does.
//
// Walks the asset tree structurally rather than by a list of asset keys, so a
// new kind of asset cannot quietly slip through it.
function isDecodedArtAsset(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const src = (value as { src?: unknown }).src;
  return typeof src === "string" && src.startsWith("data:");
}

function embedsDecodedArt(value: unknown, depth = 0): boolean {
  if (depth > 6 || !value || typeof value !== "object") return false;
  if (isDecodedArtAsset(value)) return true;
  if (Array.isArray(value)) return value.some((entry) => embedsDecodedArt(entry, depth + 1));
  return Object.values(value as Record<string, unknown>).some((entry) => embedsDecodedArt(entry, depth + 1));
}

function replaySkinSettingsEmbedDecodedArt(settings: ReplaySkinSettings): boolean {
  return Object.values(settings.keymodeProfiles).some((profile) => embedsDecodedArt(profile.assets));
}

// Removes only the nodes that hold decoded pixels. Positional slots (combo
// digits) keep their place as null, and everything that is not an embedded
// image - lighting widths, light colors, a combo font's prefix and overlap -
// stays, so the stripped copy still lays the stage out the way the skin did.
function withoutDecodedArt(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => (isDecodedArtAsset(entry) ? null : withoutDecodedArt(entry)));
  }
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isDecodedArtAsset(entry)) continue;
    out[key] = withoutDecodedArt(entry);
  }
  return out;
}

function replaySkinSettingsWithoutDecodedArt(settings: ReplaySkinSettings): ReplaySkinSettings {
  const keymodeProfiles: Record<string, ReplaySkinKeymodeProfile> = {};
  for (const [key, profile] of Object.entries(settings.keymodeProfiles)) {
    keymodeProfiles[key] = embedsDecodedArt(profile.assets)
      ? { ...profile, assets: withoutDecodedArt(profile.assets) as ReplaySkinKeymodeAssets }
      : profile;
  }
  return { ...settings, keymodeProfiles };
}

// True when the value went in, so callers can tell a stored skin from one that
// has to be rebuilt from its pointer.
function setStorageItemWithoutArt<T>(
  key: string,
  value: T,
  embedsArt: (value: T) => boolean,
  stripArt: (value: T) => T,
  label: string,
): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    if (!embedsArt(value)) {
      console.warn(`[replay] failed to write ${label}`, error);
      return false;
    }
    try {
      window.localStorage.setItem(key, JSON.stringify(stripArt(value)));
      // Expected for any sizeable skin, and handled: the art rebuilds from the
      // skin pointer on the next load. Worth a line so a genuinely broken
      // write is not the only thing that ever shows up here.
      console.info(`[replay] ${label} stored without its art (too large for localStorage)`);
      return false;
    } catch (fallbackError) {
      console.warn(`[replay] failed to write ${label}`, fallbackError);
      return false;
    }
  }
}

export function writeReplaySkinSettings(settings: ReplaySkinSettings): void {
  if (typeof window === "undefined") return;

  const normalized = normalizeReplaySkinSettings(settings);
  setStorageItemWithoutArt(
    REPLAY_SKIN_STORAGE_KEY,
    normalized,
    replaySkinSettingsEmbedDecodedArt,
    replaySkinSettingsWithoutDecodedArt,
    "replay skin settings",
  );
  // Fired even when only the stripped copy landed: the listeners draw from
  // this detail, and the page that just applied the skin still holds its art
  // in memory. Dropping the event on a failed write left every other surface
  // on the page showing the previous skin until a reload.
  try {
    if (typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(REPLAY_SKIN_SETTINGS_CHANGE_EVENT, { detail: normalized }));
    }
  } catch (error) {
    console.warn("[replay] failed to announce replay skin settings", error);
  }
}

function normalizePresetName(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed.slice(0, 80) : "Untitled preset";
}

function normalizePresetCommunityLink(value: unknown): ReplaySkinPresetCommunityLink | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Partial<Record<keyof ReplaySkinPresetCommunityLink, unknown>>;
  const skin = raw.skin;
  if (!skin || typeof skin !== "object" || Array.isArray(skin)) return undefined;
  if (typeof (skin as { id?: unknown }).id !== "string" || !(skin as { id: string }).id) return undefined;
  if (raw.payload == null || typeof raw.payload !== "object") return undefined;
  return { skin: skin as SkinSummary, payload: raw.payload };
}

function normalizePreset(value: unknown): ReplaySkinPreset | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<Record<keyof ReplaySkinPreset, unknown>>;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : cryptoRandomId();
  const createdAt = Math.max(0, Math.round(Number(raw.createdAt) || Date.now()));
  const updatedAt = Math.max(createdAt, Math.round(Number(raw.updatedAt) || createdAt));
  const community = normalizePresetCommunityLink(raw.community);
  return {
    id,
    name: normalizePresetName(raw.name),
    settings: normalizeReplaySkinSettings(raw.settings),
    createdAt,
    updatedAt,
    ...(community ? { community } : {}),
  };
}

export function readReplaySkinPresets(): ReplaySkinPreset[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(REPLAY_SKIN_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizePreset)
      .filter((preset): preset is ReplaySkinPreset => preset != null)
      .slice(0, 24);
  } catch (error) {
    console.warn("[replay] failed to read replay skin presets", error);
    return [];
  }
}

export function writeReplaySkinPresets(presets: ReplaySkinPreset[]): void {
  if (typeof window === "undefined") return;

  const normalized = presets
    .map(normalizePreset)
    .filter((preset): preset is ReplaySkinPreset => preset != null)
    .slice(0, 24);
  // A community preset already stores its skin as a pointer, so the art here
  // belongs to presets saved straight off a loaded draft. One of those is
  // enough to put the whole list over quota and take the other 23 with it.
  setStorageItemWithoutArt(
    REPLAY_SKIN_PRESETS_STORAGE_KEY,
    normalized,
    (list) => list.some((preset) => replaySkinSettingsEmbedDecodedArt(preset.settings)),
    (list) => list.map((preset) => ({ ...preset, settings: replaySkinSettingsWithoutDecodedArt(preset.settings) })),
    "replay skin presets",
  );
}

export function createReplaySkinPreset(
  name: string,
  settings: ReplaySkinSettings,
  community?: ReplaySkinPresetCommunityLink,
): ReplaySkinPreset {
  const now = Date.now();
  return {
    id: cryptoRandomId(),
    name: normalizePresetName(name),
    settings: normalizeReplaySkinSettings(settings),
    createdAt: now,
    updatedAt: now,
    ...(community ? { community } : {}),
  };
}

function compactColor(value: string): string {
  return value.startsWith("#") ? value.slice(1) : value;
}

function expandColor(value: unknown): unknown {
  if (typeof value === "string" && /^[0-9a-f]{6}$/i.test(value)) return `#${value}`;
  return value;
}

function compactColorList(colors: string[]): unknown {
  const compacted = colors.map((color) => color ? compactColor(color) : "");
  return compacted.every(Boolean) ? compacted.join("") : compacted;
}

function expandColorList(value: unknown): unknown {
  if (typeof value === "string" && value.length > 0 && value.length % 6 === 0 && /^[0-9a-f]+$/i.test(value)) {
    const colors: string[] = [];
    for (let i = 0; i < value.length; i += 6) colors.push(`#${value.slice(i, i + 6)}`);
    return colors;
  }
  if (Array.isArray(value)) return value.map((entry) => entry === "" ? "" : expandColor(entry));
  return value;
}

function compactBoolean(value: boolean): number {
  return value ? 1 : 0;
}

function expandBoolean(value: unknown): unknown {
  if (value === 1) return true;
  if (value === 0) return false;
  return value;
}

function compactReplaySkinStyle(style: ReplaySkinStyle): number | ReplaySkinStyle {
  if (style === "bars") return 0;
  if (style === "circles") return 1;
  if (style === "arrows") return 2;
  return style;
}

function expandReplaySkinStyle(value: unknown): unknown {
  if (value === 0) return "bars";
  if (value === 1) return "circles";
  if (value === 2) return "arrows";
  return value;
}

function compactKeymodeProfileV3(profile: ReplaySkinKeymodeProfile): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (profile.tapColor !== DEFAULT_REPLAY_SKIN_PROFILE.tapColor) out.b = compactColor(profile.tapColor);
  if (profile.tapColors.some((color) => color)) out.c = compactColorList(profile.tapColors);
  if (profile.lnHeadColor !== DEFAULT_REPLAY_SKIN_PROFILE.lnHeadColor) out.d = compactColor(profile.lnHeadColor);
  if (profile.lnHeadColors.some((color) => color)) out.e = compactColorList(profile.lnHeadColors);
  if (profile.columnWidth !== DEFAULT_REPLAY_SKIN_PROFILE.columnWidth) out.h = profile.columnWidth;
  if (profile.columnSpacing !== DEFAULT_REPLAY_SKIN_PROFILE.columnSpacing) out.i = profile.columnSpacing;
  if (profile.columnWidths.length > 0) out.j = profile.columnWidths;
  if (profile.columnSpacings.length > 0) out.k = profile.columnSpacings;
  if (profile.columnLineWidths.length > 0) out.n = profile.columnLineWidths;
  if (profile.columnLineColor) out.o = compactColor(profile.columnLineColor);
  if (!profile.judgementLine) out.p = 0;
  if (profile.judgementLineColor) out.u = compactColor(profile.judgementLineColor);
  if (profile.hitPosition != null) out.q = profile.hitPosition;
  if (profile.scorePosition != null) out.r = profile.scorePosition;
  if (profile.comboPosition != null) out.s = profile.comboPosition;
  if (profile.comboHidden) out.t = 1;
  if (profile.noteBodyStyles.length > 0) out.w = profile.noteBodyStyles;
  if (profile.lazerBodies) out.v = 1;
  if (profile.defaultKeys.some(Boolean)) out.x = profile.defaultKeys;
  if (profile.defaultStage.length > 0) out.y = profile.defaultStage;
  if (profile.noteHeightScale !== DEFAULT_REPLAY_SKIN_PROFILE.noteHeightScale) out.l = profile.noteHeightScale;
  const hasAssets = profile.assets.columns.length > 0
    || profile.assets.combo !== null
    || Object.keys(profile.assets.judgements).length > 0;
  if (hasAssets) out.m = profile.assets;
  return Object.keys(out).length > 0 ? out : null;
}

function expandKeymodeProfileV3(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  return {
    tapColor: expandColor(raw.b),
    tapColors: expandColorList(raw.c),
    lnHeadColor: expandColor(raw.d),
    lnHeadColors: expandColorList(raw.e),
    columnWidth: raw.h,
    columnSpacing: raw.i,
    columnWidths: raw.j,
    columnSpacings: raw.k,
    columnLineWidths: raw.n,
    columnLineColor: expandLineColor(raw.o),
    judgementLine: expandBoolean(raw.p),
    judgementLineColor: expandLineColor(raw.u),
    hitPosition: raw.q,
    scorePosition: raw.r,
    comboPosition: raw.s,
    comboHidden: raw.t === 1,
    noteBodyStyles: raw.w,
    lazerBodies: raw.v === 1,
    defaultKeys: raw.x,
    defaultStage: raw.y,
    noteHeightScale: raw.l,
    assets: raw.m,
  };
}

function expandLineColor(value: unknown): unknown {
  if (typeof value === "string" && /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) return `#${value}`;
  return value;
}

function compactReplaySkinSettingsV3(settings: ReplaySkinSettings): Record<string, unknown> {
  const def = DEFAULT_REPLAY_SKIN_SETTINGS;
  const out: Record<string, unknown> = {};
  if (settings.style !== def.style) out.a = compactReplaySkinStyle(settings.style);
  if (settings.tapColor !== def.tapColor) out.b = compactColor(settings.tapColor);
  if (settings.tapColors.some((color) => color)) out.c = compactColorList(settings.tapColors);
  if (settings.lnHeadColor !== def.lnHeadColor) out.d = compactColor(settings.lnHeadColor);
  if (settings.lnHeadColors.some((color) => color)) out.e = compactColorList(settings.lnHeadColors);
  if (settings.lnBodyColor !== def.lnBodyColor) out.f = compactColor(settings.lnBodyColor);
  if (settings.outlineEnabled !== def.outlineEnabled) out.g = compactBoolean(settings.outlineEnabled);
  if (settings.outlineColor !== def.outlineColor) out.h = compactColor(settings.outlineColor);
  if (settings.outlineWidth !== def.outlineWidth) out.i = settings.outlineWidth;
  if (settings.percy !== def.percy) out.j = compactBoolean(settings.percy);
  if (settings.upscroll !== def.upscroll) out.k = compactBoolean(settings.upscroll);
  if (settings.columnWidth !== def.columnWidth) out.m = settings.columnWidth;
  if (settings.hitPosition !== def.hitPosition) out.n = settings.hitPosition;
  if (settings.scorePosition !== def.scorePosition) out.o = settings.scorePosition;
  if (settings.comboPosition !== def.comboPosition) out.p = settings.comboPosition;
  if (settings.comboFontSet !== def.comboFontSet) out.t = settings.comboFontSet;
  if (settings.judgementSet !== def.judgementSet) out.u = settings.judgementSet;
  if (Object.keys(settings.judgementScales).length > 0) out.w = settings.judgementScales;
  const profiles: Record<string, unknown> = {};
  for (const [key, profile] of Object.entries(settings.keymodeProfiles)) {
    const compact = compactKeymodeProfileV3(profile);
    if (compact) profiles[key] = compact;
  }
  if (Object.keys(profiles).length > 0) out.q = profiles;
  if (settings.columnSpacing !== def.columnSpacing) out.r = settings.columnSpacing;
  if (settings.noteHeightScale !== def.noteHeightScale) out.s = settings.noteHeightScale;
  return out;
}

function expandReplaySkinSettingsV3(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const profiles: Record<string, unknown> = {};
  if (raw.q && typeof raw.q === "object" && !Array.isArray(raw.q)) {
    for (const [key, profile] of Object.entries(raw.q)) {
      profiles[key] = expandKeymodeProfileV3(profile);
    }
  }
  return {
    style: expandReplaySkinStyle(raw.a),
    tapColor: expandColor(raw.b),
    tapColors: expandColorList(raw.c),
    lnHeadColor: expandColor(raw.d),
    lnHeadColors: expandColorList(raw.e),
    lnBodyColor: expandColor(raw.f),
    outlineEnabled: expandBoolean(raw.g),
    outlineColor: expandColor(raw.h),
    outlineWidth: raw.i,
    percy: expandBoolean(raw.j),
    upscroll: expandBoolean(raw.k),
    columnWidth: raw.m,
    columnSpacing: raw.r,
    noteHeightScale: raw.s,
    hitPosition: raw.n,
    scorePosition: raw.o,
    comboPosition: raw.p,
    comboFontSet: raw.t,
    judgementSet: raw.u,
    judgementScale: raw.v,
    judgementScales: raw.w,
    keymodeProfiles: profiles,
  };
}

export function createReplaySkinShareKey(
  name: string,
  settings: ReplaySkinSettings,
  community?: ReplaySkinPresetCommunityLink | null,
): string {
  const normalized = normalizeReplaySkinSettings(settings);
  const payload: unknown[] = [
    normalizePresetName(name),
    compactReplaySkinSettingsV3(normalized),
  ];
  // Only public skins ride along: a private summary's URLs carry the owner's
  // capability token, and a share code exists to be pasted around.
  if (community && community.skin.visibility === "public") payload.push(community);
  return `mhreplay3.${encodeBase64Url(JSON.stringify(payload))}`;
}

export function parseReplaySkinShareKey(key: string): ReplaySkinSharePayload | null {
  const trimmed = key.trim();
  if (trimmed.startsWith("mhreplay3.")) {
    try {
      const parsed = JSON.parse(decodeBase64Url(trimmed.slice("mhreplay3.".length)));
      if (!Array.isArray(parsed)) return null;
      // The pointer in a pasted code is untrusted: a summary that does not
      // say it is public (forged, or minted before the field) is dropped, and
      // downloads go through the backend's /api/skins/file/<id> route either
      // way, so a crafted oskUrl cannot point the importer anywhere else.
      const community = normalizePresetCommunityLink(parsed[2]);
      return {
        type: "mania-hub-replay-settings",
        version: 1,
        name: normalizePresetName(parsed[0]),
        settings: normalizeReplaySkinSettings(expandReplaySkinSettingsV3(parsed[1])),
        ...(community && community.skin.visibility === "public" ? { community } : {}),
      };
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("mhreplay2.")) {
    try {
      const parsed = JSON.parse(decodeBase64Url(trimmed.slice("mhreplay2.".length)));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const raw = parsed as { n?: unknown; s?: unknown };
      return {
        type: "mania-hub-replay-settings",
        version: 1,
        name: normalizePresetName(raw.n),
        settings: normalizeReplaySkinSettings(raw.s ?? {}),
      };
    } catch {
      return null;
    }
  }
  const legacy = trimmed.startsWith("mhreplay1.")
    ? trimmed.slice("mhreplay1.".length)
    : trimmed;
  try {
    const parsed = JSON.parse(decodeBase64Url(legacy));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const payload = parsed as Partial<ReplaySkinSharePayload>;
    if (payload.type !== "mania-hub-replay-settings") return null;
    return {
      type: "mania-hub-replay-settings",
      version: 1,
      name: normalizePresetName(payload.name),
      settings: normalizeReplaySkinSettings(payload.settings),
    };
  } catch {
    return null;
  }
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function cryptoRandomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
