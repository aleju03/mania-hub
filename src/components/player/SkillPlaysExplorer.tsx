import { skillPlayShareLink } from "../../lib/skill-play-share";
// The Skills tab's plays explorer: the rated plays behind a profile, listed
// rather than summarized.
//
// The skill tiles answer "how good is this player at X" and the dan chips
// answer "what dan are they". Neither answers "which plays say so, and why is
// the one I remember setting not in there" - that is what this surface is for,
// so it is built around filtering and ordering a list, not around a headline.
//
// Two sources, deliberately filtered in two different places:
//   MSD  - /skill-plays, one 200-play cohort for each ordering. Recent also
//          carries the plays the accuracy floor left unrated, so a play set
//          a minute ago is findable and says why it has no rating.
//   Dan  - /dan-evidence, best credited clears or newest clears and rejected
//          passes, capped at 200 plays for either ordering.
//   Unrated - /unrated-plays, the plays the ratings leave out (vibro charts,
//          charts a dan cannot be read off), priced on their own terms: a
//          computed pp, the every-note MSD and the chart's dan. One cohort
//          per number ranked by, plus one by date.
//
// The cohort is fetched once, cached briefly, filtered in memory, and revealed
// 50 rows at a time. Controls that only rearrange or narrow it never wait on a
// round trip; changing the actual subject (keymode/skill/side) loads a new one.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, ChevronDown, Clock, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  fetchLivePlayerDanEvidenceDirect,
  fetchLivePlayerSkillPlaysDirect,
  isLocalChartId,
  loadLiveMapSearchEntry,
  peekLiveMapSearchEntry,
  prefetchLiveMapSearchEntry,
  type LiveMapSearchEntry,
  type LivePlayerDanEvidence,
  type LivePlayerDanEvidencePlay,
  fetchLivePlayerUnratedPlaysDirect,
  type LivePlayerDanPendingPlay,
  type LivePlayerDanRejectedPlay,
  type LivePlayerSkillPlay,
  type LivePlayerUnratedPlay,
} from "#/lib/live-backend";
import type { MyDataSkillMode } from "#/lib/my-data";
import { formatAccuracy, formatAccuracyAgainst, formatPP, formatTimeAgo, formatTimeAgoTooltip } from "#/lib/format";
import { DAN_SKILLSET_META, OVERALL_AXIS_META, skillModeEntries, type SkillAxisMeta } from "#/lib/skill-axes";
import { beatmapStatusPill } from "#/lib/beatmap-status";
import { formatDanValue } from "#/lib/dan-images";
import { Skeleton } from "#/components/ui/LoadingSkeleton";
import { ModFilterChip } from "#/components/ui/ModFilterChip";
import {
  GradeFilterChip,
  getAvailableGrades,
  cycleGradeFilter,
  getGradeFilterKey,
  matchesGradeKeyFilter,
  type GradeFilter,
} from "./BestScoresControls";
import { getManiaGradeFromAccuracy } from "#/lib/score";
import { MapDetailModal, accuracyCurrencyLabel, type MapDetailPlayContext } from "#/components/maps/MapDetailModal";
import { DanMark } from "./DanMark";
import { ReplayChip } from "#/components/ui/ReplayChip";
import {
  SKILL_PLAYS_RATE_CAPS,
  readSkillPlaysPrefs,
  writeSkillPlaysPrefs,
} from "#/lib/skill-plays-prefs";
import { playModAcronyms, PlayModBadges, rateModFor, stubEntry } from "./SkillPlaysModal";
import { track } from "#/lib/analytics";
import { useLocale } from "#/lib/locale-context";
import {
  cycleModFilterMode,
  matchesModAcronymFilter,
  relevantModFilterKeys,
  reverseCycleModFilterMode,
  type ModFilterState,
} from "#/lib/mod-filter";
import { SongTitle, SongArtist } from "../../lib/original-titles";
import { useShownNames } from "../ui/UsernameText";

const PLAYS_COHORT_SIZE = 200;
const PLAYS_REVEAL_STEP = 50;
const COHORT_CACHE_TTL_MS = 60_000;
const COHORT_CACHE_MAX_ENTRIES = 64;
// The refresh button answers every click, but asks the backend at most this
// often. Clicks inside the window only replay the spin.
const REFRESH_MIN_INTERVAL_MS = 3_000;

export type SkillPlaysExplorerView = "msd" | "dan" | "unrated";
/** Which of the unrated list's three numbers "Best" ranks by. */
export type UnratedSortKey = "pp" | "msd" | "dan";

/** A clear, a turned-away play and a play still in line share a row shape;
 *  only the tail differs. */
type DanRow =
  | { kind: "clear"; play: LivePlayerSkillPlay; dan: number | null; clear: LivePlayerDanEvidencePlay }
  | { kind: "rejected"; play: LivePlayerSkillPlay; dan: number | null; rejected: LivePlayerDanRejectedPlay }
  | { kind: "pending"; play: LivePlayerSkillPlay; dan: null; pending: LivePlayerDanPendingPlay };

interface CohortCacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
  value?: T;
}

const msdCohortCache = new Map<string, CohortCacheEntry<LivePlayerSkillPlay[]>>();
const danCohortCache = new Map<string, CohortCacheEntry<DanRow[]>>();
const unratedCohortCache = new Map<string, CohortCacheEntry<LivePlayerUnratedPlay[]>>();

function loadCachedCohort<T>(
  cache: Map<string, CohortCacheEntry<T>>,
  key: string,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expiresAt > now) return existing.promise;
  if (existing) cache.delete(key);
  while (cache.size >= COHORT_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest == null) break;
    cache.delete(oldest);
  }
  const entry: CohortCacheEntry<T> = {
    expiresAt: now + COHORT_CACHE_TTL_MS,
    promise: Promise.resolve(undefined as T),
  };
  entry.promise = loader()
    .then((value) => {
      entry.value = value;
      return value;
    })
    .catch((error) => {
      if (cache.get(key) === entry) cache.delete(key);
      throw error;
    });
  cache.set(key, entry);
  return entry.promise;
}

function peekCachedCohort<T>(cache: Map<string, CohortCacheEntry<T>>, key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function msdCohortKey(userId: number, keyCount: number, axis: string, sort: "rating" | "recent"): string {
  return `${userId}:${keyCount}:${axis}:${sort}`;
}

function loadMsdCohort(
  userId: number,
  keyCount: number,
  axis: string,
  sort: "rating" | "recent",
  options: { fresh?: boolean } = {},
): Promise<LivePlayerSkillPlay[]> {
  const key = msdCohortKey(userId, keyCount, axis, sort);
  if (options.fresh) msdCohortCache.delete(key);
  return loadCachedCohort(msdCohortCache, key, async () => {
    const page = await fetchLivePlayerSkillPlaysDirect(userId, keyCount, axis, {
      limit: PLAYS_COHORT_SIZE,
      offset: 0,
      sort,
      ...(sort === "recent" ? { includeRejected: true } : {}),
      ...(options.fresh ? { fresh: true } : {}),
    });
    return msdRowsFrom(page.items, page.rejected, sort).slice(0, PLAYS_COHORT_SIZE);
  });
}

// Every rated play, for a search: the cohort above holds the first 200.
function loadMsdSearchCohort(userId: number, keyCount: number, axis: string, sort: "rating" | "recent"): Promise<LivePlayerSkillPlay[]> {
  return loadCachedCohort(msdCohortCache, `${msdCohortKey(userId, keyCount, axis, sort)}:all`, async () => {
    const first = await fetchLivePlayerSkillPlaysDirect(userId, keyCount, axis, {
      limit: PLAYS_COHORT_SIZE,
      offset: 0,
      sort,
      ...(sort === "recent" ? { includeRejected: true } : {}),
    });
    const items = [...first.items];
    for (let offset = PLAYS_COHORT_SIZE; offset < first.total; offset += PLAYS_COHORT_SIZE) {
      const page = await fetchLivePlayerSkillPlaysDirect(userId, keyCount, axis, { limit: PLAYS_COHORT_SIZE, offset, sort });
      items.push(...page.items);
      if (page.items.length < PLAYS_COHORT_SIZE) break;
    }
    return msdRowsFrom(items, first.rejected, sort);
  });
}

function msdRowsFrom(items: LivePlayerSkillPlay[], rejected: LivePlayerSkillPlay[] | undefined, sort: "rating" | "recent"): LivePlayerSkillPlay[] {
  if (sort !== "recent") return items;
  // The unrated plays have no number to rank by, so only Recent has a place
  // for them: merged by date with the rated ones, same as the dan list.
  return [...items, ...(rejected ?? []).map((play) => ({ ...play, ratingExcluded: true as const }))]
    .sort((left, right) => compareByPlayedAt(left.playedAt, right.playedAt) || left.beatmapId - right.beatmapId);
}

/** Newest first; a play with no stored timestamp sorts last, never to the top. */
function compareByPlayedAt(left: string | null, right: string | null): number {
  const leftAt = left ?? "";
  const rightAt = right ?? "";
  if (leftAt === rightAt) return 0;
  if (leftAt === "") return 1;
  if (rightAt === "") return -1;
  return rightAt.localeCompare(leftAt);
}

function compareDanRows(sort: "rating" | "recent", left: DanRow, right: DanRow): number {
  if (sort === "recent") {
    const leftAt = left.play.playedAt ?? "";
    const rightAt = right.play.playedAt ?? "";
    if (leftAt !== rightAt) {
      if (leftAt === "") return 1;
      if (rightAt === "") return -1;
      return rightAt.localeCompare(leftAt);
    }
  }
  return (right.dan ?? -1) - (left.dan ?? -1) || left.play.beatmapId - right.play.beatmapId;
}

function danCohortKey(userId: number, keyCount: number, side: "rc" | "ln", sort: "rating" | "recent"): string {
  return `${userId}:${keyCount}:${side}:${sort}`;
}

function loadDanCohort(
  userId: number,
  keyCount: number,
  side: "rc" | "ln",
  sort: "rating" | "recent",
  options: { fresh?: boolean } = {},
): Promise<DanRow[]> {
  const key = danCohortKey(userId, keyCount, side, sort);
  if (options.fresh) danCohortCache.delete(key);
  return loadCachedCohort(danCohortCache, key, async () => {
    const payload = await fetchLivePlayerDanEvidenceDirect(userId, keyCount, side, {
      limit: PLAYS_COHORT_SIZE,
      includeRejected: true,
      rejectedLimit: PLAYS_COHORT_SIZE,
      sort,
      ...(options.fresh ? { fresh: true } : {}),
    });
    return danRowsFrom(payload, sort).slice(0, PLAYS_COHORT_SIZE);
  });
}

// Every clear, for a search: the cohort above holds the best 200, and a map
// further down could never be found. Read a page at a time, only while a
// search is open.
function loadDanSearchCohort(userId: number, keyCount: number, side: "rc" | "ln", sort: "rating" | "recent"): Promise<DanRow[]> {
  return loadCachedCohort(danCohortCache, `${danCohortKey(userId, keyCount, side, sort)}:all`, async () => {
    const first = await fetchLivePlayerDanEvidenceDirect(userId, keyCount, side, {
      limit: PLAYS_COHORT_SIZE,
      includeRejected: true,
      rejectedLimit: PLAYS_COHORT_SIZE,
      sort,
    });
    const clears = [...first.clears];
    for (let offset = PLAYS_COHORT_SIZE; offset < first.totalClears; offset += PLAYS_COHORT_SIZE) {
      const page = await fetchLivePlayerDanEvidenceDirect(userId, keyCount, side, { limit: PLAYS_COHORT_SIZE, offset, sort });
      clears.push(...page.clears);
      if (page.clears.length < PLAYS_COHORT_SIZE) break;
    }
    return danRowsFrom({ ...first, clears }, sort);
  });
}

function danRowsFrom(payload: LivePlayerDanEvidence, sort: "rating" | "recent"): DanRow[] {
  const rows: DanRow[] = [
    ...payload.clears.map((clear): DanRow => ({ kind: "clear", play: clear.play, dan: clear.creditedDan, clear })),
    ...(sort === "recent" ? payload.rejected ?? [] : []).map((rejected): DanRow => ({
      kind: "rejected",
      play: rejected.play,
      dan: rejected.chartDan,
      rejected,
    })),
    // Recent is where a player looks for the play they just set. A play the
    // rating has not reached yet shows there as waiting, not as missing.
    ...(sort === "recent" ? payload.pending ?? [] : []).map((pending): DanRow => ({
      kind: "pending",
      play: pending.play,
      dan: null,
      pending,
    })),
  ];
  return rows.sort((left, right) => compareDanRows(sort, left, right));
}

function oppositeSort(sort: "rating" | "recent"): "rating" | "recent" {
  return sort === "rating" ? "recent" : "rating";
}

function unratedCohortKey(userId: number, keyCount: number, unratedSort: UnratedSortKey, sort: "rating" | "recent"): string {
  return `${userId}:${keyCount}:${sort === "recent" ? "recent" : unratedSort}`;
}

function loadUnratedCohort(
  userId: number,
  keyCount: number,
  unratedSort: UnratedSortKey,
  sort: "rating" | "recent",
  options: { fresh?: boolean } = {},
): Promise<LivePlayerUnratedPlay[]> {
  const key = unratedCohortKey(userId, keyCount, unratedSort, sort);
  if (options.fresh) unratedCohortCache.delete(key);
  return loadCachedCohort(unratedCohortCache, key, async () => {
    const page = await fetchLivePlayerUnratedPlaysDirect(userId, keyCount, {
      sort: sort === "recent" ? "recent" : unratedSort,
      limit: PLAYS_COHORT_SIZE,
      ...(options.fresh ? { fresh: true } : {}),
    });
    return page.items.slice(0, PLAYS_COHORT_SIZE);
  });
}

// Every unrated play, for a search: the cohort above holds the first 200. A
// backend that cannot page answers without an offset, and the first page stands.
function loadUnratedSearchCohort(userId: number, keyCount: number, unratedSort: UnratedSortKey, sort: "rating" | "recent"): Promise<LivePlayerUnratedPlay[]> {
  return loadCachedCohort(unratedCohortCache, `${unratedCohortKey(userId, keyCount, unratedSort, sort)}:all`, async () => {
    const order = sort === "recent" ? "recent" : unratedSort;
    const first = await fetchLivePlayerUnratedPlaysDirect(userId, keyCount, { sort: order, limit: PLAYS_COHORT_SIZE });
    const items = [...first.items];
    for (let offset = PLAYS_COHORT_SIZE; first.offset === 0 && offset < first.total; offset += PLAYS_COHORT_SIZE) {
      const page = await fetchLivePlayerUnratedPlaysDirect(userId, keyCount, { sort: order, limit: PLAYS_COHORT_SIZE, offset });
      if (page.offset !== offset) break;
      items.push(...page.items);
      if (page.items.length < PLAYS_COHORT_SIZE) break;
    }
    return items;
  });
}

// A search reads every play of a list, not just the cohort it opens with:
// the rows to narrow while a search is open, null otherwise or until loaded.
function useSearchRows<T>(query: string, cacheKey: string, load: () => Promise<T[]>): T[] | null {
  const searching = query.trim() !== "";
  const [state, setState] = useState<{ key: string; rows: T[] } | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    loadRef.current()
      .then((rows) => { if (!cancelled) setState({ key: cacheKey, rows }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [cacheKey, searching]);
  return searching && state?.key === cacheKey ? state.rows : null;
}

/** Warm the view a pointer or keyboard focus is about to open. */
export function prefetchSkillPlaysExplorerView(
  userId: number,
  modes: MyDataSkillMode[],
  view: SkillPlaysExplorerView,
): void {
  const prefs = readSkillPlaysPrefs();
  const mode = modes.find((entry) => entry.keyCount === prefs.keyCount) ?? modes[0];
  if (!mode) return;
  const sort = prefs.sort;
  if (view === "unrated") {
    void loadUnratedCohort(userId, mode.keyCount, prefs.unratedSort, sort)
      .then(() => loadUnratedCohort(userId, mode.keyCount, prefs.unratedSort, oppositeSort(sort)))
      .catch(() => {});
    return;
  }
  if (view === "dan") {
    void loadDanCohort(userId, mode.keyCount, prefs.side, sort)
      .then(() => loadDanCohort(userId, mode.keyCount, prefs.side, oppositeSort(sort)))
      .catch(() => {});
    return;
  }
  const axes = [OVERALL_AXIS_META, ...skillModeEntries(mode)];
  const axis = axes.some((option) => axisKeyOf(option) === prefs.axis) ? prefs.axis : OVERALL_AXIS_META.key;
  void loadMsdCohort(userId, mode.keyCount, axis, sort)
    .then(() => loadMsdCohort(userId, mode.keyCount, axis, oppositeSort(sort)))
    .catch(() => {});
}

interface SkillPlaysExplorerProps {
  userId: number;
  username: string;
  /** The keymodes this profile has a rating for, in the panel's own order. */
  modes: MyDataSkillMode[];
  view: SkillPlaysExplorerView;
  /** The lists on offer in the toolbar's own switch, which shows only while
   *  there is somewhere to switch to. */
  views?: SkillPlaysExplorerView[];
  onViewChange?: (next: SkillPlaysExplorerView) => void;
  /** Fired when a list read settles, either way. The panel holds its height
   *  across a view switch and needs to know when to let go of it. */
  onListSettled?: () => void;
}

export function SkillPlaysExplorer({ userId, username, modes, view, views, onViewChange, onListSettled }: SkillPlaysExplorerProps) {
  const { t, i18n } = useLingui();
  // Read once, on mount. Safe to touch localStorage in the initializer here
  // because this panel only mounts after a click on the view switch, never
  // during SSR, so there is no server render for it to disagree with.
  const [storedPrefs] = useState(readSkillPlaysPrefs);
  const [keyCount, setKeyCount] = useState(() => storedPrefs.keyCount ?? modes[0]?.keyCount ?? 4);
  // Axis and side live here rather than in the two lists so the whole toolbar
  // is one row of controls the reader scans once, instead of a second bar
  // appearing under the first when the view changes.
  const [axis, setAxis] = useState<string>(storedPrefs.axis);
  const [side, setSide] = useState<"rc" | "ln">(storedPrefs.side);
  const [sort, setSort] = useState<"rating" | "recent">(storedPrefs.sort);
  const [hideRanked, setHideRanked] = useState(storedPrefs.hideRanked);
  const [hideGraveyard, setHideGraveyard] = useState(storedPrefs.hideGraveyard);
  const [hideLoved, setHideLoved] = useState(storedPrefs.hideLoved);
  const [hideLocal, setHideLocal] = useState(storedPrefs.hideLocal);
  const [maxPerChart, setMaxPerChart] = useState<number>(storedPrefs.maxPerChart);
  const [showRejected, setShowRejected] = useState(storedPrefs.showRejected);
  const [unratedSort, setUnratedSort] = useState<UnratedSortKey>(storedPrefs.unratedSort);
  // The mod filter is not stored with the rest: it is a question about one
  // list ("only my rate-up plays"), not a way the reader likes this panel set
  // up, and a chip left on from last visit would silently thin a new one.
  const [modFilter, setModFilter] = useState<ModFilterState>({});
  // Not stored either, for the same reason.
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>({});
  // Not stored either: a search is about one visit.
  const [searchQuery, setSearchQuery] = useState("");
  const [cohortGrades, setCohortGrades] = useState<string[]>([]);
  // Reported by whichever list is mounted, from the cohort it actually holds,
  // so no chip is offered for a mod nothing in view was played with.
  const [availableMods, setAvailableMods] = useState<string[]>([]);
  // The three narrowing controls live behind one button on every screen: laid
  // out inline they were a third row of tracks that outweighed the two choices
  // that decide what the list is.
  const [showFilters, setShowFilters] = useState(false);
  // Refresh: the nonce tells the mounted list to fetch its cohort again past
  // every cache. It only moves when a request is actually made; the spin runs
  // on every click, so the button never looks like it ignored one.
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [refreshSpinning, setRefreshSpinning] = useState(false);
  const lastRefreshAtRef = useRef(0);
  const refreshSpinTimerRef = useRef<number | null>(null);
  // The detail card carries the selected view's rating and evidence.
  const [detail, setDetail] = useState<
    {
      play: LivePlayerSkillPlay;
      entry: LiveMapSearchEntry;
      status: "ready" | "pending" | "missing" | "error";
      ratingLabel: string;
      ratingColor: string;
      dan?: MapDetailPlayContext["dan"];
    } | null
  >(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (refreshSpinTimerRef.current != null) window.clearTimeout(refreshSpinTimerRef.current);
    };
  }, []);

  const refresh = useCallback(() => {
    setRefreshSpinning(true);
    if (refreshSpinTimerRef.current != null) window.clearTimeout(refreshSpinTimerRef.current);
    refreshSpinTimerRef.current = window.setTimeout(() => {
      refreshSpinTimerRef.current = null;
      setRefreshSpinning(false);
    }, 700);
    const now = Date.now();
    if (now - lastRefreshAtRef.current < REFRESH_MIN_INTERVAL_MS) return;
    lastRefreshAtRef.current = now;
    setRefreshNonce((nonce) => nonce + 1);
  }, []);

  // A profile whose keymodes changed under us (a recompute landing while the
  // tab is open) must not keep a selection that no longer exists.
  useEffect(() => {
    if (modes.length > 0 && !modes.some((entry) => entry.keyCount === keyCount)) setKeyCount(modes[0].keyCount);
  }, [keyCount, modes]);

  const mode = modes.find((entry) => entry.keyCount === keyCount) ?? modes[0] ?? null;

  // An empty report is a cohort that has not landed yet far more often than it
  // is a player with no plays, so the chips (and any filter set on them) hold
  // across a keymode or skill switch instead of blinking out and back.
  const handleAvailableMods = useCallback((mods: string[]) => {
    if (mods.length === 0) return;
    setAvailableMods((current) => (current.length === mods.length && current.every((mod, index) => mod === mods[index]) ? current : mods));
  }, []);
  const handleAvailableGrades = useCallback((grades: string[]) => {
    if (grades.length === 0) return;
    setCohortGrades((current) => (current.length === grades.length && current.every((grade, index) => grade === grades[index]) ? current : grades));
  }, []);
  const availableGrades = getAvailableGrades(cohortGrades, gradeFilter);
  // A chip that stopped being on offer (another keymode, the other view) must
  // not keep filtering from off screen, where nothing could switch it back.
  useEffect(() => {
    setModFilter((current) => {
      const kept = Object.entries(current).filter(([mod]) => availableMods.includes(mod));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
  }, [availableMods]);

  // What the button has to say for itself while the controls behind it are
  // closed: how many of them are currently thinning the list.
  const activeFilterCount = (maxPerChart !== 0 ? 1 : 0)
    + Object.keys(modFilter).length
    + Object.keys(gradeFilter).length
    + (hideRanked ? 1 : 0)
    + (hideGraveyard ? 1 : 0)
    + (hideLoved ? 1 : 0)
    + (hideLocal ? 1 : 0)
    + (view !== "unrated" && sort === "recent" && !showRejected ? 1 : 0);

  const cycleMod = useCallback((mod: string, reverse: boolean) => {
    setModFilter((current) => {
      const next = reverse ? reverseCycleModFilterMode(current[mod]) : cycleModFilterMode(current[mod]);
      const { [mod]: _dropped, ...rest } = current;
      return next ? { ...rest, [mod]: next } : rest;
    });
  }, []);

  // Written back whenever any of them moves, including the corrections the two
  // effects above make: what is stored is the state the reader was last left
  // looking at, which is the only thing worth restoring.
  useEffect(() => {
    writeSkillPlaysPrefs({ keyCount, axis, side, sort, hideRanked, hideGraveyard, hideLoved, hideLocal, maxPerChart, showRejected, unratedSort });
  }, [axis, hideGraveyard, hideLocal, hideLoved, hideRanked, keyCount, maxPerChart, showRejected, side, sort, unratedSort]);

  // Which axes this keymode actually rates, so the picker never offers a list
  // that would come back empty. Overall leads: it is the one axis every
  // keymode has, and what a "best plays" list means before anyone narrows it.
  const axisOptions = useMemo<SkillAxisMeta[]>(
    () => (mode ? [OVERALL_AXIS_META, ...skillModeEntries(mode)] : [OVERALL_AXIS_META]),
    [mode],
  );
  useEffect(() => {
    if (!axisOptions.some((option) => axisKeyOf(option) === axis)) setAxis(OVERALL_AXIS_META.key);
  }, [axis, axisOptions]);
  const activeAxis = axisOptions.find((option) => axisKeyOf(option) === axis) ?? OVERALL_AXIS_META;

  /* What the reader is actually looking at, reported once per distinct list:
     which of the two views, in which keymode and skill (or dan side), and in
     which order. Sent from an effect rather than from the controls because
     the first list of a visit is opened by the tab strip above this component,
     not by anything in the toolbar, and it counts the same as a switch made in
     here. The key dedupes re-renders, so only a real change emits. */
  const trackedListRef = useRef<string | null>(null);
  const activeAxisKey = axisKeyOf(activeAxis);
  useEffect(() => {
    if (!mode) return;
    const listKey = view === "msd"
      ? `msd:${mode.keyCount}:${activeAxisKey}:${sort}`
      : view === "unrated"
        ? `unrated:${mode.keyCount}:${unratedSort}:${sort}`
        : `dan:${mode.keyCount}:${side}:${sort}`;
    if (trackedListRef.current === listKey) return;
    trackedListRef.current = listKey;
    track("skill_plays_view", {
      skill_plays_player: username,
      skill_plays_view: view,
      // The toolbar's own two labels, so the feed reads the way the page does.
      skill_plays_order: sort === "rating" ? "best" : "recent",
      skill_plays_keys: String(mode.keyCount),
      ...(view === "msd" ? { skill_plays_axis: activeAxisKey } : view === "unrated" ? { skill_plays_axis: unratedSort } : { skill_plays_side: side }),
    });
  }, [activeAxisKey, mode, side, sort, unratedSort, username, view]);

  const openDetail = useCallback((play: LivePlayerSkillPlay, rating: { label: string; color: string; dan?: MapDetailPlayContext["dan"] }) => {
    const context = { ratingLabel: rating.label, ratingColor: rating.color, dan: rating.dan };
    // A hovered row answers from memory, so the card opens complete; otherwise
    // the stub carries it until the catalog request lands.
    const cached = peekLiveMapSearchEntry(play.beatmapId);
    if (cached !== undefined) {
      setDetail({ play, entry: cached ?? stubEntry(play), status: cached ? "ready" : "missing", ...context });
      return;
    }
    setDetail({ play, entry: stubEntry(play), status: "pending", ...context });
    loadLiveMapSearchEntry(play.beatmapId)
      .then((entry) => {
        if (!mountedRef.current) return;
        setDetail((current) => (
          current && current.play.beatmapId === play.beatmapId && current.status === "pending"
            ? { play, entry: entry ?? current.entry, status: entry ? "ready" : "missing", ...context }
            : current
        ));
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setDetail((current) => (
          current && current.play.beatmapId === play.beatmapId && current.status === "pending"
            ? { ...current, status: "error" }
            : current
        ));
      });
  }, []);

  // What the list is OF leads and carries the emphasis (the active skill
  // wears its own color); how it is arranged follows, muted, with the
  // narrowing controls folded behind one button.
  const toolbar = (
    <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        {onViewChange && views && views.length > 1 ? (
          <Segmented
            ariaLabel={t`Plays list`}
            value={view}
            options={views.map((option) => ({
              value: option,
              label: option === "msd" ? t`Rating` : option === "dan" ? t`Dan` : t`Unrated`,
              onPrefetch: () => prefetchSkillPlaysExplorerView(userId, modes, option),
            }))}
            onChange={onViewChange}
          />
        ) : null}
        {modes.length > 1 ? (
          <Segmented
            ariaLabel={t`Keymode`}
            value={keyCount}
            options={modes.map((entry) => ({
              value: entry.keyCount,
              label: `${entry.keyCount}K`,
              onPrefetch: () => {
                if (view === "dan") {
                  void loadDanCohort(userId, entry.keyCount, side, sort).catch(() => {});
                  return;
                }
                if (view === "unrated") {
                  void loadUnratedCohort(userId, entry.keyCount, unratedSort, sort).catch(() => {});
                  return;
                }
                const targetAxes = [OVERALL_AXIS_META, ...skillModeEntries(entry)];
                const targetAxis = targetAxes.some((option) => axisKeyOf(option) === axis) ? axis : OVERALL_AXIS_META.key;
                void loadMsdCohort(userId, entry.keyCount, targetAxis, sort).catch(() => {});
              },
            }))}
            onChange={setKeyCount}
          />
        ) : null}
        {view === "msd" ? (
          <PillGroup
            ariaLabel={t`Skill`}
            value={axis}
            options={axisOptions.map((option) => ({
              value: axisKeyOf(option),
              label: i18n._(option.labelMsg),
              color: option.color,
              onPrefetch: () => void loadMsdCohort(userId, mode?.keyCount ?? keyCount, axisKeyOf(option), sort).catch(() => {}),
            }))}
            onChange={setAxis}
          />
        ) : view === "unrated" ? (
          <PillGroup
            ariaLabel={t`Rank by`}
            value={unratedSort}
            options={[
              { value: "pp" as const, label: "PP", color: "#ff66aa" },
              { value: "msd" as const, label: t`Rating`, color: OVERALL_AXIS_META.color },
              { value: "dan" as const, label: t`Dan`, color: SIDE_COLOR.rc },
            ].map((option) => ({
              ...option,
              onPrefetch: () => void loadUnratedCohort(userId, mode?.keyCount ?? keyCount, option.value, sort).catch(() => {}),
            }))}
            onChange={setUnratedSort}
          />
        ) : (
          <PillGroup
            ariaLabel={t`Side`}
            value={side}
            options={[
              { value: "rc" as const, label: t`Regular`, color: SIDE_COLOR.rc },
              { value: "ln" as const, label: t`LN`, color: SIDE_COLOR.ln },
            ].map((option) => ({
              ...option,
              onPrefetch: () => void loadDanCohort(userId, mode?.keyCount ?? keyCount, option.value, sort).catch(() => {}),
            }))}
            onChange={setSide}
          />
        )}
      </div>
      {/* How the list is arranged, pushed to the end of the row. It shares
          the dan and unrated rows, and drops under the longer skill list. */}
      <div className="ml-auto flex items-center gap-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-osu-f1" aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.currentTarget.value)}
            placeholder={t`search maps...`}
            aria-label={t`Search maps`}
            className={`h-[26px] w-32 pl-7 pr-6 text-[12px] text-white outline-none transition-shadow placeholder:text-osu-f1/70 focus:ring-osu-pink/40 sm:w-40 ${CONTROL_TRACK_CLASS}`}
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label={t`Clear search`}
              onClick={() => setSearchQuery("")}
              className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-osu-f1 transition-colors hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
        <Segmented
          ariaLabel={t`Order`}
          value={sort}
          options={[
            {
              value: "rating" as const,
              label: t`Best`,
              onPrefetch: () => {
                if (view === "msd") void loadMsdCohort(userId, mode?.keyCount ?? keyCount, axis, "rating").catch(() => {});
                else if (view === "unrated") void loadUnratedCohort(userId, mode?.keyCount ?? keyCount, unratedSort, "rating").catch(() => {});
                else void loadDanCohort(userId, mode?.keyCount ?? keyCount, side, "rating").catch(() => {});
              },
            },
            {
              value: "recent" as const,
              label: t`Recent`,
              onPrefetch: () => {
                if (view === "msd") void loadMsdCohort(userId, mode?.keyCount ?? keyCount, axis, "recent").catch(() => {});
                else if (view === "unrated") void loadUnratedCohort(userId, mode?.keyCount ?? keyCount, unratedSort, "recent").catch(() => {});
                else void loadDanCohort(userId, mode?.keyCount ?? keyCount, side, "recent").catch(() => {});
              },
            },
          ]}
          onChange={setSort}
        />
        <FiltersMenu
          open={showFilters}
          activeCount={activeFilterCount}
          onOpenChange={setShowFilters}
        >
          <FilterRow label={t`Rates per chart`}>
            <RateCapControl value={maxPerChart} onChange={setMaxPerChart} />
          </FilterRow>
          {availableMods.length > 1 ? (
            <FilterRow label={t`Mods`}>
              <ModsControl mods={availableMods} modFilter={modFilter} onCycle={cycleMod} />
            </FilterRow>
          ) : null}
          {availableGrades.length > 1 || Object.keys(gradeFilter).length > 0 ? (
            <FilterRow label={t`Grade`}>
              {availableGrades.map((grade) => (
                <GradeFilterChip
                  key={grade}
                  grade={grade}
                  mode={gradeFilter[grade]}
                  onCycle={(reverse) => setGradeFilter((current) => cycleGradeFilter(current, grade, reverse))}
                />
              ))}
            </FilterRow>
          ) : null}
          {/* The MSD and dan lists have plays they turned away, and only their
              Recent order lists them, so only there is the second on offer. */}
          <FilterRow label={t`Hide`}>
            <HideControl
              options={[
                {
                  key: "ranked",
                  label: t`ranked`,
                  title: t`Hide plays on ranked, approved and qualified charts`,
                  pressed: hideRanked,
                  onChange: () => setHideRanked((current) => !current),
                },
                {
                  key: "graveyard",
                  label: t`graveyard`,
                  title: t`Hide plays on graveyarded, WIP and pending charts`,
                  pressed: hideGraveyard,
                  onChange: () => setHideGraveyard((current) => !current),
                },
                {
                  key: "loved",
                  label: t`loved`,
                  title: t`Hide plays on loved charts`,
                  pressed: hideLoved,
                  onChange: () => setHideLoved((current) => !current),
                },
                {
                  key: "local",
                  label: t`unsubmitted`,
                  title: t`Hide plays on charts that are not on osu!`,
                  pressed: hideLocal,
                  onChange: () => setHideLocal((current) => !current),
                },
                ...(view !== "unrated" && sort === "recent"
                  ? [{
                    key: "uncounted",
                    label: t`not counted`,
                    title: view === "dan" ? t`Hide the plays the dan rules turned away` : t`Hide the plays with no skill rating`,
                    pressed: !showRejected,
                    onChange: () => setShowRejected((current) => !current),
                  }]
                  : []),
              ]}
            />
          </FilterRow>
        </FiltersMenu>
        <button
          type="button"
          onClick={refresh}
          title={t`Refresh`}
          aria-label={t`Refresh`}
          className={`inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center text-osu-f1 transition-colors hover:text-osu-l1 ${CONTROL_TRACK_CLASS}`}
        >
          <RefreshCw size={12} className={refreshSpinning ? "animate-spin" : ""} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {toolbar}
      {mode == null ? (
        <div className="py-8 text-center text-sm text-osu-f1">{t`No rated keymode yet.`}</div>
      ) : view === "msd" ? (
        <MsdPlaysList
          userId={userId}
          username={username}
          keyCount={mode.keyCount}
          axis={axis}
          axisMeta={activeAxis}
          sort={sort}
          hideRanked={hideRanked}
          hideGraveyard={hideGraveyard}
          hideLoved={hideLoved}
          hideLocal={hideLocal}
          maxPerChart={maxPerChart}
          showRejected={showRejected}
          modFilter={modFilter}
          gradeFilter={gradeFilter}
          query={searchQuery}
          refreshNonce={refreshNonce}
          onAvailableMods={handleAvailableMods}
          onAvailableGrades={handleAvailableGrades}
          onSettled={onListSettled}
          onOpen={openDetail}
        />
      ) : view === "unrated" ? (
        <UnratedPlaysList
          userId={userId}
          keyCount={mode.keyCount}
          unratedSort={unratedSort}
          sort={sort}
          hideRanked={hideRanked}
          hideGraveyard={hideGraveyard}
          hideLoved={hideLoved}
          hideLocal={hideLocal}
          maxPerChart={maxPerChart}
          modFilter={modFilter}
          gradeFilter={gradeFilter}
          query={searchQuery}
          refreshNonce={refreshNonce}
          onAvailableMods={handleAvailableMods}
          onAvailableGrades={handleAvailableGrades}
          onSettled={onListSettled}
          onOpen={openDetail}
        />
      ) : (
        <DanPlaysList
          userId={userId}
          keyCount={mode.keyCount}
          side={side}
          sort={sort}
          hideRanked={hideRanked}
          hideGraveyard={hideGraveyard}
          hideLoved={hideLoved}
          hideLocal={hideLocal}
          maxPerChart={maxPerChart}
          showRejected={showRejected}
          modFilter={modFilter}
          gradeFilter={gradeFilter}
          query={searchQuery}
          refreshNonce={refreshNonce}
          onAvailableMods={handleAvailableMods}
          onAvailableGrades={handleAvailableGrades}
          onSettled={onListSettled}
          onOpen={openDetail}
        />
      )}
      {detail ? (
        <MapDetailModal
          entry={detail.entry}
          status={detail.status}
          onClose={() => setDetail(null)}
          play={{
            beatmapId: detail.play.beatmapId,
            username,
            accuracy: detail.play.accuracy,
            pp: detail.play.pp,
            rateMod: rateModFor(detail.play.rate, detail.play.rateMod),
            playedAt: detail.play.playedAt,
            source: detail.play.source,
            mods: playModAcronyms(detail.play),
            daOd: detail.play.daOd ?? null,
            playedOd: detail.play.playedOd ?? null,
            scoreId: detail.play.scoreId,
            userId,
            importId: detail.play.importId,
            sharePath: skillPlayShareLink(username, detail.play, view === "unrated" ? "Overall" : detail.dan ? `dan:${detail.dan.family ?? side}` : axis),
            score: detail.play.score,
            skillRatings: detail.play.skillRatings,
            dan: detail.dan,
            rating: detail.play.rating,
            ratingExcluded: detail.play.ratingExcluded,
            ratingExclusionReason: detail.play.ratingExclusionReason,
            vibroAdjustment: detail.play.vibroAdjustment,
            unrateable: detail.play.unrateable === true,
            ratingLabel: detail.ratingLabel,
            ratingColor: detail.ratingColor,
          }}
        />
      ) : null}
    </div>
  );
}

// --- MSD list -------------------------------------------------------------

function MsdPlaysList({
  userId,
  username: osuName,
  keyCount,
  axis,
  axisMeta,
  sort,
  hideRanked,
  hideGraveyard,
  hideLoved,
  hideLocal,
  maxPerChart,
  showRejected,
  modFilter,
  gradeFilter,
  query,
  refreshNonce,
  onAvailableMods,
  onAvailableGrades,
  onSettled,
  onOpen,
}: {
  userId: number;
  username: string;
  keyCount: number;
  axis: string;
  axisMeta: SkillAxisMeta;
  sort: "rating" | "recent";
  hideRanked: boolean;
  hideGraveyard: boolean;
  hideLoved: boolean;
  hideLocal: boolean;
  maxPerChart: number;
  showRejected: boolean;
  modFilter: ModFilterState;
  gradeFilter: GradeFilter;
  /** The map search, matched against title, artist, difficulty and mapper. */
  query: string;
  /** Bumped by the toolbar's refresh; a change fetches past every cache. */
  refreshNonce: number;
  onAvailableMods: (mods: string[]) => void;
  onAvailableGrades: (grades: string[]) => void;
  onSettled?: (() => void) | undefined;
  onOpen: (play: LivePlayerSkillPlay, rating: { label: string; color: string; dan?: MapDetailPlayContext["dan"] }) => void;
}) {
  // The name the player shows.
  const username = useShownNames()(userId, osuName);
  const { t, i18n } = useLingui();
  const cacheKey = msdCohortKey(userId, keyCount, axis, sort);
  const [cohort, setCohort] = useState<LivePlayerSkillPlay[]>(() =>
    peekCachedCohort(msdCohortCache, cacheKey) ?? []);
  const [visibleLimit, setVisibleLimit] = useState(PLAYS_REVEAL_STEP);
  // Which unrated row has its reason open, if any. One at a time, like the
  // dan list's.
  const [openReason, setOpenReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => peekCachedCohort(msdCohortCache, cacheKey) == null);
  const [error, setError] = useState<string | null>(null);

  /* Which list this is, as opposed to how it is arranged. Changing the sort
     swaps between two cached 200-play cohorts. Changing the keymode or skill
     is a genuinely different list, so showing the outgoing rows under its
     heading would be a lie and that clears. */
  const listIdentity = `${keyCount}:${axis}`;
  const shownIdentity = useRef(listIdentity);
  // A refresh keeps the rows on screen (busy, not skeleton) and reads past the
  // cohort cache and the browser's; the other ordering's cache is dropped too,
  // so flipping Best/Recent after it does not show the older list.
  const seenRefreshNonce = useRef(refreshNonce);

  useEffect(() => {
    let cancelled = false;
    const fresh = seenRefreshNonce.current !== refreshNonce;
    seenRefreshNonce.current = refreshNonce;
    if (shownIdentity.current !== listIdentity) {
      shownIdentity.current = listIdentity;
      setCohort([]);
    }
    if (fresh) msdCohortCache.delete(msdCohortKey(userId, keyCount, axis, oppositeSort(sort)));
    const cached = fresh ? undefined : peekCachedCohort(msdCohortCache, cacheKey);
    if (cached) setCohort(cached);
    setOpenReason(null);
    setLoading(fresh || cached == null);
    setError(null);
    loadMsdCohort(userId, keyCount, axis, sort, { fresh })
      .then((items) => {
        if (cancelled) return;
        setCohort(items);
      })
      .catch((fetchError) => {
        if (cancelled) return;
        setError(fetchError instanceof Error ? fetchError.message : t`Could not load these plays.`);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        onSettled?.();
        // Best/Recent is then a cache swap rather than a click-time request.
        void loadMsdCohort(userId, keyCount, axis, oppositeSort(sort), { fresh }).catch(() => {});
      });
    return () => { cancelled = true; };
  }, [axis, cacheKey, keyCount, listIdentity, onSettled, refreshNonce, sort, userId]);

  const modKey = modFilterKey(modFilter);
  useEffect(() => setVisibleLimit(PLAYS_REVEAL_STEP), [cacheKey, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, showRejected, modKey, gradeFilter, query]);

  // The chips on offer come from the whole cohort, not from what the other
  // filters left, so narrowing by mod never removes the chip that would undo it.
  const cohortMods = useMemo(
    () => relevantModFilterKeys(cohort.flatMap((play) => {
      const mods = playModAcronyms(play);
      return mods ? [mods] : [];
    })),
    [cohort],
  );
  useEffect(() => { onAvailableMods(cohortMods); }, [cohortMods, onAvailableMods]);
  const grades = useMemo(() => cohortGradeKeys(cohort), [cohort]);
  useEffect(() => { onAvailableGrades(grades); }, [grades, onAvailableGrades]);

  const searchRows = useSearchRows(query, cacheKey, () => loadMsdSearchCohort(userId, keyCount, axis, sort));
  const filtered = useMemo(() => {
    const seenPerChart = new Map<number, number>();
    const tokens = searchTokens(query);
    return (searchRows ?? cohort).filter((play) => {
      if (!matchesPlaySearch(play, tokens)) return false;
      // A play still analyzing is waiting, not turned away: the toggle that
      // hides refusals leaves it in place.
      if (!showRejected && play.ratingExcluded && play.ratingExclusionReason !== "pending_calibration") return false;
      if (hiddenByChart(play, { hideRanked, hideGraveyard, hideLoved, hideLocal })) return false;
      if (!matchesPlayModFilter(play, modFilter)) return false;
      if (!matchesPlayGradeFilter(play, gradeFilter)) return false;
      if (maxPerChart > 0) {
        const seen = seenPerChart.get(play.beatmapId) ?? 0;
        if (seen >= maxPerChart) return false;
        seenPerChart.set(play.beatmapId, seen + 1);
      }
      return true;
    });
  }, [cohort, gradeFilter, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, modFilter, query, searchRows, showRejected]);
  const items = filtered.slice(0, visibleLimit);

  const axisLabel = i18n._(axisMeta.labelMsg);
  return (
    <div className="space-y-3">
      <p className="sr-only">{t`${username}'s rated ${axisLabel} plays`}</p>
      <ListShell
        loading={loading && items.length === 0}
        busy={loading && items.length > 0}
        error={error}
        empty={items.length === 0}
        emptyTitle={t`No plays match these filters`}
        shown={items.length}
        total={filtered.length}
        hidden={(searchRows ?? cohort).length - filtered.length}
        onShowMore={items.length < filtered.length
          ? () => setVisibleLimit((current) => Math.min(filtered.length, current + PLAYS_REVEAL_STEP))
          : null}
        loadingMore={false}
      >
        {items.map((play, index) => play.ratingExcluded && play.ratingExclusionReason === "pending_calibration" ? (
          <PendingPlayRow
            key={rowKey(play, index)}
            play={play}
            reason={play.pendingReason ?? "next_pass"}
            position={index + 1}
            expanded={openReason === rowKey(play, index)}
            onToggle={() => setOpenReason((current) => (current === rowKey(play, index) ? null : rowKey(play, index)))}
            onOpen={() => onOpen(play, { label: axisLabel, color: axisMeta.color })}
            onPrefetch={() => prefetchLiveMapSearchEntry(play.beatmapId)}
          />
        ) : play.ratingExcluded ? (
          <UnratedPlayRow
            key={rowKey(play, index)}
            play={play}
            position={index + 1}
            expanded={openReason === rowKey(play, index)}
            onToggle={() => setOpenReason((current) => (current === rowKey(play, index) ? null : rowKey(play, index)))}
            onOpen={() => onOpen(play, { label: axisLabel, color: axisMeta.color })}
            onPrefetch={() => prefetchLiveMapSearchEntry(play.beatmapId)}
          />
        ) : (
          <PlayRow
            key={rowKey(play, index)}
            play={play}
            position={index + 1}
            onOpen={() => onOpen(play, { label: axisLabel, color: axisMeta.color })}
            onPrefetch={() => prefetchLiveMapSearchEntry(play.beatmapId)}
            trailing={(
              <div className="w-14 shrink-0 text-right sm:w-16">
                <div className="text-base font-black leading-none tabular-nums sm:text-lg" style={{ color: axisMeta.color }}>
                  {play.rating.toFixed(2)}
                </div>
                <div className="mt-1 truncate text-[8px] font-semibold uppercase tracking-wide text-osu-f1">{axisLabel}</div>
              </div>
            )}
          />
        ))}
      </ListShell>
    </div>
  );
}

/**
 * A play the accuracy floor left with no rating, in the MSD list's Recent
 * order. Same shape as the dan list's turned-away row: dimmed, the block mark
 * where the number would be, and the reason under the row on tap, since hover
 * is not there on a phone and the row's own tap opens the map.
 */
function UnratedPlayRow({
  play,
  position,
  expanded,
  onToggle,
  onOpen,
  onPrefetch,
}: {
  play: LivePlayerSkillPlay;
  position: number;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onPrefetch: () => void;
}) {
  const { t } = useLingui();
  // Same three states the map card prints (MapDetailModal): a play the
  // compute has not reached yet is pending, not vibro.
  const reason = play.ratingExclusionReason === "msd_floor"
    ? t`Accuracy below skill rating range, so this play has no rating on any skillset.`
    : play.ratingExclusionReason === "pending_calibration"
      ? t`Skill rating recalculation pending`
      : play.ratingExclusionReason === "unverifiable_revision"
        ? t`This chart was edited after this play was set, so the play cannot be matched to the chart's current notes and does not count.`
      : play.ratingExclusionReason === "chart_disabled"
        ? t`This chart does not count toward skill or dan ratings for now.`
        : play.unrateable
          ? t`Unrateable chart. This play does not count toward skill or dan ratings.`
          : t`Vibro detected. This play does not count toward skill or dan ratings.`;
  return (
    <PlayRow
      play={play}
      position={position}
      dimmed
      onOpen={onOpen}
      onPrefetch={onPrefetch}
      trailing={(
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          title={reason}
          className="flex w-14 shrink-0 cursor-pointer flex-col items-end gap-1 sm:w-16"
        >
          <Ban className="h-5 w-5 text-osu-red-light" aria-hidden="true" />
          <span className={`text-[8px] font-semibold uppercase tracking-wide ${expanded ? "text-osu-l2" : "text-osu-f1"}`}>
            <Trans>not rated</Trans>
          </span>
        </button>
      )}
      footer={expanded ? (
        <p className="border-t border-osu-b3/20 px-3 py-2 text-[11px] leading-relaxed text-osu-f1">{reason}</p>
      ) : null}
    />
  );
}

// --- Dan list -------------------------------------------------------------

function DanPlaysList({
  userId,
  keyCount,
  side,
  sort,
  hideRanked,
  hideGraveyard,
  hideLoved,
  hideLocal,
  maxPerChart,
  showRejected,
  modFilter,
  gradeFilter,
  query,
  refreshNonce,
  onAvailableMods,
  onAvailableGrades,
  onSettled,
  onOpen,
}: {
  userId: number;
  keyCount: number;
  side: "rc" | "ln";
  sort: "rating" | "recent";
  hideRanked: boolean;
  hideGraveyard: boolean;
  hideLoved: boolean;
  hideLocal: boolean;
  maxPerChart: number;
  showRejected: boolean;
  modFilter: ModFilterState;
  gradeFilter: GradeFilter;
  /** The map search, matched against title, artist, difficulty and mapper. */
  query: string;
  /** Bumped by the toolbar's refresh; a change fetches past every cache. */
  refreshNonce: number;
  onAvailableMods: (mods: string[]) => void;
  onAvailableGrades: (grades: string[]) => void;
  onSettled?: (() => void) | undefined;
  onOpen: (play: LivePlayerSkillPlay, rating: { label: string; color: string; dan?: MapDetailPlayContext["dan"] }) => void;
}) {
  const { t, i18n } = useLingui();
  // Carry the same Dan evidence into the detail popup as the list row.
  const overallLabel = i18n._(OVERALL_AXIS_META.labelMsg);
  const cacheKey = danCohortKey(userId, keyCount, side, sort);
  const [cohort, setCohort] = useState<DanRow[]>(() => peekCachedCohort(danCohortCache, cacheKey) ?? []);
  const [visibleLimit, setVisibleLimit] = useState(PLAYS_REVEAL_STEP);
  // Which turned-away row has its reason open, if any. One at a time: the
  // reasons are a sentence each and a list of them is the wall of text the
  // block mark exists to replace.
  const [openReason, setOpenReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => peekCachedCohort(danCohortCache, cacheKey) == null);
  const [error, setError] = useState<string | null>(null);
  const listIdentity = `${keyCount}:${side}`;
  const shownIdentity = useRef(listIdentity);
  const seenRefreshNonce = useRef(refreshNonce);

  useEffect(() => {
    let cancelled = false;
    const fresh = seenRefreshNonce.current !== refreshNonce;
    seenRefreshNonce.current = refreshNonce;
    if (shownIdentity.current !== listIdentity) {
      shownIdentity.current = listIdentity;
      setCohort([]);
    }
    if (fresh) danCohortCache.delete(danCohortKey(userId, keyCount, side, oppositeSort(sort)));
    const cached = fresh ? undefined : peekCachedCohort(danCohortCache, cacheKey);
    if (cached) setCohort(cached);
    setOpenReason(null);
    setLoading(fresh || cached == null);
    setError(null);
    loadDanCohort(userId, keyCount, side, sort, { fresh })
      .then((rows) => {
        if (cancelled) return;
        setCohort(rows);
      })
      .catch((fetchError) => {
        if (cancelled) return;
        setError(fetchError instanceof Error ? fetchError.message : t`Could not load these plays.`);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        onSettled?.();
        void loadDanCohort(userId, keyCount, side, oppositeSort(sort), { fresh }).catch(() => {});
      });
    return () => { cancelled = true; };
  }, [cacheKey, keyCount, listIdentity, onSettled, refreshNonce, side, sort, userId]);

  const searchRows = useSearchRows(query, cacheKey, () => loadDanSearchCohort(userId, keyCount, side, sort));

  const modKey = modFilterKey(modFilter);
  useEffect(() => setVisibleLimit(PLAYS_REVEAL_STEP), [cacheKey, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, showRejected, modKey, gradeFilter, query]);

  const cohortMods = useMemo(
    () => relevantModFilterKeys(cohort.flatMap((row) => {
      const mods = playModAcronyms(row.play);
      return mods ? [mods] : [];
    })),
    [cohort],
  );
  useEffect(() => { onAvailableMods(cohortMods); }, [cohortMods, onAvailableMods]);
  const grades = useMemo(() => cohortGradeKeys(cohort.map((row) => row.play)), [cohort]);
  useEffect(() => { onAvailableGrades(grades); }, [grades, onAvailableGrades]);

  const { rows, hidden } = useMemo(() => {
    const seenPerChart = new Map<number, number>();
    const kept: DanRow[] = [];
    const tokens = searchTokens(query);
    const source = searchRows ?? cohort;
    for (const row of source) {
      if (!matchesPlaySearch(row.play, tokens)) continue;
      if (!showRejected && row.kind === "rejected") continue;
      if (hiddenByChart(row.play, { hideRanked, hideGraveyard, hideLoved, hideLocal })) continue;
      if (!matchesPlayModFilter(row.play, modFilter)) continue;
      if (!matchesPlayGradeFilter(row.play, gradeFilter)) continue;
      if (maxPerChart > 0) {
        const seen = seenPerChart.get(row.play.beatmapId) ?? 0;
        if (seen >= maxPerChart) continue;
        seenPerChart.set(row.play.beatmapId, seen + 1);
      }
      kept.push(row);
    }
    return { rows: kept, hidden: source.length - kept.length };
  }, [cohort, gradeFilter, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, showRejected, modFilter, query, searchRows]);
  const visibleRows = rows.slice(0, visibleLimit);

  return (
    <div className="space-y-3">
      <ListShell
        loading={loading && cohort.length === 0}
        busy={loading && cohort.length > 0}
        error={error}
        empty={visibleRows.length === 0}
        emptyTitle={t`No plays match these filters`}
        shown={visibleRows.length}
        total={rows.length}
        hidden={hidden}
        onShowMore={visibleRows.length < rows.length
          ? () => setVisibleLimit((current) => Math.min(rows.length, current + PLAYS_REVEAL_STEP))
          : null}
        loadingMore={false}
      >
        {visibleRows.map((row, index) => {
          const key = `${row.kind}:${rowKey(row.play, index)}`;
          const open = () => onOpen(row.play, {
            label: overallLabel,
            color: OVERALL_AXIS_META.color,
            // A play still analyzing has no dan marks: the card says so where
            // the rating would print, off the play's own exclusion reason.
            dan: row.kind === "pending" ? undefined : row.kind === "clear" ? {
              chartRating: row.clear.chartDan,
              chartLabel: row.clear.chartDanLabel,
              creditedRating: row.clear.creditedDan,
              creditedLabel: row.clear.creditedDanLabel,
              courseCredit: row.clear.credential != null,
              accuracy: row.clear.clearAccuracy,
              currency: row.clear.currency,
              family: side,
            } : {
              chartRating: row.rejected.chartDan,
              chartLabel: row.rejected.chartDanLabel,
              accuracy: row.rejected.clearAccuracy,
              currency: row.rejected.currency,
              rejection: <DanRejectionExplanation rejected={row.rejected} />,
              family: row.rejected.side ?? side,
            },
          });
          const prefetch = () => prefetchLiveMapSearchEntry(row.play.beatmapId);
          return row.kind === "rejected" ? (
            <DanRejectedRow
              key={key}
              rejected={row.rejected}
              keyCount={keyCount}
              position={index + 1}
              expanded={openReason === key}
              onToggle={() => setOpenReason((current) => (current === key ? null : key))}
              onOpen={open}
              onPrefetch={prefetch}
            />
          ) : row.kind === "pending" ? (
            <PendingPlayRow
              key={key}
              play={row.play}
              reason={row.pending.reason}
              position={index + 1}
              expanded={openReason === key}
              onToggle={() => setOpenReason((current) => (current === key ? null : key))}
              onOpen={open}
              onPrefetch={prefetch}
            />
          ) : (
            <PlayRow
              key={key}
              play={row.play}
              position={index + 1}
              onOpen={open}
              onPrefetch={prefetch}
              badge={<DanSkillsetBadge skillsets={row.clear.skillsets} />}
              trailing={<DanCreditCell clear={row.clear} keyCount={keyCount} side={side} />}
            />
          );
        })}
      </ListShell>
    </div>
  );
}

/**
 * Which dan skillset the play was read as.
 *
 * The tile is not a property of the chart, it is where the clear rules filed
 * THIS play: the same chart at a different rate can land elsewhere, and a
 * chart the rules deliberately share sits in two at once, which prints as
 * "Speed/Tech" rather than picking a winner. Without this a reader can see
 * their jack dan move and have no way to tell which plays moved it.
 */
function DanSkillsetBadge({ skillsets }: { skillsets: string[] | undefined }) {
  const { i18n } = useLingui();
  const known = (skillsets ?? []).map((id) => DAN_SKILLSET_META[id]).filter((meta) => meta != null);
  if (known.length === 0) return null;
  return (
    <span
      className="rounded bg-osu-b3/35 px-1 py-0.5 font-bold"
      // The first tile is the primary one, so it owns the color; the rest of
      // the name rides along in it rather than splitting the badge in two.
      style={{ color: known[0].color }}
    >
      {known.map((meta) => i18n._(meta.labelMsg)).join("/")}
    </span>
  );
}

/**
 * A dan level, as its course's own logo.
 *
 * The artwork IS the level everywhere else on the site (the maps badges, the
 * profile chips), so a list of clears that spelled "gamma-" in text would be
 * the one place a reader has to translate. The tier suffix rides top-right
 * like an exponent, colored by where inside the level the credit sits.
 *
 * No approximation marker, unlike DanLevelBadge: that badge shows an estimate
 * OF A PLAYER and says so with a "~", while this is one clear's exact credit
 * on one chart. Keymodes with no artwork fall back to the words.
 */
function DanCreditCell({
  clear,
  keyCount,
  side,
}: {
  clear: LivePlayerDanEvidencePlay;
  keyCount: number;
  side: "rc" | "ln";
}) {
  const { t } = useLingui();
  const chart = clear.chartDanLabel;
  const credit = clear.creditedDanLabel;
  // A reduced number can still sit in the chart's display tier.
  const reduced = clear.creditedDan < clear.chartDan;
  const title = reduced
    ? t`Below the full-clear requirement: reduced credit, even if the dan label stays the same`
    : credit === chart
    ? undefined
    : t`A ${chart} chart, credited as ${credit} at this accuracy`;
  return (
    <div className="flex w-20 shrink-0 flex-col items-end gap-1 sm:w-24" title={title}>
      <DanMark label={credit} keyCount={keyCount} side={side} />
      <span className="text-[8px] font-semibold uppercase tracking-wide tabular-nums text-osu-f1">
        {formatAccuracy(clear.clearAccuracy)}
      </span>
    </div>
  );
}

/**
 * The tail of a turned-away play: the block icon the whole surface exists for.
 *
 * The reason lives in the title rather than in a line under the row, because a
 * list of thirty refusals with thirty sentences under them is unreadable and
 * the reason is the follow-up question, not the answer.
 */
/**
 * A rated play the dan rules turned away, with the rule reachable on a phone.
 *
 * Hover carries the reason on a pointer, but a touch device has no hover and
 * tapping the row opens the map card, so the reason was unreadable exactly
 * where the row is smallest. The tail is its own button: it expands the reason
 * under the row instead of opening the map, and the row keeps its own tap.
 */
export function DanRejectionExplanation({ rejected }: { rejected: LivePlayerDanRejectedPlay }) {
  return <>{useDanRejectionReason(rejected)}</>;
}

function useDanRejectionReason(rejected: LivePlayerDanRejectedPlay): string {
  const { t } = useLingui();
  // Written out here rather than in a helper taking `t`: the Lingui macro only
  // sees a `t` it can follow to a useLingui call in the same scope, and a `t`
  // handed in as an argument silently leaves its strings out of the catalog.
  const accuracy = rejected.clearAccuracy;
  const bar = rejected.bar;
  // The number this play actually missed is the credit window's floor, not the
  // pass bar: a clear under the bar still credits a decayed dan until it falls
  // out of the window, so naming only the bar reads as a rule the credited
  // rows below it are breaking.
  const minAccuracy = rejected.minAccuracy;
  const od = rejected.od;
  // When the ladder is judged on a different formula than the score screen
  // shows (a stable play on the 4K LN ladder is read as ScoreV2, a lazer play
  // on a rice ladder as stable), a bare "this play got 94.20%" under a screen
  // that says 94.94% reads as a bug. Name the formula on both numbers and say
  // which number the screen shows instead.
  const currency = rejected.currency ? accuracyCurrencyLabel(rejected.currency) : null;
  const displayed = rejected.play.accuracy;
  const belowBar = (floor: number, acc: number): string => {
    const floorText = formatAccuracy(floor);
    const accText = formatAccuracyAgainst(acc, floor);
    if (currency == null) return t`Minimum required for dan credit is ${floorText}. This play got ${accText}.`;
    if (displayed == null || formatAccuracy(displayed) === formatAccuracy(acc)) {
      return t`Minimum required for dan credit is ${floorText} ${currency}. This play got ${accText} ${currency}.`;
    }
    const displayedText = formatAccuracy(displayed);
    return t`Minimum required for dan credit is ${floorText} ${currency}. This play got ${accText} ${currency}, not the ${displayedText} the score screen shows.`;
  };
  if (rejected.reason === "chart_repeat_limit") {
    // "Best" is the dan credit, not the rate: a higher rate under the bar can
    // credit less than a lower one over it, so both numbers are named.
    const kept = rejected.kept;
    if (kept == null || rejected.creditedDan == null || kept.creditedDan <= rejected.creditedDan) {
      return t`Only your rate play with the highest Dan credit on the same chart counts toward Dan.`;
    }
    const keptCredit = formatDanValue(kept.creditedDan);
    const ownCredit = formatDanValue(rejected.creditedDan);
    if (kept.rate === rejected.play.rate) {
      return t`Only your rate play with the highest Dan credit on the same chart counts toward Dan. Another play has ${keptCredit}, this one has ${ownCredit}.`;
    }
    const keptRate = `${kept.rate.toFixed(2)}x`;
    return t`Only your rate play with the highest Dan credit on the same chart counts toward Dan. Your ${keptRate} play has ${keptCredit}, this one has ${ownCredit}.`;
  }
  const reason = (rejected.reason === "rate_vibro" || rejected.reason === "chart_vibro") && rejected.play.unrateable
    ? t`Unrateable chart. This play does not count toward skill or dan ratings.`
    : rejected.reason === "rate_vibro"
    ? t`Vibro detected. This play does not count toward skill or dan ratings.`
    : rejected.reason === "chart_vibro"
      ? t`Vibro detected in this chart. This play does not count toward skill or dan ratings.`
      : rejected.reason === "below_bar"
        ? (minAccuracy != null && bar != null && accuracy != null
          ? belowBar(minAccuracy, accuracy)
          : bar != null && accuracy != null
            ? belowBar(bar, accuracy)
            : t`This play is under the minimum accuracy required for dan credit.`)
        : rejected.reason === "low_od"
          ? (od != null
            ? t`This play was judged at OD ${od.toFixed(1)}. A dan clear has to be played at a higher OD than that.`
            : t`This play was judged at a lower OD than a dan clear has to be played at.`)
          : rejected.reason === "ez_windows"
            ? (rejected.play.mods?.includes("EZ") === false
              ? t`This play's file has a lower OD than the chart on osu!, so this accuracy was not set against the windows a dan clear is judged on.`
              : t`Easy widened every hit window, so this accuracy was not set against the windows a dan clear is judged on.`)
            : rejected.reason === "jumptrill"
              ? t`Jumptrill chart. This play counts toward skill ratings but not toward dan.`
            : rejected.reason === "chart_ineligible"
              ? t`This chart is not built in a way a dan level can be read off a clear of it.`
              : rejected.reason === "chart_unanalyzed"
                ? t`This chart has not been analyzed yet, so there is no dan level to credit. It can count later.`
                : rejected.reason === "chart_disabled"
                  ? t`This chart does not count toward skill or dan ratings for now.`
                : rejected.reason === "unverifiable_revision"
                  ? t`This chart was edited after this play was set, so the play cannot be matched to the chart's current notes and does not count toward dan.`
                : rejected.reason === "no_chart_dan"
                  ? t`This chart has no dan level at the rate it was played at.`
                  : rejected.reason === "no_accuracy"
                    ? t`The judgement counts for this play are gone, so there is no accuracy to check it against.`
                    : t`This play counts for nothing on the dan estimate.`;
  return reason;
}

function DanRejectedRow({
  rejected,
  keyCount,
  position,
  expanded,
  onToggle,
  onOpen,
  onPrefetch,
}: {
  rejected: LivePlayerDanRejectedPlay;
  keyCount: number;
  position: number;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onPrefetch: () => void;
}) {
  const reason = useDanRejectionReason(rejected);
  // The level it was aiming at, dimmed, with the block mark over its corner:
  // the reader sees what the clear would have been worth and that it is not,
  // in the same column and the same shape the credited rows use.
  return (
    <PlayRow
      play={rejected.play}
      position={position}
      dimmed
      onOpen={onOpen}
      onPrefetch={onPrefetch}
      badge={<DanSkillsetBadge skillsets={rejected.skillsets} />}
      trailing={(
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          title={reason}
          className="flex w-20 shrink-0 cursor-pointer flex-col items-end gap-1 sm:w-24"
        >
          <span className="relative inline-flex">
            {rejected.chartDanLabel ? (
              <DanMark label={rejected.chartDanLabel} keyCount={keyCount} side={rejected.side} dimmed />
            ) : (
              <span className="block h-8 w-8" />
            )}
            <Ban
              className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-osu-b5 text-osu-red-light"
              aria-hidden="true"
            />
          </span>
          <span className={`text-[8px] font-semibold uppercase tracking-wide ${expanded ? "text-osu-l2" : "text-osu-f1"}`}>
            <Trans>does not count</Trans>
          </span>
        </button>
      )}
      footer={expanded ? (
        <p className="border-t border-osu-b3/20 px-3 py-2 text-[11px] leading-relaxed text-osu-f1">{reason}</p>
      ) : null}
    />
  );
}

/**
 * A play the rating has not reached yet, in either list's Recent order: the
 * row is there, undimmed, with "in queue" where the number will go. The tail
 * opens the reason the same way a turned-away row does, so a phone can read it.
 */
function PendingPlayRow({
  play,
  reason: reasonKey,
  position,
  expanded,
  onToggle,
  onOpen,
  onPrefetch,
}: {
  play: LivePlayerSkillPlay;
  reason: LivePlayerDanPendingPlay["reason"];
  position: number;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onPrefetch: () => void;
}) {
  const { t } = useLingui();
  const reason = reasonKey === "revision"
    ? t`The chart changed on osu! and is waiting for a fresh check. The play is rated once that lands.`
    : reasonKey === "rate_vibro"
      ? t`Waiting for a vibro check pass. The play is rated right after.`
      : t`Waiting for the next rating pass. The play is rated then, and this list updates on its own.`;
  return (
    <PlayRow
      play={play}
      position={position}
      onOpen={onOpen}
      onPrefetch={onPrefetch}
      trailing={(
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); onToggle(); }}
          aria-expanded={expanded}
          title={reason}
          className="flex w-20 shrink-0 cursor-pointer flex-col items-end gap-1 rounded-md py-0.5 text-right sm:w-24"
        >
          {/* A still icon on purpose: a spinner promises a result in seconds,
              and this line can sit for hours behind the chart re-check queue. */}
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-osu-l2">
            <Clock className="h-3.5 w-3.5 text-osu-f1" aria-hidden="true" />
            <Trans>in queue</Trans>
          </span>
          <span className="text-[8px] font-semibold uppercase tracking-wide tabular-nums text-osu-f1">
            {play.accuracy != null ? formatAccuracy(play.accuracy) : ""}
          </span>
        </button>
      )}
      footer={expanded ? (
        <p className="border-t border-osu-b3/20 px-3 py-2 text-[11px] leading-relaxed text-osu-f1">{reason}</p>
      ) : null}
    />
  );
}

// --- Unrated list ---------------------------------------------------------

function UnratedPlaysList({
  userId,
  keyCount,
  unratedSort,
  sort,
  hideRanked,
  hideGraveyard,
  hideLoved,
  hideLocal,
  maxPerChart,
  modFilter,
  gradeFilter,
  query,
  refreshNonce,
  onAvailableMods,
  onAvailableGrades,
  onSettled,
  onOpen,
}: {
  userId: number;
  keyCount: number;
  unratedSort: UnratedSortKey;
  sort: "rating" | "recent";
  hideRanked: boolean;
  hideGraveyard: boolean;
  hideLoved: boolean;
  hideLocal: boolean;
  maxPerChart: number;
  modFilter: ModFilterState;
  gradeFilter: GradeFilter;
  /** The map search, matched against title, artist, difficulty and mapper. */
  query: string;
  /** Bumped by the toolbar's refresh; a change fetches past every cache. */
  refreshNonce: number;
  onAvailableMods: (mods: string[]) => void;
  onAvailableGrades: (grades: string[]) => void;
  onSettled?: (() => void) | undefined;
  onOpen: (play: LivePlayerSkillPlay, rating: { label: string; color: string; dan?: MapDetailPlayContext["dan"] }) => void;
}) {
  const { t, i18n } = useLingui();
  const overallLabel = i18n._(OVERALL_AXIS_META.labelMsg);
  const cacheKey = unratedCohortKey(userId, keyCount, unratedSort, sort);
  const [cohort, setCohort] = useState<LivePlayerUnratedPlay[]>(() => peekCachedCohort(unratedCohortCache, cacheKey) ?? []);
  const [visibleLimit, setVisibleLimit] = useState(PLAYS_REVEAL_STEP);
  const [loading, setLoading] = useState(() => peekCachedCohort(unratedCohortCache, cacheKey) == null);
  const [error, setError] = useState<string | null>(null);
  // A keymode is a different list; the number ranked by is the same plays
  // re-ordered, so the outgoing rows stay up while the new order lands.
  const listIdentity = `${keyCount}`;
  const shownIdentity = useRef(listIdentity);
  const seenRefreshNonce = useRef(refreshNonce);

  useEffect(() => {
    let cancelled = false;
    const fresh = seenRefreshNonce.current !== refreshNonce;
    seenRefreshNonce.current = refreshNonce;
    if (shownIdentity.current !== listIdentity) {
      shownIdentity.current = listIdentity;
      setCohort([]);
    }
    if (fresh) unratedCohortCache.delete(unratedCohortKey(userId, keyCount, unratedSort, oppositeSort(sort)));
    const cached = fresh ? undefined : peekCachedCohort(unratedCohortCache, cacheKey);
    if (cached) setCohort(cached);
    setLoading(fresh || cached == null);
    setError(null);
    loadUnratedCohort(userId, keyCount, unratedSort, sort, { fresh })
      .then((items) => {
        if (cancelled) return;
        setCohort(items);
      })
      .catch((fetchError) => {
        if (cancelled) return;
        setError(fetchError instanceof Error ? fetchError.message : t`Could not load these plays.`);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        onSettled?.();
        void loadUnratedCohort(userId, keyCount, unratedSort, oppositeSort(sort), { fresh }).catch(() => {});
      });
    return () => { cancelled = true; };
  }, [cacheKey, keyCount, listIdentity, onSettled, refreshNonce, sort, unratedSort, userId]);

  const modKey = modFilterKey(modFilter);
  useEffect(() => setVisibleLimit(PLAYS_REVEAL_STEP), [cacheKey, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, modKey, gradeFilter, query]);

  const cohortMods = useMemo(
    () => relevantModFilterKeys(cohort.flatMap((item) => {
      const mods = playModAcronyms(item.play);
      return mods ? [mods] : [];
    })),
    [cohort],
  );
  useEffect(() => { onAvailableMods(cohortMods); }, [cohortMods, onAvailableMods]);
  const grades = useMemo(() => cohortGradeKeys(cohort.map((item) => item.play)), [cohort]);
  useEffect(() => { onAvailableGrades(grades); }, [grades, onAvailableGrades]);

  const searchRows = useSearchRows(query, cacheKey, () => loadUnratedSearchCohort(userId, keyCount, unratedSort, sort));
  const filtered = useMemo(() => {
    const seenPerChart = new Map<number, number>();
    const tokens = searchTokens(query);
    return (searchRows ?? cohort).filter((item) => {
      if (!matchesPlaySearch(item.play, tokens)) return false;
      if (hiddenByChart(item.play, { hideRanked, hideGraveyard, hideLoved, hideLocal })) return false;
      if (!matchesPlayModFilter(item.play, modFilter)) return false;
      if (!matchesPlayGradeFilter(item.play, gradeFilter)) return false;
      if (maxPerChart > 0) {
        const seen = seenPerChart.get(item.play.beatmapId) ?? 0;
        if (seen >= maxPerChart) return false;
        seenPerChart.set(item.play.beatmapId, seen + 1);
      }
      return true;
    });
  }, [cohort, gradeFilter, hideGraveyard, hideLocal, hideLoved, hideRanked, maxPerChart, modFilter, query, searchRows]);
  const items = filtered.slice(0, visibleLimit);

  return (
    <div className="space-y-3">
      <ListShell
        loading={loading && items.length === 0}
        busy={loading && items.length > 0}
        error={error}
        empty={items.length === 0}
        emptyTitle={cohort.length === 0 ? t`No unrated plays on this keymode` : t`No plays match these filters`}
        shown={items.length}
        total={filtered.length}
        hidden={(searchRows ?? cohort).length - filtered.length}
        onShowMore={items.length < filtered.length
          ? () => setVisibleLimit((current) => Math.min(filtered.length, current + PLAYS_REVEAL_STEP))
          : null}
        loadingMore={false}
      >
        {items.map((item, index) => (
          <PlayRow
            key={rowKey(item.play, index)}
            play={item.play}
            position={index + 1}
            onOpen={() => onOpen(item.play, {
              label: overallLabel,
              color: OVERALL_AXIS_META.color,
              dan: {
                chartRating: item.dan?.rawDan ?? null,
                chartLabel: item.dan?.label ?? null,
                accuracy: item.play.accuracy,
                family: item.dan?.side ?? null,
                rejection: <DanRejectionExplanation rejected={unratedRejection(item)} />,
              },
            })}
            onPrefetch={() => prefetchLiveMapSearchEntry(item.play.beatmapId)}
            badge={<UnratedReasonBadge reason={item.reason} rate={item.play.rate} unrateable={item.play.unrateable === true} />}
            trailing={<UnratedValueCell item={item} keyCount={keyCount} unratedSort={unratedSort} />}
          />
        ))}
      </ListShell>
    </div>
  );
}

/** The dan list's own shape for a turned-away play, so the map card can
 *  print the same sentence it does there. */
export function unratedRejection(item: LivePlayerUnratedPlay): LivePlayerDanRejectedPlay {
  return {
    play: item.play,
    reason: item.reason,
    side: item.dan?.side ?? null,
    chartDan: item.dan?.rawDan ?? null,
    chartDanLabel: item.dan?.label ?? null,
    clearAccuracy: null,
    bar: null,
    od: null,
  };
}

function UnratedReasonBadge({ reason, rate, unrateable }: { reason: LivePlayerUnratedPlay["reason"]; rate: number; unrateable: boolean }) {
  const { t } = useLingui();
  const label = unrateable && reason !== "chart_ineligible"
    ? t`unrateable`
    : reason === "rate_vibro"
    ? t`vibro at ${rate.toFixed(2)}x`
    : reason === "chart_vibro"
      ? t`vibro`
      : t`cannot be rated`;
  return <span className="rounded bg-osu-red-light/15 px-1 py-0.5 font-bold text-osu-red-light">{label}</span>;
}

/**
 * The tail of an unrated row: the number the list is ranked by, large, with
 * the other two under it so a reader can compare without re-sorting.
 */
function UnratedValueCell({ item, keyCount, unratedSort }: { item: LivePlayerUnratedPlay; keyCount: number; unratedSort: UnratedSortKey }) {
  const { t } = useLingui();
  const locale = useLocale();
  const lead = unratedSort === "dan" ? (
    item.dan?.label ? <DanMark label={item.dan.label} keyCount={keyCount} side={item.dan.side} /> : <span className="text-sm text-osu-f1">-</span>
  ) : (
    <div
      className="text-base font-black leading-none tabular-nums sm:text-lg"
      style={{ color: unratedSort === "pp" ? "#ff66aa" : OVERALL_AXIS_META.color }}
    >
      {unratedSort === "pp"
        ? (item.pp != null ? formatPP(item.pp, locale) : "-")
        : (item.msd != null ? item.msd.toFixed(2) : "-")}
    </div>
  );
  const leadLabel = unratedSort === "pp" ? "pp" : unratedSort === "msd" ? t`rating` : t`chart dan`;
  const rest = (["pp", "msd", "dan"] as const).filter((axis) => axis !== unratedSort).map((axis) => {
    const value = axis === "pp"
      ? (item.pp != null ? formatPP(item.pp, locale) : "-")
      : axis === "msd"
        ? (item.msd != null ? item.msd.toFixed(2) : "-")
        : (item.dan?.label ?? "-");
    return `${axis === "pp" ? "pp" : axis === "msd" ? t`rating` : t`dan`} ${value}`;
  });
  return (
    <div className="flex w-20 shrink-0 flex-col items-end gap-1 text-right sm:w-24">
      {lead}
      <div className="text-[8px] font-semibold uppercase tracking-wide text-osu-f1">{leadLabel}</div>
      <div className="hidden text-[9px] tabular-nums text-osu-f1 sm:block">{rest.join(" · ")}</div>
    </div>
  );
}

// --- shared pieces --------------------------------------------------------

function PlayRow({
  play,
  position,
  trailing,
  badge = null,
  footer = null,
  dimmed = false,
  onOpen,
  onPrefetch,
}: {
  play: LivePlayerSkillPlay;
  position: number;
  trailing: ReactNode;
  /** An extra badge on the meta line, beside the keymode and the status. */
  badge?: ReactNode;
  /** A full-width line under the row, for anything the tail cannot hold. */
  footer?: ReactNode;
  dimmed?: boolean;
  onOpen: () => void;
  // Warms the catalog entry ahead of the click, same as the skill plays modal.
  onPrefetch: () => void;
}) {
  const { t, i18n } = useLingui();
  const locale = useLocale();
  // osu!'s own status colors, from the same table the maps grid draws, so a
  // green chip means the same thing on both surfaces.
  const status = play.beatmapStatus ? beatmapStatusPill(play.beatmapStatus) : null;
  // The tail sits outside the button rather than inside it: a row whose tail
  // is itself a control (the dan list's "why not") cannot nest one button in
  // another, and the whole row would swallow the tap either way.
  return (
    <div
      className={`group w-full min-w-0 rounded-xl border border-transparent bg-osu-b4/55 transition-colors hover:border-osu-b3/30 hover:bg-osu-b4 ${
        dimmed ? "opacity-60" : ""
      }`}
    >
    <div className="flex min-w-0 items-center gap-2 px-2 py-2 sm:gap-3 sm:px-3">
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left sm:gap-3"
      title={t`View map details`}
    >
      <span className="w-6 shrink-0 text-right text-[11px] font-bold tabular-nums text-osu-f1 sm:w-7 sm:text-xs">{position}.</span>
      <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded-md bg-osu-b3/35 sm:h-12 sm:w-20">
        {play.coverUrl ? (
          <img
            src={play.coverUrl}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
          />
        ) : null}
        <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/[0.06]" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-xs font-semibold text-white sm:text-sm"><SongTitle beatmapsetId={play.beatmapsetId} title={play.title} /></span>
          <span className="hidden min-w-0 shrink-[3] truncate text-[10px] text-osu-f1 md:inline">[{play.version}]</span>
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] text-osu-f1 sm:text-[10px]">
          <span className="max-w-44 truncate">
            <SongArtist beatmapsetId={play.beatmapsetId} artist={play.artist} /><span className="md:hidden"> · [{play.version}]</span>
          </span>
          <span className="rounded bg-osu-b3/35 px-1 py-0.5 font-bold text-osu-yellow">{play.keyCount}K</span>
          {badge}
          {status ? (
            <span className={`rounded px-1 py-0.5 font-bold ${status.className}`}>{i18n._(status.label)}</span>
          ) : null}
          <PlayModBadges play={play} />
          {playHasReplay(play) ? <ReplayChip scoreId={play.scoreId!} beatmapsetId={play.beatmapsetId} /> : null}
          {play.playedAt ? (
            <span className="hidden sm:inline" title={formatTimeAgoTooltip(play.playedAt, locale)}>
              {formatTimeAgo(play.playedAt, locale)}
            </span>
          ) : null}
        </div>
      </div>
      <div className="hidden shrink-0 items-end gap-4 text-right sm:flex">
        {/* Fixed widths, and the pp slot stays when a play has none, so the
            columns line up down the list. */}
        <div className="w-12">
          {play.accuracy != null ? (
            <>
              <div className="text-xs font-semibold tabular-nums text-osu-l2">{formatAccuracy(play.accuracy)}</div>
              <div className="mt-0.5 text-[8px] uppercase tracking-wide text-osu-f1">{t`accuracy`}</div>
            </>
          ) : null}
        </div>
        <div className="w-11">
          {play.pp != null ? (
            <>
              <div className="text-xs font-bold tabular-nums text-osu-pink-light">{formatPP(play.pp)}</div>
              <div className="mt-0.5 text-[8px] uppercase tracking-wide text-osu-f1">pp</div>
            </>
          ) : null}
        </div>
      </div>
    </button>
    {trailing}
    </div>
    {footer}
    </div>
  );
}

function playHasReplay(play: LivePlayerSkillPlay): boolean {
  return play.scoreId != null && play.score?.hasReplay === true;
}

function ListShell({
  loading,
  busy,
  error,
  empty,
  emptyTitle,
  shown,
  total,
  hidden,
  onShowMore,
  loadingMore,
  children,
}: {
  /** No rows to show yet: draw the skeleton. */
  loading: boolean;
  /** Rows on screen, a read in flight behind them. */
  busy: boolean;
  error: string | null;
  empty: boolean;
  emptyTitle: string;
  shown: number;
  total: number;
  hidden: number;
  onShowMore: (() => void) | null;
  loadingMore: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  /* The height the list stood at before it emptied. A keymode or a skill is a
     different list and has to clear, and seven skeleton rows in place of forty
     real ones takes the page out from under whoever was reading it. Holding
     the outgoing height means one correction when the rows land instead of a
     collapse and a re-expansion. */
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastHeight = useRef<number | null>(null);
  useEffect(() => {
    if (loading || !listRef.current) return;
    const height = listRef.current.getBoundingClientRect().height;
    if (height > 0) lastHeight.current = height;
  });

  if (loading) {
    return (
      <div className="space-y-1.5" style={lastHeight.current != null ? { minHeight: lastHeight.current } : undefined}>
        {Array.from({ length: 7 }).map((_, index) => <PlayRowSkeleton key={index} />)}
      </div>
    );
  }
  if (empty) {
    return (
      <div ref={listRef} className="px-4 py-14 text-center">
        <div className="text-sm font-semibold text-osu-l2">{error ? t`Could not load these plays` : emptyTitle}</div>
        <div className="mt-1 text-xs text-osu-f1">
          {error ?? t`Try turning a filter off.`}
        </div>
      </div>
    );
  }
  return (
    <div ref={listRef} className="space-y-3">
      {/* Dimmed, not replaced: the rows are still the answer, just not yet
          the answer to the question that was asked half a second ago. */}
      <div aria-busy={busy} className={`space-y-1.5 transition-opacity ${busy ? "opacity-50" : ""}`}>{children}</div>
      {error ? (
        <div className="rounded-lg border border-osu-red-light/20 bg-osu-red-light/5 px-3 py-2 text-center text-[11px] text-osu-red-light">
          {error}
        </div>
      ) : null}
      {onShowMore ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onShowMore}
            disabled={loadingMore}
            className="rounded-lg border border-osu-b3/30 bg-osu-b4 px-5 py-2 text-xs font-semibold text-osu-l2 transition-colors hover:border-osu-pink/30 hover:bg-osu-b3/50 hover:text-white disabled:cursor-wait disabled:opacity-60"
          >
            {loadingMore ? t`Loading…` : t`Show more`}
          </button>
        </div>
      ) : null}
      <div className="text-center text-[10px] text-osu-f1">
        {hidden > 0
          ? t`Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}, ${hidden.toLocaleString("en-US")} hidden by filters`
          : t`Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`}
      </div>
    </div>
  );
}

function PlayRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-osu-b4/55 px-3 py-2">
      <Skeleton className="h-3 w-5" />
      <Skeleton className="h-12 w-20 rounded-md" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton className="h-2.5 w-1/3" />
      </div>
      <Skeleton className="h-5 w-12" />
    </div>
  );
}

/**
 * A short, fixed set of mutually exclusive options, drawn as one track.
 *
 * Used where the options are few and the label would only repeat what they
 * already say: "7K 4K 6K" needs no heading reading "keymode". The track is
 * what groups them, which is why these can sit next to each other without a
 * caption between every pair.
 */
export function Segmented<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  shape = "pill",
}: {
  ariaLabel: string;
  value: T;
  options: Array<{ value: T; label: string; onPrefetch?: () => void }>;
  onChange: (next: T) => void;
  /**
   * `pill` is the filter track. `tabs` is the squarer, divided version for a
   * switch that changes what the whole panel shows rather than filtering it.
   */
  shape?: "pill" | "tabs";
}) {
  const tabs = shape === "tabs";
  const activeIndex = options.findIndex((option) => option.value === value);
  return (
    // A profile with a mode for every keymode MinaCalc rates makes this wider
    // than a phone row. It scrolls inside its own pill rather than running off
    // the screen, so the controls beside it stay put.
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full items-center overflow-x-auto scrollbar-hide p-0.5 ${tabs ? CONTROL_TABS_CLASS : CONTROL_TRACK_CLASS}`}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <Fragment key={String(option.value)}>
            {tabs && index > 0 ? (
              // The line between two segments, dropped where the active fill
              // already draws the edge.
              <span
                aria-hidden
                className={`h-3.5 w-px shrink-0 bg-osu-b3/45 transition-opacity ${
                  index === activeIndex || index - 1 === activeIndex ? "opacity-0" : ""
                }`}
              />
            ) : null}
            <button
              type="button"
              onClick={() => onChange(option.value)}
              onPointerEnter={option.onPrefetch}
              onFocus={option.onPrefetch}
              aria-pressed={active}
              className={`shrink-0 cursor-pointer px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${tabs ? "rounded-md px-3" : "rounded-full"} ${
                active ? "bg-osu-b3 text-white" : "text-osu-f1 hover:text-osu-l1"
              }`}
            >
              {option.label}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * The list's subject: which skill, or which side of the dan ladder.
 *
 * Loose pills rather than a track, because this set is long enough to wrap and
 * a wrapped track reads as a broken box. The active one takes its own color,
 * which is the same color the rating column is drawn in, so the choice and the
 * number it produces are visibly the same thing.
 */
function PillGroup<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: Array<{ value: T; label: string; color: string; onPrefetch?: () => void }>;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            onPointerEnter={option.onPrefetch}
            onFocus={option.onPrefetch}
            aria-pressed={active}
            className={`cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
              active ? "bg-osu-b3/70" : "text-osu-f1 hover:bg-osu-b4 hover:text-osu-l1"
            }`}
            style={active ? { color: option.color } : undefined}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The button the narrowing controls open from, and the panel they sit in.
 *
 * The count is what makes a closed button honest: a list quietly thinned by a
 * setting nobody can see is the reason the button tints and numbers itself.
 * The panel stays open while its controls are used, since several are often
 * set together, and closes on a click outside or Escape.
 */
function FiltersMenu({
  open,
  activeCount,
  onOpenChange,
  children,
}: {
  open: boolean;
  activeCount: number;
  onOpenChange: (next: boolean) => void;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onOpenChange, open]);
  return (
    // Below sm the panel hangs from the whole toolbar rather than the button,
    // which sits mid-row there and would push it off the left edge.
    <div ref={rootRef} className="sm:relative">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className={`inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${CONTROL_TRACK_CLASS} ${
          activeCount > 0 ? "bg-osu-pink/15 text-osu-pink-light" : "text-osu-f1 hover:text-osu-l1"
        }`}
      >
        <SlidersHorizontal size={12} />
        <Trans>Filters</Trans>
        {activeCount > 0 ? <span className="tabular-nums">{activeCount}</span> : null}
        <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 grid sm:left-auto sm:w-max sm:max-w-[calc(100vw-2rem)] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 rounded-xl bg-osu-b4 p-3 shadow-xl ring-1 ring-osu-b3/45">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** One line of the filters panel: its label, then its buttons. */
function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="text-[11px] text-osu-f1">{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
        {children}
      </div>
    </>
  );
}

/**
 * The per-chart rate cap: how many plays of the same chart a list may repeat.
 * A cap that is on wears pink, the color every filter that is thinning the
 * list wears.
 */
function RateCapControl({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  const { t } = useLingui();
  const capped = value !== 0;
  return (
    <>
      {SKILL_PLAYS_RATE_CAPS.map((cap) => {
        const active = cap === value;
        return (
          <button
            key={cap}
            type="button"
            onClick={() => onChange(cap)}
            aria-pressed={active}
            aria-label={cap === 0 ? t`Every rate of a chart` : cap === 1 ? t`1 rate per chart` : t`${cap} rates per chart`}
            className={`min-w-7 cursor-pointer rounded-full px-2 py-1 text-[11.5px] font-semibold transition-colors ${
              active
                ? capped ? "bg-osu-pink/30 text-osu-pink-light" : "bg-osu-b3 text-white"
                : "text-osu-f1 hover:text-osu-l1"
            }`}
          >
            {cap === 0 ? t`All` : cap}
          </button>
        );
      })}
    </>
  );
}

/**
 * The mod filter, the same chip and the same cycle Best Performance uses:
 * click to require a mod, again to hide it, again to stop asking. Only the
 * mods the visible cohort was played with get a chip, so an empty answer is
 * never on offer.
 */
function ModsControl({
  mods,
  modFilter,
  onCycle,
}: {
  mods: string[];
  modFilter: ModFilterState;
  onCycle: (mod: string, reverse: boolean) => void;
}) {
  return (
    <>
      {mods.map((mod) => (
        <ModFilterChip
          key={mod}
          mod={mod}
          mode={modFilter[mod]}
          onClick={() => onCycle(mod, false)}
          onContextMenu={() => onCycle(mod, true)}
        />
      ))}
    </>
  );
}

/** What the list leaves out: independent toggles, any number on at once. */
function HideControl({
  options,
}: {
  options: Array<{ key: string; label: string; title: string; pressed: boolean; onChange: () => void }>;
}) {
  return (
    <>
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={option.onChange}
          aria-pressed={option.pressed}
          title={option.title}
          className={`cursor-pointer rounded-full px-2 py-1 text-[11.5px] font-semibold transition-colors ${
            option.pressed ? "bg-osu-pink/25 text-osu-pink-light" : "text-osu-f1 hover:text-osu-l1"
          }`}
        >
          {option.label}
        </button>
      ))}
    </>
  );
}

/* The toolbar's arrangement controls all wear the same track: a filled pill
   with a hairline, so a label and its buttons read as one object. Without the
   hairline the track sits too close to the panel behind it and the row reads
   as loose words with a highlighted one among them. */
const CONTROL_TRACK_CLASS = "rounded-full bg-osu-b5 ring-1 ring-inset ring-osu-b3/45";
const CONTROL_TABS_CLASS = "rounded-lg bg-osu-b5 ring-1 ring-inset ring-osu-b3/45";

function matchesPlayModFilter(play: LivePlayerSkillPlay, modFilter: ModFilterState): boolean {
  const acronyms = playModAcronyms(play);
  if (acronyms) return matchesModAcronymFilter(acronyms, modFilter);
  // Unknown historical mods cannot satisfy a required chip. They remain when
  // a chip is only being excluded because there is no evidence they used it.
  return !Object.values(modFilter).includes("include");
}

function searchTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every word of the search has to appear somewhere in the chart's names. */
function matchesPlaySearch(
  play: Pick<LivePlayerSkillPlay, "artist" | "title" | "version" | "creator" | "beatmapId">,
  tokens: string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = `${play.artist} ${play.title} ${play.version} ${play.creator ?? ""} ${play.beatmapId}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** The grade the row's accuracy earns, null when the play kept no accuracy. */
function playGradeKey(play: LivePlayerSkillPlay): string | null {
  const grade = play.accuracy != null ? getManiaGradeFromAccuracy(play.accuracy) : null;
  return grade ? getGradeFilterKey(grade) : null;
}

function matchesPlayGradeFilter(play: LivePlayerSkillPlay, gradeFilter: GradeFilter): boolean {
  return matchesGradeKeyFilter(playGradeKey(play), gradeFilter);
}

function cohortGradeKeys(plays: LivePlayerSkillPlay[]): string[] {
  const keys = new Set<string>();
  for (const play of plays) {
    const grade = playGradeKey(play);
    if (grade) keys.add(grade);
  }
  return getAvailableGrades([...keys], {});
}

/** The filter state as a value the reset effects can depend on. */
function modFilterKey(modFilter: ModFilterState): string {
  return Object.entries(modFilter).sort(([left], [right]) => left.localeCompare(right)).map(([mod, mode]) => `${mod}:${mode}`).join(",");
}

// The two sides of the dan ladder, matching the dan modal's own accent. The
// color is decorative; the pill's text carries the identity.
const SIDE_COLOR: Record<"rc" | "ln", string> = { rc: "#e0b04c", ln: "#f07474" };

// The statuses that put a chart on the official leaderboards, matching the
// backend's own list (isRankedBeatmapStatus). Loved is not one of them.
const RANKED_STATUSES = new Set(["ranked", "approved", "qualified"]);

function isRankedStatus(status: string | null): boolean {
  return status != null && RANKED_STATUSES.has(status);
}

// osu! keeps WIP and pending charts off its leaderboards like graveyarded ones.
const GRAVEYARD_STATUSES = new Set(["graveyard", "wip", "pending"]);

/** Whether the Hide toggles take this play's chart out of the list. */
function hiddenByChart(
  play: Pick<LivePlayerSkillPlay, "beatmapId" | "beatmapStatus">,
  hide: { hideRanked: boolean; hideGraveyard: boolean; hideLoved: boolean; hideLocal: boolean },
): boolean {
  const status = play.beatmapStatus ?? null;
  if (hide.hideRanked && isRankedStatus(status)) return true;
  if (hide.hideGraveyard && status != null && GRAVEYARD_STATUSES.has(status)) return true;
  if (hide.hideLoved && status === "loved") return true;
  return hide.hideLocal && isLocalChartId(play.beatmapId);
}

/** Rate is part of the identity: one chart can appear once per rate played. */
function rowKey(play: LivePlayerSkillPlay, index: number): string {
  return `${play.beatmapId}:${play.rate}:${play.scoreId ?? play.playedAt ?? index}`;
}

function axisKeyOf(meta: SkillAxisMeta): string {
  return "axis" in meta && typeof (meta as { axis?: unknown }).axis === "string"
    ? (meta as { axis: string }).axis
    : meta.key;
}
