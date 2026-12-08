import { createFileRoute, useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { Suspense, memo, useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { BringToFront, Check, ChevronLeft, ChevronsRight, LoaderCircle, Maximize2, Menu, Minimize2, Pause, Play, Repeat2, RotateCcw, Send, SendToBack, VolumeX, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { getI18n } from "../lib/i18n";
import { getReplayParsed, getBeatmapFile, getScore, lookupBeatmapByChecksum, getUserScoresBest, getUserScoresFirsts, getUserScoresPinned, getUserScoresRecent, searchBeatmaps, getBeatmapScores, getRankings, getBeatmapScoreLookupStatus, getPartialBeatmapScores, submitCommunityBeatmap } from "../lib/osu";
import { searchPlayers } from "../lib/player-search";
import { calculateManiaStarRating } from "../lib/mania-star-rating";
import { loadReplayRenderer, preloadReplayRenderer } from "../lib/replay-renderer-loader";
import type { ReplayEtternaOptions } from "../components/replay/ReplayCanvas";
import type { EtternaRecordedResult } from "#replay-judge/etterna-judgement";
import { filterBeatmapSearchResults } from "../lib/beatmap-search";
import { getDisplayedAccuracy, getDisplayedRank, getEffectiveManiaKeyCount, getManiaKeyModCount, getManiaParseKeyCount, getModAcronyms, getModDisplayList, getScoreRate, modShiftsPitchWithRate, scoreHasReplay, scoreUsesLazerScoring, beatmapStatusAwardsPp } from "../lib/score";
import { useAppStore, useHiddenUserIds, useNoDans, useSelectedCountry, useWholeDans } from "../store";
import { useMapDanLabel } from "../lib/use-map-dan-label";
import { PageHeader } from "../components/layout/PageHeader";
import { CLIENT_CACHE_TTL, isCacheStale } from "../lib/cache";
import { exitNativeFullscreen, getNativeFullscreenElement, requestNativeFullscreen } from "../lib/fullscreen";
import { MissingBeatmapPanel, ReplayBrowseView } from "../components/replay/ReplayBrowseView";
import type { ReplayBrowseMode } from "../components/replay/ReplayBrowseView";
import { DEFAULT_REPLAY_VIDEO_EXPORT_DRAFT, ReplayControls, ReplayProgressBar } from "../components/replay/ReplayControls";
import { ReplayBufferingIndicator } from "../components/replay/ReplayBufferingIndicator";
import type { ReplayVideoExportDraft, ReplayVideoExportOptions } from "../components/replay/ReplayControls";
import { ReplaySideBySideView } from "../components/replay/ReplaySideBySideView";
import { ReplayInfo } from "../components/replay/ReplayInfo";
import type { ReplayPlayerProfile } from "../components/replay/ReplayInfo";
import { ReplaySkinSettingsModal, loadReplaySkinSettingsModal, preloadReplaySkinSettingsModal, scheduleReplaySkinSettingsPreload } from "../components/replay/LazyReplaySkinSettingsModal";
import { track } from "../lib/analytics";
import { reportCrashedReplayWatchSession, startReplayWatchBeacon, updateReplayWatchBeaconContext } from "../lib/replay-crash-beacon";
import { withTimeout } from "../lib/promise-timeout";
import {
  REPLAY_SKIN_SETTINGS_CHANGE_EVENT,
  getReplaySkinProfile,
  normalizeReplaySkinSettings,
  readReplaySkinSettings,
  writeReplaySkinSettings,
} from "../lib/replay-skin";
import { normalizeReplayPlayerParam, shouldStartReplayPlayerLoad } from "../lib/replay-player-autoload";
import { getReplayBackNavigation } from "../lib/replay-navigation";
import { resolveStableManiaReplayScrollSpeed, unpackReplayFrames } from "../lib/replay-frames";
import { buildKeypressHeatmap } from "../lib/replay-keypress-heatmap";
import { parseReplayScoreInput } from "../lib/replay-score-input";
import { getReplayScoreAvailability, isReplayFileMissingError, replayFileMissingMessage } from "../lib/replay-score-availability";
import { buildReplaySeoTitle, type ReplaySeoScore } from "../lib/replay-seo";
import { buildReplayDownloadUrl, buildReplayShareUrl, replayDownloadFilename } from "../lib/replay-share";
import { getBeatmapAudioUrl, getBeatmapAudioWaveUrl, getBeatmapHitsoundsUrl, getInlineBackgroundUrl } from "../lib/audio-url";
import { readReplayAudioClock } from "../lib/replay-audio-clock";
import { ReplayHitsoundPlayer } from "../lib/replay-hitsounds";
import { REPLAY_SKIN_SOUNDS_CHANGE_EVENT, readReplaySkinSounds } from "../lib/replay-skin-sounds";
import { DEFAULT_REPLAY_SCROLL_SPEED, REPLAY_SCROLL_SPEED_CHANGE_EVENT, normalizeReplayScrollSpeed, readReplayScrollSpeed, writeReplayScrollSpeed } from "../lib/replay-scroll-speed";
import {
  REPLAY_MISS_THUMB_HAND_CHANGE_EVENT,
  REPLAY_OVERLAY_IDS,
  REPLAY_OVERLAY_LABELS,
  isReplayStageArtOverlay,
  isReplayOverlayStackable,
  restackReplayOverlay,
  REPLAY_OVERLAY_SETTINGS_CHANGE_EVENT,
  normalizeReplayOverlaySettings,
  REPLAY_MISS_STYLES,
  REPLAY_MISS_STYLE_LABELS,
  normalizeReplayMissStyle,
  REPLAY_HAND_ACCURACY_STYLES,
  REPLAY_HAND_ACCURACY_STYLE_LABELS,
  normalizeReplayHandAccuracyStyle,
  REPLAY_COLUMN_STAT_STYLES,
  REPLAY_COLUMN_STAT_STYLE_LABELS,
  normalizeReplayColumnStatStyle,
  REPLAY_COLUMN_STAT_METRICS,
  REPLAY_COLUMN_STAT_METRIC_LABELS,
  normalizeReplayColumnStatMetric,
  REPLAY_HIT_ERROR_STYLES,
  REPLAY_HIT_ERROR_STYLE_LABELS,
  normalizeReplayHitErrorStyle,
  REPLAY_JUDGEMENT_LAYOUTS,
  REPLAY_JUDGEMENT_LAYOUT_LABELS,
  normalizeReplayJudgementLayout,
  readReplayMissThumbHand,
  readReplayOverlaySettings,
  writeReplayMissThumbHand,
  writeReplayOverlaySettings,
  hasReplayCustomMediaSource,
} from "../lib/replay-overlays";
import type { ReplayColumnStatMetric, ReplayColumnStatStyle, ReplayHandAccuracyStyle, ReplayHitErrorStyle, ReplayJudgementLayout, ReplayMissStyle, ReplayThumbHand } from "../lib/replay-overlays";
import { ReplayMasterOverlayControls } from "../components/replay/ReplayMasterOverlayControls";
import { ReplayMapInfoControls } from "../components/replay/ReplayMapInfoControls";
import { ReplayCustomMediaControls } from "../components/replay/ReplayCustomMediaControls";
import { ReplayPlayerInfoControls } from "../components/replay/ReplayPlayerInfoControls";
import { ReplayLeaderboardControls } from "../components/replay/ReplayLeaderboardControls";
import { parseCachedManiaBeatmap } from "../lib/parsed-beatmap-cache";
import { extractReplayScoreIdFromFilename, scoreMatchesUploadedReplay, stableModBitmaskToMods, type UploadedReplayParseResult } from "../lib/replay-upload";
import { getUploadedReplayBeatmapResolution, getUploadedReplayOpenData } from "../lib/uploaded-replay-open";
import { unpackUploadedReplay, type UploadedReplayBeatmapResolution, type UploadedReplayPacked } from "../lib/uploaded-replay-payload";
import { matchLocalBeatmapFile } from "../lib/replay-local-beatmap";
import { getCommunityBeatmapAssetUrl, uploadCommunityBeatmapAssets } from "../lib/community-beatmap-assets";
import type { BeatmapChecksumLookupResult } from "../lib/osu/replay";
import { startProgressPoll } from "../lib/progress-poll";
import {
  fetchLiveChartAnalysis,
  fetchLiveGlobalRankings,
  fetchLiveMapScores,
  fetchLivePlayerCachedProfileSnapshotDirect,
  fetchLiveRateChartAnalysis,
  fetchLivePlayerRecentScoresDirect,
  fetchLivePlayerSummaryDirect,
  fetchPublicCompanellaImport,
  isLiveBackendConfigured,
  openReplayPresenceEventSource,
  type LiveGlobalRankingEntry,
  type LiveMapScoreEntry,
  type LiveMapScoresSnapshot,
  type LivePlayerProfileSnapshot,
  type LivePlayerSummary,
} from "../lib/live-backend";
import { buildReplayMapInfo, buildReplayPlayerInfo, type ReplayInfoData, type ReplayMapDan } from "../lib/replay-info-overlay";
import { getDanTierImageSrc } from "../lib/dan-images";
import { loadReplayAudioWave, type ReplayAudioWave } from "../lib/replay-audio-wave";
import { userCoverProxyUrl } from "../lib/team-image";
import { getReplaySpectatorTicket, type ReplaySpectatorTicket } from "../lib/replay-spectator";
import { useLocale } from "../lib/locale-context";
import { getReplayExportManager } from "../lib/replay-export/manager";
import { useReplayExportJob } from "../lib/replay-export/use-replay-export-job";
import { useViewerIsSupporter } from "../lib/viewer-supporter";
import { requestExportFileHandle, requestScratchExportFileHandle, supportsFileSystemAccess, supportsScratchExportFile } from "../lib/replay-export/save-picker";
import { buildReplayExportSpec, type ReplayExportCapture } from "../lib/replay-export/snapshot";
import { DEFAULT_EXPORT_CLIP_SECONDS } from "../lib/replay-export/limits";
import { MIN_EXPORT_RANGE_MS, resolveExportRange } from "../lib/replay-export/timeline";
import { ACTIVE_EXPORT_PHASES, type ReplayExportDestinationTarget } from "../lib/replay-export/types";
import { GLOBAL_SCOPE_CODE, isGlobalScope } from "../lib/country";
import { isRegionScope } from "../lib/regions";
import { useAuth } from "../lib/auth-context";
import { readGlobalTopPlayersCache, readGlobalTopPlayersMemoryCache, writeGlobalTopPlayersCache } from "../lib/global-top-players-cache";
import {
  normalizeReplayBackgroundDim,
  normalizeReplayInputColor,
  normalizeReplayVolume,
  readReplayAudioSettings,
  readReplayBackgroundDim,
  readReplayBlackPlayfield,
  readReplayInputColor,
  readReplayInputKeyHistory,
  readReplayInputOnly,
  readReplayInputOverlay,
  readReplayLeaderboardVisible,
  readReplayOwnerSkinEnabled,
  readReplaySpectatorNameShown,
  readReplayStoryboardEnabled,
  readReplayVolume,
  REPLAY_OWNER_SKIN_CHANGE_EVENT,
  REPLAY_SPECTATOR_NAME_CHANGE_EVENT,
  writeReplayAudioSettings,
  writeReplayBackgroundDim,
  writeReplayBlackPlayfield,
  writeReplayInputColor,
  writeReplayInputKeyHistory,
  writeReplayInputOnly,
  writeReplayInputOverlay,
  writeReplayLeaderboardVisible,
  writeReplayStoryboardEnabled,
  writeReplayVolume,
  type ReplayAudioSettings,
} from "../lib/replay-preferences";
import { loadReplayStoryboard, type LoadedReplayStoryboard } from "../lib/replay-storyboard";
import {
  appliedCommunityReplaySkinKey,
  fetchOwnerReplaySkinArchive,
  fetchSkinArchive,
  fetchUserReplaySkin,
  loadAppliedReplaySkinSettings,
  loadOwnerReplaySkinCached,
  readAppliedCommunityReplaySkin,
  replaySkinSettingsEmbedAssets,
  writeAppliedCommunityReplaySkin,
  type AppliedCommunityReplaySkin,
  type AppliedCommunitySkinDraft,
  type CachedOwnerReplaySkin,
} from "../lib/replay-owner-skin";
import {
  clearRecentReplays,
  readRecentReplays,
  recordRecentReplay,
  recentReplayScoreKey,
  recentReplayUploadKey,
  removeRecentReplay,
  type RecentReplayEntry,
} from "../lib/replay-recent";
import { deleteUploadedReplay, fetchUploadedReplayPermissions } from "../lib/uploaded-replays";
import { fetchRestrictedPpReplay, pickRestrictedPpReplayChart } from "../lib/restricted-pp-replay";
import type { ManiaBeatmap, ManiaNote } from "../lib/beatmap-parser";
import { avatarImageSrc } from "../components/ui/Avatar";
import type { ReplaySkinImageAsset, ReplaySkinSettings } from "../lib/replay-skin";
import type { ReplayOverlayId, ReplayOverlayPlacement, ReplayOverlaySettings } from "../lib/replay-overlays";
import type { BeatmapScoreLookupStatus, LeanTrackerScore, OsuMod, OsuScore, OsuBeatmapset, OsuBeatmap, ReplayFrame } from "../lib/types";
import type { ReplayRendererLike, ServerReplay } from "../lib/replay-types";
import { getScoreExpectedCounts } from "../lib/replay-types";
import { LazerPauseOverlay, LazerResumeCountdown, SpectatorNotice } from "../components/replay/LivePauseOverlays";
import { liveClockBarrier, liveClockPosition, type LiveClockSegment } from "../lib/live-spectate";
import { LazerResultsScreen, lazerManiaRank, normalizeLazerRank, preloadLazerResultsSounds, type LazerResultsScore } from "../components/replay/LazerResultsScreen";
import { EtternaResultsScreen } from "../components/replay/EtternaResultsScreen";
import { etternaHasMirror, etternaMsdAtRate, mirrorManiaOsuText, type ReplayEtternaStats } from "../lib/etterna-results";
import { STABLE_RESULTS_CONTENT_DELAY_MS, StableResultsScreen, preloadStableResultsArt, stableManiaAccuracy, stableManiaGrade, stableModElements, type StableResultsScore } from "../components/replay/StableResultsScreen";
import type { OskRankingArt } from "../lib/replay-skin-import";
import { importReplayOgImagePath, pageSeo, replayOgImagePath, uploadedReplayOgImagePath } from "../lib/seo";
import { withSearchParams } from "../lib/country-search";
import { useShownNames } from "../components/ui/UsernameText";
import { loadTitlePlayerName } from "../lib/shown-names-server";

interface ReplaySearch {
  scoreId?: number;
  beatmapsetId?: number;
  uploadId?: string;
  /** A Companella import that counts toward simulated pp (restricted-pp.ts); its replay is public. */
  importId?: string;
  t?: number; // timestamp in seconds to seek to on load
  tab?: ReplayBrowseTab;
  player?: string; // selected player username (for URL state)
  // The two runs of the Side by Side tab; both present or neither.
  compareA?: number;
  compareB?: number;
}

/** Browse tabs that survive in the URL ("player" is the default, so it doesn't). */
type ReplayBrowseTab = "beatmap" | "side-by-side" | "upload";

function isReplayBrowseTab(value: unknown): value is ReplayBrowseTab {
  return value === "beatmap" || value === "side-by-side" || value === "upload";
}

function browseModeFromTab(tab: unknown): ReplayBrowseMode {
  return isReplayBrowseTab(tab) ? tab : "player";
}

type PlayerScoreGroups = { best: OsuScore[]; firsts: OsuScore[]; pinned: OsuScore[]; recent: OsuScore[] };
type PlayerScoreGroupLoading = Record<keyof PlayerScoreGroups, boolean>;
type ReplayBeatmapFileStatus = "unknown" | "cached" | "fetched" | "unavailable";

const MOBILE_FULLSCREEN_BUTTON_HIDE_MS = 2000;
const FULLSCREEN_POINTER_CHROME_HIDE_MS = 1800;
const FULLSCREEN_TAP_CHROME_HIDE_MS = 3000;
// How long after the pointer leaves the bottom reveal zone the Visual
// Settings drawer starts retracting. Stable pulls it back instantly; the
// sliver of grace only debounces jitter along the drawer's top edge.
const INLINE_POINTER_CHROME_HIDE_MS = 50;
// How far up from the stage bottom the pointer summons each chrome, and how
// far up they reach once open - overlays inside that band are the ones the
// chrome would bury, so approaching them keeps it down.
const INLINE_CHROME_REVEAL_PX = 150;
const FULLSCREEN_CHROME_REVEAL_PX = 190;
const MAX_UPLOAD_REPLAY_BYTES = 25 * 1024 * 1024;
const REPLAY_PLAYER_LIVE_CACHE_TIMEOUT_MS = 900;
const REPLAY_PLAYER_INITIAL_SCORE_TARGET_MS = 2000;
const REPLAY_PLAYER_BEST_DISPLAY_LIMIT = 100;
const REPLAY_PLAYER_BEST_FALLBACK_LIMIT = 50;
const REPLAY_PLAYER_RECENT_LIMIT = 25;
const REPLAY_PLAYER_PINNED_LIMIT = 25;
const REPLAY_PLAYER_FIRSTS_LIMIT = 50;
const REPLAY_LANDING_SEO_TITLE = msg`osu!mania replay viewer`;
// The English original of the title above: the landing card's R2 key is
// derived from it, so every locale shares the one English card.
const REPLAY_LANDING_OG_TITLE = "osu!mania replay viewer";
const REPLAY_LANDING_SEO_DESCRIPTION =
  msg`Watch osu!mania replays in your browser.`;
const REPLAY_END_AUDIO_FADE_MS = 1500;
// Player.RESULTS_DISPLAY_DELAY (1000 ms) less the miss-window tail the
// renderer already runs past the last judgement.
const LAZER_RESULTS_DISPLAY_DELAY_MS = 700;
/** How long a live Etterna fail shows its notice before Etterna's results screen. */
const ETTERNA_FAIL_RESULTS_DELAY_MS = 1_500;
// Stable leaves gameplay this long (real time) after the chart's last note
// ends, measured off an in-game replay; its outro (StableResultsScreen) then
// holds the background before the ranking.
const STABLE_OUTRO_AFTER_LAST_NOTE_MS = 330;

function lazerResultsFromApiScore(score: OsuScore, position: number): LazerResultsScore {
  const stats = score.statistics ?? {};
  const statistics = {
    perfect: stats.perfect ?? stats.count_geki ?? 0,
    great: stats.great ?? stats.count_300 ?? 0,
    good: stats.good ?? stats.count_katu ?? 0,
    ok: stats.ok ?? stats.count_100 ?? 0,
    meh: stats.meh ?? stats.count_50 ?? 0,
    miss: stats.miss ?? stats.count_miss ?? 0,
  };
  const judged = statistics.perfect + statistics.great + statistics.good + statistics.ok + statistics.meh + statistics.miss;
  const rank = normalizeLazerRank(score.passed === false ? "F" : score.rank);
  return {
    key: `score:${score.id}`,
    totalScore: score.total_score ?? score.score ?? 0,
    accuracy: score.accuracy,
    rank,
    maxCombo: score.max_combo,
    maxAchievableCombo: judged > 0 ? judged : null,
    pp: score.pp,
    ppDimmed: !beatmapStatusAwardsPp(score.beatmap?.status) || rank === "F",
    statistics,
    mods: getModDisplayList(score.mods),
    playedAt: score.ended_at ?? score.created_at ?? null,
    user: { name: score.user?.username ?? "", avatarUrl: avatarImageSrc(score.user?.avatar_url, score.user?.id), coverUrl: apiUserCoverUrl(score.user) },
    position,
    rate: getScoreRate(score.mods),
    hasReplay: scoreHasReplay(score),
  };
}

/** What tells the watched play's row apart on its map's board. */
interface WatchedBoardPlay {
  id: number | undefined;
  legacyId: number | null | undefined;
  userId: number | undefined;
  status: string | undefined;
}

/**
 * The map's Mania Tracker board (the map modal's Scores tab) as the scores the
 * stage's scoreboard and the results list read, highest score first: the
 * scoreboard is a score race, while the board itself ranks by accuracy. Read
 * from stored plays, so it costs no osu! API call. The row that is the watched
 * play keeps the watched score's own id.
 */
function replayBoardScores(entries: readonly LiveMapScoreEntry[], watched: WatchedBoardPlay): OsuScore[] {
  const watchedIds = [watched.id, watched.legacyId].filter((id): id is number => id != null && id > 0);
  return entries
    .filter((entry) => (entry.totalScore ?? 0) > 0)
    .sort((a, b) => (b.totalScore ?? 0) - (a.totalScore ?? 0))
    .map((entry) => {
      const isWatched = entry.user.id === watched.userId
        && watchedIds.some((id) => id === entry.soloScoreId || id === entry.scoreId);
      const totalScore = entry.totalScore ?? 0;
      return {
        id: isWatched && watched.id != null ? watched.id : entry.soloScoreId ?? entry.scoreId,
        type: "solo_score",
        user_id: entry.user.id,
        user: entry.user,
        accuracy: entry.accuracy,
        mods: entry.mods.map((acronym) => ({ acronym })),
        score: totalScore,
        total_score: totalScore,
        ...(entry.isLazer ? {} : { legacy_total_score: totalScore }),
        pp: entry.pp,
        rank: entry.grade,
        passed: true,
        max_combo: entry.maxCombo ?? 0,
        statistics: entry.statistics ?? {},
        // A replay opens by its osu! score id, which an app import and an older stable row lack.
        has_replay: entry.hasReplay && entry.soloScoreId != null,
        ended_at: entry.playedAt ?? "",
        created_at: entry.playedAt ?? "",
        beatmap: { status: watched.status },
      } as unknown as OsuScore;
    });
}

/** The osu! API's beatmap and score endpoints embed the player's cover. */
function apiUserCoverUrl(user: OsuScore["user"] | undefined): string | undefined {
  const cover = (user as { cover?: { url?: string | null; custom_url?: string | null } } | undefined)?.cover;
  return cover?.custom_url ?? cover?.url ?? undefined;
}
const REPLAY_COVER_FALLBACK_DELAY_MS = 200;
const REPLAY_AUDIO_RECOVERY_DELAY_MS = 1500;
// Longest the stage waits for the player's skin before painting with the
// viewer's own. A cached skin lands in well under this; a cold one takes about
// as long as the download plus its image decoding.
const OWNER_SKIN_HOLD_MAX_MS = 2000;
// IndexedDB reads are asynchronous too, so keep the first paint covered until
// the viewer's persisted community skin has been restored and handed to the
// renderer. The cap prevents a stalled .osk request from blanking the stage.
const APPLIED_SKIN_HOLD_MAX_MS = 8000;
// osu! screen units: skin art is authored against a 480-unit-tall screen.
const MANIA_SKIN_SCREEN_HEIGHT = 480;

// A skin's pause button at the size it has in game, expressed as a share of
// the stage's height so it tracks the window without measuring it.
function skinPauseButtonHeightPercent(asset: ReplaySkinImageAsset): number {
  const scale = asset.scale && asset.scale > 0 ? asset.scale : 1;
  const height = asset.height && asset.height > 0 ? asset.height / scale : 0;
  if (!(height > 0)) return 12;
  return Math.max(4, Math.min(30, (height / MANIA_SKIN_SCREEN_HEIGHT) * 100));
}

function formatReplayStartTime(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  const remainingSeconds = String(wholeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

function replayAudioNeedsDefaultSamples(settings: ReplayAudioSettings): boolean {
  return settings.hitsoundsEnabled && (
    settings.beatmapHitsounds ||
    settings.keypressHitsounds ||
    settings.comboBreakSound
  );
}
const UPLOADED_REPLAY_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

type ReplayUploadResponse = {
  id: string;
  url: string;
  storage?: "r2" | "local";
  ownerUserId?: number | null;
  filename?: string | null;
  // The server parsed the file to validate it, so the viewer opens from this
  // instead of decoding the .osr again in the browser.
  replay?: UploadedReplayPacked;
  // Null when osu! could not be reached during the upload; retried separately.
  beatmap?: UploadedReplayBeatmapResolution | null;
  error?: string;
};

type ReplayLoadingStep = "score" | "assets" | "viewer" | "upload" | "shared-upload";

type UploadedReplayOpenOptions = {
  uploadId: string;
  shareUrl: string;
  source: "owner" | "shared";
  filename?: string | null;
};

// An uploaded .osr whose beatmap couldn't be fetched (unsubmitted/deleted map,
// or all download sources failed). Kept around so the viewer can finish
// loading once the user supplies the map as a local .osz/.osu.
type PendingBeatmapUpload = {
  checksum: string;
  reason: "unlisted" | "file-unavailable";
  beatmapMeta: BeatmapChecksumLookupResult | null;
  uploaded: UploadedReplayParseResult;
  scoreId: number | null;
  options: UploadedReplayOpenOptions;
};

// Song and background for a map osu! can't supply: blob object URLs pulled
// out of the .osz the viewer just dropped, or same-origin URLs to the copies a
// previous contributor left in the community store (`remote`, which the video
// exporter's backend can fetch where a blob: URL is unreachable).
type LocalBeatmapAssets = {
  audioUrl: string | null;
  backgroundUrl: string | null;
  remote: boolean;
};

const EMPTY_LOCAL_BEATMAP_ASSETS: LocalBeatmapAssets = { audioUrl: null, backgroundUrl: null, remote: false };

declare global {
  interface Window {
    /** Development-only hook for driving an export from a browser test. */
    __maniaHubExportReplayVideo?: (options: ReplayVideoExportOptions) => void;
  }
}

function isMobileReplayPointer(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType === "touch") return true;
  if (event.pointerType === "mouse" || event.pointerType === "pen") return false;
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(pointer: coarse)").matches;
}


// The canvas loads card art through Pixi's texture parser, which cannot read
// an SVG, so the dan badge is drawn once to a PNG first.
async function rasterizeDanBadge(src: string): Promise<string | null> {
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const scale = Math.min(size / Math.max(1, image.naturalWidth || size), size / Math.max(1, image.naturalHeight || size));
    const width = (image.naturalWidth || size) * scale;
    const height = (image.naturalHeight || size) * scale;
    context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

async function postUploadedReplay(buffer: ArrayBuffer, filename?: string): Promise<ReplayUploadResponse> {
  const response = await fetch("/api/replay-upload", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      ...(filename ? { "X-Replay-Filename": encodeURIComponent(filename) } : {}),
    },
    body: buffer,
  });
  const payload = await response.json().catch(() => null) as ReplayUploadResponse | null;
  if (!response.ok || !payload?.id || !payload.url) {
    throw new Error(payload?.error || "Failed to save replay upload.");
  }
  return payload;
}


function formatMissingBeatmapLabel(beatmapMeta: BeatmapChecksumLookupResult): string {
  const set = beatmapMeta.beatmapset;
  const title = [set?.artist, set?.title].filter(Boolean).join(" - ");
  const version = beatmapMeta.version ? ` [${beatmapMeta.version}]` : "";
  return `${title || `beatmap #${beatmapMeta.id}`}${version}`;
}

// Returns descriptors rather than strings: this runs outside a component, so
// the caller resolves them against its own i18n instance.
function getReplayLoadingCopy(step: ReplayLoadingStep, elapsedMs: number, beatmapFileStatus: ReplayBeatmapFileStatus, scoreJustSet: boolean): { title: MessageDescriptor; detail: MessageDescriptor } {
  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  const elapsedLabel = elapsedSeconds >= 4 ? ` (${elapsedSeconds}s)` : "";
  const chartReady = beatmapFileStatus === "cached" || beatmapFileStatus === "fetched";

  if (elapsedMs >= 8_000) {
    const isUpload = step === "upload" || step === "shared-upload";
    return {
      title: msg`Still loading${elapsedLabel}`,
      detail: isUpload
        ? msg`Matching the replay to its beatmap.`
        : scoreJustSet
          ? msg`This score is brand new. osu! takes a moment before the replay can be downloaded.`
          : chartReady
            ? msg`Chart loaded. Still fetching the replay.`
            : msg`Still fetching the replay and chart.`,
    };
  }

  switch (step) {
    case "score":
      return {
        title: msg`Looking up the score${elapsedLabel}`,
        detail: msg`Making sure a replay is available.`,
      };
    case "assets":
      if (beatmapFileStatus === "unavailable") {
        return {
          title: msg`Downloading replay${elapsedLabel}`,
          detail: msg`The chart file isn't available, so only the replay will load.`,
        };
      }
      if (chartReady) {
        return {
          title: msg`Downloading replay${elapsedLabel}`,
          detail: msg`Chart loaded. Fetching the replay.`,
        };
      }
      return {
        title: msg`Downloading replay and beatmap${elapsedLabel}`,
        detail: msg`Fetching the replay and the chart file.`,
      };
    case "viewer":
      return {
        title: msg`Almost there${elapsedLabel}`,
        detail: msg`Setting up the viewer.`,
      };
    case "upload":
      return {
        title: msg`Reading the replay file${elapsedLabel}`,
        detail: msg`Parsing the file and finding its beatmap.`,
      };
    case "shared-upload":
      return {
        title: msg`Opening shared replay${elapsedLabel}`,
        detail: msg`Fetching the replay and finding its beatmap.`,
      };
  }
}

// Browsers default `preservesPitch` to true (the DT/HT behavior). NC/DC need
// it off so pitch tracks playbackRate. Vendor prefixes cover Safari/Firefox.
function setAudioPreservesPitch(audio: HTMLAudioElement, preservesPitch: boolean): void {
  const pitchAudio = audio as HTMLAudioElement & {
    mozPreservesPitch?: boolean;
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  pitchAudio.preservesPitch = preservesPitch;
  pitchAudio.mozPreservesPitch = preservesPitch;
  pitchAudio.webkitPreservesPitch = preservesPitch;
}

export const Route = createFileRoute("/replay")({
  loaderDeps: ({ search }) => ({ scoreId: search.scoreId, importId: search.importId }),
  loader: async ({ deps }): Promise<{ seoScore: ReplaySeoScore | null; score: OsuScore | null; importScore: LeanTrackerScore | null }> => {
    if (deps.importId) {
      // The import's owner is known (their own client sent it), so the link
      // names them and the viewer shows their avatar.
      const importScore = await fetchPublicCompanellaImport(deps.importId).catch(() => null);
      return {
        score: null,
        importScore,
        seoScore: importScore ? {
          username: await loadTitlePlayerName(importScore.user?.id, importScore.user?.username ?? ""),
          title: importScore.beatmapset?.title ?? "",
          version: importScore.beatmap?.version ?? "",
        } : null,
      };
    }
    if (typeof deps.scoreId !== "number") return { seoScore: null, score: null, importScore: null };

    try {
      // Server renders read the score from cache only: anyone can request this
      // page with a fresh id, and each uncached one would cost an osu! call.
      // On a miss the page renders with a generic title and the browser fetches
      // the score.
      const score = await getScore({ data: { scoreId: deps.scoreId, cacheOnly: typeof document === "undefined" } });
      return {
        score,
        importScore: null,
        seoScore: {
          username: await loadTitlePlayerName(score.user?.id, score.user?.username ?? ""),
          title: score.beatmapset?.title ?? "",
          version: score.beatmap?.version ?? "",
        },
      };
    } catch {
      return { seoScore: null, score: null, importScore: null };
    }
  },
  head: ({ match, loaderData }) => {
    const { scoreId, beatmapsetId, uploadId, importId, player } = match.search;
    const hasSharedScore = typeof scoreId === "number";
    const hasSharedUpload = typeof uploadId === "string" && uploadId.length > 0;
    const playerName = typeof player === "string" ? player.trim() : "";
    const sharedImport = importId && loaderData?.importScore ? loaderData.importScore : null;
    const isReplayLanding = !hasSharedScore
      && !hasSharedUpload
      && !importId
      && typeof beatmapsetId !== "number"
      && !playerName
      && !match.search.tab
      && typeof match.search.compareA !== "number"
      && typeof match.search.t !== "number";
    const i18n = getI18n(match.context.locale);
    const title = hasSharedScore
      ? buildReplaySeoTitle(scoreId, loaderData?.seoScore, playerName)
      : sharedImport
        ? buildReplaySeoTitle(0, loaderData?.seoScore, sharedImport.user?.username ?? "")
      : hasSharedUpload
        ? i18n._(msg`Shared replay`)
        : i18n._(REPLAY_LANDING_SEO_TITLE);

    return pageSeo({
      title,
      description: hasSharedScore || sharedImport
        ? ""
        : i18n._(REPLAY_LANDING_SEO_DESCRIPTION),
      path: withSearchParams("/replay", {
        scoreId,
        beatmapsetId,
        uploadId,
        importId,
        player: playerName || undefined,
      }),
      origin: match.context.origin,
      image: hasSharedScore
        ? replayOgImagePath(scoreId)
        : sharedImport && importId
          ? importReplayOgImagePath(importId)
        : hasSharedUpload
          ? uploadedReplayOgImagePath(uploadId)
          : undefined,
      // Localized title, so the OG image key rides the English original.
      imageTitle: hasSharedUpload ? "Shared replay" : REPLAY_LANDING_OG_TITLE,
      social: true,
      noindex: !isReplayLanding,
      appendSiteName: !hasSharedScore && !sharedImport,
    });
  },
  component: ReplayPage,
  validateSearch: (s: Record<string, unknown>): ReplaySearch => {
    const scoreId = Number(s.scoreId) || undefined;
    // Side by side used to be entered from the score card, as
    // ?scoreId=A&compareId=B. Those links still open the comparison.
    const legacyCompareId = Number(s.compareId) || undefined;
    const compareA = Number(s.compareA) || (legacyCompareId ? scoreId : undefined);
    const compareB = Number(s.compareB) || legacyCompareId;
    const comparing = Boolean(compareA && compareB);
    const search: ReplaySearch = {
      scoreId: comparing ? undefined : scoreId,
      beatmapsetId: Number(s.beatmapsetId) || undefined,
      uploadId: typeof s.uploadId === "string" && UPLOADED_REPLAY_ID_PATTERN.test(s.uploadId) ? s.uploadId : undefined,
      importId: typeof s.importId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(s.importId) ? s.importId : undefined,
      t: Number(s.t) || undefined,
      tab: isReplayBrowseTab(s.tab) ? s.tab : undefined,
      player: (s.player as string) || undefined,
      compareA: comparing ? compareA : undefined,
      compareB: comparing ? compareB : undefined,
    };
    // A score, an upload or a comparison in the same link wins over an import.
    if (scoreId || search.uploadId || comparing) search.importId = undefined;
    return search;
  },
});

function mergeScoresById(...groups: OsuScore[][]): OsuScore[] {
  const byId = new Map<number, OsuScore>();
  for (const group of groups) {
    for (const score of group) byId.set(score.id, score);
  }
  return Array.from(byId.values());
}

function createEmptyPlayerScoreGroups(): PlayerScoreGroups {
  return { best: [], firsts: [], pinned: [], recent: [] };
}

function createPlayerScoreGroupLoading(isLoading: boolean): PlayerScoreGroupLoading {
  return { best: isLoading, firsts: isLoading, pinned: isLoading, recent: isLoading };
}

function hasAnyPlayerScore(groups: PlayerScoreGroups): boolean {
  return groups.best.length > 0 || groups.firsts.length > 0 || groups.pinned.length > 0 || groups.recent.length > 0;
}

function buildPlayerScoreGroups(raw: PlayerScoreGroups): PlayerScoreGroups {
  const filterReplayable = (scores: OsuScore[]) => scores.filter((s) => scoreHasReplay(s));
  const pinned = filterReplayable(raw.pinned);
  const pinnedIds = new Set(pinned.map((score) => score.id));
  const best = filterReplayable(raw.best).filter((score) => !pinnedIds.has(score.id));
  const bestIds = new Set(best.map((score) => score.id));
  const firsts = filterReplayable(raw.firsts).filter((score) => !pinnedIds.has(score.id) && !bestIds.has(score.id));
  // Recent is intentionally not deduped against the others: a recent play that
  // is also a best score is exactly what you want to see as "new".
  const recent = filterReplayable(raw.recent);
  return { best, firsts, pinned, recent };
}

function getSnapshotUserId(snapshot: LivePlayerProfileSnapshot | null): number | null {
  const userId = Number(snapshot?.user?.id);
  return Number.isInteger(userId) && userId > 0 ? userId : null;
}

function getSnapshotBestScores(snapshot: LivePlayerProfileSnapshot | null): OsuScore[] {
  return Array.isArray(snapshot?.bestScores)
    ? snapshot.bestScores.slice(0, REPLAY_PLAYER_BEST_DISPLAY_LIMIT)
    : [];
}

async function fetchReplayCachedProfileSnapshot(key: string): Promise<LivePlayerProfileSnapshot | null> {
  if (!isLiveBackendConfigured()) return null;
  try {
    return await withTimeout(
      fetchLivePlayerCachedProfileSnapshotDirect(key),
      REPLAY_PLAYER_LIVE_CACHE_TIMEOUT_MS,
      "Timed out loading cached profile snapshot",
    );
  } catch {
    return null;
  }
}

function ReplayPage() {
  const { t, i18n } = useLingui();
  // The search param `t` (start timestamp) is renamed on the way in so it
  // doesn't shadow the translation macro above.
  const { scoreId, beatmapsetId, uploadId, importId, t: initialTime, tab, player: playerParam, compareA, compareB } = Route.useSearch();
  const sideBySide = compareA != null && compareB != null ? { left: compareA, right: compareB } : null;
  const loaderData = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const rawSelectedCountry = useSelectedCountry();
  // Replay browse scopes osu! scoreboards by country; regions have no osu!
  // scoreboard scope, so they browse as Global here.
  const selectedCountry = isRegionScope(rawSelectedCountry) ? GLOBAL_SCOPE_CODE : rawSelectedCountry;
  const hiddenUserIds = useHiddenUserIds();
  const cachedRankings = useAppStore((s) => s.rankingsByCountry[selectedCountry] ?? null);
  const rankingsFetchedAt = useAppStore((s) => s.rankingsFetchedAtByCountry[selectedCountry] ?? null);
  const setRankings = useAppStore((s) => s.setRankings);
  const selectedIsGlobal = isGlobalScope(selectedCountry);
  const [globalSuggestions, setGlobalSuggestions] = useState<LiveGlobalRankingEntry[] | null>(
    () => readGlobalTopPlayersMemoryCache()?.data ?? null,
  );
  const [replay, setReplay] = useState<ServerReplay | null>(null);
  const [beatmap, setBeatmap] = useState<ManiaBeatmap | null>(null);
  // Raw .osu text backing `beatmap`; the storyboard loader reads the
  // [Events] section and the widescreen flag from it.
  const [beatmapFileContent, setBeatmapFileContent] = useState<string | null>(null);
  const [scoreInfo, setScoreInfo] = useState<OsuScore | null>(null);
  const [uploadedReplayMods, setUploadedReplayMods] = useState<OsuMod[]>([]);
  const [uploadedBeatmapsetId, setUploadedBeatmapsetId] = useState<number | undefined>(undefined);
  const [uploadedReplayShareUrl, setUploadedReplayShareUrl] = useState<string | null>(null);
  const [loadedUploadId, setLoadedUploadId] = useState<string | null>(null);
  // Uploads intentionally use the uploader's replay skin. The .osr can name a
  // different player (and occasionally resolve to that player's API score),
  // but uploading your own play is overwhelmingly the normal case.
  const [uploadedReplayOwner, setUploadedReplayOwner] = useState<{ uploadId: string; userId: number } | null>(null);
  // Whether the viewer may take the loaded upload down. Only the owner index
  // knows whose upload it is, so this is asked once per loaded upload.
  const [canDeleteLoadedUpload, setCanDeleteLoadedUpload] = useState(false);
  const [deletingUpload, setDeletingUpload] = useState(false);
  // Set when the user backs out of an uploadId (clear/cancel) so the
  // shared-load effect doesn't reload it during the render gap between the
  // state reset and the navigation that removes ?uploadId from the URL.
  const dismissedUploadIdRef = useRef<string | null>(null);
  const [pendingBeatmapUpload, setPendingBeatmapUpload] = useState<PendingBeatmapUpload | null>(null);
  const [localBeatmapError, setLocalBeatmapError] = useState<string | null>(null);
  const [localBeatmapLoading, setLocalBeatmapLoading] = useState(false);
  const [localBeatmapAssets, setLocalBeatmapAssets] = useState<LocalBeatmapAssets>(EMPTY_LOCAL_BEATMAP_ASSETS);
  const localBeatmapAssetUrlsRef = useRef<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [replayLoadingStep, setReplayLoadingStep] = useState<ReplayLoadingStep>("score");
  const [replayBeatmapFileStatus, setReplayBeatmapFileStatus] = useState<ReplayBeatmapFileStatus>("unknown");
  const [replayLoadingStartedAt, setReplayLoadingStartedAt] = useState(0);
  const [replayLoadingElapsedMs, setReplayLoadingElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [playerSearchQuery, setPlayerSearchQuery] = useState("");
  const [scorePreview, setScorePreview] = useState<OsuScore | null>(null);
  const [scorePreviewLoading, setScorePreviewLoading] = useState(false);
  const [scorePreviewError, setScorePreviewError] = useState<string | null>(null);
  // Locally remembered replays; read after mount so SSR and hydration agree.
  const [recentReplays, setRecentReplays] = useState<RecentReplayEntry[]>([]);
  const recordedRecentReplayKeyRef = useRef<string | null>(null);

  // Player browse state
  const [playerScoreGroups, setPlayerScoreGroups] = useState<PlayerScoreGroups | null>(null);
  const [loadingScores, setLoadingScores] = useState(false);
  const [playerScoreLoadingByGroup, setPlayerScoreLoadingByGroup] = useState<PlayerScoreGroupLoading>(() => createPlayerScoreGroupLoading(false));
  const [playerLookupUserId, setPlayerLookupUserId] = useState<number | null>(null);
  const [loadedPlayerParam, setLoadedPlayerParam] = useState<string | null>(null);
  const loadingPlayerParamRef = useRef<string | null>(null);
  const playerScoreRequestRef = useRef(0);
  const playerIdsByParamRef = useRef<Map<string, number>>(new Map());

  // Browse mode
  const [browseMode, setBrowseMode] = useState<ReplayBrowseMode>(() => browseModeFromTab(tab));

  // Beatmap browse state
  const [beatmapQuery, setBeatmapQuery] = useState("");
  const [beatmapResults, setBeatmapResults] = useState<OsuBeatmapset[]>([]);
  const [beatmapSearchLoading, setBeatmapSearchLoading] = useState(false);
  const [selectedBeatmapset, setSelectedBeatmapset] = useState<OsuBeatmapset | null>(null);
  const [selectedDiffId, setSelectedDiffId] = useState<number | null>(null);
  const [rawBeatmapScores, setRawBeatmapScores] = useState<OsuScore[]>([]);
  const [partialBeatmapScores, setPartialBeatmapScores] = useState<OsuScore[]>([]);
  const [beatmapScoreLookupStatus, setBeatmapScoreLookupStatus] = useState<BeatmapScoreLookupStatus | null>(null);
  const [beatmapScorePage, setBeatmapScorePage] = useState(1);
  const [loadingBeatmapScores, setLoadingBeatmapScores] = useState(false);
  const beatmapTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const beatmapSearchRequestRef = useRef(0);
  const beatmapScoreRequestRef = useRef(0);
  const scorePreviewTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const visibleRawBeatmapScores = useMemo(() => {
    const scores = loadingBeatmapScores && partialBeatmapScores.length > 0
      ? mergeScoresById(beatmapScorePage > 1 ? rawBeatmapScores : [], partialBeatmapScores)
      : rawBeatmapScores;
    return scores.filter((score) => !hiddenUserIds.has(score.user_id));
  }, [beatmapScorePage, hiddenUserIds, loadingBeatmapScores, partialBeatmapScores, rawBeatmapScores]);

  const beatmapScores = useMemo(
    () => visibleRawBeatmapScores.filter((s) => scoreHasReplay(s)),
    [visibleRawBeatmapScores],
  );
  const normalizedPlayerParam = normalizeReplayPlayerParam(playerParam);
  const playerSearchScoreId = parseReplayScoreInput(playerSearchQuery);
  // Replays for scores set moments ago are usually still being processed by
  // osu!; call that out instead of a generic slow-download message.
  const scoreInfoSetAtMs = Date.parse(scoreInfo?.ended_at ?? scoreInfo?.created_at ?? "");
  const scoreInfoJustSet = Number.isFinite(scoreInfoSetAtMs) && Date.now() - scoreInfoSetAtMs < 5 * 60_000;
  const replayLoadingCopy = getReplayLoadingCopy(replayLoadingStep, replayLoadingElapsedMs, replayBeatmapFileStatus, scoreInfoJustSet);

  // Star rating for the info bar, computed locally with the lazer diffcalc
  // port on the parsed (convert/keymod-applied) chart at the play's actual
  // rate. This matches in-game lazer for any rate, including custom
  // speed_change values the osu! API attributes endpoint ignores.
  const starMods = scoreInfo?.mods ?? uploadedReplayMods;
  const starRating = useMemo(() => {
    if (!beatmap || beatmap.notes.length === 0) return null;
    return calculateManiaStarRating(beatmap.notes, beatmap.keyCount, getScoreRate(starMods));
  }, [beatmap, starMods]);

  // "What if this was played on the other client?": the info bar's Client
  // stat can flip the judging ruleset, which re-simulates both the info bar
  // stats and the playback itself. Null means "judge as the actual client".
  const sourceIsLazer = useMemo(
    () => scoreUsesLazerScoring(scoreInfo, replay?.header?.gameVersion),
    [scoreInfo, replay],
  );
  const [clientJudgeAsLazer, setClientJudgeAsLazer] = useState<boolean | null>(null);
  useEffect(() => {
    setClientJudgeAsLazer(null);
  }, [replay]);
  const judgeAsLazer = clientJudgeAsLazer ?? sourceIsLazer;

  useEffect(() => {
    if (!loading || replayLoadingStartedAt <= 0) {
      setReplayLoadingElapsedMs(0);
      return;
    }

    const updateElapsed = () => setReplayLoadingElapsedMs(Date.now() - replayLoadingStartedAt);
    updateElapsed();
    const interval = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(interval);
  }, [loading, replayLoadingStartedAt]);

  // The score already embeds the identity and avatar needed by the replay info
  // bar. Avoid a full osu! profile request solely to decorate it with a banner.
  // An import has no osu! score, but the backend knows whose it is.
  const importOwner = importId && loaderData.importScore?.companella?.importId === importId
    ? loaderData.importScore.user
    : null;
  const scoreUserId = scoreInfo?.user?.id ?? importOwner?.id;
  const scoreUserName = scoreInfo?.user?.username ?? importOwner?.username;
  const scoreUserAvatar = scoreInfo?.user?.avatar_url ?? importOwner?.avatar_url;
  const playerProfile = useMemo<ReplayPlayerProfile | null>(() => {
    if (!replay) return null;
    return {
      id: scoreUserId ?? null,
      username: scoreUserName || replay.header.playerName,
      avatarUrl: scoreUserAvatar,
      coverUrl: undefined,
    };
  }, [replay, scoreUserId, scoreUserName, scoreUserAvatar]);

  const loadReplay = useCallback(async (sid: number, initialScore: OsuScore | null | undefined, signal: AbortSignal) => {
    preloadReplayRenderer();
    const loadStartMs = performance.now();
    let scoreMs = 0;
    let replayFetchMs = 0;
    let beatmapFileMs = 0;
    let beatmapFileFinalStatus: ReplayBeatmapFileStatus = "unknown";
    setError(null);
    setReplayLoadingStep("score");
    setReplayBeatmapFileStatus("unknown");
    setReplayLoadingStartedAt(Date.now());
    setReplayLoadingElapsedMs(0);
    setLoading(true);
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);

    try {
      // Fetch score first to get key count (beatmap.cs) for correct replay parsing
      const score = initialScore?.id === sid
        ? initialScore
        : await getScore({ data: { scoreId: sid, mode: "mania" } }).catch(() => null);
      if (signal.aborted) return;
      scoreMs = performance.now() - loadStartMs;
      if (score) {
        const availability = getReplayScoreAvailability(score);
        if (!availability.available) {
          throw new Error(i18n._(availability.message));
        }

        setScoreInfo(score);
        track("replay_view", {
          replay_score_id: String(sid),
          replay_beatmapset_id: score.beatmapset?.id,
          replay_beatmap_id: score.beatmap?.id,
          replay_title: score.beatmapset?.title,
          replay_artist: score.beatmapset?.artist,
          replay_difficulty: score.beatmap?.version,
          replay_creator: score.beatmapset?.creator,
          replay_player: score.user?.username,
          replay_cover_url: score.beatmapset?.covers?.list,
        });
      }

      setReplayLoadingStep("assets");
      // Fetch replay with the effective key count from score API, and beatmap file in parallel.
      // xK mods only apply to converted beatmaps, matching osu!lazer's ManiaKeyMod converter hook.
      const keyCount = score?.beatmap ? getEffectiveManiaKeyCount(score.beatmap, score.mods) ?? undefined : undefined;
      if (!score?.beatmap?.id) {
        setReplayBeatmapFileStatus("unavailable");
        beatmapFileFinalStatus = "unavailable";
      }
      const assetsStartMs = performance.now();
      const beatmapFilePromise: Promise<Awaited<ReturnType<typeof getBeatmapFile>> | null> = score?.beatmap?.id
        ? getBeatmapFile({ data: { beatmapId: score.beatmap.id, beatmapsetId: score.beatmapset?.id, checksum: score.beatmap.checksum } })
          .then((result) => {
            beatmapFileMs = performance.now() - assetsStartMs;
            beatmapFileFinalStatus = result.cacheStatus === "hit" ? "cached" : "fetched";
            if (!signal.aborted) setReplayBeatmapFileStatus(beatmapFileFinalStatus);
            return result;
          })
          .catch(() => {
            beatmapFileMs = performance.now() - assetsStartMs;
            beatmapFileFinalStatus = "unavailable";
            if (!signal.aborted) setReplayBeatmapFileStatus("unavailable");
            return null;
          })
        : Promise.resolve(null);
      const [parsed, bmResult] = await Promise.all([
        getReplayParsed({ data: { scoreId: sid, mode: "mania", keyCount } })
          .then((result) => {
            replayFetchMs = performance.now() - assetsStartMs;
            return result;
          }),
        beatmapFilePromise,
      ]);
      // Navigation can replace this load while its requests are in flight.
      // An abandoned load neither updates the next viewer nor reports a result.
      if (signal.aborted) return;

      // osu! can stop serving a score whose replay is still cached here (a
      // restricted or deleted play), which leaves no score to name the chart.
      // The .osr's own beatmap checksum still does, as for an uploaded replay.
      let fallbackMeta: Awaited<ReturnType<typeof lookupBeatmapByChecksum>> = null;
      let fallbackMods: OsuMod[] | null = null;
      let chartResult = bmResult;
      if (!score?.beatmap?.id && parsed.header.beatmapHash) {
        setReplayBeatmapFileStatus("unknown");
        fallbackMods = stableModBitmaskToMods(parsed.header.modsUsed ?? 0);
        fallbackMeta = await lookupBeatmapByChecksum({ data: { checksum: parsed.header.beatmapHash } }).catch(() => null);
        if (signal.aborted) return;
        if (fallbackMeta?.id) {
          chartResult = await getBeatmapFile({ data: {
            beatmapId: fallbackMeta.id,
            beatmapsetId: fallbackMeta.beatmapset_id ?? fallbackMeta.beatmapset?.id,
            checksum: parsed.header.beatmapHash,
          } }).catch(() => null);
          if (signal.aborted) return;
        }
        beatmapFileFinalStatus = chartResult ? (chartResult.cacheStatus === "hit" ? "cached" : "fetched") : "unavailable";
        setReplayBeatmapFileStatus(beatmapFileFinalStatus);
      }

      setReplayLoadingStep("viewer");
      // Converts re-run the lazer conversion from the .osu file, so the parsed
      // chart's key count is authoritative (keymods included).
      const parseKeyCount = score?.beatmap
        ? getManiaParseKeyCount(score.beatmap, score.mods) ?? undefined
        : fallbackMeta ? getManiaParseKeyCount(fallbackMeta, fallbackMods ?? []) ?? undefined : undefined;
      const parsedBeatmap = chartResult
        ? parseCachedManiaBeatmap(score?.beatmap?.id ?? fallbackMeta?.id ?? 0, chartResult.content, { keyCount: parseKeyCount })
        : null;
      setReplay({
        header: parsed.header,
        frames: unpackReplayFrames(parsed.framesPacked),
        lifeBarFrames: parsed.lifeBarFrames ?? [],
        keyCount: parsedBeatmap?.keyCount ?? keyCount ?? parsed.keyCount,
        stableScrollSpeedScale: parsed.stableScrollSpeedScale,
      });
      if (parsedBeatmap) {
        setBeatmap(parsedBeatmap);
        setBeatmapFileContent(chartResult?.content ?? null);
      }
      if (fallbackMods) setUploadedReplayMods(fallbackMods);
      const fallbackSetId = fallbackMeta ? fallbackMeta.beatmapset_id ?? fallbackMeta.beatmapset?.id : undefined;
      if (fallbackSetId) setUploadedBeatmapsetId(fallbackSetId);

      // Loads that cross the "Still loading" threshold report where the time
      // went, so slow-load complaints are diagnosable from the analytics feed
      // instead of guesswork (score lookup vs replay fetch vs chart fetch vs parsing).
      const totalMs = performance.now() - loadStartMs;
      track("replay_load_result", {
        $pathname: "/replay",
        replay_score_id: String(sid),
        duration_ms: Math.round(totalMs),
        success: parsedBeatmap != null,
      });
      if (totalMs >= 5_000) {
        track("replay_load_slow", {
          replay_score_id: String(sid),
          total_ms: Math.round(totalMs),
          score_ms: Math.round(scoreMs),
          replay_fetch_ms: Math.round(replayFetchMs),
          beatmap_file_ms: Math.round(beatmapFileMs),
          beatmap_file_status: beatmapFileFinalStatus,
          had_initial_score: initialScore?.id === sid,
        });
      }
    } catch (e) {
      if (signal.aborted) return;
      if (isReplayFileMissingError(e)) setError(i18n._(replayFileMissingMessage));
      else setError(e instanceof Error ? e.message : t`Failed to load replay`);
      track("replay_load_result", {
        $pathname: "/replay",
        replay_score_id: String(sid),
        duration_ms: Math.round(performance.now() - loadStartMs),
        success: false,
      });
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Side by side owns its own loading (and clears scoreId in validateSearch),
    // so it falls through to the reset branch below: no single-replay viewer
    // state lingers behind the comparison.
    if (scoreId) {
      playerScoreRequestRef.current += 1;
      setLoadingScores(false);
      setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
      const controller = new AbortController();
      void loadReplay(scoreId, loaderData.score, controller.signal);
      return () => controller.abort();
    }
    if (uploadId || importId) return;

    setLoading(false);
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);
    setError(null);
    setPlayerSearchQuery("");
    setScorePreview(null);
    setScorePreviewLoading(false);
    setScorePreviewError(null);
    setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
  }, [scoreId, uploadId, importId, loadReplay, loaderData.score]);

  useEffect(() => {
    if (scoreId) return;
    setBrowseMode(browseModeFromTab(tab));
  }, [scoreId, tab]);

  useEffect(() => {
    setRecentReplays(readRecentReplays());
  }, []);

  // One entry per replay that actually reached the viewer, whether it came from
  // a score id or an uploaded .osr. Clearing the ref when the viewer unmounts
  // lets a re-watch move the same replay back to the front of the list.
  useEffect(() => {
    if (!replay) {
      recordedRecentReplayKeyRef.current = null;
      return;
    }
    const key = scoreId != null
      ? recentReplayScoreKey(scoreId)
      : loadedUploadId
        ? recentReplayUploadKey(loadedUploadId)
        : null;
    if (!key || recordedRecentReplayKeyRef.current === key) return;
    recordedRecentReplayKeyRef.current = key;

    const mods = getModDisplayList(scoreInfo?.mods ?? uploadedReplayMods)
      .map((mod) => (mod.rate == null ? { acronym: mod.acronym } : { acronym: mod.acronym, rate: mod.rate }));
    setRecentReplays(recordRecentReplay({
      ...(scoreId != null ? { scoreId } : { uploadId: loadedUploadId ?? undefined }),
      beatmapsetId: scoreInfo?.beatmapset?.id ?? uploadedBeatmapsetId ?? beatmapsetId,
      title: scoreInfo?.beatmapset?.title ?? beatmap?.title ?? t`Unknown beatmap`,
      artist: scoreInfo?.beatmapset?.artist ?? beatmap?.artist,
      version: scoreInfo?.beatmap?.version ?? beatmap?.version,
      keyCount: replay.keyCount,
      playerName: scoreInfo?.user?.username ?? replay.header.playerName,
      playerId: scoreInfo?.user?.id,
      coverUrl: scoreInfo?.beatmapset?.covers?.list,
      grade: scoreInfo ? getDisplayedRank(scoreInfo) : undefined,
      accuracy: scoreInfo ? getDisplayedAccuracy(scoreInfo) : undefined,
      pp: scoreInfo?.pp ?? undefined,
      mods,
      viewedAt: Date.now(),
    }));
  }, [replay, scoreId, loadedUploadId, scoreInfo, beatmap, beatmapsetId, uploadedBeatmapsetId, uploadedReplayMods]);

  const handleOpenRecentReplay = useCallback((entry: RecentReplayEntry) => {
    if (entry.scoreId != null) {
      navigate({ to: "/replay", search: { scoreId: entry.scoreId, beatmapsetId: entry.beatmapsetId } });
      return;
    }
    if (!entry.uploadId) return;
    // The upload was dismissed earlier in this session only to leave the
    // viewer; reopening it from the list is a fresh request.
    dismissedUploadIdRef.current = null;
    navigate({ to: "/replay", search: { uploadId: entry.uploadId } });
  }, [navigate]);

  // Debounced beatmap search
  useEffect(() => {
    const normalizedQuery = beatmapQuery.trim().replace(/\s+/g, " ");
    if (browseMode !== "beatmap" || normalizedQuery.length < 2) {
      beatmapSearchRequestRef.current += 1;
      clearTimeout(beatmapTimerRef.current);
      setBeatmapResults([]);
      setBeatmapSearchLoading(false);
      return;
    }
    const requestId = beatmapSearchRequestRef.current + 1;
    beatmapSearchRequestRef.current = requestId;
    setBeatmapSearchLoading(true);
    clearTimeout(beatmapTimerRef.current);
    beatmapTimerRef.current = setTimeout(async () => {
      try {
        const res = await searchBeatmaps({ data: { query: normalizedQuery, sort: "relevance_desc" } });
        if (beatmapSearchRequestRef.current !== requestId) return;
        setBeatmapResults(filterBeatmapSearchResults(res.beatmapsets, normalizedQuery).slice(0, 12));
      } catch {
        if (beatmapSearchRequestRef.current !== requestId) return;
        setBeatmapResults([]);
      } finally {
        if (beatmapSearchRequestRef.current === requestId) setBeatmapSearchLoading(false);
      }
    }, 350);
    return () => clearTimeout(beatmapTimerRef.current);
  }, [beatmapQuery, browseMode]);

  const handlePlayerSearch = async (q: string) => {
    if (parseReplayScoreInput(q)) return [];
    // Stored players first, so typing a name costs no osu! API call.
    return searchPlayers(q);
  };

  const loadPlayerScores = useCallback(async (
    userId: number,
    options: { profileKey?: string; cachedSnapshot?: LivePlayerProfileSnapshot | null } = {},
  ) => {
    const requestId = playerScoreRequestRef.current + 1;
    playerScoreRequestRef.current = requestId;
    const isCurrentRequest = () => playerScoreRequestRef.current === requestId;
    let rawGroups = createEmptyPlayerScoreGroups();
    let visibleGroups = createEmptyPlayerScoreGroups();
    let initialResolved = false;
    let initialTimeout: number | null = null;
    let resolveInitial: () => void = () => {};

    const finishInitial = () => {
      if (initialResolved) return;
      initialResolved = true;
      if (initialTimeout) window.clearTimeout(initialTimeout);
      if (isCurrentRequest()) setLoadingScores(false);
      resolveInitial();
    };

    const setScoreGroupLoading = (key: keyof PlayerScoreGroups, isLoading: boolean) => {
      if (!isCurrentRequest()) return;
      setPlayerScoreLoadingByGroup((current) => ({ ...current, [key]: isLoading }));
    };

    const applyGroups = () => {
      if (!isCurrentRequest()) return;
      visibleGroups = buildPlayerScoreGroups(rawGroups);
      setPlayerScoreGroups(visibleGroups);
      if (hasAnyPlayerScore(visibleGroups)) finishInitial();
    };

    const runScoreTask = (
      key: keyof PlayerScoreGroups,
      promise: Promise<OsuScore[]>,
      options: { initialTimeoutMs?: number } = {},
    ): Promise<void> => {
      const updatePromise = promise
        .then((scores) => {
          rawGroups = { ...rawGroups, [key]: scores };
          applyGroups();
        })
        .catch(() => {})
        .finally(() => setScoreGroupLoading(key, false));

      if (!options.initialTimeoutMs) return updatePromise;
      return Promise.race([
        updatePromise,
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, options.initialTimeoutMs);
        }),
      ]);
    };

    const fetchRecentScores = async (): Promise<OsuScore[]> => {
      if (isLiveBackendConfigured()) {
        try {
          const section = await withTimeout(
            fetchLivePlayerRecentScoresDirect(userId),
            REPLAY_PLAYER_LIVE_CACHE_TIMEOUT_MS,
            "Timed out loading cached recent scores",
          );
          return Array.isArray(section.payload) ? section.payload.slice(0, REPLAY_PLAYER_RECENT_LIMIT) : [];
        } catch {
          // Fall back to the existing osu! score-list cache below.
        }
      }
      return getUserScoresRecent({ data: { userId, limit: REPLAY_PLAYER_RECENT_LIMIT, include_fails: true } }).catch(() => [] as OsuScore[]);
    };

    const profileKey = options.profileKey?.trim() || String(userId);
    const snapshotPromise = options.cachedSnapshot !== undefined
      ? Promise.resolve(options.cachedSnapshot)
      : fetchReplayCachedProfileSnapshot(profileKey);
    const bestPromise = snapshotPromise.then(async (snapshot) => {
      const snapshotBest = getSnapshotBestScores(snapshot);
      if (snapshotBest.length > 0) return snapshotBest;
      return getUserScoresBest({ data: { userId, limit: REPLAY_PLAYER_BEST_FALLBACK_LIMIT } }).catch(() => [] as OsuScore[]);
    });

    setLoadingScores(true);
    setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(true));
    setPlayerScoreGroups(createEmptyPlayerScoreGroups());

    const initialReady = new Promise<void>((resolve) => {
      resolveInitial = resolve;
      initialTimeout = window.setTimeout(() => {
        if (hasAnyPlayerScore(visibleGroups)) finishInitial();
      }, REPLAY_PLAYER_INITIAL_SCORE_TARGET_MS);
    });

    const primaryTasks = [
      runScoreTask("best", bestPromise, { initialTimeoutMs: REPLAY_PLAYER_INITIAL_SCORE_TARGET_MS }),
      runScoreTask("recent", fetchRecentScores(), { initialTimeoutMs: REPLAY_PLAYER_INITIAL_SCORE_TARGET_MS }),
      runScoreTask("pinned", getUserScoresPinned({ data: { userId, limit: REPLAY_PLAYER_PINNED_LIMIT } }).catch(() => [] as OsuScore[]), {
        initialTimeoutMs: REPLAY_PLAYER_INITIAL_SCORE_TARGET_MS,
      }),
    ];

    void Promise.allSettled(primaryTasks).then(() => {
      if (!isCurrentRequest()) return;
      finishInitial();
      void runScoreTask("firsts", getUserScoresFirsts({ data: { userId, limit: REPLAY_PLAYER_FIRSTS_LIMIT } }).catch(() => [] as OsuScore[]));
    });

    await initialReady;
  }, []);

  const handleSelectPlayer = async (user: { id: number; username: string }) => {
    const normalizedUsername = normalizeReplayPlayerParam(user.username);
    if (normalizedUsername) playerIdsByParamRef.current.set(normalizedUsername, user.id);
    playerScoreRequestRef.current += 1;
    navigate({ to: "/replay", search: { player: user.username } });
    setPlayerScoreGroups(createEmptyPlayerScoreGroups());
    setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(true));
    setLoadingScores(true);
    setPlayerLookupUserId(user.id);
    setLoadedPlayerParam(null);
  };

  const handlePlayerSearchSubmit = (query: string) => {
    const parsedScoreId = parseReplayScoreInput(query);
    if (!parsedScoreId) return;
    navigate({ to: "/replay", search: { scoreId: parsedScoreId } });
  };

  const handleOpenScorePreview = () => {
    const parsedScoreId = parseReplayScoreInput(playerSearchQuery);
    if (!parsedScoreId) return;
    navigate({ to: "/replay", search: { scoreId: parsedScoreId } });
  };

  // Local .osz assets are blob object URLs; revoke the previous batch whenever
  // they are replaced or cleared.
  const applyLocalBeatmapAssets = useCallback((assets: LocalBeatmapAssets) => {
    for (const url of localBeatmapAssetUrlsRef.current) URL.revokeObjectURL(url);
    localBeatmapAssetUrlsRef.current = assets.remote
      ? []
      : [assets.audioUrl, assets.backgroundUrl].filter((url): url is string => !!url);
    setLocalBeatmapAssets(assets);
  }, []);

  useEffect(() => () => {
    for (const url of localBeatmapAssetUrlsRef.current) URL.revokeObjectURL(url);
    localBeatmapAssetUrlsRef.current = [];
  }, []);

  // Finish loading the viewer once the map's .osu is in hand, whatever supplied
  // it (osu!, the community store, or a file the user just dropped). beatmapMeta
  // is null for maps osu! doesn't know, where the key count comes from the keymod
  // alone. The score lookup runs in parallel with the beatmap fetch, so callers
  // pass the already-started promise in.
  const finishBeatmapLoad = useCallback(async (params: {
    content: string;
    beatmapMeta: BeatmapChecksumLookupResult | null;
    uploaded: UploadedReplayParseResult;
    scorePromise: Promise<Awaited<ReturnType<typeof getScore>> | null>;
    localAssets?: LocalBeatmapAssets;
  }) => {
    const { content, beatmapMeta, uploaded, scorePromise, localAssets } = params;
    // The .osr's embedded score id can resolve to an unrelated play (its id
    // namespace overlaps the unified one), so a fetched score only counts
    // when it is verifiably this replay's map. Otherwise the upload renders
    // from its own header, judged as a stable play.
    const fetchedScore = await scorePromise;
    const uploadedScore = scoreMatchesUploadedReplay(fetchedScore, uploaded.replay.header.beatmapHash, beatmapMeta?.id)
      ? fetchedScore
      : null;
    const mods = uploadedScore?.mods ?? uploaded.mods;
    // Prefer the score's beatmap object (mania endpoints mark converts); the
    // checksum lookup reports the map's original mode instead. Without osu!
    // metadata the chart's own CS (plus any xK keymod) decides.
    const keyCount = beatmapMeta
      ? getManiaParseKeyCount(uploadedScore?.beatmap ?? beatmapMeta, mods) ?? undefined
      : getManiaKeyModCount(mods) ?? undefined;
    const parsedBeatmap = parseCachedManiaBeatmap(beatmapMeta?.id ?? 0, content, { keyCount });
    const beatmapsetId = beatmapMeta ? beatmapMeta.beatmapset_id ?? beatmapMeta.beatmapset?.id : undefined;
    applyLocalBeatmapAssets(localAssets ?? EMPTY_LOCAL_BEATMAP_ASSETS);
    setReplay({ ...uploaded.replay, keyCount: parsedBeatmap.keyCount });
    setBeatmap(parsedBeatmap);
    setBeatmapFileContent(content);
    setScoreInfo(uploadedScore);
    setUploadedReplayMods(mods);
    setUploadedBeatmapsetId(beatmapsetId);
    setPendingBeatmapUpload(null);
    return { uploadedScore, mods, beatmapsetId };
  }, [applyLocalBeatmapAssets]);

  // The server already parsed the replay and took the chart as far as it
  // could (osu!'s copy, or a contributed one when osu!'s is missing or is
  // another revision), so opening is a decision, not a fetch: which copy to
  // load, or that the viewer has to be asked for the map.
  const openUploadedReplay = useCallback(async (
    uploaded: UploadedReplayParseResult,
    resolved: UploadedReplayBeatmapResolution,
    options: UploadedReplayOpenOptions,
  ) => {
    const checksum = uploaded.replay.header.beatmapHash;
    if (!checksum) {
      throw new Error(t`This replay does not include a beatmap checksum.`);
    }

    const fallbackScoreId = extractReplayScoreIdFromFilename(options.filename);
    const scoreId = uploaded.scoreId ?? fallbackScoreId;
    const scorePromise = scoreId
      ? getScore({ data: { scoreId, mode: "mania" } }).catch(() => null)
      : Promise.resolve(null);

    // The replay itself is fine; only the chart is missing. Park it and ask the
    // user for the map instead of surfacing a raw fetch error.
    const enterPendingBeatmapUpload = (reason: PendingBeatmapUpload["reason"], beatmapMeta: BeatmapChecksumLookupResult | null) => {
      setPendingBeatmapUpload({ checksum, reason, beatmapMeta, uploaded, scoreId, options });
      setLocalBeatmapError(null);
      setUploadedReplayShareUrl(options.shareUrl);
      setLoadedUploadId(options.uploadId);
      track("replay_upload_beatmap_missing", {
        replay_upload_id: options.uploadId,
        replay_beatmap_checksum: checksum,
        replay_missing_reason: reason,
        replay_player: uploaded.replay.header.playerName,
      });
    };

    // Someone who had this map may have already contributed it; use their copy
    // instead of asking again. Returns true once it has loaded the viewer.
    const tryCommunityBeatmap = async (beatmapMeta: BeatmapChecksumLookupResult | null): Promise<boolean> => {
      const community = resolved.community;
      if (!community?.content) return false;
      setReplayBeatmapFileStatus("fetched");
      // The song and background a contributor dropped with the .osz, when
      // they exist; for a map osu! knows the viewer's own set-id lookups win.
      // A bare .osu contribution borrows them from the indexed map it is a
      // note-for-note copy of, when the server found one.
      const standIn = community.standIn;
      const communityAssets: LocalBeatmapAssets = {
        audioUrl: community.assets.audio
          ? getCommunityBeatmapAssetUrl(checksum, "audio")
          : standIn ? getBeatmapAudioUrl(standIn.beatmapsetId, standIn.audioFilename) : null,
        backgroundUrl: community.assets.background
          ? getCommunityBeatmapAssetUrl(checksum, "background")
          : standIn?.backgroundFilename
            ? `/api/background?beatmapsetId=${encodeURIComponent(String(standIn.beatmapsetId))}&filename=${encodeURIComponent(standIn.backgroundFilename)}`
            : null,
        remote: true,
      };
      const { beatmapsetId } = await finishBeatmapLoad({
        content: community.content,
        beatmapMeta,
        uploaded,
        scorePromise,
        localAssets: communityAssets.audioUrl || communityAssets.backgroundUrl ? communityAssets : undefined,
      });
      setUploadedReplayShareUrl(options.shareUrl);
      setLoadedUploadId(options.uploadId);
      track("replay_upload_community_beatmap", {
        replay_upload_id: options.uploadId,
        replay_beatmap_checksum: checksum,
        replay_beatmap_id: beatmapMeta?.id ?? null,
        replay_beatmapset_id: beatmapsetId ?? null,
        replay_stand_in_beatmap_id: standIn?.beatmapId ?? null,
        replay_player: uploaded.replay.header.playerName,
      });
      return true;
    };

    const beatmapMeta = resolved.meta;
    if (!beatmapMeta) {
      if (await tryCommunityBeatmap(null)) return;
      enterPendingBeatmapUpload("unlisted", null);
      return;
    }

    const bmResult = resolved.file;
    if (!bmResult) {
      if (await tryCommunityBeatmap(beatmapMeta)) return;
      setReplayBeatmapFileStatus("unavailable");
      enterPendingBeatmapUpload("file-unavailable", beatmapMeta);
      return;
    }
    // Wrong revision (a stale cache the backend couldn't refresh yet): a
    // contributed community copy is keyed by this exact checksum, so it is
    // strictly better when it exists. Otherwise the fetched file is still
    // this map, just not this revision - watchable, judged approximately.
    if (bmResult.checksumMatched === false && await tryCommunityBeatmap(beatmapMeta)) return;
    setReplayBeatmapFileStatus(bmResult.cacheStatus === "hit" ? "cached" : "fetched");

    const { beatmapsetId: loadedBeatmapsetId } = await finishBeatmapLoad({
      content: bmResult.content,
      beatmapMeta,
      uploaded,
      scorePromise,
    });
    setUploadedReplayShareUrl(options.shareUrl);
    setLoadedUploadId(options.uploadId);
    track(options.source === "owner" ? "replay_upload_view" : "replay_upload_shared_view", {
      replay_upload_id: options.uploadId,
      replay_score_id: scoreId ? String(scoreId) : null,
      replay_beatmap_id: beatmapMeta.id,
      replay_beatmapset_id: loadedBeatmapsetId,
      replay_player: uploaded.replay.header.playerName,
    });
  }, [finishBeatmapLoad]);

  // Second half of the missing-beatmap flow: the user supplied an .osz/.osu,
  // match it against the replay's checksum and finish loading the viewer.
  const handleLocalBeatmapFile = useCallback(async (file: File) => {
    const pending = pendingBeatmapUpload;
    if (!pending || localBeatmapLoading) return;
    setLocalBeatmapLoading(true);
    setLocalBeatmapError(null);
    try {
      const match = await matchLocalBeatmapFile(file, pending.checksum);
      // The file matched the replay's checksum, so hand the .osu to the community
      // store and spare the next viewer the same prompt. Best-effort: never block
      // the local playback the user is waiting on.
      // The song and background follow the .osu once it is in, so the next
      // viewer's copy plays and looks like the contributor's own.
      void submitCommunityBeatmap({ data: { checksum: pending.checksum, content: match.content } })
        .then((result) => (result.stored ? uploadCommunityBeatmapAssets(pending.checksum, match) : []))
        .catch(() => {});
      const scorePromise = pending.scoreId
        ? getScore({ data: { scoreId: pending.scoreId, mode: "mania" } }).catch(() => null)
        : Promise.resolve(null);
      await finishBeatmapLoad({
        content: match.content,
        beatmapMeta: pending.beatmapMeta,
        uploaded: pending.uploaded,
        scorePromise,
        localAssets: {
          audioUrl: match.audioBlob ? URL.createObjectURL(match.audioBlob) : null,
          backgroundUrl: match.backgroundBlob ? URL.createObjectURL(match.backgroundBlob) : null,
          remote: false,
        },
      });
      track("replay_upload_local_beatmap", {
        replay_upload_id: pending.options.uploadId,
        replay_missing_reason: pending.reason,
        replay_local_beatmap_file: file.name,
        replay_player: pending.uploaded.replay.header.playerName,
      });
    } catch (e) {
      setLocalBeatmapError(e instanceof Error ? e.message : t`Couldn't read that beatmap file.`);
    } finally {
      setLocalBeatmapLoading(false);
    }
  }, [finishBeatmapLoad, localBeatmapLoading, pendingBeatmapUpload]);

  const handleCancelPendingBeatmapUpload = useCallback(() => {
    dismissedUploadIdRef.current = pendingBeatmapUpload?.options.uploadId ?? uploadId ?? null;
    setPendingBeatmapUpload(null);
    setLocalBeatmapError(null);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);
    setBrowseMode("upload");
    navigate({ to: "/replay", search: { tab: "upload" }, replace: true });
  }, [navigate, pendingBeatmapUpload, uploadId]);

  const loadSharedUploadedReplay = useCallback(async (id: string) => {
    preloadReplayRenderer();
    setError(null);
    setReplayLoadingStep("shared-upload");
    setReplayBeatmapFileStatus("unknown");
    setReplayLoadingStartedAt(Date.now());
    setReplayLoadingElapsedMs(0);
    setLoading(true);
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setPendingBeatmapUpload(null);
    setLocalBeatmapError(null);
    applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);

    try {
      // One round trip: the packed replay and its chart together, the same
      // way an ingested replay loads.
      const data = await getUploadedReplayOpenData({ data: { uploadId: id } });
      if (!data) throw new Error(t`Replay upload not found`);
      const shareUrl = new URL(`/replay?uploadId=${encodeURIComponent(id)}`, window.location.origin).toString();
      await openUploadedReplay(unpackUploadedReplay(data.replay), data.beatmap, { uploadId: id, shareUrl, source: "shared", filename: data.filename });
    } catch (e) {
      setReplay(null);
      setBeatmap(null);
      setBeatmapFileContent(null);
      setScoreInfo(null);
      setUploadedReplayMods([]);
      setUploadedBeatmapsetId(undefined);
      setUploadedReplayShareUrl(null);
      setLoadedUploadId(null);
      setError(e instanceof Error ? e.message : t`Failed to load shared replay`);
    } finally {
      setLoading(false);
    }
  }, [applyLocalBeatmapAssets, openUploadedReplay]);

  const handleUploadReplay = async (file: File) => {
    preloadReplayRenderer();
    setError(null);
    if (!file.name.toLowerCase().endsWith(".osr")) {
      setError(t`Please choose an .osr replay file.`);
      return;
    }
    if (file.size > MAX_UPLOAD_REPLAY_BYTES) {
      setError(t`That replay file is too large to open in the browser.`);
      return;
    }

    setReplayLoadingStep("upload");
    setReplayBeatmapFileStatus("unknown");
    setReplayLoadingStartedAt(Date.now());
    setReplayLoadingElapsedMs(0);
    setLoading(true);
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);
    setPendingBeatmapUpload(null);
    setLocalBeatmapError(null);
    applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);

    try {
      // The POST validates by parsing the file, so its response carries the
      // parsed replay and the resolved chart: the viewer opens straight off
      // it, with no decode in the browser and no further lookups.
      const saved = await postUploadedReplay(await file.arrayBuffer(), file.name);
      if (saved.ownerUserId != null) {
        setUploadedReplayOwner({ uploadId: saved.id, userId: saved.ownerUserId });
      }
      let uploaded: UploadedReplayParseResult;
      let resolved: UploadedReplayBeatmapResolution | null | undefined = saved.beatmap;
      if (saved.replay) {
        uploaded = unpackUploadedReplay(saved.replay);
      } else {
        // An older server build answered without the parse; read it back the
        // way a share link does.
        const data = await getUploadedReplayOpenData({ data: { uploadId: saved.id } });
        if (!data) throw new Error(t`Failed to load uploaded replay`);
        uploaded = unpackUploadedReplay(data.replay);
        resolved = data.beatmap;
      }
      if (!resolved) {
        // osu! could not be reached while the file was being stored; the
        // upload itself is done, only the chart is retried.
        resolved = await getUploadedReplayBeatmapResolution({ data: { checksum: uploaded.replay.header.beatmapHash ?? "" } });
      }
      await openUploadedReplay(uploaded, resolved, { uploadId: saved.id, shareUrl: saved.url, source: "owner", filename: saved.filename ?? file.name });
      navigate({ to: "/replay", search: { uploadId: saved.id }, replace: true });
    } catch (e) {
      setReplay(null);
      setBeatmap(null);
      setBeatmapFileContent(null);
      setScoreInfo(null);
      setUploadedReplayMods([]);
      setUploadedBeatmapsetId(undefined);
      setUploadedReplayShareUrl(null);
      setLoadedUploadId(null);
      setError(e instanceof Error ? e.message : t`Failed to load uploaded replay`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!uploadId) {
      // The dismissal only needs to survive until ?uploadId leaves the URL;
      // clearing it here lets the same share link load again later.
      dismissedUploadIdRef.current = null;
      return;
    }
    if (scoreId) return;
    if (dismissedUploadIdRef.current === uploadId) return;
    if (loadedUploadId === uploadId && (replay || pendingBeatmapUpload)) return;
    void loadSharedUploadedReplay(uploadId);
  }, [loadedUploadId, loadSharedUploadedReplay, pendingBeatmapUpload, replay, scoreId, uploadId]);

  // A public Companella import opens like a local .osr: parsed in the
  // browser and charted by its checksum, never through the upload store. Its
  // link is its own ?importId= URL.
  const loadImportedReplay = useCallback(async (id: string, signal: AbortSignal) => {
    preloadReplayRenderer();
    setError(null);
    setReplayLoadingStep("shared-upload");
    setReplayBeatmapFileStatus("unknown");
    setReplayLoadingStartedAt(Date.now());
    setReplayLoadingElapsedMs(0);
    setLoading(true);
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);
    setPendingBeatmapUpload(null);
    setLocalBeatmapError(null);
    applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);

    try {
      const uploaded = await fetchRestrictedPpReplay(id, signal);
      if (signal.aborted) return;
      if (!uploaded) throw new Error(t`Replay not found`);
      const checksum = uploaded.replay.header.beatmapHash;
      if (!checksum) throw new Error(t`This replay does not include a beatmap checksum.`);
      const resolved = await getUploadedReplayBeatmapResolution({ data: { checksum } });
      if (signal.aborted) return;
      const content = pickRestrictedPpReplayChart(resolved);
      if (!content) throw new Error(t`Failed to load replay`);
      // No osu! score stands behind an import, so the viewer reads the play
      // from the replay's own header.
      await finishBeatmapLoad({ content, beatmapMeta: resolved.meta, uploaded, scorePromise: Promise.resolve(null) });
      setUploadedReplayShareUrl(new URL(`/replay?importId=${encodeURIComponent(id)}`, window.location.origin).toString());
    } catch (e) {
      if (signal.aborted) return;
      setReplay(null);
      setBeatmap(null);
      setBeatmapFileContent(null);
      setScoreInfo(null);
      setUploadedReplayMods([]);
      setUploadedBeatmapsetId(undefined);
      setUploadedReplayShareUrl(null);
      setError(e instanceof Error ? e.message : t`Failed to load replay`);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [applyLocalBeatmapAssets, finishBeatmapLoad]);

  useEffect(() => {
    if (!importId) return;
    const controller = new AbortController();
    void loadImportedReplay(importId, controller.signal);
    return () => controller.abort();
  }, [importId, loadImportedReplay]);

  // Start this from the URL while the replay bytes and beatmap are still
  // loading. Uploader attribution is public on upload cards, and resolving it
  // early usually lets ReplayViewer hold its first paint for the uploader's
  // skin just like it does for an ordinary osu! score.
  const requestedUploadId = uploadId ?? loadedUploadId;
  useEffect(() => {
    if (!requestedUploadId) {
      setCanDeleteLoadedUpload(false);
      setUploadedReplayOwner(null);
      return;
    }
    let cancelled = false;
    fetchUploadedReplayPermissions({ data: { id: requestedUploadId } })
      .then((permissions) => {
        if (cancelled) return;
        setCanDeleteLoadedUpload(permissions.canDelete);
        setUploadedReplayOwner((current) => permissions.ownerUserId != null
          ? { uploadId: requestedUploadId, userId: permissions.ownerUserId }
          // A just-finished POST already gave us this trusted identity. Keep it
          // if the best-effort owner-index write is briefly unavailable.
          : current?.uploadId === requestedUploadId ? current : null);
      })
      .catch(() => {
        if (cancelled) return;
        setCanDeleteLoadedUpload(false);
        setUploadedReplayOwner((current) => current?.uploadId === requestedUploadId ? current : null);
      });
    return () => {
      cancelled = true;
    };
  }, [requestedUploadId]);

  const handleDeleteLoadedUpload = useCallback(async () => {
    if (!loadedUploadId || deletingUpload) return;
    if (!window.confirm(t`Delete this upload? Its share link stops working and the file is gone for good.`)) return;
    setDeletingUpload(true);
    try {
      const result = await deleteUploadedReplay({ data: { id: loadedUploadId } });
      if (!result.ok) {
        setError(result.error === "not_found"
          ? t`That upload is already gone.`
          : t`Couldn't delete that upload; try again.`);
        return;
      }
      // Nothing is left to watch, so land on the uploads page, where the list
      // is one row shorter.
      dismissedUploadIdRef.current = loadedUploadId;
      setCanDeleteLoadedUpload(false);
      setReplay(null);
      setBeatmap(null);
      setBeatmapFileContent(null);
      setScoreInfo(null);
      setUploadedReplayMods([]);
      setUploadedBeatmapsetId(undefined);
      setUploadedReplayShareUrl(null);
      setLoadedUploadId(null);
      setPendingBeatmapUpload(null);
      applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);
      navigate({ to: "/replay/uploads", replace: true });
    } catch {
      setError(t`Couldn't delete that upload; try again.`);
    } finally {
      setDeletingUpload(false);
    }
  }, [applyLocalBeatmapAssets, deletingUpload, loadedUploadId, navigate]);

  useEffect(() => {
    clearTimeout(scorePreviewTimerRef.current);

    if (!playerSearchScoreId || scoreId || browseMode !== "player") {
      setScorePreview(null);
      setScorePreviewLoading(false);
      setScorePreviewError(null);
      return;
    }

    setScorePreview(null);
    setScorePreviewError(null);
    setScorePreviewLoading(true);

    let cancelled = false;
    scorePreviewTimerRef.current = setTimeout(async () => {
      try {
        const score = await getScore({ data: { scoreId: playerSearchScoreId, mode: "mania" } });
        if (cancelled) return;
        setScorePreview(score);
        setScorePreviewError(null);
      } catch {
        if (cancelled) return;
        setScorePreview(null);
        setScorePreviewError(t`Couldn't find score details`);
      } finally {
        if (!cancelled) setScorePreviewLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(scorePreviewTimerRef.current);
    };
  }, [browseMode, playerSearchScoreId, scoreId]);

  // Fetch country rankings to power the player suggestions grid (cached in store).
  useEffect(() => {
    if (browseMode !== "player" || selectedIsGlobal) return;
    const stale = !cachedRankings || isCacheStale(rankingsFetchedAt, CLIENT_CACHE_TTL.rankings);
    if (!stale) return;
    let cancelled = false;
    getRankings({ data: { type: "performance", page: 1, country: selectedCountry } })
      .then((data) => {
        if (cancelled) return;
        setRankings(selectedCountry, data);
      })
      .catch(() => { /* suggestions are non-critical */ });
    return () => { cancelled = true; };
  }, [browseMode, cachedRankings, rankingsFetchedAt, selectedCountry, setRankings, selectedIsGlobal]);

  // Global: suggestions come from the combined top-players board instead.
  useEffect(() => {
    if (browseMode !== "player" || !selectedIsGlobal || !isLiveBackendConfigured()) return;
    const cached = readGlobalTopPlayersCache();
    const fresh = cached && !isCacheStale(cached.fetchedAt, CLIENT_CACHE_TTL.rankings);
    if (cached) setGlobalSuggestions(cached.data);
    if (fresh) return;

    let cancelled = false;
    fetchLiveGlobalRankings(48)
      .then((snapshot) => {
        writeGlobalTopPlayersCache(snapshot.ranking);
        if (!cancelled) setGlobalSuggestions(snapshot.ranking);
      })
      .catch(() => { if (!cancelled) setGlobalSuggestions((prev) => prev ?? []); });
    return () => { cancelled = true; };
  }, [browseMode, selectedIsGlobal]);

  const suggestionPlayers = useMemo(
    () => {
      if (selectedIsGlobal) {
        // Global: the top 24 tracked players worldwide (by pp).
        return (globalSuggestions ?? [])
          .filter((entry) => !hiddenUserIds.has(entry.user.id))
          .slice(0, 24)
          .map((entry) => ({
            id: entry.user.id,
            username: entry.user.username,
            avatar_url: entry.user.avatar_url,
            cover_url: entry.user.cover_url || undefined,
            global_rank: entry.global_rank ?? undefined,
          }));
      }
      return (cachedRankings?.ranking ?? [])
        .filter((entry) => entry.user.is_active !== false)
        .filter((entry) => !hiddenUserIds.has(entry.user.id))
        .slice(0, 24)
        .map((entry) => ({
          id: entry.user.id,
          username: entry.user.username,
          avatar_url: entry.user.avatar_url,
          cover_url: entry.user.cover_url,
          global_rank: entry.global_rank,
        }));
    },
    [cachedRankings, hiddenUserIds, selectedIsGlobal, globalSuggestions],
  );

  // Auto-load player scores when arriving via URL with ?player=
  useEffect(() => {
    if (scoreId) return;
    if (!normalizedPlayerParam) {
      playerScoreRequestRef.current += 1;
      setPlayerScoreGroups(null);
      setPlayerLookupUserId(null);
      setLoadingScores(false);
      setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
      setLoadedPlayerParam(null);
      loadingPlayerParamRef.current = null;
      return;
    }
    if (!shouldStartReplayPlayerLoad({
      normalizedPlayerParam,
      loadedPlayerParam,
      loadingPlayerParam: loadingPlayerParamRef.current,
      hasScoreId: Boolean(scoreId),
    })) return;

    playerScoreRequestRef.current += 1;
    setPlayerScoreGroups(createEmptyPlayerScoreGroups());
    setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(true));
    setLoadedPlayerParam(null);
    loadingPlayerParamRef.current = normalizedPlayerParam;
    let cancelled = false;
    (async () => {
      try {
        const loadResolvedUser = async (userId: number, cachedSnapshot?: LivePlayerProfileSnapshot | null) => {
          if (cancelled) return;
          setPlayerLookupUserId(userId);
          await loadPlayerScores(userId, {
            profileKey: cachedSnapshot ? playerParam! : String(userId),
            cachedSnapshot,
          });
          if (!cancelled) setLoadedPlayerParam(normalizedPlayerParam);
        };

        const knownUserId = playerIdsByParamRef.current.get(normalizedPlayerParam);
        if (knownUserId) {
          await loadResolvedUser(knownUserId);
          return;
        }

        const cachedSnapshot = await fetchReplayCachedProfileSnapshot(playerParam!);
        const snapshotUserId = getSnapshotUserId(cachedSnapshot);
        if (cancelled) return;
        if (snapshotUserId) {
          playerIdsByParamRef.current.set(normalizedPlayerParam, snapshotUserId);
          await loadResolvedUser(snapshotUserId, cachedSnapshot);
          return;
        }

        const found = await searchPlayers(playerParam!);
        const match = found.find((user) => user.username.toLowerCase() === normalizedPlayerParam);
        if (cancelled) return;

        if (match) {
          playerIdsByParamRef.current.set(normalizedPlayerParam, match.id);
          await loadResolvedUser(match.id);
          return;
        }

        setPlayerLookupUserId(null);
        setPlayerScoreGroups(createEmptyPlayerScoreGroups());
        setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
        setLoadingScores(false);
        setLoadedPlayerParam(normalizedPlayerParam);
      } catch {
        if (!cancelled) {
          setPlayerLookupUserId(null);
          setPlayerScoreGroups(createEmptyPlayerScoreGroups());
          setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
          setLoadingScores(false);
          setLoadedPlayerParam(normalizedPlayerParam);
        }
      }
      finally {
        if (loadingPlayerParamRef.current === normalizedPlayerParam) {
          loadingPlayerParamRef.current = null;
        }
      }
    })();
    return () => {
      cancelled = true;
      if (loadingPlayerParamRef.current === normalizedPlayerParam) {
        loadingPlayerParamRef.current = null;
      }
    };
  }, [normalizedPlayerParam, playerParam, scoreId, loadedPlayerParam, loadPlayerScores]);

  const loadBeatmapScorePage = async (bm: OsuBeatmap, nextPage: number) => {
    const scoreCountry = selectedIsGlobal ? undefined : selectedCountry;
    const requestId = beatmapScoreRequestRef.current + 1;
    beatmapScoreRequestRef.current = requestId;
    setSelectedDiffId(bm.id);
    setBeatmapScorePage(nextPage);
    setLoadingBeatmapScores(true);
    if (nextPage === 1) setRawBeatmapScores([]);
    setPartialBeatmapScores([]);
    setBeatmapScoreLookupStatus(null);
    try {
      const res = await getBeatmapScores({ data: { beatmapId: bm.id, country: scoreCountry, page: nextPage } });
      if (beatmapScoreRequestRef.current !== requestId) return;
      setRawBeatmapScores((current) => nextPage > 1 ? mergeScoresById(current, res.scores) : res.scores);
    } catch {
      if (beatmapScoreRequestRef.current !== requestId) return;
      if (nextPage === 1) setRawBeatmapScores([]);
    } finally {
      if (beatmapScoreRequestRef.current === requestId) {
        setLoadingBeatmapScores(false);
        setBeatmapScoreLookupStatus(null);
      }
    }
  };

  const handleSelectDifficulty = async (bm: OsuBeatmap) => {
    await loadBeatmapScorePage(bm, 1);
  };

  const handleLoadMoreBeatmapScores = async () => {
    const beatmap = selectedBeatmapset?.beatmaps?.find((b) => b.id === selectedDiffId);
    if (!beatmap || beatmapScorePage >= 2 || loadingBeatmapScores) return;
    const nextPage = 2;
    await loadBeatmapScorePage(beatmap, nextPage);
  };

  useEffect(() => {
    if (!loadingBeatmapScores || !selectedDiffId) return;

    // Progressive results only exist for country lookups; global lookups have
    // no status/partial store, so polling them would be pure request noise.
    if (selectedIsGlobal) return;

    let cancelled = false;
    const requestId = beatmapScoreRequestRef.current;
    // The status payload is tiny; the partial score list is not (unslimmed
    // OsuScore[]). Only fetch the list when the status counter says the
    // lookup found more scores than we've already applied.
    let appliedFoundCount = 0;
    const poll = async () => {
      const scoreCountry = selectedCountry;
      try {
        const status = await getBeatmapScoreLookupStatus({ data: { beatmapId: selectedDiffId, country: scoreCountry, page: beatmapScorePage } });
        if (cancelled || beatmapScoreRequestRef.current !== requestId) return;
        setBeatmapScoreLookupStatus(status);
        if (!status || status.found <= appliedFoundCount) return;
        const partial = await getPartialBeatmapScores({ data: { beatmapId: selectedDiffId, country: scoreCountry, page: beatmapScorePage } });
        if (cancelled || beatmapScoreRequestRef.current !== requestId) return;
        if (partial.length > 0) {
          appliedFoundCount = Math.max(appliedFoundCount, partial.length, status.found);
          setPartialBeatmapScores(partial);
        }
      } catch {
        // The full lookup is still authoritative; polling is just progressive UI.
      }
    };

    const stopPolling = startProgressPoll(poll);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [beatmapScorePage, loadingBeatmapScores, selectedDiffId, selectedCountry, selectedIsGlobal]);

  const handleClearReplay = () => {
    dismissedUploadIdRef.current = uploadId ?? null;
    setReplay(null);
    setBeatmap(null);
    setBeatmapFileContent(null);
    setScoreInfo(null);
    setUploadedReplayMods([]);
    setUploadedBeatmapsetId(undefined);
    setUploadedReplayShareUrl(null);
    setLoadedUploadId(null);
    setReplayBeatmapFileStatus("unknown");
    setPendingBeatmapUpload(null);
    setLocalBeatmapError(null);
    applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);

    const backNavigation = getReplayBackNavigation({ canGoBack, playerParam, tab });
    if (backNavigation.type === "history") {
      router.history.back();
      return;
    }

    navigate({ to: "/replay", search: backNavigation.search });
  };

  // The link the Share controls hand out: an uploaded or imported replay's own
  // URL, or a clean ?scoreId= link for a score (the address bar usually still
  // holds the browse tab and player the viewer was opened from).
  const replayShareUrl = useMemo(() => {
    if (typeof window === "undefined" || !replay) return null;
    const uploaded = loadedUploadId != null || uploadId != null || importId != null;
    return buildReplayShareUrl({
      origin: window.location.origin,
      scoreId: uploaded ? undefined : scoreId,
      uploadShareUrl: uploaded ? uploadedReplayShareUrl : null,
    });
  }, [replay, loadedUploadId, uploadId, importId, uploadedReplayShareUrl, scoreId]);

  // The .osr behind the footer's Download button, named the way osu!
  // names its own exports. Imports and unsaved local files have none.
  const replayDownloadUrl = useMemo(() => {
    if (!replay || importId != null) return null;
    const filename = replayDownloadFilename({
      playerName: replay.header.playerName,
      artist: scoreInfo?.beatmapset?.artist ?? beatmap?.artist,
      title: scoreInfo?.beatmapset?.title ?? beatmap?.title,
      version: scoreInfo?.beatmap?.version ?? beatmap?.version,
      playedAt: scoreInfo?.ended_at ?? scoreInfo?.created_at,
    });
    if (loadedUploadId != null) return buildReplayDownloadUrl({ uploadId: loadedUploadId, filename });
    if (uploadId != null) return null;
    return buildReplayDownloadUrl({ scoreId, filename });
  }, [replay, importId, loadedUploadId, uploadId, scoreId, scoreInfo, beatmap]);

  // For uploaded files, uploader identity wins even when the embedded score id
  // happens to resolve to a different osu! player. Ordinary score replays keep
  // using the player returned by the score API.
  const replaySkinOwnerUserId = loadedUploadId != null
    ? uploadedReplayOwner?.uploadId === loadedUploadId
      ? uploadedReplayOwner.userId
      : null
    : playerProfile?.id ?? null;

  // Rendered twice: above the viewer for desktop, and inside the viewer's
  // scrolling area (below the sticky stage) for mobile. ReplayInfo's own
  // responsive variants make sure only one copy is ever visible.
  const replayInfoCard = replay ? (
    <ReplayInfo
      replay={replay}
      score={scoreInfo}
      beatmap={beatmap}
      stars={starRating}
      mods={starMods}
      fallbackBeatmapsetId={uploadedBeatmapsetId ?? beatmapsetId}
      shareUrl={replayShareUrl ?? undefined}
      downloadUrl={replayDownloadUrl}
      onDeleteUpload={canDeleteLoadedUpload ? handleDeleteLoadedUpload : undefined}
      deletingUpload={deletingUpload}
      playerProfile={playerProfile}
      judgeAsLazer={judgeAsLazer}
      onSelectClient={setClientJudgeAsLazer}
      onClear={handleClearReplay}
    />
  ) : null;

  const viewerActive = Boolean(replay && !loading);
  // Both stages run edge to edge under the navbar, without the page header.
  const stageActive = viewerActive || Boolean(sideBySide);

  return (
    <div className="flex-1">
      {/* With a replay loaded the stage is the page: edge-to-edge under the
          navbar like the osu! client, header hidden, info card below the fold. */}
      <div className={stageActive ? "hidden" : ""}>
        <PageHeader
          iconSrc="/images/icons/home.svg"
          title={i18n._(REPLAY_LANDING_SEO_TITLE)}
        />
      </div>

      <div className="bg-osu-b5 min-h-[80vh]">
        <div className={`mx-auto ${stageActive ? "max-w-none" : "max-w-[1200px] px-3 py-3 sm:px-5 sm:py-6"}`}>
          {/* No AnimatePresence here on purpose: none of these branches has
              an exit animation, and keeping the old branch mounted for the
              exit pass let the viewer linger a few frames inside the narrow
              non-viewer chrome on browser back. Mount fades don't need it. */}
          {sideBySide ? (
              // No fade wrapper and no orientation branch: the view owns both
              // (a mid-fade opacity would trap its phone overlay under the
              // navbar's stacking context, and swapping branches on rotation
              // used to drop both replays and refetch them on the way back).
              <div key={`side-by-side-${sideBySide.left}-${sideBySide.right}`}>
                <ReplaySideBySideView
                  leftScoreId={sideBySide.left}
                  rightScoreId={sideBySide.right}
                  onExit={() => navigate({ to: "/replay", search: { tab: "side-by-side" } })}
                />
              </div>
            ) : loading ? (
              <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center justify-center px-4 py-20 text-center">
                <div className="mb-4 h-10 w-10 rounded-full border-2 border-osu-pink/40 border-t-osu-pink animate-spin" />
                <p className="text-sm font-semibold text-osu-l2">{i18n._(replayLoadingCopy.title)}</p>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-osu-f1">{i18n._(replayLoadingCopy.detail)}</p>
              </motion.div>
            ) : replay ? (
              <motion.div key="viewer" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <ReplayViewer replay={replay} beatmap={beatmap} beatmapFileContent={beatmapFileContent} scoreInfo={scoreInfo} replayMods={uploadedReplayMods} starRating={starRating} judgeAsLazer={judgeAsLazer} sourceIsLazer={sourceIsLazer} fallbackBeatmapsetId={uploadedBeatmapsetId ?? beatmapsetId} initialTime={initialTime} localAudioUrl={localBeatmapAssets.audioUrl} localBackgroundUrl={localBeatmapAssets.backgroundUrl} localAssetsAreRemote={localBeatmapAssets.remote} presenceKey={scoreId != null ? `score:${scoreId}` : uploadId ? `upload:${uploadId}` : null} ownerUserId={replaySkinOwnerUserId} shareUrl={replayShareUrl} onClear={handleClearReplay}>
                  {/* Phones scroll the card inside a padded list; on desktop
                      the strip runs edge to edge, flush against the stage. */}
                  <div className="mx-auto w-full max-w-[1200px] px-3 sm:max-w-none sm:px-0">{replayInfoCard}</div>
                </ReplayViewer>
              </motion.div>
            ) : pendingBeatmapUpload ? (
              <motion.div key="missing-beatmap" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <MissingBeatmapPanel
                  reason={pendingBeatmapUpload.reason}
                  beatmapLabel={pendingBeatmapUpload.beatmapMeta ? formatMissingBeatmapLabel(pendingBeatmapUpload.beatmapMeta) : null}
                  playerName={pendingBeatmapUpload.uploaded.replay.header.playerName}
                  error={localBeatmapError}
                  loading={localBeatmapLoading}
                  onPickFile={handleLocalBeatmapFile}
                  onCancel={handleCancelPendingBeatmapUpload}
                />
              </motion.div>
            ) : (
              <ReplayBrowseView
                mode={browseMode}
                error={error}
                selectedCountry={selectedCountry}
                onModeChange={(mode) => {
                  dismissedUploadIdRef.current = uploadId ?? null;
                  setBrowseMode(mode);
                  playerScoreRequestRef.current += 1;
                  setPlayerScoreGroups(null);
                  setLoadingScores(false);
                  setPlayerScoreLoadingByGroup(createPlayerScoreGroupLoading(false));
                  setBeatmapResults([]);
                  setRawBeatmapScores([]);
                  setPartialBeatmapScores([]);
                  setBeatmapScoreLookupStatus(null);
                  setBeatmapScorePage(1);
                  setSelectedBeatmapset(null);
                  setSelectedDiffId(null);
                  setBeatmapQuery("");
                  setBeatmapSearchLoading(false);
                  setUploadedReplayShareUrl(null);
                  setLoadedUploadId(null);
                  setReplayBeatmapFileStatus("unknown");
                  setPendingBeatmapUpload(null);
                  setLocalBeatmapError(null);
                  applyLocalBeatmapAssets(EMPTY_LOCAL_BEATMAP_ASSETS);
                  clearTimeout(beatmapTimerRef.current);
                  beatmapSearchRequestRef.current += 1;
                  setError(null);
                  navigate({ to: "/replay", search: isReplayBrowseTab(mode) ? { tab: mode } : {}, replace: true });
                }}
                onUploadReplay={handleUploadReplay}
                onStartSideBySide={(leftScoreId, rightScoreId) => navigate({
                  to: "/replay",
                  search: { compareA: leftScoreId, compareB: rightScoreId },
                })}
                onPlayerSearch={handlePlayerSearch}
                onSelectPlayer={handleSelectPlayer}
                onPlayerSearchSubmit={handlePlayerSearchSubmit}
                onPlayerQueryChange={setPlayerSearchQuery}
                playerSearchScoreId={playerSearchScoreId}
                scorePreview={scorePreview}
                scorePreviewLoading={scorePreviewLoading}
                scorePreviewError={scorePreviewError}
                onOpenScorePreview={handleOpenScorePreview}
                loadingScores={loadingScores}
                playerScoreGroups={playerScoreGroups}
                playerScoreLoadingByGroup={playerScoreLoadingByGroup}
                playerLookupUserId={playerLookupUserId}
                playerParam={playerParam}
                suggestionPlayers={suggestionPlayers}
                onOpenPlayerScore={(score) => navigate({ to: "/replay", search: { scoreId: score.id, beatmapsetId: score.beatmapset?.id, player: playerParam } })}
                beatmapQuery={beatmapQuery}
                beatmapResults={beatmapResults}
                beatmapSearchLoading={beatmapSearchLoading}
                selectedBeatmapset={selectedBeatmapset}
                selectedDiffId={selectedDiffId}
                beatmapScores={beatmapScores}
                visibleRawBeatmapScores={visibleRawBeatmapScores}
                loadingBeatmapScores={loadingBeatmapScores}
                beatmapScorePage={beatmapScorePage}
                beatmapScoreLookupStatus={beatmapScoreLookupStatus}
                onBeatmapQueryChange={(query) => {
                  setBeatmapQuery(query);
                  setSelectedDiffId(null);
                  setRawBeatmapScores([]);
                  setPartialBeatmapScores([]);
                  setBeatmapScoreLookupStatus(null);
                  setBeatmapScorePage(1);
                }}
                onSelectBeatmapset={setSelectedBeatmapset}
                onSelectDifficulty={handleSelectDifficulty}
                onOpenBeatmapScore={(score) => navigate({ to: "/replay", search: { scoreId: score.id, beatmapsetId: selectedBeatmapset?.id, tab: "beatmap" } })}
                onLoadMoreBeatmapScores={handleLoadMoreBeatmapScores}
                recentReplays={recentReplays}
                onOpenRecentReplay={handleOpenRecentReplay}
                onRemoveRecentReplay={(key) => setRecentReplays(removeRecentReplay(key))}
                onClearRecentReplays={() => setRecentReplays(clearRecentReplays())}
              />
            )}
        </div>
      </div>
    </div>
  );
}

/**
 * A play streamed live from Mania Bridge (/player/$username/live). The viewer
 * runs as a spectator: the player's clock drives play, pause and seek, so the
 * transport, speed and export controls are gone, and new frames are judged in
 * as they arrive.
 */
/** The most extra delay the live stage takes on before it jumps to where the player is. */
const LIVE_MAX_LAG_MS = 15_000;
/** After running out of data, the live stage waits for this much more than it needs before carrying on. */
const LIVE_REBUFFER_MS = 1_000;
/** The longest lead-in a live stage runs through before 0:00. */
const LIVE_MAX_LEAD_IN_MS = 10_000;

export interface ReplayLiveFeed {
  /**
   * The latest map-time reading; `localAt` is when it arrived, in
   * performance.now() time, and `resumingAt` when the game began counting
   * down to carry on after a pause (lazer), null otherwise.
   */
  clockRef: { current: { paused: boolean; localAt: number; timeline: LiveClockSegment[]; dataTime: number; ended?: boolean; resumingAt?: number | null } | null };
  /** For the pause screen: restarts of this map in a row, and the game's own accuracy (0-100). */
  pauseInfoRef: { current: { retries: number; accuracy: number | null } };
  /** Every frame of the play so far, grown in place; `framesVersion` moves when it changes. */
  framesRef: { current: ReplayFrame[] };
  /** Moves when the frames change. A ref, so new frames do not re-render the viewer. */
  framesVersionRef: { current: number };
  /**
   * The chart's notes in the columns the player actually saw, when the page
   * had to work that out itself (a stable Random play); null to keep the
   * renderer's own. `notesVersion` moves when they change.
   */
  notesRef?: { current: ManiaNote[] | null };
  notesVersionRef?: { current: number };
  /** The game's own health over the play (map time, 0 to 1), grown in place; empty when the stream has none. */
  healthRef: { current: Array<{ time: number; health: number }> };
  spectatorCount: number;
  /** How far behind the player the stage runs, in real milliseconds. */
  delayMs: number;
  /** Written by the viewer: the delay it has taken on beyond `delayMs`. */
  lagRef?: { current: number };
  /** The play ended in a fail; the stage stops where it did. */
  failed: boolean;
  /** Map time of the fail, once known (it can be before the game says the play ended); the stage stops there. */
  failTimeRef?: { current: number | null };
  /** The song the player's app is sending, for a chart with no song to fetch. */
  songUrl?: string | null;
  /** An Etterna play's own note results so far; `etternaRecordedVersion` moves when they change. */
  etternaRecordedRef?: { current: EtternaRecordedResult[] };
  etternaRecordedVersionRef?: { current: number };
}

/**
 * The viewer, re-rendered only when its props change. Live spectating hands
 * it refs for everything that moves several times a second, so a stream
 * event does not re-render the whole stage.
 */
export const MemoReplayViewer = memo(ReplayViewer);

export function ReplayViewer({
  replay,
  beatmap,
  beatmapFileContent,
  scoreInfo,
  replayMods,
  starRating = null,
  judgeAsLazer,
  sourceIsLazer,
  fallbackBeatmapsetId,
  initialTime,
  localAudioUrl,
  localBackgroundUrl,
  localAssetsAreRemote = false,
  presenceKey,
  ownerUserId,
  shareUrl,
  onClear,
  live = null,
  etterna = null,
  etternaBannerUrl = null,
  etternaFailed = false,
  children,
}: {
  replay: ServerReplay;
  beatmap: ManiaBeatmap | null;
  // Raw .osu text backing `beatmap`; source of the embedded storyboard
  // events and the WidescreenStoryboard flag.
  beatmapFileContent: string | null;
  scoreInfo: OsuScore | null;
  replayMods?: OsuMod[];
  /** Mod-adjusted star rating, for the map info overlay; null while unknown. */
  starRating?: number | null;
  /** Ruleset to judge with; differs from sourceIsLazer while the info bar's
      client what-if toggle is active. */
  judgeAsLazer: boolean;
  /** Ruleset the play was actually set on. */
  sourceIsLazer: boolean;
  fallbackBeatmapsetId?: number;
  initialTime?: number;
  // Blob object URLs extracted from a user-supplied .osz when the beatmap
  // isn't downloadable from osu! or the mirrors, or (`localAssetsAreRemote`)
  // same-origin URLs to a previous contributor's copies of the same files.
  localAudioUrl?: string | null;
  localBackgroundUrl?: string | null;
  localAssetsAreRemote?: boolean;
  /** Identity of the watched replay for the anonymous spectator counter
   *  (`score:<id>` / `upload:<id>`); null disables presence entirely. */
  presenceKey?: string | null;
  /** osu! id of the replay's player, to auto-load their published replay
   *  skin. Null while unknown (an upload whose player has not resolved). */
  ownerUserId?: number | null;
  /** Canonical link to this replay for the controls' Share button. */
  shareUrl?: string | null;
  onClear: () => void;
  live?: ReplayLiveFeed | null;
  /** An Etterna play: judged, drawn and scored by Etterna's rules at this judge, with the chart's mines. */
  etterna?: ReplayEtternaOptions | null;
  /** The song's banner for Etterna's results screen; without one it shows the background. */
  etternaBannerUrl?: string | null;
  /** The Etterna play was failed: Etterna goes from the fail to its results screen, graded F. */
  etternaFailed?: boolean;
  // Mobile-only content (the score info card) slotted between the sticky
  // stage and the settings card so it scrolls under the pinned player.
  children?: ReactNode;
}) {
  const shown = useShownNames();
  const [videoExportDraft, setVideoExportDraft] = useState<ReplayVideoExportDraft>(DEFAULT_REPLAY_VIDEO_EXPORT_DRAFT);
  // Marks belong to the replay they were set on; format choices carry over.
  useEffect(() => {
    setVideoExportDraft((draft) => (draft.startMs == null && draft.endMs == null ? draft : { ...draft, startMs: null, endMs: null }));
  }, [replay]);
  const { t, i18n } = useLingui();
  const auth = useAuth();
  const isLive = live != null;
  const etternaRef = useRef(etterna);
  etternaRef.current = etterna;
  const liveRef = useRef(live);
  liveRef.current = live;
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ReplayRendererLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [showFullscreenChrome, setShowFullscreenChrome] = useState(false);
  const [speed, setSpeed] = useState(1);
  const effectiveReplayMods = useMemo(() => scoreInfo?.mods ?? replayMods ?? [], [replayMods, scoreInfo?.mods]);
  const replayStableScrollSpeed = useMemo(
    () => resolveStableManiaReplayScrollSpeed(
      replay.stableScrollSpeedScale,
      beatmap?.stableScrollBpm ?? beatmap?.bpm ?? scoreInfo?.beatmap?.bpm,
      getScoreRate(effectiveReplayMods),
    ),
    [beatmap?.bpm, beatmap?.stableScrollBpm, effectiveReplayMods, replay.stableScrollSpeedScale, scoreInfo?.beatmap?.bpm],
  );
  // Converted stable scores carry CL in their lazer-API mod list; when the
  // what-if toggle re-judges them as lazer, CL has to go or the "lazer"
  // ruleset would still use stable windows. Genuine lazer plays with CL
  // keep it. Only the renderer's judging cares; rate, star rating, and the
  // watch beacon keep the actual mod list.
  const rendererMods = useMemo(
    () => (judgeAsLazer && !sourceIsLazer
      ? effectiveReplayMods.filter((mod) => mod.acronym?.toUpperCase() !== "CL")
      : effectiveReplayMods),
    [effectiveReplayMods, judgeAsLazer, sourceIsLazer],
  );
  // The score header's counts describe the actual play; reconciling a
  // cross-judged simulation against them would corrupt it.
  const rendererExpectedCounts = useMemo(
    () => (judgeAsLazer === sourceIsLazer ? getScoreExpectedCounts(scoreInfo, replay) : undefined),
    [judgeAsLazer, sourceIsLazer, scoreInfo, replay],
  );
  // Pins the HUD score counter's end state to the score the play actually
  // earned. Meaningless while the what-if toggle judges on the other client,
  // so the counter falls back to the raw simulation there.
  const rendererRealTotalScore = useMemo(() => {
    if (judgeAsLazer !== sourceIsLazer) return null;
    // Without an API score the .osr header total is the play's real total, and
    // it is on whichever scale that client scores by - which is the one being
    // judged, since this branch only runs when the two agree.
    const total = judgeAsLazer
      ? scoreInfo?.total_score ?? replay.header?.totalScore
      : scoreInfo?.legacy_total_score ?? scoreInfo?.score ?? replay.header?.totalScore;
    return total != null && total > 0 ? total : null;
  }, [judgeAsLazer, sourceIsLazer, scoreInfo, replay]);
  const keypressHeatmap = useMemo(() => {
    const frames = replay.frames;
    if (frames.length < 2) return [];
    const lastTime = frames[frames.length - 1].time;
    return buildKeypressHeatmap(frames, lastTime);
  }, [replay.frames]);
  const modRate = getScoreRate(effectiveReplayMods);
  const effectiveRate = speed * modRate;
  const audioPreservesPitch = !modShiftsPitchWithRate(effectiveReplayMods);
  const [scrollSpeed, setScrollSpeed] = useState(() => replayStableScrollSpeed ?? readReplayScrollSpeed());
  const [bgDim, setBgDim] = useState(readReplayBackgroundDim);
  const bgDimRef = useRef(readReplayBackgroundDim());
  const [storyboardEnabled, setStoryboardEnabled] = useState(readReplayStoryboardEnabled);
  const storyboardEnabledRef = useRef(storyboardEnabled);
  const [storyboardStatus, setStoryboardStatus] = useState<"idle" | "loading" | "active" | "unavailable" | "error">("idle");
  const storyboardRef = useRef<LoadedReplayStoryboard | null>(null);
  const storyboardAttemptedRef = useRef(false);
  const storyboardGenerationRef = useRef(0);
  const [blackPlayfield, setBlackPlayfield] = useState(readReplayBlackPlayfield);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [volume, setVolume] = useState(readReplayVolume);
  const [audioSettings, setAudioSettings] = useState<ReplayAudioSettings>(readReplayAudioSettings);
  const hitsoundPlayerRef = useRef<ReplayHitsoundPlayer | null>(null);
  const [showInputOverlay, setShowInputOverlay] = useState(readReplayInputOverlay);
  const [inputOverlayOnly, setInputOverlayOnly] = useState(readReplayInputOnly);
  const [inputOverlayKeyHistory, setInputOverlayKeyHistory] = useState(readReplayInputKeyHistory);
  const [inputOverlayColor, setInputOverlayColor] = useState(readReplayInputColor);
  const [skinSettings, setSkinSettings] = useState(readReplaySkinSettings);
  const [overlaySettings, setOverlaySettings] = useState(readReplayOverlaySettings);
  const [missThumbHand, setMissThumbHand] = useState<ReplayThumbHand>(readReplayMissThumbHand);
  const [skinSettingsOpen, setSkinSettingsOpen] = useState(false);
  const [skinSettingsLoading, setSkinSettingsLoading] = useState(false);
  const [skinSettingsLoadFailed, setSkinSettingsLoadFailed] = useState(false);
  const skinEditorRequestRef = useRef(0);
  useEffect(() => () => { skinEditorRequestRef.current += 1; }, []);
  useEffect(() => {
    if (!skinSettingsLoading) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      skinEditorRequestRef.current += 1;
      setSkinSettingsLoading(false);
    };
    document.addEventListener("keydown", cancel, true);
    return () => document.removeEventListener("keydown", cancel, true);
  }, [skinSettingsLoading]);
  // The replay player's own published skin, pulled from the community
  // catalog, and whether it is the one on the stage right now. It only ever
  // lives in memory: the viewer's saved skin settings are never overwritten.
  const [ownerSkin, setOwnerSkin] = useState<CachedOwnerReplaySkin | null>(null);
  const [ownerSkinApplied, setOwnerSkinApplied] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [rendererError, setRendererError] = useState<string | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [pendingPlay, setPendingPlay] = useState(false);
  const [timestampAutoplayBlocked, setTimestampAutoplayBlocked] = useState(false);
  // Timestamped share links begin as soon as the renderer and audio are ready.
  // This ref distinguishes that queued start from a user's ordinary play click
  // so a browser-rejected autoplay can fall back to one clear, audible start.
  const timestampAutoplayPendingRef = useRef(false);
  const [buffering, setBuffering] = useState(false);
  // Full copy of the song downloaded in the background once playback starts;
  // now fetched only as a recovery path after a sustained stream stall.
  const [audioBlobUrl, setAudioBlobUrl] = useState<string | null>(null);
  const [audioRecoveryRequested, setAudioRecoveryRequested] = useState(false);
  const [bgSrc, setBgSrc] = useState<string | null>(null);
  const locale = useLocale();
  // When the same replay is re-judged in place (the client what-if toggle
  // rebuilds the renderer), playback resumes from where it was instead of
  // resetting to the top. A different replay still starts fresh.
  const resumeAfterRebuildRef = useRef<{ replay: ServerReplay; time: number } | null>(null);
  const scrubbingRef = useRef(false);
  const scrubResumeOnReleaseRef = useRef(false);
  const fullscreenChromeTimeoutRef = useRef<number | null>(null);
  const suppressNextMobileCanvasPointerUpRef = useRef(false);
  // Refs mirror state for the renderer's external clock callback so it always
  // reads the latest values without needing to be re-registered on every
  // React re-render.
  const audioEnabledRef = useRef(true);
  const audioUrlActiveRef = useRef(false);
  const showInputOverlayRef = useRef(false);
  const inputOverlayOnlyRef = useRef(false);
  const inputOverlayKeyHistoryRef = useRef(false);
  const inputOverlayColorRef = useRef("#a855f7");
  const scrollSpeedUserOverrideRef = useRef(false);
  const scrollSpeedRef = useRef(DEFAULT_REPLAY_SCROLL_SPEED);
  const blackPlayfieldRef = useRef(false);
  const skinSettingsRef = useRef<ReplaySkinSettings>(skinSettings);
  const overlaySettingsRef = useRef<ReplayOverlaySettings>(overlaySettings);
  const missThumbHandRef = useRef<ReplayThumbHand>(missThumbHand);
  // Mirrors for the hitsound loader, which lives in a mount-once effect.
  const ownerSkinRef = useRef<CachedOwnerReplaySkin | null>(null);
  const ownerSkinAppliedRef = useRef(false);
  const ownerSkinReadyToRevealRef = useRef(false);
  const shouldResumeAudioRef = useRef(false);
  const audioBlobUrlRef = useRef<string | null>(null);
  const audioBlobFetchKeyRef = useRef<string | null>(null);
  const audioBlobAbortRef = useRef<AbortController | null>(null);
  const audioRecoveryTimeoutRef = useRef<number | null>(null);
  const audioResyncDoneRef = useRef<string | null>(null);
  const volumeRef = useRef(volume);
  const replayEndAudioFadeActiveRef = useRef(false);
  const replayEndAudioFadeFrameRef = useRef<number | null>(null);
  // Both clients keep the song playing into their results screen.
  const holdMusicForResultsRef = useRef<() => boolean>(() => false);
  const isCanvasFullscreen = isNativeFullscreen || isPseudoFullscreen;
  const replayExportJob = useReplayExportJob();
  const replayExportBusy = replayExportJob !== null
    && (ACTIVE_EXPORT_PHASES.has(replayExportJob.phase) || replayExportJob.result !== null);
  // Probed once on mount: the value decides which admission limits the
  // dialog quotes, and it cannot change while the page is open.
  const [exportCanSaveToFile] = useState(() => supportsFileSystemAccess());
  const [exportCanShareToFile] = useState(() => supportsScratchExportFile());
  const exportCanShare = useViewerIsSupporter(auth.viewer?.id);

  const cancelReplayEndAudioFade = useCallback((restoreVolume = true) => {
    replayEndAudioFadeActiveRef.current = false;
    if (replayEndAudioFadeFrameRef.current != null && typeof window !== "undefined") {
      window.cancelAnimationFrame(replayEndAudioFadeFrameRef.current);
    }
    replayEndAudioFadeFrameRef.current = null;
    if (restoreVolume && audioRef.current) {
      audioRef.current.volume = volumeRef.current;
    }
  }, []);

  const startReplayEndAudioFade = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audioEnabled || audio.ended) return false;
    if (replayEndAudioFadeActiveRef.current) return true;
    if (holdMusicForResultsRef.current()) {
      // Marked as a fade so the paused-playback sync leaves it running; the
      // audio's own end, a seek or the results' back button settles it.
      replayEndAudioFadeActiveRef.current = true;
      shouldResumeAudioRef.current = false;
      if (audio.paused && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) audio.play().catch(() => {});
      return true;
    }

    const startVolume = audio.volume;
    replayEndAudioFadeActiveRef.current = true;
    shouldResumeAudioRef.current = false;

    if (startVolume <= 0 || typeof window === "undefined") {
      cancelReplayEndAudioFade(true);
      audio.pause();
      return true;
    }

    const startedAt = performance.now();
    const step = (now: number) => {
      if (!replayEndAudioFadeActiveRef.current) return;
      const progress = Math.min(1, Math.max(0, (now - startedAt) / REPLAY_END_AUDIO_FADE_MS));
      audio.volume = startVolume * (1 - progress);

      if (progress < 1 && !audio.paused && !audio.ended) {
        replayEndAudioFadeFrameRef.current = window.requestAnimationFrame(step);
        return;
      }

      replayEndAudioFadeActiveRef.current = false;
      replayEndAudioFadeFrameRef.current = null;
      audio.pause();
      audio.volume = volumeRef.current;
    };

    if (audio.paused && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      audio.play().catch(() => {});
    }
    replayEndAudioFadeFrameRef.current = window.requestAnimationFrame(step);
    return true;
  }, [audioEnabled, cancelReplayEndAudioFade]);

  const applyScrollSpeed = useCallback((next: number, persist = false) => {
    const normalized = normalizeReplayScrollSpeed(next);
    setScrollSpeed(normalized);
    if (persist) writeReplayScrollSpeed(normalized);
  }, []);

  useEffect(() => {
    scrollSpeedUserOverrideRef.current = false;
    applyScrollSpeed(replayStableScrollSpeed ?? readReplayScrollSpeed());
  }, [applyScrollSpeed, replay, replayStableScrollSpeed]);

  // The in-memory settings for the applied community skin (full art). The
  // localStorage settings key only holds the asset-free copy, so the shared
  // refresh below must know to keep serving this one instead.
  const appliedCommunityFullRef = useRef<{ key: string; settings: ReplaySkinSettings } | null>(null);
  const hydratingAppliedRef = useRef<{
    key: string;
    promise: Promise<ReplaySkinSettings | null>;
  } | null>(null);
  const [hasInitialAppliedSkin] = useState(() => readAppliedCommunityReplaySkin() != null);
  const [appliedSkinHold, setAppliedSkinHold] = useState(hasInitialAppliedSkin);
  const [appliedSkinHydrated, setAppliedSkinHydrated] = useState(!hasInitialAppliedSkin);
  const appliedSkinHydratedRef = useRef(!hasInitialAppliedSkin);
  const releaseAppliedSkinHold = useCallback(() => setAppliedSkinHold(false), []);

  // Rebuilds the full art for a persisted community pointer (page load, or a
  // pointer another tab wrote) and swaps it in unless the pointer changed
  // while the .osk was downloading.
  const hydrateAppliedCommunitySkin = useCallback((applied: AppliedCommunityReplaySkin): Promise<ReplaySkinSettings | null> => {
    const key = appliedCommunityReplaySkinKey(applied);
    if (appliedCommunityFullRef.current?.key === key) {
      return Promise.resolve(appliedCommunityFullRef.current.settings);
    }
    if (hydratingAppliedRef.current?.key === key) return hydratingAppliedRef.current.promise;

    // This loader checks the decoded IndexedDB entry first. Only a cache miss
    // downloads and unpacks the .osk again.
    const promise = (async () => {
      const settings = await loadAppliedReplaySkinSettings();
      if (!settings) return null;
      const current = readAppliedCommunityReplaySkin();
      if (!current || appliedCommunityReplaySkinKey(current) !== key) return null;
      appliedCommunityFullRef.current = { key, settings };
      setSkinSettings(settings);
      return settings;
    })().catch(() => null);

    hydratingAppliedRef.current = { key, promise };
    void promise.then(() => {
      if (hydratingAppliedRef.current?.promise === promise) hydratingAppliedRef.current = null;
    });
    return promise;
  }, []);

  const openSkinEditor = useCallback(() => {
    const requestId = ++skinEditorRequestRef.current;
    setSkinSettingsLoading(true);
    setSkinSettingsLoadFailed(false);
    const applied = readAppliedCommunityReplaySkin();
    void Promise.all([
      loadReplaySkinSettingsModal(),
      applied ? hydrateAppliedCommunitySkin(applied) : Promise.resolve(null),
    ]).then(() => {
      if (requestId !== skinEditorRequestRef.current) return;
      const current = readAppliedCommunityReplaySkin();
      if ((current ? appliedCommunityReplaySkinKey(current) : null) !== (applied ? appliedCommunityReplaySkinKey(applied) : null)) return;
      // A deleted or unavailable catalog skin must not lock the viewer out
      // of the editor they need to replace it. Keep the saved colors/layout
      // when hydration fails; the modal can still select another preset.
      setSkinSettingsOpen(true);
    }).catch(() => {
      if (requestId === skinEditorRequestRef.current) setSkinSettingsLoadFailed(true);
    }).finally(() => {
      if (requestId === skinEditorRequestRef.current) setSkinSettingsLoading(false);
    });
  }, [hydrateAppliedCommunitySkin]);

  useEffect(() => {
    const applied = readAppliedCommunityReplaySkin();
    if (!applied) {
      setAppliedSkinHydrated(true);
      return;
    }
    let cancelled = false;
    void hydrateAppliedCommunitySkin(applied).then(() => {
      if (!cancelled) setAppliedSkinHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hydrateAppliedCommunitySkin]);

  useEffect(() => {
    if (!appliedSkinHold) return;
    const timeout = window.setTimeout(releaseAppliedSkinHold, APPLIED_SKIN_HOLD_MAX_MS);
    return () => window.clearTimeout(timeout);
  }, [appliedSkinHold, releaseAppliedSkinHold]);

  const applySkinSettings = useCallback((next: ReplaySkinSettings, community?: AppliedCommunitySkinDraft | null) => {
    const normalized = normalizeReplaySkinSettings(next);
    skinSettingsRef.current = normalized;
    setSkinSettings(normalized);
    rendererRef.current?.setSkinSettings(normalized);
    if (community) {
      // Community-skin settings embed multi-MB data URLs which blow the
      // localStorage quota (and a failed write used to silently revert the
      // apply on the next focus re-read). Persist the asset-free copy plus
      // the dehydrated pointer; the full settings stay in memory here.
      const applied = writeAppliedCommunityReplaySkin({ skin: community.skin, payload: community.payload });
      appliedCommunityFullRef.current = applied
        ? { key: appliedCommunityReplaySkinKey(applied), settings: normalized }
        : null;
      writeReplaySkinSettings(community.assetFree);
    } else {
      appliedCommunityFullRef.current = null;
      writeAppliedCommunityReplaySkin(null);
      writeReplaySkinSettings(normalized);
    }
    // Saving own settings means "show me MY skin": the player's skin steps
    // aside (the controls toggle brings it back).
    setOwnerSkinApplied(false);
  }, []);

  const applyOverlaySettings = useCallback((next: ReplayOverlaySettings) => {
    const normalized = normalizeReplayOverlaySettings(next);
    overlaySettingsRef.current = normalized;
    setOverlaySettings(normalized);
    rendererRef.current?.setOverlaySettings(normalized);
    writeReplayOverlaySettings(normalized);
  }, []);

  const applyMissThumbHand = useCallback((hand: ReplayThumbHand) => {
    missThumbHandRef.current = hand;
    setMissThumbHand(hand);
    rendererRef.current?.setMissThumbHand?.(hand);
    writeReplayMissThumbHand(hand);
  }, []);

  // Watch with the player's skin: if the replay's player published one on the
  // skins page (and the viewer has not opted out in settings), fetch the
  // pointer, pull the .osk from the catalog and rebuild their settings in
  // memory. Failures of any kind just leave the viewer's own skin on.
  // The settings drawer sits on top of the running replay, so the preference
  // has to be state here rather than a read at fetch time: flipping it mid
  // replay used to need a refresh to show.
  const [ownerSkinPreferred, setOwnerSkinPreferred] = useState(true);
  useEffect(() => {
    const sync = () => setOwnerSkinPreferred(readReplayOwnerSkinEnabled());
    sync();
    window.addEventListener(REPLAY_OWNER_SKIN_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(REPLAY_OWNER_SKIN_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // Holds the stage's first paint while that skin is on its way, so the viewer
  // never sees their own skin for a beat before it swaps. Only when the
  // player's id is known at mount (an upload has none, and a skin arriving
  // late must not blank a stage that is already up), and only ever released:
  // the cap below means a slow or missing skin costs a moment, not the replay.
  const [ownerSkinHold, setOwnerSkinHold] = useState(() => ownerUserId != null);
  const releaseOwnerSkinHold = useCallback(() => setOwnerSkinHold(false), []);
  useEffect(() => {
    if (!ownerSkinHold) return;
    const timeout = window.setTimeout(releaseOwnerSkinHold, OWNER_SKIN_HOLD_MAX_MS);
    return () => window.clearTimeout(timeout);
  }, [ownerSkinHold, releaseOwnerSkinHold]);

  useEffect(() => {
    setOwnerSkin(null);
    setOwnerSkinApplied(false);
    ownerSkinReadyToRevealRef.current = false;
    if (!ownerUserId || !ownerSkinPreferred) {
      releaseOwnerSkinHold();
      return;
    }
    let cancelled = false;
    void fetchUserReplaySkin(ownerUserId)
      .then((record) => (cancelled || !record ? null : loadOwnerReplaySkinCached(record, undefined, replay.keyCount)))
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          releaseOwnerSkinHold();
          return;
        }
        setOwnerSkin(loaded);
        setOwnerSkinApplied(true);
      })
      .catch(() => {
        if (!cancelled) releaseOwnerSkinHold();
      });
    return () => {
      cancelled = true;
    };
  }, [ownerUserId, ownerSkinPreferred, releaseOwnerSkinHold, replay.keyCount]);

  // What the stage actually renders: the player's skin while applied, the
  // viewer's own settings otherwise. The settings modal always edits the
  // viewer's own copy.
  const activeSkinSettings = ownerSkinApplied && ownerSkin ? ownerSkin.settings : skinSettings;
  // A ready player skin makes the viewer's own pending hydration irrelevant;
  // if the player skin is toggled off early, the viewer hold takes over again.
  const skinStageHold = ownerSkinHold || (appliedSkinHold && !ownerSkinApplied);

  // Right-click overlay menu on the stage: on an overlay it offers removal,
  // on a bare spot it lists the hidden overlays to add back. Coordinates are
  // stage-relative so the menu tracks the canvas, not the viewport.
  const [overlayMenu, setOverlayMenu] = useState<{ x: number; y: number; targetId: ReplayOverlayId | null; stageArtIds: ReplayOverlayId[] } | null>(null);
  const overlayMenuRef = useRef<HTMLDivElement | null>(null);
  const handleCanvasContextMenu = useCallback((event: ReactMouseEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    if (!renderer?.canEditOverlays?.() || !renderer.getOverlayIdAtClientPoint) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setOverlayMenu({
      // The cursor point; the layout effect below fits the menu to the stage
      // once its real size is known.
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      targetId: renderer.getOverlayIdAtClientPoint(event.clientX, event.clientY),
      // Which stage art the applied skin actually draws is only known to the
      // renderer, and only once it has drawn a frame.
      stageArtIds: renderer.listStageArtOverlayIds?.() ?? [],
    });
  }, []);
  // Opens down-right of the cursor like a native menu, flipping up or left
  // where the stage runs out, and scrolls if the stage is shorter than it.
  const [overlayMenuPosition, setOverlayMenuPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const menu = overlayMenuRef.current;
    const stage = menu?.offsetParent as HTMLElement | null | undefined;
    if (!overlayMenu || !menu || !stage) {
      setOverlayMenuPosition(null);
      return;
    }
    const margin = 8;
    const width = menu.offsetWidth;
    const height = Math.min(menu.scrollHeight, stage.clientHeight - margin * 2);
    const fit = (point: number, size: number, room: number) => {
      if (point + size <= room - margin) return point;
      if (point - size >= margin) return point - size;
      return Math.max(margin, room - margin - size);
    };
    setOverlayMenuPosition({ left: fit(overlayMenu.x, width, stage.clientWidth), top: fit(overlayMenu.y, height, stage.clientHeight) });
  }, [overlayMenu]);
  useEffect(() => {
    if (!overlayMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && overlayMenuRef.current?.contains(target)) return;
      setOverlayMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOverlayMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [overlayMenu]);
  const setOverlayEnabledFromMenu = useCallback((id: ReplayOverlayId, enabled: boolean) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, [id]: { ...current[id], enabled } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setHandAccuracyStyleFromMenu = useCallback((style: ReplayHandAccuracyStyle) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, handAccuracy: { ...current.handAccuracy, style } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setMissStyleFromMenu = useCallback((style: ReplayMissStyle) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, misses: { ...current.misses, style } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setColumnStatStyleFromMenu = useCallback((style: ReplayColumnStatStyle) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, columnStats: { ...current.columnStats, style } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setColumnStatMetricFromMenu = useCallback((metric: ReplayColumnStatMetric) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, columnStats: { ...current.columnStats, metric } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setHitErrorStyleFromMenu = useCallback((style: ReplayHitErrorStyle) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, hitError: { ...current.hitError, style } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const setJudgementLayoutFromMenu = useCallback((style: ReplayJudgementLayout) => {
    const current = overlaySettingsRef.current;
    applyOverlaySettings({ ...current, judgements: { ...current.judgements, style } });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  const toggleOverlayOptionFromMenu = useCallback((id: "keypresses" | "columnStats", option: "splitHands" | "vertical") => {
    const current = overlaySettingsRef.current;
    const on = current[id][option] !== true;
    applyOverlaySettings({
      ...current,
      [id]: { ...current[id], [option]: on },
      // Splitting always brings the right hand up, even one removed earlier.
      ...(option === "splitHands" && on ? { keypressesRight: { ...current.keypressesRight, enabled: true } } : {}),
    });
    setOverlayMenu(null);
  }, [applyOverlaySettings]);
  // The right-hand keypress strip exists only while Keypresses is split.
  const hiddenOverlayIds = overlayMenu && !overlayMenu.targetId
    ? REPLAY_OVERLAY_IDS.filter((id) => !overlaySettings[id]?.enabled
      && (!isReplayStageArtOverlay(id) || overlayMenu.stageArtIds.includes(id))
      && (id !== "keypressesRight" || (overlaySettings.keypresses?.enabled && overlaySettings.keypresses.splitHands === true)))
    : [];
  // Reads as "Remove misses" mid-sentence, so the label is lowercased before
  // it goes into the message.
  const overlayMenuTargetLabel = overlayMenu?.targetId
    ? i18n._(REPLAY_OVERLAY_LABELS[overlayMenu.targetId]).toLowerCase()
    : "";
  const handAccuracyStyle = normalizeReplayHandAccuracyStyle(overlaySettings.handAccuracy?.style);
  const missStyle = normalizeReplayMissStyle(overlaySettings.misses?.style);
  const columnStatStyle = normalizeReplayColumnStatStyle(overlaySettings.columnStats?.style);
  const columnStatMetric = normalizeReplayColumnStatMetric(overlaySettings.columnStats?.metric);
  const hitErrorStyle = normalizeReplayHitErrorStyle(overlaySettings.hitError?.style);
  const judgementLayout = normalizeReplayJudgementLayout(overlaySettings.judgements?.style);
  // Only odd keymodes have a lane a thumb covers, so only they can move it
  // between the two hand-stat columns.
  const thumbLaneAvailable = replay.keyCount % 2 === 1;

  useEffect(() => {
    const refreshSharedReplaySettings = (event?: Event) => {
      if (replayStableScrollSpeed == null || scrollSpeedUserOverrideRef.current) {
        applyScrollSpeed(readReplayScrollSpeed());
      }
      // The change event carries the dispatcher's full in-memory settings
      // (same tab, so always the latest write); cross-tab "storage" and focus
      // land here without one.
      const detail = event instanceof CustomEvent && event.type === REPLAY_SKIN_SETTINGS_CHANGE_EVENT && event.detail
        ? normalizeReplaySkinSettings(event.detail)
        : null;
      // The stored settings are asset-free while a community skin is applied;
      // re-reading them verbatim would strip the art off the stage. Serve the
      // in-memory full copy while the pointer matches, and rebuild it in the
      // background when another tab applied a different one.
      const applied = readAppliedCommunityReplaySkin();
      const cachedFull = appliedCommunityFullRef.current;
      if (applied && cachedFull && cachedFull.key === appliedCommunityReplaySkinKey(applied)) {
        setSkinSettings(cachedFull.settings);
      } else if (detail && replaySkinSettingsEmbedAssets(detail)) {
        // Art straight off the event: fresher than anything stored, and the
        // only copy at all when the write overflowed the quota.
        setSkinSettings(detail);
      } else if (applied) {
        // Keep the current full skin on screen until the replacement is ready;
        // dropping to the stored asset-free copy would flash the built-in bars.
        void hydrateAppliedCommunitySkin(applied);
      } else {
        setSkinSettings(detail ?? readReplaySkinSettings());
      }
      setOverlaySettings(readReplayOverlaySettings());
      setMissThumbHand(readReplayMissThumbHand());
    };
    window.addEventListener("storage", refreshSharedReplaySettings);
    window.addEventListener(REPLAY_SCROLL_SPEED_CHANGE_EVENT, refreshSharedReplaySettings);
    window.addEventListener(REPLAY_SKIN_SETTINGS_CHANGE_EVENT, refreshSharedReplaySettings);
    window.addEventListener(REPLAY_OVERLAY_SETTINGS_CHANGE_EVENT, refreshSharedReplaySettings);
    window.addEventListener(REPLAY_MISS_THUMB_HAND_CHANGE_EVENT, refreshSharedReplaySettings);
    window.addEventListener("focus", refreshSharedReplaySettings);
    return () => {
      window.removeEventListener("storage", refreshSharedReplaySettings);
      window.removeEventListener(REPLAY_SCROLL_SPEED_CHANGE_EVENT, refreshSharedReplaySettings);
      window.removeEventListener(REPLAY_SKIN_SETTINGS_CHANGE_EVENT, refreshSharedReplaySettings);
      window.removeEventListener(REPLAY_OVERLAY_SETTINGS_CHANGE_EVENT, refreshSharedReplaySettings);
      window.removeEventListener(REPLAY_MISS_THUMB_HAND_CHANGE_EVENT, refreshSharedReplaySettings);
      window.removeEventListener("focus", refreshSharedReplaySettings);
    };
  }, [applyScrollSpeed, replayStableScrollSpeed, hydrateAppliedCommunitySkin]);

  const resizeReplayRenderer = useCallback(() => {
    requestAnimationFrame(() => rendererRef.current?.resize());
    window.setTimeout(() => rendererRef.current?.resize(), 180);
  }, []);

  const clearFullscreenChromeTimeout = useCallback(() => {
    if (fullscreenChromeTimeoutRef.current == null) return;
    window.clearTimeout(fullscreenChromeTimeoutRef.current);
    fullscreenChromeTimeoutRef.current = null;
  }, []);

  const showFullscreenChromeTemporarily = useCallback((autoHide = true, durationMs = FULLSCREEN_POINTER_CHROME_HIDE_MS) => {
    setShowFullscreenChrome(true);
    clearFullscreenChromeTimeout();
    if (!autoHide) return;
    fullscreenChromeTimeoutRef.current = window.setTimeout(() => {
      fullscreenChromeTimeoutRef.current = null;
      if (!scrubbingRef.current) setShowFullscreenChrome(false);
    }, durationMs);
  }, [clearFullscreenChromeTimeout]);

  const toggleReplayFullscreen = () => {
    void (async () => {
      const container = canvasContainerRef.current;
      if (!container) return;

      if (isCanvasFullscreen) {
        setIsPseudoFullscreen(false);
        if (isNativeFullscreen || getNativeFullscreenElement() === container) {
          await exitNativeFullscreen().catch(() => {});
        }
        return;
      }

      setIsPseudoFullscreen(true);
      resizeReplayRenderer();

      try {
        const entered = await requestNativeFullscreen(container);
        if (!entered) resizeReplayRenderer();
      } catch {
        setIsPseudoFullscreen(true);
      }
    })();
  };

  // Concurrent-watcher count for this replay, osu! spectator-list style.
  // Connecting registers this viewer, so the count includes them. Admins
  // observe without counting: their own site visits never trigger or inflate
  // the spectator number.
  const presenceObserveOnly = auth?.isAdmin === true;
  // Everyone watches anonymously unless they turned "show my name under
  // spectators" on in settings. The drawer sits over the running replay, so
  // this is state rather than a read at connect time: flipping it reconnects
  // the stream and the room sees the change without a refresh. null means the
  // preference has not been read yet (localStorage is empty during SSR).
  const [spectatorNameShown, setSpectatorNameShown] = useState<boolean | null>(null);
  useEffect(() => {
    const sync = () => setSpectatorNameShown(readReplaySpectatorNameShown());
    sync();
    window.addEventListener(REPLAY_SPECTATOR_NAME_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(REPLAY_SPECTATOR_NAME_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  // The name reaches the backend as a signed ticket, never as a bare query
  // param: EventSource cannot carry a header, and an unsigned name would be
  // whoever the URL claimed to be. The stream waits for this to settle (null
  // while it is in flight), so an opted-in viewer joins the room once, named,
  // instead of joining anonymously and immediately rejoining.
  const viewerId = auth?.viewer?.id ?? null;
  const [spectatorIdentity, setSpectatorIdentity] = useState<{ ticket: ReplaySpectatorTicket | null } | null>(null);
  useEffect(() => {
    if (spectatorNameShown === null) return;
    if (!spectatorNameShown || viewerId == null) {
      setSpectatorIdentity({ ticket: null });
      return;
    }
    let cancelled = false;
    setSpectatorIdentity(null);
    void getReplaySpectatorTicket()
      .then((ticket) => {
        if (!cancelled) setSpectatorIdentity({ ticket });
      })
      .catch(() => {
        // No ticket: this viewer just stays part of the count.
        if (!cancelled) setSpectatorIdentity({ ticket: null });
      });
    return () => {
      cancelled = true;
    };
  }, [spectatorNameShown, viewerId]);

  const [spectatorCount, setSpectatorCount] = useState<number | null>(null);
  const [spectatorNames, setSpectatorNames] = useState<string[]>([]);
  useEffect(() => {
    if (!presenceKey || !spectatorIdentity) {
      setSpectatorCount(null);
      setSpectatorNames([]);
      return;
    }
    const source = openReplayPresenceEventSource(presenceKey, {
      observe: presenceObserveOnly,
      identity: spectatorIdentity.ticket,
    });
    if (!source) return;
    const onCount = (event: MessageEvent) => {
      try {
        const parsed = JSON.parse(event.data as string) as { count?: unknown; names?: unknown };
        if (typeof parsed.count === "number") setSpectatorCount(parsed.count);
        setSpectatorNames(
          Array.isArray(parsed.names) ? parsed.names.filter((name): name is string => typeof name === "string") : [],
        );
      } catch {
        // Malformed payload: keep the previous count.
      }
    };
    source.addEventListener("count", onCount as EventListener);
    return () => {
      source.close();
      setSpectatorCount(null);
      setSpectatorNames([]);
    };
  }, [presenceKey, presenceObserveOnly, spectatorIdentity]);
  // A live stream counts its own room's viewers instead of the replay's.
  const liveSpectatorCount = live?.spectatorCount ?? null;
  useEffect(() => {
    if (liveSpectatorCount != null) setSpectatorCount(liveSpectatorCount);
  }, [liveSpectatorCount]);
  const spectatorCountRef = useRef(0);
  const spectatorNamesRef = useRef<string[]>([]);
  useEffect(() => {
    spectatorCountRef.current = spectatorCount ?? 0;
    rendererRef.current?.setSpectatorCount?.(spectatorCount ?? 0);
  }, [spectatorCount]);
  useEffect(() => {
    spectatorNamesRef.current = spectatorNames;
    rendererRef.current?.setSpectatorNames?.(spectatorNames);
  }, [spectatorNames]);

  // Ingame leaderboard: the map's global top plays for the score's beatmap.
  // The renderer inserts the watched player's live simulated score among
  // them, so overtakes happen at the moments they were earned.
  // Tab toggles the scoreboard, like ingame. The choice persists, and while
  // the board is off the map's board is not fetched. The rows are the map's
  // Mania Tracker board, never osu!'s leaderboard.
  const [leaderboardVisible, setLeaderboardVisible] = useState(readReplayLeaderboardVisible);
  const leaderboardVisibleRef = useRef(leaderboardVisible);
  const [leaderboardBoard, setLeaderboardBoard] = useState<LiveMapScoresSnapshot | null>(null);
  useEffect(() => {
    const beatmapId = scoreInfo?.beatmap?.id;
    if (!beatmapId || beatmapId <= 0 || !leaderboardVisible) {
      setLeaderboardBoard(null);
      return;
    }
    let cancelled = false;
    fetchLiveMapScores(beatmapId)
      .then((board) => {
        if (!cancelled) setLeaderboardBoard(board);
      })
      .catch(() => {
        if (!cancelled) setLeaderboardBoard(null);
      });
    return () => {
      cancelled = true;
    };
  }, [scoreInfo?.beatmap?.id, leaderboardVisible]);
  // Rebuilt only when the watched play's identity changes, as new rows reset the stage's scoreboard.
  const watchedId = scoreInfo?.id;
  const watchedLegacyId = scoreInfo?.legacy_score_id;
  const watchedUserId = scoreInfo?.user_id ?? scoreInfo?.user?.id;
  const watchedMapStatus = scoreInfo?.beatmap?.status;
  const watchedBoardScore = useMemo<WatchedBoardPlay>(
    () => ({ id: watchedId, legacyId: watchedLegacyId, userId: watchedUserId, status: watchedMapStatus }),
    [watchedId, watchedLegacyId, watchedUserId, watchedMapStatus],
  );
  const leaderboardScores = useMemo(
    () => (leaderboardBoard ? replayBoardScores(leaderboardBoard.entries, watchedBoardScore) : null),
    [leaderboardBoard, watchedBoardScore],
  );

  // The names the rows show, joined: the rows are rebuilt (which resets the
  // stage's leaderboard) only when a name really changed, not each time the
  // name map is read again.
  const leaderboardNamesKey = (leaderboardScores ?? [])
    .map((score) => (score.user ? shown(score.user.id, score.user.username) : "player"))
    .join("\n");
  const rendererLeaderboard = useMemo(() => {
    if (!leaderboardScores) return [];
    const names = leaderboardNamesKey.split("\n");
    return leaderboardScores
      // Stable keeps original ranks after excluding the watched play. Lazer
      // retains all existing plays and inserts its tracked row into the ranks.
      .map((score, index) => ({ score, rank: index + 1, name: names[index] ?? "player" }))
      .filter(({ score }) => judgeAsLazer || score.id !== scoreInfo?.id)
      .map(({ score, rank, name }) => ({
        name,
        score: (judgeAsLazer ? score.total_score : score.legacy_total_score ?? score.score) ?? score.score,
        combo: score.max_combo ?? 0,
        rank,
        ...(judgeAsLazer ? {
          accuracy: score.accuracy,
          avatarUrl: avatarImageSrc(score.user?.avatar_url, score.user?.id, { proxy: true }),
        } : {}),
      }));
  }, [leaderboardScores, scoreInfo?.id, judgeAsLazer, leaderboardNamesKey]);
  // The name the player shows: the stage, the results screen and an export all read this one.
  const leaderboardPlayerName = scoreInfo?.user ? shown(scoreInfo.user.id, scoreInfo.user.username) : replay.header.playerName ?? "player";
  const leaderboardOptions = useMemo(() => ({
    playerAvatarUrl: judgeAsLazer ? avatarImageSrc(scoreInfo?.user?.avatar_url, scoreInfo?.user?.id, { proxy: true }) : undefined,
    isPartial: leaderboardBoard != null && leaderboardBoard.total > leaderboardBoard.entries.length,
  }), [judgeAsLazer, scoreInfo?.user?.avatar_url, scoreInfo?.user?.id, leaderboardBoard]);
  const rendererLeaderboardRef = useRef(rendererLeaderboard);
  const leaderboardPlayerNameRef = useRef(leaderboardPlayerName);
  const leaderboardOptionsRef = useRef(leaderboardOptions);
  useEffect(() => {
    rendererLeaderboardRef.current = rendererLeaderboard;
    leaderboardPlayerNameRef.current = leaderboardPlayerName;
    leaderboardOptionsRef.current = leaderboardOptions;
    rendererRef.current?.setLeaderboard?.(rendererLeaderboard, leaderboardPlayerName, leaderboardOptions);
  }, [rendererLeaderboard, leaderboardPlayerName, leaderboardOptions]);

  // The player info overlay's rank and pp come from the stored profile, asked
  // for only while that overlay is on.
  const playerInfoEnabled = overlaySettings.playerInfo.enabled;
  const playerStatsUserId = scoreInfo?.user?.id ?? ownerUserId ?? null;
  const playerStatsKey = playerStatsUserId != null ? String(playerStatsUserId) : leaderboardPlayerName;
  const [playerSummary, setPlayerSummary] = useState<{ key: string; summary: LivePlayerSummary | null } | null>(null);
  const playerSummaryKey = playerSummary?.key;
  useEffect(() => {
    if (!playerInfoEnabled || !playerStatsKey || playerSummaryKey === playerStatsKey) return;
    let cancelled = false;
    fetchLivePlayerSummaryDirect(playerStatsKey, playerStatsUserId != null ? { lookup: "id" } : {})
      .then((summary) => {
        if (!cancelled) setPlayerSummary({ key: playerStatsKey, summary });
      })
      .catch(() => {
        if (!cancelled) setPlayerSummary({ key: playerStatsKey, summary: null });
      });
    return () => {
      cancelled = true;
    };
  }, [playerInfoEnabled, playerStatsKey, playerStatsUserId, playerSummaryKey]);


  // Shift+Tab keeps normal focus navigation, and typing fields are left alone.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      event.preventDefault();
      setLeaderboardVisible((visible) => !visible);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => {
    leaderboardVisibleRef.current = leaderboardVisible;
    rendererRef.current?.setLeaderboardVisible?.(leaderboardVisible);
    writeReplayLeaderboardVisible(leaderboardVisible);
  }, [leaderboardVisible]);

  // The Visual Settings drawer on the non-fullscreen stage: hidden until the
  // pointer nears the bottom edge (playing or paused, like the client), pinned
  // while hovered, retracted shortly after the pointer moves away.
  const [inlineChromeVisible, setInlineChromeVisible] = useState(false);
  const inlineChromeTimeoutRef = useRef<number | null>(null);
  const inlineChromeHoverRef = useRef(false);
  const clearInlineChromeTimeout = useCallback(() => {
    if (inlineChromeTimeoutRef.current == null) return;
    window.clearTimeout(inlineChromeTimeoutRef.current);
    inlineChromeTimeoutRef.current = null;
  }, []);
  const revealInlineChrome = useCallback(() => {
    clearInlineChromeTimeout();
    setInlineChromeVisible(true);
  }, [clearInlineChromeTimeout]);
  // Armed once when the pointer leaves the reveal zone; later moves outside
  // the zone must not keep pushing the retract back.
  const scheduleInlineChromeHide = useCallback(() => {
    if (inlineChromeTimeoutRef.current != null) return;
    inlineChromeTimeoutRef.current = window.setTimeout(() => {
      inlineChromeTimeoutRef.current = null;
      // Selecting menu text blurs its button without leaving the drawer.
      // Focus loss must not hide the controls under a hovering pointer.
      if (scrubbingRef.current || inlineChromeHoverRef.current) return;
      setInlineChromeVisible(false);
    }, INLINE_POINTER_CHROME_HIDE_MS);
  }, []);

  useEffect(() => () => clearInlineChromeTimeout(), [clearInlineChromeTimeout]);

  // Skip-intro: visible during a long lead-in like the clients' skip arrows;
  // clicking jumps to shortly before the first note. Note times are game
  // time, same clock the renderer reports.
  const firstNoteTimeMs = useMemo(() => {
    const notes = beatmap?.notes;
    if (!notes?.length) return null;
    let min = Infinity;
    for (const note of notes) min = Math.min(min, note.time);
    return Number.isFinite(min) ? min : null;
  }, [beatmap?.notes]);
  const [showSkipIntro, setShowSkipIntro] = useState(false);
  useEffect(() => {
    if (isLive || firstNoteTimeMs == null || firstNoteTimeMs < 6000) {
      setShowSkipIntro(false);
      return;
    }
    const update = () => {
      const time = rendererRef.current?.time ?? 0;
      setShowSkipIntro(time < firstNoteTimeMs - 4000);
    };
    update();
    const id = setInterval(update, 400);
    return () => clearInterval(id);
  }, [firstNoteTimeMs, isLive]);

  // Space skips the lead-in like ingame. The action lives in a ref because
  // the seek helper is defined further down the component.
  const skipIntroActionRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!showSkipIntro) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.tagName === "BUTTON" || target.isContentEditable)) return;
      event.preventDefault();
      skipIntroActionRef.current?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSkipIntro]);

  // The cursor hides over the stage only after sitting idle mid-playback,
  // video-player style; any movement brings it straight back.
  const [stageCursorIdle, setStageCursorIdle] = useState(false);
  const cursorIdleTimeoutRef = useRef<number | null>(null);
  const clearCursorIdleTimeout = useCallback(() => {
    if (cursorIdleTimeoutRef.current == null) return;
    window.clearTimeout(cursorIdleTimeoutRef.current);
    cursorIdleTimeoutRef.current = null;
  }, []);
  const markCursorActive = useCallback((rearm: boolean) => {
    setStageCursorIdle(false);
    clearCursorIdleTimeout();
    if (!rearm) return;
    cursorIdleTimeoutRef.current = window.setTimeout(() => {
      cursorIdleTimeoutRef.current = null;
      setStageCursorIdle(true);
    }, 2000);
  }, [clearCursorIdleTimeout]);

  useEffect(() => {
    if (!isPlaying) markCursorActive(false);
  }, [isPlaying, markCursorActive]);

  useEffect(() => () => clearCursorIdleTimeout(), [clearCursorIdleTimeout]);

  const handleReplayCanvasPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    markCursorActive(isPlaying);
    // An overlay parked near the bottom edge sits inside the reveal zone, so
    // both reaching for it and dragging it would summon the chrome right over
    // it. Overlay work wins: the chrome stays down (and retracts if it is
    // already up) while the pointer is on an overlay or descending toward one
    // the chrome would bury.
    const chromeBand = isCanvasFullscreen ? FULLSCREEN_CHROME_REVEAL_PX : INLINE_CHROME_REVEAL_PX;
    const overlayEdit = rendererRef.current?.isOverlayEditPoint?.(event.clientX, event.clientY, chromeBand) ?? false;
    if (!isCanvasFullscreen) {
      // Only bottom proximity summons the drawer, playing or paused; moving
      // over the playfield keeps the stage clean like ingame. Hovering the
      // drawer itself pins it open (its own enter handler owns that state).
      if (inlineChromeHoverRef.current) return;
      if (overlayEdit) {
        scheduleInlineChromeHide();
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const bottomDistance = rect.bottom - event.clientY;
      if (bottomDistance <= INLINE_CHROME_REVEAL_PX) revealInlineChrome();
      else scheduleInlineChromeHide();
      return;
    }
    if (overlayEdit) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const bottomDistance = rect.bottom - event.clientY;
    if (bottomDistance <= FULLSCREEN_CHROME_REVEAL_PX || showFullscreenChrome) {
      showFullscreenChromeTemporarily();
    }
  }, [isCanvasFullscreen, isPlaying, markCursorActive, revealInlineChrome, scheduleInlineChromeHide, showFullscreenChrome, showFullscreenChromeTemporarily]);

  const handleReplayCanvasPointerDown = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    canvasPressRef.current = event.pointerType === "mouse" && event.button === 0
      ? { x: event.clientX, y: event.clientY }
      : null;
    if (!isMobileReplayPointer(event)) return;
    if (!isCanvasFullscreen) {
      // A tap on the drawer pins it (touch never hovers); a tap on the stage
      // releases it, or summons it when the tap lands in the bottom band.
      inlineChromeHoverRef.current = false;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.bottom - event.clientY <= INLINE_CHROME_REVEAL_PX) revealInlineChrome();
      else scheduleInlineChromeHide();
    }
    if (isCanvasFullscreen && showFullscreenChrome) {
      suppressNextMobileCanvasPointerUpRef.current = true;
      clearFullscreenChromeTimeout();
      setShowFullscreenChrome(false);
      return;
    }
    suppressNextMobileCanvasPointerUpRef.current = false;
    showFullscreenChromeTemporarily(
      true,
      isCanvasFullscreen ? FULLSCREEN_TAP_CHROME_HIDE_MS : MOBILE_FULLSCREEN_BUTTON_HIDE_MS,
    );
  }, [clearFullscreenChromeTimeout, isCanvasFullscreen, revealInlineChrome, scheduleInlineChromeHide, showFullscreenChrome, showFullscreenChromeTemporarily]);

  const handleReplayCanvasPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isCanvasFullscreen || !isMobileReplayPointer(event)) return;
    if (suppressNextMobileCanvasPointerUpRef.current) {
      suppressNextMobileCanvasPointerUpRef.current = false;
      return;
    }
    showFullscreenChromeTemporarily(true, FULLSCREEN_TAP_CHROME_HIDE_MS);
  }, [isCanvasFullscreen, showFullscreenChromeTemporarily]);

  // Clicking the bare playfield toggles playback, video-player style. Pointer
  // events, not click: the renderer's pointerdown handlers preventDefault for
  // overlay drags and the selection marquee, which suppresses derived mouse
  // click events entirely. The press position is remembered so a drag that
  // ends over the lanes doesn't register as a click.
  const canvasPressRef = useRef<{ x: number; y: number } | null>(null);
  const togglePlayRef = useRef<(() => void) | null>(null);
  // Pausing via the playfield brings up the osu!-style pause screen; any
  // resume (from anywhere) tears it down.
  const [pauseMenuVisible, setPauseMenuVisible] = useState(false);
  useEffect(() => {
    if (isPlaying) setPauseMenuVisible(false);
  }, [isPlaying]);
  // Esc works like ingame: pause + pause screen while playing, resume while
  // the pause screen is up. It stays quiet when something else owns the key
  // (typing fields, the settings modal, or pseudo-fullscreen's exit).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isPseudoFullscreen || skinSettingsOpen || isLive) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (rendererRef.current?.isPlaying) {
        togglePlayRef.current?.();
        setPauseMenuVisible(true);
      } else if (pauseMenuVisible) {
        setPauseMenuVisible(false);
        togglePlayRef.current?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPseudoFullscreen, skinSettingsOpen, pauseMenuVisible, isLive]);
  const handleCanvasTogglePointerUp = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const press = canvasPressRef.current;
    canvasPressRef.current = null;
    if (!press || event.pointerType !== "mouse" || event.button !== 0) return;
    if (Math.abs(event.clientX - press.x) > 4 || Math.abs(event.clientY - press.y) > 4) return;
    if (!rendererRef.current?.isPlayfieldClickPoint?.(event.clientX, event.clientY)) return;
    if (liveRef.current) return;
    const wasPlaying = rendererRef.current?.isPlaying === true;
    togglePlayRef.current?.();
    if (wasPlaying) setPauseMenuVisible(true);
  }, []);

  const handleReplayCanvasPointerLeave = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current || isMobileReplayPointer(event)) return;
    if (!isCanvasFullscreen) {
      if (isPlaying) {
        clearInlineChromeTimeout();
        setInlineChromeVisible(false);
      }
      return;
    }
    clearFullscreenChromeTimeout();
    setShowFullscreenChrome(false);
  }, [clearFullscreenChromeTimeout, clearInlineChromeTimeout, isCanvasFullscreen, isPlaying]);

  // Build full audio URL from the server archive extractor using beatmapset ID + audio filename from .osu.
  const effectiveBeatmapsetId = scoreInfo?.beatmapset?.id ?? fallbackBeatmapsetId;
  // The remote URL is kept separate because server-side video export muxes
  // audio on the backend, which can't read a local blob: URL.
  const remoteAudioUrl = live?.songUrl
    ? live.songUrl
    : localAssetsAreRemote && localAudioUrl
    ? localAudioUrl
    : effectiveBeatmapsetId && beatmap?.audioFilename
      ? getBeatmapAudioUrl(effectiveBeatmapsetId, beatmap.audioFilename)
      : null;
  const audioUrl = localAudioUrl ?? remoteAudioUrl;
  const canRecoverRemoteAudio = remoteAudioUrl != null && audioUrl === remoteAudioUrl;
  // What the <audio> element actually plays: the local blob once downloaded,
  // the streaming URL until then. Everything else (video export, hitsounds)
  // keeps using audioUrl.
  const effectiveAudioSrc = audioBlobUrl ?? audioUrl;
  const coverUrl = scoreInfo?.beatmapset?.covers?.["cover@2x"] || scoreInfo?.beatmapset?.covers?.cover || null;
  const coverProxyUrl = effectiveBeatmapsetId
    ? `/api/background?beatmapsetId=${encodeURIComponent(String(effectiveBeatmapsetId))}`
    : null;
  const beatmapBackgroundUrl = localBackgroundUrl ?? (effectiveBeatmapsetId && beatmap?.backgroundFilename
    ? `/api/background?beatmapsetId=${encodeURIComponent(String(effectiveBeatmapsetId))}&filename=${encodeURIComponent(beatmap.backgroundFilename)}`
    : null);

  // Prefer the map's real background from the beatmap archive. Give it a short
  // head start before requesting the cover fallback so the common successful
  // path does not download both images.
  useEffect(() => {
    let cancelled = false;
    let coverTimer: number | null = null;
    let coverStarted = false;

    if (!beatmapBackgroundUrl && !coverUrl) {
      setBgSrc(null);
      return () => {
        cancelled = true;
      };
    }

    const startCoverFallback = () => {
      if (cancelled || coverStarted || !coverUrl) return;
      coverStarted = true;
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (!cancelled) setBgSrc(coverUrl);
      };
      img.src = coverUrl;
    };

    if (beatmapBackgroundUrl) {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (cancelled) return;
        if (coverTimer != null) window.clearTimeout(coverTimer);
        setBgSrc(beatmapBackgroundUrl);
      };
      img.onerror = startCoverFallback;
      img.src = beatmapBackgroundUrl;
      if (coverUrl) {
        coverTimer = window.setTimeout(startCoverFallback, REPLAY_COVER_FALLBACK_DELAY_MS);
      }
    } else {
      startCoverFallback();
    }

    return () => {
      cancelled = true;
      if (coverTimer != null) window.clearTimeout(coverTimer);
    };
  }, [beatmapBackgroundUrl, coverUrl]);

  // The map info card's audio wave: the backend's stored spectrum for this
  // song, fetched only while the option is on. Songs that came from a local
  // .osz have no server copy, so they get no wave.
  const mapInfoWaveOn = overlaySettings.mapInfo.enabled && overlaySettings.mapInfo.mapInfo?.audioWave === true;
  const waveSourceUrl = !localAudioUrl && effectiveBeatmapsetId && beatmap?.audioFilename
    ? getBeatmapAudioWaveUrl(effectiveBeatmapsetId, beatmap.audioFilename)
    : null;
  const [audioWave, setAudioWave] = useState<{ url: string; wave: ReplayAudioWave } | null>(null);
  const audioWaveUrl = audioWave?.url;
  useEffect(() => {
    if (!mapInfoWaveOn || !waveSourceUrl || audioWaveUrl === waveSourceUrl) return;
    const controller = new AbortController();
    loadReplayAudioWave(waveSourceUrl, controller.signal)
      .then((wave) => setAudioWave({ url: waveSourceUrl, wave }))
      .catch(() => {});
    return () => controller.abort();
  }, [mapInfoWaveOn, waveSourceUrl, audioWaveUrl]);

  // The chart's dan at the play's rate, for the map info card. Fetched only
  // while the card shows it.
  const noDans = useNoDans();
  const danBeatmapId = scoreInfo?.beatmap?.id ?? null;
  const mapInfoDanOn = !noDans && overlaySettings.mapInfo.enabled && overlaySettings.mapInfo.mapInfo?.dan !== false;
  const shownDanLabel = useMapDanLabel();
  const wholeDans = useWholeDans();
  // The preference rides the key so flipping it re-labels the card.
  const danKey = mapInfoDanOn && danBeatmapId ? `${danBeatmapId}:${Math.round(modRate * 100)}:${replay.keyCount}:${wholeDans ? "whole" : "tier"}` : null;
  const [mapDan, setMapDan] = useState<{ key: string; dan: ReplayMapDan | null } | null>(null);
  const mapDanKey = mapDan?.key;
  useEffect(() => {
    if (!danKey || mapDanKey === danKey || !isLiveBackendConfigured()) return;
    const [beatmapId, ratePercent, keyCount] = danKey.split(":").map(Number);
    let cancelled = false;
    void (async () => {
      const verdict = ratePercent === 100
        ? await fetchLiveChartAnalysis(beatmapId).then((detail) => (detail?.status === "ready" ? detail.primaryDan ?? null : null))
        : await fetchLiveRateChartAnalysis(beatmapId, ratePercent / 100).then((result) => result?.dan ?? null);
      const label = verdict ? shownDanLabel(verdict.label, keyCount, verdict.family) : null;
      const src = verdict && label ? getDanTierImageSrc(label, verdict.family === "ln" ? "ln" : undefined, keyCount) : null;
      const imageUrl = src ? await rasterizeDanBadge(src) : null;
      if (cancelled) return;
      setMapDan({ key: danKey, dan: verdict && label ? { label, family: verdict.family, ...(imageUrl ? { imageUrl } : {}) } : null });
    })();
    return () => {
      cancelled = true;
    };
  }, [danKey, mapDanKey, shownDanLabel]);
  const shownMapDan = danKey && mapDan?.key === danKey ? mapDan.dan : null;

  // The cover fallback is cross-origin; the card reads it through the proxy.
  const cardBackgroundUrl = getInlineBackgroundUrl(bgSrc && bgSrc === coverUrl ? coverProxyUrl : bgSrc) ?? undefined;
  // Between the difficulty and the mapper on the map info card: "Insane mapped by peppy".
  const mappedByLabel = t`mapped by`;
  const replayInfo = useMemo<ReplayInfoData>(() => {
    const summaryUser = playerSummary?.key === playerStatsKey ? playerSummary.summary?.user : undefined;
    const userId = playerStatsUserId ?? summaryUser?.id;
    const map = buildReplayMapInfo(scoreInfo, beatmap, scoreInfo?.mods ?? replayMods, starRating, replay.keyCount);
    return {
      map: map && {
        ...map,
        ...(cardBackgroundUrl ? { backgroundUrl: cardBackgroundUrl } : {}),
        ...(audioWave && audioWave.url === waveSourceUrl ? { audioWave: audioWave.wave } : {}),
        ...(shownMapDan ? { dan: shownMapDan } : {}),
        mappedByLabel,
      },
      player: buildReplayPlayerInfo(
        leaderboardPlayerName,
        avatarImageSrc(scoreInfo?.user?.avatar_url ?? summaryUser?.avatar_url, userId, { proxy: true }),
        scoreInfo?.user?.country_code ?? summaryUser?.country_code,
        userCoverProxyUrl(summaryUser?.cover_url),
      ),
    };
  }, [scoreInfo, beatmap, replayMods, starRating, replay.keyCount, cardBackgroundUrl, audioWave, waveSourceUrl, shownMapDan, mappedByLabel, leaderboardPlayerName, playerSummary, playerStatsKey, playerStatsUserId]);
  const replayInfoRef = useRef(replayInfo);
  const renderInfoCardPreview = useCallback(
    (id: "mapInfo" | "playerInfo", placement: ReplayOverlayPlacement) => rendererRef.current?.captureInfoCardPreview?.(id, placement) ?? null,
    [],
  );
  useEffect(() => {
    replayInfoRef.current = replayInfo;
    rendererRef.current?.setReplayInfo?.(replayInfo);
  }, [replayInfo]);
  const emptyMediaLabel = t`Right-click to add media`;
  const emptyMediaLabelRef = useRef(emptyMediaLabel);
  useEffect(() => {
    emptyMediaLabelRef.current = emptyMediaLabel;
    rendererRef.current?.setEmptyMediaLabel?.(emptyMediaLabel);
  }, [emptyMediaLabel]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const updateFullscreenState = () => {
      const active = getNativeFullscreenElement() === canvasContainerRef.current;
      setIsNativeFullscreen(active);
      if (!getNativeFullscreenElement()) setIsPseudoFullscreen(false);
      resizeReplayRenderer();
    };

    updateFullscreenState();
    document.addEventListener("fullscreenchange", updateFullscreenState);
    document.addEventListener("webkitfullscreenchange", updateFullscreenState);
    return () => {
      document.removeEventListener("fullscreenchange", updateFullscreenState);
      document.removeEventListener("webkitfullscreenchange", updateFullscreenState);
    };
  }, [resizeReplayRenderer]);

  useEffect(() => {
    if (!isCanvasFullscreen) {
      clearFullscreenChromeTimeout();
      setShowFullscreenChrome(false);
      return;
    }
    showFullscreenChromeTemporarily();
  }, [clearFullscreenChromeTimeout, isCanvasFullscreen, showFullscreenChromeTemporarily]);

  useEffect(() => () => clearFullscreenChromeTimeout(), [clearFullscreenChromeTimeout]);

  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resizeReplayRenderer);
    observer.observe(container);
    return () => observer.disconnect();
  }, [resizeReplayRenderer]);

  useEffect(() => {
    if (!isPseudoFullscreen || typeof document === "undefined") return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overscrollBehavior = "none";
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overscrollBehavior = previousOverscroll;
    };
  }, [isPseudoFullscreen]);

  useEffect(() => {
    if (!isPseudoFullscreen || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsPseudoFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPseudoFullscreen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    resizeReplayRenderer();
    const orientation = window.screen.orientation;
    window.addEventListener("orientationchange", resizeReplayRenderer);
    orientation?.addEventListener("change", resizeReplayRenderer);
    return () => {
      window.removeEventListener("orientationchange", resizeReplayRenderer);
      orientation?.removeEventListener("change", resizeReplayRenderer);
    };
  }, [isCanvasFullscreen, resizeReplayRenderer]);

  useEffect(() => {
    cancelReplayEndAudioFade(false);
    setAudioError(null);
    setAudioReady(false);
    setBuffering(false);
    setAudioRecoveryRequested(false);
    if (audioRecoveryTimeoutRef.current != null) {
      window.clearTimeout(audioRecoveryTimeoutRef.current);
      audioRecoveryTimeoutRef.current = null;
    }
    shouldResumeAudioRef.current = false;
    audioUrlActiveRef.current = !!audioUrl;
  }, [audioUrl, cancelReplayEndAudioFade]);

  // When the song changes (or on unmount), drop the background full-download
  // state: abort an in-flight fetch and release the previous blob.
  useEffect(() => {
    return () => {
      audioBlobAbortRef.current?.abort();
      audioBlobAbortRef.current = null;
      if (audioRecoveryTimeoutRef.current != null) {
        window.clearTimeout(audioRecoveryTimeoutRef.current);
        audioRecoveryTimeoutRef.current = null;
      }
      audioBlobFetchKeyRef.current = null;
      audioResyncDoneRef.current = null;
      if (audioBlobUrlRef.current) {
        URL.revokeObjectURL(audioBlobUrlRef.current);
        audioBlobUrlRef.current = null;
      }
      setAudioBlobUrl(null);
    };
  }, [audioUrl]);

  // Normal playback stays on the browser's single ranged media request. If
  // that stream actually stalls, fetch the whole song once and hand the audio
  // element a local blob so the rest of the replay is network-independent.
  useEffect(() => {
    if (!audioUrl || !audioEnabled || !audioRecoveryRequested || !canRecoverRemoteAudio || audioError) return;
    if (audioBlobFetchKeyRef.current === audioUrl) return;
    audioBlobFetchKeyRef.current = audioUrl;
    const controller = new AbortController();
    audioBlobAbortRef.current = controller;
    void (async () => {
      try {
        const response = await fetch(audioUrl, { signal: controller.signal });
        if (!response.ok) throw new Error(`audio download failed (${response.status})`);
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const objectUrl = URL.createObjectURL(blob);
        audioBlobUrlRef.current = objectUrl;
        setAudioBlobUrl(objectUrl);
      } catch {
        // Streaming playback keeps working; allow a later sustained stall to
        // try the recovery download again.
        if (audioBlobFetchKeyRef.current === audioUrl) {
          audioBlobFetchKeyRef.current = null;
          setAudioRecoveryRequested(false);
        }
      }
    })();
  }, [audioUrl, audioEnabled, audioRecoveryRequested, canRecoverRemoteAudio, audioError]);

  // Swapping the element's src (streaming -> blob, or back after a blob
  // failure) runs the media load algorithm, which resets position, rate, and
  // pause state. Once the new source's metadata is in, put the element back
  // where the renderer is and resume if the replay is running.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !effectiveAudioSrc) return;
    if (audioResyncDoneRef.current === effectiveAudioSrc) return;
    const resync = () => {
      if (audioResyncDoneRef.current === effectiveAudioSrc) return;
      audioResyncDoneRef.current = effectiveAudioSrc;
      const r = rendererRef.current;
      if (r) audio.currentTime = r.time / 1000;
      audio.playbackRate = effectiveRate;
      setAudioPreservesPitch(audio, audioPreservesPitch);
      if (!replayEndAudioFadeActiveRef.current) audio.volume = volume;
      if (isPlaying && audioEnabled && r?.isPlaying) {
        audio.play().catch(() => {
          shouldResumeAudioRef.current = true;
        });
      }
    };
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
      resync();
      return;
    }
    audio.addEventListener("loadedmetadata", resync, { once: true });
    return () => audio.removeEventListener("loadedmetadata", resync);
  }, [effectiveAudioSrc, effectiveRate, audioPreservesPitch, volume, isPlaying, audioEnabled]);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    return () => cancelReplayEndAudioFade(false);
  }, [cancelReplayEndAudioFade]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  useEffect(() => {
    showInputOverlayRef.current = showInputOverlay;
    if (rendererRef.current) {
      rendererRef.current.setShowInputOverlay(showInputOverlay);
    }
  }, [showInputOverlay]);

  useEffect(() => {
    inputOverlayOnlyRef.current = inputOverlayOnly;
    inputOverlayKeyHistoryRef.current = inputOverlayKeyHistory;
    inputOverlayColorRef.current = inputOverlayColor;
    rendererRef.current?.setInputOverlayOptions({
      only: inputOverlayOnly,
      color: inputOverlayColor,
      keyHistory: inputOverlayKeyHistory,
    });
  }, [inputOverlayOnly, inputOverlayKeyHistory, inputOverlayColor]);

  useEffect(() => {
    scrollSpeedRef.current = scrollSpeed;
    if (rendererRef.current) {
      rendererRef.current.setScrollSpeed(scrollSpeed);
    }
  }, [scrollSpeed]);

  useEffect(() => {
    blackPlayfieldRef.current = blackPlayfield;
    rendererRef.current?.setBlackPlayfield(blackPlayfield);
  }, [blackPlayfield]);

  useEffect(() => {
    skinSettingsRef.current = activeSkinSettings;
    rendererRef.current?.setSkinSettings(activeSkinSettings);
    if (ownerSkinApplied && ownerSkin) {
      ownerSkinReadyToRevealRef.current = true;
      if (rendererRef.current) releaseOwnerSkinHold();
    }
    if (appliedSkinHydrated) {
      appliedSkinHydratedRef.current = true;
      if (rendererRef.current) releaseAppliedSkinHold();
    }
  }, [activeSkinSettings, appliedSkinHydrated, ownerSkin, ownerSkinApplied, releaseAppliedSkinHold, releaseOwnerSkinHold]);

  useEffect(() => {
    overlaySettingsRef.current = overlaySettings;
    rendererRef.current?.setOverlaySettings(overlaySettings);
  }, [overlaySettings]);

  useEffect(() => {
    missThumbHandRef.current = missThumbHand;
    rendererRef.current?.setMissThumbHand?.(missThumbHand);
  }, [missThumbHand]);

  // Hitsound player: lives for the whole viewer session, independent of
  // renderer recreations. Sample sources load in the background.
  useEffect(() => {
    const player = new ReplayHitsoundPlayer();
    hitsoundPlayerRef.current = player;
    const initial = readReplayAudioSettings();
    player.setEnabled(initial.hitsoundsEnabled);
    player.setUseBeatmapSamples(initial.beatmapHitsounds);
    player.setChannelVolume("beatmap", initial.beatmapHitsoundVolume);
    player.setKeypressSoundsEnabled(initial.keypressHitsounds);
    player.setChannelVolume("keypress", initial.keypressHitsoundVolume);
    player.setComboBreakEnabled(initial.comboBreakSound);
    if (replayAudioNeedsDefaultSamples(initial)) void player.loadDefaultSamples();
    if (etternaRef.current) void player.loadEtternaMineSample();

    let cancelled = false;
    const loadSkinSounds = () => {
      // While the player's skin is on, its samples own the skin slot (none
      // shipping means the in-game fallback to the defaults, not the
      // viewer's own imported set).
      if (ownerSkinAppliedRef.current && ownerSkinRef.current) {
        const entries = Object.entries(ownerSkinRef.current.sounds);
        player.setSkinSamples(entries.length > 0 ? new Map(entries) : null);
        return;
      }
      void readReplaySkinSounds().then((record) => {
        if (cancelled || (ownerSkinAppliedRef.current && ownerSkinRef.current)) return;
        player.setSkinSamples(record ? new Map(Object.entries(record.samples)) : null);
      });
    };
    loadSkinSounds();
    window.addEventListener(REPLAY_SKIN_SOUNDS_CHANGE_EVENT, loadSkinSounds);

    return () => {
      cancelled = true;
      window.removeEventListener(REPLAY_SKIN_SOUNDS_CHANGE_EVENT, loadSkinSounds);
      hitsoundPlayerRef.current = null;
      player.destroy();
    };
  }, []);

  // Swap the skin hitsound samples whenever the player's skin toggles on or
  // off (the loader effect above only runs once per viewer session).
  useEffect(() => {
    ownerSkinRef.current = ownerSkin;
    ownerSkinAppliedRef.current = ownerSkinApplied;
    const player = hitsoundPlayerRef.current;
    if (!player) return;
    if (ownerSkinApplied && ownerSkin) {
      const entries = Object.entries(ownerSkin.sounds);
      player.setSkinSamples(entries.length > 0 ? new Map(entries) : null);
      return;
    }
    void readReplaySkinSounds().then((record) => {
      if (ownerSkinAppliedRef.current && ownerSkinRef.current) return;
      player.setSkinSamples(record ? new Map(Object.entries(record.samples)) : null);
    });
  }, [ownerSkin, ownerSkinApplied]);

  // Keep the player in sync with the audio settings and the transport mute.
  useEffect(() => {
    writeReplayAudioSettings(audioSettings);
    const player = hitsoundPlayerRef.current;
    if (!player) return;
    player.setEnabled(audioSettings.hitsoundsEnabled);
    player.setUseBeatmapSamples(audioSettings.beatmapHitsounds);
    player.setChannelVolume("beatmap", audioSettings.beatmapHitsoundVolume);
    player.setKeypressSoundsEnabled(audioSettings.keypressHitsounds);
    player.setChannelVolume("keypress", audioSettings.keypressHitsoundVolume);
    player.setComboBreakEnabled(audioSettings.comboBreakSound);
    if (replayAudioNeedsDefaultSamples(audioSettings)) void player.loadDefaultSamples();
  }, [audioSettings]);

  useEffect(() => {
    hitsoundPlayerRef.current?.setMuted(!audioEnabled);
  }, [audioEnabled]);

  // Whether any note references the beatmapset's own samples (keysounds or
  // custom bank indices). Nothing can play on the beatmap hitsound channel
  // without them, so this also decides whether that mixer row is shown.
  const hasBeatmapHitsounds = useMemo(
    () => beatmap != null && beatmap.notes.some((note) =>
      note.sample != null && (note.sample.filename != null || note.sample.index >= 1)),
    [beatmap],
  );

  // Fetch the beatmapset's own hitsound files (keysounds / custom bank
  // samples) when the chart references them.
  useEffect(() => {
    const player = hitsoundPlayerRef.current;
    if (!player || !beatmap) return;
    player.setBeatmapSamples(null);
    if (!audioSettings.hitsoundsEnabled || !audioSettings.beatmapHitsounds) return;
    if (!hasBeatmapHitsounds || !effectiveBeatmapsetId) return;
    const url = getBeatmapHitsoundsUrl(effectiveBeatmapsetId, beatmap.audioFilename || null);
    if (!url) return;

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(url);
        if (!response.ok || cancelled) return;
        const bundle = await response.arrayBuffer();
        if (cancelled || bundle.byteLength === 0) return;
        const { default: JSZip } = await import("jszip");
        const zip = await JSZip.loadAsync(bundle);
        const samples = new Map<string, ArrayBuffer>();
        for (const entry of Object.values(zip.files)) {
          if (entry.dir) continue;
          samples.set(entry.name, await entry.async("arraybuffer"));
        }
        if (!cancelled && samples.size > 0) player.setBeatmapSamples(samples);
      } catch {
        // Beatmap hitsounds are best-effort; skin/default samples still play.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [beatmap, hasBeatmapHitsounds, effectiveBeatmapsetId, audioSettings.hitsoundsEnabled, audioSettings.beatmapHitsounds]);

  // Storyboard: fetch the set's storyboard bundle (root .osb + images) from
  // the live backend, merge any .osu-embedded events, compile, and hand the
  // result to the renderer. The compiled storyboard is cached per map and
  // survives toggling, so re-enabling skips the fetch and the 40 MB reparse.
  // The DOM background only stands down once the renderer reports every
  // texture resident, so there is never a half-loaded flash. Best-effort:
  // any failure just leaves the normal background view in place.

  // Per-map cache lifecycle. The generation counter invalidates any load
  // still in flight when the map changes or the viewer unmounts.
  useEffect(() => {
    return () => {
      storyboardGenerationRef.current++;
      rendererRef.current?.setStoryboard?.(null);
      storyboardRef.current?.dispose();
      storyboardRef.current = null;
      storyboardAttemptedRef.current = false;
    };
  }, [beatmapFileContent, effectiveBeatmapsetId, beatmap, beatmapBackgroundUrl]);

  useEffect(() => {
    if (!storyboardEnabled) {
      rendererRef.current?.setStoryboard?.(null);
      setStoryboardStatus("idle");
      return;
    }

    let cancelled = false;
    const attach = (loaded: LoadedReplayStoryboard | null) => {
      if (cancelled) return;
      if (!loaded) {
        setStoryboardStatus("unavailable");
        return;
      }
      const renderer = rendererRef.current;
      // No renderer yet: the renderer-create effect attaches the cached
      // storyboard and completes the loading -> active handshake itself.
      if (!renderer) {
        setStoryboardStatus("loading");
        return;
      }
      setStoryboardStatus("loading");
      renderer.setStoryboard?.(loaded.data);
      const ready = renderer.storyboardReady?.();
      if (!ready) {
        setStoryboardStatus("active");
        return;
      }
      void ready.then(() => {
        if (!cancelled) setStoryboardStatus("active");
      });
    };

    if (storyboardAttemptedRef.current) {
      attach(storyboardRef.current);
      return () => {
        cancelled = true;
      };
    }
    if (beatmapFileContent == null && effectiveBeatmapsetId == null) {
      setStoryboardStatus("unavailable");
      return;
    }

    const generation = storyboardGenerationRef.current;
    setStoryboardStatus("loading");
    void loadReplayStoryboard({
      beatmapsetId: effectiveBeatmapsetId ?? null,
      osuFileContent: beatmapFileContent,
      backgroundFilename: beatmap?.backgroundFilename ?? null,
      notes: beatmap?.notes ?? null,
      // Inline variant: the storyboard background becomes a WebGL texture, so
      // it needs same-origin bytes rather than a 302 to signed storage.
      backgroundImageUrl: getInlineBackgroundUrl(beatmapBackgroundUrl),
    })
      .then((loaded) => {
        if (storyboardGenerationRef.current !== generation) {
          // The map changed (or the viewer unmounted) mid-load.
          loaded?.dispose();
          return;
        }
        // Cache even if the toggle flipped mid-load: the map is unchanged,
        // so the next enable reuses the result instantly.
        storyboardAttemptedRef.current = true;
        storyboardRef.current = loaded;
        attach(loaded);
      })
      .catch(() => {
        if (!cancelled && storyboardGenerationRef.current === generation) setStoryboardStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [storyboardEnabled, beatmapFileContent, effectiveBeatmapsetId, beatmap, beatmapBackgroundUrl]);

  const storyboardActive = storyboardStatus === "active";

  // Crash forensics: if a previous page load left a watch beacon behind, the
  // tab died without unloading (crash/OOM kill) - report it with its heap
  // trajectory, then track the current session the same way.
  useEffect(() => {
    reportCrashedReplayWatchSession();
  }, []);

  useEffect(() => {
    if (replay.frames.length === 0) return;
    return startReplayWatchBeacon(
      {
        score_id: scoreInfo?.id ?? null,
        beatmapset_id: effectiveBeatmapsetId ?? null,
        key_count: replay.keyCount,
        frame_count: replay.frames.length,
        note_count: beatmap?.notes.length ?? 0,
        mods: getModAcronyms(effectiveReplayMods).join(","),
        rate: modRate,
      },
      () => rendererRef.current?.time ?? null,
    );
  }, [replay, beatmap, scoreInfo, effectiveBeatmapsetId, effectiveReplayMods, modRate]);

  // Create renderer
  useEffect(() => {
    if (!canvasRef.current || replay.frames.length === 0) return;

    let cancelled = false;
    let renderer: ReplayRendererLike | null = null;
    let handleResize: (() => void) | null = null;
    let cancelEditorPreload: (() => void) | null = null;
    setRendererError(null);
    // A rebuild always starts paused (the fresh renderer is); stop the audio
    // too so it can't run ahead while the new judgement build finishes.
    setIsPlaying(false);
    setPendingPlay(false);
    setTimestampAutoplayBlocked(false);
    timestampAutoplayPendingRef.current = false;
    audioRef.current?.pause();

    void (async () => {
      try {
        const { ManiaReplayRenderer } = await withTimeout(
          loadReplayRenderer(),
          8000,
          "Timed out loading the replay renderer.",
        );
        if (cancelled || !canvasRef.current) return;

        renderer = new ManiaReplayRenderer(
          canvasRef.current,
          replay.frames,
          replay.keyCount,
          beatmap?.notes ?? [],
          {
            isConvert: (scoreInfo?.beatmap?.convert ?? false) || (beatmap?.isConvert ?? false),
            isLazer: judgeAsLazer,
            legacyReplayFrameRounding: !sourceIsLazer,
            od: beatmap?.od,
            etterna: etterna ?? undefined,
            showInputOverlay: showInputOverlayRef.current,
            mods: rendererMods,
            speedMultiplier: modRate,
            timingPoints: beatmap?.timingPoints,
            transparentBackground: true,
            blackPlayfield: blackPlayfieldRef.current,
            scrollVelocities: beatmap?.scrollVelocities,
            expectedCounts: rendererExpectedCounts,
            realTotalScore: rendererRealTotalScore,
            lifeBarFrames: replay.lifeBarFrames,
            skinSettings: skinSettingsRef.current,
            overlaySettings: overlaySettingsRef.current,
            missThumbHand: missThumbHandRef.current,
            onOverlaySettingsChange: applyOverlaySettings,
            onMissThumbHandChange: applyMissThumbHand,
            inputOverlayOnly: inputOverlayOnlyRef.current,
            inputOverlayColor: inputOverlayColorRef.current,
            inputOverlayKeyHistory: inputOverlayKeyHistoryRef.current,
            onContextLost: (wasPlaying) => {
              updateReplayWatchBeaconContext({ webgl_context_lost: true });
              // Keep React/audio state aligned with the renderer while Pixi
              // waits for the browser to restore its GPU resources. Otherwise
              // audio keeps running under a frozen canvas, and the 250ms end
              // watcher can permanently disagree with the resumed renderer.
              if (wasPlaying) {
                audioRef.current?.pause();
                setIsPlaying(false);
              }
            },
            onContextRestored: (resumed) => {
              updateReplayWatchBeaconContext({ webgl_context_restored: true });
              if (resumed) setIsPlaying(true);
            },
          },
        ) as ReplayRendererLike;

        await withTimeout(
          renderer.ready(),
          8000,
          "Timed out starting the replay renderer.",
        );

        if (cancelled) {
          renderer.destroy();
          return;
        }

        renderer.setScrollSpeed(scrollSpeedRef.current);
        renderer.setBlackPlayfield(blackPlayfieldRef.current);
        renderer.setShowInputOverlay(showInputOverlayRef.current);
        renderer.setInputOverlayOptions({
          only: inputOverlayOnlyRef.current,
          color: inputOverlayColorRef.current,
          keyHistory: inputOverlayKeyHistoryRef.current,
        });
        renderer.setSkinSettings(skinSettingsRef.current);
        renderer.setOverlaySettings(overlaySettingsRef.current);
        renderer.setBackgroundDim(bgDimRef.current);
        // Re-attach a cached storyboard across renderer rebuilds; the status
        // flips to active only once its textures are resident again.
        const storyboardData = storyboardEnabledRef.current ? storyboardRef.current?.data ?? null : null;
        renderer.setStoryboard?.(storyboardData);
        if (storyboardData) {
          void renderer.storyboardReady?.()?.then(() => {
            if (rendererRef.current === renderer && storyboardEnabledRef.current) setStoryboardStatus("active");
          });
        }
        renderer.setHitsoundTrigger?.(hitsoundPlayerRef.current);
        renderer.setLeaderboard?.(rendererLeaderboardRef.current, leaderboardPlayerNameRef.current, leaderboardOptionsRef.current);
        renderer.setLeaderboardVisible?.(leaderboardVisibleRef.current);
        renderer.setReplayInfo?.(replayInfoRef.current);
        renderer.setEmptyMediaLabel?.(emptyMediaLabelRef.current);
        renderer.setSpectatorCount?.(spectatorCountRef.current);
        renderer.setSpectatorNames?.(spectatorNamesRef.current);
        rendererRef.current = renderer;
        cancelEditorPreload = scheduleReplaySkinSettingsPreload();
        if (ownerSkinReadyToRevealRef.current) releaseOwnerSkinHold();
        if (appliedSkinHydratedRef.current) releaseAppliedSkinHold();

        // Record the resolved renderer backend (WebGL vs Canvas fallback) and
        // judgement-build cost into the crash beacon so a later hard crash can
        // be attributed to a GPU path or a main-thread hang.
        const diagnostics = renderer.getDiagnostics?.();
        if (diagnostics) {
          updateReplayWatchBeaconContext({
            renderer_backend: diagnostics.rendererBackend,
            judgement_build_ms: diagnostics.judgementBuildMs,
          });
        }

        // Install the audio-driven clock. When audio is enabled and actually
        // making sound, the renderer derives currentTime from audio.currentTime
        // (i.e. audio is the master). When audio is seeking/buffering we
        // freeze the renderer so it can't drift ahead of the song. When audio
        // is disabled or fails we return null and the renderer uses its own clock.
        // Live: before 0:00 there is no song to follow, so the stage runs on
        // the player's clock through the lead-in, and takes the song from 0:00.
        renderer.setExternalClock(() => {
          const lead = liveLeadInClockRef.current?.();
          if (lead != null) return { time: lead, stalled: false };
          // Live: a song still loading never holds the stage up; it joins once it can play.
          if (liveSongHeldRef.current) return null;
          return readReplayAudioClock(
            audioRef.current,
            audioEnabledRef.current && audioUrlActiveRef.current,
          );
        });
        if (liveRef.current) renderer.setLeadIn?.(LIVE_MAX_LEAD_IN_MS);

        const resume = resumeAfterRebuildRef.current;
        resumeAfterRebuildRef.current = null;
        if (resume && resume.replay === replay && resume.time > 0) {
          renderer.seek(resume.time);
        } else if (liveRef.current) {
          // Live: the stage stays empty, well before the map's start, until
          // the player's clock says where it belongs. Drawn at 0:00 it would
          // show the chart's first notes standing still for a moment.
          renderer.seek(-LIVE_MAX_LEAD_IN_MS);
        } else if (initialTime != null && initialTime > 0) {
          const gameTimeMs = initialTime * 1000 * modRate;
          renderer.seek(gameTimeMs);
          timestampAutoplayPendingRef.current = true;
          setPendingPlay(true);
          // ReplayProgressBar polls the renderer on an interval, so it will pick
          // up the seeked position on its next tick.
        }

        handleResize = () => renderer?.resize();
        window.addEventListener("resize", handleResize);
      } catch (e) {
        const message = e instanceof Error ? e.message : "Failed to start the replay renderer.";
        console.error("Replay renderer failed to start", e);
        renderer?.destroy();
        renderer = null;
        if (!cancelled) {
          rendererRef.current = null;
          setIsPlaying(false);
          setRendererError(message);
          // A caught init failure is invisible to the crash beacon (the tab
          // survives), so report it explicitly and separately from hard crashes.
          track("replay_renderer_error", {
            message,
            score_id: scoreInfo?.id ?? null,
            beatmapset_id: effectiveBeatmapsetId ?? null,
            key_count: replay.keyCount,
            frame_count: replay.frames.length,
            note_count: beatmap?.notes.length ?? 0,
            mods: getModAcronyms(effectiveReplayMods).join(","),
            rate: modRate,
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      if (handleResize) window.removeEventListener("resize", handleResize);
      cancelEditorPreload?.();
      // `rendererRef` is populated only after async Pixi initialization. On a
      // fast route change (especially Home -> browser Back), cleanup can run
      // while this effect already owns a renderer but the ref is still null.
      // Destroy that local instance immediately so its detached canvas/WebGL
      // context cannot overlap the renderer created by the remounted viewer.
      const ownedRenderer = renderer;
      if (ownedRenderer) {
        if (rendererRef.current === ownedRenderer) {
          resumeAfterRebuildRef.current = { replay, time: ownedRenderer.time };
          rendererRef.current = null;
        }
        ownedRenderer.destroy();
      }
    };
  }, [replay, beatmap, initialTime, modRate, rendererMods, rendererExpectedCounts, rendererRealTotalScore, judgeAsLazer, sourceIsLazer, etterna, scoreInfo?.beatmap?.convert, scoreInfo?.beatmap?.status, beatmap?.isConvert, applyOverlaySettings, releaseAppliedSkinHold, releaseOwnerSkinHold]);

  // Detect when the renderer reaches the end on its own (no more frames) and
  // flip isPlaying back. ReplayProgressBar polls the renderer independently
  // for its slider; this effect just handles the "playback ended" transition.
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(() => {
      const r = rendererRef.current;
      if (!r) return;
      if (!r.isPlaying) {
        if (r.time >= r.duration) startReplayEndAudioFade();
        setIsPlaying(false);
      }
    }, 250);
    return () => clearInterval(id);
  }, [isPlaying, startReplayEndAudioFade]);

  // Freeze on the fail screen like the client: once playback crosses the
  // fail point (plus enough time for the fail animation), pause. Resuming is
  // a deliberate act and plays the rest; scrubbing back re-arms the freeze.
  const failPauseArmedRef = useRef(true);
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(() => {
      const r = rendererRef.current;
      if (!r) return;
      const failTime = r.getFailTime?.() ?? null;
      if (failTime == null) return;
      if (r.time < failTime - 400) {
        failPauseArmedRef.current = true;
        return;
      }
      if (failPauseArmedRef.current && r.time >= failTime + 650) {
        failPauseArmedRef.current = false;
        r.pause();
        audioRef.current?.pause();
        setIsPlaying(false);
      }
    }, 200);
    return () => clearInterval(id);
  }, [isPlaying]);

  // Sync audio with replay play/pause/seek
  useEffect(() => {
    if (!audioRef.current || !audioEnabled || !audioUrlActiveRef.current || audioRef.current.error) return;
    if (!replayEndAudioFadeActiveRef.current) audioRef.current.volume = volume;
    if (isPlaying) {
      cancelReplayEndAudioFade();
      audioRef.current.playbackRate = effectiveRate;
      setAudioPreservesPitch(audioRef.current, audioPreservesPitch);
      if (audioRef.current.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        audioRef.current.play().catch(() => {});
      } else {
        shouldResumeAudioRef.current = true;
      }
    } else {
      shouldResumeAudioRef.current = false;
      if (!replayEndAudioFadeActiveRef.current) audioRef.current.pause();
    }
  }, [isPlaying, audioEnabled, speed, volume, cancelReplayEndAudioFade]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayVolume(volume);
  }, [volume]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayInputOverlay(showInputOverlay);
  }, [showInputOverlay]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayInputOnly(inputOverlayOnly);
  }, [inputOverlayOnly]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayInputKeyHistory(inputOverlayKeyHistory);
  }, [inputOverlayKeyHistory]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayInputColor(inputOverlayColor);
  }, [inputOverlayColor]);

  useEffect(() => {
    bgDimRef.current = bgDim;
    if (typeof window === "undefined") return;
    writeReplayBackgroundDim(bgDim);
  }, [bgDim]);

  useEffect(() => {
    storyboardEnabledRef.current = storyboardEnabled;
    if (typeof window === "undefined") return;
    writeReplayStoryboardEnabled(storyboardEnabled);
  }, [storyboardEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    writeReplayBlackPlayfield(blackPlayfield);
  }, [blackPlayfield]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const resumeAudioIfNeeded = () => {
      if (!audioEnabled || !isPlaying || !audioUrlActiveRef.current || audio.error) return;
      const renderer = rendererRef.current;
      if (audio.ended || !renderer?.isPlaying || renderer.time >= renderer.duration) {
        if (!audio.ended && renderer?.isPlaying && renderer.time >= renderer.duration) {
          startReplayEndAudioFade();
          setBuffering(false);
          setIsPlaying(false);
          return;
        }
        shouldResumeAudioRef.current = false;
        setBuffering(false);
        setIsPlaying(false);
        audio.pause();
        return;
      }
      if (!audio.paused) return;
      if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
      shouldResumeAudioRef.current = false;
      audio.playbackRate = effectiveRate;
      setAudioPreservesPitch(audio, audioPreservesPitch);
      audio.volume = volume;
      audio.play().catch(() => {
        shouldResumeAudioRef.current = true;
      });
    };

    const updateBuffering = () => {
      if (!isPlaying || !audioEnabled) {
        setBuffering(false);
        return;
      }
      setBuffering(readReplayAudioClock(audio, audioUrlActiveRef.current)?.stalled ?? false);
    };

    const clearAudioRecoveryTimer = () => {
      if (audioRecoveryTimeoutRef.current == null) return;
      window.clearTimeout(audioRecoveryTimeoutRef.current);
      audioRecoveryTimeoutRef.current = null;
    };
    const scheduleAudioRecovery = () => {
      if (!isPlaying || !audioEnabled || !audioUrlActiveRef.current || audio.error || !canRecoverRemoteAudio || audioBlobUrlRef.current || audioRecoveryTimeoutRef.current != null) return;
      audioRecoveryTimeoutRef.current = window.setTimeout(() => {
        audioRecoveryTimeoutRef.current = null;
        setAudioRecoveryRequested(true);
      }, REPLAY_AUDIO_RECOVERY_DELAY_MS);
    };
    const handleCanPlay = () => { clearAudioRecoveryTimer(); resumeAudioIfNeeded(); updateBuffering(); };
    const handleCanPlayThrough = () => { clearAudioRecoveryTimer(); resumeAudioIfNeeded(); updateBuffering(); };
    const handleSeeked = () => { resumeAudioIfNeeded(); updateBuffering(); };
    const handleLoadedData = () => { clearAudioRecoveryTimer(); resumeAudioIfNeeded(); updateBuffering(); };
    const handleLoadedMetadata = () => {
      // A recovered streaming/blob source can take over again after its
      // position has been resynced to the renderer by the source-swap effect.
      audioUrlActiveRef.current = true;
      setAudioError(null);
      setAudioReady(true);
      updateBuffering();
    };
    const handlePlaying = () => { clearAudioRecoveryTimer(); updateBuffering(); };
    const handleWaiting = () => { updateBuffering(); scheduleAudioRecovery(); };
    const handleStalled = () => { updateBuffering(); scheduleAudioRecovery(); };
    const handleSeeking = () => updateBuffering();
    const handleEnded = () => {
      cancelReplayEndAudioFade();
      const renderer = rendererRef.current;
      if (renderer) {
        renderer.seek(renderer.duration);
        renderer.pause();
      }
      shouldResumeAudioRef.current = false;
      setBuffering(false);
      setIsPlaying(false);
    };
    // We deliberately don't try to auto-resume from the "pause" event — user
    // pauses (togglePlay, scrub) fire this synchronously, and resuming here
    // would immediately undo them. Browser-initiated background-tab pauses
    // are picked up by the visibilitychange handler below instead.
    const handlePause = () => updateBuffering();

    audio.addEventListener("canplay", handleCanPlay);
    audio.addEventListener("canplaythrough", handleCanPlayThrough);
    audio.addEventListener("seeked", handleSeeked);
    audio.addEventListener("loadeddata", handleLoadedData);
    audio.addEventListener("loadedmetadata", handleLoadedMetadata);
    audio.addEventListener("playing", handlePlaying);
    audio.addEventListener("waiting", handleWaiting);
    audio.addEventListener("stalled", handleStalled);
    audio.addEventListener("seeking", handleSeeking);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("pause", handlePause);

    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) setAudioReady(true);
    updateBuffering();

    // When the tab becomes visible again, some browsers leave the audio
    // paused. Resume it so the renderer (which waits on the audio clock)
    // can start advancing again.
    const handleVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState !== "visible") return;
      resumeAudioIfNeeded();
      updateBuffering();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      clearAudioRecoveryTimer();
      audio.removeEventListener("canplay", handleCanPlay);
      audio.removeEventListener("canplaythrough", handleCanPlayThrough);
      audio.removeEventListener("seeked", handleSeeked);
      audio.removeEventListener("loadeddata", handleLoadedData);
      audio.removeEventListener("loadedmetadata", handleLoadedMetadata);
      audio.removeEventListener("playing", handlePlaying);
      audio.removeEventListener("waiting", handleWaiting);
      audio.removeEventListener("stalled", handleStalled);
      audio.removeEventListener("seeking", handleSeeking);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("pause", handlePause);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [audioEnabled, isPlaying, effectiveRate, volume, audioUrl, canRecoverRemoteAudio, startReplayEndAudioFade, cancelReplayEndAudioFade]);

  // Sync audio time on seek — pause first to force re-buffer, then resume
  const syncAudioTime = (timeMs: number) => {
    if (!audioRef.current || !audioEnabled || !audioUrlActiveRef.current || audioRef.current.error) return;
    cancelReplayEndAudioFade();
    const wasPlaying = !audioRef.current.paused;
    shouldResumeAudioRef.current = wasPlaying || isPlaying;
    audioRef.current.pause();
    audioRef.current.currentTime = timeMs / 1000;
    if ((wasPlaying || isPlaying) && audioRef.current.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      shouldResumeAudioRef.current = false;
      audioRef.current.play().catch(() => {});
    }
  };

  const startPlayback = useCallback((isTimestampAutoplay = false) => {
    const r = rendererRef.current;
    if (!r) return;
    cancelReplayEndAudioFade();
    setTimestampAutoplayBlocked(false);
    // A manual start carries a user gesture and can unlock the hitsound
    // AudioContext; an autoplay start safely leaves it suspended if blocked.
    hitsoundPlayerRef.current?.resume();
    if (r.time >= r.duration) r.seek(0);
    r.play();
    setIsPlaying(true);
    // Play audio directly from user gesture so browsers don't block it
    if (audioRef.current && audioEnabled && audioUrlActiveRef.current && !audioRef.current.error) {
      audioRef.current.currentTime = r.time / 1000;
      audioRef.current.playbackRate = effectiveRate;
      setAudioPreservesPitch(audioRef.current, audioPreservesPitch);
      audioRef.current.volume = volume;
      const audio = audioRef.current;
      audio.play().catch(() => {
        if (!audioUrlActiveRef.current || audio.error) return;
        if (isTimestampAutoplay && rendererRef.current === r && r.isPlaying && audio.paused) {
          // Do not let a shared moment run past in silence when the browser
          // rejects audible autoplay. Freeze exactly there and ask for the one
          // gesture that lets the replay and its audio start together.
          shouldResumeAudioRef.current = false;
          r.pause();
          audio.pause();
          setBuffering(false);
          setIsPlaying(false);
          setTimestampAutoplayBlocked(true);
          return;
        }
        shouldResumeAudioRef.current = true;
      });
    }
  }, [audioEnabled, audioPreservesPitch, effectiveRate, volume, cancelReplayEndAudioFade]);

  // Lazer's results screen. Once a lazer-judged play runs to its end on its
  // own, Player waits RESULTS_DISPLAY_DELAY (less the tail the renderer
  // already played past the last note) and pushes the results; a fail never
  // gets one.
  const [lazerResults, setLazerResults] = useState<LazerResultsScore | null>(null);
  const [lazerResultsBoard, setLazerResultsBoard] = useState<LiveMapScoresSnapshot | null>(null);
  const lazerResultsTimerRef = useRef<number | null>(null);
  const lazerResultsWasPlayingRef = useRef(false);
  useEffect(() => {
    holdMusicForResultsRef.current = () => rendererRef.current?.getFailTime?.() == null;
  }, []);
  const buildLazerResultsScore = useCallback((): LazerResultsScore | null => {
    const live = rendererRef.current?.getLiveStats?.();
    const official = scoreInfo != null && judgeAsLazer === sourceIsLazer;
    if (!official && !live) return null;
    const expected = official ? getScoreExpectedCounts(scoreInfo, replay) : null;
    const counts = live?.counts ?? [];
    const statistics = expected
      ? { perfect: expected.countGeki, great: expected.count300, good: expected.countKatu, ok: expected.count100, meh: expected.count50, miss: expected.countMiss }
      : { perfect: counts[1] ?? 0, great: counts[2] ?? 0, good: counts[3] ?? 0, ok: counts[4] ?? 0, meh: counts[5] ?? 0, miss: counts[6] ?? 0 };
    const accuracy = official ? scoreInfo.accuracy : (live?.accuracy ?? 0) / 100;
    const silver = rendererMods.some((mod) => ["HD", "FL", "FI"].includes(mod.acronym?.toUpperCase()));
    const rank = official
      ? normalizeLazerRank(scoreInfo.passed === false ? "F" : scoreInfo.rank)
      : lazerManiaRank(accuracy, statistics, silver);
    const judged = statistics.perfect + statistics.great + statistics.good + statistics.ok + statistics.meh + statistics.miss;
    const player = replayInfo.player;
    return {
      key: scoreInfo?.id != null ? `score:${scoreInfo.id}` : "replay",
      totalScore: Math.round((official ? scoreInfo.total_score : null) ?? live?.score ?? 0),
      accuracy,
      rank,
      maxCombo: official ? scoreInfo.max_combo : live?.maxCombo ?? 0,
      maxAchievableCombo: judged > 0 ? judged : null,
      pp: (official ? scoreInfo.pp : null) ?? live?.pp ?? null,
      ppDimmed: (scoreInfo != null && !beatmapStatusAwardsPp(scoreInfo.beatmap?.status)) || rank === "F",
      statistics,
      mods: getModDisplayList(rendererMods, !sourceIsLazer),
      playedAt: scoreInfo?.ended_at ?? scoreInfo?.created_at ?? null,
      user: {
        name: player?.name ?? leaderboardPlayerName,
        avatarUrl: player?.avatarUrl,
        coverUrl: player?.coverUrl ?? apiUserCoverUrl(scoreInfo?.user),
      },
      hitEvents: rendererRef.current?.getHitEvents?.() ?? null,
      rate: modRate,
      maxPp: live?.maxPp ?? null,
      hasReplay: true,
    };
  }, [scoreInfo, judgeAsLazer, sourceIsLazer, replay, rendererMods, replayInfo.player, leaderboardPlayerName, modRate]);

  // Stable's ranking screen, for a stable-judged play. A play set on stable
  // and judged as stable reads the .osr's own header (or the score's
  // statistics); a what-if judge reads the renderer's run.
  const [stableResults, setStableResults] = useState<{ score: StableResultsScore; art: OskRankingArt | null } | null>(null);
  const stableResultsTokenRef = useRef(0);
  const buildStableResultsScore = useCallback((): StableResultsScore | null => {
    const r = rendererRef.current;
    const live = r?.getLiveStats?.();
    const official = !isLive && !judgeAsLazer && !sourceIsLazer;
    if (!official && !live) return null;
    const expected = official ? getScoreExpectedCounts(scoreInfo, replay) : null;
    const liveCounts = live?.counts ?? [];
    const counts = expected
      ? { geki: expected.countGeki, c300: expected.count300, katu: expected.countKatu, c100: expected.count100, c50: expected.count50, miss: expected.countMiss }
      : { geki: liveCounts[1] ?? 0, c300: liveCounts[2] ?? 0, katu: liveCounts[3] ?? 0, c100: liveCounts[4] ?? 0, c50: liveCounts[5] ?? 0, miss: liveCounts[6] ?? 0 };
    const accuracy = stableManiaAccuracy(counts);
    const acronyms = rendererMods.map((mod) => mod.acronym?.toUpperCase() ?? "").filter(Boolean);
    const silver = acronyms.some((acronym) => acronym === "HD" || acronym === "FL" || acronym === "FI");
    const header = replay.header;
    return {
      totalScore: official
        ? (header.totalScore || scoreInfo?.legacy_total_score || scoreInfo?.score || 0)
        : Math.round(live?.score ?? 0),
      counts,
      maxCombo: official ? (header.maxCombo || scoreInfo?.max_combo || 0) : live?.maxCombo ?? 0,
      accuracy,
      grade: stableManiaGrade(accuracy, silver),
      perfect: official ? (header.isPerfect || scoreInfo?.legacy_perfect === true) : counts.miss === 0,
      mods: acronyms,
      playerName: replayInfo.player?.name ?? leaderboardPlayerName,
      playedAt: scoreInfo?.ended_at ?? scoreInfo?.created_at ?? null,
      lifeBar: r?.getLifeBarFrames?.() ?? replay.lifeBarFrames,
      hitOffsets: (r?.getHitEvents?.() ?? []).map((event) => event.offsetMs),
    };
  }, [scoreInfo, judgeAsLazer, sourceIsLazer, replay, rendererMods, replayInfo.player, leaderboardPlayerName, isLive]);
  // The ranking art of whichever skin the stage wears: the player's own skin
  // while applied, the viewer's community skin otherwise. A skin kept only as
  // local settings has no archive to read, so it gets the default screen.
  const stableArtRef = useRef<{ key: string; promise: Promise<OskRankingArt | null> } | null>(null);
  const loadStableRankingArt = useCallback((): Promise<OskRankingArt | null> => {
    const modElements = stableModElements(rendererMods.map((mod) => mod.acronym ?? ""));
    let key: string;
    let getArchive: () => ReturnType<typeof fetchSkinArchive>;
    if (ownerSkinApplied && ownerSkin) {
      const record = ownerSkin.record;
      key = `owner:${record.skin.id}:${record.updatedAt}:${record.bundleVersion ?? ""}`;
      getArchive = () => fetchOwnerReplaySkinArchive(record);
    } else {
      const applied = readAppliedCommunityReplaySkin();
      if (!applied) return Promise.resolve(null);
      key = `applied:${appliedCommunityReplaySkinKey(applied)}`;
      getArchive = () => fetchSkinArchive(applied.skin);
    }
    key += `|${modElements.join(",")}`;
    if (stableArtRef.current?.key === key) return stableArtRef.current.promise;
    const promise = (async () => {
      const archive = await getArchive();
      if (!archive) return null;
      const { readOskRankingArt } = await import("../lib/replay-skin-import");
      return readOskRankingArt(archive, modElements);
    })().catch(() => null);
    stableArtRef.current = { key, promise };
    void promise.then((art) => {
      if (!art && stableArtRef.current?.promise === promise) stableArtRef.current = null;
    });
    return promise;
  }, [ownerSkinApplied, ownerSkin, rendererMods]);

  const clearLazerResultsTimer = useCallback(() => {
    if (lazerResultsTimerRef.current != null) window.clearTimeout(lazerResultsTimerRef.current);
    lazerResultsTimerRef.current = null;
    stableResultsTokenRef.current += 1;
  }, []);
  const stableOutroStartedRef = useRef(false);
  const [etternaResults, setEtternaResults] = useState<{ stats: ReplayEtternaStats; playedAt: Date; msd: number | null; ssr: number | null } | null>(null);
  const openStableResults = useCallback(() => {
    // An Etterna play ends on Etterna's results screen.
    if (etterna) {
      const stats = rendererRef.current?.getEtternaStats?.();
      if (!stats) return;
      stableOutroStartedRef.current = true;
      setEtternaResults({ stats, playedAt: new Date(), msd: null, ssr: null });
      return;
    }
    const score = buildStableResultsScore();
    if (!score) return;
    stableOutroStartedRef.current = true;
    const token = stableResultsTokenRef.current;
    // The outro starts at once; the skin's art has until the ranking fades
    // in, and one still on its way after that leaves the default.
    const openedAt = performance.now();
    setStableResults({ score, art: null });
    void loadStableRankingArt().then((art) => {
      if (!art || stableResultsTokenRef.current !== token) return;
      if (performance.now() - openedAt > STABLE_RESULTS_CONTENT_DELAY_MS - 100) return;
      setStableResults((current) => (current?.score === score ? { score, art } : current));
    });
  }, [buildStableResultsScore, loadStableRankingArt, etterna]);
  useEffect(() => {
    const wasPlaying = lazerResultsWasPlayingRef.current;
    lazerResultsWasPlayingRef.current = isPlaying;
    if (isPlaying) {
      if (judgeAsLazer) preloadLazerResultsSounds();
      else {
        preloadStableResultsArt();
        void loadStableRankingArt();
      }
      clearLazerResultsTimer();
      stableOutroStartedRef.current = false;
      setLazerResults(null);
      setStableResults(null);
      setEtternaResults(null);
      return;
    }
    // Stable's outro already began off the last note; the replay running
    // out underneath it changes nothing.
    if (!judgeAsLazer && stableOutroStartedRef.current) return;
    const r = rendererRef.current;
    if (!wasPlaying || !r || r.time < r.duration - 1 || r.getFailTime?.() != null) return;
    clearLazerResultsTimer();
    lazerResultsTimerRef.current = window.setTimeout(() => {
      lazerResultsTimerRef.current = null;
      if (judgeAsLazer) setLazerResults(buildLazerResultsScore());
      else openStableResults();
    }, judgeAsLazer ? LAZER_RESULTS_DISPLAY_DELAY_MS : 0);
  }, [isPlaying, judgeAsLazer, buildLazerResultsScore, openStableResults, loadStableRankingArt, clearLazerResultsTimer]);
  // Stable leaves gameplay a fixed moment after the chart's last note, not
  // when the replay's recording runs out (which can be seconds later), so
  // its outro is timed off the notes while the replay is still playing.
  useEffect(() => {
    if (!isPlaying || judgeAsLazer) return;
    const interval = window.setInterval(() => {
      const r = rendererRef.current;
      if (!r || stableOutroStartedRef.current || r.getFailTime?.() != null) return;
      const notesEnd = r.getNotesEndTime?.();
      if (notesEnd == null || notesEnd <= 0) return;
      if (r.time < notesEnd + STABLE_OUTRO_AFTER_LAST_NOTE_MS * (r.getClockRate?.() ?? 1)) return;
      window.clearInterval(interval);
      openStableResults();
    }, 50);
    return () => window.clearInterval(interval);
  }, [isPlaying, judgeAsLazer, openStableResults]);
  useEffect(() => () => clearLazerResultsTimer(), [clearLazerResultsTimer]);
  // A different client or replay is a different play: drop its results.
  useEffect(() => {
    clearLazerResultsTimer();
    setLazerResults(null);
    setStableResults(null);
    setEtternaResults(null);
  }, [judgeAsLazer, replay, clearLazerResultsTimer]);
  // The leaderboard overlay may not have fetched the map's scores; the
  // results screen lays them out beside the play like SoloResultsScreen.
  const lazerResultsBeatmapId = lazerResults ? scoreInfo?.beatmap?.id ?? null : null;
  useEffect(() => {
    if (!lazerResultsBeatmapId || lazerResultsBeatmapId <= 0 || leaderboardScores) return;
    let cancelled = false;
    fetchLiveMapScores(lazerResultsBeatmapId)
      .then((board) => {
        if (!cancelled) setLazerResultsBoard(board);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lazerResultsBeatmapId, leaderboardScores]);
  const lazerResultsLeaderboard = useMemo(
    () => (lazerResultsBoard && lazerResultsBoard.beatmapId === lazerResultsBeatmapId ? replayBoardScores(lazerResultsBoard.entries, watchedBoardScore) : null),
    [lazerResultsBoard, lazerResultsBeatmapId, watchedBoardScore],
  );
  const lazerResultsOthers = useMemo(() => {
    const list = leaderboardScores ?? lazerResultsLeaderboard;
    if (!lazerResults || !list) return [];
    // The performance breakdown needs the SS pp, known here only for the
    // watched play's own mod set.
    const sameMods = (mods: { acronym: string }[]) => mods.map((mod) => mod.acronym).sort().join() === lazerResults.mods.map((mod) => mod.acronym).sort().join();
    return list.map((score, index) => {
      const other = lazerResultsFromApiScore(score, index + 1);
      return sameMods(other.mods) ? { ...other, maxPp: lazerResults.maxPp } : other;
    });
  }, [lazerResults, leaderboardScores, lazerResultsLeaderboard]);
  const lazerResultsMain = useMemo(() => {
    if (!lazerResults) return null;
    const own = lazerResultsOthers.find((other) => other.key === lazerResults.key);
    return own ? { ...lazerResults, position: own.position } : lazerResults;
  }, [lazerResults, lazerResultsOthers]);
  // The chart's MSD at the play's rate and the play's SSR, as Etterna's
  // calc (0.75) gives them; the screen shows dashes until they land. Etterna
  // rates the chart as written, so a Mirror play is flipped back first; the
  // MSD is read the way Etterna reads its song cache.
  const etternaResultsKey = etternaResults ? `${etternaResults.playedAt.getTime()}` : null;
  useEffect(() => {
    if (!etternaResults || !beatmapFileContent || etternaResults.msd != null) return;
    let cancelled = false;
    const { stats } = etternaResults;
    void (async () => {
      try {
        const { analyzeEtternaFromText } = await import("#leoblack/ett/index.js");
        const chartText = etternaHasMirror(etterna?.modifiers) ? mirrorManiaOsuText(beatmapFileContent, stats.keyCount) : beatmapFileContent;
        const options = { keyOverride: stats.keyCount, etternaVersion: "0.75.0", etterna: true };
        const msd = await etternaMsdAtRate(stats.rate, async (rate) => {
          const overall = (await analyzeEtternaFromText(chartText, { ...options, musicRate: rate })).values.Overall;
          if (overall == null) throw new Error("no overall MSD");
          return overall;
        });
        const ssr = await analyzeEtternaFromText(chartText, {
          ...options, musicRate: stats.rate, scoreGoal: Math.min(0.965, Math.max(0, stats.wifeJ4 / 100)),
        });
        if (cancelled) return;
        setEtternaResults((current) => current && `${current.playedAt.getTime()}` === etternaResultsKey
          ? { ...current, msd, ssr: ssr.values.Overall ?? null }
          : current);
      } catch {
        // The screen keeps its dashes.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etternaResultsKey, beatmapFileContent]);
  const closeLazerResults = useCallback(() => {
    setLazerResults(null);
    setStableResults(null);
    setEtternaResults(null);
    // Back on the finished replay the held song fades out as it would have.
    const audio = audioRef.current;
    if (audio && !audio.paused && replayEndAudioFadeActiveRef.current) {
      cancelReplayEndAudioFade(false);
      const hold = holdMusicForResultsRef.current;
      holdMusicForResultsRef.current = () => false;
      startReplayEndAudioFade();
      holdMusicForResultsRef.current = hold;
    }
  }, [cancelReplayEndAudioFade, startReplayEndAudioFade]);
  const watchReplayFromResults = useCallback(() => {
    setLazerResults(null);
    setStableResults(null);
    setEtternaResults(null);
    startPlayback();
  }, [startPlayback]);
  const navigate = useNavigate();
  const watchOtherScoreFromResults = useCallback((other: LazerResultsScore) => {
    const id = Number(other.key.replace(/^score:/, ""));
    if (!Number.isSafeInteger(id) || id <= 0) return;
    setLazerResults(null);
    void navigate({ to: "/replay", search: { scoreId: id } });
  }, [navigate]);

  const togglePlay = () => {
    const r = rendererRef.current;
    // A spectator follows the player's clock; there is nothing to pause.
    if (!r || isLive) return;
    if (isPlaying) {
      cancelReplayEndAudioFade();
      r.pause();
      setIsPlaying(false);
      setPendingPlay(false);
      return;
    }
    // Second click while already queued cancels the pending start
    if (pendingPlay) {
      timestampAutoplayPendingRef.current = false;
      setPendingPlay(false);
      return;
    }
    // Audio is expected but hasn't loaded metadata yet — queue the play.
    if (audioEnabled && audioUrl && !audioReady && !audioError && !audioRef.current?.error) {
      timestampAutoplayPendingRef.current = false;
      setPendingPlay(true);
      return;
    }
    startPlayback();
  };
  // The playfield click handler is memoized, so it reaches the toggle through
  // a ref that always points at the current closure.
  togglePlayRef.current = togglePlay;

  // Start playback once the audio has metadata (or failed, or audio was
  // disabled), whether queued by a user click or a timestamped share link.
  useEffect(() => {
    if (!pendingPlay || isPlaying) return;
    if (audioEnabled && audioUrl && !audioReady && !audioError && !audioRef.current?.error) return;
    const isTimestampAutoplay = timestampAutoplayPendingRef.current;
    timestampAutoplayPendingRef.current = false;
    setPendingPlay(false);
    startPlayback(isTimestampAutoplay);
  }, [pendingPlay, isPlaying, audioEnabled, audioUrl, audioReady, audioError, startPlayback]);

  const toggleAudio = () => {
    if (!audioRef.current) return;
    cancelReplayEndAudioFade();
    if (audioEnabled) {
      audioRef.current.pause();
      setAudioEnabled(false);
    } else {
      // Sync audio to current replay time
      const r = rendererRef.current;
      if (r) audioRef.current.currentTime = r.time / 1000;
      audioRef.current.playbackRate = effectiveRate;
      setAudioPreservesPitch(audioRef.current, audioPreservesPitch);
      shouldResumeAudioRef.current = isPlaying;
      if (isPlaying && audioRef.current.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        shouldResumeAudioRef.current = false;
        audioRef.current.play().catch(() => {});
      }
      setAudioEnabled(true);
    }
  };

  // Master volume: shared by the playbar slider, the mixer, and the wheel
  // over the playbar's volume control.
  const applyVolumeChange = useCallback((nextVolume: number) => {
    const normalized = normalizeReplayVolume(nextVolume);
    volumeRef.current = normalized;
    setVolume(normalized);
    if (normalized > 0) setAudioEnabled(true);
    if (audioRef.current && !replayEndAudioFadeActiveRef.current) audioRef.current.volume = normalized;
  }, []);

  const handleAudioError = () => {
    // A failing blob copy shouldn't kill audio: fall back to streaming from
    // the network and don't retry the blob for this song
    // (audioBlobFetchKeyRef stays set).
    if (audioBlobUrl) {
      audioResyncDoneRef.current = null;
      audioBlobUrlRef.current = null;
      URL.revokeObjectURL(audioBlobUrl);
      setAudioBlobUrl(null);
      return;
    }
    cancelReplayEndAudioFade();
    // The renderer must stop waiting on a media element that can never advance.
    // Keep hitsounds enabled: only the failed song loses control of the clock.
    audioUrlActiveRef.current = false;
    setAudioError(t`Couldn't load the song audio for this replay.`);
    setBuffering(false);
    shouldResumeAudioRef.current = false;
    if (audioRecoveryTimeoutRef.current != null) {
      window.clearTimeout(audioRecoveryTimeoutRef.current);
      audioRecoveryTimeoutRef.current = null;
    }
    audioRef.current?.pause();
  };

  const handleProgressPointerDown = () => {
    const r = rendererRef.current;
    if (!r) return;
    cancelReplayEndAudioFade();
    if (isCanvasFullscreen) showFullscreenChromeTemporarily(false);
    scrubbingRef.current = true;
    scrubResumeOnReleaseRef.current = r.isPlaying;
    if (r.isPlaying) {
      r.pause();
      setIsPlaying(false);
    }
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
  };

  const handleProgressPointerUp = () => {
    const r = rendererRef.current;
    if (!r) {
      scrubbingRef.current = false;
      scrubResumeOnReleaseRef.current = false;
      if (isCanvasFullscreen) showFullscreenChromeTemporarily();
      return;
    }
    scrubbingRef.current = false;
    if (isCanvasFullscreen) showFullscreenChromeTemporarily();
    if (audioRef.current && audioEnabled) {
      audioRef.current.currentTime = r.time / 1000;
      audioRef.current.playbackRate = effectiveRate;
      setAudioPreservesPitch(audioRef.current, audioPreservesPitch);
      audioRef.current.volume = volume;
    }
    if (scrubResumeOnReleaseRef.current) {
      scrubResumeOnReleaseRef.current = false;
      hitsoundPlayerRef.current?.resume();
      r.play();
      setIsPlaying(true);
      if (audioRef.current && audioEnabled) {
        if (audioRef.current.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
          audioRef.current.play().catch(() => {
            shouldResumeAudioRef.current = true;
          });
        } else {
          shouldResumeAudioRef.current = true;
        }
      }
    }
  };

  const handleProgressSeek = (timeMs: number) => {
    rendererRef.current?.seek(timeMs);
    // During an active pointer scrub, don't touch audio — it's synced once on
    // release. Keyboard/accessibility scrubs still go through the audio sync.
    if (!scrubbingRef.current) {
      syncAudioTime(timeMs);
    }
  };

  const skipIntro = () => {
    if (firstNoteTimeMs == null) return;
    handleProgressSeek(Math.max(0, firstNoteTimeMs - 2500));
    // Skipping while paused also resumes; landing right before the first
    // note on a frozen stage would just look broken.
    setPauseMenuVisible(false);
    if (!rendererRef.current?.isPlaying) togglePlayRef.current?.();
  };
  skipIntroActionRef.current = skipIntro;

  // Live spectating: the player's clock drives the stage. It runs `delayMs`
  // behind the latest reading, catches up by seeking when it falls far
  // behind (joining mid-play), runs on to the point the player paused at
  // and holds there, and waits when the stream stalls.
  const liveSeekRef = useRef(handleProgressSeek);
  liveSeekRef.current = handleProgressSeek;
  const liveStartRef = useRef(startPlayback);
  liveStartRef.current = startPlayback;
  const [livePaused, setLivePaused] = useState(false);
  // The spectated player's name where stable's spectator notices say "Host".
  const liveHostName = replayInfo.player?.name ?? null;
  // Lazer counts 3, 2, 1 before it carries on. The stage shows that count the
  // same delay behind the player as everything else, and lets it finish even
  // though the reading that the game moved again lands partway through it.
  const [liveCountdownAt, setLiveCountdownAt] = useState<number | null>(null);
  const [liveFailed, setLiveFailed] = useState(false);
  // Etterna goes from a fail straight to its results screen, graded F: the
  // stage holds on the fail notice a moment, then shows them.
  // Once per fail: a viewer who closes them stays on the stage.
  const etternaFailResultsShownRef = useRef(false);
  if (!liveFailed) etternaFailResultsShownRef.current = false;
  const etternaFailResults = isLive && liveFailed && etterna != null && etternaResults == null;
  useEffect(() => {
    if (!etternaFailResults || etternaFailResultsShownRef.current) return;
    const id = window.setTimeout(() => {
      etternaFailResultsShownRef.current = true;
      openStableResults();
    }, ETTERNA_FAIL_RESULTS_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [etternaFailResults, openStableResults]);
  const liveFailFallbackRef = useRef<number | null>(null);
  // While the stage is in a map's lead-in, the clock it runs on.
  const liveLeadInClockRef = useRef<(() => number | null) | null>(null);
  const liveInLeadInRef = useRef(false);
  // Extra delay on top of the feed's own, in real ms, taken on when the
  // stage could not keep up; and whether this play has started on the stage yet.
  const liveLagRef = useRef(0);
  const liveStartedRef = useRef(false);
  // The stage ran out of data; and which of the map's runs it is in (a real
  // step back in the map starts another).
  const liveStarvedRef = useRef(false);
  const liveRunRef = useRef(0);
  const liveCountdownRef = useRef<{ origin: number; startAt: number } | null>(null);
  // A page nobody has clicked on may not start sound, so a spectator starts
  // muted (always allowed) and the stage runs anyway; one click turns it on.
  const [liveMuted, setLiveMuted] = useState(false);
  const muteLiveAudio = () => {
    const audio = audioRef.current;
    if (!audio || audio.muted) return;
    audio.muted = true;
    setLiveMuted(true);
  };
  const unmuteLiveAudio = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = false;
    setLiveMuted(false);
    hitsoundPlayerRef.current?.resume();
    if (audio.paused && rendererRef.current?.isPlaying) audio.play().catch(() => {});
  };
  const muteLiveAudioRef = useRef(muteLiveAudio);
  muteLiveAudioRef.current = muteLiveAudio;
  // Lazer's "Song progress": how far between the first and last note the play is.
  const livePauseProgress = (): number | null => {
    const r = rendererRef.current;
    const end = r?.getNotesEndTime?.();
    if (!r || firstNoteTimeMs == null || end == null || end <= firstNoteTimeMs) return null;
    return Math.round(Math.max(0, Math.min(1, (r.time - firstNoteTimeMs) / (end - firstNoteTimeMs))) * 100);
  };
  // Live: the song cannot play yet (still loading, or seeking to catch up),
  // so the stage runs on its own clock instead of waiting for it. A song
  // nobody has played before can take the backend several seconds to
  // prepare, and waiting would leave the stage that far behind the player.
  const liveSongHeldRef = useRef(false);
  // How long the song took to be playable after the last seek, in real ms:
  // the next seek aims that far ahead so the song lands where the stage is.
  const liveSongSeekLeadRef = useRef(300);
  const liveSongSeekAtRef = useRef<number | null>(null);
  const liveSongLastSeekRef = useRef(0);
  // How far the song has downloaded, in song ms, and when that last grew.
  const liveSongBufferedRef = useRef({ end: 0, at: 0 });
  useEffect(() => {
    liveSongHeldRef.current = false;
    liveSongSeekAtRef.current = null;
    liveSongLastSeekRef.current = 0;
    liveSongBufferedRef.current = { end: 0, at: performance.now() };
  }, [audioUrl]);
  const liveNudgeRef = useRef(1);
  const liveRateRef = useRef(effectiveRate);
  liveRateRef.current = effectiveRate;
  // The song leads the stage, so the nudge goes to the song; without one, the stage's own speed.
  const liveNudge = (factor: number) => {
    if (liveNudgeRef.current === factor) return;
    liveNudgeRef.current = factor;
    const audio = audioRef.current;
    if (audio && audioEnabledRef.current && audioUrlActiveRef.current && !audio.error) {
      audio.playbackRate = liveRateRef.current * factor;
    }
    if (!audio || !audioEnabledRef.current || !audioUrlActiveRef.current || audio.error || liveSongHeldRef.current) {
      rendererRef.current?.setSpeed?.(factor);
    }
  };
  // While the stage runs, a song that cannot play yet lets go of the stage's
  // clock and stays quiet; once the part where the stage is has downloaded,
  // the song moves there and takes the clock back. A song that downloads
  // slower than it plays (the player's app sending it on a slow connection)
  // stays quiet rather than putting the stage behind.
  const liveHoldSong = (r: { time: number; isPlaying: boolean }, now: number) => {
    const audio = audioRef.current;
    if (!audio || !audioEnabledRef.current || !audioUrlActiveRef.current || audio.error) {
      liveSongHeldRef.current = false;
      return;
    }
    if (!r.isPlaying || liveLeadInClockRef.current != null) return;
    const buffered = audio.buffered;
    const bufferedEnd = buffered.length > 0 ? buffered.end(buffered.length - 1) * 1000 : 0;
    if (bufferedEnd > liveSongBufferedRef.current.end) liveSongBufferedRef.current = { end: bufferedEnd, at: now };
    if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA || audio.seeking) {
      liveSongHeldRef.current = true;
      return;
    }
    if (!liveSongHeldRef.current) return;
    const seekAt = liveSongSeekAtRef.current;
    if (seekAt != null) {
      liveSongSeekAtRef.current = null;
      liveSongSeekLeadRef.current = Math.min(2000, Math.max(150, (now - seekAt) * 1.2));
    }
    const behind = r.time - audio.currentTime * 1000;
    if (behind > 60 * modRate) {
      const to = r.time + liveSongSeekLeadRef.current * modRate;
      let covered = false;
      for (let i = 0; i < buffered.length; i++) {
        if (buffered.start(i) * 1000 <= to && buffered.end(i) * 1000 >= to + 1000 * modRate) covered = true;
      }
      // Not there yet: wait while the download is still coming in, and
      // otherwise ask for that part (a seek is a new request) every few seconds.
      const growing = now - liveSongBufferedRef.current.at < 4000;
      if (!covered && (growing || now - liveSongLastSeekRef.current < 5000)) {
        if (!audio.paused) audio.pause();
        return;
      }
      liveSongLastSeekRef.current = now;
      liveSongSeekAtRef.current = now;
      audio.currentTime = to / 1000;
      if (audio.paused) audio.play().catch(() => {});
      return;
    }
    if (audio.paused) {
      if (typeof navigator !== "undefined" && navigator.userActivation && !navigator.userActivation.hasBeenActive) muteLiveAudioRef.current();
      audio.play().catch(() => {});
      return;
    }
    liveSongHeldRef.current = false;
    rendererRef.current?.setSpeed?.(1);
    audio.playbackRate = liveRateRef.current * liveNudgeRef.current;
  };
  useEffect(() => {
    if (!isLive) return;
    const id = window.setInterval(() => {
      const feed = liveRef.current;
      const r = rendererRef.current;
      const clock = feed?.clockRef.current;
      // Before the player's first reading the stage waits well before the
      // map's start, empty, rather than showing its first notes standing still.
      if (feed && r && !clock && !liveStartedRef.current && r.time > -LIVE_MAX_LEAD_IN_MS) r.seek(-LIVE_MAX_LEAD_IN_MS);
      if (!feed || !r || !clock) return;
      const now = performance.now();
      liveHoldSong(r, now);
      const delay = () => feed.delayMs + liveLagRef.current;
      if (feed.lagRef) feed.lagRef.current = liveLagRef.current;
      // Where the stage belongs: the player's position, `delay` ago. When the
      // map stopped (a pause), the stage still has that delay's worth of play
      // to show before it reaches the same point, then holds there. No
      // reading for a while means the stream stalled, so the target stops too.
      // The stage replays the player's clock `delay` behind: through the
      // same runs and the same stops.
      const position = () => liveClockPosition(clock, now - delay(), modRate);
      // The line moved back under the stage: it was holding more delay than it needs.
      const giveBackLag = () => {
        const aheadMs = (r.time - target()) / modRate;
        if (aheadMs > 400 && liveLagRef.current > 0) liveLagRef.current -= Math.min(liveLagRef.current, aheadMs);
      };
      // A fail stops the player's clock for good at the fail point, which the
      // stage reaches `delay` later and stops at too. Without a known point,
      // where the player stood when the game said so.
      let failAt = feed.failTimeRef?.current ?? null;
      if (failAt != null || !feed.failed) liveFailFallbackRef.current = null;
      else failAt = liveFailFallbackRef.current ??= liveClockPosition(clock, now, modRate)?.time ?? r.time;
      const target = () => Math.min(position()?.time ?? 0, failAt ?? Infinity);
      const here = position();
      // A stop: the player's map stood still there, or the data so far ends there.
      const stop = here && !here.segment.moving ? here.segment
        : here?.held ? { at: now, time: here.time, moving: false, paused: false } : null;
      // The player's map really went back (nothing else takes the stage back, but a pause).
      const run = here?.segment.run ?? 0;
      if (here && run > liveRunRef.current && liveStartedRef.current && target() >= 0) {
        liveStarvedRef.current = false;
        liveSeekRef.current(target());
      }
      liveRunRef.current = run;
      // Late by a little (the chart or the song took a while to load, the tab
      // stalled): keep that as extra delay rather than jumping the stage.
      // Late by a lot (opened in the middle of a play): go to where it is now.
      const settle = () => {
        const behindMs = (target() - r.time) / modRate;
        if (behindMs + liveLagRef.current <= LIVE_MAX_LAG_MS || (liveStartedRef.current && clock.ended === true)) {
          liveLagRef.current += behindMs;
        } else {
          liveLagRef.current = 0;
          liveSeekRef.current(Math.max(0, target()));
        }
      };
      // The game can name a fail point a little past its last reading; with
      // the play over, the stage holding at the end of the data is there.
      const failed = failAt != null && (r.time >= failAt - 15 * modRate
        || (feed.failed && here?.held === true && r.time >= here.time - 40 * modRate));
      setLiveFailed(failed);
      if (failed) {
        if (r.isPlaying) {
          r.pause();
          audioRef.current?.pause();
          setIsPlaying(false);
        }
        // A fail the game confirms only later (Easy waits to see the bar
        // stay empty) finds the stage past it: back to where it happened.
        if (failAt != null && r.time > failAt + 40 * modRate && r.time - failAt < 5_000 * modRate) liveSeekRef.current(failAt);
        return;
      }
      // The lead-in: the map has started but its song has not. The stage runs
      // on the player's clock until 0:00, where the song takes over.
      // The first reading is past 0:00 (no lead-in, or joined mid-play): the
      // stage leaves its wait before the start without counting it as lag.
      if (!liveStartedRef.current && r.time < 0 && target() >= 0) r.seek(0);
      // A stop in the lead-in holds the stage there, since it runs on that clock.
      if (target() < 0) {
        liveLeadInClockRef.current = () => {
          const c = liveRef.current?.clockRef.current;
          const at = c ? liveClockPosition(c, performance.now() - delay(), modRate)?.time ?? null : null;
          return at != null && at < 0 ? at : null;
        };
        setLivePaused(stop != null && stop.paused && r.time >= stop.time - 15 * modRate);
        if (stop == null && (!liveInLeadInRef.current || !r.isPlaying)) {
          liveInLeadInRef.current = true;
          liveStartedRef.current = true;
          r.seek(Math.max(-LIVE_MAX_LEAD_IN_MS, target()));
          r.play();
        }
        return;
      }
      liveLeadInClockRef.current = null;
      if (liveInLeadInRef.current) {
        // 0:00: hand the stage to the song.
        liveInLeadInRef.current = false;
        if (r.time < 0) r.seek(0);
        if (typeof navigator !== "undefined" && navigator.userActivation && !navigator.userActivation.hasBeenActive) muteLiveAudioRef.current();
        liveStartRef.current(false);
        return;
      }
      // Stable says it paused late, so the stage can be past the pause point
      // by the time it knows; it steps back to it, under the pause notice.
      // Running out of data is not a pause: the stage holds where it stands.
      if (stop != null && stop.paused && r.time > stop.time + 40 * modRate && r.time - stop.time < 3_000 * modRate) {
        if (r.isPlaying) {
          r.pause();
          audioRef.current?.pause();
          setIsPlaying(false);
          liveNudge(1);
        }
        liveSeekRef.current(stop.time);
      }
      const barrier = liveClockBarrier(clock, now - delay(), modRate);
      const atPausePoint = (stop != null && r.time >= stop.time - 15 * modRate)
        || (barrier != null && r.time >= barrier.time - 15 * modRate);
      const countdown = liveCountdownRef.current;
      if (clock.paused && clock.resumingAt != null) {
        if (countdown?.origin !== clock.resumingAt) {
          liveCountdownRef.current = { origin: clock.resumingAt, startAt: clock.resumingAt + delay() };
        }
      } else if (countdown && ((clock.paused && clock.localAt > countdown.origin) || now > countdown.startAt + 3000)) {
        // Paused again before the count ran out, or the count is long over.
        liveCountdownRef.current = null;
      }
      const counting = liveCountdownRef.current != null && now >= liveCountdownRef.current.startAt;
      setLiveCountdownAt(counting ? liveCountdownRef.current!.startAt : null);
      // The notice only for a pause the game reported, not a clock that stood still for a moment.
      setLivePaused(stop != null && r.time >= stop.time - 15 * modRate && stop.paused && !counting);
      if (r.isPlaying) {
        // Sound refused after the start (no click yet): carry on muted.
        const audio = audioRef.current;
        if (audio && audio.paused && !audio.muted && audioEnabledRef.current && audioUrlActiveRef.current && !audio.error
          && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && !liveSongHeldRef.current) {
          muteLiveAudioRef.current();
          audio.play().catch(() => {});
        }
        if (atPausePoint) {
          liveStarvedRef.current = barrier != null && !barrier.stop;
          r.pause();
          setIsPlaying(false);
          liveNudge(1);
          return;
        }
        giveBackLag();
        const gap = target() - r.time;
        if (gap < -400 * modRate) {
          // Ahead of the player's data: wait for it.
          r.pause();
          setIsPlaying(false);
          liveNudge(1);
        } else if (gap > 600 * modRate) {
          settle();
          liveNudge(1);
        } else {
          // Readings are a few tens of ms off each; the stage keeps its own
          // steady clock and only leans half a percent faster or slower when
          // it has drifted well away from them, until it is close again. Any
          // more and the song's pitch audibly wanders.
          const leaning = liveNudgeRef.current;
          liveNudge(gap > 120 * modRate ? 1.005
            : gap < -120 * modRate ? 0.995
              : Math.abs(gap) < 30 * modRate || (leaning > 1) !== (gap > 0) ? 1
                : leaning);
        }
        return;
      }
      if (atPausePoint) {
        // Held at the player's pause: extra delay from loading late goes
        // here, where nothing plays, so the stage is back to its usual
        // distance behind when the player carries on.
        if (here && !here.segment.moving) liveLagRef.current = 0;
        return;
      }
      // Not running: before the first note of the play, waiting for the
      // player's data, or just let go of a pause.
      giveBackLag();
      const gap = target() - r.time;
      if (gap < 20 * modRate || r.time >= r.duration - 1) return;
      // Out of data a moment ago: carrying on at the first of it would stop
      // again at once, so it builds up first. The wait becomes extra delay,
      // which is what keeps the next late batch from stopping the stage.
      if (liveStarvedRef.current && liveStartedRef.current) {
        if (!feed.failed && barrier != null && !barrier.stop && barrier.time - r.time < (LIVE_REBUFFER_MS + 150) * modRate) return;
        // Too far behind and the stage skips on instead, short of the end of
        // the data; a play that is over is all here, so it plays out.
        let lag = liveLagRef.current + ((here?.line ?? target()) - r.time) / modRate;
        if (lag > LIVE_MAX_LAG_MS && clock.ended !== true) {
          const newest = liveClockPosition(clock, now - feed.delayMs, modRate);
          if (newest) {
            const to = Math.max(r.time, Math.min(newest.time, clock.dataTime - LIVE_REBUFFER_MS * modRate));
            lag = Math.min(LIVE_MAX_LAG_MS, (newest.line - to) / modRate);
            liveSeekRef.current(Math.max(0, to));
          }
        }
        liveLagRef.current = Math.max(0, lag);
      }
      liveStarvedRef.current = false;
      // The first start of a play is from where the stage stands (its
      // beginning), however late the stage got ready.
      if (!liveStartedRef.current || gap > 1500 * modRate) settle();
      liveStartedRef.current = true;
      if (typeof navigator !== "undefined" && navigator.userActivation && !navigator.userActivation.hasBeenActive) muteLiveAudioRef.current();
      liveStartRef.current(false);
    }, 100);
    return () => window.clearInterval(id);
  }, [isLive, modRate]);

  // New frames are judged in as they arrive, a few times a second, without
  // touching the stage's clock.
  useEffect(() => {
    if (!isLive) return;
    let built = "";
    const id = window.setInterval(() => {
      const feed = liveRef.current;
      const r = rendererRef.current;
      if (!feed || !r?.setLiveFrames) return;
      const notes = feed.notesRef?.current ?? null;
      const version = `${feed.framesVersionRef.current}:${feed.healthRef.current.length}:${notes ? feed.notesVersionRef?.current ?? 0 : 0}:${feed.etternaRecordedVersionRef?.current ?? 0}`;
      if (version === built) return;
      built = version;
      if (feed.etternaRecordedRef) r.setEtternaRecorded?.(feed.etternaRecordedRef.current);
      r.setLiveFrames([...feed.framesRef.current], feed.healthRef.current, notes ?? undefined);
    }, 250);
    return () => window.clearInterval(id);
  }, [isLive]);

  const resumeFromPauseMenu = () => {
    setPauseMenuVisible(false);
    if (!rendererRef.current?.isPlaying) togglePlayRef.current?.();
  };
  const restartFromPauseMenu = () => {
    setPauseMenuVisible(false);
    handleProgressSeek(0);
    if (!rendererRef.current?.isPlaying) togglePlayRef.current?.();
  };

  // A skin that ships pause-continue/retry/back gets its own pause screen,
  // the same three actions wearing the skin's art. Anything short of the full
  // set keeps the built-in menu rather than a half-drawn one.
  const skinPauseMenu = (() => {
    const stage = getReplaySkinProfile(activeSkinSettings, replay.keyCount).assets.stage;
    if (!stage.pauseContinue || !stage.pauseRetry || !stage.pauseBack) return null;
    return {
      overlay: stage.pauseOverlay,
      // The art carries the wording; the label is only what a screen reader
      // announces, so it is the one part that translates.
      buttons: [
        { key: "continue", label: t`Resume this map`, asset: stage.pauseContinue, onClick: resumeFromPauseMenu },
        { key: "retry", label: t`Try this again`, asset: stage.pauseRetry, onClick: restartFromPauseMenu },
        { key: "back", label: t`Back to menu`, asset: stage.pauseBack, onClick: onClear },
      ],
    };
  })();

  // Starts a local export and hands it to the app-level manager, which owns
  // it from here: this route can unmount, the user can open another replay,
  // and the job keeps its own renderer, assets, and settings.
  const startReplayVideoExport = useCallback((options: ReplayVideoExportOptions) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const manager = getReplayExportManager();
    if (manager.isBusy) return;

    const replayDurationMs = Math.max(0, renderer.duration);
    const range = resolveExportRange(
      options.kind === "full"
        ? { kind: "full" }
        : options.kind === "clip"
          ? {
              kind: "clip",
              atMs: renderer.time,
              outputSeconds: options.durationSeconds ?? DEFAULT_EXPORT_CLIP_SECONDS,
            }
          : { kind: "custom", startMs: options.startTimeMs ?? 0, endMs: options.endTimeMs ?? 0 },
      replayDurationMs,
      effectiveRate,
    );
    if (range.endMs - range.startMs < MIN_EXPORT_RANGE_MS) return;

    const songTitle = scoreInfo?.beatmapset?.title ?? "";
    const difficultyName = scoreInfo?.beatmap?.version ?? "";
    // Everything below is read once, here. Nothing in the job reaches back
    // into this component afterwards.
    const capture: ReplayExportCapture = {
      scoreId: scoreInfo?.id ?? null,
      beatmapId: scoreInfo?.beatmap?.id ?? null,
      beatmapsetId: effectiveBeatmapsetId ?? null,
      beatmapChecksum: replay.header.beatmapHash ?? null,
      uploadId: null,
      playerName: replay.header.playerName || scoreInfo?.user?.username || "player",
      songTitle,
      difficultyName,

      replayFrames: replay.frames,
      lifeBarFrames: replay.lifeBarFrames,
      keyCount: replay.keyCount,
      replayDurationMs,

      notes: beatmap?.notes ?? [],
      timingPoints: beatmap?.timingPoints,
      scrollVelocities: beatmap?.scrollVelocities,
      od: beatmap?.od ?? null,
      isConvert: (scoreInfo?.beatmap?.convert ?? false) || (beatmap?.isConvert ?? false),
      expectedCounts: rendererExpectedCounts,
      realTotalScore: rendererRealTotalScore,
      initialCombo: 0,

      isLazer: judgeAsLazer,
      legacyReplayFrameRounding: !sourceIsLazer,
      mods: rendererMods.map((mod) => (typeof mod === "string"
        ? { acronym: mod }
        : { acronym: mod.acronym ?? "", ...(mod.settings ? { settings: mod.settings } : {}) })),
      modRate,
      userSpeed: speed,
      effectiveRate,
      pitchPreserved: audioPreservesPitch,

      bgDim,
      blackPlayfield,
      scrollSpeed,
      showInputOverlay,
      inputOverlayOnly,
      inputOverlayColor,
      inputOverlayKeyHistory,
      missThumbHand,
      skinSettings: activeSkinSettings,
      overlaySettings: renderer.getOverlaySettingsSnapshot?.({ resolveLayout: true }) ?? overlaySettings,
      viewport: renderer.getViewportSnapshot?.(),

      leaderboard: rendererLeaderboardRef.current,
      leaderboardPlayerName: leaderboardPlayerNameRef.current,
      leaderboardOptions: leaderboardOptionsRef.current,
      leaderboardVisible: leaderboardVisibleRef.current,
      replayInfo: replayInfoRef.current,
      storyboard: storyboardActive ? storyboardRef.current?.data ?? null : null,
      storyboardEnabled: storyboardActive,

      audioEnabled,
      songVolume: volume,
      hitsoundsEnabled: audioSettings.hitsoundsEnabled,
      beatmapHitsounds: audioSettings.beatmapHitsounds,
      beatmapHitsoundVolume: audioSettings.beatmapHitsoundVolume,
      keypressHitsounds: audioSettings.keypressHitsounds,
      keypressHitsoundVolume: audioSettings.keypressHitsoundVolume,
      comboBreakSound: audioSettings.comboBreakSound,
      hitsoundSamples: hitsoundPlayerRef.current?.snapshotSamples() ?? new Map(),

      songUrl: audioUrl,
      backgroundUrls: [beatmapBackgroundUrl, bgSrc, coverProxyUrl, coverUrl],

      locale,
    };

    const spec = buildReplayExportSpec(capture, {
      preset: options.preset,
      layout: options.layout,
      encodingMode: options.encodingMode,
      videoBitrate: options.videoBitrate,
      startMs: range.startMs,
      endMs: range.endMs,
      includeAudio: true,
    });
    const title = songTitle
      ? `${songTitle}${difficultyName ? ` [${difficultyName}]` : ""}`
      : capture.playerName;

    const begin = (target: ReplayExportDestinationTarget) => {
      try {
        // A local .osr has nothing in the query to come back to.
        const replayPath = window.location.search ? `${window.location.pathname}${window.location.search}` : null;
        manager.start({ spec, capture, target, title, replayPath, share: options.share === true });
        // Avoid running the live replay alongside its export renderer. The
        // user can resume it manually; cancelling the picker never pauses it.
        if (rendererRef.current === renderer && renderer.isPlaying) togglePlayRef.current?.();
      } catch {
        // The only synchronous failure is the busy guard, and the panel is
        // already showing the job that holds the slot.
      }
    };

    if (options.share) {
      // A video that is only going to be a link renders into the browser's
      // private storage: no save dialog, nothing left in the user's folders.
      void requestScratchExportFileHandle()
        .then((handle) => begin(handle ? { kind: "file", handle } : { kind: "buffer" }));
      return;
    }
    if (!supportsFileSystemAccess()) {
      begin({ kind: "buffer" });
      return;
    }
    // Opened straight from the click: awaiting anything first would spend the
    // transient activation the picker needs.
    void requestExportFileHandle(spec.filename, "mp4")
      .then((handle) => {
        // A dismissed picker is an ordinary cancellation, not a failure.
        if (handle) begin({ kind: "file", handle });
      })
      .catch(() => begin({ kind: "buffer" }));
  }, [
    audioEnabled,
    audioSettings,
    audioUrl,
    audioPreservesPitch,
    beatmap,
    beatmapBackgroundUrl,
    bgDim,
    bgSrc,
    blackPlayfield,
    coverProxyUrl,
    coverUrl,
    effectiveBeatmapsetId,
    effectiveRate,
    inputOverlayColor,
    inputOverlayKeyHistory,
    inputOverlayOnly,
    judgeAsLazer,
    locale,
    missThumbHand,
    modRate,
    overlaySettings,
    rendererExpectedCounts,
    rendererMods,
    rendererRealTotalScore,
    replay,
    scoreInfo,
    scrollSpeed,
    showInputOverlay,
    activeSkinSettings,
    sourceIsLazer,
    speed,
    storyboardActive,
    volume,
  ]);

  useEffect(() => {
    // Development-only automation hook. It starts the same local job the
    // button does; there is no server render behind it.
    if (!import.meta.env.DEV) return;
    window.__maniaHubExportReplayVideo = (options) => {
      startReplayVideoExport(options);
    };
    return () => {
      if (window.__maniaHubExportReplayVideo) delete window.__maniaHubExportReplayVideo;
    };
  }, [startReplayVideoExport]);

  const fullscreenChromeVisible = isCanvasFullscreen && showFullscreenChrome;
  const mobileFullscreenButtonVisible = !isCanvasFullscreen && showFullscreenChrome;
  const stageCursorHidden = isPlaying && stageCursorIdle;

  // One set of controls, two mounts: a card in the page flow on phones, the
  // osu!-style overlay playbar inside the stage from sm up.
  const renderReplayControls = (variant: "card" | "overlay") => (
    <ReplayControls
      variant={variant}
      live={isLive}
      rendererRef={rendererRef}
      heatmap={keypressHeatmap}
      audioUrl={audioUrl}
      audioError={audioError}
      isPlaying={isPlaying}
      buffering={buffering}
      pendingPlay={pendingPlay}
      speed={speed}
      modRate={modRate}
      audioEnabled={audioEnabled}
      volume={volume}
      beatmapHitsoundsAvailable={hasBeatmapHitsounds}
      beatmapHitsoundsOn={audioSettings.hitsoundsEnabled && audioSettings.beatmapHitsounds}
      beatmapHitsoundVolume={audioSettings.beatmapHitsoundVolume}
      keypressHitsoundsOn={audioSettings.hitsoundsEnabled && audioSettings.keypressHitsounds}
      keypressHitsoundVolume={audioSettings.keypressHitsoundVolume}
      showInputOverlay={showInputOverlay}
      inputOverlayOnly={inputOverlayOnly}
      inputOverlayKeyHistory={inputOverlayKeyHistory}
      inputOverlayColor={inputOverlayColor}
      keypressOverlayEnabled={overlaySettings.keypresses.enabled}
      skinSettingsOpen={skinSettingsOpen}
      skinSettingsLoading={skinSettingsLoading}
      skinSettingsLoadFailed={skinSettingsLoadFailed}
      onPreloadSkinSettings={preloadReplaySkinSettingsModal}
      scrollSpeed={scrollSpeed}
      bgDim={bgDim}
      blackPlayfield={blackPlayfield}
      storyboardOn={storyboardEnabled}
      storyboardLoading={storyboardStatus === "loading"}
      ownerSkinAvailable={ownerSkin != null}
      ownerSkinOn={ownerSkinApplied}
      ownerSkinName={ownerSkin?.record.skin.name ?? null}
      onToggleOwnerSkin={() => setOwnerSkinApplied((value) => !value)}
      videoExportBusy={replayExportBusy}
      videoExportCanSaveToFile={exportCanSaveToFile}
      videoExportCanShare={exportCanShare}
      videoExportCanShareToFile={exportCanShareToFile}
      shareUrl={shareUrl ?? null}
      onTogglePlay={togglePlay}
      onToggleFullscreen={toggleReplayFullscreen}
      onExportVideo={startReplayVideoExport}
      videoExportDraft={videoExportDraft}
      onVideoExportDraftChange={setVideoExportDraft}
      onSetSpeed={(nextSpeed) => {
        setSpeed(nextSpeed);
        rendererRef.current?.setSpeed(nextSpeed);
        if (audioRef.current) {
          audioRef.current.playbackRate = nextSpeed * modRate;
          setAudioPreservesPitch(audioRef.current, audioPreservesPitch);
        }
      }}
      onToggleAudio={toggleAudio}
      onSetVolume={applyVolumeChange}
      onSetBeatmapHitsoundVolume={(nextVolume) => {
        const normalized = Math.max(0, Math.min(1, nextVolume));
        setAudioSettings((current) => ({
          ...current,
          beatmapHitsoundVolume: normalized,
          // Dragging the slider up from "off" re-enables the channel.
          ...(normalized > 0 ? { beatmapHitsounds: true, hitsoundsEnabled: true } : {}),
        }));
      }}
      onToggleBeatmapHitsounds={() => {
        setAudioSettings((current) => {
          const nextOn = !(current.hitsoundsEnabled && current.beatmapHitsounds);
          return {
            ...current,
            beatmapHitsounds: nextOn,
            hitsoundsEnabled: nextOn ? true : current.hitsoundsEnabled,
          };
        });
      }}
      onSetKeypressHitsoundVolume={(nextVolume) => {
        const normalized = Math.max(0, Math.min(1, nextVolume));
        setAudioSettings((current) => ({
          ...current,
          keypressHitsoundVolume: normalized,
          ...(normalized > 0 ? { keypressHitsounds: true, hitsoundsEnabled: true } : {}),
        }));
      }}
      onToggleKeypressHitsounds={() => {
        setAudioSettings((current) => {
          const nextOn = !(current.hitsoundsEnabled && current.keypressHitsounds);
          return {
            ...current,
            keypressHitsounds: nextOn,
            hitsoundsEnabled: nextOn ? true : current.hitsoundsEnabled,
          };
        });
      }}
      onToggleInputOverlay={() => setShowInputOverlay((value) => !value)}
      onToggleInputOverlayOnly={() => setInputOverlayOnly((value) => !value)}
      onToggleInputOverlayKeyHistory={() => setInputOverlayKeyHistory((value) => !value)}
      onSetInputOverlayColor={(color) => setInputOverlayColor(normalizeReplayInputColor(color))}
      onOpenSkinSettings={openSkinEditor}
      onSetScrollSpeed={(nextSpeed) => {
        const normalized = normalizeReplayScrollSpeed(nextSpeed);
        scrollSpeedUserOverrideRef.current = true;
        applyScrollSpeed(normalized, true);
        rendererRef.current?.setScrollSpeed(normalized);
      }}
      onSetBgDim={(nextDim) => {
        const normalized = normalizeReplayBackgroundDim(nextDim);
        setBgDim(normalized);
        rendererRef.current?.setBackgroundDim(normalized);
      }}
      onToggleBlackPlayfield={() => setBlackPlayfield((value) => !value)}
      onToggleStoryboard={() => setStoryboardEnabled((value) => !value)}
      onPointerDown={handleProgressPointerDown}
      onPointerUp={handleProgressPointerUp}
      onSeek={handleProgressSeek}
      onContextMenu={() => {}}
    />
  );

  return (
    // Phones stack the stage and the cards below it with breathing room; on
    // desktop the info strip is welded to the stage, so no gap there.
    <div className="space-y-3 sm:space-y-0">
      {/* Stage: canvas + (mobile) transport strip. Pinned under the 60px navbar
          on phones so scrolling and the browser chrome hiding/reappearing never
          move it; the info and settings cards scroll underneath. While
          fullscreen the wrapper must stay unpositioned: a z-indexed sticky
          ancestor would trap the pseudo-fullscreen overlay's z-[100] inside a
          z-30 stacking context, putting it under the z-50 navbar. */}
      <div className={isCanvasFullscreen ? undefined : "sticky top-[60px] z-30 sm:static sm:z-auto"}>
      <div
        ref={canvasContainerRef}
        data-replay-fullscreen={isCanvasFullscreen ? "true" : undefined}
        onPointerMove={handleReplayCanvasPointerMove}
        onPointerUp={handleReplayCanvasPointerUp}
        onPointerLeave={handleReplayCanvasPointerLeave}
        // isolate: the stage's own layers (the z-60 results screens among them)
        // stack inside it, so the navbar's dropdowns and their dim (z-40/50)
        // open over the stage instead of under it.
        className={`group/replay-canvas relative isolate overflow-hidden bg-[#0a0a18] ${
          isCanvasFullscreen
            ? `${isPseudoFullscreen ? "fixed inset-0 z-[100]" : ""} h-[100dvh] w-screen max-w-none rounded-none border-0`
            : "border-y border-osu-b3/20 sm:border-0"
        }${stageCursorHidden ? " cursor-none" : ""}`}
        style={isCanvasFullscreen ? { width: "100vw", height: "100dvh", maxWidth: "none" } : undefined}
      >
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: "linear-gradient(180deg, #0a0a18 0%, #1a1016 50%, #0c0c14 100%)" }}
        />
        <AnimatePresence>
          {bgSrc && !storyboardActive && (
            <motion.img
              key={bgSrc}
              src={bgSrc}
              alt=""
              className="absolute inset-0 h-full w-full scale-[1.02] object-cover pointer-events-none select-none"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.6, ease: "easeInOut" }}
            />
          )}
        </AnimatePresence>
        {/* While a storyboard is active the canvas is opaque and draws its
            own background and dim, so the DOM layers stand down. */}
        {!storyboardActive && (
          <div
            className="absolute inset-0 pointer-events-none bg-black transition-opacity"
            style={{ opacity: bgDim / 100 }}
          />
        )}
        <canvas
          // A canvas that has hosted a (now destroyed) WebGL context can't get
          // a fresh one, so the client what-if toggle must remount the node;
          // every other renderer rebuild already gets a new canvas via the
          // loading-screen unmount.
          key={judgeAsLazer ? "stage-lazer" : "stage-stable"}
          ref={canvasRef}
          onPointerDown={handleReplayCanvasPointerDown}
          onPointerUp={handleCanvasTogglePointerUp}
          onContextMenu={handleCanvasContextMenu}
          // Hidden, not unmounted, while either selected skin is on its way:
          // the renderer needs the node, it just must not paint fallback bars
          // for a beat first.
          className={`relative z-10 w-full ${skinStageHold ? "invisible" : ""} ${
            isCanvasFullscreen
              ? "h-[100dvh] min-h-0 max-h-none"
              : // svh (not dvh) on phones: the small-viewport height ignores the
                // browser chrome collapsing on scroll, so the stage never resizes.
                // 172px = 60px navbar + 48px transport strip + a peek of the cards
                // below to hint that the page scrolls.
                // From sm up the stage is the whole viewport minus the 60px
                // navbar, like being ingame.
                "h-[calc(100svh-172px)] min-h-[360px] max-h-[540px] sm:h-[calc(100dvh-60px)] sm:min-h-[420px] sm:max-h-none"
          }`}
        />
        <ReplayBufferingIndicator loading={pendingPlay || (isPlaying && buffering)} />
        {!isCanvasFullscreen && (
          <button
            type="button"
            onClick={onClear}
            aria-label={t`Back to replay browser`}
            className={`absolute left-2 top-2 z-30 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white/85 transition-opacity active:scale-95 sm:hidden ${
              mobileFullscreenButtonVisible ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <button
          type="button"
          onClick={toggleReplayFullscreen}
          aria-label={isCanvasFullscreen ? t`Exit fullscreen` : t`Enter fullscreen`}
          title={isCanvasFullscreen ? t`Exit fullscreen` : t`Fullscreen`}
          className={`absolute bottom-3 right-3 z-30 h-8 w-8 cursor-pointer items-center justify-center rounded-sm text-white/70 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:bg-white/10 hover:text-white hover:opacity-100 focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/50 active:scale-95 sm:h-9 sm:w-9 ${
            isCanvasFullscreen
              ? fullscreenChromeVisible ? "flex opacity-90" : "flex opacity-0"
              : // Phones enter fullscreen from the transport strip; on sm+ the
                // overlay playbar carries the fullscreen toggle instead.
                "hidden"
          }`}
          style={isCanvasFullscreen ? {
            bottom: "max(0.75rem, env(safe-area-inset-bottom))",
            right: "max(0.75rem, env(safe-area-inset-right))",
          } : undefined}
        >
          {isCanvasFullscreen ? <Minimize2 className="h-[18px] w-[18px]" /> : <Maximize2 className="h-[18px] w-[18px]" />}
        </button>
        {overlayMenu && (
          <div
            ref={overlayMenuRef}
            className={`absolute z-[40] max-h-[calc(100%-16px)] ${overlayMenu.targetId === "media" ? "w-64" : "w-44"} overflow-y-auto overflow-x-hidden overscroll-contain border border-white/10 bg-[#0b0b11] py-1`}
            style={overlayMenuPosition ?? { left: overlayMenu.x, top: overlayMenu.y, visibility: "hidden" }}
            onContextMenu={(event) => event.preventDefault()}
          >
            {overlayMenu.targetId ? (
              <>
                {overlayMenu.targetId === "leaderboard" && judgeAsLazer && (
                  <div className="border-b border-white/10 px-3 py-2 text-white/85" onKeyDown={(event) => event.stopPropagation()}>
                    <ReplayLeaderboardControls
                      placement={overlaySettings.leaderboard}
                      onChange={(patch) => {
                        const current = overlaySettingsRef.current;
                        applyOverlaySettings({ ...current, leaderboard: { ...current.leaderboard, ...patch } });
                      }}
                    />
                  </div>
                )}
                {overlayMenu.targetId === "playerInfo" && (
                  <div className="border-b border-white/10 px-3 py-2 text-white/85" onKeyDown={(event) => event.stopPropagation()}>
                    <ReplayPlayerInfoControls
                      placement={overlaySettings.playerInfo}
                      onChange={(patch) => {
                        const current = overlaySettingsRef.current;
                        applyOverlaySettings({ ...current, playerInfo: { ...current.playerInfo, ...patch } });
                      }}
                    />
                  </div>
                )}
                {overlayMenu.targetId === "mapInfo" && (
                  <div className="border-b border-white/10 px-3 py-2 text-white/85" onKeyDown={(event) => event.stopPropagation()}>
                    <ReplayMapInfoControls
                      placement={overlaySettings.mapInfo}
                      onChange={(patch) => {
                        const current = overlaySettingsRef.current;
                        applyOverlaySettings({ ...current, mapInfo: { ...current.mapInfo, ...patch } });
                      }}
                    />
                  </div>
                )}
                {overlayMenu.targetId === "media" && (
                  <div className="border-b border-white/10 px-3 py-2 text-white/85" onKeyDown={(event) => event.stopPropagation()}>
                    <ReplayCustomMediaControls
                      placement={overlaySettings.media}
                      onChange={(patch) => {
                        const current = overlaySettingsRef.current;
                        applyOverlaySettings({ ...current, media: { ...current.media, ...patch } });
                      }}
                    />
                  </div>
                )}
                {overlayMenu.targetId === "replayMaster" && (
                  <div className="border-b border-white/10 px-3 py-2 text-white/85" onKeyDown={(event) => event.stopPropagation()}>
                    <ReplayMasterOverlayControls
                      placement={overlaySettings.replayMaster}
                      onChange={(patch) => {
                        const current = overlaySettingsRef.current;
                        applyOverlaySettings({ ...current, replayMaster: { ...current.replayMaster, ...patch } });
                      }}
                    />
                  </div>
                )}
                {(overlayMenu.targetId === "keypresses" || overlayMenu.targetId === "keypressesRight") && (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleOverlayOptionFromMenu("keypresses", "splitHands")}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <Check
                        className={`h-3.5 w-3.5 text-osu-pink ${overlaySettings.keypresses.splitHands === true ? "" : "invisible"}`}
                        aria-hidden="true"
                      />
                      <Trans>Split hands</Trans>
                    </button>
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {overlayMenu.targetId === "handAccuracy" && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Style</Trans></div>
                    {REPLAY_HAND_ACCURACY_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setHandAccuracyStyleFromMenu(style)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${handAccuracyStyle === style ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_HAND_ACCURACY_STYLE_LABELS[style])}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {overlayMenu.targetId === "misses" && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Style</Trans></div>
                    {REPLAY_MISS_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setMissStyleFromMenu(style)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${missStyle === style ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_MISS_STYLE_LABELS[style])}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {overlayMenu.targetId === "columnStats" && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Style</Trans></div>
                    {REPLAY_COLUMN_STAT_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setColumnStatStyleFromMenu(style)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${columnStatStyle === style ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_COLUMN_STAT_STYLE_LABELS[style])}
                      </button>
                    ))}
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Shows</Trans></div>
                    {REPLAY_COLUMN_STAT_METRICS.map((metric) => (
                      <button
                        key={metric}
                        type="button"
                        onClick={() => setColumnStatMetricFromMenu(metric)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${columnStatMetric === metric ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_COLUMN_STAT_METRIC_LABELS[metric])}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                    <button
                      type="button"
                      onClick={() => toggleOverlayOptionFromMenu("columnStats", "vertical")}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <Check
                        className={`h-3.5 w-3.5 text-osu-pink ${overlaySettings.columnStats.vertical === true ? "" : "invisible"}`}
                        aria-hidden="true"
                      />
                      <Trans>Vertical</Trans>
                    </button>
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {overlayMenu.targetId === "hitError" && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Style</Trans></div>
                    {REPLAY_HIT_ERROR_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setHitErrorStyleFromMenu(style)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${hitErrorStyle === style ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_HIT_ERROR_STYLE_LABELS[style])}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {overlayMenu.targetId === "judgements" && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Layout</Trans></div>
                    {REPLAY_JUDGEMENT_LAYOUTS.map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setJudgementLayoutFromMenu(style)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${judgementLayout === style ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {i18n._(REPLAY_JUDGEMENT_LAYOUT_LABELS[style])}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                {(overlayMenu.targetId === "misses" || overlayMenu.targetId === "handAccuracy") && thumbLaneAvailable && (
                  <>
                    <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Middle lane thumb</Trans></div>
                    {(["left", "right"] as const).map((hand) => (
                      <button
                        key={hand}
                        type="button"
                        onClick={() => {
                          applyMissThumbHand(hand);
                          setOverlayMenu(null);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                      >
                        <Check
                          className={`h-3.5 w-3.5 text-osu-pink ${missThumbHand === hand ? "" : "invisible"}`}
                          aria-hidden="true"
                        />
                        {hand === "left" ? <Trans>Left thumb</Trans> : <Trans>Right thumb</Trans>}
                      </button>
                    ))}
                    <div className="my-1 h-px bg-white/10" />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    rendererRef.current?.resetOverlaySize?.(overlayMenu.targetId!);
                    setOverlayMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <Trans>Reset size</Trans>
                </button>
                {isReplayStageArtOverlay(overlayMenu.targetId) && (
                  <button
                    type="button"
                    onClick={() => {
                      rendererRef.current?.resetOverlayPlacement?.(overlayMenu.targetId!);
                      setOverlayMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <Trans>Back to skin position</Trans>
                  </button>
                )}
                {isReplayOverlayStackable(overlayMenu.targetId) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        applyOverlaySettings(restackReplayOverlay(overlaySettingsRef.current, overlayMenu.targetId!, true));
                        setOverlayMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <BringToFront className="h-3.5 w-3.5" aria-hidden="true" />
                      <Trans>Bring to front</Trans>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        applyOverlaySettings(restackReplayOverlay(overlaySettingsRef.current, overlayMenu.targetId!, false));
                        setOverlayMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <SendToBack className="h-3.5 w-3.5" aria-hidden="true" />
                      <Trans>Send to back</Trans>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setOverlayEnabledFromMenu(overlayMenu.targetId!, false)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="h-3.5 w-3.5 text-osu-red-light" aria-hidden="true" />
                  <Trans>Remove {overlayMenuTargetLabel}</Trans>
                </button>
              </>
            ) : (
              <>
                <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-white/45"><Trans>Add overlay</Trans></div>
                {hiddenOverlayIds.length > 0 ? (
                  hiddenOverlayIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        // Media has nothing to show until it gets a link or
                        // file, so the menu stays open on its controls.
                        if (id === "media" && !hasReplayCustomMediaSource(overlaySettingsRef.current.media.media)) {
                          const current = overlaySettingsRef.current;
                          applyOverlaySettings({ ...current, media: { ...current.media, enabled: true } });
                          setOverlayMenu((menu) => (menu ? { ...menu, targetId: "media" } : menu));
                          return;
                        }
                        setOverlayEnabledFromMenu(id, true);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      {i18n._(REPLAY_OVERLAY_LABELS[id])}
                    </button>
                  ))
                ) : (
                  <div className="px-3 py-1.5 text-[12px] text-white/40">{t`All overlays are shown`}</div>
                )}
              </>
            )}
          </div>
        )}
        {isCanvasFullscreen && (
          <div
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-2 pb-3 pt-14 transition-opacity duration-150 ${
              fullscreenChromeVisible
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0"
            }`}
            style={{
              paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
              paddingLeft: "max(0.5rem, env(safe-area-inset-left))",
              paddingRight: "max(0.5rem, env(safe-area-inset-right))",
            }}
            onPointerEnter={() => showFullscreenChromeTemporarily(false)}
            onPointerLeave={() => {
              if (!scrubbingRef.current) showFullscreenChromeTemporarily();
            }}
            onFocusCapture={() => showFullscreenChromeTemporarily(false)}
            onBlurCapture={() => showFullscreenChromeTemporarily()}
          >
            <div className="flex items-center gap-2 px-2 pr-10 sm:gap-3">
              {/* A spectator has no transport: the player's clock runs the stage. */}
              {isLive ? <div className="min-w-0 flex-1" /> : (
              <>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause replay" : "Play replay"}
                title={pendingPlay ? "Waiting for audio to load..." : isPlaying && buffering ? "Buffering..." : isPlaying ? "Pause" : "Play"}
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-osu-pink text-white shadow-lg shadow-black/30 transition hover:bg-osu-pink-light focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 active:scale-95"
              >
                {pendingPlay || (isPlaying && buffering) ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                ) : isPlaying ? (
                  <Pause className="h-4 w-4" fill="currentColor" strokeWidth={2.4} />
                ) : (
                  <Play className="ml-0.5 h-4 w-4" fill="currentColor" strokeWidth={2.4} />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <ReplayProgressBar
                  rendererRef={rendererRef}
                  heatmap={keypressHeatmap}
                  sliderClass="!h-1 !bg-white/30 [&::-webkit-slider-thumb]:!h-3 [&::-webkit-slider-thumb]:!w-3 [&::-webkit-slider-thumb]:!bg-white"
                  className="!px-0 !pb-0 !pt-0"
                  onPointerDown={handleProgressPointerDown}
                  onPointerUp={handleProgressPointerUp}
                  onSeek={handleProgressSeek}
                  onContextMenu={() => {}}
                />
              </div>
              </>
              )}
            </div>
          </div>
        )}
        {stableResults && (
          <StableResultsScreen
            score={stableResults.score}
            beatmap={{
              title: replayInfo.map?.title ?? beatmap?.title ?? "",
              artist: replayInfo.map?.artist ?? beatmap?.artist ?? "",
              version: replayInfo.map?.version ?? beatmap?.version ?? "",
              creator: replayInfo.map?.creator ?? beatmap?.creator ?? "",
            }}
            backgroundUrl={bgSrc}
            startBrightness={storyboardActive ? 0.5 : 1 - bgDim / 100}
            skinArt={stableResults.art}
            onBack={closeLazerResults}
            onWatchReplay={watchReplayFromResults}
          />
        )}
        {etternaResults && (
          <EtternaResultsScreen
            stats={etternaResults.stats}
            chart={{
              title: replayInfo.map?.title ?? beatmap?.title ?? "",
              artist: replayInfo.map?.artist ?? beatmap?.artist ?? "",
              pack: etterna?.pack ?? null,
              difficulty: beatmap?.version ?? "",
            }}
            playerName={replayInfo.player?.name ?? null}
            modifiers={etterna?.modifiers ?? null}
            msd={etternaResults.msd}
            ssr={etternaResults.ssr}
            backgroundUrl={bgSrc}
            startBrightness={storyboardActive ? 0.5 : 1 - bgDim / 100}
            bannerUrl={etternaBannerUrl}
            failed={etternaFailed}
            playedAt={etternaResults.playedAt}
            onBack={closeLazerResults}
          />
        )}
        {lazerResultsMain && (
          <LazerResultsScreen
            score={lazerResultsMain}
            others={lazerResultsOthers}
            beatmap={{
              title: replayInfo.map?.title ?? beatmap?.title ?? "",
              artist: replayInfo.map?.artist ?? beatmap?.artist ?? "",
              version: replayInfo.map?.version ?? beatmap?.version ?? "",
              creator: replayInfo.map?.creator ?? beatmap?.creator ?? "",
              stars: replayInfo.map?.stars ?? starRating,
              beatmapUrl: scoreInfo?.beatmap?.id ? `https://osu.ppy.sh/beatmaps/${scoreInfo.beatmap.id}` : null,
              beatmapsetUrl: scoreInfo?.beatmapset?.id ? `https://osu.ppy.sh/beatmapsets/${scoreInfo.beatmapset.id}` : null,
            }}
            backgroundUrl={bgSrc}
            startBrightness={storyboardActive ? 0.5 : 1 - bgDim / 100}
            volume={volume}
            onBack={closeLazerResults}
            onWatchReplay={watchReplayFromResults}
            onWatchScore={watchOtherScoreFromResults}
          />
        )}
        {/* Skip-intro, centered at 70% height where lazer floats its skip
            button, driven by Space like ingame. Down in the bottom corner it
            sat inside the Visual Settings reveal zone and summoned the
            drawer whenever you reached for it. */}
        {showSkipIntro && (
          <button
            type="button"
            onClick={skipIntro}
            className="absolute left-1/2 top-[70%] z-30 flex -translate-x-1/2 -translate-y-1/2 cursor-pointer flex-col items-center gap-1 rounded-lg bg-black/55 px-7 py-3 text-white/90 backdrop-blur-sm transition hover:bg-black/75 hover:text-white active:scale-95"
          >
            <div className="flex items-center gap-1 text-[15px] font-bold tracking-wide">
              SKIP
              <ChevronsRight className="h-5 w-5" />
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/55">
              Space
            </div>
          </button>
        )}
        <AnimatePresence>
          {timestampAutoplayBlocked && initialTime != null && initialTime > 0 && (
            <motion.button
              key="timestamp-autoplay-blocked"
              type="button"
              onClick={() => startPlayback()}
              aria-label={`Play replay from ${formatReplayStartTime(initialTime)} with sound`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="absolute inset-0 z-[16] flex cursor-pointer items-center justify-center bg-black/45 text-white backdrop-blur-[1px]"
            >
              <span className="flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/65 px-7 py-5 shadow-2xl transition-transform hover:scale-[1.02] active:scale-95">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-osu-pink shadow-lg shadow-black/40">
                  <Play className="ml-1 h-6 w-6" fill="currentColor" strokeWidth={2.4} />
                </span>
                <span className="text-base font-bold"><Trans>Play from {formatReplayStartTime(initialTime)}</Trans></span>
                <span className="text-xs font-medium text-white/60"><Trans>Start with sound</Trans></span>
              </span>
            </motion.button>
          )}
        </AnimatePresence>
        {isLive && liveMuted && (
          <button
            type="button"
            onClick={unmuteLiveAudio}
            className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-md bg-black/60 px-3 py-1.5 text-[13px] font-semibold text-white hover:brightness-110"
          >
            <VolumeX className="h-4 w-4" />
            <Trans>Turn on sound</Trans>
          </button>
        )}
        {/* The player paused: the stage holds where they stopped. A lazer
            play shows lazer's pause screen and its count back in; a stable
            one shows what stable's spectator mode does, a notice on a disc,
            which is also how a fail reads on either client. */}
        <AnimatePresence>
          {isLive && liveFailed ? (
            <SpectatorNotice key="live-failed" text={liveHostName ? t`${liveHostName} failed!` : t`Host failed!`} avatarUrl={replayInfo.player?.avatarUrl} />
          ) : isLive && livePaused && !judgeAsLazer ? (
            <SpectatorNotice key="live-paused-stable" text={liveHostName ? t`${liveHostName} is paused.` : t`Host is paused.`} avatarUrl={replayInfo.player?.avatarUrl} />
          ) : null}
        </AnimatePresence>
        <AnimatePresence>
          {isLive && livePaused && judgeAsLazer && !liveFailed && (
            <LazerPauseOverlay
              key="live-paused-lazer"
              retries={live?.pauseInfoRef.current.retries ?? 0}
              progress={livePauseProgress()}
              accuracy={live?.pauseInfoRef.current.accuracy ?? null}
            />
          )}
        </AnimatePresence>
        {isLive && judgeAsLazer && liveCountdownAt != null && <LazerResumeCountdown key={liveCountdownAt} startAt={liveCountdownAt} />}
        {/* osu!-style pause screen for playfield-click pauses: the dimmed
            backdrop stays click-through so clicking the lanes still resumes;
            only the three buttons capture the pointer. It sits above the
            canvas but below the chrome (z-20) so the dim covers the playfield
            and leaves the Visual Settings drawer at full brightness. */}
        <AnimatePresence>
          {pauseMenuVisible && (
            <motion.div
              key="pause-menu"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className={`pointer-events-none absolute inset-0 z-[15] hidden items-center justify-center sm:flex ${
                skinPauseMenu ? "" : "bg-black/60"
              }`}
            >
              {skinPauseMenu ? (
                <>
                  {/* Skins mostly ship the buttons and leave the backdrop to
                      the default skin, so the dim stands in for a missing
                      pause-overlay. */}
                  {skinPauseMenu.overlay ? (
                    <img src={skinPauseMenu.overlay.src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
                  ) : (
                    <div className="absolute inset-0 bg-black/60" />
                  )}
                  <div className="relative flex flex-col items-center">
                    {skinPauseMenu.buttons.map(({ key, label, asset, onClick }) => (
                      <button
                        key={key}
                        type="button"
                        onClick={onClick}
                        aria-label={label}
                        className="pointer-events-auto cursor-pointer transition-transform hover:scale-[1.03] active:scale-95"
                        // Native pixels in the game's 480-unit screen, as a
                        // share of the stage's height: the art lands at the
                        // size it has in game whatever the window is doing.
                        style={{ height: `${skinPauseButtonHeightPercent(asset)}%` }}
                      >
                        <img src={asset.src} alt="" draggable={false} className="h-full w-auto" />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-9">
                  {[
                    { key: "continue", label: t`Resume this map`, Icon: Send, onClick: resumeFromPauseMenu },
                    { key: "retry", label: t`Try this again`, Icon: Repeat2, onClick: restartFromPauseMenu },
                    { key: "back", label: t`Back to menu`, Icon: Menu, onClick: onClear },
                  ].map(({ key, label, Icon, onClick }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={onClick}
                      className="pointer-events-auto group flex cursor-pointer items-center gap-5 text-left"
                    >
                      <span className="flex h-14 w-14 -rotate-3 items-center justify-center rounded-xl bg-white text-[#222] shadow-[0_5px_14px_rgba(0,0,0,0.55)] transition-transform group-hover:rotate-0 group-hover:scale-105 group-active:scale-95">
                        <Icon className="h-6 w-6" />
                      </span>
                      <span className="text-[16px] font-bold uppercase tracking-[0.14em] text-white/90 [text-shadow:0_2px_6px_rgba(0,0,0,0.9)] transition-colors group-hover:text-white">
                        {label}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        {/* The stable-style Visual Settings drawer: rises smoothly from the
            bottom edge, and on close drops with one bounce off the floor
            like the client's panel. The wrapper spans the whole stage so the
            panel's upward popovers and the seek heatmap are not clipped at
            its top edge; overflow-hidden only swallows the slide below the
            stage bottom. */}
        {!isCanvasFullscreen && (
          <div className="absolute inset-0 z-20 hidden overflow-hidden pointer-events-none sm:flex flex-col justify-end">
            <AnimatePresence>
              {inlineChromeVisible && (
                <motion.div
                  key="visual-settings"
                  initial={{ y: "104%" }}
                  animate={{ y: "0%", transition: { duration: 0.26, ease: [0.22, 0.9, 0.3, 1] } }}
                  exit={{
                    y: ["0%", "104%", "88%", "104%"],
                    transition: { duration: 0.52, times: [0, 0.5, 0.76, 1], ease: ["easeIn", "easeOut", "easeIn"] },
                  }}
                  className="pointer-events-auto"
                  onPointerEnter={() => {
                    inlineChromeHoverRef.current = true;
                    revealInlineChrome();
                  }}
                  onPointerLeave={(event) => {
                    // A lifted finger fires pointerleave after every tap, which
                    // retracted the drawer and the menu it had just opened.
                    // Touch stays pinned until a tap on the stage.
                    if (isMobileReplayPointer(event)) return;
                    inlineChromeHoverRef.current = false;
                    if (!scrubbingRef.current) scheduleInlineChromeHide();
                  }}
                  onFocusCapture={() => revealInlineChrome()}
                  onBlurCapture={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget) && !inlineChromeHoverRef.current) {
                      scheduleInlineChromeHide();
                    }
                  }}
                >
                  {renderReplayControls("overlay")}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {rendererError && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 px-6 text-center">
            <div className="max-w-md rounded-lg border border-red-400/30 bg-red-950/70 px-4 py-3 text-sm font-semibold text-red-100">
              {rendererError}
            </div>
          </div>
        )}
      </div>
      {/* Phone transport strip: pinned with the canvas so play/scrub/fullscreen
          never scroll away. Fullscreen mode has its own chrome overlay. */}
      {!isCanvasFullscreen && (
        <div className="flex items-center gap-2 border-b border-osu-b3/30 bg-osu-b4 px-2.5 py-1.5 sm:hidden">
          {/* A spectator has no transport: the player's clock runs the stage. */}
          {isLive ? <div className="min-w-0 flex-1" /> : (
          <>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause replay" : "Play replay"}
            title={pendingPlay ? "Waiting for audio to load..." : isPlaying && buffering ? "Buffering..." : isPlaying ? "Pause" : "Play"}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-osu-pink text-white transition hover:bg-osu-pink-light active:scale-95"
          >
            {pendingPlay || (isPlaying && buffering) ? (
              <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={2.4} />
            ) : isPlaying ? (
              <Pause className="h-4 w-4" fill="currentColor" strokeWidth={2.4} />
            ) : (
              <Play className="ml-0.5 h-4 w-4" fill="currentColor" strokeWidth={2.4} />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <ReplayProgressBar
              rendererRef={rendererRef}
              heatmap={keypressHeatmap}
              sliderClass=""
              className="!gap-2 !px-0 !pb-0 !pt-0"
              onPointerDown={handleProgressPointerDown}
              onPointerUp={handleProgressPointerUp}
              onSeek={handleProgressSeek}
              onContextMenu={() => {}}
            />
          </div>
          </>
          )}
          <button
            type="button"
            onClick={toggleReplayFullscreen}
            aria-label={t`Enter fullscreen`}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded text-osu-f1 transition-colors hover:bg-osu-b3/50 hover:text-white active:scale-95"
          >
            <Maximize2 className="h-[18px] w-[18px]" />
          </button>
        </div>
      )}
      </div>

      {children}

      {/* Audio element (hidden). Starts streaming from /api/audio with Range
          requests (only pulls what it plays), then swaps to a fully-downloaded
          blob: URL once playback begins so a flaky connection can't stall the
          replay mid-play. */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioBlobUrl ?? audioUrl}
          preload="metadata"
          onError={handleAudioError}
        />
      )}

      {/* Settings card, phones only; from sm up the same controls live in the
          overlay playbar inside the stage. */}
      <div className="mx-3 sm:hidden">
      {renderReplayControls("card")}
      </div>

      <Suspense fallback={null}>
        <AnimatePresence>
          {skinSettingsOpen && (
            <ReplaySkinSettingsModal
              settings={skinSettings}
              overlaySettings={overlaySettings}
              keyCount={replay.keyCount}
              onSave={applySkinSettings}
              onSaveOverlays={applyOverlaySettings}
              onAudioSettingsChange={setAudioSettings}
              onClose={() => setSkinSettingsOpen(false)}
              renderInfoCardPreview={renderInfoCardPreview}
            />
          )}
        </AnimatePresence>
      </Suspense>
    </div>
  );
}

