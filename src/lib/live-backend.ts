import { parseSubmittedCompanion, parseSupporterCompanion, type SubmittedCompanion, type SupporterCompanion } from "./supporter-companions";
import { getListDisplayName as readListDisplayName, getListDisplayNames, setListDisplayNames, setListDisplayNamesLoader } from "./list-display-names";
import { isSupporterCardSleeve, NO_PACK_STYLE, parsePackStyle, type SupporterCardSleeveId, type SupporterPackStyle } from "./supporter-pack-style";
import { parseProfileStats, parseProfileStatsData, type ProfileStatId, type ProfileStatsData } from "./profile-stats";
import { parseProfilePlays, type ProfilePlays } from "./profile-plays";
import { PACK_MAX_PLAYER_CARDS, PACK_MAX_PLAYER_IDS } from "./pack-limits";
import { createServerFn } from "@tanstack/react-start";
import type { CardMotif } from "./card-motif";
import { detectPrivateServer } from "./private-servers";
import { isSupporterAvatarFrame, parseFrameDan, parseWorkshopFrameArt, registerWorkshopFrames, type FrameDan, type SupporterAvatarFrameId } from "./supporter-avatar-frames";
import { parseSubmittedFrames, type SubmittedFrame } from "./workshop-frames";
import { isSupporterNameFont, type SupporterNameFontId } from "./supporter-name-fonts";
import { isSupporterProfileTheme, parseProfileThemeOptions, type ProfileThemeOptions, type SupporterProfileThemeId } from "./supporter-profile-themes";
import { isSupporterNameOutline, isSupporterNameStyle, type SupporterNameStyleId } from "./supporter-name-styles";
import { parseSupporterLook, type SupporterLook } from "./supporter-card-looks";
import type { VibroAnalysis } from "#dan/vibro-sections";
import { requireAdminAccess, requireTrueAdminAccess } from "./auth";
import { harvestAvatarAccents } from "./avatar-accent-harvest";
import { buildRandomDrawQuery } from "./maps-random-draw-params";
import type { LiveMapsRandomDrawParams } from "./maps-random-draw-params";
import type { MyDataSkillBreakdown } from "./my-data";
import type { ServerPackCollectionCard, ServerPackCollectionPage } from "./pack-wallet-sync";
import type { ReplaySpectatorTicket } from "./replay-spectator";
import { LEADERBOARD_PAGE_SIZE, type ClearLeaderboardSnapshot, type DanLeaderboardSnapshot, type DanSide, type SkillLeaderboardSnapshot } from "./skill-leaderboards";
import type { UnratedPlaysSnapshot } from "./unrated-plays";
import { fetchOwnSkillPath, isOwnSkillPath } from "./skill-privacy";
import { CrossTabEventSource, supportsCrossTabEventSource } from "./cross-tab-event-source";
import { parseCustomTheme, type CustomTheme } from "./custom-themes";
import { SharedEventSourcePool, type PoolableEventSource, type SharedEventSource } from "./shared-event-source";
import { bridgeAuthHeaders } from "./live-backend-tokens";

export type LivePlayerSkills = MyDataSkillBreakdown;

export interface LivePlayerSkillScoreDetails {
  statistics: OsuScoreStatistics | null;
  maxCombo: number | null;
  totalScore: number | null;
  rank: string | null;
  scoreUrl: string | null;
  /** Whether osu! keeps the replay; absent or null when unknown. */
  hasReplay?: boolean | null;
}

export interface LivePlayerSkillPlay {
  score?: LivePlayerSkillScoreDetails | null;
  /** The play's own SSR vector at its accuracy and rate, not base chart MSD. */
  skillRatings?: Record<string, number>;
  vibroAdjustment?: Pick<VibroAnalysis, "excludedDurationMs" | "timeShare" | "noteShare" | "judgementShare">;
  /** Turned away because the rating cannot follow the chart (a jumptrill,
   *  objects stacked on one column, or flam chords); shown as unrateable,
   *  not vibro. */
  unrateable?: true;
  beatmapId: number;
  beatmapsetId: number | null;
  title: string;
  artist: string;
  creator: string | null;
  version: string;
  coverUrl: string | null;
  // The chart's osu! leaderboard status, lowercased ("ranked", "loved",
  // "graveyard", ...). Null on older backend payloads and on charts this site
  // has never stored a beatmap row for, which is not the same as unranked.
  beatmapStatus?: string | null;
  keyCount: number;
  rating: number;
  overallRating: number;
  /** No skill rating exists; Dan credit is evaluated independently. */
  ratingExcluded?: boolean;
  ratingExclusionReason?: "msd_floor" | "pending_calibration" | "unverifiable_revision" | "chart_disabled";
  /** Why a pending_calibration play waits; absent on older payloads. */
  pendingReason?: LivePlayerDanPendingPlay["reason"];
  pp: number | null;
  accuracy: number | null;
  rate: number;
  // Exact score mod acronyms. Missing only when retained evidence predates
  // the full-mod projection; [] means the score is known to be NoMod.
  mods?: string[];
  // "DT" | "NC" | "HT" | "DC" when the play's own mods are still known: the
  // rate cannot tell the pitch-shifting variants from the plain ones. Absent on
  // older backend payloads and on plays whose mods aged out of the cache.
  rateMod?: string | null;
  // The OD a Difficulty Adjust play set. Absent on older backend payloads.
  daOd?: number | null;
  // The OD of the file an app import was played on, when it is a copy of the
  // chart with a different OD.
  playedOd?: number | null;
  playedAt: string | null;
  source: "top" | "tracked";
  scoreId: number | null;
  /** The Companella import id when the play is an import (its identity is `companella:<id>`). */
  importId?: string;
  // The play's highest non-Overall MSD skillset; a skillset list ranks by one
  // component of every play, so this names what actually drove the play.
  // Optional: older backend payloads predate it.
  topSkillset?: string | null;
}

export interface LivePlayerSkillPlaysPage {
  items: LivePlayerSkillPlay[];
  /** How many plays the active filters leave, which is what `offset` pages. */
  total: number;
  /** The bounded order-cohort total before any filter; absent on older payloads. */
  unfilteredTotal?: number;
  limit: number;
  offset: number;
  /**
   * The keymode's plays the accuracy floor left unrated (`ratingExcluded`),
   * newest first. Present only when the read asked for it (`includeRejected`).
   */
  rejected?: LivePlayerSkillPlay[];
}

/** The clear rules a rated play can fall to, as the backend names them. */
export type LiveDanRejectReason =
  | "chart_unanalyzed"
  | "chart_ineligible"
  | "jumptrill"
  | "chart_vibro"
  | "rate_vibro"
  | "low_od"
  | "ez_windows"
  | "no_accuracy"
  | "no_chart_dan"
  | "chart_repeat_limit"
  | "unverifiable_revision"
  | "chart_disabled"
  | "below_bar";

/** One rated play that credits no dan, with the rule that stopped it. */
export interface LivePlayerDanRejectedPlay {
  play: LivePlayerSkillPlay;
  reason: LiveDanRejectReason;
  /** Null when the chart names no side at this rate, so it shows on both. */
  side: "rc" | "ln" | null;
  chartDan: number | null;
  chartDanLabel: string | null;
  clearAccuracy: number | null;
  bar: number | null;
  /** The lowest accuracy that still credits a decayed dan, below the pass bar. */
  minAccuracy?: number | null;
  /** Only for below_bar: the formula clearAccuracy, bar and minAccuracy are written in. Absent on older payloads. */
  currency?: "stable" | "v2" | null;
  od: number | null;
  /** The tiles it would have been filed under, had it counted. */
  skillsets?: string[];
  /** Only for chart_repeat_limit: the dan this play would have credited. Absent on older payloads. */
  creditedDan?: number;
  /** Only for chart_repeat_limit: the play on the same chart that counts instead. Absent on older payloads. */
  kept?: { rate: number; creditedDan: number };
}

// One credited clear behind a dan estimate: the play, the chart's own dan on
// the side it testifies for, the dan the clear actually credited after the
// accuracy curve (a bonus above the ladder's bar, a decay below it; equal to
// the chart's for a bare pass at the bar), and the accuracy it was judged on
// in that ladder's own currency (stable's 300-weighted accuracy, or ScoreV2's
// for 4K LN), which is not always the accuracy the client displayed.
export interface LivePlayerDanEvidencePlay {
  /** Family influence within the displayed section; absent for multi-tile totals. */
  repeatWeight?: number;
  averagingWeight?: number;
  play: LivePlayerSkillPlay;
  chartDan: number;
  chartDanLabel: string;
  creditedDan: number;
  creditedDanLabel: string;
  clearAccuracy: number;
  /** The formula clearAccuracy is written in. Absent on older payloads. */
  currency?: "stable" | "v2";
  /** The skillset tiles this clear is filed under ("jack", "speed", ...); two
   *  when the rules deliberately share the chart. Absent on older payloads. */
  skillsets?: string[];
  countsTowardDan: boolean;
  /** A registered practice chart set creditedDan outright, not the accuracy
   *  curve; chartDan beside it stays the estimator's own reading. */
  credential?: { level: string; courseName: string };
  /** The stray rule left this clear out of the average behind the estimate. */
  ignoredAsStray?: boolean;
}

export interface LivePlayerDanSkillsetEvidence {
  skillsetClear?: LivePlayerDanCourseEvidence;
  weightedClears?: number;
  id: string;
  clears: number;
  /** headlineCapped: this tile sits further from the anchor tile than the
   *  headline lets one tile pull it, so it moved the headline by the cap only. */
  dan: { rawDan: number; label: string; beyondTable?: boolean; headlineCapped?: boolean } | null;
  plays: LivePlayerDanEvidencePlay[];
}

// The dan course whose clear set this headline. Present only when a verified
// course pass sat above the averaged estimate, which is the whole point of the
// rule: the player passed the exam, so the estimate is floored at what they
// passed rather than at the mean of their skillsets.
export interface LivePlayerDanCourseClear {
  beatmapId: number;
  courseName: string;
  level: string;
  accuracy: number;
  /** Which formula `accuracy` is in; a lazer play displays on the ScoreV2 one,
   *  so it is not always the number the player saw. */
  currency: "stable" | "v2";
  /** The bar it was judged against, so a near-clear can say it fell short. */
  bar: number;
  displayedAccuracy?: number | null;
}

/** The course run behind a floored headline, with the play attached as proof. */
export interface LivePlayerDanCourseEvidence extends LivePlayerDanCourseClear {
  beatmapsetId: number | null;
  title: string;
  artist: string;
  version: string;
  rawDan: number;
  label: string;
  beatmapStatus: string | null;
  scoreId: number | null;
  soloScoreId: number | null;
  legacyScoreId: number | null;
  mods: string[];
  /** The rate mod's speed when it is a lazer custom one (DT at 1.1x). */
  modRate?: number;
  statistics: OsuScoreStatistics | null;
  maxCombo: number | null;
  totalScore: number | null;
  rank: string | null;
  playedAt: string | null;
  hasReplay: boolean | null;
  /** Lazer submissions and stable ones live in different score id spaces, so
   *  this decides which osu! score URL resolves. */
  isLazer: boolean | null;
  /** A run sent through an app or entered by an admin: the card opens it as that import. */
  companella?: { importId: string; replay: boolean; app?: string; video?: string };
}

/** A play on this keymode the rating has not reached yet, with why it waits:
 *  "revision" is a chart that changed on osu! awaiting a fresh check,
 *  "rate_vibro" a vibro check pass, everything else the next rating pass. */
export interface LivePlayerDanPendingPlay {
  play: LivePlayerSkillPlay;
  reason: "revision" | "calc_budget" | "file" | "facts" | "rate_vibro" | "calc" | "next_pass";
}

export interface LivePlayerDanEvidence {
  weightedClears?: number;
  side: "rc" | "ln";
  keyCount: number;
  quorum: number;
  /** The lowest accuracy that credits anything: barAccuracy minus the credit window. */
  minAccuracy: number;
  /** The ladder's own pass bar, where a clear credits the chart's full dan. */
  barAccuracy: number;
  /** Weighted slots each dan averages over. Optional until the backend
   *  that ships it is deployed; readers default to 20. */
  averageWindow?: number;
  dan: { rawDan: number; label: string; clears: number; beyondTable?: boolean; courseClear?: LivePlayerDanCourseClear } | null;
  totalClears: number;
  /** Plays on this keymode the compute has not reached yet; optional until
   *  the backend that ships it is deployed. */
  pendingPlays?: number;
  /** The plays behind pendingPlays, newest first, capped server-side. Absent
   *  until the backend that ships it is deployed. */
  pending?: LivePlayerDanPendingPlay[];
  clears: LivePlayerDanEvidencePlay[];
  skillsets: LivePlayerDanSkillsetEvidence[];
  /** The skillset the headline follows (7K LN: General); null or absent on
   *  sides whose headline is the plain mean of their skillsets. */
  anchorSkillset?: string | null;
  /** Present only when the read asked for it (`includeRejected`). */
  rejected?: LivePlayerDanRejectedPlay[];
  /** How many rejected plays this side has, before the page cap. */
  totalRejected?: number;
  courseClear: LivePlayerDanCourseEvidence | null;
}

import type {
  CountryTopPlay,
  LeanDanEstimate,
  LeanTrackerScore,
  MapsAggregatedBeatmap,
  MapsAggregatedFavourite,
  MapsFarmedEntry,
  MapsFavouriteBeatmapset,
  OsuMod,
  OsuScore,
  OsuScoreStatistics,
  OsuUser,
  SnipeEvent,
} from "./types";

/** Every event name `/api/live` emits. A runtime value (not just a type)
 *  because the cross-tab relay must addEventListener per name to forward the
 *  stream to follower tabs — a name missing here would reach the leader tab
 *  but silently never reach the others. */
export const LIVE_EVENT_NAMES = [
  "hello",
  "heartbeat",
  "status",
  "tracker_score",
  "companella_score",
  "companella_presence",
  "companella_live",
  "score_gain",
  "top_play",
  "maps_farmed_update",
  "snipe",
  "goal_completed",
  "pack_pull",
  "goat_poll",
  "donation_goal",
  "pack_board",
  "job_status",
  "osu_status",
] as const;

export type LiveEventName = (typeof LIVE_EVENT_NAMES)[number];

export type LiveCountryFeatureTier = "indexed" | "maps_warm" | "live" | "snipes";

export interface LiveCountryFeature {
  country: string;
  featureTier: LiveCountryFeatureTier;
  /** Tracked roster members. Undefined only when an older backend answered. */
  rosterSize?: number;
}

export interface LiveCountryFeaturesSnapshot {
  generatedAt: string;
  countries: LiveCountryFeature[];
}

export interface LiveTrackerSnapshot {
  country: string;
  scores: LeanTrackerScore[];
  gains: Record<number, number>;
  fetchedAt: number;
  total?: number;
  offset?: number;
}

export interface LiveTopPlaysSnapshot {
  popoffs: CountryTopPlay[];
  scannedAt: number;
  window: "24h" | "3d" | "7d" | "30d" | "all";
  total?: number;
  page?: number;
  pageSize?: number;
  ppGains?: LiveTopPlaysPpGain[];
}

export type LiveTopPlaysSort = "recent" | "pp" | "gain";
export type LiveTopPlaysDirection = "asc" | "desc";
export type LiveTopPlaysKeyFilter = "all" | "4k" | "other";

export interface LiveTopPlaysPpGain {
  id: number;
  username: string;
  avatar_url: string;
  country_code?: string;
  totalGain: number;
}

export interface LiveSnipesSnapshot {
  events: SnipeEvent[];
  scannedAt: number;
}

export interface LiveSnipeBoardEntry {
  position: number;
  user: { id: number; username: string; avatar_url: string; avatar_accent?: string | null };
  scoreId: number;
  totalScore: number;
  pp: number | null;
  accuracy: number;
  grade: string;
  mods: string[];
  isLazer: boolean;
  hasReplay: boolean;
  endedAt: string;
}

export interface LiveSnipeBoardSnapshot {
  beatmapId: number;
  laneKey: string;
  total: number;
  entries: LiveSnipeBoardEntry[];
}

export interface LiveMapScoreEntry {
  position: number;
  user: { id: number; username: string; avatar_url: string; country_code: string; avatar_accent?: string | null };
  scoreId: number;
  soloScoreId: number | null;
  /** 305-weighted (lazer) accuracy from the judgement counts, for stable plays too. */
  accuracy: number;
  grade: string;
  mods: string[];
  statistics: OsuScoreStatistics | null;
  maxCombo: number | null;
  totalScore: number | null;
  pp: number | null;
  isLazer: boolean;
  hasReplay: boolean;
  playedAt: string | null;
  /** The speed the play ran at: 1, 1.5, 0.75 or a custom rate on the DT and HT boards. */
  rate?: number;
  /** Set on a play sent through an app (Companella, Hashi) instead of osu!; scoreId is then the feed's negative id. */
  companella?: { importId: string; replay: boolean; app?: string; video?: string };
}

/**
 * One mod board of a chart. `usual` is the Scores tab's own mix (nomod, DT
 * and HT at their own rates, with HR, HD, NF and the like); `dt` and `ht` hold
 * those plays at any rate; `mods` are the note mods (IN, HO, NR) the board's
 * plays all carry.
 */
export interface LiveMapBoard {
  speed: "usual" | "dt" | "ht";
  mods: string[];
}

export interface LiveMapScoresSnapshot {
  beatmapId: number;
  total: number;
  entries: LiveMapScoreEntry[];
  /** The asking player's best when it is not among `entries`. */
  self: LiveMapScoreEntry | null;
  /** Players per country on the whole board, on the unfiltered first page only. */
  countries?: Array<{ code: string; count: number }>;
  /** The chart's boards with a player on each, on the unfiltered first page only. */
  boards?: Array<LiveMapBoard & { count: number }>;
}

export type LiveMapsRefreshProgressStatus = "queued" | "running" | "done" | "failed";
export type LiveMapsRefreshProgressStage = "queued" | "fetching" | "persisting" | "done" | "failed";

export interface LiveMapsRefreshProgress {
  country: string;
  status: LiveMapsRefreshProgressStatus;
  stage: LiveMapsRefreshProgressStage;
  percent: number;
  completedUnits: number;
  totalUnits: number;
  farmedCompleted: number;
  farmedTotal: number;
  favouritesCompleted: number;
  favouritesTotal: number;
  message: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export type LiveMapsBrowseTab = "farmed" | "popular" | "favourites";

export interface LiveMapsPageParams {
  tab: LiveMapsBrowseTab;
  page: number;
  pageSize: number;
  key: string;
  beatmapSort: string;
  farmedSort: string;
  dir: string;
  status: string;
  pp: number;
  mod: string;
  q: string;
}

export interface LiveMapsPageValue {
  tab: LiveMapsBrowseTab;
  page: number;
  pageSize: number;
  total: number;
  items: Array<MapsFarmedEntry | MapsAggregatedBeatmap | MapsAggregatedFavourite>;
  generatedAt: string;
  farmedGeneratedAt: string;
  favouritesGeneratedAt: string;
}

export interface LiveMapsPageSnapshot {
  value: LiveMapsPageValue | null;
  generatedAt: string | null;
  refreshedAt: string | null;
  isStale: boolean;
  refreshQueued: boolean;
  progress: LiveMapsRefreshProgress | null;
}

export interface LiveMapsProgressSnapshot {
  progress: LiveMapsRefreshProgress | null;
}

export type LiveMapsPlayersKind = "farmed" | "popular" | "favourite";

export interface LiveMapsDetailsPlayer {
  id: number;
  username: string;
  avatarUrl: string;
  // 1-based rank on the full board, independent of the active search filter.
  rank?: number;
  pp?: number;
  count?: number;
  mods?: string[];
  scoreUrl?: string | null;
  playedAt?: string | null;
}

export interface LiveMapsPlayersSnapshot {
  kind: LiveMapsPlayersKind;
  id: number;
  total: number;
  matched: number;
  page: number;
  pageSize: number;
  players: LiveMapsDetailsPlayer[];
}

export const LIVE_MAPS_PLAYERS_PAGE_SIZE = 50;

// A drawn pick is fully hydrated (~1 KiB), so the Random tab prefetches a batch
// of them and serves rerolls from that buffer instead of round-tripping.
export const RANDOM_DRAW_BATCH_SIZE = 8;

// The request half lives with the URL-param translation it grew out of.
export type { LiveMapsRandomDrawParams };

export interface LiveMapsRandomPick {
  player: {
    id: number;
    username: string;
    avatarUrl: string;
    // The player's unfiltered in-scope favourite total ("N favourites").
    favouriteCount: number;
  };
  beatmapset: MapsFavouriteBeatmapset;
  // Distinct in-scope players who favourited this set, ignoring the draw filters.
  scopeFavCount: number;
}

export interface LiveMapsRandomDrawValue {
  country: string;
  weight: "favourites" | "players";
  // Eligible (player, set) pairs after filters -> "N possible picks".
  totalPicks: number;
  uniqueSets: number;
  picks: LiveMapsRandomPick[];
  generatedAt: string | null;
  favouritesGeneratedAt: string | null;
}

export interface LiveMapsRandomDrawSnapshot {
  value: LiveMapsRandomDrawValue | null;
  generatedAt: string | null;
  refreshedAt: string | null;
  isStale: boolean;
  refreshQueued: boolean;
  progress: LiveMapsRefreshProgress | null;
}

export interface LiveDanEstimateRequest {
  beatmapId: number;
  starRating?: number;
  rate?: number;
}

export interface LiveDanEstimateBatch {
  results: Record<string, LeanDanEstimate | null>;
  pending: string[];
  estimatorVersion: number;
}

export interface LiveRankDelta {
  userId: number;
  globalChange: number | null;
  countryChange: number | null;
  oldGlobalRank: number | null;
  oldCountryRank: number | null;
  capturedAt: string;
}

export interface LiveRankDeltaSnapshot {
  country: string;
  windowDays: number;
  targetAt: string;
  deltas: Record<number, LiveRankDelta>;
}

export interface LivePlayerProfileSnapshot {
  user: OsuUser;
  bestScores: OsuScore[];
  /* Every keymode with a tracked pp play, ascending. Optional because a
     response cached before the backend started sending it has no such field,
     and the profile page falls back to asking for them on their own. */
  keymodeKeyCounts?: number[];
  /* Plays per keymode, same order as `keymodeKeyCounts` and optional for the
     same reason. What the profile's keymode chips rank by, so the chips that
     stay inline are picked once rather than shuffled when the tail lands. */
  keymodePlayCounts?: { keyCount: number; count: number }[];
  fetchedAt: string;
  userFetchedAt: string;
  isStale: boolean;
  projection: {
    appliedTopPlayEvents: number;
    appliedRecentScores: number;
    projectedPp: number | null;
    basePp: number | null;
    provenanceByScoreId: Record<number, "osu_snapshot" | "live_top_play_event" | "tracked_recent_score">;
  };
}

export interface LivePlayerProfileSection<T> {
  userId: number;
  section: "about" | "recent";
  payload: T;
  fetchedAt: string;
  isStale: boolean;
  /** Recent only: the player's Companella imports, newest first. Kept apart
   *  from `payload` so nothing that reads osu! plays picks them up. */
  imports?: LeanTrackerScore[];
}

export interface LivePlayerReplayScoresPage {
  items: OsuScore[];
  total: number;
  limit: number;
  offset: number;
}

export type LivePlayerRecentSource = "tracked" | "osu";

export interface LivePlayerAboutPayload {
  html: string | null;
  /** Raw BBCode source of the page; absent on payloads cached before it was added. */
  raw?: string | null;
  /** A restricted player's own page, written here: no html, render `raw`. */
  own?: boolean;
}

/** Pattern id -> 0..1 intensity. Ids come from the backend's dan estimator
 * families (stream, jumpstream, handstream, jack, chordjack, stamina, tech)
 * plus ln and its 7K subtypes; the record stays open so new backend families
 * render without frontend changes. */
export type LivePlayerActivityPatterns = Record<string, number>;

export interface LivePlayerActivitySkillReadout {
  patterns: LivePlayerActivityPatterns;
  analyzedPlays: number;
  totalPlays: number;
  keyModes: LivePlayerActivityKeyModeSkillReadout[];
}

export type LivePlayerActivityPrimarySkill = string;

export interface LivePlayerActivitySkillVector {
  primary: LivePlayerActivityPrimarySkill;
  patterns: LivePlayerActivityPatterns;
}

export interface LivePlayerActivityKeyModeSkillReadout {
  keyCount: number | null;
  patterns: LivePlayerActivityPatterns;
  analyzedPlays: number;
  totalPlays: number;
}

export interface LivePlayerActivityMap {
  key: string;
  beatmapId: number;
  beatmapsetId: number | null;
  title: string;
  artist: string;
  version: string;
  coverUrl: string | null;
  plays: number;
  accuracy: number | null;
  pp: number | null;
  rank: string | null;
  /** The mods of the day's best play on the map, as osu! sends them. */
  mods?: OsuMod[];
  keyCount: number | null;
  skills: LivePlayerActivitySkillVector | null;
  /** What the day's best play's details card reads; absent where no play was kept. */
  play?: LivePlayerActivityMapPlay | null;
}

export interface LivePlayerActivityMapPlay {
  soloScoreId: number | null;
  /** Set when the play also has a legacy id, which makes it a stable score. */
  legacyScoreId: number | null;
  isLazer: boolean | null;
  hasReplay: boolean | null;
  maxCombo: number | null;
  totalScore: number | null;
  statistics: OsuScoreStatistics | null;
  playedAt: string | null;
  /** Set when the best play came through an app. */
  companella?: OsuScore["companella"];
}

export interface LivePlayerActivityTimelineSegment {
  key: string;
  sessionIndex: number;
  startAt: string;
  endAt: string;
  playCount: number;
  keyCount: number | null;
  primarySkill: LivePlayerActivityPrimarySkill;
  patterns: LivePlayerActivityPatterns;
}

export interface LivePlayerActivityDay {
  date: string;
  scoreCount: number;
  passedCount: number;
  sessionCount: number;
  mapCount: number;
  maps: LivePlayerActivityMap[];
  skills: LivePlayerActivitySkillReadout | null;
  timeline: LivePlayerActivityTimelineSegment[];
}

export interface LivePlayerActivitySnapshot {
  available: boolean;
  isTracked: boolean;
  /** Retained history is being repaired; the current calendar can already render. */
  refreshPending?: boolean;
  userId: number;
  country: string | null;
  /** IANA timezone the backend used to bucket days (the player country's local time). */
  timezone?: string;
  year: number;
  availableYears: number[];
  totalScores: number;
  activeDays: number;
  totalSessions: number;
  typicalSession: number;
  currentStreak: number;
  generatedAt: string;
  days: LivePlayerActivityDay[];
}

export function getLiveBackendUrl(): string | null {
  const value = import.meta.env.VITE_LIVE_BACKEND_URL || import.meta.env.LIVE_BACKEND_URL;
  if (typeof value !== "string" || value.trim() === "") return null;
  return value.replace(/\/+$/, "");
}

/* The Cloudflare-cached host in front of the same backend, for immutable public
   bytes (song audio, set bundles, public skin files). Falls back to the live
   backend itself when unset. */
export function getAssetsBaseUrl(): string | null {
  const value = import.meta.env.VITE_ASSETS_URL;
  if (typeof value === "string" && value.trim() !== "") return value.trim().replace(/\/+$/, "");
  return getLiveBackendUrl();
}

export function isLiveBackendConfigured(): boolean {
  return getLiveBackendUrl() !== null;
}

export function getServerLiveBackendUrl(): string | null {
  const value = process.env.LIVE_BACKEND_URL || process.env.VITE_LIVE_BACKEND_URL;
  if (typeof value !== "string" || value.trim() === "") return null;
  return value.replace(/\/+$/, "");
}

function normalizeAdminPath(input: unknown): string {
  if (typeof input !== "string") throw new Error("Invalid server admin path.");
  const url = new URL(input, "http://live-backend.local");
  const path = `${url.pathname}${url.search}`;
  const exact = new Set([
    "/api/admin/clear-failed-jobs",
    "/api/admin/pause-workers",
    "/api/admin/resume-workers",
    "/api/admin/run-retention",
    "/api/admin/osc-smoke",
    "/api/admin/run-osc-backfill",
    "/api/admin/osu-file-backfill/start",
    "/api/admin/osu-file-backfill/cancel",
    "/api/admin/discord/register-commands",
    "/api/admin/discord/register-emojis",
    "/api/admin/discord/register-emojis?force=1",
    "/api/admin/rebuild-collections",
  ]);
  if (exact.has(path)) return path;
  if (url.pathname === "/api/admin/discord/remove-subscription") {
    const id = url.searchParams.get("id");
    if (id && /^\d+$/.test(id)) return `/api/admin/discord/remove-subscription?id=${id}`;
  }
  if (url.pathname === "/api/admin/refresh-roster") {
    const country = url.searchParams.get("country");
    if (country && /^[A-Za-z]{2}$/.test(country)) return `/api/admin/refresh-roster?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/catch-up-country") {
    const country = url.searchParams.get("country");
    if (country && /^[A-Za-z]{2}$/.test(country)) return `/api/admin/catch-up-country?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/pause-country" || url.pathname === "/api/admin/resume-country") {
    const country = url.searchParams.get("country");
    if (country && /^[A-Za-z]{2}$/.test(country)) return `${url.pathname}?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/set-country-status") {
    const country = url.searchParams.get("country");
    const status = url.searchParams.get("status");
    const validStatus = status === "active" || status === "warm" || status === "paused";
    if (country && /^[A-Za-z]{2}$/.test(country) && validStatus) {
      return `/api/admin/set-country-status?country=${country.toUpperCase()}&status=${status}`;
    }
  }
  if (url.pathname === "/api/admin/delete-country") {
    const country = url.searchParams.get("country");
    if (country && /^[A-Za-z]{2}$/.test(country)) return `/api/admin/delete-country?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/add-country") {
    const country = url.searchParams.get("country");
    if (country && /^[A-Za-z]{2}$/.test(country)) return `/api/admin/add-country?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/refresh-maps") {
    const country = url.searchParams.get("country");
    // Global is a valid maps scope (it merges every country's snapshot).
    if (country && /^([A-Za-z]{2}|GLOBAL)$/i.test(country)) return `/api/admin/refresh-maps?country=${country.toUpperCase()}`;
  }
  if (url.pathname === "/api/admin/set-country-tier") {
    const country = url.searchParams.get("country");
    const tier = url.searchParams.get("tier");
    const validTier = tier === "indexed" || tier === "maps_warm" || tier === "live" || tier === "snipes";
    if (country && /^[A-Za-z]{2}$/.test(country) && validTier) {
      return `/api/admin/set-country-tier?country=${country.toUpperCase()}&tier=${tier}`;
    }
  }
  throw new Error("Unsupported server admin action.");
}

export const runLiveBackendAdminAction = createServerFn({ method: "POST" })
  .validator((data: { path?: unknown }) => ({
    path: normalizeAdminPath(data?.path),
  }))
  .handler(async ({ data }): Promise<{ ok: boolean; body: string | null }> => {
    await requireAdminAccess("Server admin action");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const response = await fetch(`${base}${data.path}`, {
      method: "POST",
      headers,
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) as Record<string, unknown> : null;
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for ${data.path}`;
      throw new Error(message);
    }
    return { ok: true, body: text || null };
  });

export const fetchLiveBackendAdminStatus = createServerFn({ method: "GET" })
  .validator((data: { country?: unknown } | undefined) => {
    const rawCountry = typeof data?.country === "string" ? data.country.trim().toUpperCase() : "";
    return { country: /^([A-Z]{2}|GLOBAL)$/.test(rawCountry) ? rawCountry : null };
  })
  .handler(async ({ data }): Promise<any> => {
    await requireAdminAccess("Server admin status");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const query = data.country ? `?country=${encodeURIComponent(data.country)}` : "";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/status${query}`, { headers, signal: controller.signal });
      if (response.status === 404) {
        // Rolling-deploy fallback for a backend old enough to predate
        // /api/admin/status. Carries the same bearer: /api/status is admin-only
        // now, and on an older backend the header is simply ignored.
        response = await fetch(`${base}/api/status`, { headers, signal: controller.signal });
      }
    } catch (err) {
      if (isAbortError(err)) {
        throw new Error(`Server admin status timed out after ${Math.round(LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS / 1000)}s.`);
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    const body = await response.json() as any;
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/status`;
      throw new Error(message);
    }
    return body;
  });

export interface LiveBackendStorageBreakdown {
  tables: Array<{ name: string; bytes: number }>;
  tableBytes: number;
  fileBytes: number | null;
  walBytes: number | null;
  /** The .osu artifacts database and its WAL; absent from older backends. */
  osuArtifactsBytes?: number | null;
  osuArtifactsWalBytes?: number | null;
  maxBytes: number;
  capturedAt: string;
}

export interface LiveBackendStorageBreakdownResponse {
  storage: LiveBackendStorageBreakdown | null;
  scanning?: boolean;
  stale?: boolean;
}

// Per-table DB storage for the admin storage modal. Admin-gated; the token is
// injected server-side (never in the browser), mirroring fetchLiveBackendAdminStatus.
export const fetchLiveBackendStorageBreakdown = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendStorageBreakdownResponse> => {
    await requireAdminAccess("Server storage breakdown");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/storage-breakdown`, { headers, signal: controller.signal });
    } catch (err) {
      if (isAbortError(err)) throw new Error("Storage breakdown timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    const body = await response.json() as LiveBackendStorageBreakdownResponse & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/storage-breakdown`;
      throw new Error(message);
    }
    return { storage: body.storage ?? null, scanning: !!body.scanning, stale: !!body.stale };
  });

export type LiveBackendSweepStatus = "done" | "running" | "stalled" | "pending" | "unknown";

// Live progress of a cursor chain, read from its job rows (see
// backend/src/features/sweeps-status.ts readChainProgress).
export interface LiveBackendSweepChain {
  cursor: number;
  pass: string | null;
  passIndex: number | null;
  passCount: number | null;
  unit: string | null;
  done: number | null;
  total: number | null;
  ratePerHour: number | null;
  etaAt: string | null;
  startedAt: string | null;
  lastChunkAt: string | null;
  chunksLastHour: number;
  inFlight: number;
}

export interface LiveBackendSweep {
  id: string;
  label: string;
  description: string;
  kind: "one-time" | "recurring";
  status: LiveBackendSweepStatus;
  progress?: Record<string, number>;
  updatedAt?: string | null;
  detail?: string | null;
  chain?: LiveBackendSweepChain | null;
}

export interface LiveBackendSweepsResponse {
  sweeps: LiveBackendSweep[];
}

// Status of the backend's long-running background sweeps (done-key/self-chaining
// jobs coordinated through live_meta) for the admin Sweeps section. Admin-gated;
// the token is injected server-side (never in the browser), mirroring
// fetchLiveBackendStorageBreakdown. Returns null when the backend predates the
// endpoint (404).
export const fetchLiveBackendSweeps = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendSweepsResponse | null> => {
    await requireAdminAccess("Server sweeps status");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/sweeps`, { headers, signal: controller.signal });
    } catch (err) {
      if (isAbortError(err)) throw new Error("Sweeps status timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 404) return null;
    const body = await response.json() as LiveBackendSweepsResponse & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/sweeps`;
      throw new Error(message);
    }
    return { sweeps: Array.isArray(body.sweeps) ? body.sweeps : [] };
  });

export interface LiveBackendVpsServer {
  id: number;
  name: string;
  status: string;
  created: string;
  type: string;
  cores: number;
  memoryGb: number;
  diskGb: number;
  cpuType: string | null;
  architecture: string | null;
  os: string | null;
  location: { name: string; city: string | null; country: string | null };
  ipv4: string | null;
  ipv6: string | null;
  backups: boolean;
  priceMonthly: number;
  traffic: {
    outgoingBytes: number | null;
    ingoingBytes: number | null;
    includedBytes: number | null;
    projectedOutgoingBytes: number | null;
    pricePerTb: number | null;
  };
}

export interface LiveBackendVpsCostItem {
  kind: "server" | "backups" | "ipv4" | "volume" | "snapshots" | "traffic";
  label: string;
  monthToDate: number;
  projected: number;
}

export type LiveBackendVpsUsage =
  | {
    configured: true;
    fetchedAt: string;
    currency: string;
    vatRate: number;
    period: { start: string; end: string; elapsed: number };
    servers: LiveBackendVpsServer[];
    costs: LiveBackendVpsCostItem[];
    monthToDate: number;
    projected: number;
  }
  | { configured: false };

export type LiveBackendVpsMetricsRange = "24h" | "7d" | "30d";

export type LiveBackendVpsMetrics =
  | {
    configured: true;
    serverId: number;
    range: LiveBackendVpsMetricsRange;
    stepSec: number;
    series: Record<"cpu" | "netIn" | "netOut" | "diskRead" | "diskWrite", Array<[number, number]>>;
  }
  | { configured: false };

async function fetchAdminJson<T>(path: string, label: string): Promise<T | null> {
  const base = getServerLiveBackendUrl();
  if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
  const headers: HeadersInit = {};
  if (process.env.LIVE_ADMIN_TOKEN) {
    headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
  }
  const controller = new AbortController();
  // The backend waits on the Hetzner API, so allow it a little longer than status.
  const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS + 10_000);
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { headers, signal: controller.signal });
  } catch (err) {
    if (isAbortError(err)) throw new Error(`${label} timed out.`);
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  if (response.status === 404) return null;
  const body = await response.json() as T & { error?: unknown };
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body
      ? String((body as { error?: unknown }).error)
      : `Server ${response.status} for ${path}`;
    throw new Error(message);
  }
  return body;
}

// Hetzner Cloud usage (traffic, the month's spend, server facts) for the admin
// VPS tab. Returns null when the backend predates the endpoint.
export const fetchLiveBackendVps = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendVpsUsage | null> => {
    await requireAdminAccess("VPS usage");
    return await fetchAdminJson<LiveBackendVpsUsage>("/api/admin/vps", "VPS usage");
  });

export const fetchLiveBackendVpsMetrics = createServerFn({ method: "GET" })
  .validator((data: { serverId: number; range: LiveBackendVpsMetricsRange }) => ({
    serverId: Math.max(0, Math.trunc(Number(data.serverId) || 0)),
    range: data.range === "7d" || data.range === "30d" ? data.range : "24h" as LiveBackendVpsMetricsRange,
  }))
  .handler(async ({ data }): Promise<LiveBackendVpsMetrics | null> => {
    await requireAdminAccess("VPS metrics");
    return await fetchAdminJson<LiveBackendVpsMetrics>(
      `/api/admin/vps/metrics?server=${data.serverId}&range=${data.range}`,
      "VPS metrics",
    );
  });

export interface LiveBackendOsuDirectBudget {
  family: 4 | 6;
  ip: string | null;
  hourly: { limit: number; used: number; remaining: number } | null;
  daily: { limitBytes: number; usedBytes: number; remainingBytes: number; resetAt: number | null } | null;
  error: string | null;
}

export interface LiveBackendMirrorHealth {
  source: string;
  served1h: number;
  failed1h: number;
  served24h: number;
  failed24h: number;
  cooldowns: Array<{ role: string; untilMs: number; reason: string | null }>;
  lastFailure: { atMs: number; role: string; detail: string | null } | null;
}

export interface LiveBackendMapDownloads {
  generatedAt: number;
  osuDirect: { checkedAt: number; defaultFamily: 4 | 6 | null; budgets: LiveBackendOsuDirectBudget[] };
  mirrors: LiveBackendMirrorHealth[];
  songFailures: {
    last1h: number;
    last24h: number;
    recent: Array<{ atMs: number; beatmapsetId: string | null; detail: string | null }>;
  };
  osuFileLane: { usedLastMinute: number; targetPerMinute: number; hardPerMinute: number; calls24h: number; failed24h: number };
}

// The admin "Map downloads" card: osu.direct's per-IP budget, mirror health,
// songs no mirror served and the .osu download lane. Admin-gated; the token is
// injected server-side, mirroring fetchLiveBackendSweeps. Returns null
// when the backend predates the endpoint.
export interface LiveBackendPartnerUsageDay {
  day: string;
  requests: number;
  notFound: number;
  rateLimited: number;
}

export interface LiveBackendPartnerUsage {
  partner: string;
  configured: boolean;
  lastSeenAt: number | null;
  lastPath: string | null;
  today: number;
  last7Days: number;
  last30Days: number;
  total: number;
  days: LiveBackendPartnerUsageDay[];
}

export interface LiveBackendPartnerUsageReport {
  ratePerMinute: number;
  partners: LiveBackendPartnerUsage[];
  capturedAt: number;
}

// Partner API use per key, for the admin card. Admin-gated, token injected
// server-side. Returns null when the backend predates the endpoint.
export const fetchLiveBackendPartnerUsage = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendPartnerUsageReport | null> => {
    await requireAdminAccess("Server partner usage");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/partner-usage`, { headers, signal: controller.signal });
    } catch (err) {
      if (isAbortError(err)) throw new Error("Partner usage timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 404) return null;
    const body = await response.json() as LiveBackendPartnerUsageReport & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/partner-usage`;
      throw new Error(message);
    }
    return { ...body, partners: Array.isArray(body.partners) ? body.partners : [] };
  });

export const fetchLiveBackendMapDownloads = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendMapDownloads | null> => {
    await requireAdminAccess("Server map downloads");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/map-downloads`, { headers, signal: controller.signal });
    } catch (err) {
      if (isAbortError(err)) throw new Error("Map downloads timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 404) return null;
    const body = await response.json() as LiveBackendMapDownloads & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/map-downloads`;
      throw new Error(message);
    }
    return body;
  });

export type LiveBackendTableCell = string | number | boolean | null;

export interface LiveBackendTablePreview {
  table: string;
  columns: Array<{ name: string; type: string }>;
  totalRows: number;
  limit: number;
  offset: number;
  rows: Array<Record<string, LiveBackendTableCell>>;
}

// One page of rows from a single backend table, for the storage modal's table
// browser. Admin-gated; the token is injected server-side (never in the
// browser), mirroring fetchLiveBackendStorageBreakdown.
export const fetchLiveBackendTableRows = createServerFn({ method: "GET" })
  .validator((data: { table?: unknown; limit?: unknown; offset?: unknown; search?: unknown }) => {
    const table = typeof data?.table === "string" ? data.table.trim() : "";
    if (!/^[A-Za-z0-9_]+$/.test(table)) throw new Error("Invalid table name.");
    const limit = Math.min(Math.max(Math.trunc(Number(data?.limit)) || 25, 1), 100);
    const offset = Math.max(Math.trunc(Number(data?.offset)) || 0, 0);
    const search = typeof data?.search === "string" ? data.search.trim().slice(0, 100) : "";
    return { table, limit, offset, search };
  })
  .handler(async ({ data }): Promise<LiveBackendTablePreview | null> => {
    await requireAdminAccess("Server table rows");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const params = new URLSearchParams({
      table: data.table,
      limit: String(data.limit),
      offset: String(data.offset),
    });
    if (data.search) params.set("search", data.search);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${base}/api/admin/table-rows?${params.toString()}`, { headers, signal: controller.signal });
    } catch (err) {
      if (isAbortError(err)) throw new Error("Table read timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 404) return null;
    const body = await response.json() as LiveBackendTablePreview & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/table-rows`;
      throw new Error(message);
    }
    return body;
  });

export interface LiveBackendUserActiveResult {
  ok: boolean;
  userId: number;
  username: string | null;
  active: boolean;
  untrackedRosters?: number;
  deletedJobs?: number;
  retrackedRosters?: number;
}

// Admin soft-deactivate / reactivate for a single player (the reversible
// "delete this cheater" button). Admin-gated; the token is injected server-side.
// Accepts a user id or a username; the backend resolves and 404s if unknown.
export const setLiveBackendUserActive = createServerFn({ method: "POST" })
  .validator((data: { userId?: unknown; username?: unknown; active?: unknown }) => {
    const userId = Number(data?.userId);
    const username = typeof data?.username === "string" ? data.username.trim().slice(0, 60) : "";
    if ((!Number.isInteger(userId) || userId <= 0) && !username) {
      throw new Error("Provide a user id or username.");
    }
    return {
      userId: Number.isInteger(userId) && userId > 0 ? userId : null,
      username: username || null,
      active: data?.active === true,
    };
  })
  .handler(async ({ data }): Promise<LiveBackendUserActiveResult> => {
    await requireAdminAccess("Server set user active");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = { "content-type": "application/json" };
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const response = await fetch(`${base}/api/admin/set-user-active`, {
      method: "POST",
      headers,
      body: JSON.stringify({ userId: data.userId, username: data.username, active: data.active }),
    });
    const body = await response.json() as LiveBackendUserActiveResult & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/set-user-active`;
      if (message === "user_not_found") throw new Error("No user with that id or username.");
      if (message === "user_permanently_wiped") throw new Error("This user was permanently purged and cannot be reactivated.");
      throw new Error(message);
    }
    return body;
  });

export interface LiveBackendUserWipeResult {
  ok: boolean;
  userId: number;
  username: string | null;
  untrackedRosters?: number;
  deletedJobs?: number;
  deleted: Record<string, number>;
  updated: Record<string, number>;
}

export interface LiveBackendUserWipePreview {
  ok: boolean;
  userId: number;
  username: string;
  avatarUrl: string;
  countryCode: string | null;
  active: boolean;
  impact: {
    trackerScores: number;
    snipeEvents: number;
    mapRows: number;
    packHoldings: number;
    packOwners: number;
    packCopies: number;
    accountDataRows: number;
  };
  canWipe: boolean;
}

export const previewLiveBackendUserWipe = createServerFn({ method: "POST" })
  .validator((data: { query?: unknown }) => {
    const query = typeof data?.query === "string" ? data.query.trim().slice(0, 120) : "";
    if (!query) throw new Error("Enter a username, #user-id, or id:user-id.");
    return { query };
  })
  .handler(async ({ data }): Promise<LiveBackendUserWipePreview> => {
    await requireAdminAccess("Preview server user wipe");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = { "content-type": "application/json" };
    if (process.env.LIVE_ADMIN_TOKEN) headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    const response = await fetch(`${base}/api/admin/wipe-user-preview`, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
    });
    const body = await response.json() as LiveBackendUserWipePreview & { error?: unknown };
    if (!response.ok) {
      const code = String(body?.error ?? `Server ${response.status}`);
      if (code === "user_not_found") throw new Error("No tracked user matches that username or ID.");
      if (code === "ambiguous_username") throw new Error("More than one stored account has that username; use # followed by the exact osu! user ID.");
      throw new Error(code);
    }
    return body;
  });

// Admin hard purge: deactivates the player AND permanently deletes their
// board/score projection rows (farmed scores, snipe boards, top scores, key
// stats, skill ratings, feedback marks) plus the cached profile snapshot,
// activity heatmap and top-play events that would otherwise keep rendering
// them. The destructive request accepts only the immutable id returned by the
// preview plus the exact previewed username and confirmation phrase.
export const wipeLiveBackendUserData = createServerFn({ method: "POST" })
  .validator((data: { userId?: unknown; expectedUsername?: unknown; confirmation?: unknown }) => {
    const userId = Number(data?.userId);
    const expectedUsername = typeof data?.expectedUsername === "string" ? data.expectedUsername.slice(0, 120) : "";
    const confirmation = typeof data?.confirmation === "string" ? data.confirmation : "";
    if (!Number.isSafeInteger(userId) || userId <= 0 || !expectedUsername || confirmation !== `WIPE ${userId}`) {
      throw new Error("Preview the account again before wiping it.");
    }
    return {
      userId,
      expectedUsername,
      confirmation,
    };
  })
  .handler(async ({ data }): Promise<LiveBackendUserWipeResult> => {
    await requireAdminAccess("Server wipe user data");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = { "content-type": "application/json" };
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const response = await fetch(`${base}/api/admin/wipe-user-data`, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
    });
    const body = await response.json() as LiveBackendUserWipeResult & { error?: unknown };
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `Server ${response.status} for /api/admin/wipe-user-data`;
      if (message === "user_not_found") throw new Error("That previewed user no longer exists.");
      if (message === "user_changed_since_preview") throw new Error("The stored username changed after preview; preview the account again.");
      if (message === "user_has_account_data") throw new Error("Wipe refused: this account has login-owned data. This control is only for tracked-only banned accounts.");
      if (message === "invalid_confirmation") throw new Error("Invalid wipe confirmation; preview the account again.");
      throw new Error(message);
    }
    return body;
  });

export interface DiscordPublicInfo {
  configured: boolean;
  applicationId: string | null;
  inviteUrl: string | null;
  feedsEnabled: boolean;
  commands: Array<{ name: string; description: string }>;
  // Set when the backend did not answer (a deploy restart, an outage), so the
  // page can say so instead of showing the setup steps for an unconfigured bot.
  unreachable?: boolean;
}

// Public Discord info (no secrets) for the /discord tool page. Proxies the
// backend's public /api/discord/info; returns a "not configured" shape when the
// live backend is unset or unreachable so the page can still render setup help.
export const fetchDiscordPublicInfo = createServerFn({ method: "GET" })
  .handler(async (): Promise<DiscordPublicInfo> => {
    const offline: DiscordPublicInfo = { configured: false, applicationId: null, inviteUrl: null, feedsEnabled: false, commands: [] };
    const unreachable: DiscordPublicInfo = { ...offline, unreachable: true };
    const base = getServerLiveBackendUrl();
    if (!base) return offline;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch(`${base}/api/discord/info`, { signal: controller.signal });
      if (!response.ok) return unreachable;
      return await response.json() as DiscordPublicInfo;
    } catch {
      return unreachable;
    } finally {
      clearTimeout(timeout);
    }
  });

// Admin-only Discord status (recent interactions, subscriptions). Requires admin.
export const fetchDiscordAdminStatus = createServerFn({ method: "GET" })
  .handler(async (): Promise<any> => {
    await requireAdminAccess("Discord admin status");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    try {
      const response = await fetch(`${base}/api/admin/discord/status`, { headers, signal: controller.signal });
      const body = await response.json() as any;
      if (!response.ok) {
        const message = body && typeof body === "object" && "error" in body
          ? String((body as { error?: unknown }).error)
          : `Server ${response.status} for /api/admin/discord/status`;
        throw new Error(message);
      }
      return body;
    } catch (err) {
      if (isAbortError(err)) throw new Error("Discord admin status timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  });

// Admin-only: which Discord servers the bot is a member of (live from Discord).
// Separate from the status fetch so it isn't hit on every status poll.
export const fetchDiscordGuilds = createServerFn({ method: "GET" })
  .handler(async (): Promise<any> => {
    await requireAdminAccess("Discord guild list");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = {};
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS);
    try {
      const response = await fetch(`${base}/api/admin/discord/guilds`, { headers, signal: controller.signal });
      const body = await response.json() as any;
      if (!response.ok) {
        const message = body && typeof body === "object" && "error" in body
          ? String((body as { error?: unknown }).error)
          : `Server ${response.status} for /api/admin/discord/guilds`;
        throw new Error(message);
      }
      return body;
    } catch (err) {
      if (isAbortError(err)) throw new Error("Discord guild list timed out.");
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  });

// Admin-only bot playground (local backends only): runs a fake interaction or
// feed post through the bot's real handlers and returns the reply body.
export const runDiscordPlayground = createServerFn({ method: "POST" })
  .validator((data: { action?: unknown; body?: unknown }) => ({
    action: data?.action === "interaction" || data?.action === "feed" || data?.action === "sample-dms" ? data.action : "info",
    body: data?.body && typeof data.body === "object" ? data.body as Record<string, unknown> : {},
  }))
  .handler(async ({ data }): Promise<any> => {
    await requireAdminAccess("Discord playground");
    if (data.action === "sample-dms") {
      // Always to the signed-in admin's own Discord, never someone picked in the page.
      const { readCurrentAuth } = await import("./auth-server");
      const viewerId = (await readCurrentAuth()).viewer?.id;
      if (!viewerId) throw new Error("Sign in with osu! to get the sample DMs.");
      data.body = { country: data.body.country, osuUserId: viewerId };
    }
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.LIVE_ADMIN_TOKEN) {
      headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    }
    const path = data.action === "info" ? "/api/admin/discord/playground" : `/api/admin/discord/playground/${data.action}`;
    const response = await fetch(`${base}${path}`, {
      method: data.action === "info" ? "GET" : "POST",
      headers,
      body: data.action === "info" ? undefined : JSON.stringify(data.body),
    });
    const body = await response.json().catch(() => null) as any;
    if (!response.ok) {
      throw new Error(body && typeof body === "object" && "error" in body ? String(body.error) : `Server ${response.status} for ${path}`);
    }
    return body;
  });

export type LiveBackendStatus = "ok" | "offline";

export interface LiveBackendBootstrap {
  status: LiveBackendStatus;
  countryFeatures: LiveCountryFeaturesSnapshot | null;
}

const LIVE_BACKEND_ADMIN_STATUS_TIMEOUT_MS = 30_000;
const LIVE_BACKEND_BOOTSTRAP_TIMEOUT_MS = 1_000;
const SERVER_BOOTSTRAP_CACHE_TTL_MS = 30_000;

async function loadLiveBackendBootstrap(): Promise<LiveBackendBootstrap> {
  const base = getServerLiveBackendUrl();
  if (!base) return { status: "offline", countryFeatures: null };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_BOOTSTRAP_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/countries/features`, { signal: controller.signal });
    const body = await response.json() as Partial<LiveCountryFeaturesSnapshot>;
    if (!response.ok || !Array.isArray(body.countries)) {
      return { status: "offline", countryFeatures: null };
    }
    return {
      status: "ok",
      countryFeatures: {
        generatedAt: typeof body.generatedAt === "string" ? body.generatedAt : new Date().toISOString(),
        countries: body.countries
          .filter((entry): entry is LiveCountryFeature =>
            !!entry &&
            typeof entry === "object" &&
            typeof entry.country === "string" &&
            isCountryFeatureTier((entry as Partial<LiveCountryFeature>).featureTier),
          )
          .map((entry) => ({
            country: entry.country.toUpperCase().slice(0, 2),
            featureTier: entry.featureTier,
            ...(Number.isFinite(entry.rosterSize) ? { rosterSize: Number(entry.rosterSize) } : {}),
          })),
      },
    };
  } catch (error) {
    if (isAbortError(error)) return { status: "ok", countryFeatures: null };
    return { status: "offline", countryFeatures: null };
  } finally {
    clearTimeout(timeout);
  }
}

// Country features are identical for every visitor, but the root context used to
// round-trip to the server for them on every SSR request (twice: once
// directly and once via getInitialCountry). Memoize per server instance:
// successful results are reused for a short window, concurrent callers share one
// in-flight request, and failures are never cached so recovery stays immediate.
let serverBootstrapCache: { value: LiveBackendBootstrap; expiresAt: number } | null = null;
let serverBootstrapInflight: Promise<LiveBackendBootstrap> | null = null;

export const fetchLiveBackendBootstrap = createServerFn({ method: "GET" })
  .handler(async (): Promise<LiveBackendBootstrap> => {
    if (serverBootstrapCache && serverBootstrapCache.expiresAt > Date.now()) {
      return serverBootstrapCache.value;
    }
    if (!serverBootstrapInflight) {
      serverBootstrapInflight = loadLiveBackendBootstrap()
        .then((value) => {
          if (value.status === "ok" && value.countryFeatures) {
            serverBootstrapCache = { value, expiresAt: Date.now() + SERVER_BOOTSTRAP_CACHE_TTL_MS };
          }
          return value;
        })
        .finally(() => {
          serverBootstrapInflight = null;
        });
    }
    return serverBootstrapInflight;
  });

function isAbortError(error: unknown): boolean {
  return !!error && typeof error === "object" && "name" in error && error.name === "AbortError";
}

const LIVE_BACKEND_ACTIVATE_TIMEOUT_MS = 2_500;

// Registers a geo-detected but never-tracked country on the server so a
// visit from it starts tracking right away (active status, live tier). The
// visitor's forwarded IP is passed through so the backend's activation rate
// limits key on the visitor instead of this server. Server-side only.
export async function activateLiveCountryOnServer(country: string, forwardedFor?: string | null): Promise<boolean> {
  const base = getServerLiveBackendUrl();
  if (!base) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_BACKEND_ACTIVATE_TIMEOUT_MS);
  try {
    const headers: HeadersInit = {};
    if (forwardedFor) headers["x-forwarded-for"] = forwardedFor;
    const response = await fetch(`${base}/api/countries/activate?country=${encodeURIComponent(country)}`, {
      method: "POST",
      headers,
      signal: controller.signal,
    });
    if (!response.ok) return false;
    // The memoized bootstrap predates this registration; drop it so the next
    // request sees the new registry row instead of bouncing back to Global.
    serverBootstrapCache = null;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export const fetchLivePlayerCachedProfileSnapshot = createServerFn({ method: "GET" })
  .validator((data: { key?: unknown }) => {
    if (typeof data?.key !== "string" || !data.key.trim()) throw new Error("Invalid profile key.");
    return { key: data.key.trim().slice(0, 120) };
  })
  .handler(async ({ data }): Promise<LivePlayerProfileSnapshot | null> => {
    const base = getServerLiveBackendUrl();
    if (!base) return null;
    const response = await fetch(`${base}/api/profiles/${encodeURIComponent(data.key)}/cached-snapshot`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Server ${response.status} for cached profile snapshot`);
    return response.json() as Promise<LivePlayerProfileSnapshot>;
  });

export const fetchLivePlayerRecentScores = createServerFn({ method: "GET" })
  .validator((data: { userId?: unknown; source?: unknown }) => {
    const userId = Number(data?.userId);
    if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
    const source = data?.source === "osu" ? "osu" : "tracked";
    return { userId, source };
  })
  .handler(async ({ data }): Promise<LivePlayerProfileSection<OsuScore[]> | null> => {
    const base = getServerLiveBackendUrl();
    if (!base) return null;
    const query = data.source === "osu" ? "?source=osu" : "";
    const response = await fetch(`${base}/api/profiles/${data.userId}/recent${query}`);
    if (!response.ok) throw new Error(`Server ${response.status} for profile recent scores`);
    return response.json() as Promise<LivePlayerProfileSection<OsuScore[]>>;
  });

export const fetchLivePlayerAbout = createServerFn({ method: "GET" })
  .validator((data: { userId?: unknown }) => {
    const userId = Number(data?.userId);
    if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
    return { userId };
  })
  .handler(async ({ data }): Promise<LivePlayerProfileSection<LivePlayerAboutPayload> | null> => {
    const base = getServerLiveBackendUrl();
    if (!base) return null;
    const response = await fetch(`${base}/api/profiles/${data.userId}/about`);
    if (!response.ok) throw new Error(`Server ${response.status} for profile about`);
    return response.json() as Promise<LivePlayerProfileSection<LivePlayerAboutPayload>>;
  });

// Direct browser fetch: the backend allows CORS from the site origins, so the
// post-hydration snapshot refresh skips the SSR server hop entirely.
export async function fetchLivePlayerProfileSnapshotDirect(
  key: string,
  options: { lookup?: "id"; refresh?: boolean } = {},
): Promise<LivePlayerProfileSnapshot | null> {
  const trimmed = key.trim().slice(0, 120);
  if (!trimmed) throw new Error("Invalid profile key.");
  const params = new URLSearchParams();
  if (options.lookup === "id") params.set("lookup", "id");
  // refresh: false keeps the read from scheduling a background profile refresh.
  // For a caller that already accepts staleness (the pack card path) one dealt
  // hand would otherwise queue a priority-80 re-mint per card.
  if (options.refresh === false) params.set("refresh", "0");
  const query = params.toString();
  return fetchLiveJson(`/api/profiles/${encodeURIComponent(trimmed)}/snapshot${query ? `?${query}` : ""}`);
}

export async function fetchLivePlayerCachedProfileSnapshotDirect(key: string): Promise<LivePlayerProfileSnapshot | null> {
  const trimmed = key.trim().slice(0, 120);
  if (!trimmed) throw new Error("Invalid profile key.");
  const base = getLiveBackendUrl();
  if (!base) throw new Error("Server is not configured.");
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(trimmed)}/cached-snapshot`, { credentials: "omit" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Server ${response.status}`);
  const snapshot = await response.json() as LivePlayerProfileSnapshot;
  harvestAvatarAccents(snapshot);
  return snapshot;
}

export interface LiveProfileFreshness {
  fetchedAt: string;
  userFetchedAt: string;
}

/* When the stored profile was last refreshed (cached-snapshot?view=freshness).
   The open page polls it, and downloads the profile again only once it moved. */
export async function fetchLivePlayerProfileFreshnessDirect(key: string): Promise<LiveProfileFreshness | null> {
  const trimmed = key.trim().slice(0, 120);
  const base = getLiveBackendUrl();
  if (!trimmed || !base) return null;
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(trimmed)}/cached-snapshot?view=freshness`, { credentials: "omit", cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Server ${response.status}`);
  return await response.json() as LiveProfileFreshness;
}

/* The stored identity and headline stats only (cached-snapshot?view=user),
   for the replay viewer's player info overlay. Never mints or refreshes. */
export interface LivePlayerSummary {
  user: {
    id: number;
    username: string;
    avatar_url: string;
    cover_url?: string;
    country_code: string;
    statistics: {
      pp: number | null;
      global_rank: number | null;
      hit_accuracy: number | null;
      level: { current: number | null; progress: number | null } | null;
    };
  };
}

export async function fetchLivePlayerSummaryDirect(key: string, options: { lookup?: "id" } = {}): Promise<LivePlayerSummary | null> {
  const trimmed = key.trim().slice(0, 120);
  const base = getLiveBackendUrl();
  if (!trimmed || !base) return null;
  const params = new URLSearchParams({ view: "user" });
  if (options.lookup === "id") params.set("lookup", "id");
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(trimmed)}/cached-snapshot?${params}`, { credentials: "omit" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Server ${response.status}`);
  return await response.json() as LivePlayerSummary;
}

/* Slim cached-snapshot view for pack card minting: the same projected best
   scores, trimmed server-side to the fields the maniacard pipeline reads
   (score pp/mods/statistics plus beatmap difficulty numbers, and the user's
   id/name/pp). bestScores is typed OsuScore[] for the card pipeline's sake,
   but each score carries only that subset; do not feed it to surfaces that
   render beatmapset or per-score user data. */
export interface LivePackCardSnapshot {
  view: "card";
  user: {
    id: number;
    username: string;
    avatar_url: string;
    country_code: string;
    statistics: { pp: number | null; global_rank: number | null };
  };
  bestScores: OsuScore[];
  fetchedAt: string;
  userFetchedAt: string;
  isStale: boolean;
}

/* Carries the HTTP status (and a 429's retry-after) so a caller can tell a
   rejected request from a real "nothing stored" answer, instead of collapsing
   both into an empty result. */
export class LiveBackendRequestError extends Error {
  constructor(readonly status: number, readonly retryAfterMs: number | null) {
    super(`Server ${status}`);
    this.name = "LiveBackendRequestError";
  }
}

function retryAfterMs(response: Response): number | null {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/* A whole dealt hand in one request. The backend reads the players' stored
   rows together (shared beatmap lookup, one trip through the rate limiter),
   and players it has nothing cached for are simply absent from the result. */
export async function fetchLivePackCardSnapshotsDirect(userIds: readonly number[]): Promise<Map<number, LivePackCardSnapshot>> {
  const ids = [...new Set(userIds.filter((id) => Number.isInteger(id) && id > 0))];
  const cards = new Map<number, LivePackCardSnapshot>();
  if (ids.length === 0) return cards;
  const base = getLiveBackendUrl();
  if (!base) throw new Error("Server is not configured.");
  const response = await fetch(`${base}/api/packs/cards?ids=${ids.join(",")}`, { credentials: "omit" });
  if (!response.ok) throw new LiveBackendRequestError(response.status, retryAfterMs(response));
  const payload = await response.json() as { cards?: LivePackCardSnapshot[] };
  harvestAvatarAccents(payload);
  for (const card of payload.cards ?? []) {
    const id = Number(card?.user?.id);
    if (Number.isInteger(id) && id > 0) cards.set(id, card);
  }
  return cards;
}

/* Which of these players a card can be built for, as a plain yes/no. The draw
   asks this to decide who it may deal; asking fetchLivePackCardSnapshotsDirect
   instead would build every card just to throw them away, which at peak pack
   rates is real synchronous DB time on the backend for no answer it needs. */
export async function fetchLivePackPlayersReady(userIds: readonly number[]): Promise<Set<number>> {
  const ids = [...new Set(userIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return new Set();
  const base = getLiveBackendUrl();
  if (!base) throw new Error("Server is not configured.");
  const response = await fetch(`${base}/api/packs/cards/ready?ids=${ids.join(",")}`, { credentials: "omit" });
  if (!response.ok) throw new LiveBackendRequestError(response.status, retryAfterMs(response));
  const payload = await response.json() as { ready?: unknown };
  const ready = Array.isArray(payload.ready) ? payload.ready : [];
  return new Set(ready.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0));
}

export async function fetchLivePackCardSnapshotDirect(key: string): Promise<LivePackCardSnapshot | null> {
  const trimmed = key.trim().slice(0, 120);
  if (!trimmed) throw new Error("Invalid profile key.");
  const base = getLiveBackendUrl();
  if (!base) throw new Error("Server is not configured.");
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(trimmed)}/cached-snapshot?view=card&lookup=id`, { credentials: "omit" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Server ${response.status}`);
  const snapshot = await response.json() as LivePackCardSnapshot;
  harvestAvatarAccents(snapshot);
  return snapshot;
}

export async function fetchLivePlayerRecentScoresDirect(
  userId: number,
  source: LivePlayerRecentSource = "tracked",
): Promise<LivePlayerProfileSection<OsuScore[]>> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  const query = source === "osu" ? "?source=osu" : "";
  return fetchLiveJson(`/api/profiles/${userId}/recent${query}`);
}

/** One import a link points at, kept even once its osu! row is on the Recent tab. Null when it is not listed. */
export async function fetchLivePlayerSharedImportDirect(userId: number, importId: string): Promise<LeanTrackerScore | null> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  try {
    const page = await fetchLiveJson<{ import?: LeanTrackerScore }>(`/api/profiles/${userId}/recent-import?id=${encodeURIComponent(importId)}`);
    return page.import ?? null;
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function fetchLivePlayerReplayScoresDirect(
  userId: number,
  options: { limit?: number; offset?: number } = {},
): Promise<LivePlayerReplayScoresPage> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  const query = new URLSearchParams({
    limit: String(options.limit ?? 100),
    offset: String(options.offset ?? 0),
  });
  return fetchLiveJson(`/api/profiles/${userId}/replay-scores?${query.toString()}`);
}

export interface CompanellaPublicPlay {
  id: string;
  keyCount: number | null;
  /* From the uploaded file, so the uploader wrote them. */
  title: string | null;
  artist: string | null;
  version: string | null;
  creator: string | null;
  mods: string[];
  runtimeRate: number;
  accuracy: number | null;
  maxCombo: number;
  count300: number;
  countGeki: number;
  count100: number;
  countKatu: number;
  count50: number;
  countMiss: number;
  playedAt: string | null;
  msd: number | null;
  ssr: number | null;
  chartLabel: string | null;
}

export interface CompanellaPublicProfile {
  userId: number;
  plays: CompanellaPublicPlay[];
  ratings: Array<{ keyCount: number; overall: number | null; officialOverall: number | null; localPlays: number }>;
}

/* What a connected player is doing in osu! right now, sent by Mania
   Bridge. Mirrors CompanellaPresence in backend/src/integrations/companella/presence.ts. */
export type CompanellaPresenceState =
  | "menu" | "song_select" | "playing" | "results" | "editing" | "spectating" | "watching_replay" | "multiplayer" | "idle";

export interface CompanellaPresence {
  user_id: number;
  username: string;
  avatar_url: string | null;
  country_code: string | null;
  game_client: "stable" | "lazer" | "etterna";
  state: CompanellaPresenceState;
  ruleset: "osu" | "taiko" | "fruits" | "mania";
  beatmap: {
    id: number | null;
    beatmapset_id: number | null;
    artist: string;
    title: string;
    version: string;
    creator: string;
    key_count: number | null;
  } | null;
  mods: string[];
  rate: number | null;
  started_at: string | null;
  /** Whose play is on screen while spectating or watching a replay. Missing from older backends. */
  player?: { username: string } | null;
  updated_at: string;
}

/* Everyone with live presence right now. Empty when Companella is off. */
/* Presence plus who is streaming their plays (`live`, missing from older backends). */
export async function fetchCompanellaPresenceSnapshotDirect(): Promise<{ presence: CompanellaPresence[]; live: number[] }> {
  try {
    const body = await fetchLiveJson<{ presence: CompanellaPresence[]; live?: number[] }>("/api/integrations/companella/public/presence");
    return { presence: body.presence, live: body.live ?? [] };
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return { presence: [], live: [] };
    throw error;
  }
}

/* Whether osu! is down, as the backend reads it off its own osu! calls; the
   outage banner's first answer, then the `osu_status` live event moves it. */
export interface LiveOsuStatus {
  down: boolean;
  since: string | null;
}

export async function fetchOsuStatusDirect(): Promise<LiveOsuStatus | null> {
  try {
    return await fetchLiveJson<LiveOsuStatus>("/api/osu-status");
  } catch {
    // An older backend (404) or an unreachable one: no banner.
    return null;
  }
}

/* Proof videos an admin attached to official plays; each lists both of the play's ids when known. */
export async function fetchScoreVideosDirect(): Promise<Array<{ ids: number[]; url: string }>> {
  return (await fetchLiveJson<{ videos: Array<{ ids: number[]; url: string }> }>("/api/score-videos")).videos;
}

/* A restricted player's Companella imports, the one public Companella read.
   Null when there is nothing to show: an active account, Companella switched
   off, or no imports. */
export async function fetchCompanellaPublicProfileDirect(userId: number): Promise<CompanellaPublicProfile | null> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  try {
    return await fetchLiveJson<CompanellaPublicProfile>(`/api/integrations/companella/public/players/${userId}`);
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

/* Simulated pp for accounts osu! turned away (live-backend
   integrations/companella/restricted-pp.ts): imported plays on the exact file
   of a ranked mania map, priced the way osu! prices a stable score. It stands
   in for the osu! numbers while the account is gone and ranks like them. */
export interface RestrictedPpPlay {
  /** The Companella import id; its replay opens at /replay?importId=. */
  scoreId: string;
  userId: number;
  beatmapId: number;
  beatmapsetId: number;
  title: string;
  artist: string;
  version: string;
  creator: string | null;
  keyCount: number | null;
  bpm?: number | null;
  /** The official map's own figures at 1.0x. Absent on a backend older than the field. */
  map?: {
    stars: number;
    od: number;
    hp: number;
    totalLength: number;
    hitLength: number;
    circles: number;
    sliders: number;
    maxCombo: number | null;
  } | null;
  mods: string[];
  rate: number;
  starRating: number;
  pp: number;
  weightedPp: number | null;
  /** stable's 300-weighted accuracy, 0..1. */
  accuracy: number;
  grade: "XH" | "X" | "SH" | "S" | "A" | "B" | "C" | "D";
  totalScore: number;
  maxCombo: number;
  counts: { countGeki: number; count300: number; countKatu: number; count100: number; count50: number; countMiss: number };
  playedAt: string | null;
  receivedAt: string;
  /** The client id of the app that sent it, for the row's icon. */
  app?: string | null;
  /** False for a play an admin entered by hand, which has no replay. Absent on a backend older than the field. */
  hasReplay?: boolean;
}

export interface RestrictedPpPlayer {
  userId: number;
  pp: number;
  /** osu!'s weighted accuracy over the best list, 0..1. */
  accuracy: number;
  /** Null, with pp 0 and an empty list, until a ranked play is imported. */
  globalRank: number | null;
  countryRank: number | null;
  rankedPlays: number;
  /** Every checked import in the window, priced or not. */
  playCount: number;
  /** Seconds those imports lasted. Absent on a backend older than the field. */
  playTime?: number;
  rankedScore: number;
  gradeCounts: { ss: number; ssh: number; s: number; sh: number; a: number };
  /** The 4K and 7K totals, as osu!'s variants. Absent on a backend older than the field. */
  variants?: { variant: "4k" | "7k"; pp: number }[];
  /** Best play per beatmap, best first, at most 200. */
  best: RestrictedPpPlay[];
}

/** Shaped like an osu! ranking row. */
export interface RestrictedPpRankingEntry {
  user: { id: number; username: string; avatar_url: string; cover_url: string; country_code: string };
  pp: number;
  global_rank: number;
  country_rank: number | null;
  /** Percent, as osu! reports it. */
  hit_accuracy: number;
  play_count: number;
  ranked_score: number;
  grade_counts: { ss: number; ssh: number; s: number; sh: number; a: number };
  /** The 4K and 7K totals, as osu!'s variants. Absent on a backend older than the fields. */
  pp_4k?: number | null;
  pp_7k?: number | null;
}

/** Null when the account is not one osu! turned away, or has nothing priced. */
export async function fetchRestrictedPpPlayerDirect(userId: number): Promise<RestrictedPpPlayer | null> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  try {
    return await fetchLiveJson<RestrictedPpPlayer>(`/api/integrations/companella/public/players/${userId}/pp`);
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

/** Every simulated standing in one country (or everywhere), best pp first. Empty when Companella is off. */
export async function fetchRestrictedPpRankingsDirect(country?: string | null): Promise<RestrictedPpRankingEntry[]> {
  const query = country && /^[A-Za-z]{2}$/.test(country) ? `?country=${country.toUpperCase()}` : "";
  try {
    return (await fetchLiveJson<{ entries: RestrictedPpRankingEntry[] }>(`/api/integrations/companella/public/rankings${query}`)).entries;
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return [];
    throw error;
  }
}

/** The public .osr of a play that counts toward a gone account; 404 otherwise. */
export function restrictedPpReplayUrl(scoreId: string): string | null {
  const base = getLiveBackendUrl();
  if (!base || !/^[A-Za-z0-9_-]{8,64}$/.test(scoreId)) return null;
  return `${base}/api/integrations/companella/public/replays/${scoreId}`;
}

/**
 * A listed import with a public replay, as a feed row: who played it and on
 * what. Reads the server-side backend URL during SSR, so the replay page's
 * head and OG card can use it too.
 */
export async function fetchPublicCompanellaImport(importId: string): Promise<LeanTrackerScore | null> {
  const base = typeof window === "undefined" ? getServerLiveBackendUrl() ?? getLiveBackendUrl() : getLiveBackendUrl();
  if (!base || !/^[A-Za-z0-9_-]{8,64}$/.test(importId)) return null;
  const response = await fetch(`${base}/api/integrations/companella/public/imports/${importId}`, { credentials: "omit" });
  if (response.status === 404) return null;
  if (!response.ok) throw new LiveBackendRequestError(response.status, retryAfterMs(response));
  const payload = (await response.json()) as { import?: LeanTrackerScore };
  return payload.import ?? null;
}

export async function fetchLivePlayerAboutDirect(userId: number): Promise<LivePlayerProfileSection<LivePlayerAboutPayload>> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  return fetchLiveJson(`/api/profiles/${userId}/about`);
}

// Public per-player skill ratings (the same shape the My Data card consumes,
// plus percentiles and player dan). Server-side compute enqueueing is gated to
// players the backend already tracks, so this can 200 with status "pending"
// forever for arbitrary unknown ids.
export async function fetchLivePlayerSkillsDirect(userId: number): Promise<LivePlayerSkills> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  return fetchLiveJson(`/api/profiles/${userId}/skills`);
}

/* Refetches past the browser's 60-second copy, so a change the player just
   made to how their skills show is what their profile loads next. */
export async function refreshLivePlayerSkillsDirect(userId: number): Promise<LivePlayerSkills> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  return fetchLiveJson(`/api/profiles/${userId}/skills`, { cache: "reload" });
}

export interface LivePlayerSkillHistorySnapshot {
  ratings: Record<string, number>;
  dan: Record<"rc" | "ln", { label: string; beyondTable: boolean } | null>;
}

export type {
  ManiacardHistoryEntry as LiveManiacardHistoryEntry,
  ManiacardHistoryPage as LiveManiacardHistoryPage,
} from "../../backend/src/features/maniacard-history";

export async function fetchLiveManiacardHistoryDirect(
  userId: number,
  options: { before?: number; signal?: AbortSignal } = {},
): Promise<import("../../backend/src/features/maniacard-history").ManiacardHistoryPage> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (options.before != null && (!Number.isSafeInteger(options.before) || options.before <= 0)) throw new Error("Invalid history cursor.");
  const query = new URLSearchParams();
  if (options.before != null) query.set("before", String(options.before));
  return fetchLiveJson(`/api/profiles/${userId}/maniacard-history?${query}`, { cache: "no-store", signal: options.signal });
}

export interface LivePlayerSkillHistoryEntry {
  id: number;
  recordedAt: string;
  version: number;
  snapshot: LivePlayerSkillHistorySnapshot;
  previous: LivePlayerSkillHistorySnapshot | null;
}

export interface LivePlayerSkillHistoryPage {
  items: LivePlayerSkillHistoryEntry[];
  nextBefore: number | null;
}

export async function fetchLivePlayerSkillHistoryDirect(
  userId: number,
  keyCount: number,
  options: { before?: number; signal?: AbortSignal } = {},
): Promise<LivePlayerSkillHistoryPage> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!Number.isInteger(keyCount) || keyCount < 4 || keyCount > 18) throw new Error("Invalid key count.");
  if (options.before != null && (!Number.isSafeInteger(options.before) || options.before <= 0)) throw new Error("Invalid history cursor.");
  const query = new URLSearchParams({ keys: String(keyCount) });
  if (options.before != null) query.set("before", String(options.before));
  return fetchLiveJson(`/api/profiles/${userId}/skill-history?${query}`, { cache: "no-store", signal: options.signal });
}

export type {
  PlayerSkillHistorySeriesPoint as LivePlayerSkillHistorySeriesPoint,
} from "../../backend/src/features/player-skill-history";

export interface LivePlayerSkillHistorySeries {
  points: import("../../backend/src/features/player-skill-history").PlayerSkillHistorySeriesPoint[];
}

/** The whole keymode history oldest first, for the skill history graph. */
export async function fetchLivePlayerSkillHistorySeriesDirect(
  userId: number,
  keyCount: number,
  options: { signal?: AbortSignal } = {},
): Promise<LivePlayerSkillHistorySeries> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!Number.isInteger(keyCount) || keyCount < 4 || keyCount > 18) throw new Error("Invalid key count.");
  const query = new URLSearchParams({ keys: String(keyCount), series: "1" });
  return fetchLiveJson(`/api/profiles/${userId}/skill-history?${query}`, { cache: "no-store", signal: options.signal });
}

export async function fetchLivePlayerSkillPlaysDirect(
  userId: number,
  keyCount: number,
  axis: string,
  options: {
    limit?: number;
    offset?: number;
    scoreId?: number;
    signal?: AbortSignal;
    /** "recent" reorders the same set by when each play was set. */
    sort?: "rating" | "recent";
    /** Drops plays on ranked/approved/qualified charts. */
    hideRanked?: boolean;
    /** Keeps at most this many plays per chart, for maps with several rates. */
    maxPerChart?: number;
    /** Also fetch the plays the accuracy floor left unrated (`rejected`). */
    includeRejected?: boolean;
    /** Skips the browser's cached copy (the endpoint is served with a short max-age). */
    fresh?: boolean;
  } = {},
): Promise<LivePlayerSkillPlaysPage> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!Number.isInteger(keyCount) || keyCount <= 0) throw new Error("Invalid key count.");
  const query = new URLSearchParams({
    keys: String(keyCount),
    axis,
    limit: String(Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)))),
    offset: String(Math.max(0, Math.floor(options.offset ?? 0))),
  });
  // Filters and order stay off the query string at their defaults, so an
  // unfiltered read keeps the URL (and the backend's cache key) it always had.
  if (options.scoreId != null) query.set("scoreId", String(options.scoreId));
  if (options.sort === "recent") query.set("sort", "recent");
  if (options.hideRanked) query.set("hideRanked", "1");
  if (Number.isFinite(options.maxPerChart) && Number(options.maxPerChart) > 0) {
    query.set("maxPerChart", String(Math.floor(Number(options.maxPerChart))));
  }
  if (options.includeRejected) query.set("rejected", "1");
  return fetchLiveJson(`/api/profiles/${userId}/skill-plays?${query.toString()}`, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.fresh ? { cache: "reload" as const } : {}),
  });
}

/** One play this site tracked, shaped to list beside an osu! window score. */
export interface LiveKeymodePpPlay {
  beatmapId: number;
  keyCount: number;
  pp: number;
  /** Display metadata, null when no mania source stored the map's set. */
  beatmapsetId: number | null;
  title: string | null;
  artist: string | null;
  version: string | null;
  accuracy: number | null;
  rank: string | null;
  mods: string[];
  /** When the play that won this map happened, as an ISO instant. */
  playedAt: string | null;
  /* Null for anything ingested before the day-best rows started keeping them:
     the raw score payload they would have come from is pruned after 14 days.
     Unknown, not zero, so a row can say so instead of inventing a number. */
  maxCombo: number | null;
  hasReplay: boolean | null;
  /** The solo score id /replay resolves, when the play kept one. */
  soloScoreId: number | null;
  /** Total score as the site displays it, null for a row from before it was kept. */
  totalScore: number | null;
  /** Set when the play also has a legacy id, which makes it a stable score. */
  legacyScoreId: number | null;
  /** Judgement counts, so a tracked row can open the same details card a window
      row does. Null for a play stored before they were kept. */
  statistics: OsuScoreStatistics | null;
  /** Set only by sources that know the client the run came from; a row that
   *  leaves it out is read off its score ids as before. */
  isLazer?: boolean | null;
  creator: string | null;
  /** The map's own numbers at 1.0x, not the play's: a rate-modded play is not
      described by them, so its details card leaves them out. */
  stars: number | null;
  bpm: number | null;
}

export interface LivePlayerKeymodePpTail {
  userId: number;
  tracked: boolean;
  /** Earliest day the tail covers, as YYYY-MM-DD. Null when nothing is tracked. */
  trackedFrom: string | null;
  plays: LiveKeymodePpPlay[];
  /** Tracked plays skipped because no mania source carries the map's keymode. */
  unknownKeyCount: number;
  generatedAt: string;
}

/* The pp plays this site tracked below a player's osu! top-200 window. What
   they buy is a keymode pp total that is not capped by how much of the shared
   200-play window that keymode happened to win: a 6K list of 11 plays becomes
   its own list of up to 200. Nothing here is required - a player from an
   untracked country reads back `tracked: false` with no plays, and the totals
   stay window-only. */
export async function fetchLivePlayerKeymodePpDirect(userId: number): Promise<LivePlayerKeymodePpTail> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  return fetchLiveJson(`/api/profiles/${userId}/keymode-pp`);
}

/** What a tracked-play row and its details card read: a tracked play whose pp may be missing. */
export type TrackedRowPlay = Omit<LiveKeymodePpPlay, "pp"> & { pp: number | null };

/* A map the player stands first on among tracked players, on the map's usual
   board (nomod, DT and HT at their default rates). A tracked play, except that
   a map that gives no pp has none. */
export interface LiveFirstPlacePlay extends TrackedRowPlay {
  /** The map's status on osu! (ranked, loved, graveyard, ...). */
  status: string | null;
  /** Tracked players with a play on the board, this one included. */
  players: number;
}

export type LiveFirstPlacesSort = "recent" | "players";

export interface LivePlayerFirstPlaces {
  userId: number;
  /** Every first place under the keymode and player count asked for, not only this page. */
  total: number;
  /** First places per keymode under the player count asked for, whatever keymode was asked for. */
  keyCounts: { keyCount: number; count: number }[];
  plays: LiveFirstPlacePlay[];
  generatedAt: string;
}

/** A page of the maps a player stands first on, newest first. Stored boards only: no osu! call. */
export async function fetchLivePlayerFirstPlacesDirect(
  userId: number,
  options: { limit?: number; offset?: number; keys?: number; minPlayers?: number; sort?: LiveFirstPlacesSort } = {},
): Promise<LivePlayerFirstPlaces> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  const params = new URLSearchParams({ limit: String(options.limit ?? 50), offset: String(options.offset ?? 0) });
  if (options.keys) params.set("keys", String(options.keys));
  if (options.minPlayers && options.minPlayers > 1) params.set("minPlayers", String(options.minPlayers));
  if (options.sort && options.sort !== "recent") params.set("sort", options.sort);
  return fetchLiveJson(`/api/profiles/${userId}/first-places?${params}`);
}

/** Which keymodes that tail holds, without the plays. */
export interface LivePlayerKeymodePpKeys {
  userId: number;
  tracked: boolean;
  keyCounts: number[];
  /** Plays per keymode, same order. Absent on a backend older than the field. */
  playCounts?: { keyCount: number; count: number }[];
  generatedAt: string;
}

/* The keymode chips have to be complete before anyone touches them, and a
   keymode can live entirely below the window, so the strip asks for the tail's
   key counts on every view and leaves the plays themselves to the first pick. */
export async function fetchLivePlayerKeymodePpKeysDirect(userId: number): Promise<LivePlayerKeymodePpKeys> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  return fetchLiveJson(`/api/profiles/${userId}/keymode-pp?view=keys`);
}

// The clears behind one side of a player's dan estimate, plus per-skillset
// dans re-run over the same clears. 404s while the skill compute is pending.
/** One of a player's unrated plays: the play, why the ratings left it out,
 *  and what it is worth on its own terms. */
export interface LivePlayerUnratedPlay {
  play: LivePlayerSkillPlay;
  reason: "chart_vibro" | "rate_vibro" | "chart_ineligible";
  pp: number | null;
  msd: number | null;
  dan: { rawDan: number; side: "rc" | "ln"; label: string | null } | null;
}

export interface LivePlayerUnratedPlaysPage {
  keyCount: number;
  sort: string;
  items: LivePlayerUnratedPlay[];
  total: number;
  /** Where `items` starts; absent from a backend that cannot page. */
  offset?: number;
  keyCounts: number[];
}

/* The profile's Unrated plays list. Same bounded-cohort shape as the skill
   plays read: the explorer fetches it once per ordering and narrows locally. */
export async function fetchLivePlayerUnratedPlaysDirect(
  userId: number,
  keyCount: number,
  options: {
    /** "pp" | "msd" | "dan" rank by that number; "recent" by when each play was set. */
    sort?: "pp" | "msd" | "dan" | "recent";
    limit?: number;
    offset?: number;
    signal?: AbortSignal;
    /** Skips the browser's cached copy (the endpoint is served with a short max-age). */
    fresh?: boolean;
  } = {},
): Promise<LivePlayerUnratedPlaysPage> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!Number.isInteger(keyCount) || keyCount <= 0) throw new Error("Invalid key count.");
  const query = new URLSearchParams({ keys: String(keyCount), sort: options.sort ?? "msd" });
  if (Number.isInteger(options.limit) && options.limit! > 0) query.set("limit", String(options.limit));
  if (Number.isInteger(options.offset) && options.offset! > 0) query.set("offset", String(options.offset));
  return fetchLiveJson(`/api/profiles/${userId}/unrated-plays?${query.toString()}`, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.fresh ? { cache: "reload" as const } : {}),
  });
}

/** A recent play's own MSD (null unless the skill pool rated it) and the dan it credits under the clear rules. */
export interface LiveRecentPlayRating {
  msd: number | null;
  /** What the play adds to its keymode's Overall rating, present with `msd`. */
  gain?: number;
  dan: { rawDan: number; side: "rc" | "ln"; label: string | null } | null;
  missing?: { msd?: LiveRecentRatingMissingReason; dan?: LiveRecentRatingMissingReason };
  /** The OD the play's dan ladder needs, beside a `low_od` dan reason. */
  danMinOd?: number;
  /** A missing value backed by a real analysis job. */
  pending?: true;
  jobs?: Array<{ id: number; runAfter: string }>;
}

export type LiveRecentRatingMissingReason = "pending" | "not_retained" | "below_floor" | "below_bar" | "low_od" | "excluded" | "not_analyzed" | "unsupported" | "failed_play" | "chart_changed" | "chart_disabled";

export interface LiveRecentPlayRatingRequest {
  scoreId: number;
  beatmapId: number;
  keyCount: number;
  rate: number;
  mods: string[];
  playedAt?: number;
  passed?: boolean;
}

/** `items` keyed by the requested score id, `imports` by Companella import id; at most 100 of each per call. */
export async function fetchLiveRecentPlayRatingsDirect(
  userId: number,
  plays: LiveRecentPlayRatingRequest[],
  importIds: string[],
  options: { signal?: AbortSignal; fresh?: boolean; gain?: boolean } = {},
): Promise<{ items: Record<string, LiveRecentPlayRating>; imports: Record<string, LiveRecentPlayRating> }> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (plays.length === 0 && importIds.length === 0) return { items: {}, imports: {} };
  const query = new URLSearchParams();
  if (plays.length > 0) {
    query.set("plays", plays.slice(0, 100)
      .map((play) => [play.scoreId, play.beatmapId, play.keyCount, Math.round(play.rate * 100), play.mods.join("+"), play.playedAt ?? 0, play.passed === false ? 0 : 1].join("."))
      .join(","));
  }
  if (importIds.length > 0) query.set("imports", importIds.slice(0, 100).join(","));
  if (options.gain) query.set("gain", "1");
  const page = await fetchLiveJson<{ items?: Record<string, LiveRecentPlayRating>; imports?: Record<string, LiveRecentPlayRating> }>(
    `/api/profiles/${userId}/recent-ratings?${query.toString()}`,
    {
      ...(options.signal ? { signal: options.signal } : {}),
      // A re-ask for a play still being rated must not get the 60s browser copy.
      ...(options.fresh ? { cache: "no-cache" as const } : {}),
    },
  );
  return { items: page.items ?? {}, imports: page.imports ?? {} };
}

export async function fetchLivePlayerDanEvidenceDirect(
  userId: number,
  keyCount: number,
  side: "rc" | "ln",
  options: {
    scoreId?: number;
    signal?: AbortSignal;
    limit?: number;
    offset?: number;
    /** Also return the rated plays the clear rules turned away. */
    includeRejected?: boolean;
    rejectedLimit?: number;
    /** Orders the returned clear/rejection pages; the estimate remains best-first. */
    sort?: "rating" | "recent";
    /** Skips the browser's cached copy (the endpoint is served with a short max-age). */
    fresh?: boolean;
  } = {},
): Promise<LivePlayerDanEvidence> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!Number.isInteger(keyCount) || keyCount <= 0) throw new Error("Invalid key count.");
  const query = new URLSearchParams({ keys: String(keyCount), side });
  if (options.includeRejected) {
    query.set("rejected", "1");
    if (Number.isInteger(options.rejectedLimit) && options.rejectedLimit! > 0) {
      query.set("rejectedLimit", String(options.rejectedLimit));
    }
  }
  if (options.scoreId != null) query.set("scoreId", String(options.scoreId));
  if (options.sort === "recent") query.set("sort", "recent");
  // Pages the "all clears" list past the default window (server-clamped).
  if (Number.isInteger(options.limit) && options.limit! > 0) query.set("limit", String(options.limit));
  if (Number.isInteger(options.offset) && options.offset! > 0) query.set("offset", String(options.offset));
  return fetchLiveJson(`/api/profiles/${userId}/dan-evidence?${query.toString()}`, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.fresh ? { cache: "reload" as const } : {}),
  });
}

export async function fetchLivePlayerActivityDirect(
  userId: number,
  country: string,
  year: number,
): Promise<LivePlayerActivitySnapshot> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  const query = new URLSearchParams({
    country: country.trim().toUpperCase(),
    year: String(Math.floor(year)),
  });
  return fetchLiveJson(`/api/profiles/${userId}/activity?${query.toString()}`);
}

export async function fetchLivePlayerActivityDayDirect(
  userId: number,
  country: string,
  date: string,
): Promise<LivePlayerActivityDay> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Invalid user ID.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid activity date.");
  const query = new URLSearchParams({
    country: country.trim().toUpperCase(),
    date,
  });
  return fetchLiveJson(`/api/profiles/${userId}/activity-day?${query.toString()}`);
}

// ---------------------------------------------------------------------------
// Teams (live-backend features/teams.ts): an osu! team as a profile, every
// number built from its members.
// ---------------------------------------------------------------------------

export interface LiveTeamMember {
  id: number;
  username: string;
  avatar_url: string;
  country_code: string;
  is_leader: boolean;
  /* False while the backend has no stored profile for them yet. */
  counted: boolean;
  pp: number | null;
  global_rank: number | null;
  accuracy: number | null;
  play_count: number | null;
}

export interface LiveTeamProfileSnapshot {
  team: {
    id: number;
    name: string;
    short_name: string;
    flag_url: string | null;
    cover_url: string | null;
    description: string | null;
    created_at: string | null;
    is_open: boolean;
    leader_id: number | null;
  };
  statistics: {
    performance: number | null;
    global_rank: number | null;
    pp_4k: number | null;
    pp_7k: number | null;
    accuracy: number | null;
    play_count: number | null;
    play_time: number | null;
    ranked_score: number | null;
    grade_counts: { ss: number; ssh: number; s: number; sh: number; a: number };
    peak: { rank: number; ranked_at: string } | null;
    player_peak: { rank: number; updated_at: string | null; user_id: number } | null;
  };
  keySplit?: Array<{ keyCount: number; count: number }>;
  members: LiveTeamMember[];
  memberCount: number;
  countedMembers: number;
  bestScores: OsuScore[];
  newestTopPlay: OsuScore | null;
  oldestTopPlay: OsuScore | null;
  fetchedAt: string;
  isStale: boolean;
}

export interface LiveTeamSkillMember {
  userId: number;
  modes: Array<{
    keyCount: number;
    overall: number | null;
    rc: { label: string; rawDan: number } | null;
    ln: { label: string; rawDan: number } | null;
  }>;
}

export interface LiveTeamSkills {
  teamId: number;
  memberCount: number;
  members: LiveTeamSkillMember[];
}

/* Counts only: maps, passes and the pattern mix come with the day's detail. */
export interface LiveTeamActivityDay {
  date: string;
  scoreCount: number;
  sessionCount: number;
  members: Array<{ userId: number; scoreCount: number }>;
}

export interface LiveTeamActivitySnapshot {
  teamId: number;
  year: number;
  availableYears: number[];
  totalScores: number;
  activeDays: number;
  totalSessions: number;
  typicalSession: number;
  currentStreak: number;
  activeMembers: number;
  memberCount: number;
  generatedAt: string;
  days: LiveTeamActivityDay[];
}

export interface LiveTeamActivityDayDetail {
  teamId: number;
  date: string;
  /* The day summed over members; mapCount counts each member's maps. */
  summary: { scoreCount: number; passedCount: number; sessionCount: number; mapCount: number; skills: LivePlayerActivitySkillReadout | null };
  members: Array<{ userId: number; day: LivePlayerActivityDay }>;
}

/* The team's maniacard: its strongest members' cards averaged (features/teams.ts). */
export interface LiveTeamCard {
  teamId: number;
  cardPower: number;
  tier: string;
  fingerControl: number;
  speed: number;
  accuracy: number;
  starAvg: number;
  mainKeyMode: number;
  coreSize: number;
}

function teamPath(teamId: number, section: string): string {
  if (!Number.isInteger(teamId) || teamId <= 0) throw new Error("Invalid team ID.");
  return `/api/teams/${teamId}/${section}`;
}

/* SSR read of a team someone has opened before. Never reaches osu!: an
   unknown team renders client-side, where the snapshot call fetches it. */
export const fetchLiveTeamStoredSnapshot = createServerFn({ method: "GET" })
  .validator((data: { teamId?: unknown }) => {
    const teamId = Number(data?.teamId);
    if (!Number.isInteger(teamId) || teamId <= 0) throw new Error("Invalid team ID.");
    return { teamId };
  })
  .handler(async ({ data }): Promise<LiveTeamProfileSnapshot | null> => {
    const base = getServerLiveBackendUrl();
    if (!base) return null;
    const response = await fetch(`${base}/api/teams/${data.teamId}/snapshot?stored=1`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Server ${response.status} for stored team snapshot`);
    const snapshot = await response.json() as LiveTeamProfileSnapshot;
    // The page fetches the full list itself; the SSR payload only needs the
    // header and the first rows.
    return { ...snapshot, bestScores: snapshot.bestScores.slice(0, 5) };
  });

/* Null when osu! has no such team. */
export async function fetchLiveTeamSnapshotDirect(teamId: number): Promise<LiveTeamProfileSnapshot | null> {
  try {
    return await fetchLiveJson<LiveTeamProfileSnapshot>(teamPath(teamId, "snapshot"));
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

export type LiveTeamTopPlayDates = Pick<LiveTeamProfileSnapshot, "newestTopPlay" | "oldestTopPlay"> & { teamId: number };

export function fetchLiveTeamTopPlayDatesDirect(teamId: number, signal?: AbortSignal): Promise<LiveTeamTopPlayDates> {
  return fetchLiveJson(teamPath(teamId, "top-play-dates"), { signal });
}

export async function fetchLiveTeamRecentDirect(teamId: number): Promise<{ teamId: number; scores: OsuScore[] }> {
  return fetchLiveJson(teamPath(teamId, "recent"));
}

export async function fetchLiveTeamCardDirect(teamId: number): Promise<{ card: LiveTeamCard | null }> {
  return fetchLiveJson(teamPath(teamId, "card"));
}

export async function fetchLiveTeamSkillsDirect(teamId: number): Promise<LiveTeamSkills> {
  return fetchLiveJson(teamPath(teamId, "skills"));
}

export async function fetchLiveTeamActivityDirect(teamId: number, year: number): Promise<LiveTeamActivitySnapshot> {
  return fetchLiveJson(`${teamPath(teamId, "activity")}?year=${Math.floor(year)}`);
}

export async function fetchLiveTeamActivityDayDirect(teamId: number, date: string): Promise<LiveTeamActivityDayDetail> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid activity date.");
  return fetchLiveJson(`${teamPath(teamId, "activity-day")}?date=${date}`);
}

export type LiveTeamRankingsSort = "performance" | "members" | "plays" | "playtime" | "accuracy" | "combined" | "ss" | "s" | "a";

/* Every number is over the team's tracked members (features/teams.ts). */
export interface LiveTeamRankingEntry {
  rank: number;
  /** Place on the sort column; null on the performance sort. */
  placement: number | null;
  team: { id: number; name: string; short_name: string; flag_url: string | null };
  tracked_members: number;
  performance: number;
  play_count: number;
  /** Combined tracked-member playtime in seconds; null when none is known. */
  play_time: number | null;
  accuracy: number | null;
  pp_4k: number | null;
  pp_7k: number | null;
  grade_counts: { ss: number; s: number; a: number };
}

/* The team board, rebuilt on visits at most hourly from stored players. */
export interface LiveTeamRankingsPage {
  ranking: LiveTeamRankingEntry[];
  total: number;
  updatedAt: string | null;
}

export async function fetchLiveTeamRankings(params: {
  page: number;
  pageSize?: number;
  query?: string;
  sort?: LiveTeamRankingsSort;
  dir?: "asc" | "desc";
}): Promise<LiveTeamRankingsPage> {
  const search = new URLSearchParams({ page: String(params.page) });
  if (params.pageSize) search.set("pageSize", String(params.pageSize));
  if (params.query?.trim()) search.set("q", params.query.trim());
  if (params.sort && params.sort !== "performance") search.set("sort", params.sort);
  if (params.dir === "asc") search.set("dir", "asc");
  return fetchLiveJson(`/api/teams/rankings?${search.toString()}`);
}

export interface LiveTrackerSnapshotFilters {
  scoreFilter?: "ranked";
  grade?: "SS" | "S" | "A" | "B";
  key?: "4k" | "other";
  miss?: "fc" | "fc_choke";
}

export async function fetchLiveTrackerSnapshot(
  country: string,
  limit = 100,
  options?: { observe?: boolean; offset?: number; hours?: number; filters?: LiveTrackerSnapshotFilters; sort?: "recent" | "stars"; sortDirection?: "asc" | "desc"; userIds?: number[] },
): Promise<LiveTrackerSnapshot> {
  const query = new URLSearchParams({ country, limit: String(limit) });
  if (options?.observe) query.set("observe", "1");
  if (options?.offset != null) query.set("offset", String(options.offset));
  if (options?.hours != null) query.set("hours", String(options.hours));
  if (options?.filters?.scoreFilter) query.set("scoreFilter", options.filters.scoreFilter);
  if (options?.filters?.grade) query.set("grade", options.filters.grade);
  if (options?.filters?.key) query.set("key", options.filters.key);
  if (options?.filters?.miss) query.set("miss", options.filters.miss);
  if (options?.sort && options.sort !== "recent") query.set("sort", options.sort);
  if (options?.sortDirection && options.sortDirection !== "desc") query.set("sortDirection", options.sortDirection);
  if (options?.userIds && options.userIds.length > 0) query.set("userIds", options.userIds.join(","));
  return fetchLiveJson(`/api/snapshots/tracker?${query.toString()}`);
}

// "practice" only ever appears on `practiceRecs` rows and "new" on `newMaps`
// rows, never in `recs`.
export type LiveFarmHelperReason = "missing" | "improve" | "stale" | "owned" | "push" | "practice" | "new";
// "6k" is a skills-view keymode: the pp views have a 4K and a 7K cohort only.
export type LiveFarmHelperKeyMode = "4k" | "6k" | "7k" | "any";
export type LiveFarmHelperView = "gain" | "popular" | "skills";
export type LiveFarmHelperSkillMods = "nm" | "dt";
export type LiveFarmHelperSpeedBucket = "ht" | "normal" | "dt";

export interface LiveFarmHelperPeer {
  userId: number;
  username: string;
  avatarUrl: string;
  pp: number;
}

export interface LiveFarmHelperRec {
  beatmapId: number;
  speedBucket: LiveFarmHelperSpeedBucket;
  recommendedMods?: string[];
  beatmapsetId: number;
  title: string;
  artist: string;
  creator: string;
  version: string;
  cover: string;
  listCover?: string;
  status: string;
  stars: number;
  keys: number;
  bpm: number;
  lengthSec: number;
  reason: LiveFarmHelperReason;
  estimatedPpGain: number;
  benchmarkPp: number;
  subjectPp: number | null;
  subjectPlayedAt: string | null;
  // The player's best score on this beatmap in a different speed lane, when
  // this lane has none of their own: a "missing" HT lane on a map they hold an
  // NM pb on. Optional so older backends still parse.
  subjectOtherLanePp?: number | null;
  subjectOtherLaneSpeed?: LiveFarmHelperSpeedBucket | null;
  peerCount: number;
  peerSampleSize: number;
  peerFraction: number;
  // Shape match between the player and this chart in [0,1], or null when the
  // backend has no comparable shape. Optional so older builds still parse.
  patternFit?: number | null;
  peerPpMedian: number;
  peerPpP75: number;
  latestPeerPlayedAt: string | null;
  peerRecencyPlayedAt: string | null;
  topPeers: LiveFarmHelperPeer[];
  scoreUrl: string | null;
  mapUrl: string;
  rankScore: number;
  // P(finish) estimate in [0,1] for lanes the player has not cleared (1 = no
  // risk detected). Null on the popular browse; optional so older backends
  // still parse. The gain/target shown are if-you-finish values; the backend
  // ranking already discounts by this.
  survival?: number | null;
  // True when the backend judged this lane a risky clear (survival below its
  // threshold): render it as a clear attempt, not a farm.
  clearRisk?: boolean;
  // Active feedback mark from the snapshot's own player on this lane. Only set
  // on owner requests; optional so older backends still parse.
  feedback?: "too_hard" | "too_easy" | "maxed";
  // 320-weighted custom accuracy of the player's PB on this lane (the number
  // the pp math runs on; displayed osu! acc reads higher), null when the PB
  // carries no judgement counts, absent on unplayed lanes / older backends.
  subjectAccuracy?: number | null;
  // Miss count of that same PB, same presence rules.
  subjectMissCount?: number | null;
  // skillboost rows only: the 320 rate the target pp corresponds to.
  pushTargetAccuracy?: number;
  // "new" rows only: how the target was priced. No peer has played the chart,
  // so the peer fields are zero; the accuracy is what players at this pp hold
  // on charts this hard, lower when the target was capped.
  newMap?: {
    laneStars: number;
    sunny: number;
    predictedAccuracy: number;
    cohortPlays: number;
    cohortShare: number;
    rankedAt: string | null;
  };
}

export interface LiveFarmHelperPeerBand {
  mode: string;
  count: number;
  farmDataCount: number;
  minPp: number;
  maxPp: number;
  effectiveCount?: number;
}

export interface LiveFarmHelperSnapshot {
  status: "ready";
  userId: number;
  username: string;
  avatarUrl: string;
  coverUrl: string;
  pp: number;
  keyMode: LiveFarmHelperKeyMode;
  view: LiveFarmHelperView;
  peerBand: LiveFarmHelperPeerBand;
  // Per-keymode cohort summaries on the merged "any" view (absent on concrete
  // views and the total-pp fallback). Optional so older builds still parse.
  peerBands?: Partial<Record<"4k" | "7k", LiveFarmHelperPeerBand>>;
  totalPotentialPp: number;
  // What the gain numbers measure: the player's overall profile pp ("any"
  // view) or the requested keymode's variant pp (concrete "4k"/"7k" views).
  // Optional: older backend builds don't send it; treat absent as "overall".
  gainBasis?: "overall" | "keymode";
  // Optional: older backend builds don't send it. Count of qualifying recs
  // before server-side truncation to the requested limit.
  totalQualifying?: number;
  // Gain view only: lanes hidden because the player marked them too_hard.
  // Optional so older backends still parse.
  feedbackHiddenCount?: number;
  // Gain view only: lanes hidden by the player's "maxed" marks. Optional so
  // older backends still parse.
  maxedHiddenCount?: number;
  // Gain view only: lanes that cleared every gate except the minimum visible
  // gain (under 1pp for this player). Lets the empty board explain itself.
  // Optional so older backends still parse.
  belowGainFloorCount?: number;
  // False while the backend has not analyzed enough of this player's plays to
  // trust its models yet. Absent means ready (older backends don't send it).
  modelsReady?: boolean;
  // Gain view only: false until the player has achieved (or come very close
  // to) one of the skillboost targets a board suggested to them. The default
  // list hides skillboost rows while false; the skillboost tab still shows
  // them. Absent (older backends, popular view) means never hide.
  pushUnlocked?: boolean;
  // Gain view only: "next tier" rows - maps players near this one farm that
  // sit above the player's shown skills. Their benchmarkPp is the raw peer
  // median, not a personal target. Optional so older backends still parse.
  practiceRecs?: LiveFarmHelperRec[];
  // Gain view only: charts qualified or ranked in the last few weeks that pay
  // more pp than they ask for, priced before players near this one have
  // farmed them. Optional so older backends still parse.
  newMaps?: LiveFarmHelperRec[];
  // Skills view only: the player's skill axes and ranked charts a little
  // above their rating in the chosen one. `recs` is empty on that view.
  skills?: LiveFarmHelperSkillBoard;
  recs: LiveFarmHelperRec[];
  generatedAt: string;
}

// An axis key is a MinaCalc skillset name or `pattern:{id}`, the same keys
// skillModeEntries (src/lib/skill-axes.ts) uses, or `dan:{tile}` for the
// player's rice dan in one skillset (rating is then the raw dan level).
export interface LiveFarmHelperSkillAxis {
  keyCount: number;
  axis: string;
  rating: number;
  label?: string;
}

export interface LiveFarmHelperSkillRec {
  beatmapId: number;
  beatmapsetId: number;
  speedBucket: LiveFarmHelperSpeedBucket;
  recommendedMods: string[];
  title: string;
  artist: string;
  creator: string;
  version: string;
  cover: string;
  listCover: string;
  status: string;
  stars: number;
  keys: number;
  bpm: number;
  lengthSec: number;
  mapUrl: string;
  // The chosen axis' value on the chart at the lane's rate; the chart's rice
  // dan level on a dan axis.
  msd: number;
  danLabel?: string;
  playCount: number;
}

export interface LiveFarmHelperSkillBoard {
  // The chosen axis' keymode. The "any" view lists every rated keymode's axes.
  keyCount: number | null;
  axes: LiveFarmHelperSkillAxis[];
  axis: string | null;
  rating: number | null;
  // The chart value the picks sit above: the median chart of the player's
  // best plays on the axis, or their rating when they have too few.
  anchor: number | null;
  anchorSource: "plays" | "rating" | null;
  bandMin: number | null;
  bandMax: number | null;
  recs: LiveFarmHelperSkillRec[];
}

export async function fetchLiveFarmHelperSnapshot(
  userKey: string,
  params?: {
    keyMode?: LiveFarmHelperKeyMode;
    view?: LiveFarmHelperView;
    skill?: string;
    // Skills view lane filter: "nm" or "dt" alone; absent means both.
    skillMods?: LiveFarmHelperSkillMods;
    // Only maps whose song is a Featured Artist track.
    featuredArtist?: boolean;
    // Gain view: also list maps that would add under 1pp.
    showBelowGainFloor?: boolean;
    limit?: number;
    fresh?: boolean | number;
    signal?: AbortSignal;
  },
): Promise<LiveFarmHelperSnapshot> {
  const query = new URLSearchParams({ user: userKey });
  if (params?.keyMode) query.set("key", params.keyMode);
  if (params?.view) query.set("view", params.view);
  if (params?.skill) query.set("skill", params.skill);
  if (params?.skillMods) query.set("mods", params.skillMods);
  if (params?.featuredArtist) query.set("fa", "1");
  if (params?.showBelowGainFloor) query.set("low", "1");
  if (params?.limit != null) query.set("limit", String(params.limit));
  // Cache-buster: the endpoint serves max-age=60, so fetches right after a
  // feedback mutation must skip the browser HTTP cache. Passing a number uses
  // it as a stable epoch, so every fetch in the same epoch shares one cache
  // entry; `true` is a one-off buster. The backend ignores unknown params.
  if (typeof params?.fresh === "number") query.set("ts", String(params.fresh));
  else if (params?.fresh) query.set("ts", String(Date.now()));
  return fetchLiveJson(`/api/snapshots/farm-helper?${query.toString()}`, params?.signal ? { signal: params.signal } : undefined);
}

export interface LiveFarmHelperFarmer {
  userId: number;
  username: string;
  avatarUrl: string;
  pp: number;
  mods?: string[];
}

export interface LiveFarmHelperFarmers {
  beatmapId: number;
  total: number;
  farmers: LiveFarmHelperFarmer[];
}

export async function fetchLiveFarmHelperFarmers(
  userKey: string,
  beatmapId: number,
  speedBucket?: LiveFarmHelperSpeedBucket,
  options?: { keyMode?: LiveFarmHelperKeyMode; signal?: AbortSignal },
): Promise<LiveFarmHelperFarmers> {
  const query = new URLSearchParams({ user: userKey, beatmap: String(beatmapId) });
  if (speedBucket) query.set("speed", speedBucket);
  if (options?.keyMode) query.set("key", options.keyMode);
  return fetchLiveJson(`/api/snapshots/farm-helper-farmers?${query.toString()}`, options?.signal ? { signal: options.signal } : undefined);
}

export interface LiveFarmHelperNeighbor {
  userId: number;
  username: string;
  avatarUrl: string;
  modePp: number;
}

export interface LiveFarmHelperNeighbors {
  userId: number;
  username: string;
  avatarUrl: string;
  keyMode: LiveFarmHelperKeyMode;
  bandMode: string;
  subjectModePp: number;
  neighborCount: number;
  neighbors: LiveFarmHelperNeighbor[];
}

export async function fetchLiveFarmHelperNeighbors(
  userKey: string,
  options?: { keyMode?: LiveFarmHelperKeyMode; signal?: AbortSignal },
): Promise<LiveFarmHelperNeighbors> {
  const query = new URLSearchParams({ user: userKey });
  if (options?.keyMode) query.set("key", options.keyMode);
  return fetchLiveJson(`/api/snapshots/farm-helper-neighbors?${query.toString()}`, options?.signal ? { signal: options.signal } : undefined);
}

export interface LiveCountryActivation {
  ok: boolean;
  // True while the country has no roster projection yet, so every country
  // surface (rankings/maps/tracker/...) is empty until backend warmup runs.
  warming: boolean;
  // Feature tier caps what the backend does for this country. Snipes is the
  // gated tier (enables the expensive snipe board seeding).
  featureTier: LiveCountryFeatureTier;
}

function readCountryFeatureTier(value: unknown): LiveCountryFeatureTier {
  return isCountryFeatureTier(value)
    ? value
    : "indexed";
}

function isCountryFeatureTier(value: unknown): value is LiveCountryFeatureTier {
  return value === "snipes" || value === "live" || value === "maps_warm" || value === "indexed";
}

export async function activateLiveCountry(country: string): Promise<LiveCountryActivation | null> {
  const base = getLiveBackendUrl();
  if (!base) return null;
  try {
    const response = await fetch(`${base}/api/countries/activate?country=${encodeURIComponent(country)}`, {
      method: "POST",
      credentials: "omit",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<LiveCountryActivation>;
    return {
      ok: body.ok === true,
      warming: body.warming === true,
      featureTier: readCountryFeatureTier(body.featureTier),
    };
  } catch {
    return null;
  }
}

export async function fetchLiveTopPlaysSnapshot(
  country: string,
  window: LiveTopPlaysSnapshot["window"],
  options?: {
    observe?: boolean;
    sort?: LiveTopPlaysSort;
    dir?: LiveTopPlaysDirection;
    keys?: LiveTopPlaysKeyFilter;
    page?: number;
    pageSize?: number;
    includePpGains?: boolean;
    userIds?: number[];
    rates?: ("nm" | "dt" | "ht")[];
    /** All time only: one row per player, their best or their 200th play. */
    view?: "plays" | "best" | "floor";
  },
): Promise<LiveTopPlaysSnapshot> {
  const query = new URLSearchParams({ country, window });
  if (options?.observe) query.set("observe", "1");
  if (options?.sort) query.set("sort", options.sort);
  if (options?.dir) query.set("dir", options.dir);
  if (options?.keys) query.set("keys", options.keys);
  if (options?.page != null) query.set("page", String(options.page));
  if (options?.pageSize != null) query.set("pageSize", String(options.pageSize));
  if (options?.includePpGains) query.set("includePpGains", "1");
  if (options?.userIds && options.userIds.length > 0) query.set("userIds", options.userIds.join(","));
  if (options?.rates && options.rates.length > 0) query.set("rates", options.rates.join(","));
  if (options?.view && options.view !== "plays" && window === "all") query.set("view", options.view);
  return fetchLiveJson(`/api/snapshots/top-plays?${query.toString()}`);
}

export async function fetchLiveSnipesSnapshot(country: string, limit = 500, options?: { observe?: boolean }): Promise<LiveSnipesSnapshot> {
  const query = new URLSearchParams({ country, limit: String(limit) });
  if (options?.observe) query.set("observe", "1");
  return fetchLiveJson(`/api/snapshots/snipes?${query.toString()}`);
}

/**
 * The country board a snipe was taken on. The lane is derived backend-side from
 * the mods and client the score was set with, so callers pass what the snipe
 * event already carries rather than a lane key.
 */
export async function fetchLiveSnipeBoard(
  country: string,
  beatmapId: number,
  params: { mods: string[]; isLazer: boolean; limit?: number },
  options?: { signal?: AbortSignal },
): Promise<LiveSnipeBoardSnapshot> {
  const query = new URLSearchParams({ country, beatmap: String(beatmapId) });
  if (params.mods.length > 0) query.set("mods", params.mods.join(","));
  if (params.isLazer) query.set("lazer", "1");
  if (params.limit != null) query.set("limit", String(params.limit));
  return fetchLiveJson(`/api/snapshots/snipe-board?${query.toString()}`, options?.signal ? { signal: options.signal } : undefined);
}

/** The top tracked plays on one chart across every tracked country, by lazer accuracy. */
export async function fetchLiveMapScores(
  beatmapId: number,
  userId?: number | null,
  options: { offset?: number; country?: string; name?: string; board?: LiveMapBoard } = {},
): Promise<LiveMapScoresSnapshot> {
  const query = new URLSearchParams({ beatmap: String(beatmapId) });
  if (userId != null && userId > 0) query.set("user", String(userId));
  if (options.offset) query.set("offset", String(options.offset));
  if (options.country) query.set("country", options.country);
  if (options.name) query.set("q", options.name);
  setMapBoardQuery(query, options.board);
  return fetchLiveJson(`/api/snapshots/map-scores?${query.toString()}`);
}

/** Adds a mod board's `speed` and `mods` to a map-scores query; the usual board adds nothing. */
export function setMapBoardQuery(query: URLSearchParams, board: LiveMapBoard | undefined): void {
  if (!board) return;
  if (board.speed !== "usual") query.set("speed", board.speed);
  if (board.mods.length) query.set("mods", board.mods.join(","));
}

// The Random tab draws server-side: the filters travel with the request and the
// response carries a handful of fully hydrated picks plus the eligible counts,
// instead of the whole favourites pool (13 MiB at GLOBAL scope).
export async function fetchLiveMapsRandomDraw(
  country: string,
  params: LiveMapsRandomDrawParams,
  options?: { signal?: AbortSignal },
): Promise<LiveMapsRandomDrawSnapshot> {
  const query = buildRandomDrawQuery(country, params);
  return fetchLiveJson(`/api/snapshots/maps-random-draw?${query}`, options?.signal ? { signal: options.signal } : undefined);
}

export async function fetchLiveMapsPageSnapshot(
  country: string,
  params: LiveMapsPageParams,
): Promise<LiveMapsPageSnapshot> {
  const query = new URLSearchParams({
    country,
    tab: params.tab,
    page: String(params.page),
    pageSize: String(params.pageSize),
    key: params.key,
    beatmapSort: params.beatmapSort,
    farmedSort: params.farmedSort,
    dir: params.dir,
    status: params.status,
    pp: String(params.pp),
    mod: params.mod,
  });
  if (params.q.trim()) query.set("q", params.q.trim());
  return fetchLiveJson(`/api/snapshots/maps-page?${query.toString()}`);
}

export async function fetchLiveMapsProgress(country: string): Promise<LiveMapsProgressSnapshot> {
  const query = new URLSearchParams({ country, observe: "1" });
  return fetchLiveJson(`/api/snapshots/maps-progress?${query.toString()}`);
}

export async function fetchLiveMapsPlayersSnapshot(
  country: string,
  kind: LiveMapsPlayersKind,
  id: number,
  options: { page?: number; pageSize?: number; q?: string } = {},
): Promise<LiveMapsPlayersSnapshot> {
  const query = new URLSearchParams({ country, kind, id: String(id) });
  query.set("page", String(Math.max(0, options.page ?? 0)));
  query.set("pageSize", String(options.pageSize ?? LIVE_MAPS_PLAYERS_PAGE_SIZE));
  const q = options.q?.trim();
  if (q) query.set("q", q);
  return fetchLiveJson(`/api/snapshots/maps-players?${query.toString()}`);
}

// ---------------------------------------------------------------------------
// Global map search + collections (catalog-wide, country-agnostic)
// ---------------------------------------------------------------------------

export interface LiveMapSearchEntry {
  beatmapId: number;
  beatmapsetId: number;
  title: string;
  artist: string;
  creator: string;
  version: string;
  status: string;
  keyCount: number;
  stars: number;
  // osu!lazer star rating at 0.75x / 1.5x. Null until the chart analysis
  // lands, absent on older cached payloads.
  starsHt?: number | null;
  starsDt?: number | null;
  // Sunny's Star Rating Rebirth, at 1.0x and 0.75x / 1.5x; null without a
  // chart analysis, absent on older cached payloads.
  sunnyStars?: number | null;
  sunnyHt?: number | null;
  sunnyDt?: number | null;
  bpm: number;
  // Overall Difficulty from stored osu! metadata. Optional for cached payloads
  // produced before this field shipped; null when metadata is incomplete.
  od?: number | null;
  // Note-weighted song tempo at 1.0x with gimmick timing folded back to the
  // song (a 999-timed chart reads 249.75). Null until the chart analysis
  // lands, absent on older cached payloads.
  noteBpm?: number | null;
  length: number;
  playCount: number;
  // ISO ranked/loved date; null while pending, absent on older cached payloads.
  rankedDate?: string | null;
  lnCount: number;
  // Hold share of the chart's objects; null without counts, absent on older cached payloads.
  lnShare?: number | null;
  primaryPattern: string;
  patterns: Record<string, number>;
  // Detected subfamily tags from the chart analysis (bracket, speedjack,
  // lngeneral, ...), strongest first; empty (or absent on cached payloads)
  // until the analysis lands.
  patternTags?: string[];
  // Rice dan tiles the chart files under (speed/stamina/tech/jack/stream), the
  // primary first; empty for LN charts, absent on cached payloads.
  danTiles?: string[];
  covers: Record<string, string> | null;
  // From the unified chart analysis; null until the chart's analysis job lands.
  dan?: { label: string; family: string; rawDan: number } | null;
  msd?: Record<string, number> | null;
  // Rate-adjusted (1.5x / DT) dan + MSD, present on the single-map detail entry
  // once the DT-rate sweep covers the chart; used to show real DT difficulty.
  danDt?: { label: string; family: string; rawDan: number } | null;
  msdDt?: Record<string, number> | null;
  vibroAnalysisDt?: VibroAnalysis;
  // LN-adjusted (tail-aware) MSD at 1.0x for hold-bearing charts, on bulk
  // search rows and diffs as well as the single-map detail entry (absent only
  // on payloads cached before the field shipped). Already blended server-side;
  // matches the skill-rating engine's valuation.
  msdLn?: Record<string, number> | null;
  // Vibro-like chart per the classifier; informational while browsing.
  // Player eligibility never hides its ordinary estimate from search.
  vibro?: boolean;
  // Search results are one entry per beatmapset: the top-level fields describe
  // the representative diff and `diffs` lists every filter-matching diff of the
  // set (easiest first). Absent on collection items, which are already deduped.
  diffCount?: number;
  diffs?: LiveMapSearchEntry[];
}

export interface LiveMapSearchResult {
  items: LiveMapSearchEntry[];
  total: number;
  page: number;
  pageSize: number;
  // Present (true) when the backend stopped counting at its cap (5000), so
  // the count renders as "5,000+" instead of a fake-exact number.
  totalCapped?: boolean;
}

export interface LiveMapSearchParams {
  q: string;
  keys: string[];
  keysExclude: string[];
  statuses: string[];
  statusesExclude: string[];
  patterns: string[];
  patternsExclude: string[];
  skills?: string[];
  skillsExclude?: string[];
  // "only" keeps just vibro charts, "hide" drops them; skill picks drop them
  // unless this is "only".
  vibro?: "only" | "hide" | "";
  // Speed mod the stars are read at; the star bounds and Difficulty sort follow it.
  rate?: "ht" | "dt" | "";
  // "sunny" reads the star bounds and Difficulty sort on Sunny's Star Rating
  // Rebirth (at `rate` when set).
  starScale?: "sunny" | "";
  // `key:min-max` pairs (lib/map-search-msd.ts); empty for none.
  msd?: string;
  starMin: number | null;
  starMax: number | null;
  bpmMin: number | null;
  bpmMax: number | null;
  odMin?: number | null;
  odMax?: number | null;
  lenMin: number | null;
  lenMax: number | null;
  danMin: number | null;
  danMax: number | null;
  // Step on each dan bound, -2..2 for "--" through "++"; null is the whole dan.
  danMinStep?: number | null;
  danMaxStep?: number | null;
  // The keymode whose dan ladder the bounds are read on (4, 6 or 7).
  danKeys?: number | null;
  // Read the dan bounds on the LN ladders (true) or the rice ones (false).
  danLn?: boolean | null;
  // Hold share of the chart's objects, in percent.
  lnMin: number | null;
  lnMax: number | null;
  country: string | null;
  sort: string;
  dir: string;
  page: number;
  pageSize: number;
}

export interface LiveMapCollectionSummary {
  id: string;
  recipeId: string;
  kind: string;
  title: string;
  description: string | null;
  keyCount: number | null;
  pattern: string | null;
  /** Difficulty axis the pack is bucketed on: dan estimate or MSD overall. */
  axis: "dan" | "msd" | null;
  bucketLo: number | null;
  bucketHi: number | null;
  sortOrder: number;
  coverSetId: number | null;
  coverSetIds: number[];
  memberCount: number;
  refreshedAt: string;
}

export interface LiveMapCollectionsRotation {
  refreshedAt: string | null;
  nextRefreshAt: string | null;
  intervalMs: number;
}

export interface LiveMapCollectionsResult {
  collections: LiveMapCollectionSummary[];
  rotation: LiveMapCollectionsRotation | null;
}

export interface LiveMapCollectionDetail extends LiveMapCollectionSummary {
  items: LiveMapSearchEntry[];
  newBeatmapIds: number[];
}

export async function fetchLiveMapSearch(params: LiveMapSearchParams, signal?: AbortSignal): Promise<LiveMapSearchResult> {
  const query = new URLSearchParams({
    sort: params.sort,
    dir: params.dir,
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  if (params.q.trim()) query.set("q", params.q.trim());
  if (params.keys.length) query.set("keys", params.keys.join(","));
  if (params.keysExclude.length) query.set("keysExclude", params.keysExclude.join(","));
  if (params.statuses.length) query.set("statuses", params.statuses.join(","));
  if (params.statusesExclude.length) query.set("statusesExclude", params.statusesExclude.join(","));
  if (params.patterns.length) query.set("patterns", params.patterns.join(","));
  if (params.patternsExclude.length) query.set("patternsExclude", params.patternsExclude.join(","));
  if (params.skills?.length) query.set("skills", params.skills.join(","));
  if (params.skillsExclude?.length) query.set("skillsExclude", params.skillsExclude.join(","));
  if (params.vibro) query.set("vibro", params.vibro);
  if (params.rate) query.set("rate", params.rate);
  if (params.starScale) query.set("starScale", params.starScale);
  if (params.msd) query.set("msd", params.msd);
  if (params.starMin != null) query.set("starMin", String(params.starMin));
  if (params.starMax != null) query.set("starMax", String(params.starMax));
  if (params.bpmMin != null) query.set("bpmMin", String(params.bpmMin));
  if (params.bpmMax != null) query.set("bpmMax", String(params.bpmMax));
  if (params.odMin != null) query.set("odMin", String(params.odMin));
  if (params.odMax != null) query.set("odMax", String(params.odMax));
  if (params.lenMin != null) query.set("lenMin", String(params.lenMin));
  if (params.lenMax != null) query.set("lenMax", String(params.lenMax));
  if (params.danMin != null) query.set("danMin", String(params.danMin));
  if (params.danMax != null) query.set("danMax", String(params.danMax));
  if (params.danMin != null && params.danMinStep != null) query.set("danMinStep", String(params.danMinStep));
  if (params.danMax != null && params.danMaxStep != null) query.set("danMaxStep", String(params.danMaxStep));
  if ((params.danMin != null || params.danMax != null) && params.danKeys != null) query.set("danKeys", String(params.danKeys));
  if ((params.danMin != null || params.danMax != null) && params.danLn != null) query.set("danLn", params.danLn ? "1" : "0");
  if (params.lnMin != null) query.set("lnMin", String(params.lnMin));
  if (params.lnMax != null) query.set("lnMax", String(params.lnMax));
  if (params.country) query.set("country", params.country);
  return fetchLiveJson(`/api/snapshots/maps-search?${query.toString()}`, signal ? { signal } : undefined);
}

/* The search's miss path for a pasted id or link: the backend reads the map
   from osu! and indexes it, so a chart nobody here has played can still be
   picked. Null when osu! has no mania chart under that id. */
export async function lookupLiveMapSearchEntry(q: string): Promise<LiveMapSearchEntry | null> {
  const result = await fetchLiveJson<{ status: string; entry?: LiveMapSearchEntry }>("/api/map-search/lookup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q }),
  });
  return result.status === "found" && result.entry ? result.entry : null;
}

/** Too many maps were added just now (the backend caps whole-set adds). */
export class MapSetBusyError extends Error {
  constructor() {
    super("map_set_busy");
  }
}

/* Every mania diff of the set a link or id names, for the /maps "Add map"
   prompt and the map modal's "Load all difficulties". `total` is how many
   diffs osu! lists; the ones past the first are indexed a moment later. */
export async function lookupLiveMapSet(q: string): Promise<{ entry: LiveMapSearchEntry; total: number } | null> {
  const result = await fetchLiveJson<{ status: string; entry?: LiveMapSearchEntry; total?: number }>("/api/map-search/lookup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q, wholeSet: true }),
  });
  if (result.status === "busy") throw new MapSetBusyError();
  if (result.status !== "found" || !result.entry) return null;
  return { entry: result.entry, total: Math.max(1, Math.floor(Number(result.total) || 1)) };
}

// A negative id is a local chart (a chart osu! does not have that an app sent
// a play on), served from its own analysis by the Companella endpoint, which
// answers the same entry shape with status "local".
export function isLocalChartId(beatmapId: number | null | undefined): boolean {
  return typeof beatmapId === "number" && Number.isFinite(beatmapId) && beatmapId < 0;
}

// A local chart's .osu text, for the map card's chart preview. Null when the
// backend has no ready analysis for it or cannot read the file.
export async function fetchLiveLocalChartFile(beatmapId: number): Promise<string | null> {
  if (!isLocalChartId(beatmapId)) return null;
  try {
    const result = await fetchLiveJson<{ content?: unknown }>(`/api/companella/local-charts/${Math.floor(beatmapId)}/file`);
    return typeof result.content === "string" ? result.content : null;
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

// Single set entry for /maps?map=<beatmapId> share links; the requested diff is
// the representative and `diffs` carries the whole set. Null when the map is
// unknown to the catalog; throws when the backend could not answer at all, so a
// caller that shows a "not in the catalog" state can tell the two apart.
async function requestLiveMapSearchEntry(beatmapId: number): Promise<LiveMapSearchEntry | null> {
  try {
    const result = await fetchLiveJson<{ entry: LiveMapSearchEntry }>(
      isLocalChartId(beatmapId)
        ? `/api/companella/local-charts/${Math.floor(beatmapId)}`
        : `/api/snapshots/map-search-entry?beatmapId=${Math.floor(beatmapId)}`,
    );
    return result.entry ?? null;
  } catch (error) {
    if (error instanceof LiveBackendRequestError && error.status === 404) return null;
    throw error;
  }
}

/** The entry past every cache, for a set whose diffs are still being indexed. */
export async function fetchFreshLiveMapSearchEntry(beatmapId: number): Promise<LiveMapSearchEntry | null> {
  try {
    const result = await fetchLiveJson<{ entry: LiveMapSearchEntry }>(
      `/api/snapshots/map-search-entry?beatmapId=${Math.floor(beatmapId)}&fresh=1`,
      { cache: "no-store" },
    );
    return result.entry ?? null;
  } catch {
    return null;
  }
}

/** Never throws: null covers both an unknown map and an unreachable backend. */
export async function fetchLiveMapSearchEntry(beatmapId: number): Promise<LiveMapSearchEntry | null> {
  try {
    return await requestLiveMapSearchEntry(beatmapId);
  } catch {
    return null;
  }
}

// A detail entry only changes when a chart-analysis pass rewrites it, and the
// endpoint already answers `max-age=300`, so the same window in memory lets a
// list prefetch the entry on hover and reopen a map without a round trip. Only
// answered requests land here: a failed one must be free to be retried.
const MAP_SEARCH_ENTRY_TTL_MS = 5 * 60_000;
const MAP_SEARCH_ENTRY_CACHE_MAX = 120;
const mapSearchEntryCache = new Map<number, { at: number; entry: LiveMapSearchEntry | null }>();
const mapSearchEntryInFlight = new Map<number, Promise<LiveMapSearchEntry | null>>();

/** The memoized entry, or undefined when it has to be fetched. */
export function peekLiveMapSearchEntry(beatmapId: number): LiveMapSearchEntry | null | undefined {
  const id = Math.floor(beatmapId);
  const hit = mapSearchEntryCache.get(id);
  if (!hit) return undefined;
  if (Date.now() - hit.at > MAP_SEARCH_ENTRY_TTL_MS) {
    mapSearchEntryCache.delete(id);
    return undefined;
  }
  return hit.entry;
}

/** Memoized `fetchLiveMapSearchEntry`, deduped while a request is in flight.
 *  Throws like `requestLiveMapSearchEntry`. */
export function loadLiveMapSearchEntry(beatmapId: number): Promise<LiveMapSearchEntry | null> {
  const id = Math.floor(beatmapId);
  const cached = peekLiveMapSearchEntry(id);
  if (cached !== undefined) return Promise.resolve(cached);
  const inFlight = mapSearchEntryInFlight.get(id);
  if (inFlight) return inFlight;
  const request = requestLiveMapSearchEntry(id)
    .then((entry) => {
      // Insertion-ordered, so the first key is the oldest write.
      if (mapSearchEntryCache.size >= MAP_SEARCH_ENTRY_CACHE_MAX) {
        const oldest = mapSearchEntryCache.keys().next();
        if (!oldest.done) mapSearchEntryCache.delete(oldest.value);
      }
      mapSearchEntryCache.set(id, { at: Date.now(), entry });
      return entry;
    })
    .finally(() => {
      mapSearchEntryInFlight.delete(id);
    });
  mapSearchEntryInFlight.set(id, request);
  return request;
}

/** The memoized local chart entry; null for an id that is not a local chart. */
export function fetchLiveLocalChartEntry(beatmapId: number): Promise<LiveMapSearchEntry | null> {
  return isLocalChartId(beatmapId) ? loadLiveMapSearchEntry(beatmapId) : Promise.resolve(null);
}

/** Warm the memo ahead of a click (hover, focus); failures stay silent. */
export function prefetchLiveMapSearchEntry(beatmapId: number): void {
  if (peekLiveMapSearchEntry(beatmapId) !== undefined) return;
  void loadLiveMapSearchEntry(beatmapId).catch(() => {});
}

export async function fetchLiveMapCollections(opts?: { fresh?: boolean }): Promise<LiveMapCollectionsResult> {
  // The snapshot carries a 5-min cache-control; after a manual admin rebuild we
  // bypass it with no-store so the new rotation shows immediately.
  const init = opts?.fresh ? { cache: "no-store" as const } : undefined;
  const result = await fetchLiveJson<LiveMapCollectionsResult>("/api/snapshots/map-collections", init);
  return { collections: result.collections ?? [], rotation: result.rotation ?? null };
}

export async function fetchLiveMapCollection(id: string): Promise<LiveMapCollectionDetail | null> {
  const result = await fetchLiveJson<{ collection: LiveMapCollectionDetail | null }>(
    `/api/snapshots/map-collection?id=${encodeURIComponent(id)}`,
  );
  return result.collection ?? null;
}

export interface LiveChartAnalysisPatternHit {
  id: string;
  label: string;
  score: number;
  confidence: number;
}

export interface LiveChartAnalysisCluster {
  label: string;
  pattern: string;
  bpm: number;
  mixed: boolean;
  amount: number;
  importance: number;
}

// The stored lean chart classification for one beatmap: detected pattern hits
// in the in-house vocabulary plus the LeoBlack cluster readout. Backs the map
// detail modal's keymode-honest pattern strip for non-4K charts.
export interface LiveChartAnalysisDetail {
  vibroAnalysis?: VibroAnalysis;
  beatmapId: number;
  status: string;
  keyCount: number | null;
  // Direct metadata fallback for detail views whose map-search index row has
  // not yet been refreshed with OD.
  od?: number | null;
  msd?: Record<string, number> | null;
  primaryDan?: { label: string; family: string; rawDan: number } | null;
  lnIdentity?: boolean | null;
  patterns: LiveChartAnalysisPatternHit[];
  clusters: LiveChartAnalysisCluster[];
  clusterCategory: string | null;
  modeTag: string | null;
  verdictText: string | null;
  lnRatio: number | null;
  // Share of the chart that demands a release at 1.0x (4K identity input);
  // null until the effective-LN sweep patches the row.
  lnEffectiveRatio?: number | null;
  // The dan for the side identity did not file the chart on, present on a
  // chart past the hold line (a rice-and-LN hybrid); null elsewhere.
  secondaryDan?: { label: string; family: string; rawDan: number } | null;
  // LN-adjusted (tail-aware, keymode-blended) MSD; null when the chart has no
  // eligible tail pass or until the LN MSD sweep covers it.
  msdLn?: Record<string, number> | null;
}

export async function fetchLiveChartAnalysis(beatmapId: number): Promise<LiveChartAnalysisDetail | null> {
  // A local chart (negative id) has no stored detail row; its entry carries the MSD and dan.
  if (!(beatmapId > 0)) return null;
  try {
    return await fetchLiveJson<LiveChartAnalysisDetail>(`/api/chart-analysis?beatmapId=${beatmapId}`, { cache: "no-store" });
  } catch {
    return null;
  }
}

// One chart at the rate a play was set on: the MSD and dan verdict a 1.5x or
// 0.75x pass is actually worth, not the 1.0x numbers stored for the chart.
// "unsupported" is a keymode the estimator has no table for (MSD can still be
// there), "unavailable" means the .osu is gone from every mirror.
export interface LiveRateChartAnalysis {
  vibroAnalysis?: VibroAnalysis;
  beatmapId: number;
  rate: number;
  ratePercent: number;
  status: "ready" | "unsupported" | "unavailable";
  dan: { label: string; family: string; rawDan: number } | null;
  /** The other half on a 1.0x hybrid that reads as one at this rate too (stored 1.5x and 0.75x only). */
  secondaryDan?: { label: string; family: string; rawDan: number } | null;
  msd: Record<string, number> | null;
}

/** Null covers an unreachable backend and a rate the backend refuses alike. */
/** `inverse`: the chart as the Invert mod rewrites it, for a play set under it. */
export async function fetchLiveRateChartAnalysis(beatmapId: number, rate: number, inverse = false): Promise<LiveRateChartAnalysis | null> {
  try {
    return await fetchLiveJson<LiveRateChartAnalysis>(
      `/api/chart-analysis/rate?beatmapId=${Math.floor(beatmapId)}&rate=${rate.toFixed(2)}${inverse ? "&mod=IN" : ""}`,
    );
  } catch {
    return null;
  }
}

/* Player search off the backend's stored users (roster members plus anyone seen
   in ingest). The site's search boxes call this per typed query, which the osu!
   /search endpoint could not absorb: its calls come out of the same ~45/min
   budget as ingest. Untracked players are the gap, so the boxes that must find
   any osu! player fall back to the API only when this comes back empty
   (src/lib/player-search.ts). */

export interface LiveUserSearchEntry {
  id: number;
  username: string;
  avatarUrl: string;
  countryCode: string | null;
  pp: number | null;
  globalRank: number | null;
  avatarAccent?: string | null;
}

// `tracked` keeps to players on a tracked country roster.
export async function fetchLiveUserSearch(query: string, limit?: number, options: { tracked?: boolean } = {}): Promise<LiveUserSearchEntry[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const params = new URLSearchParams({ q: trimmed });
  if (limit != null) params.set("limit", String(limit));
  if (options.tracked) params.set("tracked", "1");
  const response = await fetchLiveJson<{ users?: LiveUserSearchEntry[] }>(`/api/users/search?${params.toString()}`);
  return response?.users ?? [];
}

/** The tracked players of some countries, highest pp first, a page at a time. */
export async function fetchLiveRosterPlayers(
  countries: string[],
  options: { query?: string; limit?: number; offset?: number } = {},
): Promise<{ users: LiveUserSearchEntry[]; total: number }> {
  if (!countries.length) return { users: [], total: 0 };
  const params = new URLSearchParams({ countries: countries.join(",") });
  if (options.query?.trim()) params.set("q", options.query.trim());
  if (options.limit != null) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const response = await fetchLiveJson<{ users?: LiveUserSearchEntry[]; total?: number }>(`/api/users/roster?${params.toString()}`);
  return { users: response?.users ?? [], total: response?.total ?? 0 };
}

/* The temporary GOAT nomination poll board (/packs). Read straight from the
   browser rather than through a server fn: it refreshes on a timer in every
   open packs tab and carries no per-viewer data, so there is nothing worth
   spending the frontend node process on. The viewer's own ballot and every
   write go through src/lib/goat-poll.ts instead, which is where the osu! login
   is verified. A null return means the poll is off (the endpoint 404s). */

export interface GoatPollNominee {
  id: string;
  osuUserId: number | null;
  username: string;
  countryCode: string | null;
  avatarUrl: string | null;
  banned: boolean;
  proofUrl: string | null;
  nominatedBy: number;
  createdAt: number;
  up: number;
  down: number;
  net: number;
}

/* "There is no poll" — a retired one, or an unreleased one seen by someone who
   is not an admin, which answer the same 404 on purpose. Distinct from null
   (the backend was unreachable) so the widget can stop polling for good in the
   first case and keep trying in the second. */
export const GOAT_POLL_OFF = "goat_poll_off" as const;
export type GoatPollOff = typeof GOAT_POLL_OFF;

/* The `goat_poll` SSE frame: one changed row, or the id of one that is gone.
   A vote touches exactly one nominee, so the stream carries that row and the
   board patches itself — sending the whole board per click would be up to
   150 KiB to every viewer. */
export interface GoatPollLiveChange {
  pollId: string;
  nominee?: GoatPollNominee;
  removedId?: string;
}

/* The board's own order, mirrored on the client so a patched row lands where
   the next fetch would put it: best net first, then the one more people
   actually upvoted, then the earlier nomination. */
export function sortGoatPollNominees(nominees: GoatPollNominee[]): GoatPollNominee[] {
  return [...nominees].sort((a, b) => b.net - a.net || b.up - a.up || a.createdAt - b.createdAt);
}

export interface GoatPollBoardPayload {
  pollId: string;
  /* The pie fills across opensAt -> closesAt. Both come from the backend: a
     client that assumed a fixed poll length would draw the wedge at the wrong
     rate for any poll that was not exactly that long. */
  opensAt: number;
  closesAt: number;
  /* The backend's clock when it answered. */
  serverNow: number;
  /* True while the poll is running but unreleased. Only an admin ever sees a
     board with this set — for everyone else the endpoint 404s. */
  adminOnly: boolean;
  nominees: GoatPollNominee[];
  /* How many nominees the whole board holds. `nominees` carries only as many
     as were asked for, so this is what says whether there are more to load. */
  totalNominees: number;
}

export interface GoatPollBoard extends GoatPollBoardPayload {
  /* The browser's clock when the answer landed, stamped by the widget. It counts
     down against Date.now() + (serverNow - receivedAt) rather than Date.now(),
     so a machine whose clock is days out still sees the same deadline as
     everyone else — and the same one the backend enforces on the way in. Half a
     round trip of latency is folded into the offset; over a poll measured in
     hours that is not worth correcting for. */
  receivedAt: number;
}

/* The public board read, browser-direct. Returns null when the poll is off —
   and also when it is admin-only, which is the same 404 on purpose: an
   unreleased poll should be indistinguishable from one that does not exist.
   Admins read it through fetchGoatPollBoardAsAdmin() in src/lib/goat-poll.ts
   instead, which carries the bridge token. */
export async function fetchGoatPollBoard(limit?: number): Promise<GoatPollBoardPayload | GoatPollOff | null> {
  if (!isLiveBackendConfigured()) return GOAT_POLL_OFF;
  try {
    // No limit means the whole board. The widget passes how many rows it is
    // actually showing, so its 20-second refresh stops carrying hundreds of
    // rows to draw eight.
    const query = limit != null && Number.isInteger(limit) && limit > 0 ? `?limit=${limit}` : "";
    return await fetchLiveJson<GoatPollBoardPayload>(`/api/goat-poll${query}`);
  } catch (error) {
    /* A 404 is the backend saying there is no poll — retired, or unreleased and
       this viewer is not an admin. Told apart from a network blip so the widget
       can stop asking: once a poll is over, every open packs tab would otherwise
       spend a request on it every 20 seconds for as long as the tab lives. */
    return error instanceof LiveBackendRequestError && error.status === 404 ? GOAT_POLL_OFF : null;
  }
}

/* The support popup's monthly goal bar: what came in during the current
   month, past the goal when it was overfunded. The same shape arrives on the
   `donation_goal` SSE event whenever a payment lands. */
export interface LiveDonationGoal {
  month: string;
  goalUsdCents: number;
  raisedUsdCents: number;
}

export async function fetchDonationGoal(): Promise<LiveDonationGoal | null> {
  if (!isLiveBackendConfigured()) return null;
  try {
    return await fetchLiveJson<LiveDonationGoal>("/api/donation-goal", { cache: "no-store" });
  } catch {
    return null;
  }
}

export interface LiveGlobalRankingEntry {
  rank: number;
  user: { id: number; username: string; avatar_url: string; cover_url: string; country_code: string; avatar_accent: string | null };
  pp: number;
  /* osu!'s per-keymode pp; null when the backend has never seen the variants. */
  pp_4k?: number | null;
  pp_7k?: number | null;
  global_rank: number | null;
  country_rank: number | null;
  hit_accuracy: number | null;
  play_count: number | null;
  ranked_score: number | null;
  grade_counts: {
    ss: number;
    ssh: number;
    s: number;
    sh: number;
    a: number;
  } | null;
  global_change: number | null;
  country_change: number | null;
}

export interface LiveGlobalRankingsSnapshot {
  ranking: LiveGlobalRankingEntry[];
  total: number;
  page: number;
  pageSize: number;
  fetchedAt: number;
}

export interface LiveGlobalRankingsParams {
  page?: number;
  pageSize?: number;
  sort?: string;
  dir?: "asc" | "desc";
  /* "packs" asks for the card-pack draw pool: the ranked board with manual
     opt-in roster members merged in by pp. Leaderboard surfaces omit it. */
  pool?: "packs";
  /* With pool "packs", narrows the pool to main-4K or main-7K players (the
     backend classifies from variant pp, falling back to farmed key stats). */
  keys?: 4 | 7;
  /* On a country, "all" continues past the ranked rows with its tracked
     players osu!'s ranking pages don't reach, by pp. */
  members?: "all";
}

// The combined leaderboard across every tracked country's roster, ranked by pp.
export async function fetchLiveGlobalRankings(options: number | LiveGlobalRankingsParams = 100): Promise<LiveGlobalRankingsSnapshot> {
  const params = typeof options === "number" ? { page: 1, pageSize: options } : options;
  const query = new URLSearchParams({
    page: String(Math.max(1, Math.floor(params.page ?? 1))),
    pageSize: String(Math.max(1, Math.min(50, Math.floor(params.pageSize ?? 50)))),
    sort: params.sort ?? "rank",
    dir: params.dir === "asc" ? "asc" : "desc",
  });
  if (params.pool) query.set("pool", params.pool);
  if (params.pool && params.keys) query.set("keys", String(params.keys));
  const snapshot = await fetchLiveJson<Record<string, unknown>>(
    `/api/snapshots/global-rankings?${query.toString()}`,
  );
  const ranking = Array.isArray(snapshot.ranking)
    ? snapshot.ranking.map(normalizeLiveGlobalRankingEntry)
    : [];
  return {
    ranking,
    total: readFiniteNumber(snapshot.total) ?? ranking.length,
    page: readPositiveInteger(snapshot.page) ?? params.page ?? 1,
    pageSize: readPositiveInteger(snapshot.pageSize) ?? params.pageSize ?? ranking.length,
    fetchedAt: readFiniteNumber(snapshot.fetchedAt) ?? Date.now(),
  };
}

export async function fetchLiveRankingsSnapshot(
  country: string,
  options: number | LiveGlobalRankingsParams = 50,
): Promise<LiveGlobalRankingsSnapshot> {
  const params = typeof options === "number" ? { page: 1, pageSize: options } : options;
  const query = new URLSearchParams({
    country: country.trim().toUpperCase(),
    page: String(Math.max(1, Math.floor(params.page ?? 1))),
    pageSize: String(Math.max(1, Math.min(50, Math.floor(params.pageSize ?? 50)))),
    sort: params.sort ?? "rank",
    dir: params.dir === "asc" ? "asc" : "desc",
  });
  if (params.members) query.set("members", params.members);
  const snapshot = await fetchLiveJson<Record<string, unknown>>(
    `/api/snapshots/rankings?${query.toString()}`,
  );
  const ranking = Array.isArray(snapshot.ranking)
    ? snapshot.ranking.map(normalizeLiveGlobalRankingEntry)
    : [];
  return {
    ranking,
    total: readFiniteNumber(snapshot.total) ?? ranking.length,
    page: readPositiveInteger(snapshot.page) ?? params.page ?? 1,
    pageSize: readPositiveInteger(snapshot.pageSize) ?? params.pageSize ?? ranking.length,
    fetchedAt: readFiniteNumber(snapshot.fetchedAt) ?? Date.now(),
  };
}

function normalizeLiveGlobalRankingEntry(value: unknown, index: number): LiveGlobalRankingEntry {
  const entry = readRecord(value) ?? {};
  const user = readRecord(entry.user) ?? {};
  const grades = readRecord(entry.grade_counts);
  return {
    rank: readPositiveInteger(entry.rank) ?? index + 1,
    user: {
      id: readPositiveInteger(user.id) ?? 0,
      username: readString(user.username),
      avatar_url: readString(user.avatar_url),
      cover_url: readString(user.cover_url),
      country_code: readString(user.country_code),
      // Keep the accent on the entry so cached boards (home top players) color
      // names without a follow-up lookup, which privacy extensions can block.
      avatar_accent: typeof user.avatar_accent === "string" && user.avatar_accent ? user.avatar_accent : null,
    },
    pp: readFiniteNumber(entry.pp) ?? 0,
    pp_4k: readFiniteNumber(entry.pp_4k),
    pp_7k: readFiniteNumber(entry.pp_7k),
    global_rank: readPositiveInteger(entry.global_rank),
    country_rank: readPositiveInteger(entry.country_rank),
    hit_accuracy: readFiniteNumber(entry.hit_accuracy),
    play_count: readNonNegativeInteger(entry.play_count),
    ranked_score: readNonNegativeInteger(entry.ranked_score),
    grade_counts: grades
      ? {
        ss: readNonNegativeInteger(grades.ss) ?? 0,
        ssh: readNonNegativeInteger(grades.ssh) ?? 0,
        s: readNonNegativeInteger(grades.s) ?? 0,
        sh: readNonNegativeInteger(grades.sh) ?? 0,
        a: readNonNegativeInteger(grades.a) ?? 0,
      }
      : null,
    global_change: readFiniteNumber(entry.global_change),
    country_change: readFiniteNumber(entry.country_change),
  };
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
  }
  return null;
}

function readNonNegativeInteger(value: unknown): number | null {
  const numberValue = readFiniteNumber(value);
  return numberValue != null && Number.isInteger(numberValue) && numberValue >= 0 ? numberValue : null;
}

function readPositiveInteger(value: unknown): number | null {
  const numberValue = readFiniteNumber(value);
  return numberValue != null && Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null;
}

export async function fetchLiveRankDeltas(country: string, userIds: number[]): Promise<LiveRankDeltaSnapshot> {
  const uniqueUserIds = [...new Set(userIds)]
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, 100);
  return fetchLiveJson(`/api/snapshots/rank-deltas?country=${encodeURIComponent(country)}&userIds=${uniqueUserIds.join(",")}`);
}

/* The /rankings skill and dan boards. One global projection filtered to the
   scope, so these are plain public reads like the pp board; the backend caches
   the response for its own 5-minute board rebuild. */
export async function fetchLiveSkillLeaderboard(params: {
  country: string;
  keys: number;
  axis: string;
  page: number;
}): Promise<SkillLeaderboardSnapshot> {
  const query = new URLSearchParams({
    country: params.country,
    keys: String(params.keys),
    axis: params.axis,
    page: String(Math.max(1, Math.floor(params.page))),
    pageSize: String(LEADERBOARD_PAGE_SIZE),
  });
  return fetchLiveJson(`/api/snapshots/skill-leaderboard?${query.toString()}`);
}

export async function fetchLiveDanLeaderboard(params: {
  country: string;
  keys: number;
  side: DanSide;
  skillset: string;
  page: number;
}): Promise<DanLeaderboardSnapshot> {
  const query = new URLSearchParams({
    country: params.country,
    keys: String(params.keys),
    side: params.side,
    skillset: params.skillset,
    page: String(Math.max(1, Math.floor(params.page))),
    pageSize: String(LEADERBOARD_PAGE_SIZE),
  });
  return fetchLiveJson(`/api/snapshots/dan-leaderboard?${query.toString()}`);
}

/* The clears board: verified course and practice-chart passes, same query
   shape as the dan board. */
export async function fetchLiveClearLeaderboard(params: {
  country: string;
  keys: number;
  side: DanSide;
  skillset: string;
  page: number;
}): Promise<ClearLeaderboardSnapshot> {
  const query = new URLSearchParams({
    country: params.country,
    keys: String(params.keys),
    side: params.side,
    skillset: params.skillset,
    page: String(Math.max(1, Math.floor(params.page))),
    pageSize: String(LEADERBOARD_PAGE_SIZE),
  });
  return fetchLiveJson(`/api/snapshots/clears-leaderboard?${query.toString()}`);
}

/* The unrated plays board: the plays the skill ratings leave out, one row
   per player and chart. Public read like the two boards above; the backend
   caches the board for its own 5-minute rebuild. */
export async function fetchLiveUnratedPlays(params: {
  country: string;
  keys: number | "all";
  sort: string;
  range: string;
  page: number;
}): Promise<UnratedPlaysSnapshot> {
  const query = new URLSearchParams({
    country: params.country,
    keys: String(params.keys),
    sort: params.sort,
    range: params.range,
    page: String(Math.max(1, Math.floor(params.page))),
    pageSize: String(LEADERBOARD_PAGE_SIZE),
  });
  return fetchLiveJson(`/api/snapshots/unrated-plays?${query.toString()}`);
}

export async function fetchLiveDanEstimates(items: LiveDanEstimateRequest[], estimatorVersion: number): Promise<LiveDanEstimateBatch> {
  return fetchLiveJson("/api/dan-estimates", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items, estimatorVersion, computeMissing: true }),
  });
}

/* Manual score submission from a profile page: the backend fetches the pasted
   score from the osu! API, verifies it belongs to the target player, and feeds
   it through the same ingest a live score takes. Open to anyone - the score
   itself is the proof of ownership - so the error side is a labelled reason
   rather than a thrown status: the dialog owes the submitter a real answer. */
export type LiveScoreSubmissionFailure =
  | "invalid_link"
  | "score_not_found"
  | "not_mania"
  | "not_owned"
  | "not_passed"
  | "player_untracked"
  | "player_not_found"
  | "osu_unavailable"
  | "rate_limited"
  | "failed"
  /* Private server links only (submitLiveServerScore). */
  | "mames_not_linked"
  | "mames_unavailable"
  | "torii_not_linked"
  | "torii_unavailable"
  | "ppysb_not_linked"
  | "ppysb_unavailable"
  | "beatmap_not_found"
  | "chart_outdated"
  | "chart_unavailable"
  | "unsupported_mods"
  | "rate_unknown";

const SCORE_SUBMISSION_FAILURES = new Set<LiveScoreSubmissionFailure>([
  "invalid_link", "score_not_found", "not_mania", "not_owned", "not_passed",
  "player_untracked", "player_not_found", "osu_unavailable",
  "mames_not_linked", "mames_unavailable", "torii_not_linked", "torii_unavailable", "ppysb_not_linked", "ppysb_unavailable", "beatmap_not_found", "chart_outdated", "chart_unavailable", "unsupported_mods", "rate_unknown",
]);

export interface LiveScoreSubmissionPlay {
  scoreId: number;
  beatmapId: number | null;
  title: string | null;
  version: string | null;
  accuracy: number | null;
  rank: string | null;
  pp: number | null;
  endedAt: string | null;
  /* Acronyms plus lazer settings, so a custom rate reads as its rate. Absent
     on answers from a backend older than the field. */
  mods?: OsuMod[];
  /* The verified osu! page for this score, in the id space that actually
     resolves to it. Never rebuild it from scoreId: the solo and legacy id
     spaces overlap, so /scores/{legacyId} can open a stranger's play. */
  scoreUrl: string | null;
  /* What the Skills tab keys a play by, and the chart's key count, so the
     dialog can ask for the play's MSD and dan. Absent on older backends. */
  legacyScoreId?: number | null;
  keyCount?: number | null;
  /* Set on a play added from a private server, whose scoreId is that
     server's own. */
  source?: LivePrivateServer;
}

export type LiveScoreSubmissionResult =
  | { ok: true; alreadyTracked: boolean; countries: string[]; play: LiveScoreSubmissionPlay }
  /* owner: who the score actually belongs to, on a "not_owned" answer. */
  | { ok: false; reason: LiveScoreSubmissionFailure; owner?: string | null; retryAfterMs?: number | null };

export type LiveScoreSubmissionResponse = LiveScoreSubmissionResult
  | { ok: true; queued: true; jobId: number };

export interface LiveScoreImportStatus {
  jobId: number;
  status: "queued" | "running" | "done";
  result?: LiveScoreSubmissionResult;
}

export async function fetchLiveScoreImportStatuses(userId: number, jobIds: number[], signal?: AbortSignal): Promise<LiveScoreImportStatus[]> {
  const query = new URLSearchParams({ userId: String(userId), ids: jobIds.slice(0, 50).join(",") });
  const result = await fetchLiveJson<{ statuses: LiveScoreImportStatus[] }>(`/api/score-submissions?${query}`, { signal });
  return result.statuses;
}

export async function submitLiveMissingScore(userId: number, link: string): Promise<LiveScoreSubmissionResponse> {
  return postScoreSubmission("/api/score-submissions", userId, { link });
}

/* The private servers "Add a missing score" takes plays from, each through
   its own backend routes (/api/<server>/...). */
export type LivePrivateServer = "mamestagram" | "torii" | "ppysb";

/* A private server play, by link or by its id from a play list, credited to
   the osu! account that linked the play's account on that server. Answered at
   once, never queued. */
export async function submitLiveServerScore(server: LivePrivateServer, userId: number, play: { link: string } | { scoreId: number }): Promise<LiveScoreSubmissionResult> {
  return await postScoreSubmission(`/api/${server}/scores`, userId, play) as LiveScoreSubmissionResult;
}

/* "map" is Mamestagram's and ppy.sb's only. */
export type LiveServerPlayList = "best" | "recent" | "map";

export interface LiveServerPlay {
  scoreId: number;
  beatmapId: number | null;
  title: string | null;
  version: string | null;
  keyCount: number | null;
  accuracy: number;
  rank: string | null;
  mods: OsuMod[];
  playedAt: string | null;
  added: boolean;
}

export type LiveServerPlaysResult =
  | { ok: true; accountName: string | null; plays: LiveServerPlay[] }
  | { ok: false; reason: "not_linked" | "unavailable" | "rate_limited" | "beatmap_not_found" | "failed" };

/* The plays of the account on `server` linked to a profile: its best, its
   latest, or (Mamestagram, ppy.sb) its plays on one chart. "account" names the linked
   account without listing anything, so a closed list costs the server no
   request. */
export async function fetchLiveServerPlays(server: LivePrivateServer, userId: number, list: LiveServerPlayList | "account", beatmapId?: number | null): Promise<LiveServerPlaysResult> {
  const base = getLiveBackendUrl();
  if (!base) return { ok: false, reason: "failed" };
  const query = new URLSearchParams({ userId: String(userId), list, ...(beatmapId ? { beatmapId: String(beatmapId) } : {}) });
  let response: Response;
  try {
    response = await fetch(`${base}/api/${server}/plays?${query}`, { credentials: "omit" });
  } catch {
    return { ok: false, reason: "failed" };
  }
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (response.ok && payload?.ok === true) {
    const name = payload.mamesName ?? payload.toriiName ?? payload.accountName;
    return { ok: true, accountName: typeof name === "string" ? name : null, plays: Array.isArray(payload.plays) ? payload.plays as LiveServerPlay[] : [] };
  }
  const reason = payload?.error;
  return {
    ok: false,
    reason: reason === "mames_not_linked" || reason === "torii_not_linked" || reason === "ppysb_not_linked" ? "not_linked"
      : reason === "mames_unavailable" || reason === "torii_unavailable" || reason === "ppysb_unavailable" ? "unavailable"
      : reason === "rate_limited" || reason === "beatmap_not_found" ? reason
      : response.status === 429 ? "rate_limited" : "failed",
  };
}

/* The beatmap id of an osu! or Mamestagram beatmap link, or null. */
export function beatmapIdFromLink(link: string): number | null {
  const trimmed = link.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  let raw: string | undefined;
  if (host === "osu.ppy.sh" || host === "old.ppy.sh") {
    raw = /^#[a-z]+\/(\d+)/.exec(url.hash)?.[1]
      ?? /^\/(?:beatmaps|b)\/(\d+)/.exec(url.pathname)?.[1];
  } else if (host === "mamesosu.net" || host.endsWith(".mamesosu.net")) {
    raw = /^\/beatmaps\/\d+\/(\d+)/.exec(url.pathname)?.[1];
  }
  const id = Number(raw);
  return raw && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/* The private server a link is on, of the ones the dialog takes plays from, or null. */
export function privateServerOfLink(link: string): LivePrivateServer | null {
  const key = detectPrivateServer(link)?.key;
  return key === "mamestagram" || key === "torii" || key === "ppysb" ? key : null;
}

async function postScoreSubmission(path: string, userId: number, play: { link: string } | { scoreId: number }): Promise<LiveScoreSubmissionResponse> {
  const base = getLiveBackendUrl();
  if (!base) return { ok: false, reason: "failed" };
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, ...play }),
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (response.status === 429) return { ok: false, reason: "rate_limited", retryAfterMs: retryAfterMs(response) };
  let payload: Record<string, unknown> | null = null;
  try {
    payload = await response.json() as Record<string, unknown>;
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.ok !== true) {
    const reason = typeof payload?.error === "string" ? payload.error : "failed";
    return {
      ok: false,
      reason: SCORE_SUBMISSION_FAILURES.has(reason as LiveScoreSubmissionFailure)
        ? reason as LiveScoreSubmissionFailure
        : "failed",
      owner: typeof payload?.owner === "string" ? payload.owner : null,
    };
  }
  return payload as unknown as LiveScoreSubmissionResponse;
}

/* Tells the backend which players a freshly dealt pack drew, so cold
   players' profile snapshots start fetching before their card is flipped.
   Fire-and-forget: the response only reports how many fetches started. */
export async function warmLivePackPlayers(userIds: number[]): Promise<void> {
  const uniqueUserIds = [...new Set(userIds)]
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, PACK_MAX_PLAYER_IDS);
  if (uniqueUserIds.length === 0) return;
  await fetchLiveJson("/api/packs/warm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userIds: uniqueUserIds }),
  });
}

export interface LivePackCardStats {
  /* The card these collectors hold, echoed back so a hand of answers can be
     matched to the cards that asked. */
  cardKey: string;
  userId: number;
  owners: number;
  copies: number;
}

export interface LivePackPulledStats {
  userId: number;
  owners: number;
  copies: number;
  pullEvents7d: number;
  lastPulledAt: number | null;
}

export interface LivePackPullFeedEntry {
  id: number;
  ownerUserId: number;
  ownerUsername: string;
  cardUserId: number;
  cardUsername: string;
  cardCountryCode: string;
  cardAvatarUrl: string | null;
  tier: string | null;
  packType: string;
  isNew: boolean;
  isFirstGlobal: boolean;
  pulledAt: number;
  /* Set on a team card's pull; cardUsername is then the team's name. */
  team?: { teamId: number; flagUrl: string | null } | null;
}

/* Community ownership counts for a hand of cards ("owned by N collectors").
   Addressed by card key, because that is what a card is: a player's ordinary
   card, their GOAT and each one the grant desk handed out are counted apart,
   and only the caller looking at a card knows which of them is on screen. */
export async function fetchLivePackCardStats(cardKeys: string[]): Promise<LivePackCardStats[]> {
  const uniqueKeys = [...new Set(cardKeys)].filter((key) => key.length > 0).slice(0, PACK_MAX_PLAYER_CARDS);
  if (uniqueKeys.length === 0) return [];
  const body = await fetchLiveJson<{ cards?: LivePackCardStats[] }>(
    `/api/packs/card-stats?keys=${uniqueKeys.map(encodeURIComponent).join(",")}`,
  );
  return Array.isArray(body.cards) ? body.cards : [];
}

/* How many of one collector's copies of a card arrived as gifts, and from
   whom. A holding is one row with a copy count, so a gifted copy that lands on
   a card its owner already held leaves nothing on the row: this is the only
   place it can be read. Public, like the ownership count above. */
export interface LivePackCardGifts { copies: number; senders: { userId: number; username: string; copies: number }[] }
export async function fetchLivePackCardGifts(ownerUserId: number, cardKey: string): Promise<LivePackCardGifts> {
  return fetchLiveJson(`/api/packs/card-gifts?owner=${ownerUserId}&card=${encodeURIComponent(cardKey)}`);
}

/* Every edition one collector has pulled, card key to editions (best first).
   Public like the shelf it decorates (live-backend pack-run.ts). */
export async function fetchLivePackEditions(userId: number): Promise<Record<string, string[]>> {
  const body = await fetchLiveJson<{ editions?: Record<string, string[]> }>(`/api/packs/editions/${userId}`);
  return body.editions && typeof body.editions === "object" ? body.editions : {};
}

export interface LivePackRunBoardEntry {
  userId: number;
  username: string;
  bestAnte: number;
  bestHand: number;
  runsWon: number;
  level: number;
}

export async function fetchLivePackRunBoard(): Promise<LivePackRunBoardEntry[]> {
  const body = await fetchLiveJson<{ entries?: LivePackRunBoardEntry[] }>("/api/packs/run/board");
  return Array.isArray(body.entries) ? body.entries : [];
}

export interface LiveChainRunBoardEntry {
  rank: number;
  userId: number;
  username: string;
  cc?: string;
  round: number;
  bestRow: number;
  rows: number;
  finished: boolean;
  updatedAt: number;
}

export type LiveChainBoardPeriod = "all" | "month" | "day";

/* The chain run's board for a period (all time, or this UTC month): each
   player's best run, by round reached then best row, plus `user`'s own entry
   when asked for. */
export async function fetchLiveChainRunBoard(
  period: LiveChainBoardPeriod = "all",
  user?: number | null,
  limit = 20,
): Promise<{ entries: LiveChainRunBoardEntry[]; mine: LiveChainRunBoardEntry | null }> {
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(50, Math.floor(limit)))), period });
  if (user) params.set("user", String(user));
  const body = await fetchLiveJson<{ entries?: LiveChainRunBoardEntry[]; mine?: LiveChainRunBoardEntry | null }>(`/api/chain-run/board?${params}`);
  return { entries: Array.isArray(body.entries) ? body.entries : [], mine: body.mine ?? null };
}

/* The cards a guest chain run plays on: a slice of the pool plus the GOATs
   (see the backend's getChainGuestPool). */
export async function fetchLiveChainGuestPool<Card>(): Promise<{ cards: Card[]; goats: Card[]; charts: Card[] } | null> {
  try {
    const body = await fetchLiveJson<{ cards?: Card[]; goats?: Card[]; charts?: Card[] }>("/api/chain-run/guest-pool");
    return Array.isArray(body.cards)
      ? { cards: body.cards, goats: Array.isArray(body.goats) ? body.goats : [], charts: Array.isArray(body.charts) ? body.charts : [] }
      : null;
  } catch {
    return null;
  }
}

/* One board entry and what its run was built from (snapshot null on entries
   older than snapshots); null when the player has no entry for the period. */
export async function fetchLiveChainRunSheet<Snapshot>(
  userId: number,
  period: LiveChainBoardPeriod,
): Promise<{ entry: LiveChainRunBoardEntry; snapshot: Snapshot | null } | null> {
  try {
    return await fetchLiveJson(`/api/chain-run/board/${userId}?period=${period}`);
  } catch {
    return null;
  }
}

/* How the community holds one player's own card ("your card got pulled"). */
export async function fetchLivePackPulledStats(userId: number): Promise<LivePackPulledStats> {
  return fetchLiveJson(`/api/packs/pulled-stats/${userId}`);
}

// ---------------------------------------------------------------------------
// Community collections (/packs/collections)
// ---------------------------------------------------------------------------
// The pack economy read as a whole rather than as one viewer's shelf. Public
// and browser-direct, cached for a minute on the backend, so these are plain
// fetches rather than server functions: every viewer gets the same page.
// Mirrors backend/src/features/pack-community.ts.

export interface LivePackCollector {
  userId: number;
  username: string;
  countryCode: string | null;
  avatarUrl: string;
  /* Whether the backend has a users row for them. An untracked collector still
     holds cards, they just have no country and no live profile behind them. */
  tracked: boolean;
  /* Cards is holdings (a player's GOAT and their ordinary card are two);
     players is the distinct people on the shelf, which is what the pool ratio
     is measured in. */
  cards: number;
  players: number;
  copies: number;
  goats: number;
  /* Eternal-tier copies held. */
  eternals: number;
  duplicates: number;
  recycled: number;
  firstFinds: number;
  /* Null on a wallet that predates the banked open count, which is not the
     same as zero and must not be printed as one. */
  packsOpened: number | null;
  joinedAt: number;
  lastPulledAt: number;
  completion: LivePackCollectorCompletion;
}

/* Ordinary player and team pools plus the honorary roster. */
export interface LivePackCollectorCompletion {
  poolTotal: number;
  poolOwnedCount: number;
  goatsOwned: number;
  goatsTotal: number;
  teamsTotal: number;
  teamsOwned: number;
}

export interface LivePackCommunityCard {
  userId: number;
  username: string;
  avatarUrl: string;
  countryCode: string;
  owners: number;
  copies: number;
  mintedTotal: number;
}

export interface LivePackCommunityTotals {
  collectors: number;
  packsOpened: number;
  cardsMinted: number;
  distinctHoldings: number;
  playersCarded: number;
  goatCardsMinted: number;
  cardsRecycled: number;
  poolTotal: number;
  goatRosterSize: number;
  firstPullAt: number | null;
  tierCopies: Record<string, number>;
  oneOfAKind: number;
}

export interface LivePackCommunityStats {
  totals: LivePackCommunityTotals;
  boards: {
    packsOpened: LivePackCollector[];
    biggestCollections: LivePackCollector[];
    goatHolders: LivePackCollector[];
    firstFinds: LivePackCollector[];
    longestStanding: LivePackCollector[];
    completion: LivePackCollector[];
    /* Mastery levels summed over every card held; missing from an older
       backend. */
    mastery?: Array<LivePackCollector & { mastery: number }>;
    rarestCards: LivePackCommunityCard[];
    mostOwnedCards: LivePackCommunityCard[];
  };
  computedAt: number;
}

export type LivePackCollectorSort = "cards" | "copies" | "packs" | "goats" | "eternals";

export interface LivePackCollectorProfile {
  collector: LivePackCollector;
  completion: LivePackCollectorCompletion;
  showcase: ServerPackCollectionCard[];
  ranks: { cards: number; packsOpened: number | null };
}

export interface LivePackCollectorPage {
  collectors: LivePackCollector[];
  total: number;
}

import { PACK_CARD_MARKS, type PackCardMark } from "./pack-collection";
export { PACK_CARD_MARKS, type PackCardMark };

export interface LivePackCommunityCollectionPage {
  cards: ServerPackCollectionCard[];
  total: number;
  tierCounts: Record<string, number>;
  /* Over the whole shelf, like tierCounts, whatever the page was filtered to. */
  markCounts: Record<PackCardMark, number>;
  filterCounts?: ServerPackCollectionPage["filterCounts"];
  playerCount?: number;
  teamCount?: number;
}

/* What to put in ?collector= for a link into someone's shelf.

   The name, because the link is a thing people read and paste, and an
   untracked collector's frozen wallet name still resolves server-side. But a
   collector the backend cannot name at all is labelled `user <id>`, and that
   placeholder resolves to nobody: the lookup searches the users
   projection and the frozen names for a literal match and 404s, which the
   shelf reads as "has not opened a pack". Those link by id, which always
   resolves.

   A numeric-only real username needs the explicit name marker. Without it the
   shelf cannot distinguish osu! user `080106` from osu! id 80106 after URL
   parsing turns both into the same run of digits. */
export function packCollectorParam(collector: { userId: number; username: string }): string {
  const id = String(collector.userId);
  if (!collector.username || collector.username === `user ${id}`) return id;
  return /^\d+$/.test(collector.username) ? `name:${collector.username}` : collector.username;
}

/* Turn the shareable route value back into the backend's deliberately
   separate id/name parameters. Bare digits remain the legacy id form; only
   links for numeric-only usernames carry the marker above. */
export function parsePackCollectorParam(collector: string): { userId: number } | { username: string } {
  if (collector.startsWith("name:")) return { username: collector.slice("name:".length) };
  const userId = /^\d+$/.test(collector) ? Number(collector) : 0;
  if (Number.isSafeInteger(userId) && userId > 0) return { userId };
  return { username: collector };
}

/* Old shared links used bare digits for both meanings. Keep id first so those
   links retain their old meaning, then try the exact username only when that
   id has no collection. New numeric-name links never need the fallback. */
export function packCollectorLookupSpecs(collector: string): Array<{ userId: number } | { username: string }> {
  const primary = parsePackCollectorParam(collector);
  return "userId" in primary ? [primary, { username: collector }] : [primary];
}

/* The marker disambiguates the request, not the text shown in the page
   header, empty state or analytics. */
export function packCollectorLabel(collector: string): string {
  return collector.startsWith("name:") ? collector.slice("name:".length) : collector;
}

/* One collector's chosen cards, as the showcase wall and their own page
   render them. */
/* Who a showcase belongs to. Narrower than LivePackCollector on purpose: the
   wall prints a name and a card count, and the rest would cost the full
   economy roll-up to compute. */
export interface LivePackShowcaseCollector {
  userId: number;
  username: string;
  countryCode: string | null;
  avatarUrl: string;
  tracked: boolean;
  cards: number;
  goats: number;
}

/* One wall entry: an individual card or ordered set, with its spotlight owner. */
export interface LivePackShowcaseWallCard {
  set?: { id: number; name: string; cards: ServerPackCollectionCard[] };
  card: ServerPackCollectionCard;
  collector: LivePackShowcaseCollector;
  showcasedAt: number;
}

/* One collector's chosen cards on their own. What the viewer's own row reads:
   it needs the cards, not the board ranks the collector profile carries, and
   this one never waits on the cached economy roll-up. */
export async function fetchLivePackShowcaseCards(userId: number, options: { fresh?: boolean } = {}): Promise<ServerPackCollectionCard[]> {
  const query = new URLSearchParams({ userId: String(userId) });
  // Skips the browser's short cache, for reading back a showcase just changed.
  if (options.fresh) query.set("fresh", String(Date.now()));
  const body = await fetchLiveJson<{ cards?: ServerPackCollectionCard[] }>(
    `/api/packs/community/showcase?${query.toString()}`,
  );
  return Array.isArray(body.cards) ? body.cards : [];
}

/* The shared card board (backend features/pack-boards.ts). The table is cut
   into regions; the overview lists the ones with cards and their versions. */
export interface LivePackBoardOverview {
  regions: [id: number, cards: number, version: number][];
  total: number;
  owners: number;
  /* Stacking numbers from here up are under a day old: protected from other
     players' cards. */
  freshFrom: number;
}

export async function fetchLivePackBoardOverview(): Promise<LivePackBoardOverview> {
  const body = await fetchLiveJson<Partial<LivePackBoardOverview>>("/api/packs/board/overview");
  return {
    regions: Array.isArray(body.regions) ? body.regions : [],
    total: Number(body.total) || 0,
    owners: Number(body.owners) || 0,
    freshFrom: Number(body.freshFrom) || 0,
  };
}

/* Regions' zoomed-out colour grids (backend regionPreview): one byte per
   half-card cell, the tier of the top card there (1-based, 0 for bare table),
   64 cells a side plus a 2-cell margin. Sent deflated and base64'd. */
export async function fetchLivePackBoardPreviews(ids: number[]): Promise<[id: number, version: number, cells: Uint8Array][]> {
  const body = await fetchLiveJson<{ previews?: [number, number, string][] }>(`/api/packs/board/previews?ids=${ids.join(",")}`);
  const previews = Array.isArray(body.previews) ? body.previews : [];
  return Promise.all(previews.map(async ([id, version, packed]): Promise<[number, number, Uint8Array]> => {
    const raw = Uint8Array.from(atob(packed), (char) => char.charCodeAt(0));
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return [id, version, new Uint8Array(await new Response(stream).arrayBuffer())];
  }));
}

/* The full held cards behind board placements, for drawing their real faces
   up close: [owner, key, card] for each "owner:key" asked for that is still
   held. At most 60 a call. */
export async function fetchLivePackBoardFaces(pairs: string[]): Promise<[number, string, ServerPackCollectionCard][]> {
  const body = await fetchLiveJson<{ cards?: [number, string, ServerPackCollectionCard][] }>(
    `/api/packs/board/faces?c=${encodeURIComponent(pairs.join(","))}`,
  );
  return Array.isArray(body.cards) ? body.cards : [];
}

/* Regions' cards, each as eight numbers in a flat list (z, owner index,
   owner's card number, face index, x, y, turn, size), with the faces (key,
   tier, player name) and owners (id, name, the lowest card number they laid
   in the last day or null) they point at. */
export interface LivePackBoardRegions {
  regions: { id: number; version: number; cards: number[] }[];
  faces: [string, string | null, string][];
  owners: [number, string, (number | null)?][];
}

export async function fetchLivePackBoardRegions(ids: number[]): Promise<LivePackBoardRegions> {
  const body = await fetchLiveJson<Partial<LivePackBoardRegions>>(`/api/packs/board/regions?ids=${ids.join(",")}`);
  return {
    regions: Array.isArray(body.regions) ? body.regions : [],
    faces: Array.isArray(body.faces) ? body.faces : [],
    owners: Array.isArray(body.owners) ? body.owners : [],
  };
}

/* One collector's cards on the table (card number, region, key), their cap,
   and every card they could lay down (key, tier, copies, player name). */
export interface LivePackBoardOwner {
  cards: [n: number, region: number, key: string][];
  cap: number;
  inventory: [key: string, tier: string | null, copies: number, name: string][];
}

/* `cardsOnly` skips the inventory, for counting what is down. */
export async function fetchLivePackBoardOwner(userId: number, cardsOnly = false): Promise<LivePackBoardOwner> {
  const body = await fetchLiveJson<Partial<LivePackBoardOwner>>(`/api/packs/board/owner/${userId}${cardsOnly ? "?only=cards" : ""}`);
  return {
    cards: Array.isArray(body.cards) ? body.cards : [],
    cap: Number(body.cap) || 0,
    inventory: Array.isArray(body.inventory) ? body.inventory : [],
  };
}

/* The shared wall pages over cards and whole sets. Owners are shown only
   when inspecting a card. cardTotal counts cards; total drives pagination. */
export type LivePackShowcaseWallKind = "players" | "teams" | "sets";

export async function fetchLivePackShowcaseWall(options: {
  page?: number;
  pageSize?: number;
  /* Only the cards wearing this mark, sets flattened to the members that do. */
  mark?: PackCardMark | null;
  /* Player or team cards alone (sets' members included), or only the sets. */
  kind?: LivePackShowcaseWallKind | null;
  fresh?: boolean;
} = {}): Promise<{
  cards: LivePackShowcaseWallCard[];
  total: number;
  cardTotal?: number;
  /* Over the whole wall, whatever the page was filtered to; the backend
     sends them with the first page only. */
  markCounts?: Record<PackCardMark, number>;
  kindCounts?: Record<LivePackShowcaseWallKind, number>;
}> {
  const query = new URLSearchParams();
  if (options.page) query.set("page", String(options.page));
  if (options.pageSize) query.set("pageSize", String(options.pageSize));
  if (options.mark) query.set("mark", options.mark);
  if (options.kind) query.set("kind", options.kind);
  // Skips the browser's ten-second cache, for the read straight after a save:
  // the whole point of the wall is that you put something on it and see it.
  if (options.fresh) query.set("fresh", String(Date.now()));
  return fetchLiveJson(`/api/packs/community/showcases?${query.toString()}`);
}

/* The whole hub in one read: totals plus every record board. */
export async function fetchLivePackCommunityStats(): Promise<LivePackCommunityStats> {
  return fetchLiveJson("/api/packs/community/stats");
}

export type LivePackCollectorBoard = "completion" | "mastery" | "packsOpened" | "biggestCollections" | "goatHolders" | "firstFinds" | "longestStanding";

/* Where one collector stands on each record board they are on at all. */
export interface LivePackCollectorStanding {
  boards: Partial<Record<LivePackCollectorBoard, { rank: number; collector: LivePackCollector & { mastery?: number } }>>;
}

export async function fetchLivePackCollectorStanding(userId: number): Promise<LivePackCollectorStanding> {
  return fetchLiveJson(`/api/packs/community/standing?userId=${Math.floor(userId)}`);
}

export async function fetchLivePackCollectors(options: {
  page?: number;
  pageSize?: number;
  query?: string;
  sort?: LivePackCollectorSort;
} = {}): Promise<LivePackCollectorPage> {
  const query = new URLSearchParams();
  if (options.page) query.set("page", String(options.page));
  if (options.pageSize) query.set("pageSize", String(options.pageSize));
  if (options.query?.trim()) query.set("q", options.query.trim());
  if (options.sort) query.set("sort", options.sort);
  return fetchLiveJson(`/api/packs/community/collectors?${query.toString()}`);
}

/* One collector, addressed however the link that reached us named them. Throws
   LiveBackendRequestError with a 404 for an account that has never opened a
   pack, which the page reads as "no such collector" rather than as an outage. */
export async function fetchLivePackCollector(spec: { userId?: number; username?: string }): Promise<LivePackCollectorProfile> {
  const query = new URLSearchParams();
  if (spec.userId) query.set("userId", String(spec.userId));
  if (spec.username) query.set("username", spec.username);
  return fetchLiveJson(`/api/packs/community/collector?${query.toString()}`);
}

export async function fetchLivePackCollectorCards(userId: number, options: {
  page?: number;
  pageSize?: number;
  tier?: string;
  query?: string;
  mark?: PackCardMark | null;
  /* The public shelf includes teams; the showcase picker reads them
     separately, so calls without a pool keep the player-only read. */
  pool?: "all" | "players" | "teams";
  /* Rarity when left out. */
  sort?: "mastery" | null;
} = {}): Promise<LivePackCommunityCollectionPage> {
  const query = new URLSearchParams();
  if (options.page) query.set("page", String(options.page));
  if (options.pageSize) query.set("pageSize", String(options.pageSize));
  if (options.tier && options.tier !== "all") query.set("tier", options.tier);
  if (options.query?.trim()) query.set("q", options.query.trim());
  if (options.mark) query.set("mark", options.mark);
  if (options.sort) query.set("sort", options.sort);
  if (options.pool) {
    query.set("teams", "1");
    if (options.pool !== "all") query.set(options.pool === "teams" ? "teamsOnly" : "playersOnly", "1");
  }
  return fetchLiveJson(`/api/packs/community/collection/${userId}?${query.toString()}`);
}

/* The streak game's per-player question numbers (oldest top play, DT/7K
   counts, playtime, join date, followers, replay views), read from the
   backend's stored projections. Every field nullable: a null means that
   question is not asked about this player, never that anything should be
   fetched. Cheap by design (local projections + an hour of browser cache), so
   the game can call it once per page of the pool. */
export interface LiveStreakPlayerMetrics {
  userId: number;
  oldestTopAt: number | null;
  dtTop: number | null;
  k7Top: number | null;
  playTimeHours: number | null;
  joinedAt: number | null;
  followers: number | null;
  replayViews: number | null;
}

export async function fetchLiveStreakMetrics(userIds: number[]): Promise<Map<number, LiveStreakPlayerMetrics>> {
  const uniqueUserIds = [...new Set(userIds)]
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, 50);
  const metrics = new Map<number, LiveStreakPlayerMetrics>();
  if (uniqueUserIds.length === 0) return metrics;
  const body = await fetchLiveJson<{ players?: Record<string, LiveStreakPlayerMetrics> }>(
    `/api/packs/streak-metrics?ids=${uniqueUserIds.join(",")}`,
  );
  for (const [key, value] of Object.entries(body.players ?? {})) {
    const userId = Number(key);
    if (Number.isInteger(userId) && userId > 0 && value && typeof value === "object") metrics.set(userId, value);
  }
  return metrics;
}

/* The blitz higher-or-lower board: the ten longest streaks recorded in a
   pool, plus where the viewer sits when they did not make it. Public, like
   every other leaderboard here, and read fresh rather than cached because it
   is sitting next to the game that changes it. */
export interface LiveStreakBoardEntry {
  rank: number;
  userId: number;
  username: string;
  /* Null for an account the backend has no `users` row for yet. */
  countryCode: string | null;
  streak: number;
  achievedAt: number;
}

export interface LiveStreakBoard {
  pool: "top500" | "top" | "anyone";
  entries: LiveStreakBoardEntry[];
  viewer: LiveStreakBoardEntry | null;
}

export async function fetchLiveStreakBoard(
  pool: "top500" | "top" | "anyone",
  viewerId?: number | null,
): Promise<LiveStreakBoard> {
  const me = Number.isInteger(viewerId) && (viewerId ?? 0) > 0 ? `&me=${viewerId}` : "";
  const body = await fetchLiveJson<Partial<LiveStreakBoard>>(`/api/packs/games/streak/board?pool=${pool}${me}`);
  return {
    pool,
    entries: Array.isArray(body.entries) ? body.entries : [],
    viewer: body.viewer ?? null,
  };
}

export interface LiveStreakRemoveResult {
  ok: boolean;
  removed: boolean;
  entry: LiveStreakBoardEntry | null;
  runsDeleted: number;
}

/* Moderation for the blitz board, done from the board itself. Deletes one
   record (and that account's ended runs in the pool); the account keeps
   playing and can set another streak, so this removes a result rather than a
   player. True-admin only, and server-side rather than a browser fetch for the
   same reason every other admin call here is: the backend token never leaves
   the server. */
export const removeLiveStreakBest = createServerFn({ method: "POST" })
  .validator((data: { userId?: unknown; pool?: unknown }) => {
    const userId = Number(data?.userId);
    if (!Number.isInteger(userId) || userId <= 0) throw new Error("A user id is required.");
    return {
      userId,
      pool: data?.pool === "top500" || data?.pool === "anyone" ? data.pool : "top" as const,
    };
  })
  .handler(async ({ data }): Promise<LiveStreakRemoveResult> => {
    await requireTrueAdminAccess("Server remove streak best");
    const base = getServerLiveBackendUrl();
    if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
    const headers: HeadersInit = { "content-type": "application/json" };
    if (process.env.LIVE_ADMIN_TOKEN) headers.authorization = `Bearer ${process.env.LIVE_ADMIN_TOKEN}`;
    const response = await fetch(`${base}/api/admin/packs/streak/remove`, {
      method: "POST",
      headers,
      body: JSON.stringify({ userId: data.userId, pool: data.pool }),
    });
    const body = await response.json() as LiveStreakRemoveResult & { error?: unknown };
    if (!response.ok) {
      throw new Error(response.status === 404 ? "That account has no streak in this pool." : `Server ${response.status}`);
    }
    return body;
  });

export interface LiveSharedPackCard {
  owner: { userId: number; username: string };
  card: {
    userId: number;
    username: string;
    avatarUrl: string;
    countryCode: string;
    tier: string | null;
    tierLabel: string | null;
    /* Badge text this one holding was given, printed on the card art in place
       of the tier's name. Null for every ordinary card. */
    customLabel: string | null;
    /* Ember burnt or Frost froze a copy of it: the shared card wears it too. */
    spell?: "burnt" | "frozen";
    /* And the image it floats in its background in place of the tier's own
       pattern, for the same reason: a shared card has to look like the card
       its owner holds. Null for every ordinary card. */
    motif: CardMotif | null;
    /* The player's supporter look, present only while they are an active
       supporter. Absent on a backend older than supporter looks. */
    supporterLook?: SupporterLook | null;
    skills: unknown | null;
    pp: number;
    globalRank: number;
    copies: number;
    firstPulledAt: number;
  };
  owners: number;
  /* Mint order: #1 is whoever pulled this card first, anywhere. Null for a
     pull the log never saw (anonymous wallets, and anything from before the
     serial registry existed). mintedTotal is the denominator, counting owners
     who have since recycled the card away. */
  /* Absent on a backend older than the serial registry, so read defensively
     rather than trusting the field to be there. */
  serial: number | null;
  mintedTotal: number;
  /* The exact recent event requested by a live-feed link. Optional so the
     frontend remains compatible while the backend rolls out; null for plain
     durable collection links and for an event that has aged out. */
  pullEvent?: { id: number; pulledAt: number; isNew: boolean } | null;
  /* Set only when the pull log recorded this card arriving at the GOAT tier.
     Null for a card pulled out of the ranked pool before the player joined the
     honorary roster, and for pulls older than the log. */
  goatPull: { packType: string; pulledAt: number } | null;
  /* Set on a team card (key "team:<id>"): card.userId is the negative team
     id and card.username the team's name. */
  team?: { teamId: number; name: string; shortName: string; flagUrl: string | null; coverUrl: string | null } | null;
}

/* One owned card as a shareable artifact: backs the /pull/{owner}/{card}
   permalink page. A live-feed link includes pullId so a duplicate uses that
   event's date instead of the holding's first date. Throws on 404 when the
   card was recycled away or never synced. */
export async function fetchLivePackSharedCard(
  ownerId: number,
  /* A card key: the player's id for their ordinary card, "<id>:goat",
     "<id>:v<n>" for one the grant desk handed out, or "team:<id>". A
     collector holding several cards of one player has a link to each. */
  cardKey: string | number,
  pullId?: number,
): Promise<LiveSharedPackCard> {
  const normalizedPullId = Math.floor(Number(pullId) || 0);
  const query = normalizedPullId > 0 ? `?pull=${normalizedPullId}` : "";
  return fetchLiveJson(`/api/packs/pulled-card/${Math.floor(ownerId)}/${encodeURIComponent(cardKey)}${query}`);
}

/* A player's supporter card look, avatar frame, name style and profile theme, for the
   profile card and hero (collection payloads carry the look inline). Null when they are not an
   active supporter, and on any failure: an ordinary card and a bare avatar are
   the safe fallback. Cached in memory per user id for a few minutes, so moving
   between profile tabs does not refetch it. */
const SUPPORTER_LOOK_TTL_MS = 5 * 60_000;
export interface SupporterProfileLook {
  look: SupporterLook | null;
  /* When their current unbroken run began, which sets their rank; null unless active. */
  runStartedAt: number | null;
  /* An admin pinned their rank: no tenure or next rank to show. */
  rankPinned: boolean;
  /* A monthly subscription keeps their time renewing. */
  renewing: boolean;
  /* A renewing supporter whose subscription is $10 or more a payment. */
  patron: boolean;
  /* An earlier rank they chose to show instead of the current one (0 Amber .. 11 Holo). */
  shownRank: number | null;
  /* Whether that renewing rank shows its fire; the supporter can turn it off. */
  rankFire: boolean;
  frame: SupporterAvatarFrameId | null;
  nameStyle: SupporterNameStyleId | null;
  nameFont: SupporterNameFontId | null;
  /* The outline round their name, six hex digits; null for none. */
  nameOutline: string | null;
  profileTheme: SupporterProfileThemeId | null;
  profileThemeOptions: ProfileThemeOptions;
  /* Their own theme, when they wear one instead of a built-in (profileTheme is then null). */
  customTheme: CustomTheme | null;
  /* The supporter's four insight cards, null for the usual four. */
  profileStats: ProfileStatId[] | null;
  /* The keymode their strongest-skill card shows; null follows their main keymode. */
  profileSkillKeys: number | null;
  profileStatsData: ProfileStatsData;
  /* Plays they put in place of the newest and oldest top play, null for those two. */
  profilePlays: ProfilePlays | null;
  /* Their sleeve, binder and reveal confetti in packs. */
  packStyle: SupporterPackStyle;
  /* Their own dan, which the Dan license frame shows; null without a verdict. */
  dan: FrameDan | null;
  /* The dans on their Trophy shelf frame, left to right (five at most). */
  shelf: FrameDan[];
  /* Their osu! name, which the Desktop icon frame labels itself with. */
  username: string | null;
  /* The figure beside their profile's numbers, null for none. */
  companion: SupporterCompanion | null;
}
const NO_SUPPORTER_LOOK: SupporterProfileLook = { look: null, runStartedAt: null, rankPinned: false, renewing: false, patron: false, shownRank: null, rankFire: true, frame: null, nameStyle: null, nameFont: null, nameOutline: null, profileTheme: null, profileThemeOptions: {}, customTheme: null, profileStats: null, profileSkillKeys: null, profileStatsData: {}, profilePlays: null, packStyle: NO_PACK_STYLE, companion: null, dan: null, shelf: [], username: null };
interface SupporterLookCacheEntry {
  at: number;
  value: Promise<SupporterProfileLook>;
  /* Set once the request settles, for the peek helpers. */
  settled?: SupporterProfileLook;
}
const supporterLookCache = new Map<number, SupporterLookCacheEntry>();
/* Players whose look was just saved here: their next read skips the browser's
   HTTP cache too (the public read is cacheable for 30s), or a profile opened
   right after a save would show the old look. */
const supporterLooksToReload = new Set<number>();

/* A look tried on at /supporter and shown on the viewer's own profile
   (supporter-preview.ts): while it is set, every read of that player's look
   here, and their name, frame, sleeve and row in lists, wears it instead.
   Nothing about it leaves this browser. */
let lookPreview: { userId: number; look: Partial<SupporterProfileLook> } | null = null;
const lookPreviewListeners = new Set<() => void>();

export function setSupporterLookPreview(userId: number, look: Partial<SupporterProfileLook> | null): void {
  const next = look && userId > 0 ? { userId, look } : null;
  if (!next && !lookPreview) return;
  lookPreview = next;
  previewRowThemes = null;
  for (const listener of lookPreviewListeners) listener();
  for (const listener of nameStyleListeners) listener();
}

export function supporterLookPreviewFor(userId: number): Partial<SupporterProfileLook> | null {
  return lookPreview?.userId === userId ? lookPreview.look : null;
}

export function subscribeSupporterLookPreview(listener: () => void): () => void {
  lookPreviewListeners.add(listener);
  return () => lookPreviewListeners.delete(listener);
}

/* The look with the preview laid over it, for the previewed player. */
function withLookPreview(userId: number, value: SupporterProfileLook): SupporterProfileLook {
  return lookPreview?.userId === userId ? { ...value, ...lookPreview.look } : value;
}

/* What the peek helpers read: the settled look, previewed. */
function peekSettledLook(userId: number): SupporterProfileLook | undefined {
  const id = Math.floor(Number(userId) || 0);
  const settled = freshSupporterLookEntry(id)?.settled;
  return lookPreview?.userId === id ? withLookPreview(id, settled ?? NO_SUPPORTER_LOOK) : settled;
}

function freshSupporterLookEntry(userId: number): SupporterLookCacheEntry | undefined {
  const cached = supporterLookCache.get(userId);
  return cached && Date.now() - cached.at < SUPPORTER_LOOK_TTL_MS ? cached : undefined;
}

export function fetchLiveSupporterProfileLook(userId: number): Promise<SupporterProfileLook> {
  const id = Math.floor(Number(userId) || 0);
  if (lookPreview?.userId === id) return fetchSupporterProfileLookUnpreviewed(id).then((value) => withLookPreview(id, value));
  return fetchSupporterProfileLookUnpreviewed(id);
}

function fetchSupporterProfileLookUnpreviewed(id: number): Promise<SupporterProfileLook> {
  if (id <= 0 || !getLiveBackendUrl()) return Promise.resolve(NO_SUPPORTER_LOOK);
  const cached = freshSupporterLookEntry(id);
  if (cached) return cached.value;
  const entry: SupporterLookCacheEntry = { at: Date.now(), value: Promise.resolve(NO_SUPPORTER_LOOK) };
  const reload = supporterLooksToReload.delete(id);
  entry.value = fetchLiveJson<unknown>(`/api/supporters/look/${id}`, reload ? { cache: "reload" } : undefined)
    .then((body) => {
      const value = parseSupporterProfileLook(body);
      entry.settled = value;
      return value;
    })
    .catch(() => {
      if (supporterLookCache.get(id) === entry) supporterLookCache.delete(id);
      return NO_SUPPORTER_LOOK;
    });
  supporterLookCache.set(id, entry);
  return entry.value;
}

/* The backend's answer for one player's look, checked field by field. */
export function parseSupporterProfileLook(raw: unknown): SupporterProfileLook {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // a workshop frame comes with its art, which every frame on the page draws from
  registerWorkshopFrames(parseWorkshopFrameArt(body.frameArt));
  return {
    look: parseSupporterLook(body.look ?? null),
    runStartedAt: typeof body.runStartedAt === "number" && Number.isFinite(body.runStartedAt) ? body.runStartedAt : null,
    rankPinned: body.rankPinned === true,
    renewing: body.renewing === true,
    patron: body.renewing === true && body.patron === true,
    shownRank: Number.isInteger(body.shownRank) && Number(body.shownRank) >= 0 && Number(body.shownRank) < 12 ? Number(body.shownRank) : null,
    rankFire: body.rankFire !== false,
    frame: isSupporterAvatarFrame(body.frame) ? body.frame : null,
    nameStyle: isSupporterNameStyle(body.nameStyle) ? body.nameStyle : null,
    nameFont: isSupporterNameFont(body.nameFont) ? body.nameFont : null,
    nameOutline: isSupporterNameOutline(body.nameOutline) ? body.nameOutline : null,
    profileTheme: isSupporterProfileTheme(body.profileTheme) ? body.profileTheme : null,
    profileThemeOptions: parseProfileThemeOptions(body.profileThemeOptions),
    customTheme: parseCustomTheme(body.customTheme),
    profileStats: parseProfileStats(body.profileStats),
    profileSkillKeys: Number.isInteger(body.profileSkillKeys) && Number(body.profileSkillKeys) >= 1 && Number(body.profileSkillKeys) <= 18 ? Number(body.profileSkillKeys) : null,
    profileStatsData: parseProfileStatsData(body.profileStatsData),
    profilePlays: parseProfilePlays(body.profilePlays),
    packStyle: parsePackStyle(body.packStyle),
    companion: parseSupporterCompanion(body.companion),
    dan: parseFrameDan(body.dan),
    shelf: Array.isArray(body.shelf) ? body.shelf.map(parseFrameDan).filter((dan): dan is FrameDan => dan !== null).slice(0, 5) : [],
    username: typeof body.username === "string" && body.username ? body.username : null,
  };
}

/* A look the server render already fetched (the profile route's loader),
   handed to the browser's cache so the page and everything that peeks at it
   start from it instead of fetching it again. */
export function seedLiveSupporterLook(userId: number, raw: unknown): SupporterProfileLook {
  const id = Math.floor(Number(userId) || 0);
  const value = parseSupporterProfileLook(raw);
  if (id > 0 && typeof window !== "undefined" && !freshSupporterLookEntry(id)) {
    supporterLookCache.set(id, { at: Date.now(), value: Promise.resolve(value), settled: value });
  }
  return withLookPreview(id, value);
}

/* The raw look for the server render, from the backend directly; null if it
   doesn't answer within `timeoutMs`, so a slow backend never holds the page. */
export async function fetchServerSupporterLook(userId: number, timeoutMs: number): Promise<unknown> {
  const id = Math.floor(Number(userId) || 0);
  const base = getServerLiveBackendUrl();
  if (id <= 0 || !base) return null;
  try {
    const response = await fetch(`${base}/api/supporters/look/${id}`, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export function fetchLiveSupporterLook(userId: number): Promise<SupporterLook | null> {
  return fetchLiveSupporterProfileLook(userId).then((value) => value.look);
}

/* Drops the cached look, for the settings page after a save, so the next
   profile card fetches the new one rather than waiting out the TTL. */
export function forgetLiveSupporterLook(userId: number): void {
  const id = Math.floor(Number(userId) || 0);
  supporterLookCache.delete(id);
  supporterLooksToReload.add(id);
}

/* The look, frame or name style already fetched for this player, without a
   request, so a card, avatar or name that remounts does not flash plain first.
   Undefined when not known yet. */
export function peekLiveSupporterLook(userId: number): SupporterLook | null | undefined {
  return peekSettledLook(userId)?.look;
}

export function peekLiveSupporterFrame(userId: number): SupporterAvatarFrameId | null | undefined {
  return peekSettledLook(userId)?.frame;
}

export function peekLiveSupporterNameStyle(userId: number): SupporterNameStyleId | null | undefined {
  return peekSettledLook(userId)?.nameStyle;
}

export function peekLiveSupporterNameFont(userId: number): SupporterNameFontId | null | undefined {
  return peekSettledLook(userId)?.nameFont;
}

export function peekLiveSupporterNameOutline(userId: number): string | null | undefined {
  return peekSettledLook(userId)?.nameOutline;
}

export function peekLiveSupporterProfileTheme(userId: number): SupporterProfileThemeId | null | undefined {
  return peekSettledLook(userId)?.profileTheme;
}

export function peekLiveSupporterCustomTheme(userId: number): CustomTheme | null | undefined {
  return peekSettledLook(userId)?.customTheme;
}

export function peekLiveSupporterProfileThemeOptions(userId: number): ProfileThemeOptions | undefined {
  return peekSettledLook(userId)?.profileThemeOptions;
}

export function peekLiveSupporterRunStartedAt(userId: number): number | null | undefined {
  return peekSettledLook(userId)?.runStartedAt;
}

export function peekLiveSupporterRankPinned(userId: number): boolean | undefined {
  return peekSettledLook(userId)?.rankPinned;
}

export function peekLiveSupporterRenewing(userId: number): boolean | undefined {
  return peekSettledLook(userId)?.renewing;
}

export function peekLiveSupporterRankFire(userId: number): boolean | undefined {
  return peekSettledLook(userId)?.rankFire;
}

export function peekLiveSupporterCompanion(userId: number): SupporterCompanion | null | undefined {
  return peekSettledLook(userId)?.companion;
}

/* Every companion supporters submitted, newest first. */
export async function fetchLiveSubmittedCompanions(): Promise<SubmittedCompanion[]> {
  const body = await fetchLiveJson<{ companions?: unknown }>("/api/supporters/companions", { cache: "no-store" });
  return Array.isArray(body?.companions) ? body.companions.map(parseSubmittedCompanion).filter((entry): entry is SubmittedCompanion => entry !== null) : [];
}

/* Every workshop frame on the shared list, newest first. */
export async function fetchLiveWorkshopFrames(): Promise<SubmittedFrame[]> {
  const body = await fetchLiveJson<{ frames?: unknown }>("/api/supporters/frames", { cache: "no-store" });
  return parseSubmittedFrames(body?.frames);
}

export function peekLiveSupporterPackStyle(userId: number): SupporterPackStyle | undefined {
  return peekSettledLook(userId)?.packStyle;
}

export function peekLiveSupporterProfileStats(userId: number): { stats: ProfileStatId[] | null; skillKeys: number | null; data: ProfileStatsData; plays: ProfilePlays | null } | undefined {
  const settled = peekSettledLook(userId);
  return settled ? { stats: settled.profileStats, skillKeys: settled.profileSkillKeys, data: settled.profileStatsData, plays: settled.profilePlays } : undefined;
}

/* Every active supporter's name tag style and name font, for names in lists. One
   small map shared by every UsernameText, fetched at most once a minute;
   names subscribe and restyle when it lands. */
const NAME_STYLE_MAP_TTL_MS = 60_000;
let nameStyleMap: {
  at: number;
  styles: Map<number, SupporterNameStyleId>;
  fonts: Map<number, SupporterNameFontId>;
  outlines?: Map<number, string>;
  frames: Map<number, SupporterAvatarFrameId>;
  sleeves: Map<number, SupporterCardSleeveId>;
  themes: Map<number, SupporterRowTheme>;
} | null = null;
let nameStyleMapInflight = false;
// set after a local save, so the next fetch skips the HTTP cache (max-age 60)
let nameStyleMapReload = false;
/* The same, across a page reload: the browser's copy of the map stays fresh
   for a minute, so a reload right after a save would bring the old look
   back. The save's time is kept for a little longer than that. */
const NAME_STYLE_SAVED_AT_KEY = "mania-hub-look-saved-at";
const NAME_STYLE_SAVED_WINDOW_MS = 90_000;

function markNameStyleMapStale(): void {
  nameStyleMapReload = true;
  try {
    window.localStorage.setItem(NAME_STYLE_SAVED_AT_KEY, String(Date.now()));
  } catch {
    // storage blocked: this page's flag still covers it
  }
}

function lookSavedRecently(): boolean {
  try {
    const at = Number(window.localStorage.getItem(NAME_STYLE_SAVED_AT_KEY));
    return Number.isFinite(at) && Date.now() - at < NAME_STYLE_SAVED_WINDOW_MS;
  } catch {
    return false;
  }
}
const nameStyleListeners = new Set<() => void>();

export function subscribeSupporterNameStyles(listener: () => void): () => void {
  nameStyleListeners.add(listener);
  return () => nameStyleListeners.delete(listener);
}

/* Whether the map has landed at least once on this page. */
export function hasSupporterNameStyles(): boolean {
  return nameStyleMap != null;
}

export function getSupporterNameStyle(userId: number): SupporterNameStyleId | null {
  const preview = supporterLookPreviewFor(userId);
  if (preview && "nameStyle" in preview) return preview.nameStyle ?? null;
  return nameStyleMap?.styles.get(userId) ?? null;
}

export function getSupporterNameOutline(userId: number): string | null {
  const preview = supporterLookPreviewFor(userId);
  if (preview && "nameOutline" in preview) return preview.nameOutline ?? null;
  return nameStyleMap?.outlines?.get(userId) ?? null;
}

/* After the supporter page saves an outline, so the viewer's own name updates at once. */
export function setSupporterNameOutlineLocally(userId: number, outline: string | null): void {
  const outlines = new Map(nameStyleMap?.outlines ?? []);
  if (outline) outlines.set(userId, outline);
  else outlines.delete(userId);
  nameStyleMap = { at: nameStyleMap?.at ?? 0, styles: nameStyleMap?.styles ?? new Map(), fonts: nameStyleMap?.fonts ?? new Map(), outlines, frames: nameStyleMap?.frames ?? new Map(), sleeves: nameStyleMap?.sleeves ?? new Map(), themes: nameStyleMap?.themes ?? new Map() };
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

export function getSupporterNameFont(userId: number): SupporterNameFontId | null {
  const preview = supporterLookPreviewFor(userId);
  if (preview && "nameFont" in preview) return preview.nameFont ?? null;
  return nameStyleMap?.fonts.get(userId) ?? null;
}

/* The avatar frame lists draw around this player's avatar (the same map). */
export function getSupporterListFrame(userId: number): SupporterAvatarFrameId | null {
  const preview = supporterLookPreviewFor(userId);
  if (preview && "frame" in preview) return preview.frame ?? null;
  return nameStyleMap?.frames.get(userId) ?? null;
}

/* The card sleeve a supporter's collection tiles wear (the same map). */
export function getSupporterSleeve(userId: number): SupporterCardSleeveId | null {
  const preview = supporterLookPreviewFor(userId);
  if (preview?.packStyle) return preview.packStyle.sleeve ?? null;
  return nameStyleMap?.sleeves.get(userId) ?? null;
}

/* Every supporter's profile theme, for the banners behind list rows (the
   same map; a new Map whenever it changes, so it works as a store snapshot). */
/* What a list row shows behind a supporter: a built-in theme's strip, or a custom theme's banner row image. */
export type SupporterRowTheme = SupporterProfileThemeId | { image: string };
const CUSTOM_ROW_URL = /^https:\/\/cdn\.mania-tracker\.com\/theme-assets\/[a-f0-9]{64}\.webp$/;

// the list themes with the preview's in, rebuilt only when either changes
let previewRowThemes: { base: ReadonlyMap<number, SupporterRowTheme> | null; themes: ReadonlyMap<number, SupporterRowTheme> } | null = null;

export function getSupporterListThemes(): ReadonlyMap<number, SupporterRowTheme> | null {
  const base = nameStyleMap?.themes ?? null;
  if (!lookPreview || !("profileTheme" in lookPreview.look)) return base;
  if (previewRowThemes?.base !== base) {
    const themes = new Map(base ?? []);
    const { profileTheme, profileThemeOptions } = lookPreview.look;
    if (profileTheme && profileThemeOptions?.rows) themes.set(lookPreview.userId, profileTheme);
    else themes.delete(lookPreview.userId);
    previewRowThemes = { base, themes };
  }
  return previewRowThemes.themes;
}

/* After the supporter page saves a sleeve, so the viewer's own tiles update at once. */
export function setSupporterSleeveLocally(userId: number, sleeve: SupporterCardSleeveId | null): void {
  const sleeves = new Map(nameStyleMap?.sleeves ?? []);
  if (sleeve) sleeves.set(userId, sleeve);
  else sleeves.delete(userId);
  nameStyleMap = { at: nameStyleMap?.at ?? 0, styles: nameStyleMap?.styles ?? new Map(), fonts: nameStyleMap?.fonts ?? new Map(), outlines: nameStyleMap?.outlines, frames: nameStyleMap?.frames ?? new Map(), sleeves, themes: nameStyleMap?.themes ?? new Map() };
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

/* Display names players took from their own private server accounts (the
   backend's display-names.ts), for names in lists. They ride the name style
   map's fetch and its listeners. */
const LIST_DISPLAY_NAME_MAX_LENGTH = 40;

export function getListDisplayName(userId: number): string | null {
  return readListDisplayName(userId);
}

/* After the owner picks or drops theirs, so their name updates at once. */
export function setListDisplayNameLocally(userId: number, name: string | null): void {
  const names = new Map(getListDisplayNames());
  if (name) names.set(userId, name);
  else names.delete(userId);
  setListDisplayNames(names);
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

setListDisplayNamesLoader(() => ensureSupporterNameStyles());

export function ensureSupporterNameStyles(): void {
  if (nameStyleMapInflight || !getLiveBackendUrl()) return;
  if (nameStyleMap && Date.now() - nameStyleMap.at < NAME_STYLE_MAP_TTL_MS) return;
  nameStyleMapInflight = true;
  const reload = nameStyleMapReload || lookSavedRecently();
  nameStyleMapReload = false;
  // a new URL too, so no cache between here and the backend answers it
  fetchLiveJson<{ styles?: Record<string, unknown>; fonts?: Record<string, unknown>; outlines?: Record<string, unknown>; frames?: Record<string, unknown>; sleeves?: Record<string, unknown>; themes?: Record<string, unknown>; customRows?: Record<string, unknown>; names?: Record<string, unknown>; frameArt?: unknown }>(reload ? `/api/supporters/name-styles?fresh=${Date.now()}` : "/api/supporters/name-styles", reload ? { cache: "reload" } : undefined)
    .then((body) => {
      registerWorkshopFrames(parseWorkshopFrameArt(body?.frameArt));
      const styles = new Map<number, SupporterNameStyleId>();
      for (const [id, style] of Object.entries(body?.styles ?? {})) if (isSupporterNameStyle(style)) styles.set(Number(id), style);
      const fonts = new Map<number, SupporterNameFontId>();
      for (const [id, font] of Object.entries(body?.fonts ?? {})) if (isSupporterNameFont(font)) fonts.set(Number(id), font);
      const outlines = new Map<number, string>();
      for (const [id, outline] of Object.entries(body?.outlines ?? {})) if (isSupporterNameOutline(outline)) outlines.set(Number(id), outline);
      const frames = new Map<number, SupporterAvatarFrameId>();
      for (const [id, frame] of Object.entries(body?.frames ?? {})) if (isSupporterAvatarFrame(frame)) frames.set(Number(id), frame);
      const sleeves = new Map<number, SupporterCardSleeveId>();
      for (const [id, sleeve] of Object.entries(body?.sleeves ?? {})) if (isSupporterCardSleeve(sleeve)) sleeves.set(Number(id), sleeve);
      const themes = new Map<number, SupporterRowTheme>();
      for (const [id, theme] of Object.entries(body?.themes ?? {})) if (isSupporterProfileTheme(theme)) themes.set(Number(id), theme);
      for (const [id, url] of Object.entries(body?.customRows ?? {})) if (typeof url === "string" && CUSTOM_ROW_URL.test(url)) themes.set(Number(id), { image: url });
      const names = new Map<number, string>();
      for (const [id, name] of Object.entries(body?.names ?? {})) {
        if (typeof name === "string" && name && name.length <= LIST_DISPLAY_NAME_MAX_LENGTH) names.set(Number(id), name);
      }
      setListDisplayNames(names);
      nameStyleMap = { at: Date.now(), styles, fonts, outlines, frames, sleeves, themes };
      for (const listener of nameStyleListeners) listener();
    })
    .catch(() => {})
    .finally(() => {
      nameStyleMapInflight = false;
    });
}

/* After the supporter page saves a frame, so the viewer's framed avatar in
   lists updates without waiting for the next fetch. */
export function setSupporterFrameLocally(userId: number, frame: SupporterAvatarFrameId | null): void {
  const frames = new Map(nameStyleMap?.frames ?? []);
  if (frame) frames.set(userId, frame);
  else frames.delete(userId);
  nameStyleMap = { at: nameStyleMap?.at ?? 0, styles: nameStyleMap?.styles ?? new Map(), fonts: nameStyleMap?.fonts ?? new Map(), outlines: nameStyleMap?.outlines, frames, sleeves: nameStyleMap?.sleeves ?? new Map(), themes: nameStyleMap?.themes ?? new Map() };
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

/* After the supporter page saves a theme, so the viewer's own rows update. */
export function setSupporterThemeLocally(userId: number, theme: SupporterRowTheme | null): void {
  const themes = new Map(nameStyleMap?.themes ?? []);
  if (theme) themes.set(userId, theme);
  else themes.delete(userId);
  nameStyleMap = { at: nameStyleMap?.at ?? 0, styles: nameStyleMap?.styles ?? new Map(), fonts: nameStyleMap?.fonts ?? new Map(), outlines: nameStyleMap?.outlines, frames: nameStyleMap?.frames ?? new Map(), sleeves: nameStyleMap?.sleeves ?? new Map(), themes };
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

/* After the supporter page saves a style, so the viewer's own name updates
   everywhere without waiting for the next fetch. */
export function setSupporterNameStyleLocally(userId: number, style: SupporterNameStyleId | null, font?: SupporterNameFontId | null): void {
  const styles = new Map(nameStyleMap?.styles ?? []);
  if (style) styles.set(userId, style);
  else styles.delete(userId);
  const fonts = new Map(nameStyleMap?.fonts ?? []);
  if (font !== undefined) {
    if (font) fonts.set(userId, font);
    else fonts.delete(userId);
  }
  nameStyleMap = { at: nameStyleMap?.at ?? 0, styles, fonts, outlines: nameStyleMap?.outlines, frames: nameStyleMap?.frames ?? new Map(), sleeves: nameStyleMap?.sleeves ?? new Map(), themes: nameStyleMap?.themes ?? new Map() };
  markNameStyleMapStale();
  for (const listener of nameStyleListeners) listener();
}

/* The public pull feed: notable-only by default (high mints and first-ever
   pulls); includeAll pulls in everything for the ambient live ticker. */
export async function fetchLivePackRecentPulls(
  limit = 20,
  options?: { includeAll?: boolean },
): Promise<LivePackPullFeedEntry[]> {
  const query = `limit=${Math.max(1, Math.floor(limit))}${options?.includeAll ? "&all=1" : ""}`;
  const body = await fetchLiveJson<{ pulls?: LivePackPullFeedEntry[] }>(`/api/packs/recent-pulls?${query}`);
  return Array.isArray(body.pulls) ? body.pulls : [];
}

// ---------------------------------------------------------------------------
// 1M celebration pack features. One block per feature; each is owned by that
// feature's module on the backend (docs/packs.md, "1M celebration").
// ---------------------------------------------------------------------------

// [1m-anchor: binders]

/* A binder: a name a collector gave a group of their own cards. The cards are
   joined back to the collection on every read, so one that was fully recycled
   is simply not here any more. */
export interface LivePackBinder {
  id: number;
  name: string;
  position: number;
  showcased: boolean;
  createdAt: number;
  updatedAt: number;
  cards: ServerPackCollectionCard[];
}

/* The public half of binders: only the ones their owner put on their shelf.
   Owner reads and every write go through src/lib/pack-binders.ts instead,
   since those are bridge-gated. */
export async function fetchLivePackShowcasedBinders(userId: number): Promise<LivePackBinder[]> {
  if (!Number.isFinite(userId) || userId <= 0) return [];
  const body = await fetchLiveJson<{ binders?: LivePackBinder[] }>(
    `/api/packs/community/binders?userId=${Math.floor(userId)}`,
  );
  return Array.isArray(body.binders) ? body.binders : [];
}

// [1m-anchor: wishlist and pity]

/** Per-replay presence stream for the viewer's ingame-style "Spectators (N)"
 *  counter. `key` is `score:<id>` or `upload:<id>`; the stream emits `count`
 *  events, anonymous unless a watcher opted into being named. `observe`
 *  receives them without registering as a watcher (the admin ignoring
 *  themselves). `identity` is a signed ticket from `getReplaySpectatorTicket`
 *  and is only sent for viewers who turned the setting on. */
export function openReplayPresenceEventSource(
  key: string,
  options?: { observe?: boolean; identity?: ReplaySpectatorTicket | null },
): EventSource | null {
  const base = getLiveBackendUrl();
  if (!base || typeof EventSource === "undefined") return null;
  const query = new URLSearchParams({ key });
  if (options?.observe) query.set("observe", "1");
  const identity = options?.identity;
  if (identity) {
    query.set("uid", String(identity.userId));
    query.set("name", identity.username);
    query.set("exp", String(identity.expiresAt));
    query.set("sig", identity.signature);
  }
  return new EventSource(`${base}/api/replay/presence?${query.toString()}`);
}

const AVATAR_LIVE_EVENT_NAMES: LiveEventName[] = ["tracker_score", "companella_score", "score_gain", "top_play", "snipe"];

const liveEventSourcePool = new SharedEventSourcePool((url) => {
  // One live connection per browser, not per tab: tabs elect a leader via Web
  // Locks and the rest receive the stream over a BroadcastChannel, so a pile
  // of open tabs holds a single slot of the backend's per-IP SSE budget.
  let source: PoolableEventSource | null = null;
  if (supportsCrossTabEventSource()) {
    try {
      source = new CrossTabEventSource(url, LIVE_EVENT_NAMES);
    } catch {
      // Locked-down contexts (sandboxed iframes, strict privacy modes) can
      // refuse channel or lock construction; a per-tab connection still works.
    }
  }
  if (!source) source = new EventSource(url);
  const harvest = (event: Event) => {
    const data = (event as MessageEvent).data;
    if (typeof data !== "string" || !data.includes("avatar")) return;
    try {
      harvestAvatarAccents(JSON.parse(data));
    } catch {
      // Not JSON or malformed: the consumer decides how to handle it.
    }
  };
  // Attached on the local fan-out (not the physical EventSource) so follower
  // tabs harvest accents from relayed events too.
  for (const type of AVATAR_LIVE_EVENT_NAMES) source.addEventListener(type, harvest);
  return source;
});

export function openLiveEventSource(country: string, options?: { observe?: boolean }): SharedEventSource | null {
  const base = getLiveBackendUrl();
  if (!base || typeof EventSource === "undefined") return null;
  const query = new URLSearchParams({ country: country.trim().toUpperCase() });
  if (options?.observe) query.set("observe", "1");
  return liveEventSourcePool.open(`${base}/api/live?${query.toString()}`);
}

// The signed-in player, seeded by the root layout in the browser only: a
// player who keeps their ratings private reads their own through the bridge.
let signedInViewerId: number | null = null;
export function noteSignedInViewer(id: number | null): void {
  if (typeof window !== "undefined") signedInViewerId = id;
}

/* The routes the backend answers only for the site (isSiteOnlyPath in
   backend/src/http/snapshots.ts). */
function isSiteOnlyPath(path: string): boolean {
  const pathname = path.split("?")[0];
  return pathname.startsWith("/api/snapshots/")
    || pathname === "/api/chart-analysis"
    || pathname === "/api/chart-analysis/rate"
    || /^\/api\/profiles\/[^/]+\/snapshot$/.test(pathname);
}

async function fetchLiveJson<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getLiveBackendUrl();
  if (!base) throw new Error("Server is not configured.");
  // On the server (SSR loaders) the backend asks for the bridge token on its
  // site-only read routes, since a server request carries no Origin. Only
  // those: on other routes the token also opens owner-only answers.
  const serverAuth = import.meta.env.SSR && isSiteOnlyPath(path) ? bridgeAuthHeaders() : {};
  const serverInit = serverAuth.authorization ? { ...init, headers: { ...serverAuth, ...(init?.headers as Record<string, string> | undefined) } } : init;
  const response = await fetch(`${base}${path}`, { credentials: "omit", ...serverInit });
  // A private player's ratings come back hidden from the anonymous read; on
  // their own profile, ask again as them (lib/skill-privacy.ts).
  if (response.status === 403 && signedInViewerId != null && path.startsWith(`/api/profiles/${signedInViewerId}/`) && isOwnSkillPath(path)) {
    const own = await fetchOwnSkillPath({ data: { path } }).catch(() => null);
    if (own?.ok) {
      const payload = JSON.parse(own.body);
      harvestAvatarAccents(payload);
      return payload as T;
    }
  }
  // Same "Server <status>" message as the plain Error this used to throw, but
  // carrying the status and a 429's retry-after so callers like the pack draw
  // can tell a rate-limited request from a broken backend.
  if (!response.ok) throw new LiveBackendRequestError(response.status, retryAfterMs(response));
  const payload = await response.json();
  // Snapshot payloads carry avatar accents next to avatar URLs; feed them to the accent store so
  // player names and their colors land in the same commit.
  harvestAvatarAccents(payload);
  return payload as T;
}

