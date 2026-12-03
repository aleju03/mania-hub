import type { ReplayHitCounts } from "./replay-validation";
import type { HitsoundSamplePlay, ReplayHitsoundTrigger } from "./replay-hitsounds";
import type { ReplayOverlayId, ReplayOverlayPlacement, ReplayOverlaySettings, ReplayThumbHand } from "./replay-overlays";
import type { ReplaySkinSettings } from "./replay-skin";
import type { ReplayLeaderboardEntry, ReplayLeaderboardOptions } from "./replay-leaderboard";
import type { ReplayInfoData } from "./replay-info-overlay";
import type { ReplayStoryboardData } from "./storyboard/types";
import type { ManiaNote } from "./beatmap-parser";
import type { ReplayEtternaStats } from "./etterna-results";
import type { EtternaRecordedResult } from "#replay-judge/etterna-judgement";
import type { ReplayFrame, ReplayLifeBarFrame, OsuScore } from "./types";

export interface ServerReplay {
  header: {
    playerName: string;
    gameMode: number;
    gameVersion?: number;
    beatmapHash?: string;
    modsUsed?: number;
    totalScore: number;
    maxCombo: number;
    count300: number;
    count100: number;
    count50: number;
    countGeki: number;
    countKatu: number;
    countMiss: number;
    isPerfect: boolean;
  };
  frames: ReplayFrame[];
  lifeBarFrames: ReplayLifeBarFrame[];
  keyCount: number;
  stableScrollSpeedScale?: number;
}

/** One judged hit: its map-time offset (negative is early) and judgement,
 *  indexed like the renderer's counts (1 = MAX ... 5 = 50). */
export interface ReplayHitEvent {
  offsetMs: number;
  judgment: number;
}

/** Running totals at the playback clock, for chrome drawn outside the canvas
 *  (the side-by-side comparison's stats column). Only populated on renderers
 *  created with `liveStats`; everything here is what the HUD would be showing
 *  at this instant, so the two never disagree. */
export interface ReplayLiveStats {
  /** Judgment-indexed like the renderer: [_, MAX, 300, 200, 100, 50, miss]. */
  counts: number[];
  totalJudgements: number;
  /** Displayed accuracy percent (0-100) under the run's own ruleset. */
  accuracy: number;
  combo: number;
  maxCombo: number;
  score: number;
  pp: number;
  /** SS pp for the whole chart with these mods; constant for the run. */
  maxPp: number;
  /** Unstable rate over every hit so far, not the HUD's rolling window. */
  unstableRate: number;
  /** Hits landed before / after the note. */
  early: number;
  late: number;
  /** Mean hit offset in ms; negative is early. */
  meanOffsetMs: number;
}

/** One key press and the samples it plays, at a source-time position. */
export interface ReplayHitsoundSchedulePress {
  timeMs: number;
  plays: HitsoundSamplePlay[];
}

/** Every hitsound the run produces, resolved ahead of playback. */
export interface ReplayHitsoundSchedule {
  presses: ReplayHitsoundSchedulePress[];
  comboBreakTimesMs: number[];
}

/** Logical stage geometry and layout mode, independent of output pixel resolution. */
export interface ReplayViewportSnapshot {
  width: number;
  height: number;
  fullscreen: boolean;
  fullHeight: boolean;
  coarsePointer: boolean;
}

export interface ReplayRendererLike {
  /** Live spectating: judges the frames received so far again without disturbing playback. */
  setLiveFrames?: (frames: ReplayFrame[], lifeBarFrames?: ReplayLifeBarFrame[], notes?: ManiaNote[]) => void;
  /** Live spectating an Etterna play: the game's own note results so far, taken by the next setLiveFrames. */
  setEtternaRecorded?: (results: EtternaRecordedResult[]) => void;
  /** Live spectating: lets the stage run this far before 0:00 for a map's lead-in. */
  setLeadIn?: (ms: number) => void;
  readonly duration: number;
  readonly displayDuration: number;
  readonly time: number;
  readonly isPlaying: boolean;
  destroy: () => void;
  getFailTime?: () => number | null;
  getMissTimes?: () => number[];
  /** Client point is on the bare playfield, clear of every draggable overlay. */
  isPlayfieldClickPoint?: (clientX: number, clientY: number) => boolean;
  /** Which overlay sits under a client point, for the right-click menu. */
  getOverlayIdAtClientPoint?: (clientX: number, clientY: number) => ReplayOverlayId | null;
  /** False on phones or with the HUD hidden, where overlays are not editable. */
  canEditOverlays?: () => boolean;
  /**
   * Client point is busy with overlay editing, so bottom chrome must stay down:
   * an edit gesture, the pointer on an overlay, or an overlay below it inside
   * the chrome's band (`chromeBandPx`, measured up from the stage bottom).
   */
  isOverlayEditPoint?: (clientX: number, clientY: number, chromeBandPx?: number) => boolean;
  pause: () => void;
  play: () => void;
  resize: () => void;
  renderFrameAt?: (timeMs: number) => void | Promise<void>;
  seek: (timeMs: number) => void;
  setBackgroundDim: (value: number) => void;
  setBlackPlayfield: (value: boolean) => void;
  setBackgroundImage: (image: HTMLImageElement | null) => void;
  setExternalClock: (cb: (() => { time: number; stalled: boolean } | null) | null) => void;
  setScrollSpeed: (value: number) => void;
  setShowInputOverlay: (value: boolean) => void;
  setInputOverlayOptions: (options: { only?: boolean; color?: string; keyHistory?: boolean }) => void;
  setOverlaySettings: (settings: ReplayOverlaySettings) => void;
  resetOverlaySize?: (id: ReplayOverlayId) => void;
  /** Sends a piece of skin stage art back to the spot the skin authored. */
  resetOverlayPlacement?: (id: ReplayOverlayId) => void;
  /** Stage art the applied skin draws, so the menu only offers what exists. */
  listStageArtOverlayIds?: () => ReplayOverlayId[];
  /** Includes authored geometry so an export can reproduce the overlay layout. */
  getOverlaySettingsSnapshot?: (options?: { resolveLayout?: boolean }) => ReplayOverlaySettings;
  getViewportSnapshot?: () => ReplayViewportSnapshot;
  /** Which hand owns the middle lane of an odd keymode in per-hand stats. */
  setMissThumbHand?: (hand: ReplayThumbHand) => void;
  setSkinSettings: (settings: ReplaySkinSettings) => void;
  setSpeed: (value: number) => void;
  setStoryboard?: (data: ReplayStoryboardData | null) => void;
  storyboardReady?: () => Promise<void>;
  setLeaderboard?: (entries: ReplayLeaderboardEntry[], playerName: string, options?: ReplayLeaderboardOptions) => void;
  leaderboardReady?: () => Promise<void>;
  setLeaderboardVisible?: (visible: boolean) => void;
  setReplayInfo?: (info: ReplayInfoData) => void;
  replayInfoReady?: () => Promise<void>;
  /** The hint an empty custom media box shows, already translated. */
  setEmptyMediaLabel?: (label: string) => void;
  /** Settles once an export's custom media has loaded or failed. */
  customMediaReady?: () => Promise<void>;
  /** The map or player card as this replay draws it, as an image URL for the settings gallery. */
  captureInfoCardPreview?: (id: "mapInfo" | "playerInfo", placement: ReplayOverlayPlacement) => string | null;
  setSpectatorCount?: (count: number) => void;
  setSpectatorNames?: (names: string[]) => void;
  setHitsoundTrigger?: (trigger: ReplayHitsoundTrigger | null) => void;
  /** Whole-run hitsound timeline, for offline mixing during a video export. */
  getHitsoundSchedule?: () => ReplayHitsoundSchedule;
  ready: () => Promise<void>;
  getLiveStats?: () => ReplayLiveStats;
  /** An Etterna play's tallies so far; null for an osu! play. */
  getEtternaStats?: () => ReplayEtternaStats | null;
  getHitEvents?: () => ReplayHitEvent[];
  getLifeBarFrames?: () => ReplayLifeBarFrame[];
  getNotesEndTime?: () => number;
  getClockRate?: () => number;
  getDiagnostics?: () => { rendererBackend: string; judgementBuildMs: number | null };
}

export function getScoreExpectedCounts(score: OsuScore | null, replay: ServerReplay): ReplayHitCounts {
  const stats = score?.statistics ?? {};

  return {
    countGeki: stats.count_geki ?? stats.perfect ?? replay.header.countGeki,
    count300: stats.count_300 ?? stats.great ?? replay.header.count300,
    countKatu: stats.count_katu ?? stats.good ?? replay.header.countKatu,
    count100: stats.count_100 ?? stats.ok ?? replay.header.count100,
    count50: stats.count_50 ?? stats.meh ?? replay.header.count50,
    countMiss: stats.count_miss ?? stats.miss ?? replay.header.countMiss,
  };
}
