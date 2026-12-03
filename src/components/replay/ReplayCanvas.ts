import { Application, Assets, CanvasRenderer, Container, FillGradient, Graphics, GraphicsPath, Matrix, Rectangle, Sprite, Text, Texture, WebGLRenderer } from "pixi.js";
import type { ReplayFrame, ReplayLifeBarFrame } from "../../lib/types";
import type { ManiaNote, ManiaScrollVelocity, ManiaTimingPoint } from "../../lib/beatmap-parser";
import type { Judgment, ManiaReplayHitWindows, ManiaReplayRuleset, ReplayJudgementEvent, ReplayNoteState } from "#replay-judge/mania-replay-judgement";
import { applyManiaReplayModsToNotes, buildReplaySegments, calculateReplayAccuracy, getManiaReplayHitWindows, getManiaReplayRuleset, simulateManiaReplayJudgements } from "#replay-judge/mania-replay-judgement";
import type { EtternaMine, EtternaRecordedResult } from "#replay-judge/etterna-judgement";
import { ETTERNA_JUDGMENT_COLORS, ETTERNA_JUDGMENT_NAMES, type ReplayEtternaStats } from "../../lib/etterna-results";
import { ETTERNA_MISS_WINDOW_MS, WIFE3_HOLD_DROP_WEIGHT, WIFE3_MAX_POINTS, WIFE3_MINE_WEIGHT, WIFE3_MISS_WEIGHT, etternaJudge, etternaJudgeScale, etternaWindowsMs, simulateEtternaJudgements, wife3Points } from "#replay-judge/etterna-judgement";
import { calculateManiaPp, getManiaPpModMultiplier } from "../../lib/mania-pp";
import { createManiaScoreSimulator, formatLazerScore, formatStableScore, getScoreScaleToReal } from "../../lib/mania-score-simulation";
import type { ManiaScoreSimulator } from "../../lib/mania-score-simulation";
import { calculateManiaStarRatingTimeline } from "../../lib/mania-star-rating";
import { buildReplayPeakKps, replayPeakKpsAt } from "../../lib/replay-kps";
import { REPLAY_HOLD_TIME_BINS, REPLAY_HOLD_TIME_MAX_MS, ReplayHoldTimeHistogram, buildReplayHoldTimes } from "../../lib/replay-hold-times";
import {
  REPLAY_HIT_OFFSET_BINS,
  REPLAY_HIT_OFFSET_TIMELINE_COLUMNS,
  REPLAY_HIT_OFFSET_TIMELINE_ROWS,
  ReplayHitOffsetHistogram,
  buildReplayHitOffsetDots,
  buildReplayHitOffsets,
  countReplayHitOffsetDotsAt,
  type ReplayHitOffsetDots,
  type ReplayHitOffsets,
} from "../../lib/replay-hit-offsets";
import { buildReplayNoteBlockEndTimes, REPLAY_NOTE_BLOCK_SIZE } from "../../lib/replay-note-culling";
import { ensureReplayFontStyle } from "../../lib/replay-fonts";
import { withTimeout } from "../../lib/promise-timeout";
import type { ManiaStarRatingTimelinePoint } from "../../lib/mania-star-rating";
import { getReplayHandForColumn } from "../../lib/replay-hand-stats";
import { DEFAULT_REPLAY_MISS_THUMB_HAND, DEFAULT_REPLAY_OVERLAY_SETTINGS, REPLAY_OVERLAY_ANCHORED_COORD, REPLAY_OVERLAY_MAX_SCALE, REPLAY_OVERLAY_MIN_SCALE, getReplayOverlayMinX, getReplayOverlayMinY, getReplayOverlayPlacement, isReplayStageArtOverlay, updateReplayOverlayPlacement, normalizeReplayColumnStatMetric, normalizeReplayColumnStatStyle, normalizeReplayHandAccuracyStyle, normalizeReplayHitErrorStyle, normalizeReplayJudgementLayout, measureReplayCustomMedia, normalizeReplayCustomMedia, normalizeReplayMapInfoOptions, normalizeReplayMissStyle, getReplayOverlayStackIndex, hasReplayCustomMediaSource, isReplayOverlayStackable, REPLAY_OVERLAY_IDS, normalizeReplayMissThumbHand, normalizeReplayOverlaySettings } from "../../lib/replay-overlays";
import type { ReplayOverlayId, ReplayOverlayPlacement, ReplayOverlayReference, ReplayOverlaySettings, ReplayOverlaySizeReference, ReplayThumbHand } from "../../lib/replay-overlays";
import { replayOverlayCenteredY, replayOverlayLayoutScale, replayOverlayRegion, replayOverlayX } from "../../lib/replay-overlay-layout";
import { buildReplayMasterTimeline, drawReplayMasterTimeline } from "../../lib/replay-master-overlay";
import type { ReplayMasterTimeline } from "../../lib/replay-master-overlay";
import { DEFAULT_REPLAY_SCROLL_SPEED } from "../../lib/replay-scroll-speed";
import { DEFAULT_REPLAY_COMBO_FONT_SET, DEFAULT_REPLAY_JUDGEMENT_SET, DEFAULT_REPLAY_SKIN_SETTINGS, OSU_MANIA_DEFAULT_LIGHT_POSITION, OSU_MANIA_SCREEN_WIDTH, REPLAY_SKIN_DEFAULT_HIT_POSITION, REPLAY_SKIN_DEFAULT_STAGE_PIECES, SKIN_HEALTH_BAR_GAP, SKIN_HEALTH_BAR_SCALE, SKIN_HINT_HEIGHT_SCALE, SKIN_JUDGEMENT_DURATION_MS, SKIN_LIGHTING_FADE_IN_MS, SKIN_LIGHTING_FADE_OUT_MS, getReplayComboFontStyle, getReplayJudgementScale, getReplayJudgementSetAssets, getReplaySkinJudgementArt, getReplaySkinKeyAsset, getReplaySkinProfile, getReplaySkinStageAsset, getReplaySkinStagePosition, listSkinAssetFrames, normalizeReplaySkinSettings, pickSkinAnimationFrame, pickSkinLightingFrame, resolveColumnSpacings, skinColumnLineRects, skinHealthBarFill, skinJudgementAnimation } from "../../lib/replay-skin";
import type { ReplayComboFontStyle, ReplaySkinColumnAssets, ReplaySkinImageAsset, ReplaySkinKeymodeProfile, ReplaySkinSettings, ReplaySkinStagePositionKey, ReplaySkinJudgementAssets } from "../../lib/replay-skin";
import type { ReplayHitEvent, ReplayLiveStats, ReplayViewportSnapshot } from "../../lib/replay-types";
import type { ReplayHitCounts } from "../../lib/replay-validation";
import { buildStableReplayComboEvents, resolveReplayJudgementEvents } from "../../lib/replay-validation";
import type { HitsoundAnchor, ReplayHitsoundTrigger } from "../../lib/replay-hitsounds";
import type { ReplayHitsoundSchedule, ReplayHitsoundSchedulePress } from "../../lib/replay-types";
import { buildComboBreakSoundTimes, buildHitsoundAnchorsByColumn, selectHitsoundAnchor } from "../../lib/replay-hitsounds";
import { MANIA_FLASHLIGHT_DIM_ALPHA, dampManiaHiddenCoverageReference, getManiaFlashlightBand, getManiaHiddenAlphaAtY, getManiaHiddenCoverageReference, getManiaHiddenCoverageReferencePx, getManiaHiddenFadePx } from "../../lib/replay-visibility-mods";
import { opaqueStoryboardSpriteCoversRect, type StoryboardRect } from "../../lib/storyboard/occlusion";
import { StoryboardActiveSet, createStoryboardSpriteState, evaluateStoryboardSprite } from "../../lib/storyboard/timeline";
import { SB_LAYER_COUNT, SB_LAYER_FAIL, SB_LAYER_OVERLAY, STORYBOARD_HEIGHT, STORYBOARD_WIDTH } from "../../lib/storyboard/types";
import type { CompiledStoryboardSprite, ReplayStoryboardData } from "../../lib/storyboard/types";
import { peekStoryboardTexture, releaseStoryboardTexture, retainStoryboardTexture } from "./replay-storyboard-textures";
import { formatPixiRendererType } from "./renderer-debug";
import { MOD_BADGE_FILE_NAMES, MOD_BADGE_TYPE_COLORS } from "../ui/ModBadge";
import { LazerReplayLeaderboard } from "./LazerReplayLeaderboard";
import { getReplayInfoFlagUrl, ReplayInfoOverlays } from "./ReplayInfoOverlays";
import { EMPTY_REPLAY_INFO, type ReplayInfoData, type ReplayMapInfoLive } from "../../lib/replay-info-overlay";
import { ReplayCustomMediaLayer } from "./ReplayCustomMediaLayer";
import { ReplayCustomMediaExportSource } from "./ReplayCustomMediaExport";
import { sampleReplayAudioWave, type ReplayAudioWave } from "../../lib/replay-audio-wave";
import { LAZER_LEADERBOARD } from "../../lib/replay-leaderboard";
import type { ReplayLeaderboardEntry, ReplayLeaderboardOptions } from "../../lib/replay-leaderboard";
export type { ReplayLeaderboardEntry } from "../../lib/replay-leaderboard";

type ReplaySegment = {
  start: number;
  end: number;
};

type ReplayLeaderboardRowKind = "other" | "target" | "player";

// Unmodified legacy osu! textures; attribution and licence: /licenses/osu-scoreboard.txt.
const LEADERBOARD_EXPLOSION_ASSETS: ReplaySkinImageAsset[] = [1, 2].map((part) => ({
  name: `scoreboard-explosion-${part}`,
  src: `/images/replay/leaderboard/scoreboard-explosion-${part}@2x.png`,
}));
// Measured against isolated overtakes in the 30 fps stable reference clip:
// the streak expands first, then disappears before the upright glow.
// Pointer this close to the stage bottom edge is past any overlay it was
// reaching for, so the bottom chrome may reveal there (CSS px).
const OVERLAY_APPROACH_EDGE_PX = 12;
const OVERLAY_TOUCH_TARGET_PX = 44;
// A finger picks an overlay up by dragging it past the slop. One that is easy
// to grab by accident (canDragOverlayAtOnce) needs the finger to rest on it
// this long first, and moving past the slop before then leaves it in place.
const OVERLAY_TOUCH_HOLD_MS = 300;
const OVERLAY_TOUCH_HOLD_SLOP_PX = 10;
// Thinner than this on screen (the health bar), a finger only reaches
// an overlay through the padding around it.
const OVERLAY_TOUCH_DRAG_MIN_PX = 16;
// Set on the stage canvas so a held finger never starts an iOS text
// selection or callout.
const CANVAS_NO_SELECT_STYLES = ["user-select", "-webkit-user-select", "-webkit-touch-callout"];
// Arrow keys nudge the selected overlays one CSS px at a time, Shift ten, the
// way every editor with a drag-and-drop canvas does it.
const OVERLAY_NUDGE_PX = 1;
const OVERLAY_NUDGE_FAST_PX = 10;
const OVERLAY_NUDGE_KEYS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
// The nav keeps its settings drawer mounted and off-screen, so an
// aria-modal node in the DOM is not proof a dialog is open; only one that is
// not aria-hidden owns the keyboard.
function isModalOpen(): boolean {
  if (typeof document === "undefined") return false;
  const modals = document.querySelectorAll('[aria-modal="true"], dialog[open]');
  for (const modal of modals) {
    if (modal.getAttribute("aria-hidden") !== "true") return true;
  }
  return false;
}

const LEADERBOARD_EXPLOSION_DURATION_MS = 700;
const LEADERBOARD_STREAK_EXPAND_MS = 200;
const LEADERBOARD_STREAK_FADE_MS = 400;
const LEADERBOARD_GLOW_EXPAND_MS = 500;
// The scoreboard uses a separate bitmap font, not the HUD/combo typeface.
// Keep the original @2x canvas sizes, including the comma's descender.
const LEADERBOARD_SCORE_GLYPHS: Record<string, ReplaySkinImageAsset> = Object.fromEntries(
  Array.from("0123456789,x", (char, index) => {
    const name = `scoreentry-${char === "," ? "comma" : char}`;
    return [char, {
      name,
      src: `/images/replay/leaderboard/${name}@2x.png`,
      width: [24, 23, 21, 21, 23, 21, 22, 21, 22, 22, 12, 22][index],
      height: char === "," ? 31 : 28,
      scale: 2,
    }];
  }),
);
const LEADERBOARD_SCORE_GLYPH_OVERLAP = 4; // Two pixels at the original SD size.

const COLUMN_COLORS: Record<number, string[]> = {
  1: ["#fff"],
  2: ["#5a8fff", "#5a8fff"],
  3: ["#5a8fff", "#fff", "#5a8fff"],
  4: ["#fff", "#5a8fff", "#5a8fff", "#fff"],
  5: ["#5a8fff", "#de31ae", "#fff", "#de31ae", "#5a8fff"],
  6: ["#5a8fff", "#de31ae", "#fff", "#fff", "#de31ae", "#5a8fff"],
  7: ["#fff", "#5a8fff", "#fff", "#ffcc22", "#fff", "#5a8fff", "#fff"],
  8: ["#5a8fff", "#de31ae", "#fff", "#ffcc22", "#ffcc22", "#fff", "#de31ae", "#5a8fff"],
  9: ["#5a8fff", "#de31ae", "#fff", "#ffcc22", "#88da20", "#ffcc22", "#fff", "#de31ae", "#5a8fff"],
  10: ["#5a8fff", "#de31ae", "#fff", "#ffcc22", "#88da20", "#88da20", "#ffcc22", "#fff", "#de31ae", "#5a8fff"],
};

// Spread around the hue wheel short of wrapping back to the first column's.
function holdTimeColumnColor(col: number, keyCount: number): string {
  const hue = (keyCount <= 1 ? 0 : col / keyCount) * 300 + 200;
  const h = (hue % 360) / 60;
  const c = 0.78 * (1 - Math.abs(2 * 0.64 - 1));
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = 0.64 - c / 2;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const JUDGMENT_COLORS: Record<number, string> = {
  1: "#b3f5ff",
  2: "#ffcc22",
  3: "#88da20",
  4: "#5a8fff",
  5: "#cc8800",
  6: "#ff4444",
};

// Both hand overlays (L/R misses, per-hand accuracy) draw from one colour
// pair so the same hand reads the same way across them.
const HAND_COLORS = { left: "#5a8fff", right: "#de31ae" } as const;

const JUDGMENT_LABELS: Record<number, string> = {
  1: "MAX", 2: "300", 3: "200", 4: "100", 5: "50", 6: "MISS",
};

// The classic selection-mod sprites extracted from the stable default skin,
// keyed by acronym; the rarer entries only exist as @1x art. ScoreV2 comes
// through as either "SV2" or "V2" depending on the source.
const STABLE_MOD_ICON_FILES: Record<string, string> = {
  EZ: "EZ", NF: "NF", HT: "HT", HR: "HR", SD: "SD", PF: "PF",
  DT: "DT", NC: "NC", HD: "HD", FI: "FI", FL: "FL", RD: "RD",
  MR: "MR", AT: "AT", CN: "CN", SV2: "SV2", V2: "SV2",
  "1K": "1K", "2K": "2K", "3K": "3K", "4K": "4K", "5K": "5K",
  "6K": "6K", "7K": "7K", "8K": "8K", "9K": "9K", "10K": "10K",
};

const stableModIconAssets = new Map<string, ReplaySkinImageAsset>();

function getStableModIconAsset(acronym: string): ReplaySkinImageAsset | null {
  const file = STABLE_MOD_ICON_FILES[acronym];
  if (!file) return null;
  let asset = stableModIconAssets.get(file);
  if (!asset) {
    asset = { name: `mod-${file}`, src: `/images/badges/mods/stable/${file}.png` };
    stableModIconAssets.set(file, asset);
  }
  return asset;
}

// Lazer badges reuse the site's ModBadge art: the white shield SVG tinted by
// mod type with the white glyph SVG tinted dark on top.
const LAZER_MOD_BADGE_SHAPE_ASSET: ReplaySkinImageAsset = { name: "mod-badge-shape", src: "/images/badges/mods/mod-icon.svg" };
// The shield SVG viewBox; the glyph sheets share its aspect with their own
// built-in padding, so both draw into the same rect.
const LAZER_MOD_BADGE_ASPECT = 100 / 70;

const lazerModGlyphAssets = new Map<string, ReplaySkinImageAsset>();

function getLazerModGlyphAsset(file: string): ReplaySkinImageAsset {
  let asset = lazerModGlyphAssets.get(file);
  if (!asset) {
    asset = { name: `mod-glyph-${file}`, src: `/images/badges/mods/mod-${file}.svg` };
    lazerModGlyphAssets.set(file, asset);
  }
  return asset;
}

// color-mix(in srgb-linear, black, color 10%), matching the glyph color the
// ModBadge component computes in CSS; the canvas needs it as a concrete hex.
const darkenedModColorCache = new Map<string, string>();

function darkenModBadgeColor(hex: string): string {
  let darkened = darkenedModColorCache.get(hex);
  if (!darkened) {
    const channel = (offset: number) => {
      const raw = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      const linear = raw <= 0.04045 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
      const mixed = linear * 0.1;
      const srgb = mixed <= 0.0031308 ? mixed * 12.92 : 1.055 * mixed ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255).toString(16).padStart(2, "0");
    };
    darkened = `#${channel(1)}${channel(3)}${channel(5)}`;
    darkenedModColorCache.set(hex, darkened);
  }
  return darkened;
}

// Mania accuracies bunch up in the top few percent, so a linear meter would
// pin both hands at the far end of the track. This curve spends most of the
// track between 95% and 100% and still moves once a play falls apart.
function handAccuracyMeterFill(accuracy: number): number {
  const normalized = Math.max(0, Math.min(1, accuracy / 100));
  return normalized ** 12;
}

// Unstable rate runs the other way: a full bar is a steady finger. 180 is the
// far end because ordinary play sits between 40 and 150, which keeps the
// fingers apart in the middle of the track instead of pinned at one end.
function columnUrMeterFill(ur: number): number {
  return Math.max(0, Math.min(1, 1 - ur / 180));
}

// Per-finger cells colour by how the reading is doing, not by which lane it
// is: the lane colours are a skin's business, and a row of them says nothing
// about the hand. Both metrics arrive here as their own 0-1 fill, so one
// reading is one colour whichever number is on screen.
function columnStatColor(fill: number): string {
  if (fill >= 0.8) return "#b3f5ff";
  if (fill >= 0.6) return "#88da20";
  if (fill >= 0.4) return "#ffcc22";
  if (fill >= 0.2) return "#ff8a22";
  return "#ff4444";
}

const HOLD_VISUAL_GRACE_MS = 60;
// A busy replay stays a number: however much room the stage has, never more
// than this many named watchers get a line, and the rest become "+N more".
const MAX_SPECTATOR_NAMES_DRAWN = 8;
// What the backend is willing to name at all, so "+N more" counts from the
// same list the room sent rather than from a trimmed copy.
const MAX_SPECTATOR_NAMES_KNOWN = 20;
const BACKGROUND_FADE_DURATION_MS = 180;
const KEY_KPS_WINDOW_MS = 1000;
const REPLAY_JUDGEMENT_ASSET_HEIGHT_RATIO = 0.055;
const REPLAY_JUDGEMENT_POP_DURATION_MS = 280;
const REPLAY_JUDGEMENT_HOLD_DURATION_MS = 80;
const REPLAY_JUDGEMENT_FADE_DURATION_MS = 80;
const REPLAY_JUDGEMENT_REFERENCE_ASPECT = 256 / 72;
const REPLAY_COMBO_POP_DURATION_MS = 300;
const REPLAY_COMBO_POP_SCALE_Y = 1.4;
const REPLAY_COMBO_FADE_IN_DURATION_MS = 120;
const REPLAY_COMBO_BREAK_DURATION_MS = 200;
const REPLAY_COMBO_BREAK_SCALE = 4;
const MANIA_MAX_TIME_RANGE = 11485;
const MANIA_REFERENCE_HEIGHT = 768;
const MANIA_SKIN_STAGE_HEIGHT = 480;
const MANIA_DEFAULT_HIT_POSITION = (480 - 402) * 1.6;
const MANIA_HIT_TARGET_POSITION = REPLAY_SKIN_DEFAULT_HIT_POSITION;
const MANIA_BAR_NOTE_HEIGHT_RATIO = 0.22;
// How many times a cascading LN body may repeat before it is stretched
// instead. Art short enough to need more tiles than this is the uniform kind,
// where a stretch is the same picture for one draw call rather than dozens.
const MAX_LN_BODY_TILES = 8;
// Body art at least this much taller than it is wide is a cover-the-whole-hold
// strip (the importer's own cutoff for the ones it crops), so it runs once and
// then holds its end rather than repeating.
const LN_BODY_STRIP_ASPECT = 8;
// How much of a strip's far end is stretched over a hold that outruns it. Far
// from the cap these bodies are uniform, so a few rows carry any distance.
const LN_BODY_FILLER_ROWS = 8;
// lazer's LegacyBodyPiece stretches any body that is not NoteBodyStyle 0 to
// 32800 of its units, which are 768ths of the stage height: 20500 in the
// 480-space the layout scale is measured in.
const LAZER_LN_BODY_SPAN = 32800 * (480 / 768);
// stable stretches a cascaded body to the lane's width but gives each texel
// row a fixed 480/768 of a 480-space unit (half that at @2x), whatever the
// art's width: the texture is native at 768 tall. Fitted on Percy caps in
// stable screenshots across 64- to 200-wide strips.
const STABLE_LN_BODY_ROW_UNITS = 480 / 768;
// What the inline mobile canvas used to be (~390-430px tall). Inline portrait
// layouts anchor skin scale and scroll speed to this instead of the real
// height, so the taller redesigned stage adds lookahead rather than speed.
const MOBILE_PORTRAIT_REFERENCE_HEIGHT = 430;
const BACKGROUND_OVERSCAN_SCALE = 1.02;
// A phone's replay stage is already physically small. Rendering it at the old
// 1.5x backing resolution while also asking WebGL for MSAA spent substantially
// more tile/VRAM memory for very little visible gain, which makes the renderer
// an easier target for Android's GPU-process killer.
const MOBILE_REPLAY_DPR_CAP = 1.25;
const DESKTOP_REPLAY_DPR_CAP = 2;
// Events crossed more than this far behind the playback clock (lag spikes,
// tab switches) stay silent instead of firing as a burst.
const HITSOUND_MAX_LATENESS_MS = 200;

function destroyReplayPixiApplication(app: Application<WebGLRenderer | CanvasRenderer>) {
  if (app.renderer instanceof WebGLRenderer) {
    // Pixi normally calls WEBGL_lose_context during destroy. A replay opened
    // immediately afterwards can then hit the same ANGLE create-loss-create
    // driver hang as the auto-detection probe. Pixi still deletes its GPU
    // resources below; let the browser retire the detached canvas context
    // naturally instead of forcing a context-loss event during navigation.
    app.renderer.context.extensions.loseContext = undefined;
  }
  app.destroy({ removeView: false }, { children: true });
}

type ArrowDirection = "left" | "right" | "up" | "down";

const ARROW_PATH = new GraphicsPath(
  "M5.8 17.5H20l-2.6-2.6c-2.6-2.6-2.6-6.8 0-9.4l2.4-2.4c2.4-2.4 6.2-2.4 8.6 0l16.9 16.9c2.2 2.2 2.2 5.8 0 8L28.4 44.9c-2.4 2.4-6.2 2.4-8.6 0l-2.4-2.4c-2.6-2.6-2.6-6.8 0-9.4l2.6-2.6H5.8C2.6 30.5 0 27.6 0 24s2.6-6.5 5.8-6.5Z",
);

function arrowTransform(cx: number, cy: number, size: number, direction: ArrowDirection): Matrix {
  const scale = size / 48;
  const x = cx - size / 2;
  const y = cy - size / 2;
  switch (direction) {
    case "left":
      return new Matrix(-scale, 0, 0, scale, x + size, y);
    case "up":
      return new Matrix(0, -scale, scale, 0, x, y + size);
    case "down":
      return new Matrix(0, scale, -scale, 0, x + size, y);
    case "right":
      return new Matrix(scale, 0, 0, scale, x, y);
  }
}

function buildArrowPath(cx: number, cy: number, size: number, direction: ArrowDirection): GraphicsPath {
  return new GraphicsPath().addPath(ARROW_PATH, arrowTransform(cx, cy, size, direction));
}

export function getColumnArrowDirection(col: number, keyCount: number): ArrowDirection {
  if (keyCount <= 1) return "down";
  if (col === 0) return "left";
  if (col === keyCount - 1) return "right";
  return col % 2 === 1 ? "up" : "down";
}

// Not Math.max(...notes.map(...)): spreading a marathon chart's note list can
// exceed the engine argument limit and throw a RangeError.
function maxNoteEndTime(notes: ReadonlyArray<{ endTime: number }>): number {
  let max = 0;
  for (const note of notes) max = Math.max(max, note.endTime);
  return max;
}

// A stage position (the settings' hit position, kept in the game's 768-space
// as a distance up from the stage's bottom edge) in the 480-unit stage space
// that column widths and skin art are measured in.
function getSkinStagePositionUnits(position: number): number {
  return Math.max(0, Math.min(768, position)) * (480 / 768);
}

const HEX_NUMBER_CACHE = new Map<string, number>();

function hexToNumber(color: string): number {
  const cached = HEX_NUMBER_CACHE.get(color);
  if (cached != null) return cached;
  let out = 0xffffff;
  if (color.startsWith("#")) {
    const raw = color.slice(1);
    const expanded = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
    out = Number.parseInt(expanded, 16);
  }
  HEX_NUMBER_CACHE.set(color, out);
  return out;
}

function colorWithAlpha(color: string, alpha: number): string {
  const value = hexToNumber(color);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function easeOutElastic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped === 0 || clamped === 1) return clamped;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * clamped) * Math.sin((clamped * 10 - 0.75) * c4) + 1;
}

function easeOutQuad(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) * (1 - clamped);
}

function getModAcronym(mod: ReplayRendererMod): string {
  return (typeof mod === "string" ? mod : mod.acronym ?? "").toUpperCase();
}

function getModSetting(mod: ReplayRendererMod | undefined, names: string[]): unknown {
  if (!mod || typeof mod === "string") return undefined;
  const settings = mod.settings;
  if (!settings) return undefined;
  for (const name of names) {
    if (name in settings) return settings[name];
  }
  return undefined;
}

function parseModBooleanSetting(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  return fallback;
}

function parseModNumberSetting(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Cover's direction setting is lazer's CoverExpandDirection enum:
// 0 = AlongScroll (over the spawn edge, the serialization default),
// 1 = AgainstScroll (over the receptors, Hidden-style).
function parseCoverDirectionAlongScroll(value: unknown): boolean {
  if (typeof value === "number") return value !== 1;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "againstscroll" || normalized === "1") return false;
  }
  return true;
}

/** Etterna's mine art (its common noteskin, which the Hashi noteskin falls back to), MIT. */
const ETTERNA_MINE_SHEET: ReplaySkinImageAsset = { name: "etterna-mine", src: "/images/etterna/mine-8x1.png", width: 512, height: 64 };
const ETTERNA_MINE_EXPLOSION: ReplaySkinImageAsset = { name: "etterna-hitmine-explosion", src: "/images/etterna/hitmine-explosion.png", width: 128, height: 128 };
/** The mine's eight colour frames cycle once a beat. */
const ETTERNA_MINE_FRAMES = 8;
/** HitMineCommand: added on top, half a turn over 0.6 s, fading over the last 0.3 s. */
const ETTERNA_MINE_EXPLOSION_MS = 600;

/**
 * Whether an Etterna player's notes speed up and slow down with the BPM: an
 * XMod ("1.5x") or MMod ("m500") does, a CMod ("C820") does not. Without the
 * modifier string, a CMod, which nearly every Etterna player uses.
 */
export function etternaFollowsBpm(modifiers: string | null | undefined): boolean {
  if (!modifiers) return false;
  return modifiers.split(",").some((mod) => /^(\d+(\.\d+)?x|m\d+(\.\d+)?)$/i.test(mod.trim()));
}

export interface ReplayEtternaOptions {
  /** The judge the play is made on, 1 to 9. */
  judge: number;
  /** The chart's mines, chart time; null when the chart's mines are unknown. */
  mines: EtternaMine[] | null;
  /** For the results screen: the song's pack and the player's modifier string, when the game sent them. */
  pack?: string | null;
  modifiers?: string | null;
}

interface RendererOptions {
  /** Judge, draw and score the play by Etterna's rules. */
  etterna?: ReplayEtternaOptions;
  backgroundImage?: HTMLImageElement;
  backgroundDim?: number;
  isConvert?: boolean;
  isLazer?: boolean;
  // Frame-time rounding is a property of the source replay file, not the
  // judging ruleset; pass it explicitly when re-judging a replay on the
  // other client (the "what if" toggle). Defaults to the judging mode.
  legacyReplayFrameRounding?: boolean;
  od?: number;
  showInputOverlay?: boolean;
  inputOverlayOnly?: boolean;
  inputOverlayColor?: string;
  inputOverlayKeyHistory?: boolean;
  mods?: ReplayRendererMod[];
  speedMultiplier?: number;
  timingPoints?: ManiaTimingPoint[];
  transparentBackground?: boolean;
  blackPlayfield?: boolean;
  hideHud?: boolean;
  hidePerformanceStats?: boolean;
  /** Viewer transport labels (elapsed time and playback speed) don't belong in a video. */
  hidePlaybackInfo?: boolean;
  /** Reproduce a captured composition without reflowing it to the export resolution. */
  viewport?: ReplayViewportSnapshot;
  renderResolution?: number;
  // Keeps the score/pp machinery running for getLiveStats() even with the HUD
  // hidden, so chrome outside the canvas can draw the same numbers.
  liveStats?: boolean;
  showCombo?: boolean;
  // Keeps the judgement pop over the notes with the rest of the HUD hidden.
  // It reads as part of the play, not as chrome, so a bare stage still shows
  // what every hit was judged as.
  showJudgements?: boolean;
  initialCombo?: number;
  barePlayfield?: boolean;
  // Comparison panels can be portrait-shaped on a landscape screen. Scale
  // their skins to the full panel height instead of the phone portrait cap.
  fullHeightLayout?: boolean;
  // Draws the storyboard (with its backdrop, background and dim) and nothing
  // else: no notes, no stage, no HUD. Side by side runs one of these full
  // bleed behind both playfields, so the storyboard is drawn once for the
  // screen instead of once per stage, centred on neither playfield.
  storyboardOnly?: boolean;
  // Where the playfield sits across the canvas: 0 flush left, 1 flush right,
  // 0.5 centred. Side by side pulls each stage toward the middle so the two
  // runs read as a pair instead of sitting a screen apart.
  playfieldAlign?: number;
  scrollVelocities?: ManiaScrollVelocity[];
  expectedCounts?: ReplayHitCounts;
  // Score the play actually earned; pins the simulated HUD score counter's
  // end state to the real total (absorbs mod-multiplier edge cases).
  realTotalScore?: number | null;
  lifeBarFrames?: ReplayLifeBarFrame[];
  showHealthBar?: boolean;
  skinSettings?: ReplaySkinSettings;
  overlaySettings?: ReplayOverlaySettings;
  // An export's share of its memory budget for the custom media's file and
  // decoded frames.
  customMediaBudgetBytes?: number;
  // Which hand owns the middle lane of an odd keymode in per-hand stats.
  missThumbHand?: ReplayThumbHand;
  onOverlaySettingsChange?: (settings: ReplayOverlaySettings) => void;
  // Fired when the "+ thumb" tag on the L/R miss counter is clicked.
  onMissThumbHandChange?: (hand: ReplayThumbHand) => void;
  onContextLost?: (wasPlaying: boolean) => void;
  onContextRestored?: (resumed: boolean) => void;
}

interface Layout {
  w: number;
  h: number;
  playfieldWidth: number;
  playfieldX: number;
  laneWidth: number;
  layoutScale: number;
  judgmentY: number;
  noteHeight: number;
  receptorHeight: number;
  pixelsPerMs: number;
}

// One repeat of a cascading LN body: a destination band plus the slice of the
// source it shows. flipY marks the upscroll case, where the art runs from the
// band's bottom edge upward.
interface LnBodyTile {
  top: number;
  bottom: number;
  fracTop: number;
  fracBottom: number;
  flipY: boolean;
}

// Trims a cascade tile to a visible span without moving where its source is
// anchored, which is what lets the body stop at the tail cap's art while the
// cascade still counts from the box edge. Null when nothing of it survives.
function clipLnBodyTile(tile: LnBodyTile, clipTop: number, clipBottom: number): LnBodyTile | null {
  const top = Math.max(tile.top, clipTop);
  const bottom = Math.min(tile.bottom, clipBottom);
  if (!(bottom > top)) return null;
  if (top <= tile.top && bottom >= tile.bottom) return tile;
  const span = tile.bottom - tile.top;
  if (!(span > 0)) return null;
  const fracSpan = tile.fracBottom - tile.fracTop;
  // A tail-anchored tile runs its source the other way, so a trim at the top
  // of the span is a trim at the end of the source slice.
  const nearTrim = tile.flipY ? tile.bottom - bottom : top - tile.top;
  const farTrim = tile.flipY ? tile.bottom - top : bottom - tile.top;
  return {
    top,
    bottom,
    fracTop: tile.fracTop + fracSpan * (nearTrim / span),
    fracBottom: tile.fracTop + fracSpan * (farTrim / span),
    flipY: tile.flipY,
  };
}

// Fraction of a texture's height at which its visible pixels begin, measured
// from the top edge. Read once per source off a scratch canvas and cached.
// "pending" while the read is in flight (or if it failed - tainted canvas,
// zero-size image), which the caller treats as "stop at the cap's centre";
// null once a completed scan found no visible pixels at all, which means the
// cap covers nothing and the body should not be clipped for it. The tail cap
// is the only thing that needs this.
const LN_TAIL_ART_THRESHOLD = 25;
const lnTailArtTopCache = new Map<string, number | null | "pending">();

function readLnTailArtTop(src: string): void {
  if (lnTailArtTopCache.has(src)) return;
  lnTailArtTopCache.set(src, "pending");
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    try {
      const width = image.naturalWidth || 0;
      const height = image.naturalHeight || 0;
      if (!(width > 0) || !(height > 0)) return;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0);
      const alpha = ctx.getImageData(0, 0, width, height).data;
      for (let row = 0; row < height; row += 1) {
        const start = row * width * 4;
        for (let index = start + 3; index < start + width * 4; index += 4) {
          if (alpha[index] >= LN_TAIL_ART_THRESHOLD) {
            lnTailArtTopCache.set(src, row / height);
            return;
          }
        }
      }
      // Scanned clean: the cap is fully transparent.
      lnTailArtTopCache.set(src, null);
    } catch {
      // Tainted or unreadable: stays "pending", the centre stop applies.
    }
  };
  image.src = src;
}

// Where a skin image's visible pixels sit inside its own rect, as fractions of
// its width and height. Only the draggable stage art needs it: a stage frame
// is mostly transparent and full stage height, so hit-testing its whole rect
// would hand every click beside the lanes to the frame. Read once per source
// off a downscaled scratch canvas (the bounds only feed a hitbox, so a coarse
// read is plenty) and cached; undefined while the read is in flight or if it
// failed, which leaves the full rect grabbable.
type SkinArtBounds = { left: number; top: number; right: number; bottom: number };
const SKIN_ART_ALPHA_THRESHOLD = 8;
const SKIN_ART_SCAN_SIZE = 192;
const skinArtBoundsCache = new Map<string, SkinArtBounds | null | "pending">();

function getSkinArtOpaqueBounds(src: string): SkinArtBounds | null {
  const cached = skinArtBoundsCache.get(src);
  if (cached === undefined) {
    readSkinArtOpaqueBounds(src);
    return null;
  }
  return cached === "pending" ? null : cached;
}

function readSkinArtOpaqueBounds(src: string): void {
  if (skinArtBoundsCache.has(src)) return;
  skinArtBoundsCache.set(src, "pending");
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    try {
      const naturalWidth = image.naturalWidth || 0;
      const naturalHeight = image.naturalHeight || 0;
      if (!(naturalWidth > 0) || !(naturalHeight > 0)) return;
      const scale = Math.min(1, SKIN_ART_SCAN_SIZE / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, width, height);
      const alpha = ctx.getImageData(0, 0, width, height).data;
      let left = width;
      let right = -1;
      let top = height;
      let bottom = -1;
      for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width; col += 1) {
          if (alpha[(row * width + col) * 4 + 3] < SKIN_ART_ALPHA_THRESHOLD) continue;
          if (col < left) left = col;
          if (col > right) right = col;
          if (row < top) top = row;
          if (row > bottom) bottom = row;
        }
      }
      // Fully transparent art gets an empty box, not the full rect: nothing is
      // drawn, so nothing should be grabbable either.
      skinArtBoundsCache.set(src, right < 0 || bottom < 0
        ? { left: 0, top: 0, right: 0, bottom: 0 }
        : { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height });
    } catch {
      // Tainted or unreadable: stays "pending", the whole rect stays grabbable.
    }
  };
  image.src = src;
}

type ReplayComboEvent = { kind: "break" | "hit"; time: number };
type ReplayOverlayHitbox = { id: ReplayOverlayId; x: number; y: number; width: number; height: number };
type ReplayOverlayResizeDirection = "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";
type ReplayOverlayFrame = { x: number; y: number; width: number; height: number };
type KeypressOverlayMetrics = {
  scale: number;
  keyGap: number;
  keyBoxWidth: number;
  keyBoxHeight: number;
  width: number;
  height: number;
};
type ReplayOverlayPlacementSnapshot = {
  id: ReplayOverlayId;
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
};
type SkinSpriteFramePool = {
  layer: Container;
  sprites: Sprite[];
  stripTextures: (Texture | null)[];
  cursor: number;
};
type TextFramePool = {
  layer: Container;
  labels: Text[];
  cursor: number;
};
// One HUD overlay's own slice of the stage, so overlays can be stacked in
// the order the viewer picks rather than shapes-under-all-text.
type OverlayLayer = {
  root: Container;
  graphics: Graphics;
  sprites: SkinSpriteFramePool;
  text: TextFramePool;
};
type ReplayRendererMod = string | {
  acronym?: string;
  settings?: Record<string, string | number | boolean>;
};

export class ManiaReplayRenderer {
  private canvas: HTMLCanvasElement;
  // Typed to the renderers initPixi actually builds, so the destroy helper
  // (which reaches into the WebGL context) still type-checks against it.
  private app: Application<WebGLRenderer | CanvasRenderer> | null = null;
  private gameplayGraphics = new Graphics();
  private inputOverlayGraphics = new Graphics();
  // Above the gameplay skin sprites, so imported notes and keys stay dark too.
  private flashlightGraphics = new Graphics();
  private hudGraphics = new Graphics();
  private overlayLayerRoot = new Container({ sortableChildren: true });
  private overlayLayers = new Map<ReplayOverlayId, OverlayLayer>();
  private activeOverlayText: TextFramePool | null = null;
  // Above every overlay layer, so a selected overlay's outline is never hidden.
  private selectionGraphics = new Graphics();
  private graphics = this.gameplayGraphics;
  private textLayer = new Container();
  private textPool: Text[] = [];
  private textPoolCursor = 0;
  private textMeasureContext: CanvasRenderingContext2D | null = null;
  private textWidthCache = new Map<string, number>();
  private textFontRevision = 0;
  private comboTextLayer = new Container();
  private comboTextPool: Text[] = [];
  private comboTextPoolCursor = 0;
  private gameplaySkinSprites: SkinSpriteFramePool = {
    layer: new Container(),
    sprites: [],
    stripTextures: [],
    cursor: 0,
  };
  private hudSkinSprites: SkinSpriteFramePool = {
    layer: new Container(),
    sprites: [],
    stripTextures: [],
    cursor: 0,
  };
  private leaderboardEffectSprites: SkinSpriteFramePool = {
    layer: new Container(),
    sprites: [],
    stripTextures: [],
    cursor: 0,
  };
  private hitLightingSprites: SkinSpriteFramePool = {
    layer: new Container(),
    sprites: [],
    stripTextures: [],
    cursor: 0,
  };
  // The imported skin's judgements, the game's defaults filled in.
  private skinJudgements: ReplaySkinJudgementAssets = {};
  private hitLightingTimes: { states: ReplayNoteState[]; hits: number[][]; holds: ReplaySegment[][]; holdStarts: number[][] } | null = null;
  private activeSkinSprites = this.gameplaySkinSprites;
  private skinTextureCache = new Map<string, Texture>();
  private skinTextureLoadPromises = new Map<string, Promise<Texture | null>>();
  private skinTextureFailedSources = new Set<string>();
  private backgroundLayer = new Container();
  private backgroundSprite: Sprite | null = null;
  private previousBackgroundSprite: Sprite | null = null;
  private storyboardData: ReplayStoryboardData | null = null;
  private storyboardActiveSet: StoryboardActiveSet | null = null;
  // Opaque base under the storyboard (osu! renders storyboards on black).
  private storyboardBackdrop = new Graphics();
  // Background/Fail/Pass/Foreground layers + the map background, under the
  // playfield; the dim rect sits between them and the playfield.
  private storyboardBackRoot = new Container();
  private storyboardDim = new Graphics();
  // Overlay layer, above the playfield but below every part of the HUD.
  private storyboardOverlayRoot = new Container();
  private storyboardLayerContainers: Container[] = [];
  private storyboardBackgroundSprite: Sprite | null = null;
  private storyboardMaskBack: Graphics | null = null;
  private storyboardMaskOverlay: Graphics | null = null;
  private storyboardPixiBySprite = new Map<CompiledStoryboardSprite, Sprite>();
  private storyboardSpritePool: Sprite[] = [];
  private storyboardRetainedUrls: string[] = [];
  private storyboardScratchState = createStoryboardSpriteState();
  private storyboardShapesW = 0;
  private storyboardShapesH = 0;
  private storyboardShapesDim = -1;
  private storyboardReadyPromise: Promise<void> = Promise.resolve();
  // The storyboard only draws once every texture is resident; until then the
  // stage stays transparent so the page's normal background keeps showing
  // instead of a half-loaded flash.
  private storyboardTexturesReady = false;
  private storyboardOccludesPlayfield = false;
  private receptorBeamGradients = new Map<string, FillGradient>();
  private inputHistoryTopFadeGradient: FillGradient | null = null;
  private flashlightFadeToClearGradient: FillGradient | null = null;
  private flashlightFadeToDimGradient: FillGradient | null = null;
  private initPromise: Promise<void>;
  private destroyed = false;

  private frames: ReplayFrame[];
  private notes: ManiaNote[];
  private lifeBarFrames: ReplayLifeBarFrame[];
  private keypressTimesByColumn: number[][];
  private keypressTimes: number[] = [];
  private peakKps: Uint32Array = new Uint32Array();
  private removeTextFontListener: (() => void) | null = null;
  private keyCount: number;
  private currentTime = 0;
  private playbackSpeed = 1;
  private modRate = 1;
  private _isPlaying = false;
  private scrollSpeed = DEFAULT_REPLAY_SCROLL_SPEED;
  private animFrameId = 0;
  private frameErrorLogged = false;
  private lastRenderTime = 0;
  private audioClockAnchorTime: number | null = null;
  private audioClockAnchorNow = 0;
  // Whether the song's clock has been seen moving since the last anchor.
  private audioClockRunning = false;
  private fpsSampleStartedAt = 0;
  private fpsMaxObserved = 0;
  private fpsFrameCount = 0;
  private measuredFps = 0;
  private colors: string[];
  private totalDuration: number;
  private segments: ReturnType<typeof buildReplaySegments>;
  // Built on first draw of the Hold times overlay, and again whenever the
  // segments or rate it was built from change.
  private holdTimeHistogram: { histogram: ReplayHoldTimeHistogram; segments: ReturnType<typeof buildReplaySegments>; rate: number } | null = null;
  private holdTimeColumns: Float32Array[] = [];
  // The Hit offsets and Offsets over time overlays' data, rebuilt whenever
  // the judgement events, hit windows or play length they came from change.
  private hitOffsetData: {
    events: ReplayJudgementEvent[];
    range: number;
    duration: number;
    hits: ReplayHitOffsets;
    histogram: ReplayHitOffsetHistogram;
    dots: ReplayHitOffsetDots | null;
  } | null = null;
  private maxHoldDuration: number;
  private noteBlockEndTimes: Float64Array;
  private scrollVelocities: ManiaScrollVelocity[];
  private scrollVelocityMinMultiplier = 1;
  private scrollVelocityTimes: number[] = [0];
  private scrollVelocityMultipliers: number[] = [1];
  private scrollVelocityCumulative: number[] = [0];
  private ruleset: ManiaReplayRuleset;
  private hitWindows: ManiaReplayHitWindows;
  private etterna: { judge: number; scale: number; mines: EtternaMine[] } | null = null;
  private etternaModifiers: string | null = null;
  /** Live: Etterna's own note results so far (setEtternaRecorded). */
  private etternaRecorded: EtternaRecordedResult[] | null = null;
  /** Mine hits, in hit order: the mine's index in `etterna.mines` and when it was hit. */
  private etternaMineHits: Array<{ mine: number; at: number }> = [];
  private etternaMineHitAt = new Map<number, number>();
  private etternaMineCursor = 0;
  private etternaMineSoundCursor = 0;
  private etternaWifePoints = 0;
  private etternaWifeNotes = 0;
  private etternaMineTextures: Texture[] = [];

  private backgroundImage: HTMLImageElement | null = null;
  private previousBackgroundImage: HTMLImageElement | null = null;
  private backgroundDim = 80;
  private backgroundTransitionStartedAt = 0;
  private od = 8;
  private showInputOverlay = false;
  private inputOverlayOnly = false;
  private inputOverlayColor = "#a855f7";
  private inputOverlayKeyHistory = false;
  private hasHiddenMod = false;
  private hasFadeInMod = false;
  private coverMod: { coverage: number; alongScroll: boolean } | null = null;
  private hasVisibilityMod = false;
  private hasFlashlightMod = false;
  private flashlightComboBasedSize = false;
  private flashlightSizeMultiplier = 1;
  private transparentBackground = false;
  private blackPlayfield = false;
  private hideHud = false;
  private hidePerformanceStats = false;
  private hidePlaybackInfo = false;
  private renderViewport: ReplayViewportSnapshot | null = null;
  private renderResolution = 1;
  private liveStats = false;
  private showCombo = false;
  private showJudgements = false;
  private playfieldAlign: number | null = null;
  private initialCombo = 0;
  private hiddenCoverageReference = getManiaHiddenCoverageReference(0);
  private hiddenCoverageUpdatedAt = 0;
  private barePlayfield = false;
  private storyboardOnly = false;
  private showHealthBar = true;
  private skinSettings: ReplaySkinSettings = DEFAULT_REPLAY_SKIN_SETTINGS;
  private overlaySettings: ReplayOverlaySettings = DEFAULT_REPLAY_OVERLAY_SETTINGS;
  private overlaySettingsInputSignature = "";
  private overlayReferenceLayout: ReplayOverlayReference | null = null;
  private overlayLayoutPrepared = false;
  private touchOverlayHold: { pointerId: number; x: number; y: number; id: ReplayOverlayId; atOnce: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  private onOverlaySettingsChange: ((settings: ReplayOverlaySettings) => void) | null = null;
  private onMissThumbHandChange: ((hand: ReplayThumbHand) => void) | null = null;
  private onContextLost: ((wasPlaying: boolean) => void) | null = null;
  private onContextRestored: ((resumed: boolean) => void) | null = null;
  private handleContextLost: ((event: Event) => void) | null = null;
  private handleContextRestored: (() => void) | null = null;
  // Pixi restores its buffers/textures when the browser restores WebGL, but
  // this wrapper pauses its own RAF on loss. Remember whether that RAF must be
  // restarted; otherwise a successfully restored replay stays frozen forever.
  private resumeAfterContextRestore = false;
  // Wall-clock cost of the synchronous judgement simulation done in the
  // constructor; surfaced to crash diagnostics to catch main-thread hangs.
  private judgementBuildMs: number | null = null;
  private overlayHitboxes: ReplayOverlayHitbox[] = [];
  private overlayCloseButtons: Array<{ id: ReplayOverlayId; x: number; y: number; radius: number }> = [];
  // The "+ thumb" tag on the L/R miss counter of an odd keymode: it names the
  // side that owns the middle lane and a click on it moves the thumb over.
  private missThumbTagHitbox: { x: number; y: number; width: number; height: number } | null = null;
  private missThumbTagHovered = false;
  private missThumbTagPress: { pointerId: number; x: number; y: number } | null = null;
  // Set when a close button eats a press: the release then lands on bare
  // playfield (the overlay is gone) and must not read as click-to-pause.
  private suppressPlayfieldClickAt = -Infinity;
  private selectedOverlayIds = new Set<ReplayOverlayId>();
  // Stage art the current skin actually draws, so the right-click menu only
  // offers the pieces this skin has, and the gap between a piece's drawn rect
  // and its trimmed hitbox, so dragging one moves the art and not the trim.
  private stageArtOverlayIds = new Set<ReplayOverlayId>();
  private stageArtOriginOffsets = new Map<ReplayOverlayId, { x: number; y: number }>();
  private activeOverlayPointers = new Map<number, { id: ReplayOverlayId; x: number; y: number }>();
  private overlayPointerHandlersInstalled = false;
  private previousCanvasTouchAction = "";
  private previousCanvasTabIndex: string | null = null;
  private previousCanvasOutline = "";
  private previousCanvasSelectStyles: Array<[string, string]> = [];
  private draggingOverlay: {
    id: ReplayOverlayId;
    pointerId: number;
    startX: number;
    startY: number;
    startPlacementX: number;
    startPlacementY: number;
    width: number;
    height: number;
    selected: ReplayOverlayPlacementSnapshot[];
  } | null = null;
  private resizingOverlay: {
    id: ReplayOverlayId;
    direction: ReplayOverlayResizeDirection;
    pointerId: number;
    startX: number;
    startY: number;
    startPlacementX: number;
    startPlacementY: number;
    startScale: number;
    startWidth: number;
    startHeight: number;
    selected: ReplayOverlayPlacementSnapshot[];
  } | null = null;
  private pinchingOverlay: {
    id: ReplayOverlayId;
    pointerIds: [number, number];
    startDistance: number;
    startScale: number;
    startWidth: number;
    startHeight: number;
  } | null = null;
  private selectingOverlays: {
    pointerId: number;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    initialSelection: ReplayOverlayId[];
    additive: boolean;
  } | null = null;
  private skinProfile: ReplaySkinKeymodeProfile = getReplaySkinProfile(DEFAULT_REPLAY_SKIN_SETTINGS, 4);
  private barTapColors: string[] = [];
  private circleTapColors: string[] = [];
  private circleLnHeadColors: string[] = [];
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;
  private antialias = true;
  private fullscreenLayout = false;
  private fullHeightLayout = false;

  private externalClock: (() => { time: number; stalled: boolean } | null) | null = null;
  private leadInMs = 0;
  private receptorFlashTimestamps: number[];
  private judgmentEvents: ReplayJudgementEvent[];
  private missTimesCache: number[] | null = null;
  private noteStates: ReplayNoteState[];
  private replayMasterTimeline: ReplayMasterTimeline | null = null;
  private comboEvents: ReplayComboEvent[];

  private combo = 0;
  private maxComboSoFar = 0;
  private comboAnimationValue = 0;
  private comboAnimationTime = -Infinity;
  private comboAnimationKind: "hit" | "break" | null = null;
  private statsScanIndex = 0;
  private comboScanIndex = 0;
  private hitsoundTrigger: ReplayHitsoundTrigger | null = null;
  private hitsoundAnchorsByColumn: HitsoundAnchor[][] = [];
  private comboBreakSoundTimes: number[] = [];
  private hitsoundPressCursors: number[] = [];
  private comboBreakSoundCursor = 0;
  private judgmentCounts: number[] = [0, 0, 0, 0, 0, 0, 0];
  private scoreSimulator: ManiaScoreSimulator | null = null;
  private modAcronyms: string[] = [];
  private failTime: number | null = null;
  private leaderboardEntries: ReplayLeaderboardEntry[] = [];
  private leaderboardHidden = false;
  private leaderboardPlayerName = "";
  private leaderboardOptions: ReplayLeaderboardOptions = {};
  private lazerLeaderboard: LazerReplayLeaderboard | null = null;
  private lazerLeaderboardFrameTime: number | null = null;
  private lazerLeaderboardHovered = false;
  private leaderboardAvatarLoads = new Map<string, Promise<Texture | null>>();
  private replayInfo: ReplayInfoData = EMPTY_REPLAY_INFO;
  private replayInfoOverlays: ReplayInfoOverlays | null = null;
  private replayInfoImageLoads = new Map<string, Promise<Texture | null>>();
  // The custom media overlay is an element over the canvas, so only the live
  // viewer has one; an export reproduces a captured viewport and skips it.
  private customMediaLayer: ReplayCustomMediaLayer | null = null;
  private customMediaFrame: ReplayOverlayFrame | null = null;
  // An element over the canvas cannot sit under another overlay, so once one
  // is stacked above the media the live viewer draws it on the stage at its
  // own layer, like an export, and hides the element.
  private customMediaLive: ReplayCustomMediaExportSource | null = null;
  private customMediaLiveTimer: ReturnType<typeof setTimeout> | null = null;
  // An export draws the media on the stage itself, timed from its first frame.
  private customMediaExport: ReplayCustomMediaExportSource | null = null;
  private customMediaSprite: Sprite | null = null;
  private customMediaClockStart: number | null = null;
  // The page passes this in translated; the canvas has no catalog of its own.
  private emptyMediaLabel = "Right-click to add media";
  // A second set of cards for the settings gallery, so capturing one never
  // moves the cards on the stage.
  private previewInfoOverlays: ReplayInfoOverlays | null = null;
  private previewInfoRoot: Container | null = null;
  // Red lines only, for the map info card's live BPM.
  private bpmTimingPoints: ManiaTimingPoint[] = [];
  private audioWaveLevels = new Float32Array(0);
  private lazerLeaderboardFadeRaf: number | null = null;
  // Stable's board eases its rows on wall time, frame by frame; once
  // playback stops nothing draws frames, so a slide in flight (an overtake
  // on the last notes) is carried to rest by this loop instead of freezing.
  private stableLeaderboardSettleRaf: number | null = null;
  // Video export draws frames itself, one per encoded frame.
  private frameDriven = false;
  // Map time the last note (or hold) ends; the replay itself usually runs on.
  private notesEndTime = 0;
  private leaderboardSlotYs = new Map<string, number>();
  private leaderboardSlotGradients = new Map<string, FillGradient>();
  private leaderboardPrevRank: number | null = null;
  private leaderboardExplosionTimes: number[] = [];
  private leaderboardAnimTs = 0;
  private suppressOvertakeFlash = false;
  private spectatorCount = 0;
  private spectatorNames: string[] = [];
  private starRatingTimeline: ManiaStarRatingTimelinePoint[] = [];
  private ppModMultiplier = 1;
  private leftHandMisses = 0;
  private rightHandMisses = 0;
  private leftHandJudgmentCounts: number[] = [0, 0, 0, 0, 0, 0, 0];
  private rightHandJudgmentCounts: number[] = [0, 0, 0, 0, 0, 0, 0];
  // Per-column judgement counts and hit-offset sums, for the per-finger strip.
  // Whole run rather than the rolling window the hit-error bar uses: one
  // column of a 7K chart can go a whole section without a note, and a window
  // that short would leave most fingers reading nothing.
  private columnJudgmentCounts: number[][] = [];
  private columnHits: number[] = [];
  private columnOffsetSums: number[] = [];
  private columnOffsetSumSqs: number[] = [];
  private missThumbHand: ReplayThumbHand = DEFAULT_REPLAY_MISS_THUMB_HAND;
  private recentHitOffsets: number[] = [];
  private recentHitTimes: number[] = [];
  // Wall-clock eased position of the hit-error average marker; both clients
  // glide it toward each new value instead of snapping per hit.
  private hitErrorAvgDisplayed: number | null = null;
  private hitErrorAvgTs = 0;
  private lastJudgment: Judgment = 0;
  private lastJudgmentTime = 0;

  private cachedLayout: Layout | null = null;
  private cachedColumns: { x: number; width: number }[] = [];
  private keyStateCursor = 0;
  private currentKeyState = 0;
  private urSum = 0;
  private urSumSq = 0;
  // Whole-run counterparts of the rolling ur* sums above: the HUD's hit-error
  // bar wants the last few hits, getLiveStats wants the run so far.
  private totalHits = 0;
  private totalHitOffsetSum = 0;
  private totalHitOffsetSumSq = 0;
  private earlyHits = 0;
  private lateHits = 0;
  private maxPp = 0;

  private staticGraphics = new Graphics();
  private staticDirty = true;

  private hudSnapshotTime = -Infinity;
  private hudCachedScore = "00000000";
  private hudCachedAccuracy = "100.00%";
  private hudCachedPp = "0pp";
  private hudCachedUr = "0";
  private hudCachedTime = "0:00";
  private hudCachedJudgmentCounts: string[] = ["0", "0", "0", "0", "0", "0", "0"];
  private hudCachedLeftMisses = "0";
  private hudCachedRightMisses = "0";
  // Digits only: the per-hand overlay draws the "%" as its own smaller glyph,
  // and the meter needs the number rather than the formatted string.
  private hudCachedLeftHandAccuracy = "100.00";
  private hudCachedRightHandAccuracy = "100.00";
  private hudCachedLeftHandAccuracyValue = 100;
  private hudCachedRightHandAccuracyValue = 100;
  private hudCachedKeyKps: string[] = [];
  private hudCachedColumnAccuracy: string[] = [];
  private hudCachedColumnAccuracyValues: number[] = [];
  // "-" until a column has enough hits for a spread; an unplayed lane must not
  // read as a steady one.
  private hudCachedColumnUr: string[] = [];
  private hudCachedColumnUrValues: (number | null)[] = [];
  private hudCachedTotalKps = "0";
  private hudCachedTotalKpsValue = 0;
  private hudCachedMaxKps = "0";
  private hudCachedMaxKpsValue = 0;


  constructor(
    canvas: HTMLCanvasElement,
    frames: ReplayFrame[],
    keyCount: number,
    notes: ManiaNote[] = [],
    options?: RendererOptions,
  ) {
    this.canvas = canvas;
    this.canvas.style.visibility = "";
    this.frames = frames;
    this.lifeBarFrames = (options?.lifeBarFrames ?? [])
      .map((frame) => ({
        time: Math.round(frame.time),
        health: Math.max(0, Math.min(1, frame.health)),
      }))
      .filter((frame) => Number.isFinite(frame.time) && Number.isFinite(frame.health))
      .sort((a, b) => a.time - b.time);
    this.keyCount = keyCount;
    this.keypressTimesByColumn = this.buildKeypressTimesByColumn();
    this.keypressTimes = this.keypressTimesByColumn.flat().sort((a, b) => a - b);
    this.hudCachedKeyKps = new Array(keyCount).fill("0");
    this.resetColumnStats();
    this.colors = COLUMN_COLORS[keyCount] || this.generateColors(keyCount);
    for (const c of this.colors) hexToNumber(c);

    const inputMods = (options?.mods ?? []).filter(Boolean);
    const mods = new Set(inputMods.map((m) => getModAcronym(m)).filter(Boolean));
    this.modAcronyms = [...mods] as string[];
    const flashlightMod = inputMods.find((m) => getModAcronym(m) === "FL");
    const speedMultiplier = Number(options?.speedMultiplier);
    this.modRate = Number.isFinite(speedMultiplier) && speedMultiplier > 0
      ? speedMultiplier
      : mods.has("DT") || mods.has("NC")
        ? 1.5
        : mods.has("HT") || mods.has("DC")
          ? 0.75
          : 1;
    this.peakKps = buildReplayPeakKps(this.keypressTimes, KEY_KPS_WINDOW_MS, this.modRate);
    this.hasHiddenMod = mods.has("HD");
    this.hasFadeInMod = mods.has("FI");
    const coverInputMod = inputMods.find((m) => getModAcronym(m) === "CO");
    this.coverMod = coverInputMod != null
      ? {
          coverage: Math.min(0.8, Math.max(0.2, parseModNumberSetting(getModSetting(coverInputMod, ["coverage"]), 0.5))),
          alongScroll: parseCoverDirectionAlongScroll(getModSetting(coverInputMod, ["direction"])),
        }
      : null;
    this.hasVisibilityMod = this.hasHiddenMod || this.hasFadeInMod || this.coverMod != null;
    this.hasFlashlightMod = mods.has("FL");
    this.flashlightComboBasedSize = parseModBooleanSetting(
      getModSetting(flashlightMod, ["combo_based_size", "comboBasedSize", "combo_based", "comboBased"]),
      false,
    );
    this.flashlightSizeMultiplier = parseModNumberSetting(
      getModSetting(flashlightMod, ["size_multiplier", "sizeMultiplier", "flashlight_size", "flashlightSize"]),
      1,
    );
    this.notes = applyManiaReplayModsToNotes(notes, keyCount, inputMods, {
      timingPoints: options?.timingPoints,
    });
    this.ruleset = getManiaReplayRuleset(options?.isLazer ?? false, [...mods], options?.isConvert ?? false, this.modRate);

    this.bpmTimingPoints = [...(options?.timingPoints ?? [])]
      .filter((point) => Number.isFinite(point.beatLength) && point.beatLength > 0)
      .sort((a, b) => a.time - b.time);
    this.backgroundImage = options?.backgroundImage ?? null;
    this.backgroundDim = options?.backgroundDim ?? 80;
    const difficultyAdjustMod = inputMods.find((m) => getModAcronym(m) === "DA");
    const overriddenOd = Number(getModSetting(difficultyAdjustMod, ["overall_difficulty", "overallDifficulty"]));
    // NaN-proof (`NaN ?? 8` stays NaN): a non-finite od poisons every hit
    // window, which disables the judgement simulation's loop guards.
    const suppliedOd = options?.od;
    this.od = Number.isFinite(overriddenOd)
      ? overriddenOd
      : suppliedOd != null && Number.isFinite(suppliedOd) ? suppliedOd : 8;
    this.showInputOverlay = options?.showInputOverlay ?? false;
    this.inputOverlayOnly = options?.inputOverlayOnly ?? false;
    this.inputOverlayColor = options?.inputOverlayColor ?? "#a855f7";
    this.inputOverlayKeyHistory = options?.inputOverlayKeyHistory ?? false;
    this.transparentBackground = options?.transparentBackground ?? false;
    this.blackPlayfield = options?.blackPlayfield ?? false;
    this.hideHud = options?.hideHud ?? false;
    this.hidePerformanceStats = options?.hidePerformanceStats ?? false;
    this.hidePlaybackInfo = options?.hidePlaybackInfo ?? false;
    this.renderViewport = options?.viewport ? { ...options.viewport } : null;
    this.renderResolution = options?.renderResolution ?? 1;
    this.liveStats = options?.liveStats ?? false;
    this.showCombo = options?.showCombo ?? false;
    this.showJudgements = options?.showJudgements ?? false;
    this.playfieldAlign = options?.playfieldAlign != null
      ? Math.max(0, Math.min(1, options.playfieldAlign))
      : null;
    this.initialCombo = Math.max(0, Math.floor(options?.initialCombo ?? 0));
    this.combo = this.initialCombo;
    this.hiddenCoverageReference = getManiaHiddenCoverageReference(this.combo);
    this.maxComboSoFar = this.combo;
    this.barePlayfield = options?.barePlayfield ?? false;
    this.fullHeightLayout = options?.viewport?.fullHeight ?? options?.fullHeightLayout ?? false;
    this.storyboardOnly = options?.storyboardOnly ?? false;
    this.showHealthBar = options?.showHealthBar ?? true;
    this.skinSettings = normalizeReplaySkinSettings(options?.skinSettings);
    this.overlaySettings = normalizeReplayOverlaySettings(options?.overlaySettings);
    if (!this.renderViewport && !options?.storyboardOnly && !options?.barePlayfield) {
      this.customMediaLayer = new ReplayCustomMediaLayer(canvas, () => {
        if (!this.destroyed && !this._isPlaying) this.render();
      });
      this.syncCustomMedia();
    } else if (this.renderViewport) {
      this.customMediaExport = new ReplayCustomMediaExportSource({ budgetBytes: options?.customMediaBudgetBytes });
      this.syncCustomMedia();
    }
    this.overlaySettingsInputSignature = JSON.stringify(this.overlaySettings);
    this.missThumbHand = normalizeReplayMissThumbHand(options?.missThumbHand);
    this.onOverlaySettingsChange = options?.onOverlaySettingsChange ?? null;
    this.onMissThumbHandChange = options?.onMissThumbHandChange ?? null;
    this.onContextLost = options?.onContextLost ?? null;
    this.onContextRestored = options?.onContextRestored ?? null;
    this.updateSkinCache();
    // Constant Speed removes every BPM/SV-driven scroll change; the renderer's
    // base scroll is already constant-time, so dropping the SVs is the mod.
    // An Etterna player scrolls at one speed whatever the BPM (a CMod) unless
    // their modifiers name an XMod or MMod, which follow it like osu!.
    this.scrollVelocities = mods.has("CS") || (options?.etterna && !etternaFollowsBpm(options.etterna.modifiers)) ? [] : options?.scrollVelocities ?? [];
    this.prepareScrollVelocities();
    this.receptorFlashTimestamps = new Array(keyCount).fill(0);
    if (options?.etterna) {
      const judge = etternaJudge(options.etterna.judge);
      const mines = (options.etterna.mines ?? []).filter((mine) => mine.column >= 0 && mine.column < keyCount).sort((a, b) => a.time - b.time);
      this.etterna = { judge, scale: etternaJudgeScale(judge), mines };
      this.etternaModifiers = options.etterna.modifiers ?? null;
    }
    this.hitWindows = this.getHitWindows();

    const frameDuration = frames.length > 0 ? frames[frames.length - 1].time : 0;
    const noteDuration = maxNoteEndTime(this.notes);
    this.notesEndTime = noteDuration;
    const replayTailGrace = this.hitWindows.miss * 1.5;
    this.totalDuration = Math.max(frameDuration, noteDuration + replayTailGrace);

    this.maxHoldDuration = 0;
    for (const n of this.notes) {
      if (n.isHold) this.maxHoldDuration = Math.max(this.maxHoldDuration, n.endTime - n.time);
    }

    const judgementBuildStart = typeof performance !== "undefined" ? performance.now() : 0;
    this.segments = buildReplaySegments(this.frames, this.keyCount, this.totalDuration);
    const simulated = this.simulateJudgements({
      lazerNoReleaseTails: mods.has("NR"),
      legacyReplayFrameRounding: options?.legacyReplayFrameRounding ?? this.ruleset.accuracyMode !== "lazer",
    });
    if (typeof performance !== "undefined") {
      this.judgementBuildMs = performance.now() - judgementBuildStart;
      // These loops run synchronously on the main thread; a multi-second run can
      // hang the tab into a "page unresponsive" kill. Flag it so we can catch
      // pathological charts and consider moving the work off-thread.
      if (this.judgementBuildMs > 1500) {
        console.warn(
          `[replay] slow judgement build: ${Math.round(this.judgementBuildMs)}ms ` +
            `(${this.notes.length} notes, ${this.frames.length} frames)`,
        );
      }
    }
    const rawStableComboEvents = this.ruleset.accuracyMode === "stable" && !this.etterna
      ? buildStableReplayComboEvents(this.notes, simulated.noteStates)
      : null;
    this.judgmentEvents = this.ruleset.accuracyMode === "lazer" && options?.expectedCounts
      ? resolveReplayJudgementEvents(simulated.events, options.expectedCounts, {
          allowLegacyScoreReconciliation: false,
          comboBreakTimes: rawStableComboEvents
            ?.filter((event) => event.kind === "break")
            .map((event) => event.time),
          lifeBarFrames: this.lifeBarFrames,
        }).events
      : simulated.events;
    // Fail detection must read the .osr's real life bar, never the simulated
    // fallback below (whose HP can legitimately die under an all-miss tail).
    this.failTime = this.computeFailTime();
    if (this.lifeBarFrames.length === 0) {
      this.lifeBarFrames = this.buildFallbackLifeBarFrames(this.judgmentEvents);
    }
    this.noteStates = simulated.noteStates;
    this.noteBlockEndTimes = buildReplayNoteBlockEndTimes(this.notes, this.noteStates);
    this.replayMasterTimeline = null;
    this.comboEvents = this.etterna
      ? this.buildEtternaComboEvents()
      : this.ruleset.accuracyMode === "stable"
      ? rawStableComboEvents ?? buildStableReplayComboEvents(this.notes, this.noteStates)
      : this.judgmentEvents.map((event) => ({
          kind: event.judgment == null || event.judgment === 6 ? "break" : "hit",
          time: event.time,
        }));
    const lastJudgementTime = this.judgmentEvents.length > 0
      ? this.judgmentEvents[this.judgmentEvents.length - 1].time
      : 0;
    this.totalDuration = Math.max(this.totalDuration, lastJudgementTime);

    // Live PP counter inputs: lazer-style timed star ratings over the same
    // post-mod note list the judgements are simulated on. Skipped where the
    // HUD can never render (chart previews, bare playfields).
    this.ppModMultiplier = getManiaPpModMultiplier([...mods]);
    this.rebuildStarRatingTimeline();
    this.buildScoreSimulator(options?.realTotalScore ?? null);

    this.buildHitsoundTimeline();

    this.setupStoryboardContainers();
    this.measureCanvas();
    this.installTextFontInvalidation();
    this.initPromise = this.initPixi();
    this.installOverlayPointerHandlers();
  }

  private installTextFontInvalidation() {
    if (typeof document === "undefined" || !document.fonts?.ready) return;
    const invalidate = () => {
      if (this.destroyed) return;
      this.textFontRevision++;
      this.lazerLeaderboard?.invalidateFonts();
      this.replayInfoOverlays?.invalidateFonts();
      this.textWidthCache.clear();
      for (const label of [...this.textPool, ...[...this.overlayLayers.values()].flatMap((layer) => layer.text.labels)] as Array<Text & { __sig?: string }>) {
        label.__sig = undefined;
        label.text = "";
      }
      for (const label of this.comboTextPool as Array<Text & { __sig?: string }>) {
        label.__sig = undefined;
        label.text = "";
      }
      if (!this._isPlaying) this.render();
    };
    void document.fonts.ready.then(invalidate);
    document.fonts.addEventListener?.("loadingdone", invalidate);
    this.removeTextFontListener = () => document.fonts.removeEventListener?.("loadingdone", invalidate);
  }

  private async initPixi() {
    // Font registration now belongs to the viewer. Explicitly load canvas-only
    // text before its first paint; a blocked font host falls back after a short
    // wait, with loadingdone invalidating cached text if it recovers later.
    await withTimeout(
      Promise.all([
        ensureReplayFontStyle(getReplayComboFontStyle(this.skinSettings.comboFontSet)),
        ...(this.ruleset.accuracyMode === "lazer" ? [
          ensureReplayFontStyle({ family: "Tracker Round, sans-serif", weight: "400" }),
          ensureReplayFontStyle({ family: "Tracker Round, sans-serif", weight: "600" }),
        ] : [
          ensureReplayFontStyle({ family: "Aller, Tahoma, sans-serif", weight: "400" }),
        ]),
      ]),
      2500,
      "Timed out loading replay fonts.",
    ).catch(() => {});
    if (this.destroyed) return;
    const app = new Application<WebGLRenderer | CanvasRenderer>();
    const width = Math.max(1, this.cssWidth);
    const height = Math.max(1, this.cssHeight);
    const contextAttributes: WebGLContextAttributes = {
      alpha: true,
      antialias: this.antialias,
      premultipliedAlpha: true,
      stencil: true,
      powerPreference: "default",
    };
    // Pixi's autoDetectRenderer probes WebGL on a throwaway canvas and
    // immediately loses that context before requesting the real one. Some
    // ANGLE/driver combinations hang the whole renderer process during that
    // create-loss-create sequence. Request the actual replay context once and
    // pass it into the renderer so Pixi never runs the destructive probe.
    const gl = this.canvas.getContext("webgl2", contextAttributes);
    // Pixi 8 takes a WebGL2 context object and nothing else. On a canvas that
    // can only do WebGL1 we still create the context here and let Pixi ask for
    // it through preferWebGLVersion: getContext hands back the context already
    // on the canvas, so the destructive probe stays skipped either way.
    const gl1 = gl ? null : this.canvas.getContext("webgl", contextAttributes);
    let renderer: WebGLRenderer | CanvasRenderer;
    if (gl || gl1) {
      const webglRenderer = new WebGLRenderer();
      await webglRenderer.init({
        canvas: this.canvas,
        context: gl,
        preferWebGLVersion: gl ? 2 : 1,
        width,
        height,
        resolution: this.dpr,
        autoDensity: true,
        antialias: this.antialias,
        backgroundAlpha: 0,
      });
      renderer = webglRenderer;
    } else {
      const canvasRenderer = new CanvasRenderer();
      await canvasRenderer.init({
        canvas: this.canvas,
        width,
        height,
        resolution: this.dpr,
        autoDensity: true,
        antialias: this.antialias,
        backgroundAlpha: 0,
      });
      renderer = canvasRenderer;
    }
    app.renderer = renderer;
    const applicationOptions = {
      canvas: this.canvas,
      width,
      height,
      resolution: this.dpr,
      autoDensity: true,
      autoStart: false,
      antialias: this.antialias,
      backgroundAlpha: 0,
    };
    Application._plugins.forEach((plugin) => plugin.init.call(app, applicationOptions));

    if (this.destroyed) {
      destroyReplayPixiApplication(app);
      return;
    }

    this.app = app;
    // Pixi's event system sets touch-action: none on the canvas; nothing here
    // uses Pixi pointer events, and a HUD-less preview must let a finger
    // scroll the page.
    if (this.hideHud) this.canvas.style.touchAction = "";
    // A GPU driver reset / VRAM pressure fires webglcontextlost; without
    // preventDefault the browser never restores the context (hard failure).
    // preventDefault opts into restoration and lets us record the event for
    // crash diagnostics.
    this.handleContextLost = (event: Event) => {
      event.preventDefault();
      const wasPlaying = this._isPlaying;
      this.resumeAfterContextRestore ||= wasPlaying;
      this.pause();
      console.error("[replay] WebGL context lost");
      this.onContextLost?.(wasPlaying);
    };
    this.handleContextRestored = () => {
      console.warn("[replay] WebGL context restored");
      if (this.destroyed) return;
      const shouldResume = this.resumeAfterContextRestore;
      this.resumeAfterContextRestore = false;
      // Pixi's listener was installed during renderer.init(), before ours, so
      // its contextChange pass has rebuilt GPU state by this point. Force the
      // first upload even for a paused replay, or restart the RAF/audio-driven
      // clock when the loss interrupted playback.
      if (shouldResume) this.play();
      else this.render(true);
      this.onContextRestored?.(shouldResume);
    };
    this.canvas.addEventListener("webglcontextlost", this.handleContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.handleContextRestored);
    app.stage.addChild(this.backgroundLayer);
    app.stage.addChild(this.storyboardBackdrop);
    app.stage.addChild(this.storyboardBackRoot);
    app.stage.addChild(this.storyboardDim);
    app.stage.addChild(this.staticGraphics);
    app.stage.addChild(this.gameplayGraphics);
    app.stage.addChild(this.gameplaySkinSprites.layer);
    this.hitLightingSprites.layer.blendMode = "add";
    app.stage.addChild(this.hitLightingSprites.layer);
    app.stage.addChild(this.flashlightGraphics);
    // Input holds must remain visible over opaque imported LN bodies.
    app.stage.addChild(this.inputOverlayGraphics);
    app.stage.addChild(this.storyboardOverlayRoot);
    app.stage.addChild(this.hudGraphics);
    app.stage.addChild(this.hudSkinSprites.layer);
    app.stage.addChild(this.textLayer);
    app.stage.addChild(this.overlayLayerRoot);
    app.stage.addChild(this.selectionGraphics);
    app.stage.addChild(this.comboTextLayer);
    // Stable's explosion washes out the names as well as the slot beneath.
    this.leaderboardEffectSprites.layer.blendMode = "add";
    app.stage.addChild(this.leaderboardEffectSprites.layer);
    this.rebuildBackgroundSprites();
    this.prewarmSkinTextures();
    this.resize();
  }

  private buildKeypressTimesByColumn(): number[][] {
    const out = Array.from({ length: this.keyCount }, () => [] as number[]);
    let previousState = 0;
    for (const frame of this.frames) {
      const rising = frame.keyState & ~previousState;
      if (rising !== 0) {
        for (let col = 0; col < this.keyCount; col++) {
          if ((rising & (1 << col)) !== 0) out[col].push(frame.time);
        }
      }
      previousState = frame.keyState;
    }
    return out;
  }

  // A failed replay's life bar graph ends at zero and its inputs stop well
  // before the chart does. Both must hold: a pass whose graph merely ends
  // low, or a file with a truncated graph, is not a fail.
  private computeFailTime(): number | null {
    const lifeFrames = this.lifeBarFrames;
    if (lifeFrames.length === 0) return null;
    if (lifeFrames[lifeFrames.length - 1].health > 0.001) return null;
    const lastInputTime = this.frames.length > 0 ? this.frames[this.frames.length - 1].time : 0;
    const lastNoteTime = maxNoteEndTime(this.notes);
    if (lastNoteTime > 0 && lastInputTime >= lastNoteTime - 1500) return null;
    // Walk back to where the terminal zero-health run starts.
    let failAt = lifeFrames[lifeFrames.length - 1].time;
    for (let i = lifeFrames.length - 1; i >= 0 && lifeFrames[i].health <= 0.001; i--) {
      failAt = lifeFrames[i].time;
    }
    return failAt > 0 ? failAt : null;
  }

  getFailTime(): number | null {
    return this.failTime;
  }

  // The ingame leaderboard's static rows: the map's top scores (already
  // scaled to the judging client's scoring). Stable omits the watched play;
  // lazer includes existing plays and breaks ties ahead of the watched row.
  setLeaderboard(entries: ReplayLeaderboardEntry[], playerName: string, options: ReplayLeaderboardOptions = {}) {
    this.leaderboardEntries = entries
      .filter((entry) => entry && typeof entry.name === "string" && Number.isFinite(entry.score) && entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50);
    this.leaderboardPlayerName = playerName;
    this.leaderboardOptions = { ...options };
    this.lazerLeaderboard?.reset();
    this.leaderboardSlotYs.clear();
    this.leaderboardPrevRank = null;
    this.suppressOvertakeFlash = true;
    if (this.ruleset.accuracyMode === "lazer") {
      const urls = new Set(this.getLeaderboardAvatarUrls());
      for (const src of this.leaderboardAvatarLoads.keys()) {
        if (!urls.has(src)) {
          releaseStoryboardTexture(src);
          this.leaderboardAvatarLoads.delete(src);
        }
      }
      for (const src of urls) {
        if (this.leaderboardAvatarLoads.has(src)) continue;
        // Share the existing refcounted image store with storyboards: it
        // handles extensionless URLs and keeps concurrent exports alive.
        this.leaderboardAvatarLoads.set(src, retainStoryboardTexture(src, () => {
          if (!this.destroyed) this.render();
        }));
      }
    }
    if (!this._isPlaying) this.render();
  }

  private getLeaderboardAvatarUrls(): string[] {
    return [...new Set([LAZER_LEADERBOARD.guestAvatar, this.leaderboardOptions.playerAvatarUrl, ...this.leaderboardEntries.map((entry) => entry.avatarUrl)]
      .filter((src): src is string => Boolean(src)))];
  }

  async leaderboardReady(): Promise<void> {
    await Promise.allSettled(this.leaderboardAvatarLoads.values());
  }

  // Tab toggles the scoreboard, like ingame. Rank tracking stays live while
  // hidden so re-showing it never fires a stale overtake flash.
  // Map and player details for the info overlays. Images go through the same
  // refcounted store as the leaderboard avatars.
  setReplayInfo(info: ReplayInfoData) {
    this.replayInfo = info;
    const urls = new Set(this.getReplayInfoImageUrls());
    for (const src of this.replayInfoImageLoads.keys()) {
      if (!urls.has(src)) {
        releaseStoryboardTexture(src);
        this.replayInfoImageLoads.delete(src);
      }
    }
    for (const src of urls) {
      if (this.replayInfoImageLoads.has(src)) continue;
      this.replayInfoImageLoads.set(src, retainStoryboardTexture(src, () => {
        if (!this.destroyed && !this._isPlaying) this.render();
      }));
    }
    if (!this._isPlaying) this.render();
  }

  private getReplayInfoImageUrls(): string[] {
    const { map, player } = this.replayInfo;
    return [
      map?.backgroundUrl,
      map?.dan?.imageUrl,
      player?.coverUrl,
      player ? player.avatarUrl ?? LAZER_LEADERBOARD.guestAvatar : undefined,
      getReplayInfoFlagUrl(player?.countryCode),
    ].filter((src): src is string => Boolean(src));
  }

  async replayInfoReady(): Promise<void> {
    await Promise.allSettled(this.replayInfoImageLoads.values());
  }

  setLeaderboardVisible(visible: boolean) {
    if (this.leaderboardHidden === !visible) return;
    this.leaderboardHidden = !visible;
    this.animateLazerLeaderboard(100);
    if (!this._isPlaying) this.render();
  }

  private animateLazerLeaderboard(durationMs: number) {
    if (!this.lazerLeaderboard || this.destroyed || this._isPlaying || this.lazerLeaderboardFrameTime != null) return;
    if (this.lazerLeaderboardFadeRaf != null) cancelAnimationFrame(this.lazerLeaderboardFadeRaf);
    const finishAt = performance.now() + durationMs;
    // Start the transition now so its last frame reaches the target exactly.
    this.render();
    const redraw = () => {
      this.lazerLeaderboardFadeRaf = null;
      if (this.destroyed || this._isPlaying || this.lazerLeaderboardFrameTime != null) return;
      this.render();
      if (performance.now() < finishAt) this.lazerLeaderboardFadeRaf = requestAnimationFrame(redraw);
    };
    this.lazerLeaderboardFadeRaf = requestAnimationFrame(redraw);
  }

  // Live watcher count shown osu!-style above the scoreboard.
  setSpectatorCount(count: number) {
    if (this.spectatorCount === count) return;
    this.spectatorCount = count;
    if (!this._isPlaying) this.render();
  }

  // The watchers who asked to be named, in arrival order. Everyone else in the
  // room is only part of the count above. The whole list is kept, not just the
  // drawable part: the label needs the total to say how many it left out.
  setSpectatorNames(names: string[]) {
    const next = names.slice(0, MAX_SPECTATOR_NAMES_KNOWN);
    if (next.length === this.spectatorNames.length && next.every((name, i) => name === this.spectatorNames[i])) return;
    this.spectatorNames = next;
    if (!this._isPlaying) this.render();
  }

  private generateColors(n: number): string[] {
    return Array.from({ length: n }, (_, i) => `#${Math.floor(0xffffff * (0.45 + 0.55 * Math.sin((i / n) * Math.PI))).toString(16).padStart(6, "0")}`);
  }

  private resetColumnStats() {
    this.columnJudgmentCounts = Array.from({ length: this.keyCount }, () => [0, 0, 0, 0, 0, 0, 0]);
    this.columnHits = new Array(this.keyCount).fill(0);
    this.columnOffsetSums = new Array(this.keyCount).fill(0);
    this.columnOffsetSumSqs = new Array(this.keyCount).fill(0);
    this.hudCachedColumnAccuracy = new Array(this.keyCount).fill("100.0");
    this.hudCachedColumnAccuracyValues = new Array(this.keyCount).fill(100);
    this.hudCachedColumnUr = new Array(this.keyCount).fill("-");
    this.hudCachedColumnUrValues = new Array(this.keyCount).fill(null);
  }

  private recomputeStatsUpTo(time: number) {
    this.statsScanIndex = 0;
    this.comboScanIndex = 0;
    this.combo = this.initialCombo;
    this.maxComboSoFar = this.combo;
    this.comboAnimationValue = 0;
    this.comboAnimationTime = -Infinity;
    this.comboAnimationKind = null;
    this.judgmentCounts = [0, 0, 0, 0, 0, 0, 0];
    this.scoreSimulator?.reset();
    // A seek re-derives the leaderboard rank from scratch; that jump is not
    // an overtake.
    this.suppressOvertakeFlash = true;
    this.leftHandMisses = 0;
    this.rightHandMisses = 0;
    this.leftHandJudgmentCounts = [0, 0, 0, 0, 0, 0, 0];
    this.rightHandJudgmentCounts = [0, 0, 0, 0, 0, 0, 0];
    this.resetColumnStats();
    this.recentHitOffsets = [];
    this.recentHitTimes = [];
    this.hitErrorAvgDisplayed = null;
    this.urSum = 0;
    this.urSumSq = 0;
    this.totalHits = 0;
    this.totalHitOffsetSum = 0;
    this.totalHitOffsetSumSq = 0;
    this.earlyHits = 0;
    this.lateHits = 0;
    this.lastJudgment = 0;
    this.lastJudgmentTime = 0;
    this.keyStateCursor = 0;
    this.etternaWifePoints = 0;
    this.etternaWifeNotes = 0;
    this.etternaMineCursor = 0;
    this.resetHitsoundCursors(time);
    this.advanceStats(time);
  }

  /**
   * The whole run's hitsound timeline, resolved once. Video export needs
   * every press ahead of time rather than as the clock crosses it, and it
   * must be the same selection live playback makes, so this reuses the
   * anchors and the press cursors' own lookup instead of re-deriving them.
   */
  getHitsoundSchedule(): ReplayHitsoundSchedule {
    const presses: ReplayHitsoundSchedulePress[] = [];
    for (let col = 0; col < this.keyCount; col++) {
      const anchors = this.hitsoundAnchorsByColumn[col] ?? [];
      for (const pressTime of this.keypressTimesByColumn[col] ?? []) {
        const anchor = selectHitsoundAnchor(anchors, pressTime, this.hitWindows.miss);
        if (anchor && anchor.plays.length > 0) presses.push({ timeMs: pressTime, plays: anchor.plays });
      }
    }
    presses.sort((a, b) => a.timeMs - b.timeMs);
    return { presses, comboBreakTimesMs: [...this.comboBreakSoundTimes] };
  }

  setHitsoundTrigger(trigger: ReplayHitsoundTrigger | null) {
    this.hitsoundTrigger = trigger;
    // Skip everything up to the current position so attaching mid-playback
    // doesn't fire a backlog of sounds.
    this.resetHitsoundCursors(this.currentTime);
  }

  private buildHitsoundTimeline() {
    this.hitsoundAnchorsByColumn = buildHitsoundAnchorsByColumn(
      this.notes,
      this.noteStates,
      this.keyCount,
      this.hitWindows.miss,
      this.ruleset.isConvert,
    );
    this.comboBreakSoundTimes = this.etterna ? [] : buildComboBreakSoundTimes(this.comboEvents, this.initialCombo);
    this.resetHitsoundCursors(this.currentTime);
  }

  // Position the hitsound cursors just past `time` without firing anything.
  private resetHitsoundCursors(time: number) {
    this.hitsoundPressCursors = Array.from({ length: this.keyCount }, (_, col) => {
      const presses = this.keypressTimesByColumn[col] ?? [];
      let lo = 0;
      let hi = presses.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (presses[mid] <= time) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    });

    const breaks = this.comboBreakSoundTimes;
    let lo = 0;
    let hi = breaks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (breaks[mid] <= time) lo = mid + 1;
      else hi = mid;
    }
    this.comboBreakSoundCursor = lo;

    const mineHits = this.etterna ? this.etternaMineHits : [];
    lo = 0;
    hi = mineHits.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (mineHits[mid].at <= time) lo = mid + 1;
      else hi = mid;
    }
    this.etternaMineSoundCursor = lo;
  }

  // Fire key/combo-break sounds for events crossed since the last frame.
  private fireHitsounds() {
    const trigger = this.hitsoundTrigger;
    if (!trigger) return;
    const time = this.currentTime;

    for (let col = 0; col < this.keyCount; col++) {
      const presses = this.keypressTimesByColumn[col] ?? [];
      let cursor = this.hitsoundPressCursors[col] ?? presses.length;
      while (cursor < presses.length && presses[cursor] <= time) {
        const pressTime = presses[cursor];
        cursor++;
        if (time - pressTime > HITSOUND_MAX_LATENESS_MS * this.playbackSpeed * this.modRate) continue;
        const anchor = selectHitsoundAnchor(this.hitsoundAnchorsByColumn[col] ?? [], pressTime, this.hitWindows.miss);
        if (anchor && anchor.plays.length > 0) trigger.playSamples(anchor.plays);
      }
      this.hitsoundPressCursors[col] = cursor;
    }

    while (
      this.comboBreakSoundCursor < this.comboBreakSoundTimes.length &&
      this.comboBreakSoundTimes[this.comboBreakSoundCursor] <= time
    ) {
      const breakTime = this.comboBreakSoundTimes[this.comboBreakSoundCursor];
      this.comboBreakSoundCursor++;
      if (time - breakTime > HITSOUND_MAX_LATENESS_MS * this.playbackSpeed * this.modRate) continue;
      trigger.playComboBreak();
    }

    while (this.etterna && this.etternaMineSoundCursor < this.etternaMineHits.length && this.etternaMineHits[this.etternaMineSoundCursor].at <= time) {
      const hitTime = this.etternaMineHits[this.etternaMineSoundCursor].at;
      this.etternaMineSoundCursor++;
      if (time - hitTime > HITSOUND_MAX_LATENESS_MS * this.playbackSpeed * this.modRate) continue;
      trigger.playMine?.();
    }
  }

  private advanceStats(upToTime?: number) {
    const time = upToTime ?? this.currentTime;
    while (this.statsScanIndex < this.judgmentEvents.length) {
      const event = this.judgmentEvents[this.statsScanIndex];
      if (event.time > time) break;

      if (this.etterna) this.addEtternaWife(event);

      if (event.judgment == null) {
        this.statsScanIndex++;
        continue;
      }

      if (event.judgment > 0) {
        this.judgmentCounts[event.judgment]++;
        this.scoreSimulator?.applyJudgment(event.judgment);
        const hand = getReplayHandForColumn(event.column, this.keyCount, this.missThumbHand);
        if (hand === "left") this.leftHandJudgmentCounts[event.judgment]++;
        if (hand === "right") this.rightHandJudgmentCounts[event.judgment]++;
        if (event.judgment === 6 && hand === "left") this.leftHandMisses++;
        if (event.judgment === 6 && hand === "right") this.rightHandMisses++;
        const columnCounts = this.columnJudgmentCounts[event.column];
        if (columnCounts) columnCounts[event.judgment]++;
      }

      if (event.judgment <= 5) {
        const offset = event.offsetMs;
        if (this.columnHits[event.column] !== undefined) {
          this.columnHits[event.column]++;
          this.columnOffsetSums[event.column] += offset;
          this.columnOffsetSumSqs[event.column] += offset * offset;
        }
        this.recentHitOffsets.push(offset);
        this.recentHitTimes.push(event.time);
        this.urSum += offset;
        this.urSumSq += offset * offset;
        this.totalHits++;
        this.totalHitOffsetSum += offset;
        this.totalHitOffsetSumSq += offset * offset;
        if (offset < 0) this.earlyHits++;
        else if (offset > 0) this.lateHits++;
        if (this.recentHitOffsets.length > 40) {
          const removed = this.recentHitOffsets.shift()!;
          this.recentHitTimes.shift();
          this.urSum -= removed;
          this.urSumSq -= removed * removed;
        }
      }

      this.lastJudgment = event.judgment;
      this.lastJudgmentTime = event.time;
      this.statsScanIndex++;
    }

    while (this.etterna && this.etternaMineCursor < this.etternaMineHits.length && this.etternaMineHits[this.etternaMineCursor].at <= time) {
      this.etternaWifePoints += WIFE3_MINE_WEIGHT;
      this.etternaMineCursor++;
    }

    while (this.comboScanIndex < this.comboEvents.length) {
      const event = this.comboEvents[this.comboScanIndex];
      if (event.time > time) break;

      if (event.kind === "break") {
        if (this.combo > 0) {
          this.comboAnimationValue = this.combo;
          this.comboAnimationTime = event.time;
          this.comboAnimationKind = "break";
        }
        this.combo = 0;
      } else {
        this.combo++;
        this.maxComboSoFar = Math.max(this.maxComboSoFar, this.combo);
        this.comboAnimationValue = this.combo;
        this.comboAnimationTime = event.time;
        this.comboAnimationKind = "hit";
      }

      this.comboScanIndex++;
    }
  }

  private getAccuracy(): number {
    if (this.etterna) {
      return this.etternaWifeNotes > 0 ? (this.etternaWifePoints / (WIFE3_MAX_POINTS * this.etternaWifeNotes)) * 100 : 100;
    }
    return calculateReplayAccuracy(this.judgmentCounts, this.ruleset.accuracyMode);
  }

  private getHitWindows(): ManiaReplayHitWindows {
    if (!this.etterna) return getManiaReplayHitWindows(this.od, this.ruleset);
    // Etterna's windows are real time; the judge works in chart time.
    const [w1, w2, w3, w4, w5] = etternaWindowsMs(this.etterna.judge).map((ms) => ms * this.modRate);
    return { perfect: w1, great: w2, good: w3, ok: w4, meh: w5, miss: ETTERNA_MISS_WINDOW_MS * this.modRate };
  }

  private simulateJudgements(params: { lazerNoReleaseTails?: boolean; legacyReplayFrameRounding: boolean }) {
    if (this.etterna) {
      const judged = simulateEtternaJudgements(this.notes, this.segments, this.keyCount, {
        rate: this.modRate,
        judge: this.etterna.judge,
        mines: this.etterna.mines,
        timingPoints: this.bpmTimingPoints,
        recorded: this.etternaRecorded,
      });
      const byKey = new Map<string, number>();
      this.etterna.mines.forEach((mine, index) => byKey.set(`${mine.column}:${mine.time}`, index));
      this.etternaMineHits = [];
      this.etternaMineHitAt = new Map();
      for (const hit of judged.mineHits) {
        const mine = byKey.get(`${hit.column}:${hit.mineTime}`);
        if (mine == null) continue;
        this.etternaMineHits.push({ mine, at: hit.at });
        this.etternaMineHitAt.set(mine, hit.at);
      }
      return judged;
    }
    return simulateManiaReplayJudgements(this.notes, this.segments, this.keyCount, this.hitWindows, this.ruleset.accuracyMode, {
      lazerNoReleaseTails: params.lazerNoReleaseTails,
      legacyReplayFrameRounding: params.legacyReplayFrameRounding,
      speedMultiplier: this.ruleset.speedMultiplier,
    });
  }

  // Etterna keeps a combo through a Great (W3); a Good, a Bad, a miss or a
  // dropped hold breaks it. Mines leave it alone.
  private buildEtternaComboEvents(): ReplayComboEvent[] {
    return this.judgmentEvents.map((event) => ({
      kind: event.judgment != null && event.judgment <= 3 ? "hit" : "break",
      time: event.time,
    }));
  }

  private addEtternaWife(event: ReplayJudgementEvent) {
    if (event.judgment == null) {
      if (event.part === "hold-break") this.etternaWifePoints += WIFE3_HOLD_DROP_WEIGHT;
      return;
    }
    if (event.judgment < 1 || !this.etterna) return;
    this.etternaWifeNotes++;
    this.etternaWifePoints += event.judgment === 6
      ? WIFE3_MISS_WEIGHT
      : wife3Points(event.offsetMs / this.modRate, this.etterna.scale);
  }

  /** The Etterna play's tallies up to now, or null for an osu! play. */
  getEtternaStats(): ReplayEtternaStats | null {
    if (!this.etterna) return null;
    const time = this.currentTime;
    const counts: ReplayEtternaStats["counts"] = [0, 0, 0, 0, 0, 0];
    const offsets: ReplayEtternaStats["offsets"] = [];
    let pointsJ4 = 0;
    let points = 0;
    let notes = 0;
    let holdTotal = 0;
    let holdsDropped = 0;
    // A failed play never reached its later holds and mines: only the ones up
    // to its end count as held or avoided.
    let holdsReached = 0;
    for (const note of this.notes) {
      if (!note.isHold || !(note.endTime > note.time)) continue;
      holdTotal++;
      if (note.endTime <= time) holdsReached++;
    }
    for (const event of this.judgmentEvents) {
      if (event.time > time) break;
      if (event.judgment == null) {
        if (event.part === "hold-break") {
          const held = this.notes[event.noteIndex];
          if (!held || held.endTime <= time) holdsDropped++;
          points += WIFE3_HOLD_DROP_WEIGHT;
          pointsJ4 += WIFE3_HOLD_DROP_WEIGHT;
        }
        continue;
      }
      if (event.judgment < 1) continue;
      counts[event.judgment - 1]++;
      notes++;
      const real = event.judgment === 6 ? null : event.offsetMs / this.modRate;
      points += real == null ? WIFE3_MISS_WEIGHT : wife3Points(real, this.etterna.scale);
      pointsJ4 += real == null ? WIFE3_MISS_WEIGHT : wife3Points(real, 1);
      offsets.push({ time: this.notes[event.noteIndex]?.time ?? event.time, column: event.column, offsetMs: real });
    }
    let minesHit = 0;
    const minesHitAt: ReplayEtternaStats["minesHitAt"] = [];
    for (const hit of this.etternaMineHits) {
      if (hit.at > time) continue;
      minesHit++;
      const mine = this.etterna.mines[hit.mine];
      if (mine) minesHitAt.push({ time: mine.time, column: mine.column });
    }
    const timeline: ReplayEtternaStats["timeline"] = [];
    for (const event of this.judgmentEvents) {
      if (event.time > time) break;
      if (event.judgment == null) {
        if (event.part === "hold-break") timeline.push({ time: event.time, kind: "drop" });
      } else if (event.judgment >= 1) {
        timeline.push({ time: event.time, kind: "tap", judgment: event.judgment });
      }
    }
    for (const hit of this.etternaMineHits) if (hit.at <= time) timeline.push({ time: hit.at, kind: "mine" });
    timeline.sort((a, b) => a.time - b.time);
    points += WIFE3_MINE_WEIGHT * minesHit;
    pointsJ4 += WIFE3_MINE_WEIGHT * minesHit;
    const percent = (value: number) => (notes > 0 ? (value / (WIFE3_MAX_POINTS * notes)) * 100 : 100);
    return {
      judge: this.etterna.judge,
      wife: percent(points),
      wifeJ4: percent(pointsJ4),
      counts,
      holds: { total: holdTotal, held: Math.max(0, holdsReached - holdsDropped) },
      mines: { total: this.etterna.mines.length, hit: minesHit, reached: this.etterna.mines.filter((mine) => mine.time <= time).length },
      maxCombo: this.maxComboSoFar,
      offsets,
      timeline,
      minesHitAt,
      chartEnd: this.notesEndTime,
      rate: this.modRate,
      keyCount: this.keyCount,
    };
  }

  private rebuildStarRatingTimeline() {
    this.starRatingTimeline = (this.hideHud || this.barePlayfield) && !this.liveStats
      ? []
      : calculateManiaStarRatingTimeline(this.notes, this.keyCount, this.modRate);
  }

  // The HUD score counter: replays the whole judgement stream once at build
  // time to learn the simulated final, pins that to the real score when one
  // is known, then rewinds so advanceStats can feed it incrementally.
  private buildScoreSimulator(realTotalScore: number | null) {
    if ((this.hideHud || this.barePlayfield) && !this.liveStats) {
      this.scoreSimulator = null;
      return;
    }
    let totalJudgements = 0;
    for (const event of this.judgmentEvents) {
      if (event.judgment != null && event.judgment > 0) totalJudgements++;
    }
    // The run's SS ceiling: every judgement a MAX against the finished chart's
    // stars. Constant for the run, so price it once here.
    this.maxPp = totalJudgements > 0 && this.starRatingTimeline.length > 0
      ? calculateManiaPp({
          starRating: this.starRatingTimeline[this.starRatingTimeline.length - 1].stars,
          counts: { perfect: totalJudgements, great: 0, good: 0, ok: 0, meh: 0, miss: 0 },
          modMultiplier: this.ppModMultiplier,
        })
      : 0;
    if (totalJudgements === 0) {
      this.scoreSimulator = null;
      return;
    }
    const simulator = createManiaScoreSimulator({
      mode: this.ruleset.accuracyMode,
      totalJudgements,
      mods: this.modAcronyms,
      rate: this.modRate,
    });
    for (const event of this.judgmentEvents) {
      if (event.judgment != null && event.judgment > 0) simulator.applyJudgment(event.judgment);
    }
    simulator.setScale(getScoreScaleToReal(simulator.value, realTotalScore));
    simulator.reset();
    this.scoreSimulator = simulator;
  }

  // PP as if the map ended at the playback clock: current judgement counts
  // against the star rating of the chart processed so far. Same recipe as
  // lazer's PerformancePointsCounter (timed difficulty attributes + the
  // score's live statistics), which keys its lookup by the judged object's
  // end time; the playback clock lands on the same timeline point.
  private getPp(): number {
    const timeline = this.starRatingTimeline;
    if (timeline.length === 0) return 0;
    const time = this.currentTime;
    let lo = 0;
    let hi = timeline.length - 1;
    let index = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timeline[mid].time <= time) {
        index = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const c = this.judgmentCounts;
    return calculateManiaPp({
      starRating: timeline[index].stars,
      counts: { perfect: c[1], great: c[2], good: c[3], ok: c[4], meh: c[5], miss: c[6] },
      modMultiplier: this.ppModMultiplier,
    });
  }

  private formatAccuracy(value: number): string {
    return `${value.toFixed(2)}%`;
  }

  private updateHudSnapshotIfNeeded(force = false) {
    if ((this.hideHud || this.barePlayfield) && !this.liveStats) return;
    const elapsed = performance.now() - this.hudSnapshotTime;
    if (!force && elapsed < 50 && Number.isFinite(this.hudSnapshotTime)) return;
    this.hudSnapshotTime = performance.now();

    const scoreValue = this.scoreSimulator?.value ?? 0;
    this.hudCachedScore = this.ruleset.accuracyMode !== "lazer"
      ? formatStableScore(scoreValue)
      : formatLazerScore(scoreValue);
    this.hudCachedAccuracy = this.formatAccuracy(this.getAccuracy());
    this.hudCachedPp = `${Math.round(this.getPp())}pp`;
    this.hudCachedUr = String(Math.round(this.getUr()));
    // A live lead-in runs before 0:00; it counts up to it as -0:02, -0:01.
    const wallTime = this.currentTime / this.modRate;
    const wallSeconds = wallTime < 0 ? Math.ceil(-wallTime / 1000) : Math.floor(wallTime / 1000);
    const mins = Math.floor(wallSeconds / 60);
    const secs = String(wallSeconds % 60).padStart(2, "0");
    this.hudCachedTime = `${wallTime < 0 && wallSeconds > 0 ? "-" : ""}${mins}:${secs}`;
    for (let i = 1; i < this.judgmentCounts.length; i++) {
      const v = String(this.judgmentCounts[i]);
      if (this.hudCachedJudgmentCounts[i] !== v) this.hudCachedJudgmentCounts[i] = v;
    }
    this.hudCachedLeftMisses = String(this.leftHandMisses);
    this.hudCachedRightMisses = String(this.rightHandMisses);
    this.hudCachedLeftHandAccuracyValue = calculateReplayAccuracy(
      this.leftHandJudgmentCounts,
      this.ruleset.accuracyMode,
    );
    this.hudCachedRightHandAccuracyValue = calculateReplayAccuracy(
      this.rightHandJudgmentCounts,
      this.ruleset.accuracyMode,
    );
    this.hudCachedLeftHandAccuracy = this.hudCachedLeftHandAccuracyValue.toFixed(2);
    this.hudCachedRightHandAccuracy = this.hudCachedRightHandAccuracyValue.toFixed(2);
    let totalKps = 0;
    for (let col = 0; col < this.keyCount; col++) {
      const keyKps = this.getKeyKps(col, this.currentTime);
      totalKps += keyKps;
      const v = this.formatKeyKps(keyKps);
      if (this.hudCachedKeyKps[col] !== v) this.hudCachedKeyKps[col] = v;
    }
    this.updateColumnStatSnapshot();
    this.hudCachedTotalKpsValue = Math.round(totalKps);
    this.hudCachedTotalKps = this.formatKeyKps(totalKps);
    this.hudCachedMaxKpsValue = Math.round(this.getMaxKpsUpTo(this.currentTime));
    this.hudCachedMaxKps = this.formatKeyKps(this.hudCachedMaxKpsValue);
  }

  private updateColumnStatSnapshot() {
    for (let col = 0; col < this.keyCount; col++) {
      const accuracy = calculateReplayAccuracy(this.columnJudgmentCounts[col] ?? [], this.ruleset.accuracyMode);
      this.hudCachedColumnAccuracyValues[col] = accuracy;
      // One decimal: five digits per finger is already the widest cell a 10K
      // strip can carry without the numbers touching.
      this.hudCachedColumnAccuracy[col] = accuracy.toFixed(1);
      const ur = this.getColumnUr(col);
      this.hudCachedColumnUrValues[col] = ur;
      this.hudCachedColumnUr[col] = ur == null ? "-" : String(Math.round(ur));
    }
  }

  private updateSkinCache() {
    this.skinProfile = getReplaySkinProfile(this.skinSettings, this.keyCount);
    this.barTapColors = Array.from(
      { length: this.keyCount },
      (_, col) => this.skinProfile.tapColors[col] || this.colors[col],
    );
    this.circleTapColors = Array.from(
      { length: this.keyCount },
      (_, col) => this.skinProfile.tapColors[col] || this.skinProfile.tapColor,
    );
    this.circleLnHeadColors = Array.from(
      { length: this.keyCount },
      (_, col) => this.skinProfile.lnHeadColors[col] || this.skinProfile.lnHeadColor,
    );
    // Start the tail caps' alpha reads now rather than on the first frame that
    // draws a hold: whether a cap has any art at all decides the hold's whole
    // length, and a read landing mid-playback would visibly resize LNs.
    this.skinJudgements = getReplaySkinJudgementArt(this.skinProfile);
    for (const column of this.skinProfile.assets.columns) {
      if (column?.lnTail) readLnTailArtTop(column.lnTail.src);
    }
  }

  // Which thumb plays the middle lane of an odd keymode. The L/R miss and
  // per-hand accuracy overlays read it, so switching only re-tallies the
  // hand-local stats seen so far instead of replaying the whole run's stats.
  setMissThumbHand(hand: ReplayThumbHand) {
    const normalized = normalizeReplayMissThumbHand(hand);
    if (this.missThumbHand === normalized) return;
    this.missThumbHand = normalized;
    this.recomputeHandStats();
    this.updateHudSnapshotIfNeeded(true);
    if (!this._isPlaying) this.render();
  }

  private recomputeHandStats() {
    this.leftHandMisses = 0;
    this.rightHandMisses = 0;
    this.leftHandJudgmentCounts = [0, 0, 0, 0, 0, 0, 0];
    this.rightHandJudgmentCounts = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < this.statsScanIndex; i++) {
      const event = this.judgmentEvents[i];
      if (event.judgment == null || event.judgment <= 0) continue;
      const hand = getReplayHandForColumn(event.column, this.keyCount, this.missThumbHand);
      if (hand === "left") this.leftHandJudgmentCounts[event.judgment]++;
      if (hand === "right") this.rightHandJudgmentCounts[event.judgment]++;
      if (event.judgment === 6 && hand === "left") this.leftHandMisses++;
      if (event.judgment === 6 && hand === "right") this.rightHandMisses++;
    }
  }

  private getUr(): number {
    const n = this.recentHitOffsets.length;
    if (n < 2) return 0;
    const mean = this.urSum / n;
    const variance = Math.max(0, this.urSumSq / n - mean * mean);
    return Math.sqrt(variance) * 10;
  }

  // Null until the column has a spread to measure: two hits is the least that
  // can have any, and one stray note must not read as a UR.
  private getColumnUr(column: number): number | null {
    const n = this.columnHits[column] ?? 0;
    if (n < 2) return null;
    const mean = this.columnOffsetSums[column] / n;
    const variance = Math.max(0, this.columnOffsetSumSqs[column] / n - mean * mean);
    return Math.sqrt(variance) * 10;
  }

  private getKeyKps(column: number, time: number): number {
    const presses = this.keypressTimesByColumn[column];
    if (!presses?.length) return 0;
    const windowStart = Math.max(0, time - this.getKpsWindowGameMs());
    const start = this.lowerBound(presses, windowStart);
    const end = this.upperBound(presses, time);
    return Math.max(0, end - start) * (1000 / KEY_KPS_WINDOW_MS);
  }

  private getMaxKpsUpTo(time: number): number {
    return replayPeakKpsAt(this.keypressTimes, this.peakKps, time, KEY_KPS_WINDOW_MS);
  }

  private getKpsWindowGameMs(): number {
    return KEY_KPS_WINDOW_MS * this.modRate;
  }

  private formatKeyKps(kps: number): string {
    return String(Math.round(kps));
  }

  private getKpsOverlayColor(kps: number): string {
    if (kps >= 20) return "#ff2f3e";
    if (kps >= 15) return "#ff8a22";
    if (kps >= 10) return "#ffd43b";
    if (kps >= 8) return "#40c8ff";
    return "#ffffff";
  }

  private prepareScrollVelocities() {
    const points = this.scrollVelocities
      .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.multiplier) && point.multiplier > 0)
      .map((point) => ({
        time: point.time,
        multiplier: Math.max(0.01, Math.min(20, point.multiplier)),
      }))
      .sort((a, b) => a.time - b.time);

    const collapsed: ManiaScrollVelocity[] = [];
    for (const point of points) {
      const previous = collapsed[collapsed.length - 1];
      if (previous && previous.time === point.time) {
        previous.multiplier = point.multiplier;
      } else {
        collapsed.push(point);
      }
    }

    if (collapsed.length === 0) {
      collapsed.unshift({ time: 0, multiplier: 1 });
    } else if (collapsed[0].time > 0) {
      const firstNoteTime = this.notes[0]?.time ?? Number.POSITIVE_INFINITY;
      const initialMultiplier = collapsed[0].time <= firstNoteTime ? collapsed[0].multiplier : 1;
      collapsed.unshift({ time: 0, multiplier: initialMultiplier });
    }

    this.scrollVelocityTimes = collapsed.map((point) => point.time);
    this.scrollVelocityMultipliers = collapsed.map((point) => point.multiplier);
    this.scrollVelocityCumulative = new Array(collapsed.length).fill(0);
    let minMultiplier = 1;
    for (const multiplier of this.scrollVelocityMultipliers) minMultiplier = Math.min(minMultiplier, multiplier);
    this.scrollVelocityMinMultiplier = minMultiplier;

    const zeroIndex = this.findScrollVelocityIndex(0);
    this.scrollVelocityCumulative[zeroIndex] = -this.integrateScrollDistance(this.scrollVelocityTimes[zeroIndex], 0, zeroIndex);

    for (let i = zeroIndex + 1; i < collapsed.length; i++) {
      this.scrollVelocityCumulative[i] = this.scrollVelocityCumulative[i - 1]
        + (this.scrollVelocityTimes[i] - this.scrollVelocityTimes[i - 1]) * this.scrollVelocityMultipliers[i - 1];
    }

    for (let i = zeroIndex - 1; i >= 0; i--) {
      this.scrollVelocityCumulative[i] = this.scrollVelocityCumulative[i + 1]
        - (this.scrollVelocityTimes[i + 1] - this.scrollVelocityTimes[i]) * this.scrollVelocityMultipliers[i];
    }
  }

  private findScrollVelocityIndex(time: number): number {
    const times = this.scrollVelocityTimes;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= time) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private integrateScrollDistance(start: number, end: number, startIndex = this.findScrollVelocityIndex(start)): number {
    if (end <= start) return 0;
    let distance = 0;
    let cursor = start;
    let index = startIndex;

    while (index + 1 < this.scrollVelocityTimes.length && this.scrollVelocityTimes[index + 1] < end) {
      const nextTime = Math.max(cursor, this.scrollVelocityTimes[index + 1]);
      distance += (nextTime - cursor) * this.scrollVelocityMultipliers[index];
      cursor = nextTime;
      index++;
    }

    distance += (end - cursor) * this.scrollVelocityMultipliers[index];
    return distance;
  }

  private getScrollPosition(time: number): number {
    const index = this.findScrollVelocityIndex(time);
    return this.scrollVelocityCumulative[index]
      + (time - this.scrollVelocityTimes[index]) * this.scrollVelocityMultipliers[index];
  }

  private measureCanvas() {
    if (this.renderViewport) {
      this.cssWidth = this.renderViewport.width;
      this.cssHeight = this.renderViewport.height;
      this.fullscreenLayout = this.renderViewport.fullscreen;
      this.dpr = this.renderResolution;
      this.antialias = !this.renderViewport.coarsePointer;
      this.canvas.style.width = `${this.cssWidth}px`;
      this.canvas.style.height = `${this.cssHeight}px`;
      return;
    }
    const fullscreenParent = this.canvas.parentElement?.dataset.replayFullscreen === "true"
      ? this.canvas.parentElement
      : null;
    this.fullscreenLayout = fullscreenParent != null;
    if (!fullscreenParent) {
      this.canvas.style.width = "";
      this.canvas.style.height = "";
    }
    const rect = this.canvas.getBoundingClientRect();
    const parentRect = fullscreenParent?.getBoundingClientRect();
    const coarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const dprCap = coarsePointer ? MOBILE_REPLAY_DPR_CAP : DESKTOP_REPLAY_DPR_CAP;
    this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    // MSAA allocates extra multisample renderbuffers. At 1.25x on a phone the
    // backing canvas already smooths the playfield, so keep that VRAM instead.
    this.antialias = !coarsePointer;
    this.cssWidth = Math.max(1, parentRect?.width ?? rect.width);
    this.cssHeight = Math.max(1, parentRect?.height ?? rect.height);
    if (fullscreenParent) {
      this.canvas.style.width = `${this.cssWidth}px`;
      this.canvas.style.height = `${this.cssHeight}px`;
    }
  }

  private invalidateLayoutCache() {
    this.cachedLayout = null;
    this.cachedColumns = [];
    this.staticDirty = true;
  }

  private calculateLayout(w: number, h: number): Layout {
    const configuredColumnWidths = this.getConfiguredColumnWidths();
    const configuredColumnSpacings = this.getConfiguredColumnSpacings();
    const desiredPlayfieldWidth = configuredColumnWidths.reduce((sum, width) => sum + width, 0)
      + configuredColumnSpacings.reduce((sum, width) => sum + width, 0);
    // Inline portrait (phone) canvases: the mobile redesign made the stage
    // taller, and at a fixed scroll number a taller stage means notes cover
    // more pixels per ms. Anchor the skin scale and the scroll speed to the
    // height the mobile viewer always had, so the extra height buys lookahead
    // instead of bigger, faster notes. Fullscreen, comparisons and bare
    // (preview/card) renders keep native full-height scaling.
    const compactPortrait = !this.barePlayfield && !this.fullscreenLayout && !this.fullHeightLayout && h > w;
    const scaleHeight = compactPortrait ? Math.min(h, MOBILE_PORTRAIT_REFERENCE_HEIGHT) : h;
    const targetLayoutScale = scaleHeight / MANIA_SKIN_STAGE_HEIGHT;
    const widthCap = w * (this.barePlayfield ? 0.82 : 0.72);
    const maxPlayfieldWidth = this.barePlayfield
      ? widthCap
      : Math.min(widthCap, desiredPlayfieldWidth * targetLayoutScale);
    const layoutScale = desiredPlayfieldWidth > 0 ? maxPlayfieldWidth / desiredPlayfieldWidth : 1;
    const playfieldWidth = desiredPlayfieldWidth * layoutScale;
    const averageColumnWidth = configuredColumnWidths.reduce((sum, width) => sum + width, 0) / Math.max(1, configuredColumnWidths.length);
    const laneWidth = averageColumnWidth * layoutScale;
    const barePreviewBias = this.barePlayfield && this.keyCount >= 5 && w >= 380 ? 0.32 : 0.5;
    const playfieldX = this.getPlayfieldX(w, playfieldWidth, layoutScale, barePreviewBias);
    const hitPosition = this.stagePosition("hitPosition") ?? MANIA_HIT_TARGET_POSITION;
    const judgmentY = h * (this.skinSettings.upscroll ? hitPosition : MANIA_REFERENCE_HEIGHT - hitPosition) / MANIA_REFERENCE_HEIGHT;
    const noteHeight = Math.max(6, this.skinProfile.noteHeightScale * layoutScale * MANIA_BAR_NOTE_HEIGHT_RATIO);
    const receptorHeight = Math.max(6, h * 0.012);
    const scrollTimeRange = (MANIA_MAX_TIME_RANGE / Math.max(1, Math.min(40, this.scrollSpeed))) * this.modRate;
    // scaleHeight, not h: on inline portrait the scroll number keeps meaning
    // what it meant on the shorter stage; notes just stay visible longer.
    const scrollLength = scaleHeight * (MANIA_REFERENCE_HEIGHT - MANIA_DEFAULT_HIT_POSITION) / MANIA_REFERENCE_HEIGHT;
    const pixelsPerMs = scrollLength / scrollTimeRange;

    return { w, h, playfieldWidth, playfieldX, laneWidth, layoutScale, judgmentY, noteHeight, receptorHeight, pixelsPerMs };
  }

  private getLayout(): Layout {
    if (this.cachedLayout) return this.cachedLayout;
    const layout = this.calculateLayout(this.cssWidth, this.cssHeight);
    this.cachedLayout = layout;
    // Bind legacy placements to the first viewer layout before it is resized.
    this.getOverlayReference(layout);
    const configuredColumnWidths = this.getConfiguredColumnWidths();
    const configuredColumnSpacings = this.getConfiguredColumnSpacings();
    let cursorX = layout.playfieldX;
    this.cachedColumns = Array.from({ length: this.keyCount }, (_, i) => {
      const width = configuredColumnWidths[i] * layout.layoutScale;
      const column = { x: cursorX, width };
      cursorX += width + (configuredColumnSpacings[i] ?? 0) * layout.layoutScale;
      return column;
    });
    return layout;
  }

  // skin.ini ColumnStart puts the stage's left edge that many skin units from
  // the left of the screen, and the Layout tab exposes it. The canvas is
  // usually wider than the 16:9 the value was authored against, so measure
  // from a centred 16:9 box in the same units the columns are drawn in: the
  // stage lands where it does in game instead of drifting further left the
  // wider the window gets. No value keeps the viewer's centred stage, as do
  // the bare preview and card renders.
  // skin.ini HitPosition / ScorePosition / ComboPosition for the keymode being
  // played, falling back to the settings-wide value the Layout tab edits. A
  // skin can set a different hit line per keymode, and its key art is padded
  // to land on that one.
  private stagePosition(key: ReplaySkinStagePositionKey): number {
    return getReplaySkinStagePosition(this.skinProfile, this.skinSettings, key);
  }

  private getPlayfieldX(w: number, playfieldWidth: number, layoutScale: number, bias: number): number {
    const aligned = (w - playfieldWidth) * (this.playfieldAlign ?? bias);
    // Lazer ignores ColumnStart and centres the stage.
    const columnStart = this.skinProfile.lazerBodies ? null : this.skinProfile.columnStart;
    if (columnStart == null || this.playfieldAlign != null || this.barePlayfield) return aligned;
    const boxWidth = OSU_MANIA_SCREEN_WIDTH * layoutScale;
    const x = (w - boxWidth) / 2 + columnStart * layoutScale;
    return Math.max(0, Math.min(Math.max(0, w - playfieldWidth), x));
  }

  private getColumnLayout(col: number, layout: Layout): { x: number; width: number } {
    return this.cachedColumns[col] ?? { x: layout.playfieldX + col * layout.laneWidth, width: layout.laneWidth };
  }

  private getConfiguredColumnWidths(): number[] {
    const widths = this.skinProfile.columnWidths.length > 0
      ? this.skinProfile.columnWidths
      : [];
    return Array.from(
      { length: this.keyCount },
      (_, index) => Math.max(1, widths[index] ?? this.skinProfile.columnWidth),
    );
  }

  private getConfiguredColumnSpacings(): number[] {
    return resolveColumnSpacings(this.skinProfile, this.keyCount);
  }

  resize() {
    this.prepareOverlayLayout();
    this.measureCanvas();
    this.invalidateLayoutCache();
    if (this.app) {
      this.app.renderer.resize(Math.max(1, this.cssWidth), Math.max(1, this.cssHeight), this.dpr);
      this.positionBackgroundSprites();
    }
    this.render();
  }

  play() {
    this.lazerLeaderboardFrameTime = null;
    if (this._isPlaying) return;
    this._isPlaying = true;
    this.lastRenderTime = performance.now();
    // Paused wall time must never enter the external clock's prediction.
    this.resetAudioClockSmoothing();
    this.resetFpsCounter(this.lastRenderTime);
    // Let the transport resume audio and queue every comparison renderer
    // before drawing; a synchronous tick delays the other side and the song.
    this.animFrameId = requestAnimationFrame(() => this.tick());
  }

  pause() {
    const wasPlaying = this._isPlaying;
    this._isPlaying = false;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = 0;
    }
    if (wasPlaying && this.overlaySettings.leaderboard.collapseDuringPlay) this.animateLazerLeaderboard(LAZER_LEADERBOARD.panelDurationMs);
  }

  get isPlaying() { return this._isPlaying; }

  ready() {
    return this.initPromise;
  }

  setPreviewData(
    frames: ReplayFrame[],
    keyCount: number,
    notes: ManiaNote[] = [],
    options?: { od?: number; scrollVelocities?: ManiaScrollVelocity[]; initialCombo?: number },
  ) {
    this.frames = frames;
    this.keyCount = Math.max(1, Math.floor(keyCount));
    this.notes = [...notes];
    this.colors = COLUMN_COLORS[this.keyCount] || this.generateColors(this.keyCount);
    for (const c of this.colors) hexToNumber(c);

    const previewOd = options?.od;
    this.od = previewOd != null && Number.isFinite(previewOd) ? previewOd : this.od;
    this.hitWindows = this.getHitWindows();
    this.initialCombo = Math.max(0, Math.floor(options?.initialCombo ?? 0));
    this.combo = this.initialCombo;
    this.maxComboSoFar = this.combo;
    this.scrollVelocities = this.etterna && !etternaFollowsBpm(this.etternaModifiers) ? [] : options?.scrollVelocities ?? [];
    this.receptorFlashTimestamps = new Array(this.keyCount).fill(0);
    this.hudCachedKeyKps = new Array(this.keyCount).fill("0");
    this.resetColumnStats();
    this.keypressTimesByColumn = this.buildKeypressTimesByColumn();
    this.keypressTimes = this.keypressTimesByColumn.flat().sort((a, b) => a - b);
    this.updateSkinCache();
    this.peakKps = buildReplayPeakKps(this.keypressTimes, KEY_KPS_WINDOW_MS, this.modRate);
    this.prepareScrollVelocities();

    const frameDuration = frames.length > 0 ? frames[frames.length - 1].time : 0;
    const noteDuration = maxNoteEndTime(this.notes);
    this.notesEndTime = noteDuration;
    const replayTailGrace = this.hitWindows.miss * 1.5;
    this.totalDuration = Math.max(frameDuration, noteDuration + replayTailGrace);
    this.maxHoldDuration = 0;
    for (const n of this.notes) {
      if (n.isHold) this.maxHoldDuration = Math.max(this.maxHoldDuration, n.endTime - n.time);
    }

    this.segments = buildReplaySegments(this.frames, this.keyCount, this.totalDuration);
    const simulated = this.simulateJudgements({ legacyReplayFrameRounding: this.ruleset.accuracyMode !== "lazer" });
    const rawStableComboEvents = this.ruleset.accuracyMode === "stable" && !this.etterna
      ? buildStableReplayComboEvents(this.notes, simulated.noteStates)
      : null;
    this.judgmentEvents = simulated.events;
    this.missTimesCache = null;
    this.lifeBarFrames = this.buildFallbackLifeBarFrames(this.judgmentEvents);
    // Previews carry no real life bar, so they can never be fails.
    this.failTime = null;
    this.noteStates = simulated.noteStates;
    this.noteBlockEndTimes = buildReplayNoteBlockEndTimes(this.notes, this.noteStates);
    this.replayMasterTimeline = null;
    this.comboEvents = this.etterna
      ? this.buildEtternaComboEvents()
      : this.ruleset.accuracyMode === "stable"
      ? rawStableComboEvents ?? buildStableReplayComboEvents(this.notes, this.noteStates)
      : this.judgmentEvents.map((event) => ({
          kind: event.judgment == null || event.judgment === 6 ? "break" : "hit",
          time: event.time,
        }));
    const lastJudgementTime = this.judgmentEvents.length > 0
      ? this.judgmentEvents[this.judgmentEvents.length - 1].time
      : 0;
    this.totalDuration = Math.max(this.totalDuration, lastJudgementTime);
    this.rebuildStarRatingTimeline();
    this.buildScoreSimulator(null);
    this.buildHitsoundTimeline();

    this.currentTime = 0;
    this.hudSnapshotTime = -Infinity;
    this.measureCanvas();
    this.invalidateLayoutCache();
    if (this.app) {
      this.app.renderer.resize(Math.max(1, this.cssWidth), Math.max(1, this.cssHeight), this.dpr);
      this.positionBackgroundSprites();
    }
    this.recomputeStatsUpTo(0);
    this.resetHiddenCoverage();
    this.lastRenderTime = performance.now();
    this.resetAudioClockSmoothing();
    this.render(true);
  }

  /** Live Etterna: the game's own note results so far, which the judge uses where they fit the frames. */
  setEtternaRecorded(results: EtternaRecordedResult[]) {
    this.etternaRecorded = results.length ? results : null;
  }

  /**
   * Live spectating: the play so far has grown. Judges it again from the
   * frames received and carries on from where the stage is. Unlike
   * setPreviewData it leaves the clock, the audio smoothing and the layout
   * alone, so playback does not hitch. `lifeBarFrames` is the game's own
   * health when the stream carries it; without it health is estimated from
   * the judgements. `notes`, when given, replaces the chart's notes (the
   * columns a Random shuffle put them in, once worked out from the presses).
   */
  setLiveFrames(frames: ReplayFrame[], lifeBarFrames: ReplayLifeBarFrame[] = [], notes?: ManiaNote[]) {
    if (notes) this.notes = notes;
    this.frames = frames;
    this.keypressTimesByColumn = this.buildKeypressTimesByColumn();
    this.keypressTimes = this.keypressTimesByColumn.flat().sort((a, b) => a - b);
    this.peakKps = buildReplayPeakKps(this.keypressTimes, KEY_KPS_WINDOW_MS, this.modRate);
    const frameDuration = frames.length > 0 ? frames[frames.length - 1].time : 0;
    this.totalDuration = Math.max(frameDuration, this.notesEndTime + this.hitWindows.miss * 1.5);
    this.segments = buildReplaySegments(this.frames, this.keyCount, this.totalDuration);
    const simulated = this.simulateJudgements({
      lazerNoReleaseTails: this.modAcronyms.includes("NR"),
      legacyReplayFrameRounding: this.ruleset.accuracyMode !== "lazer",
    });
    // The game counts a note nobody pressed only once a whole miss window
    // (in real time) has gone by. A replay can show the miss early, but the
    // live stage stops where the player paused, and there that note is still
    // open in the game.
    if (this.ruleset.accuracyMode === "stable" && !this.etterna) {
      const openFor = this.hitWindows.miss * this.ruleset.speedMultiplier;
      let moved = false;
      for (const event of simulated.events) {
        const note = this.notes[event.noteIndex];
        if (event.part !== "note" || event.judgment !== 6 || event.offsetMs !== this.hitWindows.miss || !note) continue;
        if (event.time < note.time + openFor) {
          event.time = note.time + openFor;
          moved = true;
        }
      }
      if (moved) simulated.events.sort((a, b) => a.time - b.time);
    }
    this.judgmentEvents = simulated.events;
    this.missTimesCache = null;
    this.lifeBarFrames = lifeBarFrames.length > 0
      ? lifeBarFrames.map((frame) => ({ time: Math.round(frame.time), health: Math.max(0, Math.min(1, frame.health)) }))
      : this.buildFallbackLifeBarFrames(this.judgmentEvents);
    this.noteStates = simulated.noteStates;
    this.noteBlockEndTimes = buildReplayNoteBlockEndTimes(this.notes, this.noteStates);
    this.comboEvents = this.etterna
      ? this.buildEtternaComboEvents()
      : this.ruleset.accuracyMode === "stable"
      ? buildStableReplayComboEvents(this.notes, this.noteStates)
      : this.judgmentEvents.map((event) => ({
          kind: event.judgment == null || event.judgment === 6 ? "break" : "hit",
          time: event.time,
        }));
    const lastJudgementTime = this.judgmentEvents.length > 0 ? this.judgmentEvents[this.judgmentEvents.length - 1].time : 0;
    this.totalDuration = Math.max(this.totalDuration, lastJudgementTime);
    this.buildScoreSimulator(null);
    this.buildHitsoundTimeline();
    this.recomputeStatsUpTo(this.currentTime);
  }

  /**
   * Live spectating: how far before 0:00 the stage may run, so a map's
   * lead-in plays as it does in the game instead of waiting at 0:00 with the
   * first notes already on screen. 0 everywhere else.
   */
  setLeadIn(ms: number) {
    this.leadInMs = Math.max(0, ms);
  }

  seek(timeMs: number) {
    this.lazerLeaderboardFrameTime = null;
    this.currentTime = Math.max(-(this.leadInMs || 0), Math.min(timeMs, this.totalDuration));
    this.recomputeStatsUpTo(this.currentTime);
    this.resetHiddenCoverage();
    this.lastRenderTime = performance.now();
    this.resetAudioClockSmoothing();
    // Forced: the stats the HUD reads were just rebuilt for the new time, and
    // the snapshot's 50ms throttle would otherwise leave a paused stage
    // showing the old ones (or, for the per-finger strip, its fresh zeroes)
    // until some later frame happens to redraw.
    this.render(true);
  }

  async renderFrameAt(timeMs: number) {
    if (this.customMediaExport?.texture) {
      // The media runs on the video's clock, so a 1.5x replay does not speed it up.
      this.customMediaClockStart ??= timeMs;
      await this.customMediaExport.seek((timeMs - this.customMediaClockStart) / (this.modRate * this.playbackSpeed));
      if (this.destroyed) return;
    }
    this.frameDriven = true;
    const previousTime = this.currentTime;
    const wasSuppressed = this.suppressOvertakeFlash;
    this.currentTime = Math.max(0, Math.min(timeMs, this.totalDuration));
    this.recomputeStatsUpTo(this.currentTime);
    if (this.currentTime < this.hiddenCoverageUpdatedAt) this.resetHiddenCoverage();
    this.lastRenderTime = performance.now();
    this.resetAudioClockSmoothing();
    if (this.ruleset.accuracyMode === "lazer") {
      // Sequential export frames advance the same UI timeline as playback.
      // A backward jump is still a seek and must snap the leaderboard.
      this.suppressOvertakeFlash = this.lazerLeaderboardFrameTime == null || wasSuppressed || this.currentTime < previousTime;
      this.lazerLeaderboardFrameTime = this.currentTime / (this.modRate * this.playbackSpeed);
    }
    // Keep this clock for asset/font-triggered redraws between encoded frames.
    this.render(true);
  }

  getMissTimes(): number[] {
    // Cached: ReplayProgressBar polls this at 10Hz and the events only change
    // when a new replay/preview is loaded.
    this.missTimesCache ??= this.judgmentEvents
      .filter((event) => event.judgment === 6 && Number.isFinite(event.time))
      .map((event) => event.time);
    return this.missTimesCache;
  }

  setSpeed(speed: number) { this.playbackSpeed = speed; }

  setScrollSpeed(speed: number) {
    this.scrollSpeed = Math.max(1, Math.min(40, speed));
    this.invalidateLayoutCache();
    if (!this._isPlaying) this.render();
  }

  setBackgroundDim(dim: number) {
    if (this.backgroundDim === dim) return;
    this.backgroundDim = dim;
    this.staticDirty = true;
    if (!this._isPlaying) this.render();
  }

  setBlackPlayfield(on: boolean) {
    if (this.blackPlayfield === on) return;
    this.blackPlayfield = on;
    this.staticDirty = true;
    if (!this._isPlaying) this.render();
  }

  setBackgroundImage(img: HTMLImageElement | null) {
    if (img === this.backgroundImage) return;
    const shouldFade = this.backgroundImage && img;
    this.previousBackgroundImage = shouldFade ? this.backgroundImage : null;
    this.backgroundImage = img;
    this.backgroundTransitionStartedAt = shouldFade ? performance.now() : 0;
    this.rebuildBackgroundSprites();
    if (!this._isPlaying) this.render();
  }

  setStoryboard(data: ReplayStoryboardData | null) {
    if (data === this.storyboardData) return;
    this.clearStoryboardSprites();
    for (const url of this.storyboardRetainedUrls) releaseStoryboardTexture(url);
    this.storyboardRetainedUrls = [];
    this.storyboardData = data;
    this.storyboardActiveSet = data ? new StoryboardActiveSet(data.sprites) : null;
    this.storyboardTexturesReady = false;
    // Force the backdrop/dim/mask shapes to rebuild for the new storyboard.
    this.storyboardShapesDim = -1;

    if (data) {
      const pending: Promise<unknown>[] = [];
      for (const url of data.imageUrls.values()) {
        this.storyboardRetainedUrls.push(url);
        pending.push(retainStoryboardTexture(url));
      }
      if (data.backgroundImageUrl) {
        this.storyboardRetainedUrls.push(data.backgroundImageUrl);
        pending.push(retainStoryboardTexture(data.backgroundImageUrl));
      }
      const ready = Promise.all(pending).then(() => {});
      this.storyboardReadyPromise = ready;
      void ready.then(() => {
        if (this.destroyed || this.storyboardData !== data) return;
        this.storyboardTexturesReady = true;
        if (!this._isPlaying) this.render();
      });
    } else {
      this.storyboardReadyPromise = Promise.resolve();
    }

    this.rebuildStoryboardBackgroundSprite();
    if (!this._isPlaying) this.render();
  }

  // Resolves when every storyboard texture finished loading (or failed); the
  // video exporter awaits this so the first frames are not blank.
  storyboardReady(): Promise<void> {
    return this.storyboardReadyPromise;
  }

  private setupStoryboardContainers() {
    for (let layer = 0; layer < SB_LAYER_COUNT; layer++) {
      const container = new Container();
      container.sortableChildren = true;
      this.storyboardLayerContainers.push(container);
      if (layer === SB_LAYER_OVERLAY) this.storyboardOverlayRoot.addChild(container);
      else this.storyboardBackRoot.addChild(container);
    }
    // Replays show the passing state; the fail layer stays hidden.
    this.storyboardLayerContainers[SB_LAYER_FAIL].visible = false;
  }

  private rebuildStoryboardBackgroundSprite() {
    if (this.storyboardBackgroundSprite) {
      this.storyboardBackgroundSprite.parent?.removeChild(this.storyboardBackgroundSprite);
      this.storyboardBackgroundSprite.destroy({ texture: false, textureSource: false });
      this.storyboardBackgroundSprite = null;
    }
    const url = this.storyboardData?.backgroundImageUrl;
    if (!url) return;
    const sprite = new Sprite(Texture.EMPTY);
    this.storyboardBackgroundSprite = sprite;
    this.storyboardBackRoot.addChildAt(sprite, 0);
  }

  private clearStoryboardSprites() {
    for (const sprite of this.storyboardPixiBySprite.values()) this.releaseStoryboardSprite(sprite);
    this.storyboardPixiBySprite.clear();
  }

  private releaseStoryboardSprite(sprite: Sprite) {
    sprite.parent?.removeChild(sprite);
    sprite.visible = false;
    sprite.texture = Texture.EMPTY;
    this.storyboardSpritePool.push(sprite);
  }

  private getStoryboardTexture(path: string): Texture {
    const url = this.storyboardData?.imageUrls.get(path);
    if (!url) return Texture.EMPTY;
    return peekStoryboardTexture(url) ?? Texture.EMPTY;
  }

  // Backdrop, dim, and 4:3 mask only depend on canvas size and dim level;
  // rebuilt when those change instead of every frame.
  private updateStoryboardShapes(layout: Layout) {
    if (
      this.storyboardShapesW === layout.w &&
      this.storyboardShapesH === layout.h &&
      this.storyboardShapesDim === this.backgroundDim
    ) {
      return;
    }
    this.storyboardShapesW = layout.w;
    this.storyboardShapesH = layout.h;
    this.storyboardShapesDim = this.backgroundDim;

    this.storyboardBackdrop.clear();
    this.storyboardBackdrop.rect(0, 0, layout.w, layout.h).fill({ color: 0x000000, alpha: 1 });

    this.storyboardDim.clear();
    const dimAlpha = this.backgroundDim / 100;
    if (dimAlpha > 0) {
      this.storyboardDim.rect(0, 0, layout.w, layout.h).fill({ color: 0x000000, alpha: dimAlpha });
    }

    // Non-widescreen storyboards are clipped to the 4:3 storyboard area.
    const widescreen = this.storyboardData?.widescreen ?? true;
    if (!widescreen) {
      const scale = layout.h / STORYBOARD_HEIGHT;
      const maskWidth = STORYBOARD_WIDTH * scale;
      const maskX = (layout.w - maskWidth) / 2;
      if (!this.storyboardMaskBack) {
        this.storyboardMaskBack = new Graphics();
        this.storyboardBackRoot.addChild(this.storyboardMaskBack);
        this.storyboardBackRoot.mask = this.storyboardMaskBack;
      }
      if (!this.storyboardMaskOverlay) {
        this.storyboardMaskOverlay = new Graphics();
        this.storyboardOverlayRoot.addChild(this.storyboardMaskOverlay);
        this.storyboardOverlayRoot.mask = this.storyboardMaskOverlay;
      }
      for (const mask of [this.storyboardMaskBack, this.storyboardMaskOverlay]) {
        mask.clear();
        mask.rect(maskX, 0, maskWidth, layout.h).fill({ color: 0xffffff, alpha: 1 });
      }
    } else {
      if (this.storyboardMaskBack) {
        this.storyboardBackRoot.mask = null;
        this.storyboardBackRoot.removeChild(this.storyboardMaskBack);
        this.storyboardMaskBack.destroy();
        this.storyboardMaskBack = null;
      }
      if (this.storyboardMaskOverlay) {
        this.storyboardOverlayRoot.mask = null;
        this.storyboardOverlayRoot.removeChild(this.storyboardMaskOverlay);
        this.storyboardMaskOverlay.destroy();
        this.storyboardMaskOverlay = null;
      }
    }
  }

  private positionStoryboardBackgroundSprite(layout: Layout) {
    const sprite = this.storyboardBackgroundSprite;
    if (!sprite) return;
    const url = this.storyboardData?.backgroundImageUrl;
    const texture = url ? peekStoryboardTexture(url) : null;
    if (!texture || texture.width <= 0 || texture.height <= 0) {
      sprite.visible = false;
      return;
    }
    if (sprite.texture !== texture) sprite.texture = texture;
    sprite.visible = true;
    const imgAspect = texture.width / texture.height;
    const canvasAspect = layout.w / layout.h;
    if (imgAspect > canvasAspect) {
      sprite.height = layout.h;
      sprite.width = layout.h * imgAspect;
    } else {
      sprite.width = layout.w;
      sprite.height = layout.w / imgAspect;
    }
    sprite.x = (layout.w - sprite.width) / 2;
    sprite.y = (layout.h - sprite.height) / 2;
  }

  private renderStoryboard(layout: Layout) {
    const data = this.storyboardData;
    const activeSet = this.storyboardActiveSet;
    const hasStoryboard = data != null && activeSet != null && this.storyboardTexturesReady;
    this.storyboardBackdrop.visible = hasStoryboard;
    this.storyboardBackRoot.visible = hasStoryboard;
    this.storyboardDim.visible = hasStoryboard;
    this.storyboardOverlayRoot.visible = hasStoryboard;
    if (!hasStoryboard) return;

    this.updateStoryboardShapes(layout);
    this.positionStoryboardBackgroundSprite(layout);

    // Storyboard space is 640x480 scaled to the canvas height and centered;
    // widescreen sprites simply extend beyond the 640-wide band.
    const scale = layout.h / STORYBOARD_HEIGHT;
    const offsetX = (layout.w - STORYBOARD_WIDTH * scale) / 2;
    const storyboardMask: StoryboardRect | null = data.widescreen
      ? null
      : { left: offsetX, top: 0, right: offsetX + STORYBOARD_WIDTH * scale, bottom: layout.h };
    // One extra pixel on either side covers antialiasing at the playfield
    // boundary. Vertical edges coincide with the canvas clip and need no pad.
    const playfieldCoverageTarget: StoryboardRect = {
      left: layout.playfieldX - 1,
      top: 0,
      right: layout.playfieldX + layout.playfieldWidth + 1,
      bottom: layout.h,
    };
    for (const container of this.storyboardLayerContainers) {
      container.position.set(offsetX, 0);
      container.scale.set(scale);
    }

    const t = this.currentTime;
    const update = activeSet.update(t);
    for (const sprite of update.exited) {
      const pixi = this.storyboardPixiBySprite.get(sprite);
      if (pixi) {
        this.storyboardPixiBySprite.delete(sprite);
        this.releaseStoryboardSprite(pixi);
      }
    }
    for (const sprite of update.entered) {
      const pixi = this.storyboardSpritePool.pop() ?? new Sprite();
      pixi.visible = true;
      this.storyboardLayerContainers[sprite.layer].addChild(pixi);
      // Declaration order decides stacking within a layer.
      pixi.zIndex = sprite.order;
      this.storyboardPixiBySprite.set(sprite, pixi);
    }

    const state = this.storyboardScratchState;
    for (const sprite of update.active) {
      const pixi = this.storyboardPixiBySprite.get(sprite);
      if (!pixi) continue;
      evaluateStoryboardSprite(sprite, t, state);
      const path = sprite.framePaths ? sprite.framePaths[state.frameIndex] : sprite.filePath;
      const texture = this.getStoryboardTexture(path);
      if (pixi.texture !== texture) pixi.texture = texture;
      pixi.anchor.set(sprite.originX, sprite.originY);
      pixi.position.set(state.x, state.y);
      pixi.scale.set(state.flipH ? -state.scaleX : state.scaleX, state.flipV ? -state.scaleY : state.scaleY);
      pixi.rotation = state.rotation;
      pixi.alpha = state.alpha;
      pixi.tint = state.tint;
      pixi.blendMode = state.additive ? "add" : "normal";

      if (
        !this.storyboardOccludesPlayfield
        && sprite.layer === SB_LAYER_OVERLAY
        && data.opaqueImagePaths.has(path)
        && texture !== Texture.EMPTY
        && opaqueStoryboardSpriteCoversRect({
          sprite,
          state,
          textureWidth: texture.width,
          textureHeight: texture.height,
          viewportScale: scale,
          viewportOffsetX: offsetX,
          mask: storyboardMask,
        }, playfieldCoverageTarget)
      ) {
        this.storyboardOccludesPlayfield = true;
      }
    }
  }

  setShowInputOverlay(show: boolean) {
    this.showInputOverlay = show;
    if (!this._isPlaying) this.render();
  }

  setInputOverlayOptions(options: { only?: boolean; color?: string; keyHistory?: boolean }) {
    if (typeof options.only === "boolean") this.inputOverlayOnly = options.only;
    if (options.color) this.inputOverlayColor = options.color;
    if (typeof options.keyHistory === "boolean") this.inputOverlayKeyHistory = options.keyHistory;
    if (!this._isPlaying) this.render();
  }

  setOverlaySettings(settings: ReplayOverlaySettings) {
    const normalized = normalizeReplayOverlaySettings(settings);
    const signature = JSON.stringify(normalized);
    // Focus/prefs refreshes must not re-author a resized layout and make
    // repeated fullscreen transitions progressively change its size.
    if (signature === this.overlaySettingsInputSignature) return;
    const collapseChanged = (normalized.leaderboard.collapseDuringPlay === true)
      !== (this.overlaySettings.leaderboard.collapseDuringPlay === true);
    this.overlaySettingsInputSignature = signature;
    this.overlaySettings = normalized;
    this.overlayLayoutPrepared = false;
    if (collapseChanged && this.ruleset.accuracyMode === "lazer") this.prepareOverlayLayout();
    this.pruneSelectedOverlays();
    this.syncCustomMedia();
    if (!this._isPlaying) this.render();
  }

  private syncCustomMedia() {
    const placement = this.overlaySettings.media;
    const media = placement.enabled ? normalizeReplayCustomMedia(placement.media) : null;
    this.customMediaLayer?.setMedia(media);
    this.customMediaExport?.setMedia(media);
    if (!this.customMediaLayer) return;
    const covered = media && hasReplayCustomMediaSource(media) && this.isCustomMediaCovered() ? media : null;
    if (covered) this.customMediaLive ??= new ReplayCustomMediaExportSource({ live: true });
    this.customMediaLive?.setMedia(covered);
    if (covered) {
      void this.customMediaLive!.ready().then(() => {
        if (!this.destroyed && !this._isPlaying) this.render();
      });
    }
  }

  // Whether another overlay that is on stacks above the media.
  private isCustomMediaCovered(): boolean {
    const media = getReplayOverlayStackIndex(this.overlaySettings, "media");
    return REPLAY_OVERLAY_IDS.some((id) => id !== "media" && isReplayOverlayStackable(id)
      && this.getOverlayPlacement(id).enabled && getReplayOverlayStackIndex(this.overlaySettings, id) > media);
  }

  // A paused stage only redraws on demand, so an animated media drawn on it
  // asks for its next frame.
  private scheduleCustomMediaFrame(delayMs: number | null) {
    if (this.customMediaLiveTimer != null) clearTimeout(this.customMediaLiveTimer);
    this.customMediaLiveTimer = null;
    if (delayMs == null) return;
    this.customMediaLiveTimer = setTimeout(() => {
      this.customMediaLiveTimer = null;
      if (!this.destroyed && !this._isPlaying) this.render();
    }, delayMs);
  }

  setEmptyMediaLabel(label: string) {
    if (label === this.emptyMediaLabel) return;
    this.emptyMediaLabel = label;
    if (!this._isPlaying) this.render();
  }

  async customMediaReady(): Promise<void> {
    await this.customMediaExport?.ready();
  }

  private prepareOverlayLayout() {
    if (this.overlayLayoutPrepared || this.overlayHitboxes.length === 0) return;
    this.overlaySettings = this.getOverlaySettingsSnapshot({ resolveLayout: true });
    this.overlayLayoutPrepared = true;
  }

  // Still where the defaults put it: a drag never lands on these exact
  // fractions, and a binding only copies the drawn spot back.
  private isDefaultPlacement(id: ReplayOverlayId): boolean {
    const placement = this.getOverlayPlacement(id);
    const fallback = DEFAULT_REPLAY_OVERLAY_SETTINGS[id];
    return fallback.x !== REPLAY_OVERLAY_ANCHORED_COORD
      && Math.abs(placement.x - fallback.x) < 0.0001
      && Math.abs(placement.y - fallback.y) < 0.0001
      && Math.abs(placement.scale - fallback.scale) < 0.0001;
  }

  getOverlaySettingsSnapshot(options?: { resolveLayout?: boolean }): ReplayOverlaySettings {
    const layout = this.cachedLayout ?? this.getLayout();
    const reference = this.getOverlayReference(layout);
    // An overlay still on its default spot that lands on the lanes only
    // because this viewport has no room beside them (a phone held upright)
    // stays unbound, or a wider export would carry it onto the lanes too.
    const unplaced = new Set(this.overlayHitboxes
      .filter((box) => this.isDefaultPlacement(box.id) && replayOverlayRegion(box, layout) === "playfield")
      .map((box) => box.id));
    // Only moved art joins HUD fitting, using its visible bounds rather than
    // the transparent canvas. Untouched art still belongs to the skin layout.
    const boxes = options?.resolveLayout
      ? this.overlayHitboxes.filter((box) => !unplaced.has(box.id)
        && (!isReplayStageArtOverlay(box.id) || this.isStageArtPlaced(box.id))).map((box) => (
          box.id === "leaderboard" && this.ruleset.accuracyMode === "lazer"
            // Hover/pause changes the hitbox, never the saved fitting geometry.
            ? { ...box, width: this.getLazerLeaderboardLayoutWidth() * this.getOverlayScale(layout, "leaderboard") }
            : box
        ))
      : [];
    // Scores arrive separately from the replay. Reserve an enabled board's
    // footprint even before that request finishes (or while Tab hides it),
    // otherwise an early resize permanently groups only the hand overlays.
    if (boxes.length > 0 && !boxes.some((box) => box.id === "leaderboard")) {
      const isLazer = this.ruleset.accuracyMode === "lazer";
      const scale = this.getOverlayScale(layout, "leaderboard");
      const rows = this.leaderboardEntries?.length ? Math.min(6, this.leaderboardEntries.length + 1) : 6;
      const frame = this.getOverlayBounds(layout, "leaderboard",
        (isLazer ? this.getLazerLeaderboardLayoutWidth() : 112) * scale,
        (isLazer ? LAZER_LEADERBOARD.height : rows * 46 - 2) * scale);
      if (frame) boxes.push({ id: "leaderboard", ...frame });
    }
    const groups = new Map<ReplayOverlayId, { region: "left" | "right" | "playfield"; groupStart: number; groupExtent: number }>();
    const playfieldRight = layout.playfieldX + layout.playfieldWidth;
    const handGroup = new Set<ReplayOverlayId>(["leaderboard", "handAccuracy", "misses"]);
    for (const first of boxes) {
      if (groups.has(first.id)) continue;
      const region = replayOverlayRegion(first, layout);
      const members = [first];
      for (let index = 0; index < members.length; index++) {
        const member = members[index];
        for (const box of boxes) {
          if (members.includes(box) || replayOverlayRegion(box, layout) !== region) continue;
          const sharesRows = box.y < member.y + member.height && member.y < box.y + box.height;
          if (sharesRows || (handGroup.has(box.id) && handGroup.has(member.id))) members.push(box);
        }
      }
      const origin = region === "right" ? playfieldRight : 0;
      const start = Math.max(0, Math.min(...members.map((box) => box.x)) - origin);
      const end = Math.max(...members.map((box) => box.x + box.width));
      // Reserve a little clearance, but move an isolated top overlay before
      // shrinking a whole column of unrelated hand stats underneath it.
      const padding = Math.max(0, Math.min(8, region === "left" ? layout.playfieldX - end : layout.w - end));
      for (const box of members) groups.set(box.id, { region, groupStart: start, groupExtent: end - origin - start + padding });
    }
    let settings = normalizeReplayOverlaySettings(this.overlaySettings);
    for (const id of Object.keys(settings) as ReplayOverlayId[]) {
      if (unplaced.has(id)) {
        settings = updateReplayOverlayPlacement(settings, id, { reference: undefined }, this.ruleset.accuracyMode === "lazer");
        continue;
      }
      const placement = this.getOverlayPlacement(id);
      const box = boxes.find((entry) => entry.id === id);
      if (box) {
        const group = groups.get(id)!;
        const current = this.getCurrentOverlayReference(layout, id);
        const size = this.getOverlaySizeReference(layout, id);
        const sizeScale = replayOverlayLayoutScale(size, layout);
        // A portrait and its leaderboard border can share one image. Anchor
        // the whole image to the board, not to the portrait's visible center.
        const board = isReplayStageArtOverlay(id) ? boxes.find((entry) => entry.id === "leaderboard"
          && groups.get(entry.id)?.region === group.region
          && entry.x < box.x + box.width && box.x < entry.x + entry.width
          && entry.y < box.y + box.height && box.y < entry.y + entry.height) : undefined;
        settings = updateReplayOverlayPlacement(settings, id, {
          ...this.getOverlayPlacementOrigin(box),
          reference: {
            ...current, region: group.region,
            anchorY: board ? (board.y + board.height / 2) / layout.h : undefined,
            ...(group.region === "playfield" ? {} : { groupStart: group.groupStart, groupExtent: group.groupExtent }),
            // Group bounds are measured after fitting. Convert them back to
            // authored size units so this capture cannot freeze that shrink.
            size: {
              width: size.width, height: size.height, hudScale: size.hudScale,
              region: group.region,
              ...(group.region === "playfield" ? {} : { groupExtent: group.groupExtent / sizeScale }),
            },
          },
        }, this.ruleset.accuracyMode === "lazer");
        continue;
      }
      settings = updateReplayOverlayPlacement(settings, id, {
        reference: { ...(placement.reference ?? reference) },
      }, this.ruleset.accuracyMode === "lazer");
    }
    return settings;
  }

  getViewportSnapshot(): ReplayViewportSnapshot {
    return {
      width: this.cssWidth,
      height: this.cssHeight,
      fullscreen: this.fullscreenLayout,
      fullHeight: this.fullHeightLayout,
      coarsePointer: this.renderViewport?.coarsePointer
        ?? (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches),
    };
  }

  setSkinSettings(settings: ReplaySkinSettings) {
    const previousGeometry = JSON.stringify([
      this.skinProfile.columnStart, this.getConfiguredColumnWidths(), this.getConfiguredColumnSpacings(),
    ]);
    this.skinSettings = normalizeReplaySkinSettings(settings);
    void ensureReplayFontStyle(getReplayComboFontStyle(this.skinSettings.comboFontSet)).catch(() => {});
    this.updateSkinCache();
    const nextGeometry = JSON.stringify([
      this.skinProfile.columnStart, this.getConfiguredColumnWidths(), this.getConfiguredColumnSpacings(),
    ]);
    // Bind legacy placements when an owner skin changes the columns. A
    // settings refresh on focus must not rebind them to fullscreen geometry.
    if (previousGeometry !== nextGeometry) {
      this.overlayReferenceLayout = null;
      this.overlayLayoutPrepared = false;
    }
    this.invalidateLayoutCache();
    this.prewarmSkinTextures();
    if (!this._isPlaying) this.render();
  }

  setExternalClock(cb: (() => { time: number; stalled: boolean } | null) | null) {
    this.externalClock = cb;
    this.lastRenderTime = performance.now();
    this.resetAudioClockSmoothing();
  }

  get time() { return this.currentTime; }
  get duration() { return this.totalDuration; }
  get displayDuration() { return this.totalDuration / this.modRate; }

  // True when the given client point lands on the bare playfield: inside the
  // lanes and clear of every draggable overlay. Lets the page treat a click
  // there as play/pause without stealing overlay drags.
  isPlayfieldClickPoint(clientX: number, clientY: number): boolean {
    if (performance.now() - this.suppressPlayfieldClickAt < 700) {
      this.suppressPlayfieldClickAt = -Infinity;
      return false;
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const x = (clientX - rect.left) * (this.cssWidth / rect.width);
    const y = (clientY - rect.top) * (this.cssHeight / rect.height);
    const layout = this.cachedLayout ?? this.getLayout();
    if (x < layout.playfieldX || x > layout.playfieldX + layout.playfieldWidth) return false;
    if (y < 0 || y > layout.h) return false;
    return this.getOverlayAtPoint(x, y) == null;
  }

  // Support for the stage's right-click overlay menu: which overlay (if any)
  // sits under a client point, and whether overlays are editable here at all
  // (they are not on phones or with the HUD hidden).
  getOverlayIdAtClientPoint(clientX: number, clientY: number): ReplayOverlayId | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (clientX - rect.left) * (this.cssWidth / rect.width);
    const y = (clientY - rect.top) * (this.cssHeight / rect.height);
    return this.getOverlayAtPoint(x, y)?.id ?? null;
  }

  canEditOverlays(): boolean {
    const layout = this.cachedLayout ?? this.getLayout();
    return !this.hideHud && this.shouldRenderCustomOverlays(layout);
  }

  // The bottom chrome (Visual Settings drawer, fullscreen playbar) must not
  // slide up over an overlay parked near the bottom edge: it would cover the
  // overlay, its handles and its close button. True while a
  // drag/resize/pinch/marquee runs, while the pointer rests on an overlay or
  // its close button, and - with chromeBandPx set to how far up the chrome
  // reaches - while an overlay sits in the straight-down approach path, so
  // reaching for one never summons the thing that would bury it. Once the
  // pointer is past the overlay (below its bottom edge) or touching the
  // stage's bottom edge, the approach is over and the chrome may rise:
  // pushing straight down past the hit error bar is how the seeker is
  // reached from the middle of the playfield.
  isOverlayEditPoint(clientX: number, clientY: number, chromeBandPx = 0): boolean {
    if (this.draggingOverlay || this.resizingOverlay || this.pinchingOverlay || this.selectingOverlays) return true;
    if (!this.canEditOverlays()) return false;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const scaleY = this.cssHeight / rect.height;
    const x = (clientX - rect.left) * (this.cssWidth / rect.width);
    const y = (clientY - rect.top) * scaleY;
    // Always leave an escape strip for the toolbar, even if selected art
    // extends below the canvas. An actual drag still takes precedence above.
    if (chromeBandPx > 0 && y >= this.cssHeight - OVERLAY_APPROACH_EDGE_PX * scaleY) return false;
    if (this.getOverlayCloseButtonAtPoint(x, y) != null) return true;
    const hovered = this.getOverlayAtPoint(x, y);
    if (hovered && this.blocksChromeForOverlay(hovered.id)) return true;
    if (chromeBandPx <= 0) return false;
    const bandTop = this.cssHeight - chromeBandPx * scaleY;
    for (const box of this.overlayHitboxes) {
      if (!this.blocksChromeForOverlay(box.id)) continue;
      const frame = this.getOverlayInteractionFrame(box);
      const bottom = frame.y + frame.height;
      // Only overlays below the pointer, in the column it is descending, and
      // low enough for the chrome to reach them.
      if (bottom < y || bottom < bandTop) continue;
      if (x >= frame.x && x <= frame.x + frame.width) return true;
    }
    return false;
  }

  private blocksChromeForOverlay(id: ReplayOverlayId): boolean {
    // Decorative art can cover the entire bottom of a skin. Hover alone is
    // not editing intent; select or drag it to keep the toolbar out of the way.
    return !isReplayStageArtOverlay(id) || this.selectedOverlayIds.has(id);
  }

  private installOverlayPointerHandlers() {
    // Without a HUD there are no overlays to drag (every handler bails on
    // hideHud), and touch-action: none would stop a chart preview from
    // scrolling the page under a finger.
    if (this.hideHud) return;
    this.overlayPointerHandlersInstalled = true;
    this.previousCanvasTouchAction = this.canvas.style.touchAction;
    this.canvas.style.touchAction = "none";
    this.previousCanvasTabIndex = this.canvas.getAttribute("tabindex");
    if (this.previousCanvasTabIndex == null) this.canvas.tabIndex = -1;
    // The canvas only takes focus so it can receive overlay keys; the first
    // key press would otherwise draw the browser's focus ring around the
    // whole stage.
    this.previousCanvasOutline = this.canvas.style.outline;
    this.canvas.style.outline = "none";
    // iOS ignores preventDefault on pointerdown for its long-press text
    // selection and callout, so a held finger on an overlay selected the
    // whole stage instead of dragging it.
    this.previousCanvasSelectStyles = CANVAS_NO_SELECT_STYLES.map((name) => [name, this.canvas.style.getPropertyValue(name)]);
    for (const name of CANVAS_NO_SELECT_STYLES) this.canvas.style.setProperty(name, "none");
    this.canvas.addEventListener("touchstart", this.handleOverlayTouchStart, { passive: false });
    this.canvas.addEventListener("pointerdown", this.handleOverlayPointerDown);
    this.canvas.addEventListener("pointermove", this.handleOverlayPointerMove);
    this.canvas.addEventListener("pointerup", this.handleOverlayPointerEnd);
    this.canvas.addEventListener("pointercancel", this.handleOverlayPointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.handleOverlayPointerCancel);
    this.canvas.addEventListener("pointerleave", this.handleOverlayPointerLeave);
    // Capture phase lets overlay nudges take precedence over page shortcuts;
    // focused controls and open dialogs are excluded by the key handler.
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this.handleOverlayKeyDown, true);
      window.addEventListener("blur", this.handleOverlayWindowBlur);
    }
  }

  private removeOverlayPointerHandlers() {
    if (!this.overlayPointerHandlersInstalled) return;
    this.overlayPointerHandlersInstalled = false;
    this.clearTouchOverlayHold();
    this.canvas.style.touchAction = this.previousCanvasTouchAction;
    this.canvas.style.outline = this.previousCanvasOutline;
    for (const [name, value] of this.previousCanvasSelectStyles) this.canvas.style.setProperty(name, value);
    this.canvas.removeEventListener("touchstart", this.handleOverlayTouchStart);
    if (this.previousCanvasTabIndex == null) this.canvas.removeAttribute("tabindex");
    else this.canvas.setAttribute("tabindex", this.previousCanvasTabIndex);
    this.canvas.removeEventListener("pointerdown", this.handleOverlayPointerDown);
    this.canvas.removeEventListener("pointermove", this.handleOverlayPointerMove);
    this.canvas.removeEventListener("pointerup", this.handleOverlayPointerEnd);
    this.canvas.removeEventListener("pointercancel", this.handleOverlayPointerCancel);
    this.canvas.removeEventListener("lostpointercapture", this.handleOverlayPointerCancel);
    this.canvas.removeEventListener("pointerleave", this.handleOverlayPointerLeave);
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this.handleOverlayKeyDown, true);
      window.removeEventListener("blur", this.handleOverlayWindowBlur);
    }
    this.cancelOverlayInteractions();
  }

  private getCanvasPointerPoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.cssWidth / rect.width : 1;
    const scaleY = rect.height > 0 ? this.cssHeight / rect.height : 1;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  // Topmost first: the stack order the layers draw in, so a click lands on
  // the overlay that is visibly on top. Skin stage art draws under every
  // overlay; among equals the later hitbox wins, as it draws later.
  private getOverlayHitboxesTopFirst(): ReplayOverlayHitbox[] {
    const rank = (id: ReplayOverlayId) => (isReplayStageArtOverlay(id) ? -Infinity : getReplayOverlayStackIndex(this.overlaySettings, id));
    return this.overlayHitboxes
      .map((box, index) => ({ box, index, rank: rank(box.id) }))
      .sort((a, b) => (b.rank - a.rank) || (b.index - a.index))
      .map(({ box }) => box);
  }

  private getOverlayAtPoint(x: number, y: number, pointerType = "mouse"): ReplayOverlayHitbox | null {
    const boxes = this.getOverlayHitboxesTopFirst();
    for (const box of boxes) {
      const frame = this.getOverlayInteractionFrame(box);
      if (x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height) {
        return box;
      }
    }
    if (pointerType === "touch") {
      // Thin skin art (especially HP bars) needs a finger-sized target. Keep
      // actual hits above padded hits, then choose the closest visible piece.
      const rect = this.canvas.getBoundingClientRect();
      const minWidth = OVERLAY_TOUCH_TARGET_PX * this.cssWidth / Math.max(1, rect.width);
      const minHeight = OVERLAY_TOUCH_TARGET_PX * this.cssHeight / Math.max(1, rect.height);
      let closest: ReplayOverlayHitbox | null = null;
      let closestDistance = Infinity;
      for (const box of boxes) {
        const dx = Math.max(box.x - x, 0, x - box.x - box.width);
        const dy = Math.max(box.y - y, 0, y - box.y - box.height);
        if (dx > Math.max(0, (minWidth - box.width) / 2) || dy > Math.max(0, (minHeight - box.height) / 2)) continue;
        const distance = dx * dx + dy * dy;
        if (distance < closestDistance) {
          closest = box;
          closestDistance = distance;
        }
      }
      return closest;
    }
    return null;
  }

  private getOverlaySelectionPad(): number {
    return Math.max(2, Math.min(5, this.cssWidth * 0.004));
  }

  private getOverlayCloseButtonAtPoint(x: number, y: number): { id: ReplayOverlayId; x: number; y: number; radius: number } | null {
    for (const button of this.overlayCloseButtons) {
      if (Math.hypot(x - button.x, y - button.y) <= button.radius) return button;
    }
    return null;
  }

  private getOverlayInteractionFrame(box: ReplayOverlayHitbox): ReplayOverlayHitbox {
    if (!this.selectedOverlayIds.has(box.id)) return box;
    const pad = this.getOverlaySelectionPad();
    return {
      id: box.id,
      x: box.x - pad,
      y: box.y - pad,
      width: box.width + pad * 2,
      height: box.height + pad * 2,
    };
  }

  private canUseDesktopOverlaySelection(event?: PointerEvent): boolean {
    const layout = this.cachedLayout ?? this.getLayout();
    return !this.hideHud && this.shouldRenderCustomOverlays(layout) && (!event || event.pointerType === "mouse");
  }

  private getSelectedOverlaySnapshots(fallbackId: ReplayOverlayId): ReplayOverlayPlacementSnapshot[] {
    const ids = this.selectedOverlayIds.has(fallbackId)
      ? Array.from(this.selectedOverlayIds)
      : [fallbackId];
    return ids
      .map((id) => {
        const box = this.overlayHitboxes.find((hitbox) => hitbox.id === id);
        if (!box) return null;
        const placement = this.getOverlayPlacement(id);
        const origin = this.getOverlayPlacementOrigin(box);
        return {
          id,
          x: origin.x,
          y: origin.y,
          scale: placement.scale,
          width: box.width,
          height: box.height,
        };
      })
      .filter((value): value is ReplayOverlayPlacementSnapshot => value != null);
  }

  private pruneSelectedOverlays() {
    const visibleIds = new Set(this.overlayHitboxes.map((hitbox) => hitbox.id));
    for (const id of this.selectedOverlayIds) {
      if (!this.getOverlayPlacement(id)?.enabled || (visibleIds.size > 0 && !visibleIds.has(id))) {
        this.selectedOverlayIds.delete(id);
      }
    }
  }

  private getSelectionRect() {
    if (!this.selectingOverlays) return null;
    const left = Math.max(0, Math.min(this.selectingOverlays.startX, this.selectingOverlays.currentX));
    const top = Math.max(0, Math.min(this.selectingOverlays.startY, this.selectingOverlays.currentY));
    const right = Math.min(this.cssWidth, Math.max(this.selectingOverlays.startX, this.selectingOverlays.currentX));
    const bottom = Math.min(this.cssHeight, Math.max(this.selectingOverlays.startY, this.selectingOverlays.currentY));
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }

  private getOverlaysInRect(rect: { x: number; y: number; width: number; height: number }): ReplayOverlayId[] {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    return this.overlayHitboxes
      .filter((box) => box.x + box.width >= rect.x && box.x <= right && box.y + box.height >= rect.y && box.y <= bottom)
      .map((box) => box.id);
  }

  private applyOverlaySelection(ids: ReplayOverlayId[], additive: boolean) {
    const next = additive ? new Set(this.selectedOverlayIds) : new Set<ReplayOverlayId>();
    for (const id of ids) {
      if (this.getOverlayPlacement(id)?.enabled) next.add(id);
    }
    this.selectedOverlayIds = next;
    if (!this._isPlaying) this.render();
  }

  private toggleOverlaySelection(id: ReplayOverlayId) {
    if (this.selectedOverlayIds.has(id)) {
      this.selectedOverlayIds.delete(id);
    } else if (this.getOverlayPlacement(id)?.enabled) {
      this.selectedOverlayIds.add(id);
    }
    if (!this._isPlaying) this.render();
  }

  private getOverlayResizeZoneSize(box: ReplayOverlayHitbox): number {
    return Math.max(6, Math.min(12, Math.min(box.width, box.height) * 0.25));
  }

  private getOverlayResizeDirection(box: ReplayOverlayHitbox, x: number, y: number, pointerType = "mouse"): ReplayOverlayResizeDirection | null {
    // One finger moves; two fingers resize. Edge handles are too ambiguous
    // on touch, and used to consume the entire width of a narrow HP bar.
    if (pointerType === "touch") return null;
    const frame = this.getOverlayInteractionFrame(box);
    const size = this.getOverlayResizeZoneSize(frame);
    const sizeX = Math.min(size, frame.width / 4);
    const sizeY = Math.min(size, frame.height / 4);
    const nearTop = y >= frame.y && y <= frame.y + sizeY;
    const nearRight = x >= frame.x + frame.width - sizeX && x <= frame.x + frame.width;
    const nearBottom = y >= frame.y + frame.height - sizeY && y <= frame.y + frame.height;
    const nearLeft = x >= frame.x && x <= frame.x + sizeX;
    if (nearTop && nearRight) return "ne";
    if (nearTop && nearLeft) return "nw";
    if (nearBottom && nearRight) return "se";
    if (nearBottom && nearLeft) return "sw";
    if (nearTop) return "n";
    if (nearRight) return "e";
    if (nearBottom) return "s";
    if (nearLeft) return "w";
    return null;
  }

  private getOverlayPointerCursor(x: number, y: number): string {
    if (this.getOverlayCloseButtonAtPoint(x, y)) return "pointer";
    if (this.isMissThumbTagPoint(x, y)) return "pointer";
    const hitbox = this.getOverlayAtPoint(x, y);
    if (!hitbox) return "";
    const direction = this.getOverlayResizeDirection(hitbox, x, y);
    switch (direction) {
      case "n":
      case "s":
        return "ns-resize";
      case "e":
      case "w":
        return "ew-resize";
      case "ne":
      case "sw":
        return "nesw-resize";
      case "nw":
      case "se":
        return "nwse-resize";
      default:
        return "grab";
    }
  }

  private getPointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private clampOverlayScale(scale: number): number {
    if (!Number.isFinite(scale)) return 1;
    return Math.max(REPLAY_OVERLAY_MIN_SCALE, Math.min(REPLAY_OVERLAY_MAX_SCALE, scale));
  }

  private clampOverlayPosition(id: ReplayOverlayId, x: number, y: number, width: number, height: number, layout: Layout): { x: number; y: number } {
    const minX = getReplayOverlayMinX(id, width, layout.w, this.ruleset.accuracyMode === "lazer");
    // Skin art is often taller or wider than the space it sits in (a stage
    // frame runs the full stage height), so holding its whole rect on screen
    // would pin it in place. Keep a grabbable strip instead.
    if (isReplayStageArtOverlay(id)) {
      const marginX = Math.min(width, 32) / Math.max(1, layout.w);
      const marginY = Math.min(height, 32) / Math.max(1, layout.h);
      return {
        x: Math.max(minX, Math.min(1 - marginX, x)),
        y: Math.max(getReplayOverlayMinY(id, height, layout.h), Math.min(1 - marginY, y)),
      };
    }
    const maxX = Math.max(0, 1 - width / Math.max(1, layout.w));
    const maxY = Math.max(0, 1 - height / Math.max(1, layout.h));
    return {
      x: Math.max(minX, Math.min(maxX, x)),
      y: Math.max(0, Math.min(maxY, y)),
    };
  }

  // Cancelling the touch is what stops iOS from starting a selection or
  // callout on a held finger; pointer events still fire. Touches on bare
  // playfield are left alone.
  private handleOverlayTouchStart = (event: TouchEvent) => {
    if (this.hideHud) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scaleX = this.cssWidth / rect.width;
    const scaleY = this.cssHeight / rect.height;
    const onOverlay = this.activeOverlayPointers.size > 0 || Array.from(event.changedTouches).some((touch) => (
      this.getOverlayAtPoint((touch.clientX - rect.left) * scaleX, (touch.clientY - rect.top) * scaleY, "touch") != null
    ));
    if (onOverlay && event.cancelable) event.preventDefault();
  };

  private handleOverlayPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.hideHud) return;
    const point = this.getCanvasPointerPoint(event);
    if (this.canUseDesktopOverlaySelection(event)) {
      const closeButton = this.getOverlayCloseButtonAtPoint(point.x, point.y);
      if (closeButton) {
        this.selectedOverlayIds.delete(closeButton.id);
        this.suppressPlayfieldClickAt = performance.now();
        this.updateOverlayPlacement(closeButton.id, { enabled: false });
        this.canvas.style.cursor = "";
        event.preventDefault();
        return;
      }
    }
    const hitbox = this.getOverlayAtPoint(point.x, point.y, event.pointerType);
    const desktopSelection = this.canUseDesktopOverlaySelection(event);
    // preventDefault below prevents the browser's normal focus change.
    // Return keyboard control to the canvas after using a settings button.
    if (desktopSelection) this.canvas.focus({ preventScroll: true });
    // A press on the thumb tag still arms the drag; the release decides
    // between a click (toggle the hand) and a move.
    this.missThumbTagPress = hitbox?.id === "misses" && this.isMissThumbTagPoint(point.x, point.y)
      ? { pointerId: event.pointerId, ...point }
      : null;
    if (!hitbox) {
      if (!desktopSelection) return;
      this.selectingOverlays = {
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        currentX: point.x,
        currentY: point.y,
        initialSelection: Array.from(this.selectedOverlayIds),
        additive: event.shiftKey || event.metaKey || event.ctrlKey,
      };
      this.canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (desktopSelection) {
      if (event.shiftKey || event.metaKey || event.ctrlKey) {
        this.toggleOverlaySelection(hitbox.id);
      } else if (!this.selectedOverlayIds.has(hitbox.id)) {
        this.applyOverlaySelection([hitbox.id], false);
      }
    }

    // An instant grab moved the thin health bar beside the lanes, or the miss
    // counter a phone draws over them, whenever a tap or swipe started near
    // it. A second finger on an overlay already held, or on one a finger can
    // drag at once, pinches right away.
    const waiting = this.touchOverlayHold;
    if (event.pointerType === "touch" && waiting?.atOnce && waiting.id === hitbox.id && waiting.pointerId !== event.pointerId) {
      this.startTouchOverlayGesture(waiting);
    }
    const pinching = Array.from(this.activeOverlayPointers.values()).some((pointer) => pointer.id === hitbox.id);
    if (event.pointerType === "touch" && !pinching) {
      this.clearTouchOverlayHold();
      const { pointerId } = event;
      const hold = {
        pointerId, ...point,
        id: hitbox.id,
        atOnce: this.canDragOverlayAtOnce(hitbox, point),
        timer: setTimeout(() => {
          if (this.touchOverlayHold !== hold) return;
          if (this.startTouchOverlayGesture(hold) && typeof navigator !== "undefined") navigator.vibrate?.(8);
        }, OVERLAY_TOUCH_HOLD_MS),
      };
      this.touchOverlayHold = hold;
      event.preventDefault();
      return;
    }
    this.beginOverlayPointerGesture(event.pointerId, event.pointerType, point, hitbox);
    event.preventDefault();
  };

  // The finger is on the overlay itself, which is thick enough to aim at, and
  // is not skin art or, while the replay plays, drawn over the lanes.
  private canDragOverlayAtOnce(box: ReplayOverlayHitbox, point: { x: number; y: number }): boolean {
    if (isReplayStageArtOverlay(box.id)) return false;
    if (point.x < box.x || point.x > box.x + box.width || point.y < box.y || point.y > box.y + box.height) return false;
    const rect = this.canvas.getBoundingClientRect();
    const shownWidth = box.width * rect.width / Math.max(1, this.cssWidth);
    const shownHeight = box.height * rect.height / Math.max(1, this.cssHeight);
    if (Math.min(shownWidth, shownHeight) < OVERLAY_TOUCH_DRAG_MIN_PX) return false;
    return !this._isPlaying || replayOverlayRegion(box, this.cachedLayout ?? this.getLayout()) !== "playfield";
  }

  private startTouchOverlayGesture(hold: NonNullable<ManiaReplayRenderer["touchOverlayHold"]>): boolean {
    this.clearTouchOverlayHold();
    const current = this.destroyed ? null : this.overlayHitboxes.find((box) => box.id === hold.id);
    if (!current) return false;
    this.beginOverlayPointerGesture(hold.pointerId, "touch", { x: hold.x, y: hold.y }, current);
    return true;
  }

  private clearTouchOverlayHold() {
    if (this.touchOverlayHold) clearTimeout(this.touchOverlayHold.timer);
    this.touchOverlayHold = null;
  }

  private beginOverlayPointerGesture(pointerId: number, pointerType: string, point: { x: number; y: number }, hitbox: ReplayOverlayHitbox) {
    this.activeOverlayPointers.set(pointerId, { id: hitbox.id, ...point });
    this.canvas.setPointerCapture(pointerId);
    const placement = this.getOverlayPlacement(hitbox.id);
    const origin = this.getOverlayPlacementOrigin(hitbox);
    const otherPointer = Array.from(this.activeOverlayPointers.entries())
      .find(([otherId, pointer]) => otherId !== pointerId && pointer.id === hitbox.id);

    if (otherPointer) {
      this.draggingOverlay = null;
      this.resizingOverlay = null;
      this.pinchingOverlay = {
        id: hitbox.id,
        pointerIds: [otherPointer[0], pointerId],
        startDistance: Math.max(1, this.getPointerDistance(otherPointer[1], point)),
        startScale: placement.scale,
        startWidth: hitbox.width,
        startHeight: hitbox.height,
      };
      this.canvas.style.cursor = "nwse-resize";
      return;
    }

    const resizeDirection = this.getOverlayResizeDirection(hitbox, point.x, point.y, pointerType);
    if (resizeDirection) {
      this.resizingOverlay = {
        id: hitbox.id,
        direction: resizeDirection,
        pointerId,
        startX: point.x,
        startY: point.y,
        startPlacementX: origin.x,
        startPlacementY: origin.y,
        startScale: placement.scale,
        startWidth: hitbox.width,
        startHeight: hitbox.height,
        selected: this.getSelectedOverlaySnapshots(hitbox.id),
      };
      this.canvas.style.cursor = this.getOverlayPointerCursor(point.x, point.y);
      return;
    }

    this.draggingOverlay = {
      id: hitbox.id,
      pointerId,
      startX: point.x,
      startY: point.y,
      startPlacementX: origin.x,
      startPlacementY: origin.y,
      width: hitbox.width,
      height: hitbox.height,
      selected: this.getSelectedOverlaySnapshots(hitbox.id),
    };
    this.canvas.style.cursor = "grabbing";
  }

  private handleOverlayPointerMove = (event: PointerEvent) => {
    // Recover even if the release happened outside the browser and no
    // pointerup/cancel arrived. Never keep dragging on a plain mouse hover.
    if (event.pointerType === "mouse" && event.buttons === 0) this.cancelOverlayInteractions();
    const layout = this.cachedLayout ?? this.getLayout();
    const point = this.getCanvasPointerPoint(event);
    this.lazerLeaderboardHovered = event.pointerType === "mouse" && this.overlayHitboxes.some((box) => (
      box.id === "leaderboard" && point.x >= box.x && point.x <= box.x + box.width
      && point.y >= box.y && point.y <= box.y + box.height
    ));
    const hold = this.touchOverlayHold;
    if (hold?.pointerId === event.pointerId) {
      const started = Math.hypot(point.x - hold.x, point.y - hold.y) > OVERLAY_TOUCH_HOLD_SLOP_PX;
      if (started && !hold.atOnce) this.clearTouchOverlayHold();
      if (!started || !hold.atOnce || !this.startTouchOverlayGesture(hold)) {
        event.preventDefault();
        return;
      }
    }
    const activePointer = this.activeOverlayPointers.get(event.pointerId);
    if (activePointer) {
      this.activeOverlayPointers.set(event.pointerId, { ...activePointer, ...point });
    }

    if (this.selectingOverlays) {
      if (event.pointerId !== this.selectingOverlays.pointerId) return;
      this.selectingOverlays.currentX = point.x;
      this.selectingOverlays.currentY = point.y;
      const rect = this.getSelectionRect();
      if (rect) {
        const selectedIds = this.selectingOverlays.additive
          ? Array.from(new Set([...this.selectingOverlays.initialSelection, ...this.getOverlaysInRect(rect)]))
          : this.getOverlaysInRect(rect);
        this.selectedOverlayIds = new Set(selectedIds);
      }
      if (!this._isPlaying) this.render();
      event.preventDefault();
      return;
    }

    if (this.pinchingOverlay && this.pinchingOverlay.pointerIds.includes(event.pointerId)) {
      const [firstId, secondId] = this.pinchingOverlay.pointerIds;
      const first = this.activeOverlayPointers.get(firstId);
      const second = this.activeOverlayPointers.get(secondId);
      if (!first || !second) return;
      const nextScale = this.clampOverlayScale(
        this.pinchingOverlay.startScale * (this.getPointerDistance(first, second) / this.pinchingOverlay.startDistance),
      );
      const scaleRatio = nextScale / Math.max(0.001, this.pinchingOverlay.startScale);
      const pinchBox = this.overlayHitboxes.find((hitbox) => hitbox.id === this.pinchingOverlay?.id);
      const origin = pinchBox
        ? this.getOverlayPlacementOrigin(pinchBox)
        : this.getOverlayPlacement(this.pinchingOverlay.id);
      const nextPosition = this.clampOverlayPosition(
        this.pinchingOverlay.id,
        origin.x,
        origin.y,
        this.pinchingOverlay.startWidth * scaleRatio,
        this.pinchingOverlay.startHeight * scaleRatio,
        layout,
      );
      this.updateOverlayPlacement(this.pinchingOverlay.id, { ...nextPosition, scale: nextScale });
      event.preventDefault();
      return;
    }

    if (this.resizingOverlay) {
      if (event.pointerId !== this.resizingOverlay.pointerId) return;
      const resize = this.resizingOverlay;
      const dx = point.x - resize.startX;
      const dy = point.y - resize.startY;
      const deltas = [
        resize.direction.includes("e") ? dx / Math.max(1, resize.startWidth) : null,
        resize.direction.includes("w") ? -dx / Math.max(1, resize.startWidth) : null,
        resize.direction.includes("s") ? dy / Math.max(1, resize.startHeight) : null,
        resize.direction.includes("n") ? -dy / Math.max(1, resize.startHeight) : null,
      ].filter((value): value is number => value != null);
      const dominantDelta = deltas.reduce(
        (selected, value) => Math.abs(value) > Math.abs(selected) ? value : selected,
        0,
      );
      const nextScale = this.clampOverlayScale(resize.startScale * Math.max(0.1, 1 + dominantDelta));
      const scaleRatio = nextScale / Math.max(0.001, resize.startScale);
      const nextWidth = resize.startWidth * scaleRatio;
      const nextHeight = resize.startHeight * scaleRatio;
      const nextPosition = this.clampOverlayPosition(
        resize.id,
        resize.startPlacementX + (resize.direction.includes("w") ? (resize.startWidth - nextWidth) / Math.max(1, layout.w) : 0),
        resize.startPlacementY + (resize.direction.includes("n") ? (resize.startHeight - nextHeight) / Math.max(1, layout.h) : 0),
        nextWidth,
        nextHeight,
        layout,
      );
      if (resize.selected.length > 1) {
        const nextPlacements = resize.selected.map((item) => {
          const itemScale = this.clampOverlayScale(item.scale * scaleRatio);
          const itemRatio = itemScale / Math.max(0.001, item.scale);
          const itemPosition = this.clampOverlayPosition(
            item.id,
            item.x + (resize.direction.includes("w") ? (item.width - item.width * itemRatio) / Math.max(1, layout.w) : 0),
            item.y + (resize.direction.includes("n") ? (item.height - item.height * itemRatio) / Math.max(1, layout.h) : 0),
            item.width * itemRatio,
            item.height * itemRatio,
            layout,
          );
          return [item.id, { ...itemPosition, scale: itemScale }] as const;
        });
        this.updateOverlayPlacements(nextPlacements);
      } else {
        this.updateOverlayPlacement(resize.id, { ...nextPosition, scale: nextScale });
      }
      event.preventDefault();
      return;
    }

    if (this.draggingOverlay) {
      if (event.pointerId !== this.draggingOverlay.pointerId) return;
      const drag = this.draggingOverlay;
      const dx = (point.x - drag.startX) / Math.max(1, layout.w);
      const dy = (point.y - drag.startY) / Math.max(1, layout.h);
      const next = this.clampOverlayPosition(
        drag.id,
        drag.startPlacementX + dx,
        drag.startPlacementY + dy,
        drag.width,
        drag.height,
        layout,
      );
      if (drag.selected.length > 1) {
        this.updateOverlayPlacements(drag.selected.map((item) => [
          item.id,
          this.clampOverlayPosition(item.id, item.x + dx, item.y + dy, item.width, item.height, layout),
        ] as const));
      } else {
        this.updateOverlayPlacement(drag.id, next);
      }
      event.preventDefault();
      return;
    }

    this.setMissThumbTagHovered(this.isMissThumbTagPoint(point.x, point.y));
    this.canvas.style.cursor = this.getOverlayPointerCursor(point.x, point.y);
  };

  private handleOverlayPointerEnd = (event: PointerEvent) => {
    const point = this.getCanvasPointerPoint(event);
    if (this.missThumbTagPress?.pointerId === event.pointerId) {
      const press = this.missThumbTagPress;
      this.missThumbTagPress = null;
      if (Math.hypot(point.x - press.x, point.y - press.y) < 4 && this.isMissThumbTagPoint(point.x, point.y)) {
        const next: ReplayThumbHand = this.missThumbHand === "left" ? "right" : "left";
        this.setMissThumbHand(next);
        this.onMissThumbHandChange?.(next);
      }
    }
    if (this.selectingOverlays?.pointerId === event.pointerId) {
      const marquee = this.getSelectionRect();
      if (marquee && marquee.width < 4 && marquee.height < 4 && !this.selectingOverlays.additive) {
        this.selectedOverlayIds.clear();
      }
    }
    this.finishOverlayPointerInteraction(event.pointerId);
    this.canvas.style.cursor = this.getOverlayPointerCursor(point.x, point.y);
  };

  // Cancellation only ends the gesture. It must not toggle a thumb tag or
  // clear a selection as though a click had completed successfully.
  private handleOverlayPointerCancel = (event: PointerEvent) => {
    this.finishOverlayPointerInteraction(event.pointerId);
  };

  private handleOverlayWindowBlur = () => {
    this.lazerLeaderboardHovered = false;
    this.cancelOverlayInteractions();
  };

  private finishOverlayPointerInteraction(pointerId: number) {
    const hadMarquee = this.selectingOverlays?.pointerId === pointerId;
    if (this.touchOverlayHold?.pointerId === pointerId) this.clearTouchOverlayHold();
    this.activeOverlayPointers.delete(pointerId);
    if (this.missThumbTagPress?.pointerId === pointerId) this.missThumbTagPress = null;
    if (hadMarquee) this.selectingOverlays = null;
    if (this.pinchingOverlay?.pointerIds.includes(pointerId)) this.pinchingOverlay = null;
    if (this.resizingOverlay?.pointerId === pointerId) this.resizingOverlay = null;
    if (this.draggingOverlay?.pointerId === pointerId) this.draggingOverlay = null;
    if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
    this.canvas.style.cursor = "";
    if (hadMarquee && !this._isPlaying && !this.destroyed) this.render();
  }

  private cancelOverlayInteractions() {
    this.clearTouchOverlayHold();
    const pointers = new Set(this.activeOverlayPointers.keys());
    // Marquee selection also captures the pointer, but has no overlay id.
    for (const gesture of [this.selectingOverlays, this.draggingOverlay, this.resizingOverlay, this.missThumbTagPress]) {
      if (gesture) pointers.add(gesture.pointerId);
    }
    for (const pointerId of this.pinchingOverlay?.pointerIds ?? []) pointers.add(pointerId);
    for (const pointerId of pointers) this.finishOverlayPointerInteraction(pointerId);
  }

  private handleOverlayPointerLeave = () => {
    this.lazerLeaderboardHovered = false;
    this.setMissThumbTagHovered(false);
    if (!this.draggingOverlay && !this.resizingOverlay && !this.pinchingOverlay && !this.selectingOverlays) this.canvas.style.cursor = "";
  };

  // Arrow keys move the selected overlays, for the pixel of travel a mouse
  // drag cannot land. Without a selection the keys are left to the page.
  private handleOverlayKeyDown = (event: KeyboardEvent) => {
    if (!this.applyOverlayNudgeKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  private applyOverlayNudgeKey(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "target">): boolean {
    const step = OVERLAY_NUDGE_KEYS[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return false;
    if (this.destroyed || this.draggingOverlay || this.resizingOverlay || this.pinchingOverlay || this.selectingOverlays) return false;
    const target = event.target as HTMLElement | null;
    // This capture listener runs before controls receive their keys. Custom
    // dropdowns use buttons/listboxes, and modal focus can still be on the
    // page while a dialog opens, so neither may inherit an overlay selection.
    if (target?.isContentEditable || target?.closest?.(
      'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"]), [role="listbox"], [role="combobox"], [role="option"], [role="slider"], [role="menu"], [role="tablist"], [role="dialog"], dialog',
    )) return false;
    if (isModalOpen()) return false;
    if (!this.canEditOverlays()) return false;
    this.pruneSelectedOverlays();
    if (this.selectedOverlayIds.size === 0) return false;
    const distance = event.shiftKey ? OVERLAY_NUDGE_FAST_PX : OVERLAY_NUDGE_PX;
    return this.nudgeSelectedOverlays(step.x * distance, step.y * distance);
  }

  private nudgeSelectedOverlays(dx: number, dy: number): boolean {
    const [first] = this.selectedOverlayIds;
    if (!first) return false;
    const snapshots = this.getSelectedOverlaySnapshots(first);
    if (snapshots.length === 0) return false;
    const layout = this.cachedLayout ?? this.getLayout();
    this.updateOverlayPlacements(snapshots.map((item) => [
      item.id,
      this.clampOverlayPosition(
        item.id,
        item.x + dx / Math.max(1, layout.w),
        item.y + dy / Math.max(1, layout.h),
        item.width,
        item.height,
        layout,
      ),
    ] as const));
    // Every press starts from where the overlay is drawn, so a held arrow key
    // needs the moved frame on screen before the next repeat lands;
    // updateOverlayPlacements only redraws a paused stage.
    if (this._isPlaying) this.render();
    return true;
  }

  resetOverlaySize(id: ReplayOverlayId) {
    const layout = this.cachedLayout ?? this.getLayout();
    const box = this.overlayHitboxes.find((hitbox) => hitbox.id === id);
    const current = this.getOverlayPlacement(id);
    const reference: ReplayOverlayReference = {
      width: layout.w, height: layout.h,
      playfieldX: layout.playfieldX, playfieldWidth: layout.playfieldWidth,
      hudScale: id === "leaderboard" && this.ruleset.accuracyMode === "lazer" ? layout.h / 768 : this.getHudScale(layout),
      spacingScale: 1,
      region: "playfield",
    };
    const origin = box ? this.getOverlayPlacementOrigin(box) : null;
    const settings = updateReplayOverlayPlacement(this.getOverlaySettingsSnapshot(), id, {
      x: origin ? origin.x : current.x,
      y: origin ? origin.y : current.y,
      scale: DEFAULT_REPLAY_OVERLAY_SETTINGS[id].scale,
      reference,
    }, this.ruleset.accuracyMode === "lazer");
    this.setOverlaySettings(settings);
    this.onOverlaySettingsChange?.(this.getOverlaySettingsSnapshot());
  }

  /** Hands a piece of stage art back to the spot the skin authored for it. */
  resetOverlayPlacement(id: ReplayOverlayId) {
    const settings = updateReplayOverlayPlacement(this.getOverlaySettingsSnapshot(), id, {
      x: REPLAY_OVERLAY_ANCHORED_COORD,
      y: REPLAY_OVERLAY_ANCHORED_COORD,
      scale: DEFAULT_REPLAY_OVERLAY_SETTINGS[id].scale,
      reference: undefined,
    }, this.ruleset.accuracyMode === "lazer");
    this.setOverlaySettings(settings);
    this.onOverlaySettingsChange?.(this.getOverlaySettingsSnapshot());
  }

  private updateOverlayPlacement(id: ReplayOverlayId, placement: Partial<ReplayOverlaySettings[ReplayOverlayId]>) {
    const settings = this.getOverlaySettingsSnapshot();
    const layout = this.cachedLayout ?? this.getLayout();
    const current = getReplayOverlayPlacement(settings, id, this.ruleset.accuracyMode === "lazer");
    const nextSettings = normalizeReplayOverlaySettings(updateReplayOverlayPlacement(settings, id, {
      ...placement,
      reference: placement.x !== undefined || placement.y !== undefined
        ? this.getCurrentOverlayReference(layout, id)
        : current.reference,
    }, this.ruleset.accuracyMode === "lazer"));
    this.overlaySettings = nextSettings;
    this.overlaySettingsInputSignature = JSON.stringify(nextSettings);
    this.overlayLayoutPrepared = false;
    this.onOverlaySettingsChange?.(nextSettings);
    if (!this._isPlaying) this.render();
  }

  private updateOverlayPlacements(placements: Array<readonly [ReplayOverlayId, Partial<ReplayOverlaySettings[ReplayOverlayId]>]>) {
    let draft = this.getOverlaySettingsSnapshot();
    const layout = this.cachedLayout ?? this.getLayout();
    for (const [id, placement] of placements) {
      draft = updateReplayOverlayPlacement(draft, id, {
        ...placement,
        reference: this.getCurrentOverlayReference(layout, id),
      }, this.ruleset.accuracyMode === "lazer");
    }
    const nextSettings = normalizeReplayOverlaySettings(draft);
    this.overlaySettings = nextSettings;
    this.overlaySettingsInputSignature = JSON.stringify(nextSettings);
    this.overlayLayoutPrepared = false;
    this.onOverlaySettingsChange?.(nextSettings);
    if (!this._isPlaying) this.render();
  }

  private tick() {
    if (!this._isPlaying) return;
    // A transient clock/render error must not strand playback until the
    // preview's watchdog restarts it. Retry on the next animation frame and
    // keep the first error visible without flooding the console each frame.
    try {
      this.advanceFrame();
    } catch (error) {
      if (!this.frameErrorLogged) {
        this.frameErrorLogged = true;
        console.error("[replay] frame failed, continuing", error);
      }
    } finally {
      if (this._isPlaying) this.animFrameId = requestAnimationFrame(() => this.tick());
    }
  }

  private advanceFrame() {
    const now = performance.now();
    const external = this.externalClock?.() ?? null;

    if (external) {
      if (!external.stalled) {
        const audioTime = Math.max(-(this.leadInMs || 0), Math.min(external.time, this.totalDuration));
        const newTime = this.getSmoothedExternalTime(audioTime, now);
        if (newTime >= this.currentTime || newTime > this.currentTime - 6) {
          this.currentTime = newTime;
        } else if (newTime < this.currentTime - 50) {
          this.currentTime = audioTime;
          this.recomputeStatsUpTo(this.currentTime);
          this.resetAudioClockSmoothing(audioTime, now);
        }
      } else {
        this.resetAudioClockSmoothing();
      }
    } else {
      this.resetAudioClockSmoothing();
      const dt = (now - this.lastRenderTime) * this.playbackSpeed * this.modRate;
      this.currentTime += dt;
    }

    this.lastRenderTime = now;
    if (this.currentTime >= this.totalDuration) {
      this.currentTime = this.totalDuration;
      this._isPlaying = false;
    }
    this.advanceStats();
    this.fireHitsounds();
    this.updateFpsCounter(now);
    this.render();
    if (!this._isPlaying && this.overlaySettings.leaderboard.collapseDuringPlay) this.animateLazerLeaderboard(LAZER_LEADERBOARD.panelDurationMs);
  }

  private getSmoothedExternalTime(audioTime: number, now: number): number {
    if (this.audioClockAnchorTime == null) {
      this.resetAudioClockSmoothing(audioTime, now);
      return audioTime;
    }

    // A freshly anchored song has not proven it is running. After a seek,
    // phones report the element playable, unpaused and no longer seeking
    // while the decoder is still spinning up and currentTime sits still, so
    // predicting from the wall clock ran the notes ahead of a silent song
    // and snapped them back at every 80ms of drift. Hold at the song's own
    // time until it moves.
    if (!this.audioClockRunning) {
      if (audioTime === this.audioClockAnchorTime) return audioTime;
      this.audioClockAnchorTime = audioTime;
      this.audioClockAnchorNow = now;
      this.audioClockRunning = true;
      return audioTime;
    }

    const predicted = this.audioClockAnchorTime + (now - this.audioClockAnchorNow) * this.playbackSpeed * this.modRate;
    const drift = audioTime - predicted;

    if (Math.abs(drift) > 80) {
      this.resetAudioClockSmoothing(audioTime, now);
      return audioTime;
    }

    if (Math.abs(drift) > 8) {
      const corrected = predicted + drift * 0.18;
      this.audioClockAnchorTime = corrected;
      this.audioClockAnchorNow = now;
      return corrected;
    }

    return predicted;
  }

  private resetAudioClockSmoothing(time: number | null = null, now = performance.now()) {
    this.audioClockAnchorTime = time;
    this.audioClockAnchorNow = now;
    this.audioClockRunning = false;
  }

  private resetFpsCounter(now = performance.now()) {
    // Restart the sampling window but keep the last reading on screen:
    // zeroing it made the corner counter blink out for the first half-second
    // after every resume.
    this.fpsSampleStartedAt = now;
    this.fpsFrameCount = 0;
  }

  private updateFpsCounter(now: number) {
    if (this.fpsSampleStartedAt <= 0) this.resetFpsCounter(now);
    this.fpsFrameCount++;
    const elapsed = now - this.fpsSampleStartedAt;
    if (elapsed >= 500) {
      this.measuredFps = Math.round((this.fpsFrameCount * 1000) / elapsed);
      this.fpsMaxObserved = Math.max(this.fpsMaxObserved, this.measuredFps);
      this.fpsSampleStartedAt = now;
      this.fpsFrameCount = 0;
    }
  }

  // The display refresh rate the renderer is realistically chasing: rAF locks
  // to the monitor, so the highest fps ever observed snapped to a common
  // refresh rate is the "960" in stable's "935/960fps" readout.
  private getFpsTarget(): number {
    const candidates = [60, 75, 90, 120, 144, 165, 240, 360, 480];
    for (const candidate of candidates) {
      if (this.fpsMaxObserved <= candidate + 2) return candidate;
    }
    return candidates[candidates.length - 1];
  }

  private render(forceHudSnapshot = false) {
    if (!this.app) return;
    if (this.lazerLeaderboard) this.lazerLeaderboard.container.visible = false;
    this.replayInfoOverlays?.hide();

    const layout = this.getLayout();
    this.currentKeyState = this.getCurrentKeyState();
    this.updateHiddenCoverage();
    this.updateHudSnapshotIfNeeded(forceHudSnapshot);

    if (this.staticDirty) {
      this.staticGraphics.clear();
      this.renderStaticPlayfield(layout);
      this.staticDirty = false;
    }

    this.gameplayGraphics.clear();
    this.inputOverlayGraphics.clear();
    this.flashlightGraphics.clear();
    this.hudGraphics.clear();
    this.selectionGraphics.clear();
    for (const layer of this.overlayLayers.values()) layer.graphics.clear();
    this.graphics = this.gameplayGraphics;
    this.beginSkinSpriteFrame();
    this.beginTextFrame();

    // Reset before anything draws: stage art registers its hitboxes from the
    // gameplay passes, well before the HUD's.
    this.overlayHitboxes = [];
    this.customMediaFrame = null;
    if (this.customMediaSprite) this.customMediaSprite.visible = false;
    this.missThumbTagHitbox = null;
    this.stageArtOverlayIds.clear();
    this.stageArtOriginOffsets.clear();
    this.storyboardOccludesPlayfield = false;
    this.renderBackground(layout);
    this.renderStoryboard(layout);
    // A storyboard-only canvas is the whole render: everything below draws a
    // playfield this instance does not have.
    if (this.storyboardOnly) {
      this.finishSkinSpriteFrame();
      this.finishTextFrame();
      this.app.render();
      return;
    }
    if (!this.storyboardOccludesPlayfield) {
      this.graphics = this.inputOverlayGraphics;
      this.renderSegmentOverlays(layout);
      this.graphics = this.gameplayGraphics;
      this.renderStageFurnitureUnder(layout);
      // skin.ini KeysUnderNotes: the key area belongs below the notes, which
      // is how arrow and deck skins keep their receptors from covering the
      // hit. Sprite order is draw order, so this is the whole implementation.
      const keysUnderNotes = this.skinSettings.style === "bars" && this.skinProfile.keysUnderNotes;
      if (keysUnderNotes) this.renderReceptors(layout);
      if (this.showInputOverlay && this.inputOverlayOnly) {
        this.renderInputOverlayNotes(layout);
      } else {
        this.renderNotes(layout);
        if (this.etterna) this.renderEtternaMines(layout);
      }
      this.renderJudgmentLine(layout);
      if (!keysUnderNotes) this.renderReceptors(layout);
    }
    this.renderStageFurnitureOver(layout);
    if (!this.storyboardOccludesPlayfield && !(this.showInputOverlay && this.inputOverlayOnly)) this.renderHitLighting(layout);
    if (this.etterna && !this.storyboardOccludesPlayfield) this.renderEtternaMineExplosions(layout);
    if (this.hasFlashlightMod) {
      this.graphics = this.flashlightGraphics;
      this.renderFlashlightOverlay(layout);
    }

    // Storyboard Overlay sprites cover the playfield, not the interface. Keep
    // both HUD geometry and imported HUD skin sprites above that layer; text
    // already has its own later stage containers.
    this.graphics = this.hudGraphics;
    this.activeSkinSprites = this.hudSkinSprites;
    if (this.showHealthBar) this.renderHealthBar(layout);
    if (!this.hideHud) {
      this.renderHUD(layout);
    } else {
      if (this.showJudgements) this.renderJudgementPop(layout);
      if (this.showCombo) this.renderCombo(layout);
    }
    this.graphics = this.selectionGraphics;
    this.renderOverlaySelectionAffordances(layout);
    this.customMediaLayer?.place(this.customMediaFrame, layout.w, layout.h, this.selectedOverlayIds.has("media"));
    this.graphics = this.hudGraphics;
    this.finishSkinSpriteFrame();
    this.finishTextFrame();
    this.graphics = this.gameplayGraphics;
    this.activeSkinSprites = this.gameplaySkinSprites;
    this.app.render();
  }

  private renderBackground(_layout: Layout) {
    const transitionProgress = this.backgroundTransitionStartedAt > 0
      ? Math.min(1, (performance.now() - this.backgroundTransitionStartedAt) / BACKGROUND_FADE_DURATION_MS)
      : 1;
    if (this.previousBackgroundSprite) this.previousBackgroundSprite.alpha = 1 - transitionProgress;
    if (this.backgroundSprite) this.backgroundSprite.alpha = transitionProgress;

    if (transitionProgress >= 1) {
      if (this.previousBackgroundSprite) {
        this.backgroundLayer.removeChild(this.previousBackgroundSprite);
        this.previousBackgroundSprite.destroy({ texture: false, textureSource: false });
      }
      this.previousBackgroundSprite = null;
      this.previousBackgroundImage = null;
      this.backgroundTransitionStartedAt = 0;
    } else if (!this._isPlaying) {
      requestAnimationFrame(() => {
        if (!this._isPlaying) this.render();
      });
    }
  }

  private renderStaticBackgroundBands(layout: Layout) {
    if (this.transparentBackground) return;
    const g = this.staticGraphics;
    const { w, h } = layout;
    this.fillRectInto(g, 0, 0, w, h, "#0a0a18", 1);
    this.fillRectInto(g, 0, h * 0.34, w, h * 0.33, "#1a1016", 0.8);
    this.fillRectInto(g, 0, h * 0.66, w, h * 0.34, "#0c0c14", 1);
    g.rect(0, 0, w, h).fill({ color: 0x000000, alpha: this.backgroundDim / 100 });
  }

  private renderStaticPlayfield(layout: Layout) {
    this.renderStaticBackgroundBands(layout);
    const { w, h, playfieldX, playfieldWidth } = layout;
    // The alternating column tints, boundary lines and border rect are the
    // built-in "bars" look. A skin with real column art drives its own stage
    // (Colour{n} backgrounds, ColumnLineWidth lines, stage frame), and the
    // extra cosmetics read as lines the skin never had.
    const hasImportedColumnArt = this.skinProfile.assets.columns.some(
      (column) => column && Object.values(column).some(Boolean),
    );
    const showColumnDividers = this.skinSettings.style === "bars" && !hasImportedColumnArt;
    const g = this.staticGraphics;

    if (!this.barePlayfield) {
      this.fillRectInto(g, 0, 0, playfieldX, h, "#000000", 0.24);
      this.fillRectInto(g, playfieldX + playfieldWidth, 0, w - playfieldX - playfieldWidth, h, "#000000", 0.24);
      // One fill across the whole stage, ColumnSpacing gaps included: in game
      // a gap shows the map art, which makes the lanes hard to read unless
      // the background is dimmed all the way.
      const playfieldAlpha = this.blackPlayfield ? 1 : hasImportedColumnArt ? 0 : 0.12;
      if (playfieldAlpha > 0 && this.keyCount > 0) {
        const first = this.getColumnLayout(0, layout);
        const last = this.getColumnLayout(this.keyCount - 1, layout);
        this.fillRectInto(g, first.x, 0, last.x + last.width - first.x, h, "#000000", playfieldAlpha);
      }

      for (let col = 0; showColumnDividers && col < this.keyCount; col++) {
        const { x, width } = this.getColumnLayout(col, layout);
        this.fillRectInto(g, x, 0, width, h, "#ffffff", col % 2 === 0 ? 0.02 : 0.04);
      }
    }

    // skin.ini Colour{n}: the column background, alpha included - it decides
    // how much of the map art shows through each lane, so it paints over the
    // default playfield fill rather than replacing the note palette. Preview
    // stages skip it: they sit on the page's own art with no stage behind
    // them, and most skins declare an opaque black lane there. Each lane
    // also covers the ColumnSpacing gap to its right, like the fill above.
    if (this.skinSettings.style === "bars" && !this.barePlayfield) {
      for (let col = 0; col < this.keyCount; col++) {
        const declared = this.skinProfile.columnBackgrounds[col];
        if (!declared) continue;
        const { x, width } = this.getColumnLayout(col, layout);
        const right = col + 1 < this.keyCount ? Math.max(x + width, this.getColumnLayout(col + 1, layout).x) : x + width;
        const alpha = declared.length === 9 ? parseInt(declared.slice(7, 9), 16) / 255 : 1;
        this.fillRectInto(g, x, 0, right - x, h, declared.slice(0, 7), alpha);
      }
    }

    const topFadeHeight = this.barePlayfield ? Math.min(56, h * 0.14) : 0;
    if (showColumnDividers) {
      for (let i = 0; i <= this.keyCount; i++) {
        const x = i < this.keyCount ? this.getColumnLayout(i, layout).x : playfieldX + playfieldWidth;
        this.lineWithTopFadeInto(g, x, 0, x, h, "#ffffff", 0.08, 1, topFadeHeight);
      }
    }
    if (this.barePlayfield) {
      if (showColumnDividers) this.lineInto(g, playfieldX, h - 1, playfieldX + playfieldWidth, h - 1, "#ffffff", 0.1, 2);
    } else if (!hasImportedColumnArt) {
      this.rectInto(g, playfieldX, 0, playfieldWidth, h, "#ffffff", 0.15, 2);
    }

    this.renderSkinColumnLines(g, layout);
  }

  // skin.ini column lines (ColumnLineWidth + ColourColumnLine): keys+1
  // boundary lines including the outer stage edges, in skin 480-space units.
  // Only drawn when the imported skin set the key explicitly, so built-in
  // styles and older imports keep their current look.
  private renderSkinColumnLines(g: Graphics, layout: Layout) {
    const widths = this.skinProfile.columnLineWidths;
    if (widths.length === 0) return;
    const { h } = layout;
    const rawColor = this.skinProfile.columnLineColor || "#ffffff";
    const color = rawColor.slice(0, 7);
    const alpha = rawColor.length === 9 ? parseInt(rawColor.slice(7, 9), 16) / 255 : 1;
    const columns = Array.from({ length: this.keyCount }, (_, col) => this.getColumnLayout(col, layout));
    const rects = skinColumnLineRects(
      (boundary) => widths[boundary] ?? 0,
      columns.map((column) => column.x),
      columns.map((column) => column.width),
      layout.layoutScale,
    );
    for (const rect of rects) this.fillRectInto(g, rect.x, 0, rect.width, h, color, alpha);
  }

  // Native @1x dimensions for stage furniture: imported assets carry their
  // pixel size, and the texture stands in for older stored settings that do
  // not. Null while the texture is still decoding - callers skip that frame
  // and the load's re-render picks it up.
  private getStageAssetNativeSize(asset: ReplaySkinImageAsset): { width: number; height: number } | null {
    const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    let rawWidth = asset.width && asset.width > 0 ? asset.width : 0;
    let rawHeight = asset.height && asset.height > 0 ? asset.height : 0;
    if (!rawWidth || !rawHeight) {
      const texture = this.getTexture(asset);
      if (texture === Texture.EMPTY) return null;
      rawWidth = rawWidth || texture.width;
      rawHeight = rawHeight || texture.height;
    }
    if (!(rawWidth > 0) || !(rawHeight > 0)) return null;
    return { width: rawWidth / scale, height: rawHeight / scale };
  }

  // Furniture height rule shared with the catalog preview renderer: @1x
  // pixels are 768-space units, converted into the 480-unit stage space and
  // then to canvas px via layoutScale.
  private getStageAssetHeight(asset: ReplaySkinImageAsset, layout: Layout): number {
    const native = this.getStageAssetNativeSize(asset);
    return Math.max(1, (native?.height ?? 0) * (480 / 768) * layout.layoutScale);
  }

  private isStageArtPlaced(id: ReplayOverlayId): boolean {
    const placement = this.getOverlayPlacement(id);
    return placement.x !== REPLAY_OVERLAY_ANCHORED_COORD || placement.y !== REPLAY_OVERLAY_ANCHORED_COORD;
  }

  // Build a moved piece in its authored viewport first, then apply the HUD
  // transform. Rebuilding it at the new stage height before fitting would
  // enlarge it a second time and pull frames away from their HUD contents.
  private getStageArtLayout(layout: Layout, id: ReplayOverlayId): Layout {
    if (!this.isStageArtPlaced(id)) return layout;
    const size = this.getOverlaySizeReference(layout, id);
    return this.calculateLayout(size.width, size.height);
  }

  // Stage art (the skin's frame, deck and health bar) is placed the way the
  // HUD overlays are, except the skin authors its default spot: the placement
  // stays anchored to the geometry below until someone drags or resizes the
  // piece, so a skin looks untouched until it is touched. The returned rect is
  // what gets drawn; the hitbox pushed for it is trimmed to the art's visible
  // pixels, and `scale` combines the placement and viewport multipliers for
  // callers that draw several pieces off one frame.
  private getStageArtFrame(
    layout: Layout,
    id: ReplayOverlayId,
    base: ReplayOverlayFrame,
    art?: { asset: ReplaySkinImageAsset; rotatedCcw?: boolean; bounds?: SkinArtBounds },
  ): (ReplayOverlayFrame & { scale: number }) | null {
    const bounds = art?.bounds ?? (art ? getSkinArtOpaqueBounds(art.asset.src) : null);
    const blank = bounds != null && (bounds.right <= bounds.left || bounds.bottom <= bounds.top);
    if (!blank) this.stageArtOverlayIds.add(id);
    const placement = this.getOverlayPlacement(id);
    if (!placement.enabled) return null;
    const placed = this.isStageArtPlaced(id);
    const reference = placement.reference ?? this.getOverlayReference(layout);
    const scale = placement.scale * (placed ? replayOverlayLayoutScale(this.getOverlaySizeReference(layout, id), layout) : 1);
    const width = Math.max(1, base.width * scale);
    const height = Math.max(1, base.height * scale);
    // The visible center follows the leaderboard's vertical-center rule.
    // Transparent padding must not shift a decorative frame's anchor.
    const centerY = bounds
      ? art?.rotatedCcw ? 1 - (bounds.left + bounds.right) / 2 : (bounds.top + bounds.bottom) / 2
      : 0.5;
    const frame = {
      x: placement.x === REPLAY_OVERLAY_ANCHORED_COORD ? base.x : replayOverlayX(placement.x, width, reference, layout),
      y: placement.y === REPLAY_OVERLAY_ANCHORED_COORD ? base.y : replayOverlayCenteredY(placement.y, height * centerY * 2, reference, layout),
      width,
      height,
      scale,
    };
    if (blank) return frame;
    const hitbox = bounds ? this.getStageArtHitbox(frame, bounds, art?.rotatedCcw === true) : frame;
    this.stageArtOriginOffsets.set(id, { x: hitbox.x - frame.x, y: hitbox.y - frame.y });
    this.overlayHitboxes.push({ id, x: hitbox.x, y: hitbox.y, width: hitbox.width, height: hitbox.height });
    return frame;
  }

  // The art's visible box inside its drawn rect. A rotated piece (the mania
  // health bar) has its texture's x axis running up the screen, so the two
  // fraction pairs swap and the vertical one reads from the bottom.
  private getStageArtHitbox(frame: ReplayOverlayFrame, bounds: SkinArtBounds, rotatedCcw: boolean): ReplayOverlayFrame {
    const [left, right] = rotatedCcw ? [bounds.top, bounds.bottom] : [bounds.left, bounds.right];
    const [top, bottom] = rotatedCcw ? [1 - bounds.right, 1 - bounds.left] : [bounds.top, bounds.bottom];
    return {
      x: frame.x + frame.width * left,
      y: frame.y + frame.height * top,
      width: Math.max(1, frame.width * (right - left)),
      height: Math.max(1, frame.height * (bottom - top)),
    };
  }

  /** Stage art this skin draws, whether or not it is currently shown. */
  listStageArtOverlayIds(): ReplayOverlayId[] {
    return Array.from(this.stageArtOverlayIds ?? []);
  }

  // Stage furniture under the notes: the column light beneath held keys and
  // the hit-position hint strip. Bars style only - it is the style every .osk
  // import forces, and the synthetic styles have no stage art to draw.
  private renderStageFurnitureUnder(layout: Layout) {
    if (this.skinSettings.style !== "bars") return;
    const stage = this.skinProfile.assets.stage;
    const light = getReplaySkinStageAsset(this.skinProfile, "light");
    const hint = getReplaySkinStageAsset(this.skinProfile, "hint");
    if (!light && !hint) return;
    const { judgmentY, playfieldX, playfieldWidth } = layout;
    const upscroll = this.skinSettings.upscroll;

    if (hint) {
      // The hint marks the hit position across the whole stage, centred on
      // the judgement line. Under the lights, as in game.
      const height = this.getStageAssetHeight(hint, layout) * SKIN_HINT_HEIGHT_SCALE;
      const centerX = playfieldX + playfieldWidth / 2;
      if (upscroll) {
        this.drawSkinImage(hint, centerX, judgmentY - height / 2, playfieldWidth, height, 0.5, 0, 1, 0xffffff, true);
      } else {
        this.drawSkinImage(hint, centerX, judgmentY - height / 2, playfieldWidth, height, 0.5, 0, 1);
      }
    }

    if (light) {
      // Bottom edge at skin.ini LightPosition, not the hit position: the
      // shift between the two is what lets O2Jam-style decks overlap their
      // key tops (see skin-preview-render for the derivation).
      const height = this.getStageAssetHeight(light, layout);
      const hitUnits = getSkinStagePositionUnits(this.stagePosition("hitPosition"));
      const lightUnits = 480 - (this.skinProfile.lightPosition ?? OSU_MANIA_DEFAULT_LIGHT_POSITION);
      const lightShift = (hitUnits - lightUnits) * layout.layoutScale;
      for (let col = 0; col < this.keyCount; col++) {
        if ((this.currentKeyState & (1 << col)) === 0) continue;
        const { x, width } = this.getColumnLayout(col, layout);
        const tintColor = stage.lightColors[col] || "";
        const tint = tintColor ? hexToNumber(tintColor) : 0xffffff;
        if (upscroll) {
          this.drawSkinImage(light, x + width / 2, judgmentY - lightShift, width, height, 0.5, 0, 1, tint, true);
        } else {
          this.drawSkinImage(light, x + width / 2, judgmentY + lightShift - height, width, height, 0.5, 0, 1, tint);
        }
      }
    }
  }

  // Stage furniture over the notes, the layering the game uses: the deck art
  // overlapping the bottom of the stage and the frame flanking it.
  private renderStageFurnitureOver(layout: Layout) {
    if (this.skinSettings.style !== "bars") return;
    const stage = this.skinProfile.assets.stage;
    const left = getReplaySkinStageAsset(this.skinProfile, "left");
    const right = getReplaySkinStageAsset(this.skinProfile, "right");
    if (!stage.bottom && !left && !right) return;
    const upscroll = this.skinSettings.upscroll;

    if (stage.bottom) {
      const artLayout = this.getStageArtLayout(layout, "stageBottom");
      const { h, playfieldX, playfieldWidth } = artLayout;
      // Never stretched to the stage width. Both axes use the asset's native
      // size in the 480-unit playfield space: the wiki's 0.625 note describes
      // that space relative to osu!'s 768-unit screen, not an extra horizontal
      // shrink. Applying 480/768 to the width made authored lane covers span
      // only the middle columns. A too-tall canvas still hangs off the top
      // edge and clips, exactly as in game.
      const native = this.getStageAssetNativeSize(stage.bottom);
      if (native) {
        const width = Math.max(1, native.width * artLayout.layoutScale);
        const height = Math.max(1, native.height * artLayout.layoutScale);
        const frame = this.getStageArtFrame(layout, "stageBottom", {
          x: playfieldX + playfieldWidth / 2 - width / 2,
          y: upscroll ? 0 : h - height,
          width,
          height,
        }, { asset: stage.bottom });
        if (frame) {
          this.drawSkinImage(stage.bottom, frame.x + frame.width / 2, frame.y, frame.width, frame.height, 0.5, 0, 1, 0xffffff, upscroll);
        }
      }
    }

    for (const [asset, id] of [[left, "stageLeft"], [right, "stageRight"]] as const) {
      if (!asset) continue;
      // The frame hangs outside the columns at its own width, stretched down
      // the full stage the way stable scales it to the playfield height.
      const native = this.getStageAssetNativeSize(asset);
      if (!native) continue;
      const artLayout = this.getStageArtLayout(layout, id);
      const { h, playfieldX, playfieldWidth } = artLayout;
      const width = Math.max(1, native.width * (480 / 768) * artLayout.layoutScale);
      const frame = this.getStageArtFrame(layout, id, {
        x: id === "stageLeft" ? playfieldX - width : playfieldX + playfieldWidth,
        y: 0,
        width,
        height: h,
      }, { asset });
      if (!frame) continue;
      this.drawSkinImage(asset, frame.x + frame.width / 2, frame.y, frame.width, frame.height, 0.5, 0, 1);
    }
  }

  // When each column's notes were hit, and the stretches its holds were held
  // for, both sorted by time. Rebuilt whenever the replay is judged again.
  private getHitLightingTimes() {
    if (this.hitLightingTimes?.states === this.noteStates) return this.hitLightingTimes;
    const hits = Array.from({ length: this.keyCount }, () => [] as number[]);
    const holds = Array.from({ length: this.keyCount }, () => [] as ReplaySegment[]);
    this.notes.forEach((note, index) => {
      const state = this.noteStates[index];
      if (!state || state.headJudgment === 6 || !hits[note.column]) return;
      hits[note.column].push(state.headTime);
      if (!note.isHold) return;
      const end = state.tailTime ?? note.endTime;
      if (state.tailJudgment != null && state.tailJudgment !== 6) hits[note.column].push(end);
      const segments = this.segments[note.column] ?? [];
      for (let i = this.binarySearchSegmentEndIndex(segments, state.headTime); i < segments.length; i++) {
        if (segments[i].start >= end) break;
        const start = Math.max(segments[i].start, state.headTime);
        const stop = Math.min(segments[i].end, end);
        if (stop > start) holds[note.column].push({ ...segments[i], start, end: stop });
      }
    });
    for (const list of hits) list.sort((a, b) => a - b);
    for (const list of holds) list.sort((a, b) => a.start - b.start);
    this.hitLightingTimes = {
      states: this.noteStates, hits, holds, holdStarts: holds.map((list) => list.map((segment) => segment.start)),
    };
    return this.hitLightingTimes;
  }

  // LightingN where a note was hit and LightingL while a hold is held, additive
  // and centred on the hit line, over the notes and keys. Off on skins whose
  // saved settings predate the lighting scales.
  private renderHitLighting(layout: Layout) {
    const { lightingScales, holdLightingScales } = this.skinProfile;
    if (this.skinSettings.style !== "bars" || lightingScales.length === 0) return;
    const hitArt = getReplaySkinStageAsset(this.skinProfile, "lighting");
    const holdArt = getReplaySkinStageAsset(this.skinProfile, "lightingHold");
    if (!hitArt && !holdArt) return;
    const { hits, holds, holdStarts } = this.getHitLightingTimes();
    const now = this.currentTime;
    const draw = (frame: ReplaySkinImageAsset, col: number, scale: number, alpha: number) => {
      const native = alpha > 0 ? this.getStageAssetNativeSize(frame) : null;
      if (!native) return;
      const unit = (480 / 768) * layout.layoutScale * scale;
      const { x, width } = this.getColumnLayout(col, layout);
      this.drawSkinImage(frame, x + width / 2, layout.judgmentY, native.width * unit, native.height * unit, 0.5, 0.5, alpha);
    };
    const previousPool = this.activeSkinSprites;
    this.activeSkinSprites = this.hitLightingSprites;
    for (let col = 0; col < this.keyCount; col++) {
      if (holdArt) {
        const list = holds[col];
        for (let i = this.upperBound(holdStarts[col], now) - 1; i >= 0; i--) {
          const { start, end } = list[i];
          if (now > end + SKIN_LIGHTING_FADE_OUT_MS) break;
          const reached = Math.min(1, (Math.min(now, end) - start) / SKIN_LIGHTING_FADE_IN_MS);
          const alpha = now <= end ? reached : reached * (1 - (now - end) / SKIN_LIGHTING_FADE_OUT_MS);
          draw(pickSkinLightingFrame(holdArt, now - start, true), col, holdLightingScales[col] ?? 1, alpha);
        }
      }
      if (hitArt) {
        const list = hits[col];
        for (let i = this.upperBound(list, now) - 1; i >= 0; i--) {
          const elapsed = now - list[i];
          if (elapsed > SKIN_LIGHTING_FADE_IN_MS + SKIN_LIGHTING_FADE_OUT_MS) break;
          const alpha = elapsed < SKIN_LIGHTING_FADE_IN_MS
            ? elapsed / SKIN_LIGHTING_FADE_IN_MS
            : 1 - (elapsed - SKIN_LIGHTING_FADE_IN_MS) / SKIN_LIGHTING_FADE_OUT_MS;
          draw(pickSkinLightingFrame(hitArt, elapsed, false), col, lightingScales[col] ?? 1, alpha);
        }
      }
    }
    this.activeSkinSprites = previousPool;
  }

  // scorebar-bg + scorebar-colour, mounted the way stable rotates them for
  // mania: vertical against the stage's right edge, the art's left edge at
  // the bottom, the fill cropping away from the top as health drains.
  private renderSkinHealthBar(layout: Layout, health: number): boolean {
    const stage = this.skinProfile.assets.stage;
    const colour = stage.scorebarColour;
    if (!colour) return false;
    const colourNative = this.getStageAssetNativeSize(colour);
    // Textures still decoding: hold the frame rather than flashing the
    // default bar; the finished load re-renders.
    if (!colourNative) return true;
    const artLayout = this.getStageArtLayout(layout, "healthBar");
    const { h, playfieldX, playfieldWidth } = artLayout;
    const bgNative = stage.scorebarBg ? this.getStageAssetNativeSize(stage.scorebarBg) : null;
    const pieceScale = SKIN_HEALTH_BAR_SCALE * (480 / 768) * artLayout.layoutScale;
    const { newStyle, fillX, fillY } = skinHealthBarFill(stage.scorebarMarker);
    const baseX = playfieldX + playfieldWidth + SKIN_HEALTH_BAR_GAP * artLayout.layoutScale;
    const bgBaseThickness = (bgNative?.height ?? 0) * pieceScale;
    const colourBaseThickness = colourNative.height * pieceScale;
    const colourBaseLength = colourNative.width * pieceScale;
    const colourOffsetX = fillY * pieceScale;
    const colourOffsetY = fillX * pieceScale;
    const baseThickness = Math.max(bgBaseThickness, colourOffsetX + colourBaseThickness);
    const baseLength = Math.max((bgNative?.width ?? 0) * pieceScale, colourOffsetY + colourBaseLength);
    // Some skins hide scorebar-bg with a transparent 1x1 image. Hit-test the
    // union of the background and full fill, or the visible bar has no target.
    // Full HP keeps its grab area stable while the replay's health changes.
    const parts = [{ asset: colour, x: colourOffsetX, y: baseLength - colourOffsetY - colourBaseLength, width: colourBaseThickness, height: colourBaseLength }];
    if (stage.scorebarBg && bgNative) {
      const length = bgNative.width * pieceScale;
      parts.push({ asset: stage.scorebarBg, x: 0, y: baseLength - length, width: bgBaseThickness, height: length });
    }
    const visibleParts = parts.flatMap(({ asset, ...rect }) => {
      const bounds = getSkinArtOpaqueBounds(asset.src);
      if (bounds && (bounds.right <= bounds.left || bounds.bottom <= bounds.top)) return [];
      return [bounds ? this.getStageArtHitbox(rect, bounds, true) : rect];
    });
    const bounds = visibleParts.length > 0 ? {
      left: Math.min(...visibleParts.map((part) => part.x)) / baseThickness,
      top: Math.min(...visibleParts.map((part) => part.y)) / baseLength,
      right: Math.max(...visibleParts.map((part) => part.x + part.width)) / baseThickness,
      bottom: Math.max(...visibleParts.map((part) => part.y + part.height)) / baseLength,
    } : { left: 0, top: 0, right: 0, bottom: 0 };
    const frame = this.getStageArtFrame(layout, "healthBar", {
      x: baseX, y: h - baseLength, width: baseThickness, height: baseLength,
    }, { asset: colour, bounds });
    // The skin still owns the bar even while it is hidden; falling through
    // would draw our own over a skin that has its own.
    if (!frame) return true;
    const x = frame.x;
    const bottom = frame.y + frame.height;
    const bgThickness = bgBaseThickness * frame.scale;

    if (stage.scorebarBg && bgNative) {
      this.drawSkinImageRotatedCcw(stage.scorebarBg, x, bottom, bgNative.width * pieceScale * frame.scale, bgThickness, 1);
    }
    const colourThickness = colourBaseThickness * frame.scale;
    const colourX = x + colourOffsetX * frame.scale;
    const colourLength = colourBaseLength * frame.scale;
    const colourBottom = bottom - colourOffsetY * frame.scale;
    if (health > 0) {
      this.drawSkinImageRotatedCcw(colour, colourX, colourBottom, colourLength, colourThickness, 1, health);
    }

    // No synthetic fallback marker: a Graphics circle would render under the
    // sprite layer anyway, and skins that want a marker ship one.
    if (stage.scorebarMarker && health > 0) {
      const markerNative = this.getStageAssetNativeSize(stage.scorebarMarker);
      if (markerNative) {
        const fillEndY = colourBottom - colourLength * health;
        const markerWidth = Math.max(1, markerNative.width * pieceScale * frame.scale);
        const markerHeight = Math.max(1, markerNative.height * pieceScale * frame.scale);
        this.drawSkinImage(stage.scorebarMarker, colourX + (newStyle ? colourThickness / 2 : 0), fillEndY, markerWidth, markerHeight, 0.5, 0.5, 1);
      }
    }
    return true;
  }

  // Vertical health bar right of the stage, styled per client: stable gets
  // the chunky near-white bar with the marker riding the fill edge, lazer the
  // rounded glowy capsule. Both tint toward red as health drains.
  private renderHealthBar(layout: Layout) {
    if (this.lifeBarFrames.length === 0) return;

    const health = this.getHealthAtTime(this.currentTime);
    if (this.skinSettings.style === "bars" && this.renderSkinHealthBar(layout, health)) return;
    const artLayout = this.getStageArtLayout(layout, "healthBar");
    const { h, playfieldX, playfieldWidth } = artLayout;
    const isLazer = this.ruleset.accuracyMode === "lazer";
    const reference = this.overlaySettings.hitError.reference ?? this.getOverlayReference(layout);
    const spacing = (reference.spacingScale ?? 1) * h / reference.height;
    const baseWidth = Math.max(7, Math.min(10, artLayout.laneWidth / spacing * 0.17)) * spacing;
    const baseHeight = Math.max(136 * spacing, h * 0.52);
    const frame = this.getStageArtFrame(layout, "healthBar", {
      x: playfieldX + playfieldWidth + 13 * spacing,
      y: h - baseHeight,
      width: baseWidth,
      height: baseHeight,
    });
    if (!frame) return;
    const { x, y, width: barWidth, height } = frame;
    const fillHeight = height * health;
    const fillY = y + height - fillHeight;

    if (isLazer) {
      const radius = barWidth / 2;
      const color = health <= 0.2 ? "#ff6666" : "#66ccff";
      this.graphics.roundRect(x, y, barWidth, height, radius).fill({ color: 0x000000, alpha: 0.55 });
      if (fillHeight > barWidth) {
        this.graphics.roundRect(x, fillY, barWidth, fillHeight, radius).fill({ color: hexToNumber(color), alpha: 0.9 });
        // Inner highlight strip for the glowy look.
        this.graphics.roundRect(x + barWidth * 0.28, fillY + radius, barWidth * 0.22, Math.max(0, fillHeight - barWidth), barWidth * 0.11)
          .fill({ color: 0xffffff, alpha: 0.35 });
      }
      if (health > 0) {
        this.circle(x + barWidth / 2, fillY + radius, radius * 1.35, color, 0.5);
        this.circle(x + barWidth / 2, fillY + radius, radius * 0.8, "#ffffff", 0.9);
      }
      return;
    }

    const color = health <= 0.2 ? "#ff4444" : health <= 0.45 ? "#ffcc22" : "#eef7ff";
    this.fillRect(x, y, barWidth, height, "#05050a", 0.62);
    if (fillHeight > 0) {
      this.fillRect(x, fillY, barWidth, fillHeight, color, 0.92);
      // Brighter cap where the fill ends, under the marker.
      this.fillRect(x, fillY, barWidth, Math.min(10, fillHeight), "#ffffff", 0.85);
    }
    this.rect(x - 0.5, y, barWidth + 1, height, "#ffffff", 0.26, 1);
    if (health > 0) {
      const markerRadius = barWidth * 0.85;
      this.circle(x + barWidth / 2, fillY, markerRadius, color, 0.45);
      this.circle(x + barWidth / 2, fillY, markerRadius * 0.62, "#ffffff", 0.95);
    }
  }

  private renderFlashlightOverlay(layout: Layout) {
    const { w, h } = layout;
    const band = getManiaFlashlightBand({
      combo: this.combo,
      comboBasedSize: this.flashlightComboBasedSize,
      playfieldHeight: h,
      referenceHeight: MANIA_REFERENCE_HEIGHT,
      sizeMultiplier: this.flashlightSizeMultiplier,
    });
    const topFadeStart = Math.max(0, band.top - band.edgeFade);
    const topFadeHeight = Math.max(0, band.top - topFadeStart);
    const bottomFadeEnd = Math.min(h, band.bottom + band.edgeFade);
    const bottomFadeHeight = Math.max(0, bottomFadeEnd - band.bottom);

    this.fillRect(0, 0, w, topFadeStart, "#000000", MANIA_FLASHLIGHT_DIM_ALPHA);
    if (topFadeHeight > 0) {
      this.graphics.rect(0, topFadeStart, w, topFadeHeight).fill({
        fill: this.getFlashlightFadeToClearGradient(),
        alpha: MANIA_FLASHLIGHT_DIM_ALPHA,
      });
    }

    if (bottomFadeHeight > 0) {
      this.graphics.rect(0, band.bottom, w, bottomFadeHeight).fill({
        fill: this.getFlashlightFadeToDimGradient(),
        alpha: MANIA_FLASHLIGHT_DIM_ALPHA,
      });
    }
    this.fillRect(0, bottomFadeEnd, w, h - bottomFadeEnd, "#000000", MANIA_FLASHLIGHT_DIM_ALPHA);
  }

  private getEtternaMineTexture(frame: number): Texture {
    const sheet = this.getTexture(ETTERNA_MINE_SHEET);
    if (sheet === Texture.EMPTY) return sheet;
    if (this.etternaMineTextures.length === 0 || this.etternaMineTextures[0].source !== sheet.source) {
      const size = sheet.height;
      this.etternaMineTextures = Array.from({ length: ETTERNA_MINE_FRAMES }, (_, i) => new Texture({
        source: sheet.source,
        frame: new Rectangle(i * size, 0, size, size),
      }));
    }
    return this.etternaMineTextures[frame] ?? Texture.EMPTY;
  }

  /** The song's beat at `time`, counted from the timing point in force. */
  private getBeatAt(time: number): number {
    const points = this.bpmTimingPoints;
    if (points.length === 0) return time / 500;
    let index = 0;
    while (index + 1 < points.length && points[index + 1].time <= time) index++;
    return (time - points[index].time) / points[index].beatLength;
  }

  // Mines scroll with the notes until hit, when they go. One the player
  // stayed off scrolls past the receptors, as in Etterna.
  private renderEtternaMines(layout: Layout) {
    const etterna = this.etterna;
    if (!etterna || etterna.mines.length === 0) return;
    const { judgmentY, pixelsPerMs, h } = layout;
    const timeWindow = h / pixelsPerMs / this.scrollVelocityMinMultiplier;
    const minTime = this.currentTime - timeWindow;
    const maxTime = this.currentTime + timeWindow * 1.1;
    const beat = this.getBeatAt(this.currentTime);
    const texture = this.getEtternaMineTexture(Math.floor((((beat % 1) + 1) % 1) * ETTERNA_MINE_FRAMES) % ETTERNA_MINE_FRAMES);
    if (texture === Texture.EMPTY) return;
    const current = this.getScrollPosition(this.currentTime);
    const direction = this.skinSettings.upscroll ? 1 : -1;
    let lo = 0;
    let hi = etterna.mines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (etterna.mines[mid].time < minTime) lo = mid + 1;
      else hi = mid;
    }
    const pool = this.activeSkinSprites;
    for (let i = lo; i < etterna.mines.length; i++) {
      const mine = etterna.mines[i];
      if (mine.time > maxTime) break;
      const hitAt = this.etternaMineHitAt.get(i);
      if (hitAt != null && hitAt <= this.currentTime) continue;
      const y = judgmentY + (this.getScrollPosition(mine.time) - current) * pixelsPerMs * direction;
      if (y < -layout.laneWidth || y > h + layout.laneWidth) continue;
      const { x, width } = this.getColumnLayout(mine.column, layout);
      const alpha = this.getHiddenAlphaAtY(y, layout);
      if (alpha <= 0) continue;
      // A texture still loading draws nothing, and the pool's last sprite is then another's.
      const before = pool.cursor;
      this.drawSkinImage(ETTERNA_MINE_SHEET, x + width / 2, y, width, width, 0.5, 0.5, alpha);
      const sprite = pool.cursor > before ? pool.sprites[pool.cursor - 1] : null;
      if (sprite) {
        sprite.texture = texture;
        sprite.width = width;
        sprite.height = width;
      }
    }
  }

  private renderEtternaMineExplosions(layout: Layout) {
    const etterna = this.etterna;
    if (!etterna || this.etternaMineHits.length === 0) return;
    const span = ETTERNA_MINE_EXPLOSION_MS * this.modRate;
    const previousPool = this.activeSkinSprites;
    this.activeSkinSprites = this.hitLightingSprites;
    for (let i = this.etternaMineHits.length - 1; i >= 0; i--) {
      const hit = this.etternaMineHits[i];
      if (hit.at > this.currentTime) continue;
      const elapsed = this.currentTime - hit.at;
      if (elapsed >= span) break;
      const progress = elapsed / span;
      const alpha = progress < 0.5 ? 1 : 1 - (progress - 0.5) / 0.5;
      const { x, width } = this.getColumnLayout(etterna.mines[hit.mine].column, layout);
      const pool = this.activeSkinSprites;
      const before = pool.cursor;
      this.drawSkinImage(ETTERNA_MINE_EXPLOSION, x + width / 2, layout.judgmentY, width * 2, width * 2, 0.5, 0.5, alpha);
      const sprite = pool.cursor > before ? pool.sprites[pool.cursor - 1] : null;
      if (sprite) sprite.rotation = progress * Math.PI;
    }
    this.activeSkinSprites = previousPool;
  }

  private renderNotes(layout: Layout) {
    const { judgmentY, noteHeight, pixelsPerMs, h } = layout;
    if (this.notes.length === 0) return;

    const currentScrollPosition = this.getScrollPosition(this.currentTime);
    const getVisualDelta = (targetTime: number) => this.getScrollPosition(targetTime) - currentScrollPosition;
    const noteFadeHeight = this.barePlayfield ? Math.min(46, h * 0.11) : 0;
    const timeWindow = (this.skinSettings.upscroll ? h - judgmentY : judgmentY) / pixelsPerMs;
    const velocityWindow = timeWindow / this.scrollVelocityMinMultiplier;
    const visibleMinTime = this.currentTime - velocityWindow * 0.2;
    const visibleMaxTime = this.currentTime + velocityWindow * 1.1;
    // 0.6 keeps late-hit and timed-out notes in the loop until they are fully
    // below the bottom edge, even with a raised (skin) hit position.
    const searchMinTime = Math.min(visibleMinTime, this.currentTime - velocityWindow * 0.6);
    const searchMaxTime = visibleMaxTime;
    const startIdx = this.binarySearchNoteIndex(searchMinTime - this.maxHoldDuration);
    // Missed taps can remain below raised receptors longer than searchMinTime.
    // Only skip blocks beyond both the existing hold cutoff and the actual
    // past edge of the viewport. The minimum SV makes this conservative across
    // every speed change, in both scroll directions and in offline exports.
    const pastViewportPixels = this.skinSettings.upscroll ? judgmentY + 20 : h + 20 - judgmentY;
    const blockMinTime = Math.min(searchMinTime, this.currentTime, this.currentTime - pastViewportPixels / (pixelsPerMs * this.scrollVelocityMinMultiplier));
    let nextBlockStart = startIdx;

    for (let i = startIdx; i < this.notes.length; i++) {
      if (i === nextBlockStart) {
        const block = Math.floor(i / REPLAY_NOTE_BLOCK_SIZE);
        nextBlockStart = (block + 1) * REPLAY_NOTE_BLOCK_SIZE;
        if (this.noteBlockEndTimes[block] < blockMinTime) {
          i = nextBlockStart - 1;
          continue;
        }
      }
      const note = this.notes[i];
      if (note.time > searchMaxTime) break;
      const col = note.column;
      if (col >= this.keyCount) continue;

      // Notes the simulation dropped (out-of-range column) have no state.
      const noteState = this.noteStates[i];
      if (!noteState) continue;
      const headResolved = noteState.headTime <= this.currentTime;
      const tailResolved = noteState.tailTime != null && noteState.tailTime <= this.currentTime;
      // Timed-out tap misses (headTime past the note time means no press consumed
      // it) keep scrolling below the receptors until offscreen, like the client.
      const tapMissScrollsPast = !note.isHold && noteState.headJudgment === 6 && noteState.headTime > note.time;

      if (!note.isHold) {
        if (headResolved && !tapMissScrollsPast) continue;
      } else if (headResolved && tailResolved) {
        // Judged holds keep their unconsumed remainder (missed head, break,
        // early release) scrolling past the line like the client; only holds
        // consumed through the tail despawn at the tail judgement.
        if (note.endTime < this.currentTime - velocityWindow * 0.6) continue;
        const cut = this.getHoldConsumedCutTime(note, noteState, col);
        if (cut == null || cut >= note.endTime - 1) continue;
      }

      const { x: colX, width: colWidth } = this.getColumnLayout(col, layout);
      const x = colX + 3;
      const barWidth = colWidth - 6;
      const assets = this.skinSettings.style === "bars" ? this.skinProfile.assets.columns[col] : undefined;
      const color = this.skinSettings.style === "bars" ? this.barTapColors[col] : this.colors[col];
      const circleTapColor = this.circleTapColors[col];
      const circleLnHeadColor = this.circleLnHeadColors[col];
      const circleDiameter = this.getCircleDiameter(layout);
      const circleRadius = circleDiameter / 2;
      const isArrowSkin = this.skinSettings.style === "arrows";
      const arrowSize = isArrowSkin ? this.getArrowSize(layout) : 0;
      const arrowDirection = isArrowSkin ? getColumnArrowDirection(col, this.keyCount) : "right";
      const arrowTapColor = this.circleTapColors[col];
      const arrowLnHeadColor = this.circleLnHeadColors[col];

      if (note.isHold) {
        const direction = this.skinSettings.upscroll ? 1 : -1;
        let headY = judgmentY + getVisualDelta(note.time) * pixelsPerMs * direction;
        const tailY = judgmentY + getVisualDelta(note.endTime) * pixelsPerMs * direction;
        const awaitingJudgment = !headResolved;
        // Where consumption at the line stopped. Non-null detaches the hold:
        // the remainder from the cut edge to the tail scrolls past the line
        // like stable/lazer broken or early-released holds.
        const consumedCut = headResolved ? this.getHoldConsumedCutTime(note, noteState, col) : null;
        const detached = consumedCut != null;
        if (detached && consumedCut > note.time) {
          headY = judgmentY + getVisualDelta(consumedCut) * pixelsPerMs * direction;
        }
        const shouldLetPassLine = detached || (awaitingJudgment && note.time < this.currentTime - 10);

        if (!shouldLetPassLine) headY = this.skinSettings.upscroll ? Math.max(headY, judgmentY) : Math.min(headY, judgmentY);
        const top = Math.min(headY, tailY);
        let bottom = Math.max(headY, tailY);
        if (!shouldLetPassLine && !this.skinSettings.upscroll) bottom = Math.min(bottom, judgmentY);
        if (top > h + 20 || bottom < -20) continue;

        // Detached remainders dim like the client's unheld hold bodies; a
        // missed-head hold still lights up while the key is physically down.
        const dimmed = detached && (noteState.headJudgment === 6
          ? !this.isColumnEffectivelyHeldAtTime(col, this.currentTime)
          : true);
        const bodyAlpha = dimmed ? 0.45 : 1;
        const headAlpha = dimmed ? 0.65 : 1;
        const headEndY = this.skinSettings.upscroll ? top : bottom;
        const tailEndY = this.skinSettings.upscroll ? bottom : top;
        const headVisibilityAlpha = this.getHiddenAlphaAtY(headEndY, layout);
        const headTrimDelta = isArrowSkin
          ? arrowSize * 0.5
          : this.skinSettings.style === "circles"
            ? circleDiameter * 0.5
            : noteHeight * 0.5;
        const tailTrimDelta = this.skinSettings.percy
          ? Math.min(20, Math.max(noteHeight * 0.9, headTrimDelta * 1.1))
          : 0;
        if (this.renderHoldSkinImages(layout, col, assets, colX, colWidth, top, bottom, headEndY, tailEndY, bodyAlpha, headAlpha, noteFadeHeight, note.time, layout)) {
          continue;
        }

        if (this.skinSettings.style === "circles") {
          const bodyWidth = Math.max(14, circleDiameter * 0.72);
          const bodyX = colX + colWidth / 2 - bodyWidth / 2;
          const headCenterY = this.getVisualCenterY(headEndY, circleRadius);
          const circleBodyRange = this.getHoldBodyRange(headCenterY, tailEndY, tailTrimDelta);
          if (circleBodyRange) {
            this.circleLnBodyWithTopFade(
              bodyX,
              circleBodyRange.top,
              bodyWidth,
              circleBodyRange.bottom - circleBodyRange.top,
              this.skinSettings.lnBodyColor,
              bodyAlpha,
              noteFadeHeight,
              0.55,
              layout,
            );
          }
          this.circleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, circleLnHeadColor, headAlpha * headVisibilityAlpha, noteFadeHeight, 0.55);
          if (this.skinSettings.outlineEnabled) {
            this.strokeCircleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, this.skinSettings.outlineColor, headAlpha * headVisibilityAlpha, this.skinSettings.outlineWidth, noteFadeHeight, 0.55);
          }
          continue;
        }

        if (isArrowSkin) {
          const bodyWidth = Math.max(14, arrowSize * 0.68);
          const bodyX = colX + colWidth / 2 - bodyWidth / 2;
          const headCenterY = this.getVisualCenterY(headEndY, arrowSize / 2);
          const arrowBodyRange = this.getHoldBodyRange(headCenterY, tailEndY, tailTrimDelta);
          if (arrowBodyRange) {
            this.arrowLnBodyWithTopFade(
              bodyX,
              arrowBodyRange.top,
              bodyWidth,
              arrowBodyRange.bottom - arrowBodyRange.top,
              this.skinSettings.lnBodyColor,
              bodyAlpha,
              noteFadeHeight,
              0.55,
              this.skinSettings.upscroll ? "bottom" : "top",
              layout,
            );
          }
          this.arrowShapeWithTopFade(
            colX + colWidth / 2,
            headCenterY,
            arrowSize,
            arrowDirection,
            arrowLnHeadColor,
            headAlpha * headVisibilityAlpha,
            this.skinSettings.outlineEnabled ? this.skinSettings.outlineColor : null,
            headAlpha * headVisibilityAlpha,
            this.skinSettings.outlineWidth,
            noteFadeHeight,
            0.55,
          );
          continue;
        }

        const barPercyTrim = this.skinSettings.percy
          ? Math.min(18, Math.max(noteHeight * 0.9, circleDiameter * 0.34))
          : 0;
        const tailDelta = this.skinSettings.upscroll ? -barPercyTrim : barPercyTrim;
        const bodyHeadY = headEndY;
        const bodyTailY = tailEndY + tailDelta;
        // Directional, like the skin-art path: the trimmed tail crosses the
        // head in the last stretch of a hold, and an absolute span would flip
        // there and draw the leftover past the receptor.
        const barBodyTop = this.skinSettings.upscroll ? bodyHeadY : bodyTailY;
        const barBodyBottom = this.skinSettings.upscroll ? bodyTailY : bodyHeadY;
        if (barBodyBottom > barBodyTop) {
          this.barLnBodyWithTopFade(x, barBodyTop, barWidth, barBodyBottom - barBodyTop, color, bodyAlpha, noteFadeHeight, 0.55, layout);
        }
      } else {
        // Unjudged taps keep scrolling past the receptors until the actual hit
        // (headTime) despawns them; falling behind on a dense section visibly
        // piles the notes up below the line like stable does.
        const noteY = judgmentY + getVisualDelta(note.time) * pixelsPerMs * (this.skinSettings.upscroll ? 1 : -1);
        if (noteY > h + 20 || noteY < -20) continue;

        if (assets?.tap) {
          const assetHeight = this.getNoteAssetHeight(assets.tap, colWidth, layout, Math.max(noteHeight, circleDiameter, arrowSize));
          const noteTop = this.skinSettings.upscroll ? noteY : noteY - assetHeight;
          const visibilityAlpha = this.getHiddenAlphaAtNoteEdge(noteTop, noteTop + assetHeight, layout);
          if (visibilityAlpha <= 0) continue;
          const alpha = this.topFadeAlpha(Math.max(0, Math.min(noteTop + assetHeight, noteFadeHeight)), noteFadeHeight, 0.55) * visibilityAlpha;
          this.drawSkinImage(this.noteAnimationFrame(assets.tap, note.time), colX + colWidth / 2, noteTop, colWidth, assetHeight, 0.5, 0, alpha);
          continue;
        }

        const noteVisibilityAlpha = this.getHiddenAlphaAtY(noteY, layout);
        if (noteVisibilityAlpha <= 0) continue;

        if (this.skinSettings.style === "circles") {
          const noteCenterY = this.getVisualCenterY(noteY, circleRadius);
          this.circleWithTopFade(colX + colWidth / 2, noteCenterY, circleRadius, circleTapColor, noteVisibilityAlpha, noteFadeHeight, 0.55);
          if (this.skinSettings.outlineEnabled) {
            this.strokeCircleWithTopFade(colX + colWidth / 2, noteCenterY, circleRadius, this.skinSettings.outlineColor, noteVisibilityAlpha, this.skinSettings.outlineWidth, noteFadeHeight, 0.55);
          }
          continue;
        }

        if (isArrowSkin) {
          const noteCenterY = this.getVisualCenterY(noteY, arrowSize / 2);
          this.arrowShapeWithTopFade(
            colX + colWidth / 2,
            noteCenterY,
            arrowSize,
            arrowDirection,
            arrowTapColor,
            noteVisibilityAlpha,
            this.skinSettings.outlineEnabled ? this.skinSettings.outlineColor : null,
            noteVisibilityAlpha,
            this.skinSettings.outlineWidth,
            noteFadeHeight,
            0.55,
          );
          continue;
        }

        const noteTop = this.skinSettings.upscroll ? noteY : noteY - noteHeight;
        this.roundRectWithTopFade(x, noteTop, barWidth, noteHeight, 4, color, 1, noteFadeHeight, 0.55, layout);
        this.roundRectWithTopFade(x + 1, noteTop, barWidth - 2, noteHeight, 4, color, 0.32, noteFadeHeight, 0.55, layout);
        this.roundRectWithTopFade(x + 2, noteTop + 1, barWidth - 4, noteHeight / 3, 2, "#ffffff", 0.2, noteFadeHeight, 0.55, layout);
      }
    }
  }

  private renderSegmentOverlays(layout: Layout) {
    const { judgmentY, pixelsPerMs, h } = layout;
    if (this.frames.length === 0 || !this.showInputOverlay || this.inputOverlayOnly) return;

    const currentScrollPosition = this.getScrollPosition(this.currentTime);
    const getVisualDelta = (targetTime: number) => this.getScrollPosition(targetTime) - currentScrollPosition;
    const timeWindow = (this.skinSettings.upscroll ? h - judgmentY : judgmentY) / pixelsPerMs;
    const velocityWindow = timeWindow / this.scrollVelocityMinMultiplier;
    const visibleMinTime = this.currentTime - velocityWindow * 0.2;
    const visibleMaxTime = this.currentTime + velocityWindow * 1.1;
    const hasNotes = this.notes.length > 0 && !this.inputOverlayOnly;

    for (let col = 0; col < this.keyCount; col++) {
      const { x: colX, width: colWidth } = this.getColumnLayout(col, layout);
      const x = colX + 2;
      const barWidth = colWidth - 4;
      const color = this.getSkinTapColor(col);
      const segments = this.segments[col];
      const startSegmentIndex = this.binarySearchSegmentEndIndex(segments, visibleMinTime);

      for (let i = startSegmentIndex; i < segments.length; i++) {
        const seg = segments[i];
        if (seg.start > visibleMaxTime) break;

        const startY = judgmentY + getVisualDelta(seg.start) * pixelsPerMs * (this.skinSettings.upscroll ? 1 : -1);
        const endY = judgmentY + getVisualDelta(seg.end) * pixelsPerMs * (this.skinSettings.upscroll ? 1 : -1);
        if (startY < -20 && endY < -20) continue;
        if (startY > h + 20 && endY > h + 20) continue;

        const top = Math.min(startY, endY);
        const bottom = this.skinSettings.upscroll
          ? Math.max(Math.max(startY, endY), judgmentY)
          : Math.min(Math.max(startY, endY), judgmentY);
        if (bottom < top) continue;
        // A recorded key hold is one continuous segment, including where it
        // overlaps the chart's LN body.
        const barH = Math.max(bottom - top, 2);
        this.roundRect(x, top, barWidth, barH, 3, hasNotes ? this.inputOverlayColor : color, hasNotes ? 0.18 : 0.7);
        if (top < judgmentY && bottom > judgmentY - 20) {
          this.fillRect(x, top, barWidth, barH, this.inputOverlayColor, 0.08);
        }
      }
    }
  }

  private renderInputOverlayNotes(layout: Layout) {
    const { judgmentY, noteHeight, pixelsPerMs, h } = layout;
    if (this.frames.length === 0) return;

    const currentScrollPosition = this.getScrollPosition(this.currentTime);
    const getVisualDelta = (targetTime: number) => this.getScrollPosition(targetTime) - currentScrollPosition;
    const noteFadeHeight = this.barePlayfield ? Math.min(46, h * 0.11) : 0;
    const timeWindow = (this.skinSettings.upscroll ? h - judgmentY : judgmentY) / pixelsPerMs;
    const velocityWindow = timeWindow / this.scrollVelocityMinMultiplier;
    const visibleMinTime = this.currentTime - velocityWindow * 0.2;
    const visibleMaxTime = this.currentTime + velocityWindow * 1.1;
    const direction = this.skinSettings.upscroll ? 1 : -1;

    for (let col = 0; col < this.keyCount; col++) {
      const segments = this.segments[col];
      const startSegmentIndex = this.binarySearchSegmentEndIndex(segments, visibleMinTime);

      for (let i = startSegmentIndex; i < segments.length; i++) {
        const seg = segments[i];
        if (seg.start > visibleMaxTime) break;

        const rawStartY = judgmentY + getVisualDelta(seg.start) * pixelsPerMs * direction;
        const rawEndY = judgmentY + getVisualDelta(seg.end) * pixelsPerMs * direction;
        const startY = seg.start <= this.currentTime && seg.end > this.currentTime
          ? judgmentY
          : rawStartY;
        const endY = rawEndY;
        if (startY < -20 && endY < -20) continue;
        if (startY > h + 20 && endY > h + 20) continue;

        const top = Math.min(startY, endY);
        const bottom = this.skinSettings.upscroll
          ? Math.max(Math.max(startY, endY), judgmentY)
          : Math.min(Math.max(startY, endY), judgmentY);
        if (bottom - top <= 0) continue;
        const headEndY = this.skinSettings.upscroll ? top : bottom;
        const tailEndY = this.skinSettings.upscroll ? bottom : top;
        const isHold = seg.end - seg.start > HOLD_VISUAL_GRACE_MS && bottom - top > noteHeight * 0.65;
        this.renderInputOverlayNoteSkin(layout, col, top, bottom, headEndY, tailEndY, isHold, noteFadeHeight, seg.start);
      }
    }
  }

  private renderInputOverlayNoteSkin(
    layout: Layout,
    col: number,
    top: number,
    bottom: number,
    headEndY: number,
    tailEndY: number,
    isHold: boolean,
    noteFadeHeight: number,
    noteTime: number,
  ) {
    const { noteHeight } = layout;
    const { x: colX, width: colWidth } = this.getColumnLayout(col, layout);
    const x = colX + 3;
    const barWidth = colWidth - 6;
    const assets = this.skinSettings.style === "bars" ? this.skinProfile.assets.columns[col] : undefined;
    const color = this.skinSettings.style === "bars" ? this.barTapColors[col] : this.colors[col];
    const circleTapColor = this.circleTapColors[col];
    const circleLnHeadColor = this.circleLnHeadColors[col];
    const circleDiameter = this.getCircleDiameter(layout);
    const circleRadius = circleDiameter / 2;
    const isArrowSkin = this.skinSettings.style === "arrows";
    const arrowSize = isArrowSkin ? this.getArrowSize(layout) : 0;
    const arrowDirection = isArrowSkin ? getColumnArrowDirection(col, this.keyCount) : "right";
    const arrowTapColor = this.circleTapColors[col];
    const arrowLnHeadColor = this.circleLnHeadColors[col];

    if (isHold) {
      const headTrimDelta = isArrowSkin
        ? arrowSize * 0.5
        : this.skinSettings.style === "circles"
          ? circleDiameter * 0.5
          : noteHeight * 0.5;
      const tailTrimDelta = this.skinSettings.percy
        ? Math.min(20, Math.max(noteHeight * 0.9, headTrimDelta * 1.1))
        : 0;

      if (this.renderHoldSkinImages(layout, col, assets, colX, colWidth, top, bottom, headEndY, tailEndY, 0.92, 0.96, noteFadeHeight, noteTime)) {
        return;
      }

      if (this.skinSettings.style === "circles") {
        const bodyWidth = Math.max(14, circleDiameter * 0.72);
        const bodyX = colX + colWidth / 2 - bodyWidth / 2;
        const headCenterY = this.getVisualCenterY(headEndY, circleRadius);
        const inputCircleBodyRange = this.getHoldBodyRange(headCenterY, tailEndY, tailTrimDelta);
        if (inputCircleBodyRange) {
          this.circleLnBodyWithTopFade(bodyX, inputCircleBodyRange.top, bodyWidth, inputCircleBodyRange.bottom - inputCircleBodyRange.top, this.skinSettings.lnBodyColor, 0.92, noteFadeHeight, 0.55);
        }
        this.circleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, circleLnHeadColor, 0.96, noteFadeHeight, 0.55);
        if (this.skinSettings.outlineEnabled) {
          this.strokeCircleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, this.skinSettings.outlineColor, 0.96, this.skinSettings.outlineWidth, noteFadeHeight, 0.55);
        }
        return;
      }

      if (isArrowSkin) {
        const bodyWidth = Math.max(14, arrowSize * 0.68);
        const bodyX = colX + colWidth / 2 - bodyWidth / 2;
        const headCenterY = this.getVisualCenterY(headEndY, arrowSize / 2);
        const inputArrowBodyRange = this.getHoldBodyRange(headCenterY, tailEndY, tailTrimDelta);
        if (inputArrowBodyRange) {
          this.arrowLnBodyWithTopFade(
            bodyX,
            inputArrowBodyRange.top,
            bodyWidth,
            inputArrowBodyRange.bottom - inputArrowBodyRange.top,
            this.skinSettings.lnBodyColor,
            0.92,
            noteFadeHeight,
            0.55,
            this.skinSettings.upscroll ? "bottom" : "top",
          );
        }
        this.arrowShapeWithTopFade(
          colX + colWidth / 2,
          headCenterY,
          arrowSize,
          arrowDirection,
          arrowLnHeadColor,
          0.96,
          this.skinSettings.outlineEnabled ? this.skinSettings.outlineColor : null,
          0.96,
          this.skinSettings.outlineWidth,
          noteFadeHeight,
          0.55,
        );
        return;
      }

      const barPercyTrim = this.skinSettings.percy
        ? Math.min(18, Math.max(noteHeight * 0.9, circleDiameter * 0.34))
        : 0;
      const tailDelta = this.skinSettings.upscroll ? -barPercyTrim : barPercyTrim;
      const barBodyTop = Math.min(headEndY, tailEndY + tailDelta);
      const barBodyBottom = Math.max(headEndY, tailEndY + tailDelta);
      this.barLnBodyWithTopFade(x, barBodyTop, barWidth, barBodyBottom - barBodyTop, color, 0.92, noteFadeHeight, 0.55);
      return;
    }

    if (assets?.tap) {
      const assetHeight = this.getNoteAssetHeight(assets.tap, colWidth, layout, Math.max(noteHeight, circleDiameter, arrowSize));
      const noteTop = this.skinSettings.upscroll ? headEndY : headEndY - assetHeight;
      const alpha = this.topFadeAlpha(Math.max(0, Math.min(noteTop + assetHeight, noteFadeHeight)), noteFadeHeight, 0.55);
      this.drawSkinImage(this.noteAnimationFrame(assets.tap, noteTime), colX + colWidth / 2, noteTop, colWidth, assetHeight, 0.5, 0, alpha * 0.96);
      return;
    }

    if (this.skinSettings.style === "circles") {
      const headCenterY = this.getVisualCenterY(headEndY, circleRadius);
      this.circleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, circleTapColor, 0.96, noteFadeHeight, 0.55);
      if (this.skinSettings.outlineEnabled) {
        this.strokeCircleWithTopFade(colX + colWidth / 2, headCenterY, circleRadius, this.skinSettings.outlineColor, 0.96, this.skinSettings.outlineWidth, noteFadeHeight, 0.55);
      }
      return;
    }

    if (isArrowSkin) {
      const headCenterY = this.getVisualCenterY(headEndY, arrowSize / 2);
      this.arrowShapeWithTopFade(
        colX + colWidth / 2,
        headCenterY,
        arrowSize,
        arrowDirection,
        arrowTapColor,
        0.96,
        this.skinSettings.outlineEnabled ? this.skinSettings.outlineColor : null,
        0.96,
        this.skinSettings.outlineWidth,
        noteFadeHeight,
        0.55,
      );
      return;
    }

    const noteTop = this.skinSettings.upscroll ? headEndY : headEndY - noteHeight;
    this.roundRectWithTopFade(x, noteTop, barWidth, noteHeight, 4, color, 0.96, noteFadeHeight, 0.55);
    this.roundRectWithTopFade(x + 1, noteTop, barWidth - 2, noteHeight, 4, color, 0.3, noteFadeHeight, 0.55);
    this.roundRectWithTopFade(x + 2, noteTop + 1, barWidth - 4, noteHeight / 3, 2, "#ffffff", 0.18, noteFadeHeight, 0.55);
  }

  private renderKeyInputHistory(
    layout: Layout,
    keyRowX: number,
    keyRowY: number,
    keyBoxWidth: number,
    _keyBoxHeight: number,
    keyGap: number,
    columns: number[],
  ) {
    if (!this.inputOverlayKeyHistory || this.frames.length === 0) return;

    const hudScale = this.getHudScale(layout);
    const bottom = keyRowY - 7 * hudScale;
    const requestedHeight = Math.min(240 * hudScale, Math.max(120 * hudScale, layout.h * 0.32));
    const top = Math.max(8, bottom - requestedHeight);
    const height = bottom - top;
    if (height < 32) return;

    const currentTime = this.currentTime;
    const currentScrollPosition = this.getScrollPosition(currentTime);
    const getVisualDelta = (targetTime: number) => this.getScrollPosition(targetTime) - currentScrollPosition;
    const historySpeedScale = 0.5;
    const historyPixelsPerMs = layout.pixelsPerMs * historySpeedScale;
    const maxTime = currentTime + height / Math.max(historyPixelsPerMs * this.scrollVelocityMinMultiplier, 0.001);
    const laneInset = (keyBoxWidth <= 32 * hudScale ? 3 : 4) * hudScale;
    const laneWidth = Math.max(8, keyBoxWidth - laneInset * 2);
    const minBlockHeight = (keyBoxWidth <= 32 * hudScale ? 8 : 10) * hudScale;
    const fadeHeight = Math.min(48 * hudScale, Math.max(28 * hudScale, height * 0.32));

    for (const [slot, col] of columns.entries()) {
      const laneX = keyRowX + slot * (keyBoxWidth + keyGap) + laneInset;
      const color = this.getSkinTapColor(col);

      const segments = this.segments[col];
      const startIndex = this.binarySearchSegmentEndIndex(segments, currentTime);
      for (let i = startIndex; i < segments.length; i++) {
        const seg = segments[i];
        if (seg.start > maxTime) break;
        if (seg.end < currentTime) continue;

        const start = Math.max(seg.start, currentTime);
        const end = Math.min(seg.end, maxTime);
        const yStart = bottom - getVisualDelta(start) * historyPixelsPerMs;
        const yEnd = bottom - getVisualDelta(end) * historyPixelsPerMs;
        const rawTop = Math.min(yStart, yEnd);
        const rawBottom = Math.max(yStart, yEnd);
        if (rawBottom <= top || rawTop >= bottom) continue;

        let pieceTop = Math.max(top, rawTop);
        const pieceBottom = Math.min(bottom, rawBottom);
        if (pieceBottom - pieceTop < minBlockHeight) {
          pieceTop = Math.max(top, pieceBottom - minBlockHeight);
        }

        this.roundRect(
          laneX,
          pieceTop,
          laneWidth,
          Math.max(2, pieceBottom - pieceTop),
          2,
          color,
          seg.start <= currentTime && seg.end >= currentTime ? 0.72 : 0.46,
        );
      }

      this.graphics.rect(laneX, top, laneWidth, fadeHeight).fill({
        fill: this.getInputHistoryTopFadeGradient(),
        alpha: 1,
      });
    }
  }

  private renderJudgmentLine(layout: Layout) {
    // skin.ini JudgementLine + ColourJudgementLine: skins either disable the
    // bar or paint it into the stage (often black-on-black for circle decks).
    // Inventing white here put a line through art that has none in game.
    if (this.skinSettings.style !== "bars" || !this.skinProfile.judgementLine) return;
    const { playfieldX, playfieldWidth, judgmentY } = layout;
    const declaredColor = this.skinProfile.judgementLineColor;
    const rawColor = declaredColor || "#ffffff";
    const color = rawColor.slice(0, 7);
    const alpha = rawColor.length === 9 ? parseInt(rawColor.slice(7, 9), 16) / 255 : declaredColor ? 1 : 0.82;
    this.line(playfieldX, judgmentY, playfieldX + playfieldWidth, judgmentY, color, alpha, 2);
  }

  private renderReceptors(layout: Layout) {
    if (this.skinSettings.style === "circles") {
      this.renderCircleReceptors(layout);
      return;
    }
    if (this.skinSettings.style === "arrows") {
      this.renderArrowReceptors(layout);
      return;
    }

    const { judgmentY, receptorHeight } = layout;
    const currentState = this.currentKeyState;

    for (let col = 0; col < this.keyCount; col++) {
      const { x, width: colWidth } = this.getColumnLayout(col, layout);
      const pressed = (currentState & (1 << col)) !== 0;
      const receptorAsset = getReplaySkinKeyAsset(this.skinProfile, this.keyCount, col, pressed);
      if (receptorAsset) {
        if (pressed) this.receptorFlashTimestamps[col] = this.currentTime;
        // The key area is stretched to the lane's width but keeps its NATIVE
        // height in the game's 768-space, standing on the stage's bottom edge
        // (hanging from the top on upscroll, which flips the stage). This is
        // lazer's LegacyKeyArea rule, shared with the stage furniture and the
        // catalog preview. Stretching it to the gap under the hit line instead
        // squashed tall key art into a flat smear.
        //
        // That bottom edge is the hit position's own distance below the line,
        // not the canvas edge; the two coincide only while the stage's
        // vertical scale matches its horizontal one. A preview widens its
        // lanes past what its height implies, and key art is padded so its
        // visible key lands on the hit position (aleju03's ring ends at unit
        // 450 of a 450 hit position, Teto's red line spans 391-399 for 393),
        // so the padding stretched with the lanes and dragged the key up off
        // the line notes land on. Measuring from the line keeps them together
        // at any scale, and the overflow runs off the canvas where it did.
        const native = this.getStageAssetNativeSize(receptorAsset);
        if (native) {
          const height = Math.max(1, native.height * (480 / 768) * layout.layoutScale);
          const stageEdge = getSkinStagePositionUnits(this.stagePosition("hitPosition")) * layout.layoutScale;
          if (this.skinSettings.upscroll) {
            this.drawSkinImage(receptorAsset, x + colWidth / 2, judgmentY - stageEdge, colWidth, height, 0.5, 0, 1, 0xffffff, true);
          } else {
            this.drawSkinImage(receptorAsset, x + colWidth / 2, judgmentY + stageEdge - height, colWidth, height, 0.5, 0, 1);
          }
        }
        continue;
      }
      // The note colour the player picked, so the press glow matches the
      // column instead of the stock per-keymode palette.
      const color = this.getSkinTapColor(col);
      if (pressed) this.receptorFlashTimestamps[col] = this.currentTime;

      const timeSinceFlash = this.currentTime - (this.receptorFlashTimestamps[col] || 0);
      const flashIntensity = pressed ? 1 : Math.max(0, 1 - timeSinceFlash / 120);

      const receptorY = this.skinSettings.upscroll ? judgmentY - receptorHeight - 2 : judgmentY + 2;
      if (flashIntensity > 0) {
        this.receptorBeam(x, this.skinSettings.upscroll ? judgmentY - 15 : judgmentY - 80, colWidth, 95, color, flashIntensity);
        this.roundRect(x + 3, receptorY, colWidth - 6, receptorHeight, 2, color, flashIntensity);
      } else {
        this.roundRect(x + 3, receptorY, colWidth - 6, receptorHeight, 2, "#ffffff", 0.12);
      }
    }
  }

  private renderArrowReceptors(layout: Layout) {
    const { judgmentY } = layout;
    const currentState = this.currentKeyState;
    const arrowSize = this.getArrowSize(layout);
    const receptorCenterY = this.getVisualCenterY(judgmentY, arrowSize / 2);

    for (let col = 0; col < this.keyCount; col++) {
      const { x, width: colWidth } = this.getColumnLayout(col, layout);
      const cx = x + colWidth / 2;
      const direction = getColumnArrowDirection(col, this.keyCount);
      const pressed = (currentState & (1 << col)) !== 0;
      if (pressed) this.receptorFlashTimestamps[col] = this.currentTime;
      const timeSinceFlash = this.currentTime - (this.receptorFlashTimestamps[col] || 0);
      const flashIntensity = pressed ? 1 : Math.max(0, 1 - timeSinceFlash / 140);

      this.arrowStroke(cx, receptorCenterY, arrowSize, direction, "#ffffff", Math.max(pressed ? 0.95 : 0.4, flashIntensity * 0.65), Math.max(2.5, arrowSize * 0.055));
    }
  }

  private renderCircleReceptors(layout: Layout) {
    const { judgmentY } = layout;
    const currentState = this.currentKeyState;
    const radius = this.getCircleDiameter(layout) / 2;
    const receptorCenterY = this.getVisualCenterY(judgmentY, radius);
    // Uncapped: a 3px ring on a fullscreen-sized receptor reads as a thin
    // aliased wire; the ring has to thicken with the circle.
    const strokeWidth = Math.max(2.5, radius * 0.11);

    for (let col = 0; col < this.keyCount; col++) {
      const { x, width: colWidth } = this.getColumnLayout(col, layout);
      const pressed = (currentState & (1 << col)) !== 0;
      // Presses brighten the ring only; filling the inside reads as a note.
      this.strokeCircle(x + colWidth / 2, receptorCenterY, radius, "#ffffff", pressed ? 1 : 0.5, strokeWidth);
    }
  }

  private getOverlayScale(layout: Layout, id: ReplayOverlayId): number {
    const placement = this.getOverlayPlacement(id);
    const reference = this.getOverlaySizeReference(layout, id);
    return reference.hudScale * replayOverlayLayoutScale(reference, layout) * placement.scale;
  }

  private getOverlaySizeReference(layout: Layout, id: ReplayOverlayId): ReplayOverlaySizeReference {
    const placement = this.getOverlayPlacement(id);
    const reference = placement.reference ?? this.getOverlayReference(layout);
    if (reference.size) return reference.size;
    // Old lazer placements were based on 768-high game coordinates. Once
    // resolved, hudScale records that actual scale rather than the generic HUD base.
    const base = id === "leaderboard" && this.ruleset.accuracyMode === "lazer" && !reference.region
      ? reference.height / 768 : reference.hudScale;
    return {
      width: reference.width, height: reference.height, hudScale: base,
      region: reference.region, groupExtent: reference.groupExtent,
    };
  }

  private getOverlayReference(layout: Layout): ReplayOverlayReference {
    return this.overlayReferenceLayout ??= {
      width: layout.w, height: layout.h,
      playfieldX: layout.playfieldX, playfieldWidth: layout.playfieldWidth,
      hudScale: this.getHudScale(layout),
      spacingScale: 1,
    };
  }

  private getCurrentOverlayReference(layout: Layout, id: ReplayOverlayId): ReplayOverlayReference {
    if (isReplayStageArtOverlay(id) && !this.isStageArtPlaced(id)) {
      return {
        width: layout.w, height: layout.h,
        playfieldX: layout.playfieldX, playfieldWidth: layout.playfieldWidth,
        hudScale: 1, spacingScale: 1,
      };
    }
    const reference = this.getOverlayPlacement(id).reference ?? this.getOverlayReference(layout);
    return {
      width: layout.w, height: layout.h,
      playfieldX: layout.playfieldX, playfieldWidth: layout.playfieldWidth,
      hudScale: this.getOverlayScale(layout, id) / this.getOverlayPlacement(id).scale,
      size: this.getOverlaySizeReference(layout, id),
      spacingScale: (reference.spacingScale ?? 1) * replayOverlayLayoutScale(reference, layout),
      region: reference.region ?? "playfield",
      ...(reference.anchorY === undefined ? {} : { anchorY: reference.anchorY }),
    };
  }

  private getTextMeasureContext(): CanvasRenderingContext2D | null {
    if (this.textMeasureContext) return this.textMeasureContext;
    if (typeof document === "undefined") return null;
    this.textMeasureContext = document.createElement("canvas").getContext("2d");
    return this.textMeasureContext;
  }

  private measureTextWidth(
    text: string,
    fontSize: number,
    fontWeight: ReplayComboFontStyle["weight"] | "400" | "700" = "400",
    fontStyle: "normal" | "italic" = "normal",
    fontFamily = "Tracker Round, sans-serif",
  ): number {
    const context = this.getTextMeasureContext();
    if (!context) return text.length * fontSize * 0.58;
    const font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    // Canvas measureText is called dozens of times per frame (every tabular
    // number re-measures all ten digits to find its advance), and the answer
    // only changes when the font does - which bumps textFontRevision.
    const key = `${font}|${text}`;
    const cached = this.textWidthCache.get(key);
    if (cached !== undefined) return cached;
    context.font = font;
    const width = context.measureText(text).width;
    if (this.textWidthCache.size > 4096) this.textWidthCache.clear();
    this.textWidthCache.set(key, width);
    return width;
  }

  private getTextOverlayWidth(
    text: string,
    fontSize: number,
    scale: number,
    fontWeight: ReplayComboFontStyle["weight"] | "400" | "700" = "400",
  ): number {
    return Math.ceil(this.measureTextWidth(text, fontSize, fontWeight) + 4 * scale);
  }

  private getSkinTapColor(col: number): string {
    if (this.skinSettings.style === "bars") return this.barTapColors[col] || this.colors[col];
    return this.skinProfile.tapColors[col] || this.skinProfile.tapColor || this.colors[col];
  }

  private getOverlayPlacement(id: ReplayOverlayId): ReplayOverlayPlacement {
    return getReplayOverlayPlacement(this.overlaySettings, id, this.ruleset.accuracyMode === "lazer");
  }

  private getOverlayFrame(
    layout: Layout,
    id: ReplayOverlayId,
    width: number,
    height: number,
    // Where the overlay sits while its placement is still the anchored
    // default, in stage pixels.
    anchor?: { x: number; y: number },
  ): ReplayOverlayFrame | null {
    const frame = this.getOverlayBounds(layout, id, width, height, anchor);
    if (frame) this.overlayHitboxes.push({ id, ...frame });
    return frame;
  }

  private getOverlayBounds(
    layout: Layout,
    id: ReplayOverlayId,
    width: number,
    height: number,
    anchor?: { x: number; y: number },
  ): ReplayOverlayFrame | null {
    const placement = this.getOverlayPlacement(id);
    if (!placement.enabled) return null;
    const anchored = this.getAnchoredOverlayOrigin(placement, layout, anchor);
    const minX = getReplayOverlayMinX(id, width, layout.w, this.ruleset.accuracyMode === "lazer") * layout.w;
    const positionX = placement.x === REPLAY_OVERLAY_ANCHORED_COORD
      ? anchored.x * layout.w
      : replayOverlayX(placement.x, width, placement.reference ?? this.getOverlayReference(layout), layout);
    const x = Math.max(minX, Math.min(Math.max(0, layout.w - width), positionX));
    const y = this.getOverlayY(layout, id, height, anchored.y);
    return { x, y, width, height };
  }

  private getOverlayY(layout: Layout, id: ReplayOverlayId, height: number, y: number): number {
    const placement = this.getOverlayPlacement(id);
    const position = id === "leaderboard" && placement.y !== REPLAY_OVERLAY_ANCHORED_COORD
      ? replayOverlayCenteredY(y, height, placement.reference ?? this.getOverlayReference(layout), layout)
      : y * layout.h;
    return Math.max(0, Math.min(Math.max(0, layout.h - height), position));
  }

  // Anchored placements keep their built-in spot until the first drag, so
  // they still follow the stage geometry they were drawn against.
  private getAnchoredOverlayOrigin(
    placement: { x: number; y: number },
    layout: Layout,
    anchor?: { x: number; y: number },
  ): { x: number; y: number } {
    return {
      x: placement.x === REPLAY_OVERLAY_ANCHORED_COORD ? (anchor?.x ?? 0) / Math.max(1, layout.w) : placement.x,
      y: placement.y === REPLAY_OVERLAY_ANCHORED_COORD ? (anchor?.y ?? 0) / Math.max(1, layout.h) : placement.y,
    };
  }

  // A drag or resize starts from where the overlay is actually drawn, which
  // for an anchored placement is its hitbox rather than its stored fraction.
  private getOverlayPlacementOrigin(hitbox: ReplayOverlayHitbox): { x: number; y: number } {
    // Stage art is grabbed by its visible pixels but placed by its full rect,
    // so the trim comes back off before the position is stored.
    const offset = this.stageArtOriginOffsets?.get(hitbox.id) ?? { x: 0, y: 0 };
    return {
      x: (hitbox.x - offset.x) / Math.max(1, this.cssWidth),
      y: (hitbox.y - offset.y) / Math.max(1, this.cssHeight),
    };
  }

  // Box size follows the keymode, so a split strip keeps the boxes the whole
  // strip had.
  private getKeypressOverlayMetrics(scale: number, boxes = this.keyCount): KeypressOverlayMetrics {
    const keyGap = Math.round((this.keyCount >= 8 ? 4 : 6) * scale);
    const keyBoxWidth = Math.round((this.keyCount >= 8 ? 36 : 40) * scale);
    const keyBoxHeight = Math.round(38 * scale);
    const width = boxes * keyBoxWidth + Math.max(0, boxes - 1) * keyGap;
    return { scale, keyGap, keyBoxWidth, keyBoxHeight, width, height: keyBoxHeight };
  }

  // Accuracy travels with the progress pie as one unit like the ingame
  // cluster; enabling the standalone progress overlay detaches the pie.
  private renderAccuracyOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "accuracy");
    const fontSize = 18 * scale;
    // A layout captured at 100% must agree with one captured after the first
    // judgement; changing digits must not move a fitted accuracy overlay.
    const textWidth = Math.max(
      this.getTextOverlayWidth(this.hudCachedAccuracy, fontSize, scale, "700"),
      this.getTextOverlayWidth("100.00%", fontSize, scale, "700"),
      this.getTextOverlayWidth("99.99%", fontSize, scale, "700"),
    );
    const height = 26 * scale;
    const pieAttached = !this.overlaySettings.progress.enabled;
    const pieRadius = fontSize * 0.54;
    const pieSpan = pieAttached ? pieRadius * 2 + 6 * scale : 0;
    const frame = this.getOverlayFrame(layout, "accuracy", pieSpan + textWidth, height);
    if (!frame) return;
    if (pieAttached) this.drawProgressPie(frame.x + pieRadius, frame.y + height / 2, pieRadius);
    this.addText(this.hudCachedAccuracy, frame.x + pieSpan, frame.y + height / 2, {
      fontSize,
      fill: "#ffffff",
      alpha: 0.85,
      fontWeight: "700",
      anchorY: 0.5,
    });
  }

  private renderPpOverlay(layout: Layout) {
    if (this.etterna) return;
    const scale = this.getOverlayScale(layout, "pp");
    const width = this.getTextOverlayWidth(this.hudCachedPp, 18 * scale, scale, "700");
    const height = 26 * scale;
    const frame = this.getOverlayFrame(layout, "pp", width, height);
    if (!frame) return;
    this.addText(this.hudCachedPp, frame.x, frame.y, {
      fontSize: 18 * scale,
      fill: "#ffffff",
      alpha: 0.85,
      fontWeight: "700",
    });
  }

  private getReplayInfoOverlays(): ReplayInfoOverlays | null {
    if (!this.app) return null;
    if (!this.replayInfoOverlays) {
      this.replayInfoOverlays = new ReplayInfoOverlays({
        image: (src) => peekStoryboardTexture(src) ?? Texture.EMPTY,
        background: () => this.backgroundSprite?.texture ?? null,
      });
    }
    return this.replayInfoOverlays;
  }

  captureInfoCardPreview(id: "mapInfo" | "playerInfo", placement: ReplayOverlayPlacement): string | null {
    if (!this.app || this.destroyed) return null;
    const { map } = this.replayInfo;
    let { player } = this.replayInfo;
    if (id === "mapInfo" ? !map : !player) return null;
    this.previewInfoOverlays ??= new ReplayInfoOverlays({
      image: (src) => peekStoryboardTexture(src) ?? Texture.EMPTY,
      background: () => this.backgroundSprite?.texture ?? null,
    });
    const root = this.previewInfoRoot ??= new Container();
    const overlays = this.previewInfoOverlays;
    const frame = { x: 0, y: 0, scale: 1 };
    overlays.hide();
    let size: { width: number; height: number };
    if (id === "mapInfo" && map) {
      const options = normalizeReplayMapInfoOptions(placement.mapInfo);
      const input = { map, options, live: this.getMapInfoLive(options.audioWave ? map.audioWave : undefined) };
      size = overlays.measureMap(input);
      overlays.drawMap(input, frame, root);
    } else {
      if (placement.playerBanner === false) player = { ...player!, bare: true };
      size = overlays.measurePlayer(player!);
      overlays.drawPlayer(player!, frame, root);
    }
    if (size.width < 1 || size.height < 1) return null;
    try {
      const canvas = this.app.renderer.extract.canvas({
        target: root,
        frame: new Rectangle(0, 0, Math.ceil(size.width), Math.ceil(size.height)),
        resolution: 2,
      }) as HTMLCanvasElement;
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  private renderMapInfoOverlay(layout: Layout) {
    const { map } = this.replayInfo;
    const placement = this.getOverlayPlacement("mapInfo");
    const overlays = map && placement.enabled ? this.getReplayInfoOverlays() : null;
    if (!map || !overlays) return;
    const options = normalizeReplayMapInfoOptions(placement.mapInfo);
    const input = { map, options, live: this.getMapInfoLive(options.audioWave ? map.audioWave : undefined) };
    const scale = this.getOverlayScale(layout, "mapInfo");
    const size = overlays.measureMap(input);
    const frame = this.getOverlayFrame(layout, "mapInfo", size.width * scale, size.height * scale);
    if (frame) overlays.drawMap(input, { x: frame.x, y: frame.y, scale, textResolution: this.dpr * scale }, this.getOverlayLayer("mapInfo").root);
  }

  private renderPlayerInfoOverlay(layout: Layout) {
    let { player } = this.replayInfo;
    const placement = this.getOverlayPlacement("playerInfo");
    const overlays = player && placement.enabled ? this.getReplayInfoOverlays() : null;
    if (!player || !overlays) return;
    if (placement.playerBanner === false) player = { ...player, bare: true };
    const scale = this.getOverlayScale(layout, "playerInfo");
    const size = overlays.measurePlayer(player);
    const frame = this.getOverlayFrame(layout, "playerInfo", size.width * scale, size.height * scale);
    if (frame) overlays.drawPlayer(player, { x: frame.x, y: frame.y, scale, textResolution: this.dpr * scale }, this.getOverlayLayer("playerInfo").root);
  }

  // Live, this reserves the frame the element over the canvas draws into,
  // unless another overlay is stacked above the media; then, and in an
  // export, the decoded media is drawn here.
  private renderCustomMediaOverlay(layout: Layout) {
    const placement = this.getOverlayPlacement("media");
    const layer = this.customMediaLayer;
    const live = layer && this.customMediaLive?.texture && this.isCustomMediaCovered() ? this.customMediaLive : null;
    const exported = live ?? (this.customMediaExport?.texture ? this.customMediaExport : null);
    if ((!layer && !exported) || !placement.enabled) return;
    const media = normalizeReplayCustomMedia(placement.media);
    const scale = this.getOverlayScale(layout, "media");
    if (!media.url && !media.fileId) {
      // Switched on before anything was picked: an empty box to grab or
      // right-click, so it never goes on invisibly. Never in an export.
      if (!layer) return;
      const empty = measureReplayCustomMedia(media, null);
      const box = this.getOverlayFrame(layout, "media", empty.width * scale, empty.height * scale);
      if (!box) return;
      this.fillRect(box.x, box.y, box.width, box.height, "#000000", 0.45);
      this.rect(box.x, box.y, box.width, box.height, "#ffffff", 0.3, Math.max(1, scale));
      this.addText(this.emptyMediaLabel, box.x + box.width / 2, box.y + box.height / 2, {
        fontSize: 13 * scale,
        fill: "#ffffff",
        alpha: 0.7,
        fontWeight: "600",
        anchorX: 0.5,
        anchorY: 0.5,
      });
      return;
    }
    const size = layer && !live ? layer.measure(media) : measureReplayCustomMedia(media, exported!.aspect);
    const frame = this.getOverlayFrame(layout, "media", size.width * scale, size.height * scale);
    if (layer && !live) {
      this.customMediaFrame = frame;
      return;
    }
    if (!frame) return;
    if (live) {
      live.drawLive();
      this.scheduleCustomMediaFrame(live.nextFrameDelayMs());
    }
    const root = this.getOverlayLayer("media").root;
    const sprite = this.customMediaSprite ??= new Sprite();
    if (sprite.parent !== root) root.addChild(sprite);
    sprite.texture = exported!.texture!;
    sprite.position.set(frame.x, frame.y);
    sprite.width = frame.width;
    sprite.height = frame.height;
    sprite.alpha = media.opacity;
    sprite.visible = true;
  }

  private getMapInfoLive(wave: ReplayAudioWave | undefined): ReplayMapInfoLive {
    const points = this.bpmTimingPoints;
    let low = 0;
    let high = points.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (points[middle].time <= this.currentTime) low = middle;
      else high = middle - 1;
    }
    const point = points[low];
    return {
      bpm: point ? 60000 / point.beatLength * this.modRate : null,
      timeLeftMs: this.totalDuration > 0 ? Math.max(0, this.totalDuration - this.currentTime) / this.modRate : null,
      progress: this.totalDuration > 0 ? Math.max(0, Math.min(1, this.currentTime / this.totalDuration)) : 0,
      wave: wave ? sampleReplayAudioWave(wave, this.currentTime, this.audioWaveLevels.length === wave.bands
        ? this.audioWaveLevels : (this.audioWaveLevels = new Float32Array(wave.bands))) : null,
    };
  }

  private renderKpsOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "kps");
    const height = 20 * scale;

    const isIdle = this.hudCachedTotalKpsValue <= 0;
    const value = isIdle ? this.hudCachedMaxKps : this.hudCachedTotalKps;
    const suffix = isIdle ? "Max" : "Kps";
    const colorValue = isIdle ? this.hudCachedMaxKpsValue : this.hudCachedTotalKpsValue;
    const label = `${value} ${suffix}`;
    const width = this.getTextOverlayWidth(label, 15 * scale, scale, "700");
    const frame = this.getOverlayFrame(layout, "kps", width, height);
    if (!frame) return;

    this.addText(label, frame.x, frame.y + height / 2, {
      fontSize: 15 * scale,
      fill: this.getKpsOverlayColor(colorValue),
      alpha: 0.98,
      fontWeight: "700",
      anchorY: 0.5,
    });
  }

  // One line per column: how many presses were held for each duration, up
  // to the current time. Distinct hues rather than skin colours, since most
  // skins repeat a colour across columns and the lines would merge.
  private renderHoldTimesOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "holdTimes");
    const width = Math.round(210 * scale);
    const height = Math.round(104 * scale);
    const frame = this.getOverlayFrame(layout, "holdTimes", width, height);
    if (!frame) return;

    let cached = this.holdTimeHistogram;
    if (!cached || cached.segments !== this.segments || cached.rate !== this.modRate) {
      cached = this.holdTimeHistogram = {
        histogram: new ReplayHoldTimeHistogram(buildReplayHoldTimes(this.segments, this.modRate, this.totalDuration)),
        segments: this.segments,
        rate: this.modRate,
      };
    }
    const { histogram } = cached;
    histogram.advanceTo(this.currentTime);

    const fontSize = 8.5 * scale;
    const padX = 8 * scale;
    const plotTop = frame.y + 20 * scale;
    const plotBottom = frame.y + height - 16 * scale;
    const plotLeft = frame.x + padX;
    const plotWidth = width - padX * 2;
    const plotHeight = plotBottom - plotTop;
    this.roundRect(frame.x, frame.y, width, height, 6 * scale, "#0a0a12", 0.78);
    this.addText("HOLD TIME", plotLeft, frame.y + 10 * scale, {
      fontSize, fill: "#ffffff", alpha: 0.55, fontWeight: "700", anchorY: 0.5,
    });

    const columnWidth = this.measureTextWidth("10", fontSize, "700") + 3 * scale;
    for (let col = 0; col < this.keyCount; col++) {
      this.addText(String(col + 1), frame.x + width - padX - (this.keyCount - 1 - col) * columnWidth, frame.y + 10 * scale, {
        fontSize, fill: holdTimeColumnColor(col, this.keyCount), alpha: 0.95, fontWeight: "700", anchorX: 1, anchorY: 0.5,
      });
    }

    for (let ms = 0; ms <= REPLAY_HOLD_TIME_MAX_MS; ms += 50) {
      const x = plotLeft + (ms / REPLAY_HOLD_TIME_MAX_MS) * plotWidth;
      if (ms > 0 && ms < REPLAY_HOLD_TIME_MAX_MS) this.fillRect(x, plotTop, Math.max(1, scale * 0.75), plotHeight, "#ffffff", 0.07);
      this.addText(ms === REPLAY_HOLD_TIME_MAX_MS ? `${ms}ms` : String(ms), x, plotBottom + 8 * scale, {
        fontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", tabularNums: true,
        anchorX: ms === 0 ? 0 : ms === REPLAY_HOLD_TIME_MAX_MS ? 1 : 0.5, anchorY: 0.5,
      });
    }
    this.fillRect(plotLeft, plotBottom, plotWidth, Math.max(1, scale * 0.75), "#ffffff", 0.18);

    let peak = 0;
    const columns: Float32Array[] = [];
    for (let col = 0; col < this.keyCount; col++) {
      const values = histogram.smoothedColumn(col, this.holdTimeColumns[col] ??= new Float32Array(REPLAY_HOLD_TIME_BINS));
      for (const value of values) if (value > peak) peak = value;
      columns.push(values);
    }
    if (peak <= 0) return;
    const step = plotWidth / REPLAY_HOLD_TIME_BINS;
    columns.forEach((values, col) => {
      const g = this.graphics;
      for (let bin = 0; bin < values.length; bin++) {
        const x = plotLeft + (bin + 0.5) * step;
        const y = plotBottom - (values[bin] / peak) * plotHeight;
        if (bin === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke({ color: hexToNumber(holdTimeColumnColor(col, this.keyCount)), alpha: 0.95, width: Math.max(1, 1.5 * scale), join: "round" });
    });
  }

  private getHitOffsetData(withDots: boolean) {
    const range = this.hitWindows.meh;
    let cached = this.hitOffsetData;
    if (!cached || cached.events !== this.judgmentEvents || cached.range !== range || cached.duration !== this.totalDuration) {
      const hits = buildReplayHitOffsets(this.judgmentEvents, range);
      cached = this.hitOffsetData = {
        events: this.judgmentEvents,
        range,
        duration: this.totalDuration,
        hits,
        histogram: new ReplayHitOffsetHistogram(hits),
        dots: null,
      };
    }
    if (withDots) cached.dots ??= buildReplayHitOffsetDots(cached.hits, cached.duration);
    return cached;
  }

  // The panel and title row both offset overlays share with Hold times.
  private renderOffsetOverlayPanel(frame: { x: number; y: number }, width: number, height: number, scale: number, title: string, right?: string) {
    const fontSize = 8.5 * scale;
    const padX = 8 * scale;
    this.roundRect(frame.x, frame.y, width, height, 6 * scale, "#0a0a12", 0.78);
    this.addText(title, frame.x + padX, frame.y + 10 * scale, {
      fontSize, fill: "#ffffff", alpha: 0.55, fontWeight: "700", anchorY: 0.5,
    });
    if (right) {
      this.addText(right, frame.x + width - padX, frame.y + 10 * scale, {
        fontSize, fill: "#ffffff", alpha: 0.85, fontWeight: "700", tabularNums: true, anchorX: 1, anchorY: 0.5,
      });
    }
  }

  // How early or late every hit so far landed, as bars across the widest
  // hit window, coloured by the window each bar falls in.
  private renderHitOffsetsOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "hitOffsets");
    const width = Math.round(210 * scale);
    const height = Math.round(104 * scale);
    const frame = this.getOverlayFrame(layout, "hitOffsets", width, height);
    if (!frame) return;

    const { histogram, range } = this.getHitOffsetData(false);
    histogram.advanceTo(this.currentTime);
    const mean = histogram.mean;
    const meanLabel = histogram.total > 0 ? `avg ${mean > 0 ? "+" : mean < 0 ? "-" : ""}${Math.abs(mean).toFixed(1)}ms` : undefined;
    this.renderOffsetOverlayPanel(frame, width, height, scale, "HIT OFFSET", meanLabel);

    const fontSize = 8.5 * scale;
    const padX = 8 * scale;
    const plotTop = frame.y + 20 * scale;
    const plotBottom = frame.y + height - 16 * scale;
    const plotLeft = frame.x + padX;
    const plotWidth = width - padX * 2;
    const plotHeight = plotBottom - plotTop;
    const hairline = Math.max(1, scale * 0.75);
    const rangeLabel = String(Math.round(range));
    ([[-1, `-${rangeLabel}`], [0, "0"], [1, `+${rangeLabel}ms`]] as const).forEach(([side, label]) => {
      this.addText(label, plotLeft + ((side + 1) / 2) * plotWidth, plotBottom + 8 * scale, {
        fontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", tabularNums: true,
        anchorX: (side + 1) / 2, anchorY: 0.5,
      });
    });
    this.fillRect(plotLeft, plotBottom, plotWidth, hairline, "#ffffff", 0.18);

    let peak = 0;
    for (const count of histogram.counts) if (count > peak) peak = count;
    if (peak > 0) {
      const step = plotWidth / REPLAY_HIT_OFFSET_BINS;
      const gap = step > 3 ? hairline : 0;
      for (let bin = 0; bin < REPLAY_HIT_OFFSET_BINS; bin++) {
        const count = histogram.counts[bin];
        if (count === 0) continue;
        const barHeight = Math.max(hairline, (count / peak) * plotHeight);
        const center = ((bin + 0.5) / REPLAY_HIT_OFFSET_BINS * 2 - 1) * range;
        this.fillRect(plotLeft + bin * step, plotBottom - barHeight, step - gap, barHeight, this.hitErrorColorFor(center), 0.9);
      }
    }
    this.fillRect(plotLeft + plotWidth / 2 - hairline / 2, plotTop, hairline, plotHeight, "#ffffff", 0.35);
  }

  // Every hit across the whole play as a dot, late above the centre line and
  // early below, filling in up to the playhead.
  private renderOffsetTimelineOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "offsetTimeline");
    const width = Math.round(280 * scale);
    const height = Math.round(92 * scale);
    const frame = this.getOverlayFrame(layout, "offsetTimeline", width, height);
    if (!frame) return;

    const { dots, range } = this.getHitOffsetData(true);
    this.renderOffsetOverlayPanel(frame, width, height, scale, "OFFSET OVER TIME");

    const fontSize = 8.5 * scale;
    const padX = 8 * scale;
    const gutter = Math.max(this.measureTextWidth("early", fontSize, "700"), this.measureTextWidth("late", fontSize, "700")) + 5 * scale;
    const plotTop = frame.y + 20 * scale;
    const plotBottom = frame.y + height - 8 * scale;
    const plotLeft = frame.x + padX + gutter;
    const plotWidth = width - padX * 2 - gutter;
    const plotHeight = plotBottom - plotTop;
    const hairline = Math.max(1, scale * 0.75);
    this.addText("late", frame.x + padX, plotTop + 4 * scale, {
      fontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", anchorY: 0.5,
    });
    this.addText("early", frame.x + padX, plotBottom - 4 * scale, {
      fontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", anchorY: 0.5,
    });
    const yFor = (offset: number) => plotTop + plotHeight / 2 - (Math.max(-range, Math.min(range, offset)) / range) * (plotHeight / 2);
    for (const offset of [-this.hitWindows.great, this.hitWindows.great]) {
      if (this.hitWindows.great < range) this.fillRect(plotLeft, yFor(offset), plotWidth, hairline, "#ffffff", 0.07);
    }
    this.fillRect(plotLeft, yFor(0) - hairline / 2, plotWidth, hairline, "#ffffff", 0.25);

    if (dots) {
      const shown = countReplayHitOffsetDotsAt(dots, this.currentTime);
      const cellWidth = plotWidth / REPLAY_HIT_OFFSET_TIMELINE_COLUMNS;
      const cellHeight = plotHeight / REPLAY_HIT_OFFSET_TIMELINE_ROWS;
      const size = Math.max(1.5 * scale, cellWidth, cellHeight);
      const colors = this.hitErrorColors();
      // One fill per window colour: a dense chart has thousands of dots.
      const rowColors = Array.from({ length: REPLAY_HIT_OFFSET_TIMELINE_ROWS }, (_, row) => (
        this.hitErrorColorFor(((row + 0.5) / REPLAY_HIT_OFFSET_TIMELINE_ROWS * 2 - 1) * range)
      ));
      const g = this.graphics;
      for (const color of [colors.outer, colors.mid, colors.inner]) {
        let any = false;
        for (let i = 0; i < shown; i++) {
          const row = dots.rows[i];
          if (rowColors[row] !== color) continue;
          const x = plotLeft + (dots.columns[i] + 0.5) * cellWidth;
          const y = plotBottom - (row + 0.5) * cellHeight;
          g.rect(x - size / 2, y - size / 2, size, size);
          any = true;
        }
        if (any) g.fill({ color: hexToNumber(color), alpha: 0.85 });
      }
    }

    const progress = this.totalDuration > 0 ? Math.max(0, Math.min(1, this.currentTime / this.totalDuration)) : 0;
    this.fillRect(plotLeft + progress * plotWidth - hairline / 2, plotTop, hairline, plotHeight, "#ffffff", 0.45);
  }

  // Split by hand, "keypresses" holds the left hand's columns and
  // "keypressesRight" the right's, each placed on its own. The middle lane of
  // an odd keymode goes with the thumb the hand overlays use.
  private renderKeypressOverlay(layout: Layout, id: "keypresses" | "keypressesRight") {
    const split = this.overlaySettings.keypresses.splitHands === true;
    if (id === "keypressesRight" && (!split || !this.overlaySettings.keypresses.enabled)) return;
    const allColumns = Array.from({ length: this.keyCount }, (_, col) => col);
    const columns = split
      ? allColumns.filter((col) => getReplayHandForColumn(col, this.keyCount, this.missThumbHand) === (id === "keypresses" ? "left" : "right"))
      : allColumns;
    if (columns.length === 0) return;
    const metrics = this.getKeypressOverlayMetrics(this.getOverlayScale(layout, id), columns.length);
    const { scale, keyGap, keyBoxWidth, keyBoxHeight } = metrics;
    const frame = this.getOverlayFrame(layout, id, metrics.width, metrics.height);
    if (!frame) return;

    const currentState = this.currentKeyState;
    this.renderKeyInputHistory(layout, frame.x, frame.y, keyBoxWidth, keyBoxHeight, keyGap, columns);

    for (const [slot, col] of columns.entries()) {
      const x = frame.x + slot * (keyBoxWidth + keyGap);
      const pressed = (currentState & (1 << col)) !== 0;
      const color = this.getSkinTapColor(col);
      const keyFill = pressed ? "#0a0a12" : "#ffffff";
      const kpsFill = pressed ? "#0a0a12" : color;
      const keyAlpha = pressed ? 0.92 : 0.78;
      const kpsAlpha = pressed ? 0.76 : 0.9;
      const keyFontSize = (keyBoxWidth <= 32 * scale ? 12 : 13) * scale;
      const kpsFontSize = (keyBoxWidth <= 36 * scale ? 8 : 9) * scale;
      this.fillRect(x, frame.y, keyBoxWidth, keyBoxHeight, "#0a0a12", 0.82);
      this.rect(x, frame.y, keyBoxWidth, keyBoxHeight, "#ffffff", 0.12, 1);
      this.fillRect(x + 1, frame.y + 1, keyBoxWidth - 2, keyBoxHeight - 2, color, pressed ? 0.95 : 0.18);
      this.addText(String(col + 1), x + keyBoxWidth / 2, frame.y + 12 * scale, {
        fontSize: keyFontSize,
        fill: keyFill,
        alpha: keyAlpha,
        fontWeight: "700",
        anchorX: 0.5,
        anchorY: 0.5,
      });
      this.addText(this.hudCachedKeyKps[col], x + keyBoxWidth / 2, frame.y + 28 * scale, {
        fontSize: kpsFontSize,
        fill: kpsFill,
        alpha: kpsAlpha,
        fontWeight: "700",
        anchorX: 0.5,
        anchorY: 0.5,
      });
    }
  }

  private renderReplayMasterOverlay(layout: Layout) {
    if (!this.overlaySettings.replayMaster.enabled) return;
    const scale = Math.min(this.getOverlayScale(layout, "replayMaster"), layout.h / 384);
    const width = 216 * scale;
    const height = 384 * scale;
    const frame = this.getOverlayFrame(layout, "replayMaster", width, height);
    if (!frame) return;
    this.replayMasterTimeline ??= buildReplayMasterTimeline(this.notes, this.noteStates, this.segments);
    if (!this.overlaySettings.replayMaster.transparentBackground) {
      this.fillRect(frame.x, frame.y, width, height, "#000000", 1);
    }
    drawReplayMasterTimeline(this.replayMasterTimeline, this.currentTime, this.modRate, this.keyCount, width, height,
      (x, y, w, h, color) => this.fillRect(frame.x + x, frame.y + y, w, h, color, 1),
      this.overlaySettings.replayMaster.scrollSpeed,
      this.overlaySettings.replayMaster.followSv
        ? { position: (time) => this.getScrollPosition(time), minVelocity: this.scrollVelocityMinMultiplier }
        : undefined);
  }

  private renderMissOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "misses");
    // Keep the stored keys so existing placements retain their selected layout.
    const style = normalizeReplayMissStyle(this.overlaySettings.misses.style);
    const circles = style === "compact";
    const leaderboard = style === "stacked";
    const labelFontSize = 17 * scale;
    const valueFontSize = (leaderboard ? 28 : 34) * scale;
    const items = [
      { hand: "left" as const, label: "L", value: this.hudCachedLeftMisses, color: HAND_COLORS.left },
      { hand: "right" as const, label: "R", value: this.hudCachedRightMisses, color: HAND_COLORS.right },
    ];
    const thumbTag = this.keyCount % 2 === 1 ? { text: "+ THUMB", fontSize: 11 * scale } : null;
    // Three digits fit at full size. Larger totals shrink only the number,
    // keeping the labels legible and the overlay footprint stable.
    const valueSpan = Math.max(...Array.from({ length: 10 }, (_, digit) =>
      this.measureTextWidth(String(digit).repeat(3), valueFontSize, "400"),
    ));
    const labelSpan = Math.max(...items.map((item) => this.measureTextWidth(`${item.label} MISS`, labelFontSize, "700")));
    const tagWidth = thumbTag ? this.measureTextWidth(thumbTag.text, thumbTag.fontSize, "700") : 0;
    const padding = 12 * scale;
    const radius = Math.max(27 * scale, valueSpan / 2 + 8 * scale);
    const columnWidth = leaderboard
      ? labelSpan + valueSpan + 48 * scale
      : Math.max(92 * scale, labelSpan + padding * 2, circles ? radius * 2 + 8 * scale : valueSpan + padding * 2);
    const rowHeight = (leaderboard ? (thumbTag ? 56 : 42) : circles ? 30 + radius * 2 / scale + (thumbTag ? 21 : 4) : thumbTag ? 88 : 70) * scale;
    const gap = (leaderboard ? 5 : 12) * scale;
    const width = leaderboard ? columnWidth : columnWidth * 2 + gap;
    const height = leaderboard ? rowHeight * 2 + gap : rowHeight;
    const frame = this.getOverlayFrame(layout, "misses", width, height);
    this.missThumbTagHitbox = null;
    if (!frame) return;

    items.forEach((item, index) => {
      const x = frame.x + (leaderboard ? 0 : index * (columnWidth + gap));
      const y = frame.y + (leaderboard ? index * (rowHeight + gap) : 0);
      const centerX = x + columnWidth / 2;
      if (circles) {
        const cy = y + 28 * scale + radius;
        this.circle(centerX, cy, radius, "#111019", 0.85);
        this.circle(centerX, cy, radius - 4 * scale, item.color, 0.25);
        this.graphics.circle(centerX, cy, radius).stroke({ color: 0xffffff, alpha: 0.95, width: 2 * scale });
        this.graphics.circle(centerX, cy, radius - 4 * scale).stroke({ color: hexToNumber(item.color), alpha: 0.9, width: scale });
      } else if (leaderboard) {
        // The same shear as lazer's leaderboard, with upright readable text.
        const shear = LAZER_LEADERBOARD.shear;
        const inset = rowHeight * shear;
        this.graphics.save().setTransform(1, 0, -shear, 1, x + inset, y)
          .roundRect(0, 0, columnWidth - inset, rowHeight, 10 * scale).fill({ color: 0x17151e, alpha: 0.85 })
          .roundRect(0, 0, columnWidth - inset, rowHeight, 10 * scale).fill({ color: hexToNumber(item.color), alpha: 0.12 })
          .roundRect(scale, scale, columnWidth - inset - 2 * scale, rowHeight - 2 * scale, 9 * scale)
          .stroke({ color: hexToNumber(item.color), alpha: 0.6, width: 2 * scale }).restore();
      }
      const labelX = leaderboard ? x + 22 * scale : centerX;
      this.addText(`${item.label} MISS`, labelX, y + (leaderboard ? 8 : 0) * scale, {
        fontSize: labelFontSize,
        fill: "#ffffff",
        fontWeight: "700",
        anchorX: leaderboard ? 0 : 0.5,
        dropShadow: true,
      });
      const valueY = leaderboard ? y + 34 * scale : circles ? y + 28 * scale + radius : y + 49 * scale;
      const valueScale = Math.min(1, valueSpan / Math.max(1, this.measureTextWidth(item.value, valueFontSize, "400")));
      this.addText(item.value, leaderboard ? x + columnWidth - 18 * scale : centerX, valueY, {
        fontSize: valueFontSize * valueScale,
        fill: "#ffffff",
        fontWeight: "400",
        tabularNums: true,
        anchorX: leaderboard ? 1 : 0.5,
        anchorY: leaderboard ? 1 : 0.5,
        dropShadow: true,
      });
      // The coloured hand marker lives under the label, not in its letterforms.
      if (style === "plain") {
        this.roundRect(centerX - 12 * scale, y + 22 * scale, 24 * scale, 2 * scale, scale, item.color, 1);
      }
      if (thumbTag && item.hand === this.missThumbHand) {
        const tagX = leaderboard ? labelX : centerX - tagWidth / 2;
        const tagY = y + rowHeight - 18 * scale;
        this.addText(thumbTag.text, tagX, tagY, {
          fontSize: thumbTag.fontSize,
          fill: this.missThumbTagHovered ? "#ffffff" : item.hand === "left" ? "#a8c6ff" : "#ffa8e1",
          fontWeight: "700",
          dropShadow: true,
        });
        this.missThumbTagHitbox = {
          x: tagX - 3 * scale,
          y: tagY - 2 * scale,
          width: tagWidth + 6 * scale,
          height: 18 * scale,
        };
      }
    });
  }

  private isMissThumbTagPoint(x: number, y: number): boolean {
    const tag = this.missThumbTagHitbox;
    if (!tag || this.hideHud) return false;
    return x >= tag.x && x <= tag.x + tag.width && y >= tag.y && y <= tag.y + tag.height;
  }

  private setMissThumbTagHovered(hovered: boolean) {
    if (this.missThumbTagHovered === hovered) return;
    this.missThumbTagHovered = hovered;
    if (!this._isPlaying) this.render();
  }

  private getHandAccuracyRows() {
    return [
      {
        label: "L",
        color: HAND_COLORS.left,
        text: this.hudCachedLeftHandAccuracy,
        value: this.hudCachedLeftHandAccuracyValue,
      },
      {
        label: "R",
        color: HAND_COLORS.right,
        text: this.hudCachedRightHandAccuracy,
        value: this.hudCachedRightHandAccuracyValue,
      },
    ];
  }

  private renderHandAccuracyOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "handAccuracy");
    switch (normalizeReplayHandAccuracyStyle(this.overlaySettings.handAccuracy.style)) {
      case "plain":
        this.renderHandAccuracyPlain(layout, scale);
        return;
      case "rings":
        this.renderHandAccuracyRings(layout, scale);
        return;
      case "balance":
        this.renderHandAccuracyBalance(layout, scale);
        return;
      default:
        this.renderHandAccuracyMeters(layout, scale);
    }
  }

  // One row per hand, each number underlined by its own meter. Reads like a
  // scoreboard and stacks under the accuracy readout without fighting it.
  private renderHandAccuracyMeters(layout: Layout, scale: number) {
    const valueFontSize = 16 * scale;
    const unitFontSize = 9.5 * scale;
    const labelFontSize = 9 * scale;
    const unitGap = 1.5 * scale;
    const labelSpan = 12 * scale;
    const rowPitch = 24 * scale;
    const trackHeight = Math.max(2, 3 * scale);
    // Sized off the widest reading rather than the current one, so the box
    // (and the drag hitbox with it) holds still while the numbers move.
    const width = Math.ceil(
      labelSpan
        + this.measureTextWidth("100.00", valueFontSize, "700")
        + unitGap
        + this.measureTextWidth("%", unitFontSize, "700"),
    );
    const height = rowPitch + 20 * scale + trackHeight;
    const frame = this.getOverlayFrame(layout, "handAccuracy", width, height);
    if (!frame) return;

    this.getHandAccuracyRows().forEach((row, index) => {
      const top = frame.y + index * rowPitch;
      const baseline = top + 17 * scale;
      const trackY = top + 20 * scale;
      this.addText(row.label, frame.x, baseline, {
        fontSize: labelFontSize,
        fill: row.color,
        alpha: 0.95,
        fontWeight: "700",
        anchorY: 1,
      });
      this.addText(row.text, frame.x + labelSpan, baseline, {
        fontSize: valueFontSize,
        fill: "#ffffff",
        alpha: 0.95,
        fontWeight: "700",
        tabularNums: true,
        anchorY: 1,
      });
      this.addText(
        "%",
        frame.x + labelSpan + this.measureTextWidth(row.text, valueFontSize, "700") + unitGap,
        baseline,
        { fontSize: unitFontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", anchorY: 1 },
      );
      this.fillRect(frame.x, trackY, width, trackHeight, "#ffffff", 0.12);
      const fillWidth = width * handAccuracyMeterFill(row.value);
      if (fillWidth > 0.5) this.fillRect(frame.x, trackY, fillWidth, trackHeight, row.color, 0.95);
    });
  }

  // No meter at all: the two numbers, and the gap spelled out once on the
  // hand that is behind. The most restrained of the four.
  private renderHandAccuracyPlain(layout: Layout, scale: number) {
    const valueFontSize = 17 * scale;
    const unitFontSize = 10 * scale;
    const labelFontSize = 9 * scale;
    const unitGap = 1.5 * scale;
    const labelSpan = 13 * scale;
    const rowPitch = 21 * scale;
    const deltaFontSize = 10 * scale;
    const valueSpan = this.measureTextWidth("100.00", valueFontSize, "700")
      + unitGap
      + this.measureTextWidth("%", unitFontSize, "700");
    const deltaX = labelSpan + valueSpan + 8 * scale;
    const width = Math.ceil(deltaX + this.measureTextWidth("-00.00", deltaFontSize, "700"));
    const height = rowPitch + 17 * scale;
    const frame = this.getOverlayFrame(layout, "handAccuracy", width, height);
    if (!frame) return;

    const rows = this.getHandAccuracyRows();
    const gap = rows[0].value - rows[1].value;
    rows.forEach((row, index) => {
      const baseline = frame.y + index * rowPitch + 17 * scale;
      this.addText(row.label, frame.x, baseline, {
        fontSize: labelFontSize,
        fill: row.color,
        alpha: 0.95,
        fontWeight: "700",
        anchorY: 1,
      });
      this.addText(row.text, frame.x + labelSpan, baseline, {
        fontSize: valueFontSize,
        fill: "#ffffff",
        alpha: 0.95,
        fontWeight: "700",
        tabularNums: true,
        anchorY: 1,
      });
      this.addText(
        "%",
        frame.x + labelSpan + this.measureTextWidth(row.text, valueFontSize, "700") + unitGap,
        baseline,
        { fontSize: unitFontSize, fill: "#ffffff", alpha: 0.5, fontWeight: "700", anchorY: 1 },
      );
      const behind = index === 0 ? gap < 0 : gap > 0;
      if (!behind || Math.abs(gap) < 0.005) return;
      this.addText(`-${Math.abs(gap).toFixed(2)}`, frame.x + deltaX, baseline, {
        fontSize: deltaFontSize,
        fill: row.color,
        alpha: 0.85,
        fontWeight: "700",
        tabularNums: true,
        anchorY: 1,
      });
    });
  }

  // Two sweeps, like the progress pie the HUD already uses, with the hand's
  // letter in the middle and its number underneath.
  private renderHandAccuracyRings(layout: Layout, scale: number) {
    const radius = 15 * scale;
    const strokeWidth = Math.max(1.6, 3 * scale);
    const cellWidth = radius * 2 + 14 * scale;
    const valueFontSize = 12 * scale;
    const unitFontSize = 8 * scale;
    const width = Math.ceil(cellWidth * 2);
    const height = Math.ceil(radius * 2 + 18 * scale);
    const frame = this.getOverlayFrame(layout, "handAccuracy", width, height);
    if (!frame) return;

    this.getHandAccuracyRows().forEach((row, index) => {
      const cx = frame.x + cellWidth * index + cellWidth / 2;
      const cy = frame.y + radius + 1 * scale;
      this.strokeCircle(cx, cy, radius, "#ffffff", 0.14, strokeWidth);
      this.strokeArc(cx, cy, radius, handAccuracyMeterFill(row.value), row.color, 0.95, strokeWidth);
      this.addText(row.label, cx, cy, {
        fontSize: 11 * scale,
        fill: row.color,
        alpha: 0.95,
        fontWeight: "700",
        anchorX: 0.5,
        anchorY: 0.5,
      });
      const valueWidth = this.measureTextWidth(row.text, valueFontSize, "700");
      const unitWidth = this.measureTextWidth("%", unitFontSize, "700");
      const textX = cx - (valueWidth + unitWidth) / 2;
      const baseline = frame.y + height;
      this.addText(row.text, textX, baseline, {
        fontSize: valueFontSize,
        fill: "#ffffff",
        alpha: 0.95,
        fontWeight: "700",
        tabularNums: true,
        anchorY: 1,
      });
      this.addText("%", textX + valueWidth, baseline, {
        fontSize: unitFontSize,
        fill: "#ffffff",
        alpha: 0.5,
        fontWeight: "700",
        anchorY: 1,
      });
    });
  }

  // One meter filling outward from a centre tick: the hand that is dropping
  // acc is the short side, so the gap reads without any subtraction.
  private renderHandAccuracyBalance(layout: Layout, scale: number) {
    const valueFontSize = 17 * scale;
    const unitFontSize = 10 * scale;
    const labelFontSize = 9 * scale;
    const unitGap = 1.5 * scale;
    const unitWidth = this.measureTextWidth("%", unitFontSize, "700");
    const blockWidth = this.measureTextWidth("100.00", valueFontSize, "700") + unitGap + unitWidth;
    const width = Math.ceil(blockWidth * 2 + 22 * scale);
    const height = 38 * scale;
    const frame = this.getOverlayFrame(layout, "handAccuracy", width, height);
    if (!frame) return;

    const right = frame.x + width;
    const baseline = frame.y + 27 * scale;
    const trackY = frame.y + 32 * scale;
    const trackHeight = Math.max(2, 3.5 * scale);
    const centerX = frame.x + width / 2;
    const centerGap = 2 * scale;
    const armWidth = width / 2 - centerGap;
    const [left, rightHand] = this.getHandAccuracyRows();

    this.addText(left.label, frame.x, frame.y, {
      fontSize: labelFontSize,
      fill: left.color,
      alpha: 0.95,
      fontWeight: "700",
    });
    this.addText(rightHand.label, right, frame.y, {
      fontSize: labelFontSize,
      fill: rightHand.color,
      alpha: 0.95,
      fontWeight: "700",
      anchorX: 1,
    });

    const valueStyle = {
      fontSize: valueFontSize,
      fill: "#ffffff",
      alpha: 0.95,
      fontWeight: "700" as const,
      tabularNums: true,
      anchorY: 1,
    };
    const unitStyle = {
      fontSize: unitFontSize,
      fill: "#ffffff",
      alpha: 0.5,
      fontWeight: "700" as const,
      anchorY: 1,
    };

    this.addText(left.text, frame.x, baseline, valueStyle);
    this.addText(
      "%",
      frame.x + this.measureTextWidth(left.text, valueFontSize, "700") + unitGap,
      baseline,
      unitStyle,
    );
    this.addText("%", right, baseline, { ...unitStyle, anchorX: 1 });
    this.addText(rightHand.text, right - unitWidth - unitGap, baseline, { ...valueStyle, anchorX: 1 });

    this.roundRect(frame.x, trackY, width, trackHeight, trackHeight / 2, "#ffffff", 0.12);
    const leftWidth = armWidth * handAccuracyMeterFill(left.value);
    if (leftWidth > 0.5) {
      this.roundRect(centerX - centerGap - leftWidth, trackY, leftWidth, trackHeight, trackHeight / 2, left.color, 0.95);
    }
    const rightWidth = armWidth * handAccuracyMeterFill(rightHand.value);
    if (rightWidth > 0.5) {
      this.roundRect(centerX + centerGap, trackY, rightWidth, trackHeight, trackHeight / 2, rightHand.color, 0.95);
    }
    this.fillRect(centerX - Math.max(0.5, scale / 2), trackY - 2 * scale, Math.max(1, scale), trackHeight + 4 * scale, "#ffffff", 0.3);
  }

  private getColumnStatCells(): Array<{ text: string; fill: number; color: string }> {
    const ur = normalizeReplayColumnStatMetric(this.overlaySettings.columnStats.metric) === "ur";
    return Array.from({ length: this.keyCount }, (_, col) => {
      const value = ur ? this.hudCachedColumnUrValues[col] : this.hudCachedColumnAccuracyValues[col];
      const fill = value == null ? 0 : ur ? columnUrMeterFill(value) : handAccuracyMeterFill(value);
      return {
        text: ur ? this.hudCachedColumnUr[col] : this.hudCachedColumnAccuracy[col],
        fill,
        color: value == null ? "#ffffff" : columnStatColor(fill),
      };
    });
  }

  // One cell per column, in the shape the style picks: the number, something
  // carrying its colour, and the column under it. Every shape keeps the same
  // cell pitch so the strip stays a strip whichever one is on.
  private renderColumnStatsOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "columnStats");
    const style = normalizeReplayColumnStatStyle(this.overlaySettings.columnStats.style);
    const metric = normalizeReplayColumnStatMetric(this.overlaySettings.columnStats.metric);
    const cells = this.getColumnStatCells();
    const labelFontSize = 8.5 * scale;
    const labelGap = 3 * scale;
    const valueFontSize = (style === "leaderboard" ? 12 : this.keyCount >= 8 ? 11 : 12.5) * scale;
    // Sized off the widest reading the metric can produce, so the numbers
    // moving never moves the strip (or its drag hitbox).
    const valueSpan = this.measureTextWidth(metric === "ur" ? "999" : "100.0", valueFontSize, "700");
    const radius = Math.max(15 * scale, valueSpan / 2 + 6 * scale);
    const trackHeight = Math.max(2, 3 * scale);
    const shear = LAZER_LEADERBOARD.shear;
    const panelHeight = 24 * scale;
    const cellWidth = Math.ceil(
      style === "circles" ? radius * 2
        : style === "leaderboard" ? Math.max(34 * scale, valueSpan + panelHeight * shear + 14 * scale)
        : style === "plain" ? Math.max(22 * scale, valueSpan)
        : Math.max(26 * scale, valueSpan + 8 * scale),
    );
    const cellGap = Math.max(1, Math.round((style === "plain" ? 7 : style === "circles" ? 5 : 3) * scale));
    const shapeHeight = style === "circles" ? radius * 2
      : style === "leaderboard" ? panelHeight
      // The meter sits between the number and the column, so it is part of
      // the shape rather than of the gap under it.
      : style === "meters" ? valueFontSize + labelGap + trackHeight
      : valueFontSize;
    // Vertical stacks the cells top to bottom with the column number to the
    // left of each, so the strip can stand beside the stage.
    const vertical = this.overlaySettings.columnStats.vertical === true;
    const labelColumn = vertical ? Math.ceil(this.measureTextWidth("10", labelFontSize, "700") + 6 * scale) : 0;
    const rowGap = Math.max(cellGap, Math.round(4 * scale));
    const width = vertical ? labelColumn + cellWidth : this.keyCount * cellWidth + (this.keyCount - 1) * cellGap;
    const height = vertical
      ? Math.ceil(this.keyCount * shapeHeight + (this.keyCount - 1) * rowGap)
      : Math.ceil(shapeHeight + labelGap + labelFontSize);
    const frame = this.getOverlayFrame(layout, "columnStats", width, height);
    if (!frame) return;

    cells.forEach((cell, col) => {
      const x = vertical ? frame.x + labelColumn : frame.x + col * (cellWidth + cellGap);
      const top = vertical ? frame.y + col * (shapeHeight + rowGap) : frame.y;
      const center = x + cellWidth / 2;
      let valueY = top + valueFontSize / 2;
      let valueColor = "#ffffff";

      if (style === "circles") {
        const cy = top + radius;
        valueY = cy;
        this.circle(center, cy, radius, "#111019", 0.85);
        this.circle(center, cy, radius - 3.5 * scale, cell.color, 0.22);
        this.graphics.circle(center, cy, radius).stroke({ color: 0xffffff, alpha: 0.9, width: 1.5 * scale });
        this.graphics.circle(center, cy, radius - 3.5 * scale)
          .stroke({ color: hexToNumber(cell.color), alpha: 0.9, width: scale });
      } else if (style === "leaderboard") {
        // The same shear as lazer's leaderboard, with upright readable text.
        const inset = panelHeight * shear;
        valueY = top + panelHeight / 2;
        this.graphics.save().setTransform(1, 0, -shear, 1, x + inset, top)
          .roundRect(0, 0, cellWidth - inset, panelHeight, 6 * scale).fill({ color: 0x17151e, alpha: 0.85 })
          .roundRect(0, 0, cellWidth - inset, panelHeight, 6 * scale).fill({ color: hexToNumber(cell.color), alpha: 0.14 })
          .roundRect(scale, scale, cellWidth - inset - 2 * scale, panelHeight - 2 * scale, 5 * scale)
          .stroke({ color: hexToNumber(cell.color), alpha: 0.6, width: 1.5 * scale }).restore();
      } else if (style === "plain") {
        // Nothing to carry the colour but the number itself.
        valueColor = cell.color;
      } else {
        const trackY = top + valueFontSize + labelGap;
        this.fillRect(x, trackY, cellWidth, trackHeight, "#ffffff", 0.12);
        if (cell.fill * cellWidth > 0.5) this.fillRect(x, trackY, cellWidth * cell.fill, trackHeight, cell.color, 0.95);
      }

      // Circles and panels clamp an overlong reading to what they can hold.
      const valueScale = style === "circles" || style === "leaderboard"
        ? Math.min(1, (cellWidth - 10 * scale) / Math.max(1, this.measureTextWidth(cell.text, valueFontSize, "700")))
        : 1;
      this.addText(cell.text, center, valueY, {
        fontSize: valueFontSize * valueScale,
        fill: valueColor,
        alpha: 0.95,
        fontWeight: "700",
        tabularNums: true,
        anchorX: 0.5,
        anchorY: 0.5,
        dropShadow: style === "meters" || style === "plain",
      });
      this.addText(String(col + 1), vertical ? frame.x + labelColumn / 2 - 2 * scale : center, vertical ? valueY : frame.y + height - labelFontSize / 2, {
        fontSize: labelFontSize,
        fill: "#ffffff",
        alpha: 0.5,
        fontWeight: "700",
        anchorX: 0.5,
        anchorY: 0.5,
        dropShadow: true,
      });
    });
  }

  private renderJudgementOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "judgements");
    const fontSize = 8.5 * scale;
    // An Etterna play counts in Etterna's names and colors.
    const labels = this.etterna ? ETTERNA_JUDGMENT_NAMES : ["MAX", "300", "200", "100", "50", "MISS"];
    const colors = this.etterna ? ETTERNA_JUDGMENT_COLORS : [1, 2, 3, 4, 5, 6].map((judgment) => JUDGMENT_COLORS[judgment]);
    const items = [
      ...labels.map((label, i) => ({ label, value: this.hudCachedJudgmentCounts[i + 1], color: colors[i] })),
      { label: "UR", value: this.hudCachedUr, color: "#b3f5ff" },
    ];
    // Horizontal stacks each count under its own label and runs the cells
    // left to right. Cell width comes from a fixed four-digit span, not the
    // live counts, so a rolling total never resizes a placed overlay.
    const judgementLayout = normalizeReplayJudgementLayout(this.getOverlayPlacement("judgements").style);
    if (judgementLayout === "horizontal") {
      const labelSpan = Math.max(...items.map((item) => this.measureTextWidth(item.label, fontSize, "700")));
      const digitSpan = Math.max(...Array.from({ length: 10 }, (_, digit) =>
        this.measureTextWidth(String(digit).repeat(4), fontSize, "700"),
      ));
      const cellWidth = Math.max(labelSpan, digitSpan) + 7 * scale;
      const rowGap = 11 * scale;
      const frame = this.getOverlayFrame(layout, "judgements", cellWidth * items.length, rowGap + fontSize * 1.35);
      if (!frame) return;
      items.forEach((item, index) => {
        const centerX = frame.x + (index + 0.5) * cellWidth;
        this.addText(item.label, centerX, frame.y, { fontSize, fill: item.color, fontWeight: "700", anchorX: 0.5 });
        this.addText(item.value, centerX, frame.y + rowGap, {
          fontSize,
          fill: "#ffffff",
          alpha: 0.88,
          fontWeight: "700",
          anchorX: 0.5,
        });
      });
      return;
    }

    // Flipped right-aligns the counts in a fixed four-digit column so the
    // labels line up after them and a rolling total never shifts them.
    if (judgementLayout === "flipped") {
      const labelSpan = Math.max(...items.map((item) => this.measureTextWidth(item.label, fontSize, "700")));
      const digitSpan = Math.max(...Array.from({ length: 10 }, (_, digit) =>
        this.measureTextWidth(String(digit).repeat(4), fontSize, "700"),
      ));
      const gap = 6 * scale;
      const frame = this.getOverlayFrame(layout, "judgements", digitSpan + gap + labelSpan, 108 * scale);
      if (!frame) return;
      items.forEach((item, index) => {
        const y = frame.y + index * 15.5 * scale;
        this.addText(item.value, frame.x + digitSpan, y, {
          fontSize,
          fill: "#ffffff",
          alpha: 0.88,
          fontWeight: "700",
          anchorX: 1,
        });
        this.addText(item.label, frame.x + digitSpan + gap, y, { fontSize, fill: item.color, fontWeight: "700" });
      });
      return;
    }

    // Etterna's names are longer than osu!'s, so its counts sit after the
    // widest name, in a four-digit column, rather than at a fixed spot.
    const countRight = this.etterna
      ? Math.max(...items.map((item) => this.measureTextWidth(item.label, fontSize, "700"))) + 6 * scale
        + Math.max(...Array.from({ length: 10 }, (_, digit) => this.measureTextWidth(String(digit).repeat(4), fontSize, "700")))
      : 44 * scale;
    const frame = this.getOverlayFrame(layout, "judgements", this.etterna ? countRight : 50 * scale, 108 * scale);
    if (!frame) return;

    items.forEach((item, index) => {
      const y = frame.y + index * 15.5 * scale;
      this.addText(item.label, frame.x, y, { fontSize, fill: item.color, fontWeight: "700" });
      this.addText(item.value, frame.x + countRight, y, {
        fontSize,
        fill: "#ffffff",
        alpha: 0.88,
        fontWeight: "700",
        anchorX: 1,
      });
    });
  }

  private renderProgressOverlay(layout: Layout) {
    const scale = this.getOverlayScale(layout, "progress");
    const size = 32 * scale;
    const frame = this.getOverlayFrame(layout, "progress", size, size);
    if (!frame) return;

    const progress = this.totalDuration > 0
      ? Math.max(0, Math.min(1, this.currentTime / this.totalDuration))
      : 0;
    const cx = frame.x + size / 2;
    const cy = frame.y + size / 2;
    const radius = size / 2 - 2.5 * scale;
    const strokeWidth = Math.max(1.4, 2 * scale);

    this.circle(cx, cy, radius, "#000000", 0.28);
    this.pieWedge(cx, cy, radius, progress, "#f0f0f0", 0.64);
    this.strokeCircle(cx, cy, radius, "#f0f0f0", 0.92, strokeWidth);
    this.circle(cx, cy, Math.max(1.8, 2.6 * scale), "#f0f0f0", 0.92);
  }

  private renderOverlaySelectionAffordances(layout: Layout) {
    this.overlayCloseButtons = [];
    if (!this.shouldRenderCustomOverlays(layout) || this.hideHud) return;
    this.pruneSelectedOverlays();

    for (const box of this.overlayHitboxes) {
      if (!this.selectedOverlayIds.has(box.id)) continue;
      const pad = this.getOverlaySelectionPad();
      this.fillRect(box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2, "#5a8fff", 0.08);
      this.rect(box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2, "#5a8fff", 0.9, Math.max(1, layout.w * 0.0016));
      // Close button on the outline's top-right corner: one click disables
      // the overlay, same as unticking it in the settings.
      const radius = 8;
      const cx = Math.min(layout.w - radius - 1, box.x + box.width + pad);
      const cy = Math.max(radius + 1, box.y - pad);
      this.circle(cx, cy, radius, "#14141d", 0.96);
      this.strokeCircle(cx, cy, radius, "#5a8fff", 0.9, Math.max(1, layout.w * 0.0012));
      const arm = radius * 0.38;
      this.line(cx - arm, cy - arm, cx + arm, cy + arm, "#ffffff", 0.92, 1.4);
      this.line(cx - arm, cy + arm, cx + arm, cy - arm, "#ffffff", 0.92, 1.4);
      this.overlayCloseButtons.push({ id: box.id, x: cx, y: cy, radius: radius + 4 });
    }

    const marquee = this.getSelectionRect();
    if (!marquee || marquee.width < 1 || marquee.height < 1) return;
    this.fillRect(marquee.x, marquee.y, marquee.width, marquee.height, "#5a8fff", 0.14);
    this.rect(marquee.x, marquee.y, marquee.width, marquee.height, "#5a8fff", 0.95, Math.max(1, layout.w * 0.0016));
  }

  private isMobilePortraitLayout(layout: Layout): boolean {
    const coarsePointer = this.renderViewport?.coarsePointer
      ?? (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
    return coarsePointer && layout.h > layout.w;
  }

  private shouldRenderCustomOverlays(layout: Layout): boolean {
    if (this.isMobilePortraitLayout(layout)) return false;
    return this.fullscreenLayout || layout.w >= 640;
  }

  // The judgement that popped over the playfield on the last hit. Lives apart
  // from the rest of the HUD because it belongs to the play rather than to the
  // interface: bare stages (side by side) draw it without any of the chrome.
  private renderJudgementPop(layout: Layout) {
    if (this.lastJudgment <= 0) return;
    const { h, playfieldX, playfieldWidth } = layout;
    const timeSince = this.currentTime - this.lastJudgmentTime;
    // The skin's judgements move as they do in game; the built-in sets have
    // their own pop.
    const skinAnimation = this.usingSkinJudgements() ? skinJudgementAnimation(timeSince, this.lastJudgment === 6) : null;
    const judgementDuration = skinAnimation ? SKIN_JUDGEMENT_DURATION_MS : REPLAY_JUDGEMENT_POP_DURATION_MS
      + REPLAY_JUDGEMENT_HOLD_DURATION_MS
      + REPLAY_JUDGEMENT_FADE_DURATION_MS;
    if (timeSince >= judgementDuration) return;

    const playfieldCenterX = playfieldX + playfieldWidth / 2;
    const fadeStart = REPLAY_JUDGEMENT_POP_DURATION_MS + REPLAY_JUDGEMENT_HOLD_DURATION_MS;
    const fadeProgress = timeSince <= fadeStart
      ? 0
      : Math.max(0, Math.min(1, (timeSince - fadeStart) / REPLAY_JUDGEMENT_FADE_DURATION_MS));
    const alpha = skinAnimation ? skinAnimation.alpha : 1 - fadeProgress;
    const popProgress = Math.max(0, Math.min(1, timeSince / REPLAY_JUDGEMENT_POP_DURATION_MS));
    const animationScale = skinAnimation ? skinAnimation.scale : 0.8 + 0.2 * easeOutElastic(popProgress);
    const judgementScale = getReplayJudgementScale(this.skinSettings) / 100;
    const judgmentAsset = this.getJudgementAsset(this.lastJudgment);
    const y = this.getStagePositionY(this.stagePosition("scorePosition"), layout);
    if (judgmentAsset) {
      const size = this.getJudgementDrawSize(judgmentAsset, layout, judgementScale * animationScale);
      this.drawSkinImage(judgmentAsset, playfieldCenterX, y, size.width, size.height, 0.5, 0.5, alpha);
    } else if (this.skinSettings.judgementSet === DEFAULT_REPLAY_JUDGEMENT_SET) {
      this.addText(
        JUDGMENT_LABELS[this.lastJudgment],
        playfieldCenterX,
        y,
        {
          fontSize: Math.max(16, h * 0.035) * judgementScale * animationScale,
          fill: JUDGMENT_COLORS[this.lastJudgment],
          fontWeight: "700",
          anchorX: 0.5,
          anchorY: 0.5,
          alpha,
        },
      );
    }
  }

  private getOverlayLayer(id: ReplayOverlayId): OverlayLayer {
    let layer = this.overlayLayers.get(id);
    if (!layer) {
      const root = new Container();
      layer = {
        root,
        graphics: new Graphics(),
        sprites: { layer: new Container(), sprites: [], stripTextures: [], cursor: 0 },
        text: { layer: new Container(), labels: [], cursor: 0 },
      };
      root.addChild(layer.graphics, layer.sprites.layer, layer.text.layer);
      root.zIndex = getReplayOverlayStackIndex(this.overlaySettings, id);
      this.overlayLayerRoot.addChild(root);
      this.overlayLayers.set(id, layer);
    }
    return layer;
  }

  // Draw calls inside `draw` land in this overlay's own layer.
  private inOverlayLayer(id: ReplayOverlayId, draw: () => void) {
    const layer = this.getOverlayLayer(id);
    const graphics = this.graphics;
    const sprites = this.activeSkinSprites;
    const text = this.activeOverlayText;
    this.graphics = layer.graphics;
    this.activeSkinSprites = layer.sprites;
    this.activeOverlayText = layer.text;
    try {
      draw();
    } finally {
      this.graphics = graphics;
      this.activeSkinSprites = sprites;
      this.activeOverlayText = text;
    }
  }

  private syncOverlayLayerOrder() {
    for (const [id, layer] of this.overlayLayers) {
      const zIndex = getReplayOverlayStackIndex(this.overlaySettings, id);
      if (layer.root.zIndex !== zIndex) layer.root.zIndex = zIndex;
    }
  }

  private renderHUD(layout: Layout) {
    const { w, h } = layout;

    this.renderJudgementPop(layout);
    this.renderCombo(layout);
    this.renderScoreBlock(layout);
    this.syncOverlayLayerOrder();
    this.inOverlayLayer("leaderboard", () => this.renderLeaderboard(layout));
    if (this.shouldRenderCustomOverlays(layout)) {
      this.inOverlayLayer("replayMaster", () => this.renderReplayMasterOverlay(layout));
      this.inOverlayLayer("keypresses", () => this.renderKeypressOverlay(layout, "keypresses"));
      this.inOverlayLayer("keypressesRight", () => this.renderKeypressOverlay(layout, "keypressesRight"));
      this.inOverlayLayer("kps", () => this.renderKpsOverlay(layout));
      this.inOverlayLayer("misses", () => this.renderMissOverlay(layout));
      this.inOverlayLayer("accuracy", () => this.renderAccuracyOverlay(layout));
      this.inOverlayLayer("handAccuracy", () => this.renderHandAccuracyOverlay(layout));
      this.inOverlayLayer("columnStats", () => this.renderColumnStatsOverlay(layout));
      this.inOverlayLayer("holdTimes", () => this.renderHoldTimesOverlay(layout));
      this.inOverlayLayer("hitOffsets", () => this.renderHitOffsetsOverlay(layout));
      this.inOverlayLayer("offsetTimeline", () => this.renderOffsetTimelineOverlay(layout));
      this.inOverlayLayer("pp", () => this.renderPpOverlay(layout));
      this.inOverlayLayer("judgements", () => this.renderJudgementOverlay(layout));
      this.inOverlayLayer("progress", () => this.renderProgressOverlay(layout));
      this.renderMapInfoOverlay(layout);
      this.renderPlayerInfoOverlay(layout);
      this.inOverlayLayer("media", () => this.renderCustomMediaOverlay(layout));
    }

    this.inOverlayLayer("hitError", () => this.renderHitErrorBar(layout));
    if (!this.hidePlaybackInfo) {
      this.addText(this.hudCachedTime, 8, h - 8, { fontSize: 11, fill: "#ffffff", alpha: 0.4, anchorY: 1 });
      this.addText(`${this.playbackSpeed * this.modRate}x`, w - 8, h - 8, {
        fontSize: 11,
        fill: "#ffffff",
        alpha: 0.4,
        anchorX: 1,
        anchorY: 1,
      });
    }
    this.renderFailOverlay(layout);
    if (this.hidePerformanceStats) return;
    this.renderFpsCounter(layout);
    if (import.meta.env.DEV && this.app && w >= 520) {
      this.addText(
        `Renderer ${formatPixiRendererType(this.app.renderer.type, this.app.renderer.name)}`,
        w - 8,
        h - 76,
        {
          fontSize: 10,
          fill: "#ffffff",
          alpha: 0.42,
          fontWeight: "700",
          anchorX: 1,
          anchorY: 1,
        },
      );
    }
  }

  // The fail moment, styled per client: stable dims the stage and stamps
  // FAILED; lazer flashes red first, then settles into the same dim. The
  // state persists past the fail point so scrubbing beyond it still reads
  // as a dead run.
  private renderFailOverlay(layout: Layout) {
    if (this.failTime == null || this.currentTime < this.failTime) return;
    const { w, h } = layout;
    const elapsed = this.currentTime - this.failTime;
    const t = Math.max(0, Math.min(1, elapsed / 700));
    const isLazer = this.ruleset.accuracyMode === "lazer";
    if (isLazer && elapsed < 260) {
      this.fillRect(0, 0, w, h, "#ff2222", 0.34 * (1 - elapsed / 260));
    }
    this.fillRect(0, 0, w, h, "#000000", (isLazer ? 0.6 : 0.55) * t);
    const centerX = layout.playfieldX + layout.playfieldWidth / 2;
    this.addText("FAILED", centerX, h * 0.42, {
      fontSize: Math.max(30, h * 0.07),
      fill: isLazer ? "#ff6666" : "#ffffff",
      alpha: 0.95 * t,
      fontWeight: "700",
      anchorX: 0.5,
      anchorY: 0.5,
    });
  }

  // The fps readout, cloned per client. Stable: the classic bottom-right
  // pills, amber "935/960fps" over a green "1.5ms" frame-time box, black bold
  // text. Lazer: plain green "1.0 ms" over "721 fps" text, no boxes.
  private renderFpsCounter(layout: Layout) {
    const { w, h } = layout;
    const fps = this.measuredFps;
    if (fps <= 0) return;
    // Slightly under the shared HUD scale: full size read as too chunky in
    // the corner next to the score block.
    const s = Math.min(this.getHudScale(layout), 1.35) * 0.85;
    const frameMs = 1000 / fps;
    const msText = `${frameMs.toFixed(1)}ms`;
    const right = w - 8;
    const bottom = h - 24;

    if (this.ruleset.accuracyMode === "lazer") {
      const color = fps >= 55 ? "#b3d944" : fps >= 30 ? "#ffcc22" : "#ff6666";
      this.addText(`${frameMs.toFixed(1)} ms`, right, bottom - 19 * s, {
        fontSize: 16 * s,
        fill: color,
        alpha: 0.95,
        fontWeight: "600",
        tabularNums: true,
        anchorX: 1,
        anchorY: 1,
      });
      this.addText(`${fps} fps`, right, bottom, {
        fontSize: 14.5 * s,
        fill: color,
        alpha: 0.9,
        fontWeight: "600",
        tabularNums: true,
        anchorX: 1,
        anchorY: 1,
      });
      return;
    }

    const target = this.getFpsTarget();
    const pillHeight = 24 * s;
    const padX = 8 * s;
    const bigText = String(fps);
    const smallText = `/${target}fps`;
    const bigWidth = this.measureTextWidth(bigText, 16 * s, "700");
    const smallWidth = this.measureTextWidth(smallText, 11.5 * s, "700");
    const fpsPillWidth = bigWidth + smallWidth + padX * 2 + 1;
    const msWidth = this.measureTextWidth(msText, 15 * s, "700");
    const msPillWidth = msWidth + padX * 2;
    const msPillY = bottom - pillHeight;
    const fpsPillY = msPillY - pillHeight - 6 * s;

    this.roundRect(right - fpsPillWidth, fpsPillY, fpsPillWidth, pillHeight, 5 * s, "#f2a127", 0.95);
    this.addText(bigText, right - fpsPillWidth + padX, fpsPillY + pillHeight / 2, {
      fontSize: 16 * s,
      fill: "#221503",
      fontWeight: "700",
      tabularNums: true,
      anchorY: 0.5,
    });
    this.addText(smallText, right - padX, fpsPillY + pillHeight / 2 + 2 * s, {
      fontSize: 11.5 * s,
      fill: "#221503",
      alpha: 0.72,
      fontWeight: "700",
      tabularNums: true,
      anchorX: 1,
      anchorY: 0.5,
    });

    this.roundRect(right - msPillWidth, msPillY, msPillWidth, pillHeight, 5 * s, fps >= 30 ? "#aad620" : "#e05555", 0.95);
    this.addText(msText, right - msPillWidth / 2, msPillY + pillHeight / 2, {
      fontSize: 15 * s,
      fill: "#17210a",
      fontWeight: "700",
      tabularNums: true,
      anchorX: 0.5,
      anchorY: 0.5,
    });
  }

  // --- osu!-style fixed HUD -------------------------------------------------
  // Both clients anchor the score in the top-right corner, so nothing sits
  // over the centered playfield. Stable formats the score zero-padded to 8
  // digits, lazer comma-separated. Fixed like the real clients, not
  // draggable; the pie + accuracy cluster lives in the draggable "accuracy"
  // overlay except on small layouts, where overlays don't render and it
  // stays pinned under the score.

  private renderScoreBlock(layout: Layout) {
    const { w, h } = layout;
    const hudScale = this.getHudScale(layout);
    const margin = Math.max(6, Math.round(w * 0.005));
    // Height-proportional already; multiplying by hudScale too would double
    // up now that the hud scale applies outside fullscreen.
    const scoreFontSize = Math.min(42, Math.max(18, h * 0.044));
    const scoreRight = w - margin;
    const scoreTop = Math.max(2, h * 0.004);
    // Etterna has no score; its play reads by the Wife% beside the accuracy pie.
    if (!this.etterna) this.drawHudNumberText(this.hudCachedScore, scoreRight, scoreTop, scoreFontSize, "right", 0.97);

    const accFontSize = scoreFontSize * 0.44;
    const accY = scoreTop + scoreFontSize * 1.12;
    let modTop = accY + accFontSize * 1.7;
    if (!this.shouldRenderCustomOverlays(layout)) {
      // Phones draw the accuracy here (no draggable overlays), and 44% of
      // an already-clamped score font lands around 8px; floor it readable.
      const mobileAccSize = Math.max(13, accFontSize);
      const accWidth = this.drawHudNumberText(this.hudCachedAccuracy, scoreRight, accY, mobileAccSize, "right", 0.92);
      // On portrait phones the corner is already cramped; the accuracy
      // number stands alone and the pie waits for landscape.
      const portrait = typeof window !== "undefined" && window.innerHeight > window.innerWidth;
      if (!portrait) {
        const pieRadius = mobileAccSize * 0.54;
        this.drawProgressPie(
          scoreRight - accWidth - pieRadius - 9 * hudScale,
          accY + mobileAccSize * 0.62,
          pieRadius,
        );
      }
      modTop = accY + mobileAccSize * 1.7;
    }
    this.renderModIcons(layout, scoreRight, modTop);
  }

  // Mod badges under the score block, drawn with the real client art: stable
  // stamps its classic selection-mod sprites, lazer its tinted shield badges.
  // Both stacks stay up for the whole play: stable's early fade-out belongs to
  // a client without a seek bar, and here it just hid the mods from anyone who
  // seeked.
  private renderModIcons(layout: Layout, rightX: number, topY: number) {
    const mods = this.modAcronyms.filter((mod) => mod && mod !== "CL");
    if (mods.length === 0) return;

    const isLazer = this.ruleset.accuracyMode === "lazer";
    const alpha = isLazer ? 0.94 : 1;
    const hudScale = this.getHudScale(layout);
    if (isLazer) this.renderLazerModBadges(mods, rightX, topY, hudScale, alpha);
    else this.renderStableModBadges(mods, rightX, topY, hudScale, alpha);
  }

  // Stable's square icons stack right-to-left with a slight overlap, the
  // rightmost on top.
  private renderStableModBadges(mods: string[], rightX: number, topY: number, hudScale: number, alpha: number) {
    const iconHeight = 42 * hudScale;
    const advance = iconHeight * 0.66;
    const centerY = topY + iconHeight / 2;
    const placed: { acronym: string; centerX: number }[] = [];
    let centerX = rightX - iconHeight / 2;
    for (let index = mods.length - 1; index >= 0; index--) {
      placed.push({ acronym: mods[index], centerX });
      centerX -= advance;
    }
    // Draw left-to-right so the overlap keeps the newer icon on top.
    placed.reverse();
    for (const icon of placed) {
      const asset = getStableModIconAsset(icon.acronym);
      if (asset) {
        const width = this.getAssetWidthForHeight(asset, iconHeight, iconHeight);
        this.drawSkinImage(asset, icon.centerX, centerY, width, iconHeight, 0.5, 0.5, alpha);
      } else {
        this.drawFallbackModPill(icon.acronym, icon.centerX, centerY, hudScale, alpha);
      }
    }
  }

  private renderLazerModBadges(mods: string[], rightX: number, topY: number, hudScale: number, alpha: number) {
    const badgeHeight = 26 * hudScale;
    const badgeWidth = badgeHeight * LAZER_MOD_BADGE_ASPECT;
    const gap = 5 * hudScale;
    const inset = 1 * hudScale;
    const centerY = topY + badgeHeight / 2;
    let x = rightX;
    for (let index = mods.length - 1; index >= 0; index--) {
      const acronym = mods[index];
      x -= badgeWidth;
      const centerX = x + badgeWidth / 2;
      const color = MOD_BADGE_TYPE_COLORS[acronym] ?? "#ff6666";
      const glyphColor = darkenModBadgeColor(color);
      this.drawSkinImage(LAZER_MOD_BADGE_SHAPE_ASSET, centerX, centerY, badgeWidth, badgeHeight, 0.5, 0.5, alpha, hexToNumber(color));
      const glyphFile = MOD_BADGE_FILE_NAMES[acronym];
      if (glyphFile) {
        this.drawSkinImage(getLazerModGlyphAsset(glyphFile), centerX, centerY, badgeWidth - 2 * inset, badgeHeight - 2 * inset, 0.5, 0.5, alpha, hexToNumber(glyphColor));
      } else {
        this.addText(acronym, centerX, centerY, {
          fontSize: 12 * hudScale,
          fill: glyphColor,
          alpha,
          fontWeight: "700",
          anchorX: 0.5,
          anchorY: 0.5,
        });
      }
      x -= gap;
    }
  }

  // For stable mods with no extracted sprite; keeps unknown acronyms visible.
  private drawFallbackModPill(acronym: string, centerX: number, centerY: number, hudScale: number, alpha: number) {
    const fontSize = 11 * hudScale;
    const height = 20 * hudScale;
    const width = this.measureTextWidth(acronym, fontSize, "700") + 14 * hudScale;
    this.roundRect(centerX - width / 2, centerY - height / 2, width, height, 5 * hudScale, MOD_BADGE_TYPE_COLORS[acronym] ?? "#9aa0b0", alpha);
    this.addText(acronym, centerX, centerY, {
      fontSize,
      fill: "#141414",
      alpha: Math.min(1, alpha + 0.05),
      fontWeight: "700",
      anchorX: 0.5,
      anchorY: 0.5,
    });
  }

  // The ingame leaderboard, stable-style: slots whose background fades out
  // to the right, name over score on the left, cyan combo bottom-right, and
  // a big ghosted rank number filling the slot. Like stable, the board
  // scrolls with the player while keeping the actual #1 pinned on top: on a
  // full board you see #1 then fight #50 first, the ranks between counting
  // down as the player climbs, overtaken slots sliding out below.
  // Overtakes fire a tapered white flare from the left edge of the player
  // slot. It is a draggable
  // overlay ("leaderboard") like the rest of the custom HUD.
  private renderLeaderboard(layout: Layout) {
    if (!this.shouldRenderCustomOverlays(layout)) return;
    this.renderSpectatorLabel(layout);
    if (this.leaderboardEntries.length === 0 || !this.scoreSimulator) return;
    if (this.ruleset.accuracyMode === "lazer") {
      this.renderLazerLeaderboard(layout);
      return;
    }

    const playerScore = this.scoreSimulator.value;
    const entries = this.leaderboardEntries;
    let rank = 0;
    while (rank < entries.length && entries[rank].score > playerScore) rank++;

    const nowWall = performance.now();
    if (this.suppressOvertakeFlash || this.leaderboardHidden) {
      this.leaderboardExplosionTimes = [];
    } else {
      this.leaderboardExplosionTimes = this.leaderboardExplosionTimes.filter((time) => nowWall - time < LEADERBOARD_EXPLOSION_DURATION_MS);
    }
    if (this.leaderboardPrevRank != null && rank < this.leaderboardPrevRank && !this.suppressOvertakeFlash) {
      if (!this.leaderboardHidden) {
        // A new pass doesn't cancel an earlier burst. Dense score clusters
        // build up the white flare visible in stable; at most 50 can pass.
        for (let passed = rank; passed < this.leaderboardPrevRank; passed++) {
          this.leaderboardExplosionTimes.push(nowWall);
        }
      }
    }
    this.leaderboardPrevRank = rank;
    this.suppressOvertakeFlash = false;
    if (this.leaderboardHidden) {
      this.leaderboardSlotYs.clear();
      this.leaderboardAnimTs = 0;
      return;
    }

    const scale = this.getOverlayScale(layout, "leaderboard");
    const slotWidth = 112 * scale;
    const slotHeight = 44 * scale;
    const gap = 2 * scale;

    interface Row {
      key: string;
      name: string;
      score: number;
      combo: number;
      kind: ReplayLeaderboardRowKind;
      rankNumber: number;
    }
    // Like stable, other rows keep their real board ranks forever (no live
    // renumbering when the player slides past), and the player is unranked
    // until they actually overtake someone; from then on they wear the rank
    // of whoever they most recently displaced.
    const merged: Row[] = entries.map((entry, index) => ({
      key: `e${index}`,
      name: entry.name,
      score: entry.score,
      combo: entry.combo,
      kind: "other" as ReplayLeaderboardRowKind,
      rankNumber: entry.rank ?? index + 1,
    }));
    merged.splice(rank, 0, {
      key: "player",
      name: this.leaderboardPlayerName,
      score: playerScore,
      combo: this.combo,
      kind: "player",
      rankNumber: rank < entries.length ? entries[rank].rank ?? rank + 1 : 0,
    });
    // The visible stack pins the actual #1 on the first slot (stable always
    // shows the top score you're chasing; if the watched player takes it,
    // the pin naturally becomes the next best) and keeps the player on the
    // bottom slot with the next targets in between, so the shown ranks count
    // down as they climb. Near the top the pin merges into the contiguous
    // list and overtaken scores fill in below.
    const maxRows = 6;
    const pinsTop = rank >= maxRows;
    const windowBase = pinsTop ? rank - (maxRows - 2) : 0;
    const rows = pinsTop
      ? [merged[0], ...merged.slice(windowBase, rank + 1)]
      : merged.slice(0, maxRows);
    const playerRowIndex = rows.findIndex((row) => row.kind === "player");
    if (playerRowIndex > 0 && rows[playerRowIndex - 1].kind === "other") {
      rows[playerRowIndex - 1].kind = "target";
    }

    const advance = slotHeight + gap;
    const totalHeight = rows.length * advance - gap;
    const frame = this.getOverlayFrame(layout, "leaderboard", slotWidth, totalHeight);
    if (!frame) {
      this.leaderboardSlotYs.clear();
      this.leaderboardAnimTs = 0;
      return;
    }

    const freshMount = this.leaderboardSlotYs.size === 0;
    const dt = this.leaderboardAnimTs > 0 ? Math.min(120, nowWall - this.leaderboardAnimTs) : 16;
    this.leaderboardAnimTs = nowWall;
    const ease = 1 - Math.exp(-dt / 90);
    const seen = new Set<string>();
    const slotFor = (index: number): number | null => {
      if (!pinsTop) return index <= maxRows ? index : null;
      if (index === 0) return 0;
      const slot = index - windowBase + 1;
      return slot >= 1 && slot <= maxRows ? slot : null;
    };
    // Rows one slot beyond the window keep animating so overtaken scores
    // slide out through the bottom (fading on the way) instead of vanishing.
    // Entering targets spawn behind the pinned slot and slide down out of
    // it; the pin and then the player draw last to stay on top of sliders.
    let pinnedDraw: { row: Row; y: number } | null = null;
    let playerDraw: { row: Row; y: number } | null = null;
    let moving = false;
    merged.forEach((row, index) => {
      const slot = slotFor(index);
      if (slot == null) return;
      const targetY = frame.y + slot * advance;
      const currentY = this.leaderboardSlotYs.get(row.key);
      const y = currentY == null
        ? (freshMount || slot === 0 || slot >= maxRows ? targetY : targetY - advance)
        : currentY + (targetY - currentY) * ease;
      this.leaderboardSlotYs.set(row.key, y);
      if (Math.abs(targetY - y) > 0.25) moving = true;
      seen.add(row.key);
      const overshoot = Math.max(frame.y - y, y + slotHeight - (frame.y + totalHeight));
      const slideAlpha = overshoot > 0 ? Math.max(0, 1 - overshoot / slotHeight) : 1;
      if (slideAlpha <= 0.02) return;
      if (row.kind === "player") {
        playerDraw = { row, y };
        return;
      }
      if (pinsTop && index === 0) {
        pinnedDraw = { row, y };
        return;
      }
      this.drawStableLeaderboardSlot(row, frame.x, y, slotWidth, slotHeight, scale, nowWall, slideAlpha);
    });
    if (pinnedDraw != null) {
      const draw = pinnedDraw as { row: Row; y: number };
      this.drawStableLeaderboardSlot(draw.row, frame.x, draw.y, slotWidth, slotHeight, scale, nowWall, 1);
    }
    if (playerDraw != null) {
      const draw = playerDraw as { row: Row; y: number };
      this.drawStableLeaderboardSlot(draw.row, frame.x, draw.y, slotWidth, slotHeight, scale, nowWall, 1);
    }
    for (const key of [...this.leaderboardSlotYs.keys()]) {
      if (!seen.has(key)) this.leaderboardSlotYs.delete(key);
    }
    if ((moving || this.leaderboardExplosionTimes.length > 0) && !this._isPlaying) this.settleStableLeaderboard();
  }

  private settleStableLeaderboard() {
    if (this.frameDriven || this.destroyed || this.stableLeaderboardSettleRaf != null) return;
    this.stableLeaderboardSettleRaf = requestAnimationFrame(() => {
      this.stableLeaderboardSettleRaf = null;
      if (this.destroyed || this._isPlaying) return;
      this.render();
    });
  }

  private getLazerLeaderboardLayoutWidth(): number {
    return this.overlaySettings.leaderboard.collapseDuringPlay ? LAZER_LEADERBOARD.compactWidth : LAZER_LEADERBOARD.width;
  }

  private isLazerLeaderboardExpanded(): boolean {
    if (!this.overlaySettings.leaderboard.collapseDuringPlay) return true;
    // Frame-driven exports are playback even though their live ticker is off.
    if (this.lazerLeaderboardFrameTime != null) return false;
    return !this._isPlaying || this.lazerLeaderboardHovered
      || this.draggingOverlay?.id === "leaderboard" || this.resizingOverlay?.id === "leaderboard" || this.pinchingOverlay?.id === "leaderboard";
  }

  private renderLazerLeaderboard(layout: Layout) {
    if (this.leaderboardHidden || !this.app) {
      this.lazerLeaderboard?.hide(this.lazerLeaderboardFrameTime ?? performance.now());
      this.suppressOvertakeFlash = true;
      return;
    }
    const scale = this.getOverlayScale(layout, "leaderboard");
    const frame = this.getOverlayBounds(layout, "leaderboard", this.getLazerLeaderboardLayoutWidth() * scale, LAZER_LEADERBOARD.height * scale);
    if (!frame) return;
    if (!this.lazerLeaderboard) {
      this.lazerLeaderboard = new LazerReplayLeaderboard((src) => peekStoryboardTexture(src) ?? Texture.EMPTY);
      this.getOverlayLayer("leaderboard").root.addChild(this.lazerLeaderboard.container);
    }
    this.lazerLeaderboard.update(this.leaderboardEntries, {
      name: this.leaderboardPlayerName,
      score: this.scoreSimulator?.value ?? 0,
      combo: this.maxComboSoFar,
      accuracy: this.getAccuracy() / 100,
      avatarUrl: this.leaderboardOptions.playerAvatarUrl,
    }, this.leaderboardOptions, { ...frame, scale, textResolution: this.dpr * scale }, this.lazerLeaderboardFrameTime ?? performance.now(), this.suppressOvertakeFlash, this.isLazerLeaderboardExpanded());
    this.overlayHitboxes.push({ id: "leaderboard", ...frame, width: this.lazerLeaderboard.width * scale });
    this.suppressOvertakeFlash = false;
  }

  // osu!-style spectator counter riding just above the scoreboard's slot,
  // with the names of the watchers who asked to be named listed under it.
  // It is not an overlay itself: it follows the leaderboard's position but
  // survives the board being Tab-hidden or removed outright, and is never
  // draggable or selectable.
  //
  // The block grows upward, so the counter keeps its place just above the
  // board however many names arrive. What it may never do is grow past the
  // top of the stage and come back down over the board, so the list only
  // spends room that is actually there: a short stage, or a board dragged
  // near the top, drops to however many lines fit and says how many it left
  // out. The room is what decides, not the name count.
  private renderSpectatorLabel(layout: Layout) {
    if (this.spectatorCount <= 0) return;
    const isLazer = this.ruleset.accuracyMode === "lazer";
    const scale = this.getOverlayScale(layout, "leaderboard");
    const height = 26 * scale;
    const width = (isLazer ? LAZER_LEADERBOARD.width : 112) * scale;
    const nameHeight = 17 * scale;
    const gap = 4 * scale;
    const names = this.spectatorNames;
    const placement = this.getOverlayPlacement("leaderboard");
    const anchored = this.getAnchoredOverlayOrigin(placement, layout);
    const positionX = placement.x === REPLAY_OVERLAY_ANCHORED_COORD
      ? anchored.x * layout.w
      : replayOverlayX(placement.x, width, placement.reference ?? this.getOverlayReference(layout), layout);
    // Spectator text stays visible even when lazer's cards cross the left edge.
    const anchorX = Math.max(0, Math.min(Math.max(0, layout.w - width), positionX));
    const boardHeight = (isLazer ? LAZER_LEADERBOARD.height : Math.min(6, this.leaderboardEntries.length + 1) * 46 - 2) * scale;
    const anchorY = this.getOverlayY(layout, "leaderboard", boardHeight, anchored.y);

    const room = Math.max(0, Math.floor((anchorY - height - gap) / nameHeight));
    const budget = Math.min(names.length, room, MAX_SPECTATOR_NAMES_DRAWN);
    // The trailing "+N more" costs a line of its own, and is worth it only
    // when at least one name is left above it: with room for a single line
    // the counter already carries the number.
    const truncated = budget < names.length;
    const drawn = truncated ? Math.max(0, budget - 1) : budget;
    const remainder = drawn > 0 && truncated ? names.length - drawn : 0;
    const lines = drawn + (remainder > 0 ? 1 : 0);

    const y = Math.max(0, anchorY - height - lines * nameHeight - gap);
    this.addText(`Spectators (${this.spectatorCount})`, anchorX + 8 * scale, y + height / 2, {
      fontSize: 15 * scale,
      fill: "#ffffff",
      alpha: 0.95,
      fontWeight: "600",
      anchorY: 0.5,
    });
    for (let i = 0; i < drawn; i++) {
      this.addText(names[i]!, anchorX + 8 * scale, y + height + (i + 0.5) * nameHeight, {
        fontSize: 13 * scale,
        fill: "#ffffff",
        alpha: 0.8,
        fontWeight: "400",
        anchorY: 0.5,
      });
    }
    if (remainder > 0) {
      this.addText(`+${remainder} more`, anchorX + 8 * scale, y + height + (drawn + 0.5) * nameHeight, {
        fontSize: 13 * scale,
        fill: "#ffffff",
        alpha: 0.55,
        fontWeight: "400",
        anchorY: 0.5,
      });
    }
  }

  private getLeaderboardSlotGradient(color: string): FillGradient {
    let gradient = this.leaderboardSlotGradients.get(color);
    if (!gradient) {
      gradient = new FillGradient({
        type: "linear",
        start: { x: 0, y: 0 },
        end: { x: 1, y: 0 },
        textureSpace: "local",
        textureSize: 128,
        colorStops: [
          { offset: 0, color: colorWithAlpha(color, 0.18) },
          { offset: 0.65, color: colorWithAlpha(color, 0.07) },
          { offset: 1, color: colorWithAlpha(color, 0) },
        ],
      });
      this.leaderboardSlotGradients.set(color, gradient);
    }
    return gradient;
  }

  private drawStableLeaderboardSlot(
    row: { name: string; score: number; combo: number; kind: ReplayLeaderboardRowKind; rankNumber: number },
    x: number,
    y: number,
    width: number,
    height: number,
    scale: number,
    nowWall: number,
    rowAlpha: number,
  ) {
    // Stable's board is a narrow text stack with a faint tint that vanishes
    // into the playfield. The large rank is a watermark behind both lines.
    const background = row.kind === "player" ? "#1f4a6e" : row.kind === "target" ? "#6e1f1f" : "#0c0c12";
    this.graphics.rect(x, y, width, height).fill({ fill: this.getLeaderboardSlotGradient(background), alpha: rowAlpha });
    if (row.rankNumber > 0) {
      this.drawStableLeaderboardNumber(String(row.rankNumber), x + width - 3 * scale, y + 8 * scale,
        25 * scale, 1, 0.02 * rowAlpha, 0xffffff, true);
    }

    const fontFamily = "Aller, Tahoma, sans-serif";
    const nameSize = 16 * scale;
    const nameWidth = this.measureTextWidth(row.name, nameSize, "400", "normal", fontFamily);
    this.addText(row.name, x + 4 * scale, y + 3 * scale, {
      fontSize: nameSize,
      fontFamily,
      fontWeight: "400",
      fill: "#ffffff",
      alpha: (row.kind === "player" ? 0.97 : 0.82) * rowAlpha,
      scaleX: Math.min(1, (width - 8 * scale) / Math.max(1, nameWidth)),
    });

    const scoreText = row.score.toLocaleString("en-US");
    const comboText = `${row.combo.toLocaleString("en-US")}x`;
    const numberHeight = 11 * scale;
    const numberWidth = this.measureStableLeaderboardNumber(scoreText, numberHeight)
      + this.measureStableLeaderboardNumber(comboText, numberHeight);
    // Only compress if an unusually long score/combo would close the gap.
    const numberScaleX = Math.min(1, (width - 15 * scale) / Math.max(1, numberWidth));
    const numberY = y + height - 7 * scale - numberHeight;
    this.drawStableLeaderboardNumber(scoreText, x + 4 * scale, numberY,
      numberHeight, numberScaleX, (row.kind === "player" ? 0.9 : 0.65) * rowAlpha, 0xffffff, false);
    this.drawStableLeaderboardNumber(comboText, x + width - 3 * scale, numberY,
      numberHeight, numberScaleX, 0.68 * rowAlpha, 0xb8dedb, true);

    if (row.kind === "player") {
      for (const time of this.leaderboardExplosionTimes) {
        const elapsed = nowWall - time;
        if (elapsed >= 0 && elapsed < LEADERBOARD_EXPLOSION_DURATION_MS) {
          this.drawLeaderboardExplosion(x, y + height / 2, width / 152, height / 40, elapsed, rowAlpha);
        }
      }
    }
  }

  private measureStableLeaderboardNumber(text: string, height: number): number {
    let width = 0;
    for (const char of text) width += (LEADERBOARD_SCORE_GLYPHS[char]?.width ?? 0) - LEADERBOARD_SCORE_GLYPH_OVERLAP;
    return (width + LEADERBOARD_SCORE_GLYPH_OVERLAP) * height / 28;
  }

  private drawStableLeaderboardNumber(
    text: string, x: number, y: number, height: number, scaleX: number, alpha: number, tint: number, alignRight: boolean,
  ) {
    const glyphs = Array.from(text, (char) => LEADERBOARD_SCORE_GLYPHS[char]);
    if (glyphs.some((asset) => !asset || this.getTexture(asset) === Texture.EMPTY)) {
      // Keep the numbers readable while the local bitmap assets load.
      this.addText(text, x, y, {
        fontFamily: "Aller, Tahoma, sans-serif", fontSize: height, fill: `#${tint.toString(16).padStart(6, "0")}`,
        alpha, scaleX, anchorX: alignRight ? 1 : 0,
      });
      return;
    }
    const unit = height / 28;
    let cursor = alignRight ? x - this.measureStableLeaderboardNumber(text, height) * scaleX : x;
    for (const asset of glyphs) {
      this.drawSkinImage(asset, cursor, y, asset.width! * unit * scaleX, asset.height! * unit, 0, 0, alpha, tint);
      cursor += (asset.width! - LEADERBOARD_SCORE_GLYPH_OVERLAP) * unit * scaleX;
    }
  }

  private drawLeaderboardExplosion(x: number, centerY: number, scaleX: number, scaleY: number, elapsed: number, alpha: number) {
    const glowProgress = Math.min(1, elapsed / LEADERBOARD_EXPLOSION_DURATION_MS);
    const glowExpansion = 1 - (1 - Math.min(1, elapsed / LEADERBOARD_GLOW_EXPAND_MS)) ** 2;
    const streakExpansion = 1 - (1 - Math.min(1, elapsed / LEADERBOARD_STREAK_EXPAND_MS)) ** 2;
    const previousPool = this.activeSkinSprites;
    this.activeSkinSprites = this.leaderboardEffectSprites;
    // The beam starts short and shoots outward at a constant thickness.
    // Both layers fade linearly, with a longer-lived, growing upright glow.
    this.drawSkinImage(
      LEADERBOARD_EXPLOSION_ASSETS[0], x, centerY,
      39 * scaleX, (105 + 31.5 * glowExpansion) * scaleY,
      0, 0.5, (1 - glowProgress) * alpha,
    );
    this.drawSkinImage(
      LEADERBOARD_EXPLOSION_ASSETS[1], x, centerY,
      (42 + 238 * streakExpansion) * scaleX, 64 * scaleY,
      0, 0.5, Math.max(0, 1 - elapsed / LEADERBOARD_STREAK_FADE_MS) * alpha,
    );
    this.activeSkinSprites = previousPool;
  }

  private drawHudNumberText(
    text: string,
    anchorX: number,
    y: number,
    fontSize: number,
    align: "right" | "center",
    alpha: number,
  ): number {
    const fontWeight = "400";
    const digitAdvance = Math.max(
      ...Array.from({ length: 10 }, (_, digit) => this.measureTextWidth(String(digit), fontSize, fontWeight)),
    );
    const chars = Array.from(text);
    const advances = chars.map((char) => (
      char >= "0" && char <= "9" ? digitAdvance : this.measureTextWidth(char, fontSize, fontWeight)
    ));
    const totalWidth = advances.reduce((sum, advance) => sum + advance, 0);
    let x = align === "right" ? anchorX - totalWidth : anchorX - totalWidth / 2;
    const shadowOffset = Math.max(1, fontSize * 0.045);
    chars.forEach((char, index) => {
      const cx = x + advances[index] / 2;
      this.addText(char, cx + shadowOffset, y + shadowOffset, {
        fontSize,
        fill: "#000000",
        alpha: alpha * 0.45,
        anchorX: 0.5,
      });
      this.addText(char, cx, y, {
        fontSize,
        fill: "#ffffff",
        alpha,
        anchorX: 0.5,
      });
      x += advances[index];
    });
    return totalWidth;
  }

  private drawProgressPie(cx: number, cy: number, radius: number) {
    const progress = this.totalDuration > 0
      ? Math.max(0, Math.min(1, this.currentTime / this.totalDuration))
      : 0;
    const strokeWidth = Math.max(1.2, radius * 0.11);
    this.circle(cx, cy, radius, "#000000", 0.28);
    this.pieWedge(cx, cy, radius, progress, "#f0f0f0", 0.64);
    this.strokeCircle(cx, cy, radius, "#f0f0f0", 0.92, strokeWidth);
    this.circle(cx, cy, Math.max(1.6, radius * 0.16), "#f0f0f0", 0.92);
  }

  // The hit error bar's window colours, which the offset overlays share.
  private hitErrorColors() {
    return this.ruleset.accuracyMode === "lazer"
      ? { inner: "#66ccff", mid: "#b3d944", outer: "#ffcc22" }
      : { inner: "#46b8e8", mid: "#85cc26", outer: "#e8a733" };
  }

  private hitErrorColorFor(offset: number): string {
    const colors = this.hitErrorColors();
    const abs = Math.abs(offset);
    if (abs <= this.hitWindows.great) return colors.inner;
    if (abs <= this.hitWindows.ok) return colors.mid;
    return colors.outer;
  }

  // The hit error ("early/late") meter, styled after each client's bottom
  // bar: colored bands sized by the real hit windows (blue = 300, green =
  // 100, orange = 50 in stable's default palette), fading judgement ticks,
  // and a rolling-average marker.
  private renderHitErrorBar(layout: Layout) {
    const placement = this.overlaySettings.hitError;
    if (!placement.enabled) return;
    const { h, playfieldX, playfieldWidth, judgmentY } = layout;
    const range = this.hitWindows.meh;
    if (!(range > 0)) return;

    const reference = placement.reference ?? this.getOverlayReference(layout);
    const layoutScale = replayOverlayLayoutScale(reference, layout);
    const hudScale = Math.min(reference.hudScale, 1.3 * (reference.spacingScale ?? 1)) * layoutScale;
    const spacing = (reference.spacingScale ?? 1) * layoutScale;
    const scale = hudScale * placement.scale;
    const receptorBottom = this.skinSettings.style === "circles" || this.skinSettings.style === "arrows"
      ? judgmentY
      : judgmentY + layout.receptorHeight + 2;
    const anchorBarY = Math.min(h - 12 * spacing, receptorBottom > h - 44 * spacing ? receptorBottom + 14 * spacing : h - 26 * spacing);
    const halfWidth = Math.min(layout.w * 0.48, Math.min(playfieldWidth * 0.45, 170 * hudScale) * placement.scale);
    // Tall enough for the center marker, the ticks and whichever average
    // marker the ruleset draws outside the bands.
    const boxHeight = 22 * scale + 6 * spacing;
    const anchor = { x: playfieldX + playfieldWidth / 2 - halfWidth, y: anchorBarY - boxHeight / 2 };
    // Narrow and portrait stages keep the fixed bar: they render none of the
    // draggable overlays, so there is nothing there to drag it with.
    const frame = this.shouldRenderCustomOverlays(layout)
      ? this.getOverlayFrame(layout, "hitError", halfWidth * 2, boxHeight, anchor)
      : { x: anchor.x, y: anchor.y, width: halfWidth * 2, height: boxHeight };
    if (!frame) return;
    const centerX = frame.x + halfWidth;
    const barY = frame.y + boxHeight / 2;
    const pxPerMs = halfWidth / range;
    const isLazer = this.ruleset.accuracyMode === "lazer";

    const colors = this.hitErrorColors();
    const bandHeight = (isLazer ? 6 : 5) * scale;
    const bandRadius = isLazer ? bandHeight / 2 : 0;
    const tickColorFor = (offset: number) => this.hitErrorColorFor(offset);
    // "Hits only" drops the colored windows, which are the bar's backdrop
    // rather than its data. The box keeps its size either way, so switching
    // styles never moves a placed overlay.
    const bandsHidden = normalizeReplayHitErrorStyle(placement.style) === "ticks";
    if (!bandsHidden) {
      const drawBand = (halfMs: number, color: string, alpha: number) => {
        const half = Math.min(halfWidth, halfMs * pxPerMs);
        if (half <= 0) return;
        this.roundRect(centerX - half, barY - bandHeight / 2, half * 2, bandHeight, bandRadius, color, alpha);
      };
      drawBand(this.hitWindows.meh, colors.outer, 0.8);
      drawBand(this.hitWindows.ok, colors.mid, 0.85);
      drawBand(this.hitWindows.great, colors.inner, 0.9);
    }

    // Center marker.
    this.fillRect(centerX - 1, barY - 9 * scale, 2, 18 * scale, "#ffffff", isLazer ? 0.65 : 0.9);

    const tickHeight = 14 * scale;
    this.recentHitOffsets.forEach((offset, index) => {
      const normalized = Math.max(-1, Math.min(1, offset / range));
      const x = centerX + normalized * halfWidth;
      // Ticks decay continuously with age like the clients fade theirs,
      // instead of stepping every tick one slot dimmer per new hit; the
      // extra ramp over the oldest few keeps window eviction from popping.
      const age = this.currentTime - this.recentHitTimes[index];
      const timeFade = Math.max(0, 1 - age / 4000);
      const evictionFade = Math.min(1, (index + 1) / 6);
      const alpha = 0.1 + 0.76 * timeFade * evictionFade;
      // Without the bands behind them the ticks are the only thing left that
      // can say which window a hit landed in, so they take that colour.
      const color = bandsHidden ? tickColorFor(offset) : "#ffffff";
      this.roundRect(x - 1, barY - tickHeight / 2, 2, tickHeight, isLazer ? 1 : 0, color, alpha);
    });
    const last = this.recentHitOffsets[this.recentHitOffsets.length - 1];
    if (last != null) {
      const normalized = Math.max(-1, Math.min(1, last / range));
      this.roundRect(centerX + normalized * halfWidth - 1.5, barY - tickHeight / 2, 3, tickHeight, isLazer ? 1.5 : 0, tickColorFor(last), 0.95);
    }

    // Rolling-average marker: stable points a triangle down from above the
    // bar; lazer floats a dot under it. Both clients glide it toward each
    // new average (lazer eases its arrow over 400ms), so damp the displayed
    // position instead of snapping per hit.
    if (this.recentHitOffsets.length > 0) {
      const mean = this.urSum / this.recentHitOffsets.length;
      const nowWall = performance.now();
      const dt = nowWall - this.hitErrorAvgTs;
      this.hitErrorAvgTs = nowWall;
      if (this.hitErrorAvgDisplayed == null || dt > 500) {
        this.hitErrorAvgDisplayed = mean;
      } else {
        this.hitErrorAvgDisplayed += (mean - this.hitErrorAvgDisplayed) * (1 - Math.exp(-dt / 90));
      }
      const avgX = centerX + Math.max(-1, Math.min(1, this.hitErrorAvgDisplayed / range)) * halfWidth;
      if (isLazer) {
        this.circle(avgX, barY + bandHeight / 2 + 5 * scale, 2.6 * scale, "#ffffff", 0.95);
      } else {
        const size = 8 * scale;
        const tipY = barY - bandHeight / 2 - 2;
        this.graphics
          .poly([avgX, tipY, avgX - size / 2, tipY - size, avgX + size / 2, tipY - size])
          .fill({ color: 0xffffff, alpha: 0.92 });
      }
    }
  }

  private renderCombo(layout: Layout) {
    // skin.ini pushed the counter off the bottom of the stage for this
    // keymode, which is how a skin says "no combo counter": the game draws
    // none there, so neither does the stage.
    if (this.skinProfile.comboHidden) return;
    const animation = this.getComboAnimationState();
    const breakAnimation = this.getComboBreakAnimationState();
    if (!animation && !breakAnimation) return;

    const { h, playfieldX, playfieldWidth } = layout;
    const playfieldCenterX = playfieldX + playfieldWidth / 2;
    const comboY = this.getStagePositionY(this.stagePosition("comboPosition"), layout);
    const comboFont = getReplayComboFontStyle(this.skinSettings.comboFontSet);
    const fontSize = Math.max(22, h * 0.05);
    const drawCombo = (state: { value: number; scaleX: number; scaleY: number; alpha: number; color: string; tint: number }) => {
      const text = String(state.value);
      if (this.skinSettings.comboFontSet === DEFAULT_REPLAY_COMBO_FONT_SET && this.renderComboImages(text, playfieldCenterX, comboY, layout, state)) return;
      this.renderTabularComboText(text, playfieldCenterX, comboY, fontSize, comboFont, state);
    };

    if (animation) {
      const holdColor = this.skinProfile.comboHoldColor;
      if (holdColor && this.ruleset.accuracyMode !== "lazer" && this.isAnyHoldHeld()) animation.tint = hexToNumber(holdColor);
      drawCombo(animation);
    }
    if (breakAnimation) drawCombo(breakAnimation);
  }

  private isAnyHoldHeld(): boolean {
    const { holds, holdStarts } = this.getHitLightingTimes();
    return holds.some((list, col) => {
      const last = list[this.upperBound(holdStarts[col], this.currentTime) - 1];
      return last != null && last.end > this.currentTime;
    });
  }

  private renderTabularComboText(
    text: string,
    centerX: number,
    centerY: number,
    fontSize: number,
    comboFont: ReplayComboFontStyle,
    animation: { scaleX: number; scaleY: number; alpha: number; color: string },
  ) {
    const fontWeight = comboFont.weight;
    const fontStyle = comboFont.style;
    const fontFamily = comboFont.family;
    const digitAdvance = Math.max(
      ...Array.from({ length: 10 }, (_, digit) => (
        this.measureTextWidth(String(digit), fontSize, fontWeight, fontStyle, fontFamily)
      )),
    );
    const charAdvances = Array.from(text).map((char) => (
      char >= "0" && char <= "9"
        ? digitAdvance
        : Math.max(digitAdvance, this.measureTextWidth(char, fontSize, fontWeight, fontStyle, fontFamily))
    ));
    const totalWidth = charAdvances.reduce((sum, width) => sum + width, 0);
    let x = centerX - totalWidth / 2;

    Array.from(text).forEach((char, index) => {
      const advance = charAdvances[index];
      this.addComboText(char, x + advance / 2, centerY, {
        fontSize,
        fill: animation.color,
        alpha: animation.alpha * 0.85,
        fontFamily,
        fontWeight,
        fontStyle,
        anchorX: 0.5,
        anchorY: 0.5,
        scaleX: animation.scaleX,
        scaleY: animation.scaleY,
      });
      x += advance;
    });
  }

  // Pooled exactly like addText. This used to allocate a Text per digit per
  // frame and destroy it on the next one, so a visible combo counter cost a
  // glyph rasterisation plus a GPU texture upload and delete for every digit
  // of every frame - the single most expensive thing in the frame, and the
  // reason fps tracked the combo's digit count instead of the note density.
  private addComboText(
    text: string,
    x: number,
    y: number,
    options: {
      fontSize: number;
      fill: string;
      alpha: number;
      fontFamily: string;
      fontWeight: ReplayComboFontStyle["weight"];
      fontStyle?: "normal" | "italic";
      anchorX: number;
      anchorY: number;
      scaleX: number;
      scaleY: number;
    },
  ) {
    let label = this.comboTextPool[this.comboTextPoolCursor] as
      | (Text & { __sig?: string; __ax?: number; __ay?: number })
      | undefined;
    if (!label) {
      label = new Text({
        text: "",
        style: { fontFamily: options.fontFamily },
      }) as Text & { __sig?: string; __ax?: number; __ay?: number };
      this.comboTextPool.push(label);
      this.comboTextLayer.addChild(label);
    }

    this.comboTextPoolCursor++;
    if (!label.visible) label.visible = true;

    const fontStyle = options.fontStyle ?? "normal";
    const sig = `${this.textFontRevision}|${options.fontSize}|${options.fontFamily}|${options.fontWeight}|${fontStyle}|${options.fill}`;
    if (label.__sig !== sig) {
      label.style.fontFamily = options.fontFamily;
      label.style.fontSize = options.fontSize;
      label.style.fontWeight = options.fontWeight;
      label.style.fontStyle = fontStyle;
      label.style.fill = options.fill;
      label.__sig = sig;
    }
    if (label.text !== text) label.text = text;

    if (label.x !== x) label.x = x;
    if (label.y !== y) label.y = y;
    if (label.alpha !== options.alpha) label.alpha = options.alpha;
    if (label.scale.x !== options.scaleX || label.scale.y !== options.scaleY) {
      label.scale.set(options.scaleX, options.scaleY);
    }
    if (label.__ax !== options.anchorX || label.__ay !== options.anchorY) {
      label.anchor.set(options.anchorX, options.anchorY);
      label.__ax = options.anchorX;
      label.__ay = options.anchorY;
    }
  }

  private getComboAnimationState(): { value: number; scaleX: number; scaleY: number; alpha: number; color: string; tint: number } | null {
    if (this.combo <= 0) return null;
    let scaleX = 1;
    let scaleY = 1;
    let alpha = 1;
    if (this.comboAnimationKind === "hit") {
      const elapsed = this.currentTime - this.comboAnimationTime;
      if (elapsed >= 0 && elapsed < REPLAY_COMBO_POP_DURATION_MS) {
        const progress = Math.max(0, Math.min(1, elapsed / REPLAY_COMBO_POP_DURATION_MS));
        const eased = easeOutQuad(progress);
        scaleY = REPLAY_COMBO_POP_SCALE_Y - (REPLAY_COMBO_POP_SCALE_Y - 1) * eased;
        alpha = this.comboAnimationValue <= 1
          ? Math.min(1, elapsed / REPLAY_COMBO_FADE_IN_DURATION_MS)
          : 1;
      }
    }

    return {
      value: this.combo,
      scaleX,
      scaleY,
      alpha,
      color: "#ffffff",
      tint: 0xffffff,
    };
  }

  private getComboBreakAnimationState(): { value: number; scaleX: number; scaleY: number; alpha: number; color: string; tint: number } | null {
    if (this.comboAnimationKind !== "break") return null;
    const elapsed = this.currentTime - this.comboAnimationTime;
    if (elapsed < 0 || elapsed > REPLAY_COMBO_BREAK_DURATION_MS || this.comboAnimationValue <= 0) return null;
    const progress = Math.max(0, Math.min(1, elapsed / REPLAY_COMBO_BREAK_DURATION_MS));
    const scale = 1 + (REPLAY_COMBO_BREAK_SCALE - 1) * progress;
    return {
      value: this.comboAnimationValue,
      scaleX: scale,
      scaleY: scale,
      alpha: 0.8 * (1 - progress),
      color: "#ff5555",
      tint: 0xff5555,
    };
  }

  private getCurrentKeyState(): number {
    const t = this.currentTime;
    const f = this.frames;
    if (f.length === 0) return 0;
    let cursor = this.keyStateCursor;
    if (cursor >= f.length) cursor = f.length - 1;
    while (cursor + 1 < f.length && f[cursor + 1].time <= t) cursor++;
    while (cursor > 0 && f[cursor].time > t) cursor--;
    this.keyStateCursor = cursor;
    return f[cursor].keyState;
  }

  private getHealthAtTime(time: number): number {
    const frames = this.lifeBarFrames;
    if (frames.length === 0) return 1;
    if (time <= frames[0].time) return frames[0].health;

    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (frames[mid].time <= time) lo = mid;
      else hi = mid - 1;
    }

    const current = frames[lo];
    const next = frames[lo + 1];
    if (!next || next.time <= current.time) return current.health;

    const t = (time - current.time) / (next.time - current.time);
    return current.health + (next.health - current.health) * Math.max(0, Math.min(1, t));
  }

  private buildFallbackLifeBarFrames(events: ReplayJudgementEvent[]): ReplayLifeBarFrame[] {
    const frames: ReplayLifeBarFrame[] = [{ time: 0, health: 1 }];
    let health = 1;

    const deltas: Partial<Record<Judgment, number>> = {
      1: 0.010,
      2: 0.008,
      3: 0.004,
      4: 0,
      5: -0.016,
      6: -0.055,
    };

    for (const event of events) {
      if (event.judgment == null || event.judgment === 0) continue;
      health = Math.max(0, Math.min(1, health + (deltas[event.judgment] ?? 0)));
      frames.push({ time: event.time, health });
    }

    return frames;
  }

  private isColumnEffectivelyHeldAtTime(column: number, time: number, graceMs = HOLD_VISUAL_GRACE_MS): boolean {
    if (column < 0 || column >= this.keyCount) return false;
    const segments = this.segments[column];
    const startIndex = this.binarySearchSegmentEndIndex(segments, time - graceMs);
    for (let i = startIndex; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.start > time + graceMs) break;
      if (seg.start - graceMs <= time && seg.end + graceMs > time) return true;
    }
    return false;
  }

  // The chart time up to which a hold's body has been consumed at the judgment
  // line. Returns null while the hold is attached (head hit and the column is
  // still held with the tail pending) or the head outcome is pending. A missed
  // head consumes nothing, so the cut stays at the head; the caller renders the
  // remainder from the cut edge to the tail scrolling past the line.
  private getHoldConsumedCutTime(note: ManiaNote, noteState: ReplayNoteState, column: number): number | null {
    if (noteState.headTime > this.currentTime) return null;
    if (noteState.headJudgment === 6) return note.time;

    const tailTime = noteState.tailTime ?? note.endTime;
    if (tailTime <= this.currentTime) {
      // Tail already judged: a non-miss tail consumed the note whole (the
      // client despawns it at the judgement even on an early release inside
      // the window), as did holding through the judgement (too-long-hold
      // miss). Otherwise consumption stopped at the last release.
      if (noteState.tailJudgment !== 6) return note.endTime;
      if (this.isColumnEffectivelyHeldAtTime(column, tailTime, 0)) return note.endTime;
      return this.clampHoldCutTime(this.getLastReleaseAtOrBefore(column, tailTime), note);
    }

    if (this.isColumnEffectivelyHeldAtTime(column, this.currentTime)) return null;
    return this.clampHoldCutTime(this.getLastReleaseAtOrBefore(column, this.currentTime), note);
  }

  private clampHoldCutTime(releaseTime: number | null, note: ManiaNote): number {
    return Math.max(note.time, Math.min(releaseTime ?? note.time, note.endTime));
  }

  private getLastReleaseAtOrBefore(column: number, time: number): number | null {
    const segments = this.segments[column];
    const index = this.binarySearchSegmentEndIndex(segments, time);
    if (index < segments.length && segments[index].end <= time) return segments[index].end;
    return index > 0 ? segments[index - 1].end : null;
  }

  private binarySearchNoteIndex(targetTime: number): number {
    let lo = 0;
    let hi = this.notes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.notes[mid].time < targetTime) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private binarySearchSegmentEndIndex(segments: ReplaySegment[], targetTime: number): number {
    let lo = 0;
    let hi = segments.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].end < targetTime) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private lowerBound(values: number[], target: number): number {
    let lo = 0;
    let hi = values.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private upperBound(values: number[], target: number): number {
    let lo = 0;
    let hi = values.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private getStagePositionY(position: number, layout: Layout): number {
    return layout.h * (this.skinSettings.upscroll ? position : MANIA_REFERENCE_HEIGHT - position) / MANIA_REFERENCE_HEIGHT;
  }

  private getVisualCenterY(anchorY: number, halfSize: number): number {
    return this.skinSettings.upscroll ? anchorY + halfSize : anchorY - halfSize;
  }

  private getHoldBodyRange(headCutoffY: number, tailEndY: number, tailTrimDelta: number): { top: number; bottom: number } | null {
    const tailY = tailEndY + (this.skinSettings.upscroll ? -tailTrimDelta : tailTrimDelta);
    if (this.skinSettings.upscroll) {
      return tailY > headCutoffY ? { top: headCutoffY, bottom: tailY } : null;
    }
    return tailY < headCutoffY ? { top: tailY, bottom: headCutoffY } : null;
  }

  private getHudScale(layout: Layout): number {
    // The inline stage is fullscreen-sized now, so the HUD scales with the
    // stage everywhere, not just in true fullscreen. Small canvases clamp to
    // 1 via layoutScale.
    return Math.min(1.45, Math.max(1, layout.layoutScale * 0.85));
  }

  private getJudgementAspectScale(asset: ReplaySkinImageAsset): number {
    const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    const declaredWidth = asset.width && asset.width > 0 ? asset.width / scale : 0;
    const declaredHeight = asset.height && asset.height > 0 ? asset.height / scale : 0;
    const texture = this.getTexture(asset);
    const width = declaredWidth > 0 ? declaredWidth : texture.width / scale;
    const height = declaredHeight > 0 ? declaredHeight : texture.height / scale;
    if (!(width > 0) || !(height > 0)) return 1;
    const aspect = width / height;
    if (aspect <= REPLAY_JUDGEMENT_REFERENCE_ASPECT) return 1;
    return REPLAY_JUDGEMENT_REFERENCE_ASPECT / aspect;
  }

  // True while the judgements on screen are the imported skin's own art: the
  // "skin" set is selected and this keymode actually has art for it.
  private usingSkinJudgements(): boolean {
    return getReplayJudgementSetAssets(this.skinSettings.judgementSet) == null
      && Object.values(this.skinJudgements).some(Boolean);
  }

  private getJudgementDrawSize(asset: ReplaySkinImageAsset, layout: Layout, scale: number): { width: number; height: number } {
    const native = this.usingSkinJudgements() ? this.getStageAssetNativeSize(asset) : null;
    if (native) {
      // Imported judgement art draws at its native size in the game's
      // 768-space, the rule every other piece of skin art follows. The
      // fraction-of-canvas sizing below belongs to the built-in sets, which
      // are authored for it; putting skin art through it drew it about 1.6x
      // too big. Only absurdly wide art is reined in, at the stage's width.
      const unit = (480 / 768) * layout.layoutScale * scale;
      const width = native.width * unit;
      const maxWidth = layout.playfieldWidth * 0.9;
      const fit = width > maxWidth ? maxWidth / width : 1;
      return { width: Math.max(1, width * fit), height: Math.max(1, native.height * unit * fit) };
    }
    const rawHeight = this.getHudAssetHeight(asset, layout.h * REPLAY_JUDGEMENT_ASSET_HEIGHT_RATIO, layout);
    const clampedHeight = Math.min(layout.h * 0.085, Math.max(layout.h * 0.04, rawHeight));
    const height = clampedHeight * scale * this.getJudgementAspectScale(asset);
    return { width: this.getAssetWidthForHeight(asset, height, height * 2), height };
  }

  private getJudgementAsset(judgment: Judgment): ReplaySkinImageAsset | undefined {
    // The "skin" set means the imported skin's own art, which lives per
    // keymode. A skin without art for this keymode (4K-only skin on a 7K
    // chart) must fall back to the default built-in set instead of erasing
    // judgements entirely. What an imported skin does not ship is the game's
    // default, as in game.
    const skinAssets = this.skinJudgements;
    const assets = getReplayJudgementSetAssets(this.skinSettings.judgementSet)
      ?? (this.usingSkinJudgements() ? skinAssets : getReplayJudgementSetAssets(DEFAULT_REPLAY_JUDGEMENT_SET))
      ?? skinAssets;
    switch (judgment) {
      case 1:
        return assets.hit300g;
      case 2:
        return assets.hit300;
      case 3:
        return assets.hit200;
      case 4:
        return assets.hit100;
      case 5:
        return assets.hit50;
      case 6:
        return assets.hit0;
      default:
        return undefined;
    }
  }

  private renderHoldSkinImages(
    layout: Layout,
    col: number,
    assets: ReplaySkinColumnAssets | undefined,
    colX: number,
    colWidth: number,
    top: number,
    bottom: number,
    headEndY: number,
    tailEndY: number,
    bodyAlpha: number,
    headAlpha: number,
    fadeHeight: number,
    noteTime: number,
    visibilityLayout?: Layout,
  ): boolean {
    if (!assets?.lnHead && !assets?.lnBody && !assets?.lnTail) return false;

    const bodyAsset = assets.lnBody;
    const headAsset = this.noteAnimationFrame(assets.lnHead ?? assets.tap, noteTime);
    // A skin with no tail image gets the head art there, flipped like a tail
    // (lazer's LegacyHoldNoteTailPiece: tail, else head, else note; stable
    // draws the same).
    const tailAsset = this.noteAnimationFrame(assets.lnTail ?? assets.lnHead ?? assets.tap, noteTime);
    const headHeight = headAsset ? this.getNoteAssetHeight(headAsset, colWidth, layout, layout.noteHeight) : layout.noteHeight;
    // A cap that draws nothing occupies no box. Skins routinely point the tail
    // at a blank placeholder (a 1x1 or 5x4 transparent png, or the default
    // mania-note#T they never authored) because the body image already ends in
    // its own rounded cap. Sizing a box off that placeholder's aspect invents a
    // lane-width-tall cap out of one transparent pixel, and since the body's
    // cascade starts at the box's far edge, the hold grows by that much and
    // eats the gap to the next note. Zero here: the body then runs to the end
    // line exactly, as in game.
    const tailArtTop = tailAsset ? this.lnTailArtTop(tailAsset) : null;
    const tailHeight = tailAsset && tailArtTop !== null
      ? this.getNoteAssetHeight(tailAsset, colWidth, layout, layout.noteHeight)
      : 0;
    // Stable runs the body to the MIDDLE of the head cap, not to its far
    // edge (the shared rule in longNoteGeometry). Cap art is widest at its
    // centre, so a body carried past that pokes out around a round note as a
    // nub of body colour below it. The tail end is the opposite: the cascade
    // counts from the box's far edge, because that is the origin a Percy body
    // authors its transparent lead-in against. No tail trim on this path - the
    // "cut LN tail" delta would slide that lead-in down the hold and open a
    // band of backdrop under the cap, so it stays with the built-in styles.
    const tailBoxTop = this.skinSettings.upscroll ? tailEndY : tailEndY - tailHeight;
    const bodyHeadY = this.skinSettings.upscroll ? headEndY + headHeight / 2 : headEndY - headHeight / 2;
    let bodyTailY = this.skinSettings.upscroll ? tailBoxTop + tailHeight : tailBoxTop;
    // lazer runs the body half a tail note past the end line, blank cap or
    // not (lazer falls back to the head art when there is no tail), and draws
    // the cap over it. Both sit in DrawableHoldNote's masking container, which
    // ends at the head's centre, so the cap is cut there below.
    const lazerBodies = this.skinProfile.lazerBodies;
    if (lazerBodies) {
      const lazerTailHeight = tailAsset ? this.getNoteAssetHeight(tailAsset, colWidth, layout, layout.noteHeight) : headHeight;
      bodyTailY = this.skinSettings.upscroll ? tailEndY + lazerTailHeight / 2 : tailEndY - lazerTailHeight / 2;
    }
    // Directional, NOT min/max: the body runs from the tail end toward the
    // head and is spent once the tail reaches the head's centre, which every
    // hold played through does in its last half-cap at the receptor. Taking
    // the absolute span flipped it there and drew the remainder on the far
    // side of the centre - under a round cap that reads as two dark corners
    // poking out below the head, growing until the tail lands. The built-in
    // styles already stop instead of flipping (getHoldBodyRange returns null).
    const bodyTop = this.skinSettings.upscroll ? bodyHeadY : bodyTailY;
    const bodyBottom = this.skinSettings.upscroll ? bodyTailY : bodyHeadY;
    // Where the body stops being DRAWN is a separate question from where its
    // cascade starts: it stops at the cap's centre, stable's rule, so the join
    // hides under the widest part of the art and a hollow cap (ArrowMania's
    // roof is two thin strokes) has nothing showing through its middle. Art
    // that sits shy of the centre gets a pixel more so it cannot leave a seam.
    // A blank cap has no box (tailHeight 0) and so nothing to clip against.
    let clipTop = bodyTop;
    let clipBottom = bodyBottom;
    if (tailHeight > 0 && !lazerBodies) {
      const centreY = tailBoxTop + tailHeight / 2;
      let capEdgeY = centreY;
      // Downscroll draws the cap flipped, so the texture's top edge is the one
      // facing the body in both directions.
      if (typeof tailArtTop === "number") {
        const artEdgeY = tailBoxTop + (this.skinSettings.upscroll ? tailArtTop : 1 - tailArtTop) * tailHeight;
        capEdgeY = this.skinSettings.upscroll ? Math.max(centreY, artEdgeY + 1) : Math.min(centreY, artEdgeY - 1);
      }
      if (this.skinSettings.upscroll) clipBottom = Math.min(clipBottom, capEdgeY);
      else clipTop = Math.max(clipTop, capEdgeY);
    }

    if (bodyAsset && clipBottom > clipTop) {
      const baseAlpha = bodyAlpha * this.topFadeAlpha(Math.max(0, Math.min(bodyBottom, fadeHeight)), fadeHeight, 0.55);
      const bodyStyle = this.skinProfile.noteBodyStyles[col] ?? 1;
      for (const full of this.lnBodyTiles(bodyAsset, colWidth, bodyTop, bodyBottom, bodyStyle, layout.layoutScale, lazerBodies)) {
        const tile = clipLnBodyTile(full, clipTop, clipBottom);
        if (!tile) continue;
        const tileHeight = tile.bottom - tile.top;
        if (tileHeight <= 0) continue;
        const fracSpan = tile.fracBottom - tile.fracTop;
        this.forEachVisibilitySegment(tile.top, tile.bottom, visibilityLayout, (segmentTop, segmentBottom, visibilityAlpha) => {
          // A tail-anchored tile runs its source upward on upscroll, so the
          // segment's slice of it is measured from the tile's other end.
          const nearOffset = tile.flipY ? tile.bottom - segmentBottom : segmentTop - tile.top;
          const farOffset = tile.flipY ? tile.bottom - segmentTop : segmentBottom - tile.top;
          this.drawSkinImageVerticalStrip(
            bodyAsset,
            colX + colWidth / 2,
            segmentTop,
            colWidth,
            segmentBottom - segmentTop,
            tile.fracTop + fracSpan * (nearOffset / tileHeight),
            tile.fracTop + fracSpan * (farOffset / tileHeight),
            baseAlpha * visibilityAlpha,
            tile.flipY,
          );
        });
      }
    } else if (clipBottom > clipTop) {
      // Span-checked here too: a spent body is no body, and the flat fallback
      // used to be handed a negative height for those frames.
      this.barLnBodyWithTopFade(colX + 3, clipTop, colWidth - 6, clipBottom - clipTop, this.skinSettings.lnBodyColor, bodyAlpha, fadeHeight, 0.55, visibilityLayout);
    }

    if (tailAsset && tailHeight > 0) {
      const tailTop = tailBoxTop;
      const alpha = bodyAlpha
        * this.topFadeAlpha(Math.max(0, Math.min(tailTop + tailHeight, fadeHeight)), fadeHeight, 0.55)
        * this.getHiddenAlphaForVerticalSpan(tailTop, tailTop + tailHeight, visibilityLayout);
      // lazer's mask: on a hold shorter than half a head, or one held down to
      // its last half-head, the cap would otherwise show below the head.
      let visibleTop = tailTop;
      let visibleBottom = tailTop + tailHeight;
      if (lazerBodies) {
        if (this.skinSettings.upscroll) visibleTop = Math.max(visibleTop, bodyHeadY);
        else visibleBottom = Math.min(visibleBottom, bodyHeadY);
      }
      if (visibleBottom > visibleTop) {
        // Stable flips the tail texture vertically on downscroll (lazer's
        // LegacyHoldNoteTailPiece inverts the scroll direction), so tail art
        // is authored upside down; mirror it back. Mirrored, the screen band's
        // fractions run from the texture's bottom.
        const flipY = !this.skinSettings.upscroll;
        const near = (visibleTop - tailTop) / tailHeight;
        const far = (visibleBottom - tailTop) / tailHeight;
        this.drawSkinImageVerticalStrip(
          tailAsset,
          colX + colWidth / 2,
          visibleTop,
          colWidth,
          visibleBottom - visibleTop,
          flipY ? 1 - far : near,
          flipY ? 1 - near : far,
          alpha,
          flipY,
        );
      }
    }

    if (headAsset) {
      const headTop = this.skinSettings.upscroll ? headEndY : headEndY - headHeight;
      const alpha = headAlpha
        * this.topFadeAlpha(Math.max(0, Math.min(headTop + headHeight, fadeHeight)), fadeHeight, 0.55)
        * (visibilityLayout ? this.getHiddenAlphaAtNoteEdge(headTop, headTop + headHeight, visibilityLayout) : 1);
      this.drawSkinImage(headAsset, colX + colWidth / 2, headTop, colWidth, headHeight, 0.5, 0, alpha);
    }

    if (!bodyAsset && !headAsset && !tailAsset && bottom > top) return false;
    return true;
  }

  // The tail cap's art top as a fraction of its texture height, starting the
  // read on first use. "pending" until it lands, so the opening frames stop
  // the body at the cap's centre rather than stalling the loop on a decode;
  // null once a finished scan proved the cap fully transparent.
  private lnTailArtTop(asset: ReplaySkinImageAsset): number | null | "pending" {
    readLnTailArtTop(asset.src);
    const value = lnTailArtTopCache.get(asset.src);
    // Not ?? - a cached null means "scanned, blank" and must pass through.
    return value === undefined ? "pending" : value;
  }

  // Stable's default NoteBodyStyle cascades the LN body instead of stretching
  // it: the art runs at the lane's width from the tail end toward the head
  // and repeats when the hold outruns it. Percy bodies live or die by this -
  // one 4000px tall strip whose rounded cap sits behind a transparent
  // lead-in, so the hold shows a cap and reads shorter than it is. Stretched,
  // both collapse into a couple of pixels and the tail goes flat. But a skin
  // can declare otherwise: style 0 stretches one copy over the whole hold
  // (short gradient bodies are authored for exactly that, and cascading them
  // instead reads as a ladder of repeated caps), style 2 cascades from the
  // head end rather than the tail.
  private lnBodyTiles(
    asset: ReplaySkinImageAsset,
    colWidth: number,
    bodyTop: number,
    bodyBottom: number,
    bodyStyle: number,
    // px per 480-space unit, which sizes stable's rows and lazer's one
    // stretched copy.
    layoutScale: number,
    lazer: boolean,
  ): LnBodyTile[] {
    // The upscroll flip on the stretched copy keeps the art's cap end facing
    // the tail, the same orientation every cascade path below draws with.
    const stretched: LnBodyTile[] = [{ top: bodyTop, bottom: bodyBottom, fracTop: 0, fracBottom: 1, flipY: bodyStyle === 0 && this.skinSettings.upscroll }];
    if (bodyStyle === 0) return stretched;
    const span = bodyBottom - bodyTop;
    if (!(span > 0) || !(colWidth > 0)) return stretched;
    const texture = this.getTexture(asset);
    const sourceWidth = asset.width && asset.width > 0 ? asset.width : texture.width;
    const sourceHeight = asset.height && asset.height > 0 ? asset.height : texture.height;
    if (!(sourceWidth > 0) || !(sourceHeight > 0)) return stretched;
    // lazer: one copy, 32800 units from the tail, whatever the art's aspect.
    // A Percy strip comes out about four times taller than at natural aspect,
    // so its transparent lead-in reads as a gap and the step into the body is
    // magnified into a soft fade. A cropped strip keeps its share of the span.
    const unitScale = layoutScale > 0 ? layoutScale : 1;
    const assetScale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    const fullSourceHeight = asset.sourceHeight && asset.sourceHeight > sourceHeight ? asset.sourceHeight : sourceHeight;
    const tileHeight = lazer
      ? LAZER_LN_BODY_SPAN * unitScale * (sourceHeight / fullSourceHeight)
      : (sourceHeight / assetScale) * STABLE_LN_BODY_ROW_UNITS * unitScale;
    if (!(tileHeight > 0)) return stretched;

    const upscroll = this.skinSettings.upscroll;
    // The cascade counts outward from its anchor end - the tail for style 1,
    // the head for style 2. When that anchor sits at the bottom of the span
    // the tiles stack upward and the art mirrors, so its top row keeps facing
    // the anchor; that is exactly the old flipY-on-upscroll rule, generalised.
    const anchorAtTop = lazer ? !upscroll : (bodyStyle === 2) === upscroll;
    const tiles: LnBodyTile[] = [];
    // Whole-pixel edges: two half-covered rows composited one after the other
    // come to less than full opacity, which reads as a seam at every boundary.
    // Both edges round the same way, so neighbouring tiles stay flush.
    const push = (offset: number, end: number, fracTop: number, fracBottom: number) => {
      const near = Math.round(offset);
      const far = Math.round(end);
      if (far <= near) return;
      tiles.push({
        top: anchorAtTop ? bodyTop + near : bodyBottom - far,
        bottom: anchorAtTop ? bodyTop + far : bodyBottom - near,
        fracTop,
        fracBottom,
        flipY: !anchorAtTop,
      });
    };

    if (lazer || sourceHeight / sourceWidth >= LN_BODY_STRIP_ASPECT) {
      // A strip this tall is drawn to cover any hold on its own, and ours may
      // have been cropped at import to fit the GPU's texture limit. Repeating
      // it would replay the art's transparent lead-in partway up the hold,
      // which reads as an LN cut in half. Run one copy from the tail and hold
      // its last rows for whatever is left over.
      const covered = Math.min(span, tileHeight);
      push(0, covered, 0, covered / tileHeight);
      if (span - covered > 0.5) push(covered, span, Math.max(0, 1 - LN_BODY_FILLER_ROWS / sourceHeight), 1);
      return tiles.length > 0 ? tiles : stretched;
    }

    if (span > tileHeight * MAX_LN_BODY_TILES) return stretched;
    for (let offset = 0; offset < span - 0.01 && tiles.length < MAX_LN_BODY_TILES; offset += tileHeight) {
      const end = Math.min(span, offset + tileHeight);
      push(offset, end, 0, (end - offset) / tileHeight);
    }
    return tiles.length > 0 ? tiles : stretched;
  }

  // The frame an animated note shows now. Stable starts each note's loop when
  // the note spawns, so the clock is the note's own: how long ago (in wall
  // time, since the loop does not speed up under DT) this note was at the
  // hit line, negative while it is still on its way down. Every note spawns
  // the same distance out, so this matches stable up to a constant phase.
  private noteAnimationFrame(asset: ReplaySkinImageAsset, noteTime: number): ReplaySkinImageAsset;
  private noteAnimationFrame(asset: ReplaySkinImageAsset | undefined, noteTime: number): ReplaySkinImageAsset | undefined;
  private noteAnimationFrame(asset: ReplaySkinImageAsset | undefined, noteTime: number): ReplaySkinImageAsset | undefined {
    if (!asset?.frames?.length) return asset;
    const rate = this.modRate > 0 ? this.modRate : 1;
    return pickSkinAnimationFrame(asset, (this.currentTime - noteTime) / rate);
  }

  private getNoteAssetHeight(asset: ReplaySkinImageAsset, columnWidth: number, layout: Layout, fallbackHeight: number): number {
    const heightScaleWidth = Math.max(1, this.skinProfile.noteHeightScale * layout.layoutScale);
    return this.getAssetHeightForWidth(asset, columnWidth, heightScaleWidth, fallbackHeight);
  }

  private getHudAssetHeight(asset: ReplaySkinImageAsset, fallbackHeight: number, layout: Layout): number {
    const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    const assetHeight = asset.height && asset.height > 0 ? asset.height / scale : 0;
    return assetHeight > 0 ? assetHeight * (layout.h / 480) : fallbackHeight;
  }

  private getAssetHeightForWidth(asset: ReplaySkinImageAsset, targetWidth: number, heightScaleWidth: number, fallbackHeight: number): number {
    const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    const width = asset.width && asset.width > 0 ? asset.width / scale : this.getTexture(asset).width / scale;
    const height = asset.height && asset.height > 0 ? asset.height / scale : this.getTexture(asset).height / scale;
    if (width > 0 && height > 0) return Math.max(1, height * (heightScaleWidth / width));
    return Math.max(1, fallbackHeight || targetWidth);
  }

  private getAssetWidthForHeight(asset: ReplaySkinImageAsset, targetHeight: number, fallbackWidth: number): number {
    const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
    const width = asset.width && asset.width > 0 ? asset.width / scale : this.getTexture(asset).width / scale;
    const height = asset.height && asset.height > 0 ? asset.height / scale : this.getTexture(asset).height / scale;
    if (width > 0 && height > 0) return Math.max(1, width * (targetHeight / height));
    return Math.max(1, fallbackWidth);
  }

  // Skin digits draw at their native size in the game's 768-space, times the
  // combo counter's own scale (skin.ini has no such key; lazer's HUD editor
  // writes it to MainHUDComponents.json, and shrinking the counter is one of
  // the first things players do there).
  private getComboUnitScale(layout: Layout): number {
    return (480 / 768) * layout.layoutScale * this.skinProfile.comboScale;
  }

  private getComboGlyphSize(asset: ReplaySkinImageAsset, layout: Layout): { width: number; height: number } {
    const native = this.getStageAssetNativeSize(asset);
    if (native) {
      const unit = this.getComboUnitScale(layout);
      return { width: Math.max(1, native.width * unit), height: Math.max(1, native.height * unit) };
    }
    const fallbackHeight = Math.max(22, layout.h * 0.05);
    return { width: fallbackHeight * 0.7, height: fallbackHeight };
  }

  private renderComboImages(
    text: string,
    centerX: number,
    centerY: number,
    layout: Layout,
    animation: { scaleX: number; scaleY: number; alpha: number; color: string; tint: number },
  ): boolean {
    const combo = this.skinProfile.assets.combo;
    if (!combo) return false;

    const glyphs = Array.from(text).map((char) => {
      if (char >= "0" && char <= "9") return combo.digits[Number(char)] ?? null;
      if (char.toLowerCase() === "x") return combo.x ?? null;
      return null;
    });
    if (!glyphs.every((glyph): glyph is ReplaySkinImageAsset => Boolean(glyph))) return false;

    const sizes = glyphs.map((asset) => this.getComboGlyphSize(asset, layout));
    const tabularDigitWidths = combo.digits
      .filter((asset): asset is ReplaySkinImageAsset => Boolean(asset))
      .map((asset) => this.getComboGlyphSize(asset, layout).width);
    const overlap = combo.overlap * this.getComboUnitScale(layout);
    const cellWidth = Math.max(...sizes.map((size) => size.width), ...tabularDigitWidths);
    const totalWidth = (cellWidth * sizes.length) - (overlap * Math.max(0, sizes.length - 1));
    let x = centerX - totalWidth / 2;
    glyphs.forEach((asset, index) => {
      const size = sizes[index];
      const glyphCenterX = x + cellWidth / 2;
      if (asset) this.drawSkinImage(
        asset,
        glyphCenterX,
        centerY,
        size.width * animation.scaleX,
        size.height * animation.scaleY,
        0.5,
        0.5,
        animation.alpha,
        animation.tint,
      );
      x += cellWidth - overlap;
    });
    return true;
  }

  private getCircleDiameter(layout: Layout): number {
    const laneSizedDiameter = layout.laneWidth * 0.9;
    const minDiameter = this.barePlayfield ? 38 : 28;
    return Math.max(18, Math.min(layout.laneWidth - 4, Math.max(minDiameter, laneSizedDiameter)));
  }

  private getArrowSize(layout: Layout): number {
    const laneSized = layout.laneWidth * 0.92;
    const minSize = this.barePlayfield ? 36 : 26;
    return Math.max(20, Math.min(layout.laneWidth - 2, Math.max(minSize, laneSized)));
  }

  private arrowStroke(cx: number, cy: number, size: number, direction: ArrowDirection, color: string, alpha: number, width: number) {
    if (size <= 0 || alpha <= 0) return;
    this.graphics.path(buildArrowPath(cx, cy, size, direction)).stroke({
      color: hexToNumber(color),
      alpha,
      width,
      cap: "round",
      join: "round",
    });
  }

  private arrowShape(
    cx: number,
    cy: number,
    size: number,
    direction: ArrowDirection,
    fillColor: string,
    fillAlpha: number,
    outlineColor: string | null,
    outlineAlpha: number,
    outlineWidth: number,
  ) {
    if (size <= 0 || fillAlpha <= 0) return;
    const path = buildArrowPath(cx, cy, size, direction);
    if (outlineColor && outlineAlpha > 0 && outlineWidth > 0) {
      this.graphics.path(path).stroke({
        color: hexToNumber(outlineColor),
        alpha: outlineAlpha,
        width: outlineWidth,
        cap: "round",
        join: "round",
      });
    }
    this.graphics.path(path).fill({ color: hexToNumber(fillColor), alpha: fillAlpha });
  }

  private arrowShapeWithTopFade(
    cx: number,
    cy: number,
    size: number,
    direction: ArrowDirection,
    fillColor: string,
    fillAlpha: number,
    outlineColor: string | null,
    outlineAlpha: number,
    outlineWidth: number,
    fadeHeight: number,
    minAlpha = 0,
  ) {
    if (size <= 0 || fillAlpha <= 0) return;
    const half = size / 2;
    const faded = this.topFadeAlpha(Math.max(0, Math.min(cy + half, fadeHeight)), fadeHeight, minAlpha);
    this.arrowShape(cx, cy, size, direction, fillColor, fillAlpha * faded, outlineColor, outlineAlpha * faded, outlineWidth);
  }

  private fillRect(x: number, y: number, w: number, h: number, color: string, alpha: number) {
    if (w <= 0 || h <= 0) return;
    this.graphics.rect(x, y, w, h).fill({ color: hexToNumber(color), alpha });
  }

  private fillRectInto(g: Graphics, x: number, y: number, w: number, h: number, color: string, alpha: number) {
    if (w <= 0 || h <= 0) return;
    g.rect(x, y, w, h).fill({ color: hexToNumber(color), alpha });
  }

  private rectInto(g: Graphics, x: number, y: number, w: number, h: number, color: string, alpha: number, width: number) {
    if (w <= 0 || h <= 0) return;
    g.rect(x, y, w, h).stroke({ color: hexToNumber(color), alpha, width });
  }

  private lineInto(g: Graphics, x1: number, y1: number, x2: number, y2: number, color: string, alpha: number, width: number) {
    g.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: hexToNumber(color), alpha, width });
  }

  private lineWithTopFadeInto(
    g: Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    alpha: number,
    width: number,
    fadeHeight: number,
  ) {
    if (fadeHeight <= 0 || y1 !== 0 || x1 !== x2) {
      this.lineInto(g, x1, y1, x2, y2, color, alpha, width);
      return;
    }

    const sliceCount = 8;
    const sliceHeight = fadeHeight / sliceCount;
    for (let i = 0; i < sliceCount; i++) {
      const y = sliceHeight * i;
      this.lineInto(g, x1, y, x2, y + sliceHeight + 0.5, color, alpha * this.topFadeAlpha(y + sliceHeight, fadeHeight), width);
    }
    this.lineInto(g, x1, fadeHeight, x2, y2, color, alpha, width);
  }

  private roundRect(x: number, y: number, w: number, h: number, radius: number, color: string, alpha: number) {
    if (w <= 0 || h <= 0) return;
    this.graphics.roundRect(x, y, w, h, radius).fill({ color: hexToNumber(color), alpha });
  }

  private circle(x: number, y: number, radius: number, color: string, alpha: number) {
    if (radius <= 0 || alpha <= 0) return;
    this.graphics.circle(x, y, radius).fill({ color: hexToNumber(color), alpha });
  }

  private pieWedge(x: number, y: number, radius: number, progress: number, color: string, alpha: number) {
    if (radius <= 0 || progress <= 0 || alpha <= 0) return;
    if (progress >= 0.999) {
      this.circle(x, y, radius, color, alpha);
      return;
    }

    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + progress * Math.PI * 2;
    const steps = Math.max(4, Math.ceil(progress * 32));
    const path = new GraphicsPath().moveTo(x, y);
    for (let i = 0; i <= steps; i += 1) {
      const ratio = i / steps;
      const angle = startAngle + (endAngle - startAngle) * ratio;
      path.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
    }
    path.closePath();
    this.graphics.path(path).fill({ color: hexToNumber(color), alpha });
  }

  private topFadeAlpha(y: number, fadeHeight: number, minAlpha = 0) {
    if (fadeHeight <= 0) return 1;
    const ratio = Math.min(1, Math.max(0, y / fadeHeight));
    return minAlpha + (1 - minAlpha) * ratio;
  }

  private resetHiddenCoverage() {
    this.hiddenCoverageReference = getManiaHiddenCoverageReference(this.combo);
    this.hiddenCoverageUpdatedAt = this.currentTime;
  }

  private updateHiddenCoverage() {
    // Hidden and Fade In share lazer's combo-scaled coverage; Cover is fixed.
    if (!this.hasHiddenMod && !this.hasFadeInMod) return;

    const elapsed = this.currentTime - this.hiddenCoverageUpdatedAt;
    const target = getManiaHiddenCoverageReference(this.combo);

    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > 1000) {
      this.hiddenCoverageReference = target;
    } else {
      this.hiddenCoverageReference = dampManiaHiddenCoverageReference(this.hiddenCoverageReference, target, elapsed);
    }
    this.hiddenCoverageUpdatedAt = this.currentTime;
  }

  private getHiddenCoveragePx(layout: Layout): number {
    // Cover uses lazer's plain PlayfieldCoveringWrapper: the covered area is a
    // direct proportion of the playfield with no legacy hit-position scaling.
    if (this.coverMod != null) return layout.h * this.coverMod.coverage;
    return getManiaHiddenCoverageReferencePx({
      coverageReference: this.hiddenCoverageReference,
      hitPosition: this.stagePosition("hitPosition") ?? MANIA_HIT_TARGET_POSITION,
      playfieldHeight: layout.h,
      referenceHeight: MANIA_REFERENCE_HEIGHT,
    });
  }

  // Fade In covers the spawn edge (AlongScroll); Hidden covers the receptor
  // side (AgainstScroll); Cover picks a side via its direction setting.
  private coverIsAlongScroll(): boolean {
    if (this.coverMod != null) return this.coverMod.alongScroll;
    return this.hasFadeInMod;
  }

  private getHiddenAlphaAtY(y: number, layout?: Layout): number {
    if (!layout || !this.hasVisibilityMod) return 1;
    if (this.coverIsAlongScroll()) {
      const distanceFromSpawn = this.skinSettings.upscroll ? layout.h - y : y;
      const coveragePx = this.getHiddenCoveragePx(layout);
      const fadePx = Math.max(1, getManiaHiddenFadePx(layout.h));
      return Math.max(0, Math.min(1, (distanceFromSpawn - coveragePx) / fadePx));
    }
    return getManiaHiddenAlphaAtY({
      coveragePx: this.getHiddenCoveragePx(layout),
      fadePx: getManiaHiddenFadePx(layout.h),
      judgmentY: layout.judgmentY,
      upscroll: this.skinSettings.upscroll,
      y,
    });
  }

  private getHiddenAlphaAtNoteEdge(top: number, bottom: number, layout: Layout): number {
    return this.getHiddenAlphaAtY(this.skinSettings.upscroll ? top : bottom, layout);
  }

  private getHiddenAlphaForVerticalSpan(top: number, bottom: number, layout?: Layout): number {
    if (!layout || !this.hasVisibilityMod) return 1;
    return (
      this.getHiddenAlphaAtY(top, layout) +
      this.getHiddenAlphaAtY((top + bottom) / 2, layout) +
      this.getHiddenAlphaAtY(bottom, layout)
    ) / 3;
  }

  // Walks [top, bottom] as vertical runs of visibility-mod alpha, mirroring
  // lazer's per-pixel playfield cover: fully covered runs are dropped, the
  // fade band is cut into ~8px slices, and constant-alpha runs collapse into
  // one draw. Tall LN bodies fade in/out through the cover as they scroll
  // instead of popping in as a whole.
  private forEachVisibilitySegment(
    top: number,
    bottom: number,
    visibilityLayout: Layout | undefined,
    draw: (segmentTop: number, segmentBottom: number, visibilityAlpha: number) => void,
  ) {
    if (!visibilityLayout || !this.hasVisibilityMod) {
      draw(top, bottom, 1);
      return;
    }

    const start = Math.max(top, 0);
    const end = Math.min(bottom, visibilityLayout.h);
    if (end <= start) return;

    // Slices fine enough (~64 steps across the fade band) that the alpha
    // staircase stays under ~2 8-bit levels; anything coarser reads as
    // horizontal banding on wide bodies. Constant-alpha runs merge below, so
    // only the fade band pays for the granularity.
    const targetSliceHeight = Math.max(2, getManiaHiddenFadePx(visibilityLayout.h) / 64);
    const sliceCount = Math.max(1, Math.ceil((end - start) / targetSliceHeight));
    const sliceHeight = (end - start) / sliceCount;
    let runStart = start;
    let runAlpha = this.getHiddenAlphaAtY(start + sliceHeight / 2, visibilityLayout);

    for (let i = 1; i < sliceCount; i++) {
      const sliceTop = start + sliceHeight * i;
      const alpha = this.getHiddenAlphaAtY(sliceTop + sliceHeight / 2, visibilityLayout);
      if (alpha === runAlpha) continue;
      if (runAlpha > 0) draw(runStart, sliceTop, runAlpha);
      runStart = sliceTop;
      runAlpha = alpha;
    }
    if (runAlpha > 0) draw(runStart, end, runAlpha);
  }

  private roundRectWithTopFade(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    color: string,
    alpha: number,
    fadeHeight: number,
    minAlpha = 0,
    visibilityLayout?: Layout,
  ) {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const useVisibility = !!visibilityLayout && this.hasVisibilityMod;
    if (!useVisibility && (fadeHeight <= 0 || y >= fadeHeight)) {
      this.roundRect(x, y, w, h, radius, color, alpha);
      return;
    }

    const bottom = y + h;
    if (bottom <= 0) return;
    const start = Math.max(y, 0);
    const sliceEnd = useVisibility && visibilityLayout ? Math.min(bottom, visibilityLayout.h) : Math.min(bottom, fadeHeight);
    if (sliceEnd <= start) return;
    const sliceCount = useVisibility ? Math.max(6, Math.ceil((sliceEnd - start) / 8)) : 6;
    const sliceHeight = (sliceEnd - start) / sliceCount;

    for (let i = 0; i < sliceCount; i++) {
      const sliceY = start + sliceHeight * i;
      const topAlpha = this.topFadeAlpha(sliceY + sliceHeight, fadeHeight, minAlpha);
      const visibilityAlpha = this.getHiddenAlphaAtY(sliceY + sliceHeight / 2, visibilityLayout);
      const sliceAlpha = alpha * topAlpha * visibilityAlpha;
      this.roundRect(x, sliceY, w, sliceHeight + 0.5, radius, color, sliceAlpha);
    }

    if (!useVisibility && bottom > fadeHeight) {
      this.roundRect(x, fadeHeight, w, bottom - fadeHeight, radius, color, alpha);
    }
  }

  private circleLnBodyWithTopFade(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    alpha: number,
    _fadeHeight: number,
    _minAlpha = 0,
    visibilityLayout?: Layout,
  ) {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const bottom = y + h;
    if (bottom <= 0) return;
    if (visibilityLayout && this.hasVisibilityMod) {
      const radius = Math.min(w / 2, h / 2);
      this.lnBodyWithVisibility(x, w, y, bottom, color, alpha, radius, radius, visibilityLayout);
      return;
    }
    this.roundRect(x, y, w, h, w / 2, color, alpha);
  }

  private arrowLnBodyWithTopFade(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    alpha: number,
    _fadeHeight: number,
    _minAlpha = 0,
    roundedEnd: "top" | "bottom" = "top",
    visibilityLayout?: Layout,
  ) {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const bottom = y + h;
    if (bottom <= 0) return;
    const radius = Math.min(w / 2, h);
    if (visibilityLayout && this.hasVisibilityMod) {
      this.lnBodyWithVisibility(
        x,
        w,
        y,
        bottom,
        color,
        alpha,
        roundedEnd === "top" ? radius : 0,
        roundedEnd === "bottom" ? radius : 0,
        visibilityLayout,
      );
      return;
    }
    if (roundedEnd === "bottom") {
      const path = new GraphicsPath()
        .moveTo(x, y)
        .lineTo(x, bottom - radius)
        .quadraticCurveTo(x, bottom, x + radius, bottom)
        .lineTo(x + w - radius, bottom)
        .quadraticCurveTo(x + w, bottom, x + w, bottom - radius)
        .lineTo(x + w, y)
        .closePath();
      this.graphics.path(path).fill({ color: hexToNumber(color), alpha });
      return;
    }

    const path = new GraphicsPath()
      .moveTo(x, bottom)
      .lineTo(x, y + radius)
      .quadraticCurveTo(x, y, x + radius, y)
      .lineTo(x + w - radius, y)
      .quadraticCurveTo(x + w, y, x + w, y + radius)
      .lineTo(x + w, bottom)
      .closePath();
    this.graphics.path(path).fill({ color: hexToNumber(color), alpha });
  }

  private barLnBodyWithTopFade(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    alpha: number,
    fadeHeight: number,
    minAlpha = 0,
    visibilityLayout?: Layout,
  ) {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const bottom = y + h;
    if (bottom <= 0) return;

    if (visibilityLayout && this.hasVisibilityMod) {
      this.forEachVisibilitySegment(y, bottom, visibilityLayout, (segmentTop, segmentBottom, visibilityAlpha) => {
        const topAlpha = this.topFadeAlpha(Math.max(0, Math.min(segmentBottom, fadeHeight)), fadeHeight, minAlpha);
        this.fillRect(x, segmentTop, w, segmentBottom - segmentTop, color, alpha * topAlpha * visibilityAlpha);
      });
      return;
    }

    if (fadeHeight <= 0 || y >= fadeHeight) {
      this.fillRect(x, y, w, h, color, alpha);
      return;
    }

    const start = Math.max(y, 0);
    const sliceEnd = Math.min(bottom, fadeHeight);
    if (sliceEnd <= start) return;
    const sliceCount = 10;
    const sliceHeight = (sliceEnd - start) / sliceCount;

    for (let i = 0; i < sliceCount; i++) {
      const sliceY = start + sliceHeight * i;
      const sliceAlpha = alpha * this.topFadeAlpha(sliceY + sliceHeight, fadeHeight, minAlpha);
      // Exact shared edges: overlapping translucent slices double-blend into
      // visible seam lines.
      this.fillRect(x, sliceY, w, sliceHeight, color, sliceAlpha);
    }

    if (bottom > fadeHeight) {
      this.fillRect(x, fadeHeight, w, bottom - fadeHeight, color, alpha);
    }
  }

  // LN body under visibility mods: the rounded caps draw as whole pieces (one
  // alpha each) so they stay round through the fade band, and the straight
  // middle fades as uniform-alpha runs. Runs share exact edges - overlapping
  // translucent slices would double-blend into visible seam lines.
  private lnBodyWithVisibility(
    x: number,
    w: number,
    top: number,
    bottom: number,
    color: string,
    alpha: number,
    topRadius: number,
    bottomRadius: number,
    visibilityLayout: Layout,
  ) {
    const h = bottom - top;
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const capTop = Math.max(0, Math.min(topRadius, h / 2));
    const capBottom = Math.max(0, Math.min(bottomRadius, h / 2));
    if (h <= capTop + capBottom + 4) {
      const spanAlpha = this.getHiddenAlphaForVerticalSpan(top, bottom, visibilityLayout);
      this.lnBodySegment(x, w, top, bottom, color, alpha * spanAlpha, capTop, capBottom);
      return;
    }

    // Caps sample their alpha at the inner seam so they blend into the
    // adjacent run with no visible step; the tip being slightly off has no
    // neighboring edge to compare against.
    if (capTop > 0) {
      const capAlpha = this.getHiddenAlphaAtY(top + capTop, visibilityLayout);
      this.lnBodySegment(x, w, top, top + capTop, color, alpha * capAlpha, capTop, 0);
    }
    if (capBottom > 0) {
      const capAlpha = this.getHiddenAlphaAtY(bottom - capBottom, visibilityLayout);
      this.lnBodySegment(x, w, bottom - capBottom, bottom, color, alpha * capAlpha, 0, capBottom);
    }
    this.forEachVisibilitySegment(top + capTop, bottom - capBottom, visibilityLayout, (segmentTop, segmentBottom, visibilityAlpha) => {
      this.lnBodySegment(x, w, segmentTop, segmentBottom, color, alpha * visibilityAlpha, 0, 0);
    });
  }

  // One vertical run of an LN body, with corners rounded only where the run
  // touches the body's real end caps.
  private lnBodySegment(
    x: number,
    w: number,
    top: number,
    bottom: number,
    color: string,
    alpha: number,
    topRadius: number,
    bottomRadius: number,
  ) {
    const h = bottom - top;
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const rTop = Math.max(0, Math.min(topRadius, h));
    const rBottom = Math.max(0, Math.min(bottomRadius, h));
    if (rTop <= 0 && rBottom <= 0) {
      this.fillRect(x, top, w, h, color, alpha);
      return;
    }

    const path = new GraphicsPath().moveTo(x + rTop, top).lineTo(x + w - rTop, top);
    if (rTop > 0) path.quadraticCurveTo(x + w, top, x + w, top + rTop);
    path.lineTo(x + w, bottom - rBottom);
    if (rBottom > 0) path.quadraticCurveTo(x + w, bottom, x + w - rBottom, bottom);
    path.lineTo(x + rBottom, bottom);
    if (rBottom > 0) path.quadraticCurveTo(x, bottom, x, bottom - rBottom);
    path.lineTo(x, top + rTop);
    if (rTop > 0) path.quadraticCurveTo(x, top, x + rTop, top);
    path.closePath();
    this.graphics.path(path).fill({ color: hexToNumber(color), alpha });
  }

  private circleWithTopFade(
    x: number,
    y: number,
    radius: number,
    color: string,
    alpha: number,
    fadeHeight: number,
    minAlpha = 0,
  ) {
    if (radius <= 0 || alpha <= 0) return;
    const fadedAlpha = alpha * this.topFadeAlpha(Math.max(0, Math.min(y + radius, fadeHeight)), fadeHeight, minAlpha);
    this.circle(x, y, radius, color, fadedAlpha);
  }

  private rect(x: number, y: number, w: number, h: number, color: string, alpha: number, width: number) {
    if (w <= 0 || h <= 0) return;
    this.graphics.rect(x, y, w, h).stroke({ color: hexToNumber(color), alpha, width });
  }

  private strokeCircle(x: number, y: number, radius: number, color: string, alpha: number, width: number) {
    if (radius <= 0 || alpha <= 0) return;
    this.graphics.circle(x, y, radius).stroke({ color: hexToNumber(color), alpha, width });
  }

  private strokeArc(x: number, y: number, radius: number, progress: number, color: string, alpha: number, width: number) {
    if (radius <= 0 || alpha <= 0 || progress <= 0) return;
    if (progress >= 0.999) {
      this.strokeCircle(x, y, radius, color, alpha, width);
      return;
    }
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + progress * Math.PI * 2;
    const steps = Math.max(4, Math.ceil(progress * 48));
    const path = new GraphicsPath();
    for (let i = 0; i <= steps; i += 1) {
      const angle = startAngle + (endAngle - startAngle) * (i / steps);
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (i === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    }
    this.graphics.path(path).stroke({ color: hexToNumber(color), alpha, width, cap: "round" });
  }

  private strokeCircleWithTopFade(x: number, y: number, radius: number, color: string, alpha: number, width: number, fadeHeight: number, minAlpha = 0) {
    if (radius <= 0 || alpha <= 0) return;
    const fadedAlpha = alpha * this.topFadeAlpha(Math.max(0, Math.min(y + radius, fadeHeight)), fadeHeight, minAlpha);
    this.strokeCircle(x, y, radius, color, fadedAlpha, width);
  }

  private line(x1: number, y1: number, x2: number, y2: number, color: string, alpha: number, width: number) {
    this.graphics.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: hexToNumber(color), alpha, width });
  }

  private receptorBeam(x: number, y: number, w: number, h: number, color: string, intensity: number) {
    if (w <= 0 || h <= 0) return;
    this.graphics.rect(x, y, w, h).fill({
      fill: this.getReceptorBeamGradient(color),
      alpha: intensity,
    });
  }

  private addText(
    text: string,
    x: number,
    y: number,
    options: {
      fontSize: number;
      fill: string;
      alpha?: number;
      fontFamily?: string;
      fontWeight?: ReplayComboFontStyle["weight"] | "400" | "700";
      fontStyle?: "normal" | "italic";
      tabularNums?: boolean;
      dropShadow?: boolean;
      anchorX?: number;
      anchorY?: number;
      scaleX?: number;
      scaleY?: number;
    },
  ) {
    const overlayText = this.activeOverlayText;
    let label = (overlayText ? overlayText.labels[overlayText.cursor] : this.textPool[this.textPoolCursor]) as
      | (Text & { __sig?: string; __ax?: number; __ay?: number })
      | undefined;
    if (!label) {
      label = new Text({
        text: "",
        style: {
          fontFamily: "Tracker Round, sans-serif",
        },
      }) as Text & { __sig?: string; __ax?: number; __ay?: number };
      if (overlayText) {
        overlayText.labels.push(label);
        overlayText.layer.addChild(label);
      } else {
        this.textPool.push(label);
        this.textLayer.addChild(label);
      }
    }

    if (overlayText) overlayText.cursor++;
    else this.textPoolCursor++;
    if (!label.visible) label.visible = true;

    const fontFamily = options.fontFamily ?? "Tracker Round, sans-serif";
    const fontWeight = options.fontWeight ?? "400";
    const fontStyle = options.fontStyle ?? "normal";
    const fontVariantNumeric = options.tabularNums ? "tabular-nums" : "normal";
    const sig = `${this.textFontRevision}|${options.fontSize}|${fontFamily}|${fontWeight}|${fontStyle}|${fontVariantNumeric}|${options.fill}|${!!options.dropShadow}`;
    if (label.__sig !== sig) {
      label.style.fontFamily = fontFamily;
      label.style.fontSize = options.fontSize;
      label.style.fontWeight = fontWeight;
      label.style.fontStyle = fontStyle;
      (label.style as Text["style"] & { fontVariantNumeric?: string }).fontVariantNumeric = fontVariantNumeric;
      label.style.fill = options.fill;
      label.style.dropShadow = options.dropShadow
        ? { color: 0x000000, alpha: 0.8, blur: 2, angle: Math.PI / 2, distance: options.fontSize * 0.06 }
        : false;
      label.__sig = sig;
    }
    if (label.text !== text) label.text = text;

    if (label.x !== x) label.x = x;
    if (label.y !== y) label.y = y;
    const alpha = options.alpha ?? 1;
    if (label.alpha !== alpha) label.alpha = alpha;
    const scaleX = options.scaleX ?? 1;
    const scaleY = options.scaleY ?? 1;
    if (label.scale.x !== scaleX || label.scale.y !== scaleY) label.scale.set(scaleX, scaleY);

    const ax = options.anchorX ?? 0;
    const ay = options.anchorY ?? 0;
    if (label.__ax !== ax || label.__ay !== ay) {
      label.anchor.set(ax, ay);
      label.__ax = ax;
      label.__ay = ay;
    }
  }

  private drawSkinImage(
    asset: ReplaySkinImageAsset,
    x: number,
    y: number,
    width: number,
    height: number,
    anchorX: number,
    anchorY: number,
    alpha: number,
    tint = 0xffffff,
    flipY = false,
  ) {
    if (width <= 0 || height <= 0 || alpha <= 0) return;
    const texture = this.getTexture(asset);
    if (texture === Texture.EMPTY) return;

    const pool = this.activeSkinSprites;
    let sprite = pool.sprites[pool.cursor];
    if (!sprite) {
      sprite = new Sprite(texture);
      pool.sprites.push(sprite);
      pool.layer.addChild(sprite);
    }

    pool.cursor++;
    sprite.visible = true;
    sprite.texture = texture;
    // A flipped sprite mirrors about its anchor, so the anchor swaps sides to
    // keep the drawn rect at [y, y + height].
    sprite.anchor.set(anchorX, flipY ? 1 - anchorY : anchorY);
    sprite.x = x;
    sprite.y = y;
    sprite.width = width;
    sprite.height = height;
    // Pooled sprites keep their scale sign and rotation across draws; set
    // both explicitly.
    sprite.rotation = 0;
    sprite.scale.y = (flipY ? -1 : 1) * Math.abs(sprite.scale.y);
    sprite.alpha = alpha;
    sprite.tint = tint;
  }

  // Draws a skin image rotated 90° counter-clockwise: the art's left edge
  // lands at yBottom and it extends `length` px upward, `thickness` px to the
  // right of x. fillFrac < 1 crops the art's width (the scorebar fill) so the
  // drawn strip shortens without stretching the texture.
  private drawSkinImageRotatedCcw(
    asset: ReplaySkinImageAsset,
    x: number,
    yBottom: number,
    length: number,
    thickness: number,
    alpha: number,
    fillFrac = 1,
  ) {
    if (length <= 0 || thickness <= 0 || alpha <= 0 || fillFrac <= 0) return;
    const texture = this.getTexture(asset);
    if (texture === Texture.EMPTY) return;
    const frac = Math.min(1, fillFrac);

    const pool = this.activeSkinSprites;
    const slot = pool.cursor;
    let sprite = pool.sprites[slot];
    if (!sprite) {
      sprite = new Sprite(texture);
      pool.sprites.push(sprite);
      pool.layer.addChild(sprite);
    }
    pool.cursor++;

    // Rotated atlas frames don't slice cleanly; those draw at full length.
    if (frac >= 1 || texture.rotate !== 0) {
      sprite.texture = texture;
    } else {
      let strip = pool.stripTextures[slot];
      if (!strip || strip.destroyed) {
        strip = new Texture({
          source: texture.source,
          frame: new Rectangle(0, 0, texture.source.width, texture.source.height),
          orig: new Rectangle(0, 0, texture.source.width, texture.source.height),
          dynamic: true,
        });
        pool.stripTextures[slot] = strip;
      } else if (strip.source !== texture.source) {
        strip.source = texture.source;
      }
      const baseFrame = texture.frame;
      strip.frame.x = baseFrame.x;
      strip.frame.y = baseFrame.y;
      strip.frame.width = baseFrame.width * frac;
      strip.frame.height = baseFrame.height;
      strip.orig.x = 0;
      strip.orig.y = 0;
      strip.orig.width = strip.frame.width;
      strip.orig.height = strip.frame.height;
      strip.update();
      sprite.texture = strip;
    }

    sprite.visible = true;
    sprite.anchor.set(0, 0);
    sprite.x = x;
    sprite.y = yBottom;
    sprite.width = length * frac;
    sprite.height = thickness;
    sprite.rotation = -Math.PI / 2;
    sprite.scale.y = Math.abs(sprite.scale.y);
    sprite.alpha = alpha;
    sprite.tint = 0xffffff;
  }

  // Draws only the [fracTop, fracBottom] vertical band of a skin image, so LN
  // bodies can fade per-pixel through the visibility-mod cover. The strip is a
  // pooled sub-frame texture over the already-uploaded source; no GPU uploads.
  private drawSkinImageVerticalStrip(
    asset: ReplaySkinImageAsset,
    x: number,
    y: number,
    width: number,
    height: number,
    fracTop: number,
    fracBottom: number,
    alpha: number,
    flipY = false,
  ) {
    if (width <= 0 || height <= 0 || alpha <= 0 || fracBottom <= fracTop) return;
    if (fracTop <= 0 && fracBottom >= 1) {
      this.drawSkinImage(asset, x, y, width, height, 0.5, 0, alpha, 0xffffff, flipY);
      return;
    }

    const texture = this.getTexture(asset);
    if (texture === Texture.EMPTY) return;
    // Rotated atlas frames don't slice cleanly; draw whole as a fallback.
    if (texture.rotate !== 0) {
      this.drawSkinImage(asset, x, y, width, height, 0.5, 0, alpha, 0xffffff, flipY);
      return;
    }

    const pool = this.activeSkinSprites;
    const slot = pool.cursor;
    let sprite = pool.sprites[slot];
    if (!sprite) {
      sprite = new Sprite(texture);
      pool.sprites.push(sprite);
      pool.layer.addChild(sprite);
    }
    pool.cursor++;

    let strip = pool.stripTextures[slot];
    if (!strip || strip.destroyed) {
      strip = new Texture({
        source: texture.source,
        frame: new Rectangle(0, 0, texture.source.width, texture.source.height),
        // Pixi aliases orig to the frame rectangle unless one is passed, and
        // both get mutated independently per strip draw.
        orig: new Rectangle(0, 0, texture.source.width, texture.source.height),
        dynamic: true,
      });
      pool.stripTextures[slot] = strip;
    } else if (strip.source !== texture.source) {
      strip.source = texture.source;
    }

    const baseFrame = texture.frame;
    strip.frame.x = baseFrame.x;
    strip.frame.width = baseFrame.width;
    strip.frame.y = baseFrame.y + baseFrame.height * fracTop;
    strip.frame.height = baseFrame.height * (fracBottom - fracTop);
    strip.orig.x = 0;
    strip.orig.y = 0;
    strip.orig.width = strip.frame.width;
    strip.orig.height = strip.frame.height;
    strip.update();

    sprite.visible = true;
    sprite.texture = strip;
    // A flipped sprite mirrors about its anchor, so the anchor swaps sides to
    // keep the drawn band at [y, y + height].
    sprite.anchor.set(0.5, flipY ? 1 : 0);
    sprite.x = x;
    sprite.y = y;
    sprite.width = width;
    sprite.height = height;
    // Reset any rotation left behind by another draw on this slot.
    sprite.rotation = 0;
    sprite.scale.y = (flipY ? -1 : 1) * Math.abs(sprite.scale.y);
    sprite.alpha = alpha;
    sprite.tint = 0xffffff;
  }

  private getTexture(asset: ReplaySkinImageAsset): Texture {
    const cached = this.skinTextureCache.get(asset.src);
    if (cached) return cached;

    if (Assets.cache.has(asset.src)) {
      const texture = Assets.get<Texture>(asset.src);
      this.skinTextureCache.set(asset.src, texture);
      return texture;
    }

    this.loadSkinTexture(asset.src);
    return Texture.EMPTY;
  }

  private loadSkinTexture(src: string) {
    if (this.skinTextureFailedSources.has(src) || this.skinTextureLoadPromises.has(src)) return;

    const promise = Assets.load<Texture>(src)
      .then((texture) => {
        if (!texture) return null;
        this.skinTextureCache.set(src, texture);
        return texture;
      })
      .catch(() => {
        this.skinTextureFailedSources.add(src);
        return null;
      })
      .finally(() => {
        this.skinTextureLoadPromises.delete(src);
        if (!this.destroyed) this.render();
      });

    this.skinTextureLoadPromises.set(src, promise);
  }

  private prewarmSkinTextures() {
    if (!this.app) return;
    for (const asset of LEADERBOARD_EXPLOSION_ASSETS) this.getTexture(asset);
    if (this.ruleset.accuracyMode !== "lazer") {
      for (const asset of Object.values(LEADERBOARD_SCORE_GLYPHS)) this.getTexture(asset);
    }
    const assets = this.skinProfile.assets;
    for (const column of assets.columns) {
      for (const frame of column.tap ? listSkinAssetFrames(column.tap) : []) this.getTexture(frame);
      for (const frame of column.lnHead ? listSkinAssetFrames(column.lnHead) : []) this.getTexture(frame);
      if (column.lnBody) this.getTexture(column.lnBody);
      for (const frame of column.lnTail ? listSkinAssetFrames(column.lnTail) : []) this.getTexture(frame);
    }
    for (let col = 0; col < this.keyCount; col += 1) {
      for (const pressed of [false, true]) {
        const key = getReplaySkinKeyAsset(this.skinProfile, this.keyCount, col, pressed);
        if (key) this.getTexture(key);
      }
    }
    for (const judgement of Object.values(this.skinJudgements)) {
      if (judgement) this.getTexture(judgement);
    }
    const judgementSetAssets = getReplayJudgementSetAssets(this.skinSettings.judgementSet);
    if (judgementSetAssets) {
      for (const judgement of Object.values(judgementSetAssets)) {
        if (judgement) this.getTexture(judgement);
      }
    }
    if (assets.combo) {
      for (const digit of assets.combo.digits) {
        if (digit) this.getTexture(digit);
      }
      if (assets.combo.x) this.getTexture(assets.combo.x);
    }
    const stage = assets.stage;
    for (const piece of REPLAY_SKIN_DEFAULT_STAGE_PIECES) {
      const asset = getReplaySkinStageAsset(this.skinProfile, piece);
      for (const frame of asset ? listSkinAssetFrames(asset) : []) this.getTexture(frame);
    }
    for (const asset of [stage.bottom, stage.scorebarBg, stage.scorebarColour, stage.scorebarMarker]) {
      if (asset) this.getTexture(asset);
    }
  }

  private beginSkinSpriteFrame() {
    for (const pool of this.getSkinSpritePools()) pool.cursor = 0;
    this.activeSkinSprites = this.gameplaySkinSprites;
  }

  private getSkinSpritePools(): SkinSpriteFramePool[] {
    return [this.gameplaySkinSprites, this.hitLightingSprites, this.hudSkinSprites, this.leaderboardEffectSprites,
      ...[...this.overlayLayers.values()].map((layer) => layer.sprites)];
  }

  private finishSkinSpriteFrame() {
    for (const pool of this.getSkinSpritePools()) {
      for (let i = pool.cursor; i < pool.sprites.length; i++) {
        pool.sprites[i].visible = false;
      }
    }
  }

  private beginTextFrame() {
    this.textPoolCursor = 0;
    this.comboTextPoolCursor = 0;
    for (const layer of this.overlayLayers.values()) layer.text.cursor = 0;
  }

  private finishTextFrame() {
    for (let i = this.textPoolCursor; i < this.textPool.length; i++) {
      this.textPool[i].visible = false;
    }
    for (const { text } of this.overlayLayers.values()) {
      for (let i = text.cursor; i < text.labels.length; i++) text.labels[i].visible = false;
    }
    for (let i = this.comboTextPoolCursor; i < this.comboTextPool.length; i++) {
      this.comboTextPool[i].visible = false;
    }
  }

  private clearTextLayer() {
    const children = this.textLayer.removeChildren();
    for (const child of children) child.destroy();
    this.textPool = [];
    this.textPoolCursor = 0;
  }

  private clearComboTextLayer() {
    const children = this.comboTextLayer.removeChildren();
    for (const child of children) child.destroy();
    this.comboTextPool = [];
    this.comboTextPoolCursor = 0;
  }

  private clearSkinSprites() {
    for (const pool of this.getSkinSpritePools()) {
      const children = pool.layer.removeChildren();
      for (const child of children) child.destroy();
      for (const strip of pool.stripTextures) {
        if (strip && !strip.destroyed) strip.destroy(false);
      }
      pool.stripTextures = [];
      pool.sprites = [];
      pool.cursor = 0;
    }
    this.activeSkinSprites = this.gameplaySkinSprites;
    this.skinTextureCache.clear();
  }

  private getReceptorBeamGradient(color: string): FillGradient {
    const cached = this.receptorBeamGradients.get(color);
    if (cached) return cached;

    const gradient = new FillGradient({
      type: "linear",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      textureSpace: "local",
      textureSize: 128,
      colorStops: [
        { offset: 0, color: colorWithAlpha(color, 0) },
        { offset: 0.58, color: colorWithAlpha(color, 0.2) },
        { offset: 1, color: colorWithAlpha(color, 0.7) },
      ],
    });
    this.receptorBeamGradients.set(color, gradient);
    return gradient;
  }

  private getInputHistoryTopFadeGradient(): FillGradient {
    if (this.inputHistoryTopFadeGradient) return this.inputHistoryTopFadeGradient;

    this.inputHistoryTopFadeGradient = new FillGradient({
      type: "linear",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      textureSpace: "local",
      textureSize: 128,
      colorStops: [
        { offset: 0, color: colorWithAlpha("#000000", 0.94) },
        { offset: 0.45, color: colorWithAlpha("#000000", 0.52) },
        { offset: 1, color: colorWithAlpha("#000000", 0) },
      ],
    });
    return this.inputHistoryTopFadeGradient;
  }

  private getFlashlightFadeToClearGradient(): FillGradient {
    if (this.flashlightFadeToClearGradient) return this.flashlightFadeToClearGradient;

    this.flashlightFadeToClearGradient = new FillGradient({
      type: "linear",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      textureSpace: "local",
      textureSize: 128,
      colorStops: [
        { offset: 0, color: colorWithAlpha("#000000", 1) },
        { offset: 1, color: colorWithAlpha("#000000", 0) },
      ],
    });
    return this.flashlightFadeToClearGradient;
  }

  private getFlashlightFadeToDimGradient(): FillGradient {
    if (this.flashlightFadeToDimGradient) return this.flashlightFadeToDimGradient;

    this.flashlightFadeToDimGradient = new FillGradient({
      type: "linear",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      textureSpace: "local",
      textureSize: 128,
      colorStops: [
        { offset: 0, color: colorWithAlpha("#000000", 0) },
        { offset: 1, color: colorWithAlpha("#000000", 1) },
      ],
    });
    return this.flashlightFadeToDimGradient;
  }

  private rebuildBackgroundSprites() {
    if (!this.app) return;

    if (this.previousBackgroundSprite) {
      this.backgroundLayer.removeChild(this.previousBackgroundSprite);
      this.previousBackgroundSprite.destroy({ texture: false, textureSource: false });
      this.previousBackgroundSprite = null;
    }

    if (this.backgroundSprite && this.previousBackgroundImage) {
      this.previousBackgroundSprite = this.backgroundSprite;
    } else if (this.backgroundSprite) {
      this.backgroundLayer.removeChild(this.backgroundSprite);
      this.backgroundSprite.destroy({ texture: false, textureSource: false });
    }

    this.backgroundSprite = this.backgroundImage
      ? new Sprite(Texture.from(this.backgroundImage))
      : null;

    if (this.previousBackgroundSprite && !this.backgroundLayer.children.includes(this.previousBackgroundSprite)) {
      this.backgroundLayer.addChild(this.previousBackgroundSprite);
    }
    if (this.backgroundSprite) this.backgroundLayer.addChild(this.backgroundSprite);
    this.positionBackgroundSprites();
  }

  private positionBackgroundSprites() {
    const layout = this.getLayout();
    for (const sprite of [this.previousBackgroundSprite, this.backgroundSprite]) {
      if (!sprite || sprite.texture.width <= 0 || sprite.texture.height <= 0) continue;
      const imgAspect = sprite.texture.width / sprite.texture.height;
      const canvasAspect = layout.w / layout.h;
      if (imgAspect > canvasAspect) {
        sprite.height = layout.h * BACKGROUND_OVERSCAN_SCALE;
        sprite.width = layout.h * imgAspect * BACKGROUND_OVERSCAN_SCALE;
        sprite.x = (layout.w - sprite.width) / 2;
        sprite.y = (layout.h - sprite.height) / 2;
      } else {
        sprite.width = layout.w * BACKGROUND_OVERSCAN_SCALE;
        sprite.height = (layout.w / imgAspect) * BACKGROUND_OVERSCAN_SCALE;
        sprite.x = (layout.w - sprite.width) / 2;
        sprite.y = (layout.h - sprite.height) / 2;
      }
    }
  }

  // Everything the HUD would be showing right now, for chrome drawn outside
  // the canvas. Reads the same accumulators the HUD does, so a stats panel
  // next to the stage can never drift from the stage itself.
  getLiveStats(): ReplayLiveStats {
    const counts = this.judgmentCounts;
    let totalJudgements = 0;
    for (let i = 1; i < counts.length; i++) totalJudgements += counts[i];
    const mean = this.totalHits > 0 ? this.totalHitOffsetSum / this.totalHits : 0;
    const variance = this.totalHits > 1
      ? Math.max(0, this.totalHitOffsetSumSq / this.totalHits - mean * mean)
      : 0;
    return {
      counts: counts.slice(),
      totalJudgements,
      accuracy: this.getAccuracy(),
      combo: this.combo,
      maxCombo: this.maxComboSoFar,
      score: this.scoreSimulator?.value ?? 0,
      pp: this.getPp(),
      maxPp: this.maxPp,
      unstableRate: Math.sqrt(variance) * 10,
      early: this.earlyHits,
      late: this.lateHits,
      meanOffsetMs: mean,
    };
  }

  // Every judged hit up to the playback clock, for the results screen's
  // timing distribution: map-time offset (negative is early) and judgement.
  getHitEvents(): ReplayHitEvent[] {
    const out: ReplayHitEvent[] = [];
    for (const event of this.judgmentEvents) {
      if (event.time > this.currentTime) break;
      if (event.judgment == null || event.judgment < 1 || event.judgment > 5) continue;
      out.push({ offsetMs: event.offsetMs, judgment: event.judgment });
    }
    return out;
  }

  // When the chart's last note ends, in map time, and how fast map time runs
  // against the wall clock: stable leaves gameplay a fixed real time after
  // that note, whatever the replay records afterwards.
  getNotesEndTime(): number {
    return this.notesEndTime;
  }

  getClockRate(): number {
    return this.playbackSpeed * this.modRate;
  }

  // The HP over the play (the .osr's own, or the simulated fallback), for
  // stable's ranking graph.
  getLifeBarFrames(): ReplayLifeBarFrame[] {
    return this.lifeBarFrames;
  }

  getDiagnostics(): { rendererBackend: string; judgementBuildMs: number | null } {
    return {
      rendererBackend: this.app ? formatPixiRendererType(this.app.renderer.type, this.app.renderer.name) : "uninitialized",
      judgementBuildMs: this.judgementBuildMs,
    };
  }

  destroy() {
    // Route cleanup can win a race with ready(), whose cancelled continuation
    // also calls destroy. Keep teardown idempotent so the late continuation
    // cannot destroy Pixi children or shared textures twice.
    if (this.destroyed) return;
    this.destroyed = true;
    this.removeTextFontListener?.();
    this.removeTextFontListener = null;
    this.pause();
    this.resumeAfterContextRestore = false;
    this.canvas.style.visibility = "hidden";
    if (this.handleContextLost) {
      this.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
      this.handleContextLost = null;
    }
    if (this.handleContextRestored) {
      this.canvas.removeEventListener("webglcontextrestored", this.handleContextRestored);
      this.handleContextRestored = null;
    }
    this.removeOverlayPointerHandlers();
    this.customMediaLayer?.destroy();
    this.customMediaLayer = null;
    this.scheduleCustomMediaFrame(null);
    this.customMediaLive?.destroy();
    this.customMediaLive = null;
    if (this.customMediaSprite) this.customMediaSprite.texture = Texture.EMPTY;
    this.customMediaExport?.destroy();
    this.customMediaExport = null;
    this.previousBackgroundImage = null;
    this.backgroundTransitionStartedAt = 0;
    this.clearStoryboardSprites();
    for (const url of this.storyboardRetainedUrls) releaseStoryboardTexture(url);
    this.storyboardRetainedUrls = [];
    this.storyboardData = null;
    for (const src of this.leaderboardAvatarLoads.keys()) releaseStoryboardTexture(src);
    this.leaderboardAvatarLoads.clear();
    for (const src of this.replayInfoImageLoads.keys()) releaseStoryboardTexture(src);
    this.replayInfoImageLoads.clear();
    if (this.lazerLeaderboardFadeRaf != null) cancelAnimationFrame(this.lazerLeaderboardFadeRaf);
    this.lazerLeaderboardFadeRaf = null;
    if (this.stableLeaderboardSettleRaf != null) cancelAnimationFrame(this.stableLeaderboardSettleRaf);
    this.stableLeaderboardSettleRaf = null;
    this.storyboardActiveSet = null;
    // Pooled storyboard sprites are detached from the stage, so the app
    // destroy below cannot reach them.
    for (const sprite of this.storyboardSpritePool) sprite.destroy();
    this.storyboardSpritePool = [];
    const destroyApp = () => {
      if (!this.app) return;
      this.lazerLeaderboard?.destroy();
      this.lazerLeaderboard = null;
      this.replayInfoOverlays?.destroy();
      this.replayInfoOverlays = null;
      this.previewInfoOverlays?.destroy();
      this.previewInfoOverlays = null;
      this.previewInfoRoot?.destroy({ children: true });
      this.previewInfoRoot = null;
      this.clearTextLayer();
      this.clearComboTextLayer();
      this.clearSkinSprites();
      this.overlayLayers.clear();
      for (const gradient of this.receptorBeamGradients.values()) gradient.destroy();
      this.receptorBeamGradients.clear();
      destroyReplayPixiApplication(this.app);
      this.app = null;
    };
    if (this.app) {
      destroyApp();
    } else {
      void this.initPromise.then(destroyApp);
    }
  }
}
