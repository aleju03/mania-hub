import { createFileRoute, Link, Outlet, useMatches, useNavigate } from "@tanstack/react-router";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import {
  ExternalLink,
  Users,
  Target,
  TrendingUp,
  History,
  ArrowRight,
  ArrowUpRight,
  X,
  Search,
  Check,
  ChevronDown,
  Flame,
  Mountain,
  Gem,
  CircleHelp,
  SlidersHorizontal,
} from "lucide-react";
import {
  isLiveBackendConfigured,
  loadLiveMapSearchEntry,
  peekLiveMapSearchEntry,
  prefetchLiveMapSearchEntry,
  type LiveFarmHelperKeyMode,
  type LiveFarmHelperRec,
  type LiveFarmHelperSkillBoard,
  type LiveFarmHelperSkillMods,
  type LiveFarmHelperSkillRec,
  type LiveFarmHelperSnapshot,
  type LiveFarmHelperView,
  type LiveMapSearchEntry,
} from "../lib/live-backend";
import { MapDetailModal } from "../components/maps/MapDetailModal";
import { DAN_SKILLSET_META, skillAxisMeta } from "../lib/skill-axes";
import { danScaleContextFor, danScaleImage, danScaleLabel, getDanTierImageSrc } from "../lib/dan-images";
import { formatCompactCount } from "../lib/format";
import { beatmapStatusPill } from "../lib/beatmap-status";
import { useLocale } from "../lib/locale-context";
import { useNoDans } from "../store";
import {
  clearMyFarmHelperFeedback,
  getMyFarmHelperFeedback,
  setMyFarmHelperFeedback,
  warmOwnFarmHelperSnapshot,
  type FarmHelperFeedbackFailReason,
  type FarmHelperFeedbackVerdict,
} from "../lib/farm-helper-feedback";
import {
  invalidateFarmHelperSubject,
  loadFarmHelperSnapshot,
  peekFarmHelperSnapshot,
  prefetchFarmHelperSnapshot,
} from "../lib/farm-helper-snapshot-cache";
import {
  FARM_HELPER_RECENT_KEY,
  readRecentPlayers,
  recordRecentPlayer,
  removeRecentPlayer,
  type RecentPlayer,
} from "../lib/recent-players";
import { searchUsers } from "../lib/osu";
import { PageHeader } from "../components/layout/PageHeader";
import { OsuTriangleBackdrop } from "../components/layout/OsuTriangleBackdrop";
import { FarmersList } from "../components/farm-helper/FarmersList";
import { NeighborhoodGraph } from "../components/farm-helper/NeighborhoodGraph";
import { SearchInput } from "../components/ui/SearchInput";
import { Avatar } from "../components/ui/Avatar";
import { CountryFlag } from "../components/ui/CountryFlag";
import { StarRatingBadge } from "../components/ui/StarRating";
import { SortArrow } from "../components/ui/SortArrow";
import { Skeleton } from "../components/ui/LoadingSkeleton";
import { Pagination } from "../components/ui/Pagination";
import { StarRangePill } from "../components/maps/StarRangePill";
import { ModBadge } from "../components/ui/ModBadge";
import { UsernameText, useShownNames } from "../components/ui/UsernameText";
import { useAuth } from "../lib/auth-context";
import { pageSeo } from "../lib/seo";
import { getI18n } from "../lib/i18n";
import { scaledMediaQuery } from "#/lib/ui-scale-values";

type I18nLike = ReturnType<typeof getI18n>;

const PAGE_SIZE = 20;
// Ask for the server max so the reason filters ("missing", "old") see the full
// ranked list instead of whatever cracked the overall top of a shorter slice.
const SNAPSHOT_LIMIT = 200;
const FARM_HELPER_KEY_MODES = ["any", "4k", "6k", "7k"] as const;
// The pp views have no 6K cohort: osu! has no 6K pp variant.
const FARM_HELPER_PP_KEY_MODES = ["any", "4k", "7k"] as const;
const FARM_HELPER_VIEWS = ["gain", "popular", "skills"] as const;

type ReasonFilter = "all" | "missing" | "improve" | "stale" | "push";
type SortMode = "gain" | "popularity" | "players" | "difficulty" | "recent";
type SortDirection = "asc" | "desc";

interface FarmHelperSearch {
  user?: string;
  key?: LiveFarmHelperKeyMode;
  view?: LiveFarmHelperView;
  // Skills view only: the axis key (a MinaCalc skillset or `pattern:{id}`).
  skill?: string;
  // Every view: one speed lane (see ModsFilter); absent means all.
  mods?: ModsFilter;
  // Every view: only Featured Artist maps.
  fa?: boolean;
  // Gain view only: also list maps that would add under 1pp.
  low?: boolean;
  reason?: ReasonFilter;
  sort?: SortMode;
  dir?: SortDirection;
  page?: number;
}

function parseKeyMode(value: unknown): LiveFarmHelperKeyMode | undefined {
  return value === "4k" || value === "6k" || value === "7k" || value === "any" ? value : undefined;
}

function parseView(value: unknown): LiveFarmHelperView | undefined {
  return value === "popular" || value === "gain" || value === "skills" ? value : undefined;
}

// The mods filter: on the skills view it picks the lanes the backend
// recommends (NM or DT); on the other views it narrows the list by lane.
type ModsFilter = "nm" | "dt" | "ht";

function parseModsFilter(value: unknown): ModsFilter | undefined {
  return value === "nm" || value === "dt" || value === "ht" ? value : undefined;
}

function skillLaneMods(mods: ModsFilter | undefined): LiveFarmHelperSkillMods | undefined {
  return mods === "nm" || mods === "dt" ? mods : undefined;
}

const MODS_FILTER_BUCKET: Record<ModsFilter, LiveFarmHelperRec["speedBucket"]> = { nm: "normal", dt: "dt", ht: "ht" };

function inStarRange(stars: number, range: { min: number; max: number }): boolean {
  return (!range.min || stars >= range.min) && (!range.max || stars <= range.max);
}

function parseSkill(value: unknown): string | undefined {
  return typeof value === "string" && /^([467]k:)?(pattern:|dan:)?[A-Za-z]{2,24}$/.test(value) ? value : undefined;
}

function defaultSortForView(view: LiveFarmHelperView): SortMode {
  return view === "popular" ? "popularity" : "gain";
}

function parseReasonFilter(value: unknown): ReasonFilter {
  return value === "missing" || value === "improve" || value === "stale" || value === "push" ? value : "all";
}

function parseSortMode(value: unknown): SortMode | undefined {
  return value === "gain" || value === "popularity" || value === "players" || value === "difficulty" || value === "recent"
    ? value
    : undefined;
}

function parseSortDirection(value: unknown): SortDirection {
  return value === "asc" ? "asc" : "desc";
}

// URL pages are 1-based ("?page=2" is the second page); internal state keeps
// the 0-based index. Legacy 0 or absent both parse as the first page.
function parsePage(value: unknown): number {
  const page = Math.floor(Number(value));
  return Number.isFinite(page) && page > 1 ? page - 1 : 0;
}

function buildFarmHelperSearch({
  user,
  key,
  view,
  skill,
  mods,
  fa,
  low,
  reason,
  sort,
  dir,
  page,
}: {
  user?: string | null;
  key?: LiveFarmHelperKeyMode;
  view?: LiveFarmHelperView;
  skill?: string;
  mods?: ModsFilter;
  fa?: boolean;
  low?: boolean;
  reason?: ReasonFilter;
  sort?: SortMode;
  dir?: SortDirection;
  page?: number;
}): FarmHelperSearch {
  const effectiveView = view ?? "gain";
  const defaultSort = defaultSortForView(effectiveView);
  return {
    user: user ?? undefined,
    key: key && key !== "any" && !(key === "6k" && effectiveView !== "skills") ? key : undefined,
    view: effectiveView !== "gain" ? effectiveView : undefined,
    skill: effectiveView === "skills" ? skill : undefined,
    mods,
    fa: fa ? true : undefined,
    low: effectiveView === "gain" && low ? true : undefined,
    reason: reason && reason !== "all" ? reason : undefined,
    sort: sort && sort !== defaultSort ? sort : undefined,
    dir: dir && dir !== "desc" ? dir : undefined,
    // Serialized 1-based: internal index 1 writes ?page=2.
    page: page && page > 0 ? Math.floor(page) + 1 : undefined,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function farmHelperRequestKey(
  subjectKey: string | null,
  keyMode: LiveFarmHelperKeyMode,
  view: LiveFarmHelperView,
  skill?: string,
  mods?: LiveFarmHelperSkillMods,
  featuredArtist?: boolean,
  showBelowGainFloor?: boolean,
): string {
  const skillPart = view === "skills" ? `${skill ? `:${skill}` : ""}${mods ? `+${mods}` : ""}` : "";
  return `${subjectKey?.trim().toLowerCase() ?? ""}\u0000${keyMode}\u0000${view}${skillPart}${featuredArtist ? "+fa" : ""}${showBelowGainFloor ? "+low" : ""}`;
}

// The newest skills board held for this player and keymode, whatever its
// skill or mods: what stays on screen, grayed, while another one loads.
function latestSkillsSnapshot(
  snapshots: Map<string, LiveFarmHelperSnapshot>,
  subjectKey: string | null,
  keyMode: LiveFarmHelperKeyMode,
): LiveFarmHelperSnapshot | null {
  const prefix = farmHelperRequestKey(subjectKey, keyMode, "skills");
  let latest: LiveFarmHelperSnapshot | null = null;
  for (const [key, snapshot] of snapshots) {
    if (key.startsWith(prefix) && snapshot.skills) latest = snapshot;
  }
  return latest;
}

// While a newly picked skill loads, the held board already knows the pick,
// so the picker and header label can move to it at once; its anchor is only
// known once the board lands.
// Dan axes (`dan:{tile}`) are the player's rice dan per skillset, named and
// colored like the dan modal's tiles.
const DAN_AXIS_PREFIX = "dan:";

function isDanAxis(axis: string | null | undefined): boolean {
  return axis?.startsWith(DAN_AXIS_PREFIX) ?? false;
}

// A `skill` search param ("4k:dan:stream" or "dan:stream") that picks a dan axis.
function picksDanAxis(skill: string | undefined): boolean {
  return isDanAxis(skill?.replace(/^[467]k:/, ""));
}

// The keymode decides the name: 6K and 7K's Prism files Chordstream, Bracket, Jack
// and Delay under MinaCalc's Jumpstream, Handstream, Chordjack and Speed.
function farmSkillAxisMeta(axis: string, keyCount: number | null | undefined): { labelMsg: MessageDescriptor; color: string } | null {
  return isDanAxis(axis) ? DAN_SKILLSET_META[axis.slice(DAN_AXIS_PREFIX.length)] ?? null : skillAxisMeta(axis, keyCount);
}

// A rice dan level as the course logo in its tier's art ("delta--"), or its
// ladder name where there is no art. Without a verdict label the level is read
// off the raw value at the middle tier.
function DanLevelMark({ value, label: verdict, keyCount, className = "h-5 w-5" }: { value: number; label?: string; keyCount: number; className?: string }) {
  const context = danScaleContextFor(keyCount, "rc");
  const label = verdict || danScaleLabel(value, context);
  const image = verdict ? getDanTierImageSrc(verdict, undefined, keyCount) : danScaleImage(value, context);
  return image
    ? <img src={image} alt={label} title={label} className={`${className} shrink-0 object-contain`} />
    : <span className="tabular-nums">{label}</span>;
}

function withPickedSkill(board: LiveFarmHelperSkillBoard, skill: string | undefined): LiveFarmHelperSkillBoard {
  if (!skill) return board;
  const match = /^([467])k:(.+)$/.exec(skill);
  const keyCount = match ? Number(match[1]) : null;
  const axis = match ? match[2] : skill;
  const picked = board.axes.find((entry) => entry.axis === axis && (keyCount == null || entry.keyCount === keyCount));
  return picked ? { ...board, axis: picked.axis, keyCount: picked.keyCount, rating: picked.rating, anchor: null, anchorSource: null } : board;
}

function orderedUnique<T extends string>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  return values.filter((value) => {
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function getFarmHelperShellSnapshot(
  snapshots: Map<string, LiveFarmHelperSnapshot>,
  subjectKey: string | null,
  keyMode: LiveFarmHelperKeyMode,
  view: LiveFarmHelperView,
): LiveFarmHelperSnapshot | null {
  const keyModes = orderedUnique([keyMode, ...FARM_HELPER_KEY_MODES]);
  const views = orderedUnique([view, ...FARM_HELPER_VIEWS]);
  for (const candidateKeyMode of keyModes) {
    for (const candidateView of views) {
      const snapshot = snapshots.get(farmHelperRequestKey(subjectKey, candidateKeyMode, candidateView));
      if (snapshot) return snapshot;
    }
  }
  return null;
}

const searchPlayers = async (q: string) => {
  const res = await searchUsers({ data: { query: q } });
  return (res.user?.data ?? [])
    .slice(0, 6)
    .map((u: { id: number; username: string; avatar_url: string; country_code: string }) => ({
      id: u.id,
      username: u.username,
      avatar_url: u.avatar_url,
      country_code: u.country_code,
    }));
};

export const Route = createFileRoute("/recommendations")({
  validateSearch: (search: Record<string, unknown>): FarmHelperSearch => buildFarmHelperSearch({
    user: typeof search.user === "string" && search.user.trim() ? search.user.trim().slice(0, 60) : undefined,
    key: parseKeyMode(search.key),
    view: parseView(search.view),
    skill: parseSkill(search.skill),
    mods: parseModsFilter(search.mods),
    fa: search.fa === true || search.fa === "1" || search.fa === 1,
    low: search.low === true || search.low === "1" || search.low === 1,
    reason: parseReasonFilter(search.reason),
    sort: parseSortMode(search.sort),
    dir: parseSortDirection(search.dir),
    page: parsePage(search.page),
  }),
  loaderDeps: ({ search }) => ({ user: search.user, key: search.key, view: search.view, skill: search.skill, mods: search.mods, fa: search.fa, low: search.low }),
  // Starts the board's request before the page component mounts. On the
  // server, the player's own board starts building on the backend while the
  // page renders (warmOwnFarmHelperSnapshot says why only their own); in the
  // browser, a navigation fetches in parallel with the page's code. Hover
  // preloads never fetch: a build is not free.
  loader: ({ deps, context, preload }) => {
    if (preload || !deps.user) return;
    const keyMode = deps.key ?? "any";
    const view = deps.view ?? "gain";
    const skill = view === "skills" ? deps.skill : undefined;
    const skillMods = view === "skills" ? skillLaneMods(deps.mods) : undefined;
    const featuredArtist = deps.fa === true;
    const showBelowGainFloor = view === "gain" && deps.low === true;
    const owner = isOwnSubjectKey(deps.user, context.auth?.viewer ?? null);
    if (typeof document === "undefined") {
      if (owner) void warmOwnFarmHelperSnapshot({ data: { keyMode, view, skill, skillMods, featuredArtist, showBelowGainFloor, limit: SNAPSHOT_LIMIT } }).catch(() => {});
      return;
    }
    // Best effort, and it never throws: the component's own load still runs.
    prefetchFarmHelperSnapshot({ subjectKey: deps.user, keyMode, view, skill, skillMods, featuredArtist, showBelowGainFloor, limit: SNAPSHOT_LIMIT, owner });
  },
  head: ({ match }) => {
    const i18n = getI18n(match.context.locale);
    return pageSeo({
      title: i18n._(msg`Recommended maps`),
      description: i18n._(
        msg`Find osu!mania maps worth playing, based on nearby players, missing clears, improvable scores, old PBs and your skillsets.`,
      ),
      path: "/recommendations",
      origin: match.context.origin,
      imageKind: "farm-helper",
      imageTitle: "Recommended maps",
    });
  },
  component: FarmHelperLayout,
});

const REASON_META: Record<
  LiveFarmHelperRec["reason"],
  { label: MessageDescriptor; accent: string; text: string; soft: string; wash: string; Icon: typeof Target }
> = {
  missing: {
    label: msg`missing`,
    accent: "bg-osu-blue",
    text: "text-osu-blue",
    soft: "bg-osu-blue/15",
    wash: "bg-gradient-to-l from-osu-blue/20 to-transparent",
    Icon: Target,
  },
  improve: {
    label: msg`improve`,
    accent: "bg-osu-green-light",
    text: "text-osu-green-light",
    soft: "bg-osu-green-light/15",
    wash: "bg-gradient-to-l from-osu-green-light/20 to-transparent",
    Icon: TrendingUp,
  },
  stale: {
    label: msg`old pb`,
    accent: "bg-osu-yellow",
    text: "text-osu-yellow",
    soft: "bg-osu-yellow/15",
    wash: "bg-gradient-to-l from-osu-yellow/20 to-transparent",
    Icon: History,
  },
  owned: {
    label: msg`cleared`,
    accent: "bg-osu-pink",
    text: "text-osu-pink",
    soft: "bg-osu-pink/15",
    wash: "bg-gradient-to-l from-osu-pink/20 to-transparent",
    Icon: Check,
  },
  push: {
    label: msg`skillboost`,
    // Red on purpose: the vivid red for accents and washes, the lighter red
    // for text so the label stays readable at 10-11px on dark rows.
    accent: "bg-osu-red",
    text: "text-osu-red-light",
    soft: "bg-osu-red/15",
    wash: "bg-gradient-to-l from-osu-red/20 to-transparent",
    Icon: Flame,
  },
  // Only "next tier" rows carry this; they never appear on the main board.
  practice: {
    label: msg`next tier`,
    accent: "bg-osu-purple",
    text: "text-osu-purple-light",
    soft: "bg-osu-purple/15",
    wash: "bg-gradient-to-l from-osu-purple/20 to-transparent",
    Icon: Mountain,
  },
  // Only "new farm maps" rows carry this; they never appear on the main board.
  new: {
    label: msg`new`,
    accent: "bg-osu-orange",
    text: "text-osu-orange",
    soft: "bg-osu-orange/15",
    wash: "bg-gradient-to-l from-osu-orange/20 to-transparent",
    Icon: Gem,
  },
};

const SORT_OPTIONS: Array<{ value: SortMode; label: MessageDescriptor; hint: MessageDescriptor }> = [
  { value: "gain", label: msg`pp gain`, hint: msg`biggest jump first` },
  { value: "popularity", label: msg`popularity`, hint: msg`how many players near you farm it` },
  { value: "recent", label: msg`recent`, hint: msg`what players near you played last` },
  { value: "players", label: msg`players`, hint: msg`how many players near you have it` },
  { value: "difficulty", label: msg`stars`, hint: msg`raw difficulty` },
];

// The detail page rebuilds this exact key from its URL search params
// (beatmapId path param + speed + user), so the key components must match what
// useOpenFarmMapDetail puts in the URL.
const FARM_MAP_CONTEXT_KEY_PREFIX = "mania-hub-farm-helper-map-context-v2:";

// SSR renders without a window, where useLayoutEffect warns; fall back to
// useEffect there (same timing once hydrated on the client).
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

// Live media-query state with a change listener, so crossing a breakpoint
// while mounted updates the tree (SSR-safe: false until a window exists).
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(scaledMediaQuery(query)).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(scaledMediaQuery(query));
    setMatches(list.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

function FarmHelperLayout() {
  const matches = useMatches();
  const hasChildRoute = matches.some((match) => match.routeId === "/recommendations/map/$beatmapId");
  if (hasChildRoute) return <Outlet />;
  return <FarmHelperPage />;
}

function recKey(rec: LiveFarmHelperRec): string {
  return `${rec.beatmapId}:${rec.speedBucket}`;
}

// What we already know about a subject before their snapshot arrives, from the
// signed-in viewer or the recent-players list. Enough for the header; never a
// substitute for the snapshot's own numbers.
type KnownSubject = RecentPlayer;

/* True when this subject key names the signed-in player themselves. Their own
   board is fetched through a server function that proves who is asking, because
   only that build carries their private feedback marks; every other board is
   read straight from the public endpoint. */
function isOwnSubjectKey(subjectKey: string | null, viewer: ReturnType<typeof useAuth>["viewer"]): boolean {
  if (!subjectKey || !viewer) return false;
  const normalized = subjectKey.trim().toLowerCase();
  return String(viewer.id) === normalized || viewer.username.trim().toLowerCase() === normalized;
}

function findKnownSubject(subjectKey: string | null, viewer: ReturnType<typeof useAuth>["viewer"]): KnownSubject | null {
  if (!subjectKey) return null;
  const normalized = subjectKey.trim().toLowerCase();
  if (viewer && (String(viewer.id) === normalized || viewer.username.trim().toLowerCase() === normalized)) {
    return { userId: viewer.id, username: viewer.username, avatarUrl: viewer.avatarUrl };
  }
  return readRecentPlayers(FARM_HELPER_RECENT_KEY).find(
    (player) => String(player.userId) === normalized || player.username.trim().toLowerCase() === normalized,
  ) ?? null;
}

// Every still-fresh view of this subject the module cache already holds. Runs
// once at mount, which is what makes back-navigation from a map detail paint
// the board immediately (the cache is a no-op during SSR).
function seedSnapshotsFromCache(subjectKey: string | null, owner: boolean): Map<string, LiveFarmHelperSnapshot> {
  const seeded = new Map<string, LiveFarmHelperSnapshot>();
  if (!subjectKey) return seeded;
  for (const keyMode of FARM_HELPER_KEY_MODES) {
    for (const view of FARM_HELPER_VIEWS) {
      const cached = peekFarmHelperSnapshot({ subjectKey, keyMode, view, limit: SNAPSHOT_LIMIT, owner });
      if (cached) seeded.set(farmHelperRequestKey(subjectKey, keyMode, view), cached);
    }
  }
  return seeded;
}

function FarmHelperPage() {
  const { t, i18n } = useLingui();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const auth = useAuth();
  const liveEnabled = isLiveBackendConfigured();
  const noDans = useNoDans();

  // Seeded from the module cache so returning from a map detail (which unmounts
  // this component) repaints the board it was already showing instead of the
  // initial skeleton.
  const [snapshotsByRequestKey, setSnapshotsByRequestKey] = useState<Map<string, LiveFarmHelperSnapshot>>(
    () => seedSnapshotsFromCache(search.user ?? null, isOwnSubjectKey(search.user ?? null, auth.viewer)),
  );
  const [error, setError] = useState<string | null>(null);

  const subjectKey = search.user ?? null;
  const keyMode: LiveFarmHelperKeyMode = search.key ?? "any";
  const view: LiveFarmHelperView = search.view ?? "gain";
  // With dans hidden, a dan axis from the URL falls back to the default axis.
  const skill = view === "skills" && !(noDans && picksDanAxis(search.skill)) ? search.skill : undefined;
  const skillMods = view === "skills" ? skillLaneMods(search.mods) : undefined;
  const modsFilter = view === "skills" ? skillMods : search.mods;
  const featuredArtist = search.fa === true;
  const showBelowGainFloor = view === "gain" && search.low === true;
  const reasonFilter: ReasonFilter = view === "gain" ? (search.reason ?? "all") : "all";
  const sortMode: SortMode = search.sort ?? defaultSortForView(view);
  const sortDir: SortDirection = search.dir ?? "desc";
  // search.page is the serialized 1-based value; work with the 0-based index.
  const page = search.page && search.page > 0 ? search.page - 1 : 0;
  const [query, setQuery] = useState("");
  // Popular-view star filter; 0 means unset, like the /maps pill.
  const [starRange, setStarRange] = useState<{ min: number; max: number }>({ min: 0, max: 0 });
  const isXl = useMediaQuery("(min-width: 1280px)");
  const requestKey = farmHelperRequestKey(subjectKey, keyMode, view, skill, skillMods, featuredArtist, showBelowGainFloor);
  // Their own board is the only one that comes back with their marks on it.
  const isOwnSubject = isOwnSubjectKey(subjectKey, auth.viewer);
  const subjectNorm = subjectKey?.trim().toLowerCase() ?? "";
  const subjectPrefix = `${subjectNorm}\u0000`;
  // Per-subject freshness epochs: once the owner mutates a mark, every cached
  // HTTP body for that subject may be pre-mark (the endpoint serves
  // max-age=60), so all further fetches carry the epoch as a stable
  // cache-buster until the page is reloaded.
  const [freshEpochs, setFreshEpochs] = useState<Map<string, number>>(() => new Map());
  const visibleSnapshot = snapshotsByRequestKey.get(requestKey) ?? null;
  // Picking another skill or mods keeps the last skills board up, grayed,
  // until the new one lands, instead of dropping the page to its skeleton.
  const skillsHeld = view === "skills" && !visibleSnapshot ? latestSkillsSnapshot(snapshotsByRequestKey, subjectKey, keyMode) : null;
  const shellSnapshot = visibleSnapshot ?? skillsHeld ?? getFarmHelperShellSnapshot(snapshotsByRequestKey, subjectKey, keyMode, view);
  // Resolved in a layout effect rather than during render: it reads
  // localStorage, which does not exist during SSR and would otherwise make the
  // first client render disagree with the server's.
  const [knownSubject, setKnownSubject] = useState<KnownSubject | null>(null);
  useIsoLayoutEffect(() => {
    setKnownSubject(findKnownSubject(subjectKey, auth.viewer));
  }, [subjectKey, auth.viewer]);
  const waitingForCurrentSnapshot = liveEnabled && !!subjectKey && !visibleSnapshot && !error;
  const waitingForInitialSnapshot = waitingForCurrentSnapshot && !shellSnapshot;
  const skillsPending = skillsHeld != null && waitingForCurrentSnapshot;
  const rawSkillBoard = view === "skills"
    ? visibleSnapshot?.skills ?? (skillsHeld?.skills && !(noDans && isDanAxis(skillsHeld.skills.axis)) ? withPickedSkill(skillsHeld.skills, skill) : null)
    : null;
  const skillBoard = useMemo(() => {
    if (!rawSkillBoard || (!starRange.min && !starRange.max)) return rawSkillBoard;
    return { ...rawSkillBoard, recs: rawSkillBoard.recs.filter((rec) => inStarRange(rec.stars, starRange)) };
  }, [rawSkillBoard, starRange]);

  const navigateFarmHelper = (
    patch: {
      user?: string | null;
      key?: LiveFarmHelperKeyMode;
      view?: LiveFarmHelperView;
      skill?: string;
      mods?: ModsFilter;
      fa?: boolean;
      low?: boolean;
      reason?: ReasonFilter;
      sort?: SortMode;
      dir?: SortDirection;
      page?: number;
      replace?: boolean;
    } = {},
  ) => {
    const { replace = true, ...changes } = patch;
    // Spread merges onto the raw search params, so an explicit `undefined`
    // (e.g. sort) clears that param rather than falling back to its current value.
    const next = {
      user: subjectKey,
      key: keyMode,
      view: search.view,
      skill,
      mods: search.mods,
      fa: featuredArtist,
      low: showBelowGainFloor,
      reason: reasonFilter,
      sort: search.sort,
      dir: sortDir,
      page,
      ...changes,
    };
    navigate({
      to: "/recommendations",
      search: buildFarmHelperSearch(next),
      replace,
      resetScroll: false,
    });
  };

  const clearFilters = () => {
    setStarRange({ min: 0, max: 0 });
    setSelectedKey(null);
    navigateFarmHelper({ fa: false, mods: undefined, low: false, page: 0 });
  };

  const setSubject = (key: string | null) => {
    navigateFarmHelper({ user: key, page: 0, replace: false });
  };

  const setKeyMode = (next: LiveFarmHelperKeyMode) => {
    // Drop the open preview: keeping it across the switch would pop it back
    // open with the new snapshot's different numbers.
    setSelectedKey(null);
    // The skill axes differ per keymode, so a pick does not carry over.
    navigateFarmHelper({ key: next, skill: undefined, page: 0 });
  };

  const setView = (next: LiveFarmHelperView) => {
    setSelectedKey(null);
    // Reset the sort so each mode lands on its natural default ordering.
    navigateFarmHelper({ view: next, skill: undefined, reason: undefined, sort: undefined, page: 0 });
  };

  useEffect(() => {
    if (!liveEnabled || !subjectKey) {
      setSnapshotsByRequestKey(new Map());
      return;
    }
    let cancelled = false;
    setError(null);
    // Through the module cache: it dedupes an in-flight request (so React's
    // Strict Mode double-mount still issues one), and it survives this
    // component's unmount when the map-detail child route takes over. The
    // `cancelled` flag below is what keeps a late response for a subject the
    // user has already left from ever being rendered as current.
    loadFarmHelperSnapshot({
      subjectKey,
      keyMode,
      view,
      skill,
      skillMods,
      featuredArtist,
      showBelowGainFloor,
      limit: SNAPSHOT_LIMIT,
      owner: isOwnSubject,
      // Post-mark epoch (undefined until the owner mutates a mark): bypasses
      // the browser HTTP cache without busting it on every call. Not an
      // effect dep on purpose; the mutation flow does its own fresh refetch.
      fresh: freshEpochs.get(subjectNorm),
    })
      .then((data) => {
        if (cancelled) return;
        setSnapshotsByRequestKey((current) => {
          const next = new Map(current);
          next.set(requestKey, data);
          return next;
        });
        recordRecentPlayer(FARM_HELPER_RECENT_KEY, { userId: data.userId, username: data.username, avatarUrl: data.avatarUrl });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isAbortError(err)) return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message.includes("404") ? "not-found" : "failed");
      })
    return () => {
      cancelled = true;
    };
  // isOwnSubject is a dep: signing in on the page turns the same board into the
  // owner-scoped one, which is a different payload and a different cache entry.
  }, [liveEnabled, subjectKey, keyMode, view, skill, skillMods, featuredArtist, showBelowGainFloor, requestKey, isOwnSubject]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [retainedSelection, setRetainedSelection] = useState<{ requestKey: string; rec: LiveFarmHelperRec } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Per-player feedback: only the logged-in player looking at their own board
  // can mark lanes, and everything below stays invisible to anyone else.
  const isOwner = auth.viewer != null && visibleSnapshot != null && auth.viewer.id === visibleSnapshot.userId;
  const [feedbackMarks, setFeedbackMarks] = useState<Map<string, FarmHelperFeedbackVerdict>>(() => new Map());
  // True once a marks load actually succeeded; a failed load keeps this false
  // so the preview-open retry below can kick in.
  const feedbackLoadedRef = useRef(false);
  const [feedbackPendingKey, setFeedbackPendingKey] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<{ key: string; message: string } | null>(null);

  const loadOwnerMarks = () => {
    let cancelled = false;
    getMyFarmHelperFeedback()
      .then((result) => {
        if (cancelled || !result.ok) return;
        const next = new Map<string, FarmHelperFeedbackVerdict>();
        for (const mark of result.marks) {
          if (mark.resolvedAt == null) next.set(`${mark.beatmapId}:${mark.speedBucket}`, mark.verdict);
        }
        // Wholesale replace: the server list is the ground truth for active
        // marks, so entries it resolved (a new score landed) drop out here.
        setFeedbackMarks(next);
        feedbackLoadedRef.current = true;
      })
      .catch(() => {
        /* keep the previous map; the next snapshot arrival or preview open retries */
      });
    return () => {
      cancelled = true;
    };
  };

  // Marks staleness, part 1: every fresh snapshot arrival for the owner also
  // synchronously reconciles the local map against the authoritative per-rec
  // feedback tags, then reloads the owner's marks (cheap, owner-only).
  //
  // Reconciliation rules: prefer the local map, but on a rec visible in this
  // snapshot the tag is authoritative where its absence can only mean the mark
  // was resolved server-side:
  // - a present tag always wins over the local entry;
  // - too_easy: presence/absence is authoritative in both views, so a visible
  //   untagged rec drops a local too_easy entry;
  // - too_hard / maxed: the gain view hides genuinely marked lanes, so a
  //   visible untagged gain-view rec drops a local entry of either. In the
  //   popular view absence proves nothing for them and the local entry stays.
  useEffect(() => {
    if (!isOwner || !visibleSnapshot) return;
    setFeedbackMarks((current) => {
      let changed = false;
      const next = new Map(current);
      for (const rec of visibleSnapshot.recs) {
        const key = recKey(rec);
        const local = next.get(key) ?? null;
        const server = rec.feedback ?? null;
        if (server != null) {
          if (local !== server) {
            next.set(key, server);
            changed = true;
          }
          continue;
        }
        if (local === "too_easy" || ((local === "too_hard" || local === "maxed") && visibleSnapshot.view === "gain")) {
          next.delete(key);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    return loadOwnerMarks();
  }, [isOwner, visibleSnapshot]);

  // Marks staleness, part 2: if no load has succeeded yet, retry when the
  // owner opens a preview so the tune panel reflects real mark state.
  useEffect(() => {
    if (!isOwner || selectedKey == null || feedbackLoadedRef.current) return;
    return loadOwnerMarks();
  }, [isOwner, selectedKey]);

  // Optimistic mark toggle: clicking the active verdict clears the mark. On
  // success the whole subject goes into a fresh epoch (every cached view may
  // be pre-mark) and the current view is refetched so hidden lanes drop out
  // and adjusted targets appear; on failure the previous mark is restored.
  const handleFeedback = async (
    lane: { beatmapId: number; speedBucket: string },
    verdict: FarmHelperFeedbackVerdict,
    rec?: LiveFarmHelperRec,
  ) => {
    if (!subjectKey) return;
    const key = `${lane.beatmapId}:${lane.speedBucket}`;
    const previous = feedbackMarks.get(key) ?? null;
    const clearing = previous === verdict;
    setFeedbackError(null);
    setFeedbackPendingKey(key);
    setFeedbackMarks((current) => {
      const next = new Map(current);
      if (clearing) next.delete(key);
      else next.set(key, verdict);
      return next;
    });
    // A too_hard or maxed mark on the open preview is about to drop that rec
    // from the refetched snapshot; retain a copy so the panel stays up as an
    // undo path.
    if (!clearing && (verdict === "too_hard" || verdict === "maxed") && rec && selectedKey === key) {
      setRetainedSelection({ requestKey, rec });
    }
    const revertMark = () =>
      setFeedbackMarks((current) => {
        const next = new Map(current);
        if (previous) next.set(key, previous);
        else next.delete(key);
        return next;
      });
    try {
      const result = clearing
        ? await clearMyFarmHelperFeedback({ data: { beatmapId: lane.beatmapId, speedBucket: lane.speedBucket } })
        : await setMyFarmHelperFeedback({ data: { beatmapId: lane.beatmapId, speedBucket: lane.speedBucket, verdict } });
      if (!result.ok) {
        revertMark();
        setFeedbackError({ key, message: feedbackFailMessage(result.reason, i18n) });
        return;
      }
      const epoch = Date.now();
      setFreshEpochs((current) => new Map(current).set(subjectNorm, epoch));
      // The module cache holds pre-mark bodies for every view of this subject
      // and outlives this component, so it has to be dropped alongside the
      // component's own map below.
      invalidateFarmHelperSubject(subjectKey);
      try {
        const data = await loadFarmHelperSnapshot({ subjectKey, keyMode, view, limit: SNAPSHOT_LIMIT, fresh: epoch, owner: true });
        setSnapshotsByRequestKey((current) => {
          const next = new Map<string, LiveFarmHelperSnapshot>();
          // Drop every other cached view of this subject: the browser may
          // still hold pre-mark bodies for them and they refetch on demand.
          for (const [cachedKey, snapshot] of current) {
            if (!cachedKey.startsWith(subjectPrefix)) next.set(cachedKey, snapshot);
          }
          next.set(requestKey, data);
          return next;
        });
      } catch {
        // The mark itself is saved: keep the current view's snapshot but drop
        // the subject's other cached views so a switch refetches them fresh.
        setSnapshotsByRequestKey((current) => {
          const next = new Map<string, LiveFarmHelperSnapshot>();
          for (const [cachedKey, snapshot] of current) {
            if (cachedKey === requestKey || !cachedKey.startsWith(subjectPrefix)) next.set(cachedKey, snapshot);
          }
          return next;
        });
      }
    } catch {
      revertMark();
      setFeedbackError({ key, message: feedbackFailMessage("failed", i18n) });
    } finally {
      setFeedbackPendingKey((current) => (current === key ? null : current));
    }
  };

  // Query-filtered but not reason-filtered: this is what the reason tabs count
  // against, so each tab's number matches what clicking it will show.
  const queryFilteredRecs = useMemo(() => {
    if (!visibleSnapshot) return [];
    const q = query.trim().toLowerCase();
    const bucket = view !== "skills" && modsFilter ? MODS_FILTER_BUCKET[modsFilter] : null;
    if (!q && !starRange.min && !starRange.max && !bucket) return visibleSnapshot.recs;
    return visibleSnapshot.recs.filter(
      (rec) =>
        inStarRange(rec.stars, starRange)
        && (!bucket || rec.speedBucket === bucket)
        && (!q
          || rec.title.toLowerCase().includes(q)
          || rec.artist.toLowerCase().includes(q)
          || rec.creator.toLowerCase().includes(q)
          || rec.version.toLowerCase().includes(q)),
    );
  }, [visibleSnapshot, query, view, starRange, modsFilter]);

  // Skillboost rows are earned into the default view: until the player lands
  // (or nearly lands) one of the suggested targets, the backend reports
  // pushUnlocked false and the everything tab leaves them to their own
  // skillboost tab. An absent field (older backend, popular view) never hides.
  const pushLocked = view === "gain" && visibleSnapshot?.pushUnlocked === false;

  const recs = useMemo(() => {
    const filtered =
      reasonFilter === "all"
        ? pushLocked
          ? queryFilteredRecs.filter((rec) => rec.reason !== "push")
          : queryFilteredRecs
        : queryFilteredRecs.filter((rec) => rec.reason === reasonFilter);
    const sorted = [...filtered];
    const direction = sortDir === "desc" ? 1 : -1;
    sorted.sort((a, b) => {
      const aRecent = timestampMs(a.peerRecencyPlayedAt);
      const bRecent = timestampMs(b.peerRecencyPlayedAt);
      // Unknown recency always sorts last, in either direction.
      if (sortMode === "recent" && (aRecent > 0) !== (bRecent > 0)) return aRecent > 0 ? -1 : 1;
      // Unplayed maps under 1pp tie on gain, so the most farmed come first.
      const byGain = gainSortValue(b) - gainSortValue(a);
      const byFit = b.peerFraction - a.peerFraction;
      const byPlayers = b.peerCount - a.peerCount;
      const byStars = b.stars - a.stars;
      const byRecent = bRecent - aRecent;
      const bySelected =
        sortMode === "gain" ? byGain
          : sortMode === "popularity" ? byFit
            : sortMode === "players" ? byPlayers
              : sortMode === "recent" ? byRecent
                : byStars;
      return (bySelected || byGain || byFit || byPlayers || byStars) * direction;
    });
    return sorted;
  }, [queryFilteredRecs, reasonFilter, sortMode, sortDir, pushLocked]);

  // Only meaningful when no client-side filter narrows the list; then recs is
  // exactly the server's (possibly truncated) slice and "X of Y" is honest.
  // The client-side half of the filters menu (stars, and mods off the skills view).
  const menuFiltered = starRange.min > 0 || starRange.max > 0 || (view !== "skills" && modsFilter != null);
  const isClientFiltered = reasonFilter !== "all" || query.trim().length > 0 || menuFiltered;
  const totalQualifying = visibleSnapshot?.totalQualifying ?? 0;
  const serverTruncated = !isClientFiltered && totalQualifying > (visibleSnapshot?.recs.length ?? 0);

  // "Next tier" rows ride the snapshot separately from recs. They only render
  // on a thin unfiltered gain board - exactly the exhausted-pool case - so a
  // full board never grows an extra section.
  const practiceList = view === "gain" ? visibleSnapshot?.practiceRecs ?? [] : [];
  const showPractice = practiceList.length > 0
    && view === "gain"
    && !isClientFiltered
    && (visibleSnapshot?.recs.length ?? 0) <= PAGE_SIZE;

  // "New farm maps" ride the snapshot separately too, above the board on an
  // unfiltered gain view.
  const newList = view === "gain" && !isClientFiltered ? visibleSnapshot?.newMaps ?? [] : [];

  const pageCount = Math.ceil(recs.length / PAGE_SIZE);
  const safePage = Math.min(page, Math.max(0, pageCount - 1));
  const pageRecs = recs.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  // Bars are scaled against the whole filtered set, so paging deeper visibly
  // shows the drop-off instead of re-normalising every page back to full width.
  const barBasis = useMemo(() => {
    if (recs.length === 0) return 1;
    return recs.reduce(
      (max, rec) => Math.max(max, view === "popular" ? rec.peerFraction : Math.max(0, rec.estimatedPpGain)),
      0,
    ) || 1;
  }, [recs, view]);

  const selectedFromList = selectedKey
    ? recs.find((rec) => recKey(rec) === selectedKey)
      ?? (showPractice ? practiceList.find((rec) => recKey(rec) === selectedKey) : null)
      ?? newList.find((rec) => recKey(rec) === selectedKey)
      ?? null
    : null;
  // Keep the previewed rec renderable when a too_hard mark drops it from the
  // refetched snapshot: the panel keeps showing the retained copy (with the
  // mark active as an undo path) until the user closes it. Only the feedback
  // mutation flow sets this, so a rec that merely falls out of the search
  // filter closes its preview naturally. The retained copy is scoped to the
  // request key so switching subject/keys/view never resurrects it.
  const selected =
    selectedFromList
    ?? (selectedKey != null
      && retainedSelection != null
      && retainedSelection.requestKey === requestKey
      && recKey(retainedSelection.rec) === selectedKey
      ? retainedSelection.rec
      : null);
  const gainUnit = gainUnitLabel(visibleSnapshot);

  const previewFeedback = (rec: LiveFarmHelperRec): RecFeedbackControls | null =>
    isOwner
      ? {
          activeVerdict: feedbackMarks.get(recKey(rec)) ?? null,
          pending: feedbackPendingKey === recKey(rec),
          error: feedbackError?.key === recKey(rec) ? feedbackError.message : null,
          onVerdict: (verdict) => {
            void handleFeedback(rec, verdict, rec);
          },
        }
      : null;
  const openDetail = useOpenFarmMapDetail();

  // Owner-only marks manager data: the local map already holds exactly the
  // active marks (key = beatmapId:speedBucket), so no extra fetch is needed.
  const activeMarks = useMemo<ActiveFeedbackMark[]>(() => {
    if (!isOwner) return [];
    return Array.from(feedbackMarks.entries()).map(([key, verdict]) => {
      const sep = key.indexOf(":");
      return { key, beatmapId: Number(key.slice(0, sep)), speedBucket: key.slice(sep + 1), verdict };
    });
  }, [isOwner, feedbackMarks]);

  const markTitles = useMemo(() => {
    const titles = new Map<number, string>();
    for (const rec of visibleSnapshot?.recs ?? []) {
      if (!titles.has(rec.beatmapId)) titles.set(rec.beatmapId, `${rec.title} [${rec.version}]`);
    }
    return titles;
  }, [visibleSnapshot]);

  const marksManager =
    isOwner && activeMarks.length > 0 ? (
      <MarksManager
        marks={activeMarks}
        titles={markTitles}
        pendingKey={feedbackPendingKey}
        error={feedbackError}
        onClear={(mark) => {
          void handleFeedback({ beatmapId: mark.beatmapId, speedBucket: mark.speedBucket }, mark.verdict);
        }}
      />
    ) : null;

  // Reason-tab counts follow the search box (fix: tabs must count what
  // clicking them will show); the rail guide describes the whole board.
  const tabCounts = countReasons(queryFilteredRecs);
  // Locked skillboost rows are not in the everything view, so its count must
  // not include them either. The skillboost tab keeps its own count.
  if (pushLocked) tabCounts.all -= tabCounts.push;
  const boardCounts = visibleSnapshot ? countReasons(visibleSnapshot.recs) : null;
  const railOpen = isXl && selected != null && visibleSnapshot != null;
  // Whether the backend actually had a cohort to compare against: without one,
  // an empty board is missing data, not an achievement.
  const hasCohortData =
    visibleSnapshot != null
    && (visibleSnapshot.peerBand.count > 0
      || Object.values(visibleSnapshot.peerBands ?? {}).some((band) => band != null && band.count > 0));

  const goToPage = (next: number) => {
    navigateFarmHelper({ page: next });
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const renderRow = (rec: LiveFarmHelperRec, rank: number) => (
    <RecRow
      key={recKey(rec)}
      rec={rec}
      rank={rank}
      barPct={((view === "popular" ? rec.peerFraction : Math.max(0, rec.estimatedPpGain)) / barBasis) * 100}
      gainUnit={gainUnit}
      view={view}
      selected={selectedKey === recKey(rec)}
      onSelect={() => setSelectedKey(recKey(rec))}
      markedVerdict={isOwner ? feedbackMarks.get(recKey(rec)) ?? null : null}
    />
  );

  return (
    <div className="relative flex min-h-screen flex-col">
      <div className="relative z-10 flex flex-1 flex-col overflow-clip bg-osu-b5">
        <OsuTriangleBackdrop />
        <div className="relative z-10 flex flex-1 flex-col">
        <PageHeader
          iconSrc="/images/icons/rankings.svg"
          title={<Trans>Recommended maps</Trans>}
        />

        <div className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-5 sm:px-5">
          {!liveEnabled ? (
            <EmptyNotice
              eyebrow={t`unavailable`}
              title={t`Recommendations need the server`}
              body={t`This tool reads cross-country farm data from the server, which isn't configured in this environment.`}
            />
          ) : !subjectKey ? (
            <PlayerPicker viewer={auth.viewer} onPick={setSubject} keyMode={keyMode} view={view} />
          ) : waitingForInitialSnapshot ? (
            <LoadingState subject={knownSubject} view={view} />
          ) : error === "not-found" && !shellSnapshot ? (
            <UnknownSubjectNotice subject={subjectKey} onPick={setSubject} />
          ) : error && !shellSnapshot ? (
            <EmptyNotice
              eyebrow={t`error`}
              title={t`Couldn't build recommendations`}
              body={t`Something went wrong loading this player's recommendations. Try again in a moment.`}
              action={<ChangeSubjectButton onPick={setSubject} />}
            />
          ) : shellSnapshot ? (
            <>
              <SubjectBar
                snapshot={shellSnapshot}
                visibleSnapshot={visibleSnapshot ?? skillsHeld}
                refreshing={waitingForCurrentSnapshot && !skillsPending}
                loadFailed={!!error && !visibleSnapshot}
                view={view}
                keyMode={keyMode}
                skillBoard={skillBoard}
                skillPending={skillsPending}
                modsFilter={modsFilter}
                featuredArtist={featuredArtist}
                starRange={starRange}
                showBelowGainFloor={showBelowGainFloor}
                onView={setView}
                onKeyMode={setKeyMode}
                onMods={(next) => {
                  setSelectedKey(null);
                  navigateFarmHelper({ mods: next, page: 0 });
                }}
                onFeaturedArtist={(next) => {
                  setSelectedKey(null);
                  navigateFarmHelper({ fa: next, page: 0 });
                }}
                onStarRange={(min, max) => {
                  setStarRange({ min, max });
                  if (page !== 0) navigateFarmHelper({ page: 0 });
                }}
                onShowBelowGainFloor={(next) => {
                  setSelectedKey(null);
                  navigateFarmHelper({ low: next, page: 0 });
                }}
                onClearFilters={clearFilters}
                onChangePlayer={() => setSubject(null)}
              />

              {view === "skills" ? (
                <div ref={listRef} className="mt-4 min-w-0 scroll-mt-20">
                  <SkillBoardSection
                    board={skillBoard}
                    recsAxis={(visibleSnapshot ?? skillsHeld)?.skills?.axis ?? null}
                    recsKeyCount={(visibleSnapshot ?? skillsHeld)?.skills?.keyCount ?? null}
                    pending={skillsPending}
                    loading={!skillBoard && !error}
                    failed={!!error && !visibleSnapshot}
                    page={page}
                    onPage={goToPage}
                    onSkill={(next) => navigateFarmHelper({ skill: next, page: 0 })}
                  />
                </div>
              ) : (
              <div className={`mt-4 grid items-start gap-4 ${railOpen ? "xl:grid-cols-[minmax(0,1fr)_352px]" : ""}`}>
                <div ref={listRef} className="min-w-0 scroll-mt-20">
                  <BoardToolbar
                    query={query}
                    onQuery={(next) => {
                      setQuery(next);
                      // Typing must not strand the user on a deep page of the
                      // narrowed list.
                      if (page !== 0) navigateFarmHelper({ page: 0 });
                    }}
                    showReason={view === "gain"}
                    reasonFilter={reasonFilter}
                    onReason={(next) => {
                      navigateFarmHelper({ reason: next, page: 0 });
                      setSelectedKey(null);
                    }}
                    counts={tabCounts}
                    guide={
                      shellSnapshot ? (
                        <ReadingGuide
                          snapshot={shellSnapshot}
                          view={view}
                          refreshing={waitingForCurrentSnapshot}
                          counts={boardCounts}
                          hiddenByMarks={
                            isOwner && view === "gain"
                              ? (visibleSnapshot?.feedbackHiddenCount ?? 0) + (visibleSnapshot?.maxedHiddenCount ?? 0)
                              : 0
                          }
                          pushLocked={pushLocked}
                        />
                      ) : null
                    }
                    sortMode={sortMode}
                    sortDir={sortDir}
                    onSort={(next) => {
                      navigateFarmHelper({
                        sort: next,
                        dir: sortMode === next ? (sortDir === "desc" ? "asc" : "desc") : "desc",
                        page: 0,
                      });
                    }}
                    countLabel={
                      !visibleSnapshot
                        ? null
                        : serverTruncated
                          ? t`${formatPp(recs.length)} of ${formatPp(totalQualifying)}`
                          : t`${plural(recs.length, { one: "# map", other: "# maps" })}`
                    }
                  />

                  {newList.length > 0 ? (
                    <div className="mb-4">
                      <div className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-osu-orange">
                        <Trans>new farm maps</Trans>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
                        <div className="divide-y divide-osu-b3/15">
                          {newList.map((rec, index) => (
                            <RecRow
                              key={recKey(rec)}
                              rec={rec}
                              rank={index + 1}
                              barPct={0}
                              gainUnit={gainUnit}
                              view={view}
                              selected={selectedKey === recKey(rec)}
                              onSelect={() => setSelectedKey(recKey(rec))}
                              markedVerdict={isOwner ? feedbackMarks.get(recKey(rec)) ?? null : null}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {!visibleSnapshot ? (
                    error ? (
                      <EmptyNotice
                        eyebrow={error === "not-found" ? t`not found` : t`error`}
                        title={error === "not-found" ? t`Couldn't load this view` : t`Couldn't build recommendations`}
                        body={
                          error === "not-found"
                            ? t`The player panel can stay here, but this view did not return fresh map data.`
                            : t`Something went wrong loading these maps. Try the toggle again in a moment.`
                        }
                      />
                    ) : (
                      <BoardSkeleton />
                    )
                  ) : recs.length === 0 ? (
                    query.trim() ? (
                      <EmptyNotice
                        eyebrow={t`no matches`}
                        title={t`No maps match your search`}
                        body={t`Try a different title, artist, or difficulty name.`}
                      />
                    ) : featuredArtist || (menuFiltered && visibleSnapshot.recs.length > 0) ? (
                      // The filters menu narrowed the board to zero.
                      <EmptyNotice
                        eyebrow={t`filtered out`}
                        title={t`No maps match these filters`}
                        body={t`Try fewer filters or a different key mode.`}
                        action={
                          <button
                            type="button"
                            onClick={clearFilters}
                            className="rounded-lg bg-osu-b3/60 px-3 py-2 text-xs font-medium text-osu-l2 transition-colors hover:bg-osu-b3"
                          >
                            <Trans>clear filters</Trans>
                          </button>
                        }
                      />
                    ) : reasonFilter !== "all" && queryFilteredRecs.length > 0 ? (
                      // The reason filter narrowed a non-empty board to zero:
                      // that is a filter result, not an achievement.
                      <EmptyNotice
                        eyebrow={t`filtered out`}
                        title={t`No ${i18n._(REASON_META[reasonFilter].label)} maps right now`}
                        body={t`Nothing qualifies under this filter at the moment, but other reasons still have maps.`}
                        action={
                          <button
                            type="button"
                            onClick={() => {
                              navigateFarmHelper({ reason: "all", page: 0 });
                              setSelectedKey(null);
                            }}
                            className="rounded-lg bg-osu-b3/60 px-3 py-2 text-xs font-medium text-osu-l2 transition-colors hover:bg-osu-b3"
                          >
                            <Trans>show everything</Trans>
                          </button>
                        }
                      />
                    ) : pushLocked && queryFilteredRecs.length > 0 ? (
                      // Everything the board has is a locked skillboost row:
                      // point at the tab instead of pretending it is empty.
                      <EmptyNotice
                        eyebrow={t`skillboost only`}
                        title={t`Only skillboost maps right now`}
                        body={t`Every map here is a skillboost suggestion. They're hidden by default until you achieve one of their scores.`}
                        action={
                          <button
                            type="button"
                            onClick={() => {
                              navigateFarmHelper({ reason: "push", page: 0 });
                              setSelectedKey(null);
                            }}
                            className="rounded-lg bg-osu-b3/60 px-3 py-2 text-xs font-medium text-osu-l2 transition-colors hover:bg-osu-b3"
                          >
                            <Trans>show skillboost</Trans>
                          </button>
                        }
                      />
                    ) : !hasCohortData ? (
                      // Empty because the cohort itself is empty: be honest
                      // instead of congratulating the player.
                      <EmptyNotice
                        eyebrow={t`no data`}
                        title={t`Not enough data near your pp yet`}
                        body={t`We don't have enough data on players near your pp to build recommendations. Try another key mode, or check back once more nearby players are tracked.`}
                      />
                    ) : view === "gain" && (visibleSnapshot.belowGainFloorCount ?? 0) > 0 ? (
                      // Peers have farm data, but every lane's estimated gain
                      // fell under the visibility floor: explain that instead
                      // of implying there is nothing to see.
                      <EmptyNotice
                        eyebrow={t`no gains here`}
                        title={t`Nothing here would move your total`}
                        body={t`Players near your pp are farming maps, but right now every one of them would add less than 1pp for you. The popular view still shows what they play.`}
                        action={
                          <button
                            type="button"
                            onClick={() => setView("popular")}
                            className="rounded-lg bg-osu-b3/60 px-3 py-2 text-xs font-medium text-osu-l2 transition-colors hover:bg-osu-b3"
                          >
                            <Trans>show popular maps</Trans>
                          </button>
                        }
                      />
                    ) : (
                      <EmptyNotice
                        eyebrow="all caught up"
                        title={view === "popular" ? "No popular maps at your level yet" : "Nothing left to farm at your level"}
                        body={
                          view === "popular"
                            ? "No nearby players have farm data here yet. Try a different key mode."
                            : "Try the popular view to browse every farm map around your level, or widen the key mode."
                        }
                      />
                    )
                  ) : (
                    <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
                      <div className="divide-y divide-osu-b3/15">
                        {pageRecs.map((rec, index) => renderRow(rec, safePage * PAGE_SIZE + index + 1))}
                      </div>
                    </div>
                  )}

                  {visibleSnapshot && pageCount > 1 ? (
                    <Pagination page={safePage} totalPages={pageCount} onPageChange={goToPage} />
                  ) : null}

                  {/* A thin (but non-empty) board explains what it is not
                      showing; the empty board already has its own notice. */}
                  {view === "gain" && recs.length > 0 && recs.length <= PAGE_SIZE
                    && (visibleSnapshot?.belowGainFloorCount ?? 0) > 0 ? (
                    <p className="mt-2 px-1 text-[11px] text-osu-f1">
                      <Plural
                        value={visibleSnapshot?.belowGainFloorCount ?? 0}
                        one="# more map is hidden because it would add less than 1pp for you"
                        other="# more maps are hidden because they would add less than 1pp for you"
                      />
                      <button
                        type="button"
                        onClick={() => navigateFarmHelper({ low: true, page: 0 })}
                        className="ml-2 font-semibold text-osu-l2 transition-colors hover:text-osu-pink-light"
                      >
                        <Trans>show them</Trans>
                      </button>
                    </p>
                  ) : null}

                  {showPractice ? (
                    <div className="mt-4">
                      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 px-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-osu-purple-light">
                          <Trans>next tier</Trans>
                        </span>
                        <span className="text-[11px] text-osu-f1">
                          <Trans>maps players near you farm that sit above your shown skills</Trans>
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
                        <div className="divide-y divide-osu-b3/15">
                          {practiceList.map((rec, index) => (
                            <RecRow
                              key={recKey(rec)}
                              rec={rec}
                              rank={index + 1}
                              barPct={0}
                              gainUnit={gainUnit}
                              view={view}
                              selected={selectedKey === recKey(rec)}
                              onSelect={() => setSelectedKey(recKey(rec))}
                              markedVerdict={isOwner ? feedbackMarks.get(recKey(rec)) ?? null : null}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {marksManager ? <div className="mt-4">{marksManager}</div> : null}
                </div>

                {/* The rail only exists while a map is previewed; the list
                    keeps the full width otherwise. Only the active preview
                    surface mounts (isXl gate): otherwise each row click would
                    mount two FarmersLists and fire the farmers request twice. */}
                {railOpen && selected && visibleSnapshot ? (
                  /* self-stretch: the grid is items-start, and an aside only as
                     tall as the preview leaves the sticky nothing to stick
                     in, so a row clicked far down opened it off screen. */
                  <aside className="hidden self-stretch xl:block">
                    <div className="sticky top-[76px]">
                      <RecPreview
                        rec={selected}
                        snapshot={visibleSnapshot}
                        gainUnit={gainUnit}
                        feedback={previewFeedback(selected)}
                        onOpenDetail={() =>
                          openDetail(selected, visibleSnapshot, farmersKeyMode(visibleSnapshot, selected), gainUnit)
                        }
                        onClose={() => setSelectedKey(null)}
                        className="max-h-[calc(100dvh-104px)]"
                      />
                    </div>
                  </aside>
                ) : null}
              </div>
              )}
            </>
          ) : null}
        </div>
        </div>
      </div>

      {isXl ? null : (
        <PreviewSheet
          rec={selected}
          snapshot={visibleSnapshot}
          gainUnit={gainUnit}
          feedback={selected ? previewFeedback(selected) : null}
          onOpenDetail={
            selected && visibleSnapshot
              ? () => openDetail(selected, visibleSnapshot, farmersKeyMode(visibleSnapshot, selected), gainUnit)
              : undefined
          }
          onClose={() => setSelectedKey(null)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Command bar                                                         */
/* ------------------------------------------------------------------ */

function SubjectBar({
  snapshot,
  visibleSnapshot,
  refreshing,
  loadFailed = false,
  view,
  keyMode,
  skillBoard = null,
  skillPending = false,
  modsFilter,
  featuredArtist = false,
  starRange,
  showBelowGainFloor = false,
  onView,
  onKeyMode,
  onMods,
  onFeaturedArtist,
  onStarRange,
  onShowBelowGainFloor,
  onClearFilters,
  onChangePlayer,
}: {
  snapshot: LiveFarmHelperSnapshot;
  visibleSnapshot: LiveFarmHelperSnapshot | null;
  refreshing: boolean;
  /** The current view's fetch failed and there is no fresh snapshot: the shell
      snapshot may belong to another keymode, so its cohort must not show. */
  loadFailed?: boolean;
  view: LiveFarmHelperView;
  keyMode: LiveFarmHelperKeyMode;
  // Skills view: the board to headline (the held one, moved to the picked
  // skill, while a new one loads) and whether it is still loading.
  skillBoard?: LiveFarmHelperSkillBoard | null;
  skillPending?: boolean;
  modsFilter?: ModsFilter;
  featuredArtist?: boolean;
  starRange?: { min: number; max: number };
  showBelowGainFloor?: boolean;
  onView: (next: LiveFarmHelperView) => void;
  onKeyMode: (next: LiveFarmHelperKeyMode) => void;
  onMods?: (next: ModsFilter | undefined) => void;
  onFeaturedArtist?: (next: boolean) => void;
  onStarRange?: (min: number, max: number) => void;
  onShowBelowGainFloor?: (next: boolean) => void;
  onClearFilters?: () => void;
  onChangePlayer: () => void;
}) {
  const { t, i18n } = useLingui();
  const unit = gainUnitLabel(visibleSnapshot ?? snapshot);
  // Locked skillboost rows are off the default view (and out of the server's
  // headline total), so the map count and biggest-gain figures skip them too.
  const boardRecs = visibleSnapshot
    ? visibleSnapshot.view === "gain" && visibleSnapshot.pushUnlocked === false
      ? visibleSnapshot.recs.filter((rec) => rec.reason !== "push")
      : visibleSnapshot.recs
    : [];
  // Maps under 1pp are listed but stay out of the headline, as on the server.
  const mapCount = visibleSnapshot?.view === "gain" ? boardRecs.filter((rec) => rec.estimatedPpGain >= MIN_VISIBLE_GAIN_PP).length : boardRecs.length;
  const biggest = maxGain(boardRecs);
  const skillHeadline = skillBoard?.axis ? farmSkillAxisMeta(skillBoard.axis, skillBoard.keyCount) : null;

  return (
    <div className="overflow-hidden rounded-2xl border border-osu-b3/25 bg-osu-b4">
      <div className="relative">
        {snapshot.coverUrl ? (
          // The gain block sits at the right end, so the scrim only thins to
          // 88%: at 70% the cover washed out the "7K pp" unit and the map count
          // under it. The cover fades in through a mask over the card's own
          // fill rather than under a scrim: Chrome anti-aliases the rounded
          // clip per layer, so a bright cover edge leaked past a scrim's
          // corner as a light arc.
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${snapshot.coverUrl})`,
              maskImage: "linear-gradient(to right, transparent, rgb(0 0 0 / 0.08), rgb(0 0 0 / 0.12))",
            }}
            aria-hidden="true"
          />
        ) : null}

        {/* Stacked on mobile: side by side, the gain block squeezes the name
            row until the username truncates away and "change" rams into the
            gain eyebrow. One block per row under sm. */}
        <div className="relative flex flex-col gap-4 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 sm:gap-y-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3 sm:flex-1">
            <span className="inline-flex shrink-0 rounded-full ring-2 ring-white/10">
              <Avatar url={snapshot.avatarUrl} userId={snapshot.userId} size={48} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link
                  to="/player/$username"
                  params={{ username: snapshot.username }}
                  className="min-w-0 truncate text-[15px] font-bold text-osu-c1 hover:text-osu-pink"
                >
                  <UsernameText username={snapshot.username} avatarUrl={snapshot.avatarUrl} />
                </Link>
                <span className="shrink-0 text-[12px] font-semibold tabular-nums text-osu-l2">{formatPp(snapshot.pp)}pp</span>
                <button
                  type="button"
                  onClick={onChangePlayer}
                  className="shrink-0 rounded-full border border-osu-b3/40 px-2 py-[3px] text-[10px] font-semibold uppercase tracking-wide text-osu-f1 transition-colors hover:border-osu-pink/50 hover:text-osu-c1"
                >
                  <Trans>change</Trans>
                </button>
              </div>
              {loadFailed ? (
                <div className="mt-0.5 text-[11px] text-osu-red-light"><Trans>couldn't load this view</Trans></div>
              ) : view === "skills" ? null : refreshing ? (
                <Skeleton className="mt-1.5 h-2.5 w-48 max-w-full" />
              ) : (
                <div className="mt-0.5 truncate text-[11px] text-osu-f1">{peerBandRangeLabel(snapshot, i18n)}</div>
              )}
            </div>
          </div>

          <div className="shrink-0 sm:border-l sm:border-osu-b3/25 sm:pl-5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-osu-f1">
              {view === "skills"
                ? skillHeadline ? `${skillBoard?.keyCount ?? ""}K ${i18n._(skillHeadline.labelMsg)}` : <Trans>skills</Trans>
                : view === "popular" ? <Trans>popular near you</Trans> : <Trans>you could gain</Trans>}
            </div>
            {loadFailed ? (
              <div className="mt-1 text-[13px] font-bold text-osu-f1"><Trans>unavailable</Trans></div>
            ) : refreshing || !visibleSnapshot ? (
              <div className="mt-1.5 space-y-1.5">
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-2.5 w-40" />
              </div>
            ) : view === "skills" ? (
              <>
                {skillBoard?.anchor != null && isDanAxis(skillBoard.axis) && skillBoard.keyCount != null ? (
                  <div className="flex h-8 items-center justify-end"><DanLevelMark
                    value={skillBoard.anchor}
                    label={skillBoard.axes.find((entry) => entry.axis === skillBoard.axis && entry.keyCount === skillBoard.keyCount)?.label}
                    keyCount={skillBoard.keyCount}
                    className="h-8 w-8"
                  /></div>
                ) : skillBoard?.anchor != null ? (
                  <div className="text-2xl font-black leading-tight tabular-nums text-osu-c1">{skillBoard.anchor.toFixed(2)}</div>
                ) : skillPending ? (
                  <Skeleton className="mt-1.5 mb-1 h-6 w-20" />
                ) : (
                  <div className="text-2xl font-black leading-tight tabular-nums text-osu-c1">-</div>
                )}
                <div className={`text-[11px] tabular-nums text-osu-f1 transition-opacity ${skillPending ? "opacity-40" : ""}`}>
                  {isDanAxis(skillBoard?.axis) ? <Trans>your dan</Trans> : skillBoard?.anchorSource === "rating" ? <Trans>your rating</Trans> : <Trans>your best plays</Trans>}
                  {" · "}
                  <Plural value={skillBoard?.recs.length ?? 0} one="# chart" other="# charts" />
                </div>
              </>
            ) : view === "popular" ? (
              <>
                <div className="text-2xl font-black leading-tight tabular-nums text-osu-c1">
                  {formatPp(visibleSnapshot.totalQualifying || mapCount)}
                  <span className="ml-1.5 text-sm font-bold text-osu-f1"><Trans>maps</Trans></span>
                </div>
                <div className="text-[11px] text-osu-f1"><Trans>what nearby players actually farm</Trans></div>
              </>
            ) : (
              <>
                <div className="text-2xl font-black leading-tight tabular-nums text-osu-pink">
                  +{formatPp(visibleSnapshot.totalPotentialPp)}
                  <span className="ml-1.5 text-sm font-bold text-osu-pink/90">{unit}</span>
                </div>
                <div className="text-[11px] text-osu-f1">
                  <Plural value={mapCount} one="across # map" other="across # maps" />
                  {biggest > 0 ? <>{" · "}<Trans>biggest {formatGainWithUnit(biggest, unit)}</Trans></> : null}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-osu-b3/20 bg-osu-b5/40 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-1" role="group" aria-label={t`View mode`}>
          {([["gain", t`for you`], ["popular", t`popular`], ["skills", t`skills`]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onView(value)}
              aria-pressed={view === value}
              className={`rounded-lg px-3 py-1.5 text-[12px] font-bold transition-colors duration-[120ms] ${
                view === value
                  ? "bg-osu-pink/20 text-osu-pink-light"
                  : "text-osu-f1 hover:bg-osu-b3/60 hover:text-osu-l2"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:ml-auto sm:w-auto sm:justify-end sm:gap-x-4">
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-bold uppercase tracking-wider text-osu-f1/70"><Trans>keys</Trans></span>
            <div className="flex overflow-hidden rounded-lg border border-osu-b3/30" role="group" aria-label={t`Key mode`}>
              {(view === "skills" ? FARM_HELPER_KEY_MODES : FARM_HELPER_PP_KEY_MODES).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onKeyMode(mode)}
                  aria-pressed={keyMode === mode}
                  className={`px-2.5 py-1 text-[11px] font-semibold uppercase tabular-nums transition-colors duration-[120ms] ${
                    keyMode === mode ? "bg-osu-b3 text-osu-l2" : "bg-transparent text-osu-f1 hover:text-osu-l2"
                  }`}
                >
                  {mode === "any" ? t`any` : mode}
                </button>
              ))}
            </div>
          </div>

          <FiltersMenu
            view={view}
            mods={modsFilter}
            onMods={onMods}
            featuredArtist={featuredArtist}
            onFeaturedArtist={onFeaturedArtist}
            starRange={starRange}
            onStarRange={onStarRange}
            showBelowGainFloor={showBelowGainFloor}
            onShowBelowGainFloor={onShowBelowGainFloor}
            onClearAll={onClearFilters}
          />
        </div>
      </div>
    </div>
  );
}

function FiltersMenu({
  view,
  mods,
  onMods,
  featuredArtist,
  onFeaturedArtist,
  starRange,
  onStarRange,
  showBelowGainFloor,
  onShowBelowGainFloor,
  onClearAll,
}: {
  view: LiveFarmHelperView;
  mods?: ModsFilter;
  onMods?: (next: ModsFilter | undefined) => void;
  featuredArtist: boolean;
  onFeaturedArtist?: (next: boolean) => void;
  starRange?: { min: number; max: number };
  onStarRange?: (min: number, max: number) => void;
  showBelowGainFloor: boolean;
  onShowBelowGainFloor?: (next: boolean) => void;
  onClearAll?: () => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The panel is portaled: the subject card clips its overflow for the cover.
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const showMods = onMods != null;
  const showStars = starRange != null && onStarRange != null;
  const showLow = view === "gain" && onShowBelowGainFloor != null;
  const starsActive = showStars && (starRange.min > 0 || starRange.max > 0);
  const activeCount = (featuredArtist ? 1 : 0) + (showMods && mods ? 1 : 0) + (starsActive ? 1 : 0) + (showLow && showBelowGainFloor ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = ref.current?.getBoundingClientRect();
      if (rect) setAnchor({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    };
    place();
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const segment = (active: boolean) =>
    `flex items-center px-2.5 py-1 text-[12px] font-semibold transition-colors duration-[120ms] ${
      active ? "bg-osu-b3 text-osu-l2" : "bg-transparent text-osu-f1 hover:text-osu-l2"
    }`;
  const rows: ReactNode[] = [];
  if (onFeaturedArtist) {
    rows.push(
      <div key="songs" className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold text-osu-l2"><Trans>Songs</Trans></span>
        <div className="flex overflow-hidden rounded-lg border border-osu-b3/30" role="group" aria-label={t`Songs`}>
          <button type="button" onClick={() => onFeaturedArtist(false)} aria-pressed={!featuredArtist} className={segment(!featuredArtist)}>
            {t`any`}
          </button>
          <button type="button" onClick={() => onFeaturedArtist(true)} aria-pressed={featuredArtist} className={segment(featuredArtist)}>
            {t`Featured Artist`}
          </button>
        </div>
      </div>,
    );
  }
  if (showMods) {
    rows.push(
      <div key="mods" className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold text-osu-l2"><Trans>Mods</Trans></span>
        <div className="flex overflow-hidden rounded-lg border border-osu-b3/30" role="group" aria-label={t`Mods`}>
          {/* The skills board recommends NM or DT lanes only. */}
          {(view === "skills" ? [undefined, "nm", "dt"] as const : [undefined, "nm", "dt", "ht"] as const).map((value) => {
            const active = mods === value;
            const acronym = value?.toUpperCase();
            return (
              <button
                key={value ?? "any"}
                type="button"
                onClick={() => onMods?.(value)}
                aria-pressed={active}
                aria-label={acronym}
                className={segment(active)}
              >
                {value == null || acronym == null ? (
                  t`any`
                ) : (
                  <span className={`flex transition-opacity ${active ? "" : "opacity-60"}`}>
                    <ModBadge mod={acronym} size={0.66} color={value === "nm" ? "#a8b2bf" : undefined} plain />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>,
    );
  }
  if (showStars) {
    rows.push(
      <div key="stars">
        <div className="mb-2 text-[12px] font-semibold text-osu-l2"><Trans>Difficulty</Trans></div>
        <StarRangePill
          lo={0}
          hi={15}
          min={starRange.min}
          max={starRange.max}
          step={0.1}
          ariaLabel={t`Star rating`}
          onChange={onStarRange}
        />
      </div>,
    );
  }
  if (showLow) {
    rows.push(
      <div key="low" className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold text-osu-l2"><Trans>Maps under 1pp</Trans></span>
        <div className="flex overflow-hidden rounded-lg border border-osu-b3/30" role="group" aria-label={t`Maps under 1pp`}>
          <button type="button" onClick={() => onShowBelowGainFloor(false)} aria-pressed={!showBelowGainFloor} className={segment(!showBelowGainFloor)}>
            {t`hide`}
          </button>
          <button type="button" onClick={() => onShowBelowGainFloor(true)} aria-pressed={showBelowGainFloor} className={segment(showBelowGainFloor)}>
            {t`show`}
          </button>
        </div>
      </div>,
    );
  }
  if (rows.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors duration-[120ms] ${
          activeCount > 0 ? "border-osu-pink/40 text-osu-pink-light" : "border-osu-b3/30 text-osu-f1 hover:text-osu-l2"
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        <Trans>filters</Trans>
        {activeCount > 0 ? <span className="tabular-nums">{activeCount}</span> : null}
      </button>

      {open && anchor ? createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t`Filters`}
          style={{ top: anchor.top, right: anchor.right }}
          className="fixed z-50 w-72 max-w-[calc(100vw-16px)] rounded-xl border border-osu-b3/40 bg-osu-b5 p-3 shadow-2xl"
        >
          {rows.map((row, index) => (
            <div key={index} className={index > 0 ? "mt-2.5 border-t border-white/[0.07] pt-2.5" : ""}>{row}</div>
          ))}
          {activeCount > 0 && onClearAll ? (
            <div className="mt-2.5 flex justify-end border-t border-white/[0.07] pt-2.5">
              <button
                type="button"
                onClick={onClearAll}
                className="text-[12px] font-semibold text-osu-f1 transition-colors hover:text-osu-pink-light"
              >
                <Trans>clear all</Trans>
              </button>
            </div>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

function BoardToolbar({
  query,
  onQuery,
  showReason,
  reasonFilter,
  onReason,
  counts,
  guide,
  sortMode,
  sortDir,
  onSort,
  countLabel,
}: {
  query: string;
  onQuery: (next: string) => void;
  showReason: boolean;
  reasonFilter: ReasonFilter;
  onReason: (next: ReasonFilter) => void;
  counts: Record<ReasonFilter, number>;
  guide: ReactNode;
  sortMode: SortMode;
  sortDir: SortDirection;
  onSort: (next: SortMode) => void;
  countLabel: string | null;
}) {
  const { t, i18n } = useLingui();
  const tabs: Array<{ value: ReasonFilter; label: string; dot: string }> = [
    { value: "all", label: t`everything`, dot: "bg-osu-f1" },
    { value: "missing", label: i18n._(REASON_META.missing.label), dot: REASON_META.missing.accent },
    { value: "improve", label: i18n._(REASON_META.improve.label), dot: REASON_META.improve.accent },
    { value: "stale", label: i18n._(REASON_META.stale.label), dot: REASON_META.stale.accent },
    { value: "push", label: i18n._(REASON_META.push.label), dot: REASON_META.push.accent },
  ];

  return (
    <div className="sticky top-[60px] z-20 -mx-1 mb-3 rounded-xl border border-osu-b3/20 bg-osu-b5/85 px-1 backdrop-blur-md">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2">
        {showReason ? (
          /* Phones give the tabs their own row: sharing one with the search and
             sort left them ~90px, so three of the five scrolled out of sight. */
          /* From sm up the tabs keep their full width and the search and sort
             wrap under them, instead of the tabs scrolling sideways when the
             map rail narrows the board. */
          <div className="flex w-full min-w-0 items-center gap-0.5 overflow-x-auto sm:w-auto sm:min-w-max sm:flex-1">
            {tabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => onReason(tab.value)}
                aria-pressed={reasonFilter === tab.value}
                className={`group flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors duration-[120ms] ${
                  reasonFilter === tab.value ? "bg-osu-b3/70 text-osu-c1" : "text-osu-f1 hover:bg-osu-b3/35 hover:text-osu-l2"
                }`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tab.dot}`} aria-hidden="true" />
                {tab.label}
                <span className="tabular-nums text-osu-f1/70">{formatPp(counts[tab.value])}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="w-full min-w-0 text-[12px] font-semibold text-osu-l2 sm:w-auto sm:flex-1">
            <Trans>maps players near you farm</Trans>
            {countLabel ? <span className="ml-1.5 font-normal text-osu-f1">{countLabel}</span> : null}
          </div>
        )}

        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          {showReason && countLabel ? (
            <span className="hidden text-[11px] tabular-nums text-osu-f1 lg:inline">{countLabel}</span>
          ) : null}
          {guide ? <GuideMenu>{guide}</GuideMenu> : null}
          <ToolbarSearch value={query} onChange={onQuery} />
          <SortMenu sortMode={sortMode} sortDir={sortDir} onSort={onSort} />
        </div>
      </div>
    </div>
  );
}

function GuideMenu({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={t`How recommendations work`}
        className={`flex h-[30px] w-[30px] items-center justify-center rounded-lg transition-colors ${
          open ? "bg-osu-b3/70 text-osu-c1" : "text-osu-f1 hover:bg-osu-b3/35 hover:text-osu-l2"
        }`}
      >
        <CircleHelp className="h-4 w-4" />
      </button>
      {open ? (
        <div className="absolute top-[calc(100%+6px)] z-30 w-[min(352px,calc(100vw-24px))] left-0 shadow-2xl">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function ToolbarSearch({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = useLingui();
  return (
    <div className="relative min-w-0 flex-1 sm:w-[200px] sm:flex-none">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-osu-f1" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t`filter maps...`}
        aria-label={t`Filter maps`}
        className="w-full rounded-lg border border-osu-b3/30 bg-osu-b4/70 py-1.5 pl-8 pr-7 text-[12px] text-osu-c1 placeholder:text-osu-f1 transition-colors focus:border-osu-h1/40 focus:outline-none"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t`Clear search`}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-osu-f1 transition-colors hover:text-osu-l2"
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}

function SortMenu({
  sortMode,
  sortDir,
  onSort,
}: {
  sortMode: SortMode;
  sortDir: SortDirection;
  onSort: (next: SortMode) => void;
}) {
  const { i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = SORT_OPTIONS.find((option) => option.value === sortMode) ?? SORT_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-1.5 rounded-lg border border-osu-b3/30 bg-osu-b4/70 px-2.5 py-1.5 text-[12px] font-semibold text-osu-l2 transition-colors hover:border-osu-b3/60 hover:text-osu-c1"
      >
        <span className="text-osu-f1"><Trans>sort</Trans></span>
        {i18n._(active.label)}
        <SortArrow direction={sortDir} className="text-osu-pink" />
        <ChevronDown className={`h-3 w-3 text-osu-f1 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-30 w-56 overflow-hidden rounded-xl border border-osu-b3/40 bg-osu-b5 py-1 shadow-2xl"
        >
          {SORT_OPTIONS.map((option) => {
            const isActive = option.value === sortMode;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitem"
                onClick={() => {
                  onSort(option.value);
                  if (!isActive) setOpen(false);
                }}
                className={`flex w-full items-start gap-2 px-3 py-2 text-left transition-colors ${
                  isActive ? "bg-osu-pink/10" : "hover:bg-osu-b3/50"
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className={`block text-[12px] font-semibold ${isActive ? "text-osu-pink-light" : "text-osu-c1"}`}>
                    {i18n._(option.label)}
                  </span>
                  <span className="block text-[10px] leading-tight text-osu-f1">{i18n._(option.hint)}</span>
                </span>
                {isActive ? (
                  <SortArrow direction={sortDir} className="mt-0.5 text-osu-pink" />
                ) : null}
              </button>
            );
          })}
          <div className="border-t border-osu-b3/30 px-3 py-1.5 text-[10px] text-osu-f1">
            <Trans>pick the active one again to flip direction</Trans>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Skills view                                                         */
/* ------------------------------------------------------------------ */

function SkillBoardSection({
  board,
  loading,
  failed,
  page,
  onPage,
  onSkill,
  pending = false,
  recsAxis = null,
  recsKeyCount = null,
}: {
  board: LiveFarmHelperSkillBoard | null;
  // The axis the listed charts were picked for, which trails `board.axis`
  // while a new pick loads.
  recsAxis?: string | null;
  recsKeyCount?: number | null;
  // The board on screen is the previous one while a new pick loads.
  pending?: boolean;
  loading: boolean;
  failed: boolean;
  page: number;
  onPage: (next: number) => void;
  onSkill: (skill: string) => void;
}) {
  const { t, i18n } = useLingui();
  const noDans = useNoDans();
  const detail = useSkillMapDetail();
  if (failed) {
    return (
      <EmptyNotice
        eyebrow={t`error`}
        title={t`Couldn't load skill charts`}
        body={t`Something went wrong loading these maps. Try the toggle again in a moment.`}
      />
    );
  }
  if (loading || !board) return <SkillBoardSkeleton />;
  const axes = board.axes.filter((entry) => !(noDans && isDanAxis(entry.axis)));
  if (board.keyCount == null || axes.length === 0) {
    return (
      <EmptyNotice
        eyebrow={t`no ratings`}
        title={t`No skill ratings in this key mode yet`}
        body={t`Skill charts need rated plays in 4K, 6K or 7K.`}
      />
    );
  }
  // The "any" view can hold two keymodes; each gets its own labelled row.
  const modeGroups: Array<{ keyCount: number; axes: typeof axes }> = [];
  for (const entry of axes) {
    const group = modeGroups.find((candidate) => candidate.keyCount === entry.keyCount);
    if (group) group.axes.push(entry);
    else modeGroups.push({ keyCount: entry.keyCount, axes: [entry] });
  }
  const multiMode = modeGroups.length > 1;
  const listAxis = recsAxis ?? board.axis;
  const listKeyCount = recsAxis ? recsKeyCount : board.keyCount;
  const axisLabel = listAxis ? i18n._(farmSkillAxisMeta(listAxis, listKeyCount)?.labelMsg ?? msg`skill`) : "";
  const pageCount = Math.ceil(board.recs.length / PAGE_SIZE);
  const safePage = Math.min(page, Math.max(0, pageCount - 1));
  const pageRecs = board.recs.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <>
      {/* Wraps instead of scrolling sideways, one row per keymode. Not sticky:
          it is a picker, and two rows pinned to the top would eat the screen. */}
      <div className="mb-3 space-y-0.5 rounded-xl border border-osu-b3/20 bg-osu-b5/85 px-2 py-2" role="group" aria-label={t`Skill`}>
        {modeGroups.map((group) => (
          <div key={group.keyCount} className="flex flex-wrap items-center gap-0.5">
            {multiMode ? (
              <span className="w-8 shrink-0 pl-1 text-[11px] font-bold tabular-nums text-osu-f1">{group.keyCount}K</span>
            ) : null}
            {group.axes.map((entry, index) => {
              const meta = farmSkillAxisMeta(entry.axis, entry.keyCount);
              const active = entry.axis === board.axis && entry.keyCount === board.keyCount;
              const dan = isDanAxis(entry.axis);
              // The dan skillsets take their own line under the keymode's
              // MinaCalc ones, lined up with them.
              const firstDan = dan && index > 0 && !isDanAxis(group.axes[index - 1]?.axis);
              return (
                <Fragment key={`${entry.keyCount}:${entry.axis}`}>
                {firstDan ? <span className="basis-full" aria-hidden="true" /> : null}
                {firstDan && multiMode ? <span className="w-8 shrink-0" aria-hidden="true" /> : null}
                <button
                  key={`${entry.keyCount}:${entry.axis}`}
                  type="button"
                  onClick={() => onSkill(`${entry.keyCount}k:${entry.axis}`)}
                  aria-pressed={active}
                  className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors duration-[120ms] ${
                    active ? "bg-osu-b3/70 text-osu-c1" : "text-osu-f1 hover:bg-osu-b3/35 hover:text-osu-l2"
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: meta?.color ?? "#c9cfdd" }} aria-hidden="true" />
                  {meta ? i18n._(meta.labelMsg) : entry.axis}
                  {dan
                    ? <DanLevelMark value={entry.rating} label={entry.label} keyCount={entry.keyCount} className="-my-1.5 h-7 w-7" />
                    : <span className="tabular-nums text-osu-f1/70">{entry.rating.toFixed(2)}</span>}
                </button>
                </Fragment>
              );
            })}
          </div>
        ))}
      </div>

      <div className={`transition-opacity duration-150 ${pending ? "pointer-events-none opacity-40" : ""}`} aria-busy={pending}>
      {board.recs.length === 0 ? (
        <EmptyNotice
          eyebrow={t`no charts`}
          title={t`No charts in this range`}
          body={t`Nothing ranked sits a little above your ${axisLabel} rating that you haven't played yet.`}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
          <div className="divide-y divide-osu-b3/15">
            {pageRecs.map((rec, index) => (
              <SkillRow
                key={`${rec.beatmapId}:${rec.speedBucket}`}
                rec={rec}
                rank={safePage * PAGE_SIZE + index + 1}
                axisLabel={axisLabel}
                color={listAxis ? farmSkillAxisMeta(listAxis, listKeyCount)?.color ?? null : null}
                dan={isDanAxis(listAxis)}
                onOpen={() => detail.open(rec)}
              />
            ))}
          </div>
        </div>
      )}
      {pageCount > 1 ? <Pagination page={safePage} totalPages={pageCount} onPageChange={onPage} /> : null}
      </div>
      {detail.state ? (
        <MapDetailModal
          entry={detail.state.entry}
          status={detail.state.status}
          initialRate={detail.state.speedBucket === "dt" ? 1.5 : detail.state.speedBucket === "ht" ? 0.75 : 1}
          onClose={detail.close}
        />
      ) : null}
    </>
  );
}

type SkillMapDetailState = {
  beatmapId: number;
  speedBucket: LiveFarmHelperSkillRec["speedBucket"];
  entry: LiveMapSearchEntry;
  status: "ready" | "pending" | "missing" | "error";
};

// The map detail for a clicked skill chart, opened over the board instead of
// navigating to /maps. It opens on the click with what the row knows and fills
// in when the catalog entry lands (the SkillPlaysModal pattern).
function useSkillMapDetail() {
  const [state, setState] = useState<SkillMapDetailState | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const open = (rec: LiveFarmHelperSkillRec) => {
    const cached = peekLiveMapSearchEntry(rec.beatmapId);
    if (cached !== undefined) {
      setState({ beatmapId: rec.beatmapId, speedBucket: rec.speedBucket, entry: cached ?? skillRecStubEntry(rec), status: cached ? "ready" : "missing" });
      return;
    }
    setState({ beatmapId: rec.beatmapId, speedBucket: rec.speedBucket, entry: skillRecStubEntry(rec), status: "pending" });
    const settle = (next: (current: SkillMapDetailState) => SkillMapDetailState) => {
      if (!mountedRef.current) return;
      // A second click while this was in flight owns the modal now.
      setState((current) => (current && current.beatmapId === rec.beatmapId && current.status === "pending" ? next(current) : current));
    };
    loadLiveMapSearchEntry(rec.beatmapId)
      .then((entry) => settle((current) => ({ ...current, entry: entry ?? current.entry, status: entry ? "ready" : "missing" })))
      .catch(() => settle((current) => ({ ...current, status: "error" })));
  };
  return { state, open, close: () => setState(null) };
}

function skillRecStubEntry(rec: LiveFarmHelperSkillRec): LiveMapSearchEntry {
  return {
    beatmapId: rec.beatmapId,
    beatmapsetId: rec.beatmapsetId,
    title: rec.title,
    artist: rec.artist,
    creator: rec.creator,
    version: rec.version,
    status: rec.status,
    keyCount: rec.keys,
    stars: rec.stars,
    // The row's bpm and length are at the lane's rate; the modal speaks 1.0x,
    // so these wait for the catalog entry.
    bpm: 0,
    length: 0,
    playCount: rec.playCount,
    lnCount: 0,
    primaryPattern: "",
    patterns: {},
    covers: rec.cover || rec.listCover ? { "cover@2x": rec.cover, list: rec.listCover } : null,
  };
}

function SkillRow({
  rec,
  rank,
  axisLabel,
  color,
  dan = false,
  onOpen,
}: {
  rec: LiveFarmHelperSkillRec;
  rank: number;
  axisLabel: string;
  color: string | null;
  // `msd` is the chart's rice dan, drawn as the course logo.
  dan?: boolean;
  onOpen: () => void;
}) {
  const { t, i18n } = useLingui();
  const locale = useLocale();
  const cover = rec.listCover || rec.cover;
  const status = beatmapStatusPill(rec.status);
  return (
    <button
      type="button"
      onClick={onOpen}
      onMouseEnter={() => prefetchLiveMapSearchEntry(rec.beatmapId)}
      onFocus={() => prefetchLiveMapSearchEntry(rec.beatmapId)}
      aria-label={t`View ${rec.title} [${rec.version}]`}
      className="group relative flex w-full items-center gap-3 py-2 pl-3 pr-3 text-left transition-colors hover:bg-osu-b3/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-osu-pink/60 sm:pl-4"
    >
      <span className="w-6 shrink-0 text-right text-[11px] font-bold tabular-nums text-osu-f1/70">{rank}</span>

      <div className="h-9 w-14 shrink-0 overflow-hidden rounded bg-osu-b6 sm:h-10 sm:w-16">
        {cover ? <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[13.5px] font-bold text-osu-c1">
            {rec.title}
            <span className="font-medium text-osu-f1"> [{rec.version}]</span>
          </span>
          <ModList mods={rec.recommendedMods} size={0.58} className="max-w-[92px]" />
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-[11px] leading-tight">
          <StarRatingBadge stars={rec.stars} className="shrink-0" />
          <span className="shrink-0 tabular-nums text-osu-f1">{rec.keys}K</span>
          {status ? <span className={`shrink-0 rounded px-1 py-0.5 font-bold leading-none ${status.className}`}>{i18n._(status.label)}</span> : null}
          <span className="min-w-0 truncate text-osu-f1">
            {rec.artist}
            {rec.bpm ? ` · ${Math.round(rec.bpm)} bpm` : ""}
            {rec.lengthSec ? ` · ${formatLength(rec.lengthSec)}` : ""}
          </span>
        </div>
      </div>

      <div className="hidden w-[86px] shrink-0 text-right text-[11px] tabular-nums text-osu-f1 md:block">
        <Trans>{formatCompactCount(rec.playCount, locale)} plays</Trans>
      </div>

      <div className="w-[74px] shrink-0 text-right sm:w-[88px]">
        {dan ? (
          <div className="flex justify-end text-[16px] font-black leading-none text-osu-c1"><DanLevelMark value={rec.msd} label={rec.danLabel} keyCount={rec.keys} className="h-8 w-8" /></div>
        ) : (
          <div className="text-[16px] font-black leading-none tabular-nums text-osu-c1" style={color ? { color } : undefined}>
            {rec.msd.toFixed(2)}
          </div>
        )}
        <div className="mt-0.5 truncate text-[11px] text-osu-f1">{axisLabel}</div>
      </div>

      <ArrowUpRight className="hidden h-4 w-4 shrink-0 text-osu-f1/40 transition-colors group-hover:text-osu-l2 sm:block" aria-hidden="true" />
    </button>
  );
}

// Mirrors SkillBoardSection's chip bar and SkillRow, so the board does not
// change shape when it lands.
function SkillBoardSkeleton() {
  const chipWidths = ["w-[104px]", "w-[118px]", "w-[112px]", "w-[96px]", "w-[108px]", "w-[110px]", "w-[100px]"];
  return (
    <>
      <div className="mb-3 rounded-xl border border-osu-b3/20 bg-osu-b5/85 px-2 py-2">
        <div className="flex flex-wrap items-center gap-0.5">
          {chipWidths.map((width, i) => (
            <Skeleton key={i} className={`h-[30px] shrink-0 rounded-lg ${width}`} />
          ))}
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
        <div className="divide-y divide-osu-b3/15">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 py-2 pl-3 pr-3 sm:pl-4">
              <Skeleton className="ml-2 h-3 w-4 shrink-0" />
              <Skeleton className="h-9 w-14 shrink-0 rounded sm:h-10 sm:w-16" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-[300px] max-w-[70%]" />
                <Skeleton className="h-2.5 w-[220px] max-w-[55%]" />
              </div>
              <div className="hidden w-[86px] shrink-0 justify-end md:flex">
                <Skeleton className="h-3 w-14" />
              </div>
              <div className="flex w-[74px] shrink-0 flex-col items-end gap-1 sm:w-[88px]">
                <Skeleton className="h-4 w-12" />
                <Skeleton className="h-2.5 w-16" />
              </div>
              <span className="hidden w-4 shrink-0 sm:block" />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

function RecRow({
  rec,
  rank,
  barPct,
  gainUnit,
  view,
  selected,
  onSelect,
  markedVerdict = null,
}: {
  rec: LiveFarmHelperRec;
  rank: number;
  barPct: number;
  gainUnit: string;
  view: LiveFarmHelperView;
  selected: boolean;
  onSelect: () => void;
  /** Owner-only: the viewer's active feedback mark on this lane. */
  markedVerdict?: FarmHelperFeedbackVerdict | null;
}) {
  const { t, i18n } = useLingui();
  const meta = REASON_META[rec.reason];
  const cover = rec.listCover || rec.cover;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      aria-label={t`Preview ${rec.title} [${rec.version}]`}
      className={`group relative cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-osu-pink/60 ${
        selected ? "bg-osu-b3/50" : "hover:bg-osu-b3/25"
      }`}
    >
      {/* Value wash: anchored to the right edge under the +pp column and fading
          leftward, so its length visibly belongs to the value it encodes. */}
      <span
        className={`pointer-events-none absolute inset-y-0 right-0 ${meta.wash}`}
        style={{ width: `${clampPct(barPct)}%` }}
        aria-hidden="true"
      />
      <span
        className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] transition-opacity ${meta.accent} ${
          selected ? "opacity-100" : "opacity-45 group-hover:opacity-80"
        }`}
        aria-hidden="true"
      />

      <div className="relative flex items-center gap-3 py-2 pl-3 pr-3 sm:pl-4">
        <span className="w-6 shrink-0 text-right text-[11px] font-bold tabular-nums text-osu-f1/70">{rank}</span>

        <div className="h-9 w-14 shrink-0 overflow-hidden rounded bg-osu-b6 sm:h-10 sm:w-16">
          {cover ? <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[13.5px] font-bold text-osu-c1">
              {rec.title}
              <span className="font-medium text-osu-f1"> [{rec.version}]</span>
            </span>
            <ModList mods={rec.recommendedMods ?? []} size={0.58} className="max-w-[92px]" />
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-[11px] leading-tight">
            <span className={`shrink-0 font-bold uppercase tracking-wide ${meta.text}`}>{farmStatusLabel(rec, i18n)}</span>
            {markedVerdict ? (
              <span
                className={`shrink-0 font-bold uppercase tracking-wide ${
                  markedVerdict === "too_hard" ? "text-osu-orange" : markedVerdict === "maxed" ? "text-osu-purple-light" : "text-osu-green-light"
                }`}
                title={
                  markedVerdict === "too_hard"
                    ? t`You marked this too hard`
                    : markedVerdict === "maxed"
                      ? t`You marked this done with it`
                      : t`You marked this too easy`
                }
              >
                {markedVerdict === "too_hard" ? t`marked hard` : markedVerdict === "maxed" ? t`marked done` : t`marked easy`}
              </span>
            ) : null}
            {rec.clearRisk ? (
              <span
                className="shrink-0 font-bold uppercase tracking-wide text-osu-orange"
                title={t`Finishing this looks risky for you; treat it as a clear attempt, not a farm`}
              >
                <Trans>clear attempt</Trans>
              </span>
            ) : null}
            <StarRatingBadge stars={rec.stars} className="shrink-0" />
            <span className="shrink-0 tabular-nums text-osu-f1">{rec.keys}K</span>
            <span className="min-w-0 truncate text-osu-f1">
              {rec.artist}
              {rec.bpm ? ` · ${Math.round(rec.bpm)} bpm` : ""}
              {rec.lengthSec ? ` · ${formatLength(rec.lengthSec)}` : ""}
            </span>
          </div>
        </div>

        {rec.reason === "new" ? (
          <div className="hidden w-[86px] shrink-0 md:block" />
        ) : (
        <div className="hidden w-[86px] shrink-0 items-center gap-1.5 md:flex">
          <Users className="h-3 w-3 shrink-0 text-osu-f1/70" />
          <span className="flex shrink-0 -space-x-1.5">
            {rec.topPeers.slice(0, 3).map((peer) => (
              <span key={peer.userId} className="inline-flex rounded-full ring-2 ring-osu-b4">
                <Avatar url={peer.avatarUrl} userId={peer.userId} size={16} />
              </span>
            ))}
          </span>
          <span className="text-[11px] font-semibold tabular-nums text-osu-l2">{formatPp(rec.peerCount)}</span>
        </div>
        )}

        <div className="w-[74px] shrink-0 text-right sm:w-[88px]">
          {rec.reason === "new" && rec.status === "qualified" ? (
            // A qualified map gives no pp yet: no gain on the row.
            <div className="text-[12px] font-bold leading-tight text-osu-f1"><Trans>once ranked</Trans></div>
          ) : rec.reason === "practice" ? (
            <>
              <div className="text-[15px] font-black leading-none tabular-nums text-osu-c1">
                {formatPp(rec.peerPpMedian)}
              </div>
              <div className="mt-0.5 text-[9px] uppercase tracking-wide text-osu-f1"><Trans>peers hold</Trans></div>
            </>
          ) : view === "popular" && rec.estimatedPpGain <= 0 ? (
            <>
              <div className="text-[15px] font-black leading-none tabular-nums text-osu-c1">
                {Math.round(rec.peerFraction * 100)}%
              </div>
              <div className="mt-0.5 text-[9px] uppercase tracking-wide text-osu-f1"><Trans>play this</Trans></div>
              <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-osu-b6">
                <div className="h-full rounded-full bg-osu-blue/60" style={{ width: `${clampPct(barPct)}%` }} />
              </div>
            </>
          ) : (
            <>
              <div className="text-[16px] font-black leading-none tabular-nums text-osu-pink">
                {formatRecGain(rec.estimatedPpGain)}
              </div>
              <div className="mt-0.5 text-[9px] uppercase tracking-wide text-osu-pink/60">{gainUnit}</div>
              {/* The bar encodes the view's ranking share: popularity share in
                  the popular view, gain share in the gain view. */}
              <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-osu-b6">
                <div className="h-full rounded-full bg-osu-pink/70" style={{ width: `${clampPct(barPct)}%` }} />
              </div>
            </>
          )}
        </div>

        <ArrowUpRight
          className={`hidden h-4 w-4 shrink-0 transition-colors sm:block ${
            selected ? "text-osu-pink" : "text-osu-f1/40 group-hover:text-osu-l2"
          }`}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

function ReasonPill({ rec }: { rec: LiveFarmHelperRec }) {
  const { i18n } = useLingui();
  const meta = REASON_META[rec.reason];
  const { Icon } = meta;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[10px] font-bold uppercase tracking-wide ${meta.soft} ${meta.text}`}
    >
      <Icon className="h-3 w-3" />
      {farmStatusLabel(rec, i18n)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Preview rail                                                        */
/* ------------------------------------------------------------------ */

// Owner-only wiring for the "tune your recs" block. Null for logged-out
// viewers and anyone browsing someone else's board, which hides the block.
interface RecFeedbackControls {
  activeVerdict: FarmHelperFeedbackVerdict | null;
  pending: boolean;
  error: string | null;
  onVerdict: (verdict: FarmHelperFeedbackVerdict) => void;
}

function RecPreview({
  rec,
  snapshot,
  gainUnit,
  feedback = null,
  onOpenDetail,
  onClose,
  className = "",
}: {
  rec: LiveFarmHelperRec;
  snapshot: LiveFarmHelperSnapshot;
  gainUnit: string;
  feedback?: RecFeedbackControls | null;
  onOpenDetail: () => void;
  onClose: () => void;
  className?: string;
}) {
  const { t, i18n } = useLingui();
  const bar = comparisonBar(rec, i18n);
  const meta = REASON_META[rec.reason];
  const cover = rec.cover || rec.listCover;
  const rankedAge = formatAge(rec.newMap?.rankedAt ?? null, i18n);

  return (
    <div className={`flex flex-col overflow-hidden rounded-xl border border-osu-b3/25 bg-osu-b4 ${className}`}>
      <div className="relative shrink-0">
        {cover ? (
          <>
            <img src={cover} alt="" className="h-[86px] w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-osu-b4 via-osu-b4/70 to-osu-b4/20" aria-hidden="true" />
          </>
        ) : (
          <div className="h-[86px] w-full bg-osu-b6" />
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t`Close preview`}
          className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-lg bg-black/50 text-white/80 transition-colors hover:bg-black/70 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
        <div className="absolute inset-x-0 bottom-0 px-3.5 pb-2.5">
          <div className="truncate text-[14px] font-black leading-tight text-osu-c1">{rec.title}</div>
          <div className="truncate text-[11px] text-osu-l2">
            [{rec.version}] · {rec.creator}
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-3 p-3.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
            <ReasonPill rec={rec} />
            {rec.clearRisk ? (
              <span
                className="rounded-full bg-osu-orange/15 px-2 py-[3px] text-[10px] font-bold uppercase tracking-wide text-osu-orange"
                title={t`Finishing this looks risky for you; treat it as a clear attempt, not a farm`}
              >
                <Trans>clear attempt</Trans>
              </span>
            ) : null}
            <StarRatingBadge stars={rec.stars} />
            <span className="tabular-nums text-osu-l2">{rec.keys}K</span>
            {rec.bpm ? <span className="tabular-nums text-osu-f1">{Math.round(rec.bpm)} bpm</span> : null}
            {rec.lengthSec ? <span className="tabular-nums text-osu-f1">{formatLength(rec.lengthSec)}</span> : null}
            <ModList mods={rec.recommendedMods ?? []} size={0.6} />
          </div>

          <p className="text-[12px] leading-snug text-osu-l2">{whySentence(rec, i18n)}</p>

          <div className="rounded-lg bg-osu-b5/70 p-3">
            {rec.estimatedPpGain <= 0 ? (
              // Zero-gain owned rows: the owned benchmark can degenerate to the
              // player's own score, so "gain +0 / target" would be misleading.
              // Show the peer play share instead.
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[9px] font-bold uppercase tracking-wider text-osu-f1"><Trans>of players near you</Trans></div>
                  <div className="mt-0.5 text-2xl font-black leading-none tabular-nums text-osu-c1">
                    {Math.round(rec.peerFraction * 100)}%
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-osu-f1"><Trans>your best</Trans></div>
                  <div className="mt-0.5 text-[14px] font-bold tabular-nums text-osu-c1">
                    {subjectBestLabel(rec, i18n)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[9px] font-bold uppercase tracking-wider text-osu-f1">
                    {rec.reason === "new" && rec.status === "qualified" ? <Trans>gain once ranked</Trans> : <Trans>estimated gain</Trans>}
                  </div>
                  <div className="mt-0.5 text-2xl font-black leading-none tabular-nums text-osu-pink">
                    {formatRecGain(rec.estimatedPpGain)}
                    <span className="ml-1 text-[13px] font-bold text-osu-pink/70">{gainUnit}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-osu-f1"><Trans>target score</Trans></div>
                  <div className="mt-0.5 text-[14px] font-bold tabular-nums text-osu-c1">{formatPp(rec.benchmarkPp)}pp</div>
                </div>
              </div>
            )}

            <div className="mt-3">
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="truncate text-osu-l2">{bar.left}</span>
                <span className="shrink-0 text-osu-f1">{bar.right}</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-osu-b6">
                <div className={`h-full rounded-full ${meta.accent}`} style={{ width: `${bar.pct}%` }} />
              </div>
            </div>
          </div>

          {rec.reason === "new" ? (
            <div className="grid grid-cols-2 gap-2">
              <PreviewStat label={t`acc needed`} value={`${formatAccPct(rec.newMap?.predictedAccuracy ?? 0)}%`} tone="text-osu-orange" />
              <PreviewStat
                label={rec.status === "qualified" ? t`qualified` : t`ranked`}
                value={t`${rankedAge} ago`}
                tone="text-osu-c1"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <PreviewStat label={t`play this`} value={`${Math.round(rec.peerFraction * 100)}%`} tone="text-osu-blue" />
              <PreviewStat label={t`median`} value={`${formatPp(rec.peerPpMedian)}pp`} tone="text-osu-c1" />
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onOpenDetail}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-osu-pink px-3 py-2 text-[12px] font-bold text-white transition-colors hover:bg-osu-pink-light"
            >
              <Trans>full breakdown</Trans>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <a
              href={rec.mapUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t`Open map on osu!`}
              title={t`Open map on osu!`}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-osu-b3/40 text-osu-l2 transition-colors hover:border-osu-b3/70 hover:text-osu-c1"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>
        </div>

        {feedback ? (
          <div className="border-t border-osu-b3/25 px-3.5 py-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-osu-f1"><Trans>tune your recs</Trans></div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={feedback.pending}
                title={t`this map is beyond your level: hides it from your recs until you set a score on it`}
                onClick={() => feedback.onVerdict("too_hard")}
                aria-pressed={feedback.activeVerdict === "too_hard"}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors ${
                  feedback.activeVerdict === "too_hard"
                    ? "border-osu-orange/60 bg-osu-orange/15 text-osu-orange"
                    : "border-osu-b3/40 text-osu-f1 hover:border-osu-orange/50 hover:text-osu-l2"
                } ${feedback.pending ? "cursor-default opacity-60" : ""}`}
              >
                <Trans>too hard</Trans>
              </button>
              <button
                type="button"
                disabled={feedback.pending}
                title={t`this map is below your level: targets on it will aim higher`}
                onClick={() => feedback.onVerdict("too_easy")}
                aria-pressed={feedback.activeVerdict === "too_easy"}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors ${
                  feedback.activeVerdict === "too_easy"
                    ? "border-osu-green-light/60 bg-osu-green-light/15 text-osu-green-light"
                    : "border-osu-b3/40 text-osu-f1 hover:border-osu-green-light/50 hover:text-osu-l2"
                } ${feedback.pending ? "cursor-default opacity-60" : ""}`}
              >
                <Trans>too easy</Trans>
              </button>
              {/* "maxed" is about a score they hold, so it only shows on played lanes. */}
              {rec.subjectPp != null ? (
                <button
                  type="button"
                  disabled={feedback.pending}
                  title={t`you're done improving this map: hides it from your recs for 60 days`}
                  onClick={() => feedback.onVerdict("maxed")}
                  aria-pressed={feedback.activeVerdict === "maxed"}
                  className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors ${
                    feedback.activeVerdict === "maxed"
                      ? "border-osu-purple-light/60 bg-osu-purple/15 text-osu-purple-light"
                      : "border-osu-b3/40 text-osu-f1 hover:border-osu-purple-light/50 hover:text-osu-l2"
                  } ${feedback.pending ? "cursor-default opacity-60" : ""}`}
                >
                  <Trans>done with it</Trans>
                </button>
              ) : null}
            </div>
            <p className="mt-1.5 text-[10.5px] leading-snug text-osu-f1">
              {feedback.activeVerdict === "too_hard"
                ? t`hidden from your recs until you clear it or set a score on it`
                : feedback.activeVerdict === "too_easy"
                  ? t`targets on this chart will aim higher until you set the score`
                  : feedback.activeVerdict === "maxed"
                    ? t`hidden from your recs for 60 days, or until you set a new score on it`
                    : t`feels off for your level? mark it and your recs will adjust`}
            </p>
            {feedback.error ? <p className="mt-1 text-[10.5px] leading-snug text-osu-red-light">{feedback.error}</p> : null}
          </div>
        ) : null}

        <div className="border-t border-osu-b3/25">
          <div className="px-3.5 pt-2.5 text-[10px] font-bold uppercase tracking-wider text-osu-f1"><Trans>who farms this</Trans></div>
          <FarmersList
            userKey={String(snapshot.userId)}
            beatmapId={rec.beatmapId}
            speedBucket={rec.speedBucket}
            keyMode={farmersKeyMode(snapshot, rec)}
            className="h-[280px]"
          />
        </div>
      </div>
    </div>
  );
}

function PreviewStat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-lg bg-osu-b5/70 px-2 py-1.5 text-center">
      <div className={`text-[13px] font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-[9px] uppercase tracking-wide text-osu-f1">{label}</div>
    </div>
  );
}

// Default rail content: what the numbers on the board actually mean, plus the
// cohort this player is being measured against.
function ReadingGuide({
  snapshot,
  view,
  counts,
  refreshing = false,
  hiddenByMarks = 0,
  pushLocked = false,
}: {
  snapshot: LiveFarmHelperSnapshot;
  view: LiveFarmHelperView;
  /** Null while the current view's snapshot is missing: hides the counts so
      the guide never pairs a stale cohort with all-zero numbers. */
  counts: Record<ReasonFilter, number> | null;
  /** A keymode/view switch is loading: the shell snapshot's cohort numbers
      belong to the previous view, so skeleton them like SubjectBar does. */
  refreshing?: boolean;
  /** Owner-only, gain view: lanes the player's too_hard marks removed from the board. */
  hiddenByMarks?: number;
  /** Skillboost rows are off the everything view until the player lands one. */
  pushLocked?: boolean;
}) {
  const { t, i18n } = useLingui();
  const sample = snapshot.peerBand.count || snapshot.peerBand.farmDataCount;
  return (
    <div className="overflow-hidden rounded-xl border border-osu-b3/25 bg-osu-b4">
      <div className="border-b border-osu-b3/20 px-3.5 py-2.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-osu-f1"><Trans>who you're compared to</Trans></div>
        {refreshing ? (
          <div className="mt-1.5 space-y-1.5">
            <Skeleton className="h-3 w-44 max-w-full" />
            <Skeleton className="h-2.5 w-36 max-w-full" />
          </div>
        ) : (
          <>
            <div className="mt-0.5 text-[12px] font-semibold text-osu-c1">{peerBandRangeLabel(snapshot, i18n)}</div>
            {sample > 0 ? (
              <div className="text-[11px] text-osu-f1">
                <Plural value={sample} one="# player sampled around your pp" other="# players sampled around your pp" />
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="space-y-2.5 px-3.5 py-3">
        <div className="text-[10px] font-bold uppercase tracking-wider text-osu-f1">
          {view === "popular" ? <Trans>what you're browsing</Trans> : <Trans>why a map shows up</Trans>}
        </div>
        {view === "popular" ? (
          <p className="text-[12px] leading-snug text-osu-l2">
            <Trans>
              Every farm map the players around your pp actually play, ranked by how many of them have it. Cleared maps stay
              in, so you can see where you already stand.
            </Trans>
          </p>
        ) : (
          <>
            <GuideItem
              reason="missing"
              count={counts?.missing ?? null}
              body={t`Popular with the players around you, and you have no top play on it with these mods.`}
            />
            <GuideItem
              reason="improve"
              count={counts?.improve ?? null}
              body={t`You have a score, but players near you score higher on it.`}
            />
            <GuideItem reason="stale" count={counts?.stale ?? null} body={t`An old PB you could probably beat.`} />
            <GuideItem
              reason="push"
              count={counts?.push ?? null}
              body={
                pushLocked
                  ? t`You already beat the players near you here, but a higher-acc rerun is still worth pp. Hidden by default until you achieve one of its scores.`
                  : t`You already beat the players near you here, but a higher-acc rerun is still worth pp.`
              }
            />
            {hiddenByMarks > 0 ? (
              <p className="text-[11px] leading-snug text-osu-orange">
                <Plural value={hiddenByMarks} one="# map hidden by your marks" other="# maps hidden by your marks" />
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="space-y-2 border-t border-osu-b3/20 px-3.5 py-3 text-[11px] leading-snug text-osu-f1">
        <p>
          <Trans>
            <span className="font-bold text-osu-pink">+pp</span> is the estimated gain if you hit the target score, after weighting
            against your current top plays.
          </Trans>
        </p>
        {snapshot.modelsReady === false ? (
          <p className="text-osu-yellow"><Trans>estimates are rough until we've analyzed more of this player's plays</Trans></p>
        ) : null}
      </div>
    </div>
  );
}

function GuideItem({ reason, count, body }: { reason: Exclude<ReasonFilter, "all">; count: number | null; body: string }) {
  const { i18n } = useLingui();
  const meta = REASON_META[reason];
  const { Icon } = meta;
  return (
    <div className="flex gap-2">
      <Icon className={`mt-px h-3.5 w-3.5 shrink-0 ${meta.text}`} aria-hidden="true" />
      <div className="min-w-0">
        <div className="flex items-baseline gap-1.5">
          <span className={`text-[11px] font-bold uppercase tracking-wide ${meta.text}`}>{i18n._(meta.label)}</span>
          {count != null ? <span className="text-[11px] tabular-nums text-osu-f1">{formatPp(count)}</span> : null}
        </div>
        <p className="text-[11px] leading-snug text-osu-f1">{body}</p>
      </div>
    </div>
  );
}

// An active mark parsed back out of the local marks map (key = beatmapId:speedBucket).
interface ActiveFeedbackMark {
  key: string;
  beatmapId: number;
  speedBucket: string;
  verdict: FarmHelperFeedbackVerdict;
}

function speedBucketLabel(bucket: string): string {
  if (bucket === "ht") return "HT";
  if (bucket === "dt") return "DT";
  return "NM";
}

function feedbackFailMessage(reason: FarmHelperFeedbackFailReason | undefined, i18n: I18nLike): string {
  if (reason === "too_many_marks") return i18n._(msg`you have too many active marks, clear some first`);
  if (reason === "not_logged_in") return i18n._(msg`you're logged out, log in again to save marks`);
  return i18n._(msg`Couldn't save that. Try again in a moment.`);
}

// Owner-only management surface for active marks: a too_hard mark hides its
// lane from every gain view, so without this list there would be no undo path
// after a reload. Marks whose beatmap is in the current snapshot show its
// title; the rest link out to osu! by id.
function MarksManager({
  marks,
  titles,
  pendingKey,
  error,
  onClear,
}: {
  marks: ActiveFeedbackMark[];
  titles: Map<number, string>;
  pendingKey: string | null;
  error: { key: string; message: string } | null;
  onClear: (mark: ActiveFeedbackMark) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <div className="overflow-hidden rounded-xl border border-osu-b3/25 bg-osu-b4">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-osu-b3/25"
      >
        <span className="text-[10px] font-bold uppercase tracking-wider text-osu-f1">
          <Trans>your marks</Trans>
          <span className="ml-1.5 tabular-nums text-osu-f1/70">{formatPp(marks.length)}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-osu-f1 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="border-t border-osu-b3/20">
          <div className="divide-y divide-osu-b3/15">
            {marks.map((mark) => {
              const pending = pendingKey === mark.key;
              return (
                <div key={mark.key} className="px-3.5 py-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`shrink-0 text-[9px] font-bold uppercase tracking-wide ${
                        mark.verdict === "too_hard" ? "text-osu-orange" : mark.verdict === "maxed" ? "text-osu-purple-light" : "text-osu-green-light"
                      }`}
                    >
                      {mark.verdict === "too_hard" ? t`hard` : mark.verdict === "maxed" ? t`done` : t`easy`}
                    </span>
                    <a
                      href={`https://osu.ppy.sh/beatmaps/${mark.beatmapId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 truncate text-[12px] font-semibold text-osu-c1 transition-colors hover:text-osu-pink"
                    >
                      {titles.get(mark.beatmapId) ?? t`beatmap #${mark.beatmapId}`}
                    </a>
                    <span className="shrink-0 text-[10px] font-semibold uppercase tabular-nums text-osu-f1">
                      {speedBucketLabel(mark.speedBucket)}
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onClear(mark)}
                      className={`shrink-0 rounded-md border border-osu-b3/40 px-2 py-[3px] text-[10px] font-semibold text-osu-f1 transition-colors hover:border-osu-pink/50 hover:text-osu-c1 ${
                        pending ? "cursor-default opacity-60" : ""
                      }`}
                    >
                      <Trans>clear</Trans>
                    </button>
                  </div>
                  {error?.key === mark.key ? (
                    <p className="mt-1 text-[10.5px] leading-snug text-osu-red-light">{error.message}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="border-t border-osu-b3/20 px-3.5 py-2 text-[10px] leading-snug text-osu-f1">
            <Trans>too hard hides the lane from your gain views, done with it does the same for 60 days; setting a real score also clears a mark</Trans>
          </p>
        </div>
      ) : null}
    </div>
  );
}

// Below xl the rail has nowhere to live, so the same preview slides up as a sheet.
function PreviewSheet({
  rec,
  snapshot,
  gainUnit,
  feedback = null,
  onOpenDetail,
  onClose,
}: {
  rec: LiveFarmHelperRec | null;
  snapshot: LiveFarmHelperSnapshot | null;
  gainUnit: string;
  feedback?: RecFeedbackControls | null;
  onOpenDetail?: () => void;
  onClose: () => void;
}) {
  const open = rec != null && snapshot != null;
  // The lock is imperative rather than state-driven: driving it from state
  // meant the sheet re-rendered synchronously in a layout effect on the very
  // commit its enter animation started, which is enough to make framer
  // re-read the entry styles and blink the sheet.
  const lockedOverflowRef = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const releaseScroll = () => {
    if (lockedOverflowRef.current == null) return;
    document.body.style.overflow = lockedOverflowRef.current;
    lockedOverflowRef.current = null;
  };

  useIsoLayoutEffect(() => {
    if (!open) return;
    if (lockedOverflowRef.current == null) {
      lockedOverflowRef.current = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    // The close handler is a fresh arrow on every parent render, so it is read
    // through a ref here: as a dependency it re-ran this whole effect (and the
    // lock with it) on renders that had nothing to do with the sheet.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // The lock outlives the close so the page behind cannot scroll mid-exit;
  // AnimatePresence releases it below. Crossing the xl breakpoint unmounts the
  // sheet outright, so unmount has to release it too.
  useEffect(() => releaseScroll, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence onExitComplete={releaseScroll}>
      {open && rec && snapshot ? (
        <motion.div
          key="farm-preview-sheet"
          className="fixed inset-0 z-[120] flex items-end justify-center xl:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <div className="absolute inset-0 bg-black/70" onClick={onClose} />
          <motion.div
            className="relative z-10 w-full max-w-[520px] px-2 pb-2 will-change-transform"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            onClick={(event) => event.stopPropagation()}
            style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <RecPreview
              rec={rec}
              snapshot={snapshot}
              gainUnit={gainUnit}
              feedback={feedback}
              onOpenDetail={onOpenDetail ?? onClose}
              onClose={onClose}
              // Keep the clipped, scrollable card on its own paint layer while
              // its parent translates. Without this, mobile compositors can
              // briefly drop only the card's inner tiles during the enter.
              className="modal-card-mobile-safe max-h-[86dvh] shadow-2xl ring-1 ring-white/10"
            />
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Landing picker (unchanged surface)                                  */
/* ------------------------------------------------------------------ */

// A prefetch is only worth it if the visitor is likely to click, so hovering
// waits out a short dwell: sweeping the mouse across the recent-players row
// must not fire one uncached build per chip crossed. Pointer-down skips the
// wait - by then the click is committed.
const PREFETCH_DWELL_MS = 140;

// Intent handlers for a picker button. Deliberately only for the two lists
// naming a player the visitor has an established relationship with (themselves,
// and someone they looked up before); putting this on every search result would
// fire a costly build per keystroke result.
//
// keyMode/view come from the current search params because picking a player
// preserves them (see navigateFarmHelper), so warming the defaults instead
// would prefetch a board the click never asks for.
function usePickIntent(keyMode: LiveFarmHelperKeyMode, view: LiveFarmHelperView, viewer: ReturnType<typeof useAuth>["viewer"]) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timerRef.current != null) clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  useEffect(() => cancel, []);

  return (subjectKey: string) => {
    const warm = () => prefetchFarmHelperSnapshot({ subjectKey, keyMode, view, limit: SNAPSHOT_LIMIT, owner: isOwnSubjectKey(subjectKey, viewer) });
    const warmAfterDwell = () => {
      cancel();
      timerRef.current = setTimeout(warm, PREFETCH_DWELL_MS);
    };
    return {
      onPointerEnter: warmAfterDwell,
      onPointerLeave: cancel,
      onFocus: warmAfterDwell,
      onBlur: cancel,
      onPointerDown: () => {
        cancel();
        warm();
      },
    };
  };
}

function PlayerPicker({ viewer, onPick, keyMode, view }: {
  viewer: ReturnType<typeof useAuth>["viewer"];
  onPick: (key: string) => void;
  keyMode: LiveFarmHelperKeyMode;
  view: LiveFarmHelperView;
}) {
  const shown = useShownNames();
  const { t } = useLingui();
  const [recents, setRecents] = useState<RecentPlayer[]>([]);
  const pickIntentProps = usePickIntent(keyMode, view, viewer);
  const viewerId = viewer?.id;

  useIsoLayoutEffect(() => {
    const list = readRecentPlayers(FARM_HELPER_RECENT_KEY);
    setRecents(viewerId ? list.filter((p) => p.userId !== viewerId) : list);
  }, [viewerId]);

  const removeRecent = (userId: number) => {
    removeRecentPlayer(FARM_HELPER_RECENT_KEY, userId);
    setRecents((prev) => prev.filter((p) => p.userId !== userId));
  };

  return (
    <div className="mx-auto grid min-h-[70vh] w-full max-w-5xl content-center gap-10 py-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-14">
      <div className="text-center lg:text-left">
        {viewer ? (
          <div>
            <div className="text-3xl font-black leading-tight text-osu-c1">
              <div><Trans>recommendations</Trans></div>
              <div className="mt-3 flex items-center justify-center gap-3 lg:justify-start">
                <span><Trans>for</Trans></span>
                <button
                  type="button"
                  onClick={() => onPick(String(viewer.id))}
                  {...pickIntentProps(String(viewer.id))}
                  aria-label={t`Find maps for ${shown(viewer.id, viewer.username)}`}
                  className="group inline-flex items-center gap-2.5 rounded-xl border border-osu-b3/30 bg-osu-b4 py-1.5 pl-2 pr-3 text-lg font-bold text-osu-c1 transition-colors duration-150 hover:border-osu-pink/60 hover:bg-osu-b3"
                >
                  <Avatar url={viewer.avatarUrl} userId={viewer.id} size={30} />
                  <UsernameText username={viewer.username} userId={viewer.id} className="max-w-44 truncate" />
                  {viewer.countryCode ? <CountryFlag code={viewer.countryCode} size="sm" decorative /> : null}
                  <ArrowRight className="h-4 w-4 shrink-0 text-osu-pink transition-transform group-hover:translate-x-0.5" />
                </button>
              </div>
            </div>

            <div className="mt-7 flex w-full items-center gap-3">
              <span className="h-px flex-1 bg-osu-b3/30" />
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-osu-f1">
                <Trans>or someone else</Trans>
              </span>
              <span className="h-px flex-1 bg-osu-b3/30" />
            </div>
          </div>
        ) : (
          <div className="text-3xl font-black leading-tight text-osu-c1">
            <div><Trans>recommendations</Trans></div>
            <div className="mt-3 flex items-center justify-center gap-3 lg:justify-start">
              <span><Trans>for</Trans></span>
              <SearchInput
                onSearch={searchPlayers}
                onSelect={(user) => onPick(user.username)}
                placeholder={t`username...`}
                className="w-full max-w-60 font-normal"
              />
            </div>
          </div>
        )}

        {viewer ? (
          <div className="mx-auto mt-4 w-full max-w-md lg:mx-0">
            <SearchInput onSearch={searchPlayers} onSelect={(user) => onPick(user.username)} placeholder={t`username...`} />
          </div>
        ) : null}

        {recents.length > 0 ? (
          <div className="mt-3">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-osu-f1"><Trans>recent</Trans></div>
            <div className="flex flex-wrap justify-center gap-1.5 lg:justify-start">
              {recents.map((player) => (
                <div
                  key={player.userId}
                  className="flex items-center rounded-lg border border-osu-b3/30 bg-osu-b4 pl-1.5 pr-1 transition-colors duration-150 hover:border-osu-pink/40 hover:bg-osu-b3"
                >
                  <button
                    type="button"
                    onClick={() => onPick(player.username)}
                    {...pickIntentProps(player.username)}
                    className="flex items-center gap-2 py-1.5 pr-1"
                  >
                    <Avatar url={player.avatarUrl} userId={player.userId} size={24} />
                    <UsernameText username={player.username} userId={player.userId} className="max-w-[120px] truncate text-[13px] font-medium text-osu-c1" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRecent(player.userId)}
                    aria-label={t`Remove ${shown(player.userId, player.username)} from recent`}
                    className="flex h-5 w-5 shrink-0 items-center justify-center text-osu-f1 transition-colors hover:text-osu-c1"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mx-auto mt-9 w-fit space-y-2 text-left lg:mx-0">
          <p className="mb-2.5 text-xs text-osu-f1">
            <Trans>based on what players near the same pp are farming:</Trans>
          </p>
          <PickerLegend
            icon={<Target className="h-3.5 w-3.5 shrink-0 text-osu-blue" />}
            label={t`missing`}
            body={t`popular nearby, you haven't played it`}
          />
          <PickerLegend
            icon={<TrendingUp className="h-3.5 w-3.5 shrink-0 text-osu-green-light" />}
            label={t`improve`}
            body={t`nearby players outscore you`}
          />
          <PickerLegend
            icon={<History className="h-3.5 w-3.5 shrink-0 text-osu-yellow" />}
            label={t`old pb`}
            body={t`an old score you could probably beat`}
          />
        </div>
      </div>

      <NeighborhoodGraph viewer={viewer} />
    </div>
  );
}

function PickerLegend({ icon, label, body }: { icon: ReactNode; label: string; body: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      {icon}
      <span className="w-16 shrink-0 font-bold uppercase tracking-wide text-osu-c1">{label}</span>
      <span className="text-osu-f1">{body}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function maxGain(recs: LiveFarmHelperRec[]): number {
  return recs.reduce((max, rec) => Math.max(max, rec.estimatedPpGain), 0);
}

function timestampMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

// The who-farms list must sample the same cohort that generated the row. On the
// merged Any view that is the row's own keymode cohort (decision 8); the total-pp
// fallback and concrete views keep the snapshot keyMode.
function farmersKeyMode(snapshot: LiveFarmHelperSnapshot | null, rec: LiveFarmHelperRec): LiveFarmHelperKeyMode {
  if (!snapshot) return "any";
  if (snapshot.keyMode !== "any" || snapshot.peerBand.mode === "total_pp_fallback") return snapshot.keyMode;
  if (rec.keys === 7) return "7k";
  if (rec.keys === 4) return "4k";
  return "any";
}

// Concrete-keymode snapshots measure gain in that keymode's variant pp, not
// overall profile pp (snapshot.gainBasis === "keymode"), so a 7K main reading
// the 4K tab knows what the numbers actually move. Older backends omit
// gainBasis and always send overall-pp gains, which keeps the plain "pp" label.
function gainUnitLabel(snapshot: LiveFarmHelperSnapshot | null | undefined): string {
  if (snapshot?.gainBasis !== "keymode") return "pp";
  if (snapshot.keyMode === "4k") return "4K pp";
  if (snapshot.keyMode === "7k") return "7K pp";
  return "pp";
}

// "+123pp" when the unit is plain pp, "+123 4K pp" for variant-pp gains.
function formatGainWithUnit(gain: number, gainUnit: string): string {
  return `+${formatPp(gain)}${gainUnit === "pp" ? "pp" : ` ${gainUnit}`}`;
}

function peerBandRange(band: { count: number; minPp: number; maxPp: number }): string | null {
  if (band.count <= 0 || band.minPp <= 0 || band.maxPp <= 0) return null;
  if (Math.round(band.minPp) === Math.round(band.maxPp)) return formatCompactPp(band.minPp);
  return `${formatCompactPp(band.minPp)}-${formatCompactPp(band.maxPp)}`;
}

function peerBandRangeLabel(snapshot: LiveFarmHelperSnapshot, i18n: I18nLike): string {
  // Merged Any view: show each keymode's own range (e.g. "4K 12.9k-15.6k · 7K
  // 13.9k-16.9k") so a hybrid sees both cohorts they are compared against.
  const perMode = snapshot.peerBands
    ? (["4k", "7k"] as const)
        .map((mode) => {
          const band = snapshot.peerBands?.[mode];
          const range = band ? peerBandRange(band) : null;
          return range ? `${mode === "7k" ? "7K" : "4K"} ${range}` : null;
        })
        .filter((part): part is string => part != null)
    : [];
  const range = perMode.length > 0 ? perMode.join(" · ") : peerBandRange(snapshot.peerBand);
  return range ? i18n._(msg`compared to ${range} pp`) : i18n._(msg`no pp range`);
}

/* The subject resolved to nobody the backend has ever loaded, which is not the
   same as a typo: the picker searches all of osu!, so a real account that has
   never been viewed here lands right here. The screen leads with the name that
   was searched and offers the one thing that fixes it. */
function UnknownSubjectNotice({ subject, onPick }: { subject: string; onPick: (key: string) => void }) {
  const { t } = useLingui();
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center py-10 text-center">
      <div className="text-[10px] font-bold uppercase tracking-wider text-osu-f1"><Trans>never loaded here</Trans></div>
      <h2 className="mt-2 max-w-full break-words text-3xl font-black leading-tight text-osu-c1">{subject}</h2>
      <p className="mt-3 max-w-sm text-sm leading-relaxed text-osu-f1">
        <Trans>
          Recommendations need a player's top 200, and this account has never been loaded here. Opening their
          profile once is enough.
        </Trans>
      </p>

      <Link
        to="/player/$username"
        params={{ username: subject }}
        className="group mt-7 inline-flex items-center gap-2 rounded-xl border border-osu-b3/30 bg-osu-b4 py-2 pl-4 pr-3 text-sm font-bold text-osu-c1 transition-colors duration-150 hover:border-osu-pink/60 hover:bg-osu-b3"
      >
        <Trans>open their profile</Trans>
        <ArrowRight className="h-4 w-4 shrink-0 text-osu-pink transition-transform group-hover:translate-x-0.5" />
      </Link>

      <div className="mt-4 w-full max-w-xs">
        <ChangeSubjectButton onPick={onPick} label={t`or pick someone else`} quiet />
      </div>
    </div>
  );
}

function ChangeSubjectButton({
  onPick,
  label,
  quiet = false,
}: {
  onPick: (key: string) => void;
  label?: string;
  quiet?: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  if (open) {
    return (
      <div ref={ref} className="w-full">
        <SearchInput onSearch={searchPlayers} onSelect={(user) => onPick(user.username)} placeholder={t`search a player...`} />
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className={
        quiet
          ? "w-full py-1 text-xs font-medium text-osu-f1 transition-colors hover:text-osu-c1"
          : "w-full rounded-lg bg-osu-b3/60 px-3 py-2 text-xs font-medium text-osu-l2 transition-colors hover:bg-osu-b3"
      }
    >
      {label ?? t`change player`}
    </button>
  );
}

// The key components (beatmapId, speedBucket, userKey) are exactly the detail
// page's URL params ($beatmapId, speed, user), so the reader can rebuild the
// same key from its URL alone.
function writeFarmMapContext(
  beatmapId: number,
  speedBucket: string,
  userKey: string,
  context: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `${FARM_MAP_CONTEXT_KEY_PREFIX}${beatmapId}:${speedBucket}:${userKey}`,
      JSON.stringify({ ...context, writtenAt: Date.now() }),
    );
  } catch {
    /* ignore storage errors */
  }
}

function buildFarmMapDetailContext(
  rec: LiveFarmHelperRec,
  userKey: string,
  userName: string,
  keyMode: LiveFarmHelperKeyMode,
  gainUnit: string,
): Record<string, unknown> {
  return {
    beatmapsetId: rec.beatmapsetId,
    title: rec.title,
    artist: rec.artist,
    creator: rec.creator,
    version: rec.version,
    cover: rec.cover,
    status: rec.status,
    stars: rec.stars,
    keys: rec.keys,
    bpm: rec.bpm,
    lengthSec: rec.lengthSec,
    mapUrl: rec.mapUrl,
    userKey,
    userName,
    keyMode,
    speed: rec.speedBucket,
    reason: rec.reason,
    clearRisk: rec.clearRisk === true ? true : undefined,
    gain: Math.round(rec.estimatedPpGain * 10) / 10,
    gainUnit,
    benchmark: Math.round(rec.benchmarkPp * 10) / 10,
    subjectPp: rec.subjectPp == null ? undefined : Math.round(rec.subjectPp * 10) / 10,
    subjectOtherLanePp: rec.subjectOtherLanePp == null ? undefined : Math.round(rec.subjectOtherLanePp * 10) / 10,
    subjectOtherLaneSpeed: rec.subjectOtherLaneSpeed ?? undefined,
    peerCount: rec.peerCount,
    peerSampleSize: rec.peerSampleSize,
    peerFraction: Math.round(rec.peerFraction * 1000) / 1000,
    median: Math.round(rec.peerPpMedian * 10) / 10,
    p75: Math.round(rec.peerPpP75 * 10) / 10,
    playedAt: rec.subjectPlayedAt ?? undefined,
  };
}

// Stash the rec context, then open the dedicated map detail page (which
// rehydrates the context for its farm verdict).
function useOpenFarmMapDetail() {
  const navigate = useNavigate();
  return (
    rec: LiveFarmHelperRec,
    snapshot: LiveFarmHelperSnapshot | null,
    keyMode: LiveFarmHelperKeyMode,
    gainUnit: string,
  ) => {
    if (!snapshot) return;
    const userKey = String(snapshot.userId);
    writeFarmMapContext(
      rec.beatmapId,
      rec.speedBucket,
      userKey,
      buildFarmMapDetailContext(rec, userKey, snapshot.username, keyMode, gainUnit),
    );
    void navigate({
      to: "/recommendations/map/$beatmapId",
      params: { beatmapId: String(rec.beatmapId) },
      search: {
        user: userKey,
        key: keyMode,
        speed: rec.speedBucket,
      },
    });
  };
}

function farmStatusLabel(rec: LiveFarmHelperRec, i18n: I18nLike): string {
  if (rec.reason === "owned") return i18n._(msg`cleared`);
  if (rec.reason === "practice") return i18n._(msg`next tier`);
  if (rec.reason === "new") return rec.status === "qualified" ? i18n._(msg`qualified`) : i18n._(msg`new`);
  if (rec.reason === "missing") return rec.peerFraction >= 0.45 ? i18n._(msg`common pick`) : i18n._(msg`missing`);
  if (rec.reason === "stale") return i18n._(msg`old pb`);
  if (rec.reason === "push") return i18n._(msg`skillboost`);
  if (rec.estimatedPpGain >= 70) return i18n._(msg`large gap`);
  return i18n._(msg`improve`);
}

// The player's pb on the map when it was set under different mods than the row
// is about. A row they have no score on is not the same as a map they never
// touched: peers farming a chart with HT put that row on the board even for
// someone holding a no-mod pb on it.
// On a keymode tab the server keeps unplayed maps below this gain on the
// board, last.
const MIN_VISIBLE_GAIN_PP = 1;

function gainSortValue(rec: LiveFarmHelperRec): number {
  return rec.estimatedPpGain >= MIN_VISIBLE_GAIN_PP ? rec.estimatedPpGain : 0;
}

function otherLaneBest(rec: LiveFarmHelperRec): { pp: number; label: string; speed: string } | null {
  if (rec.subjectPp != null || rec.subjectOtherLanePp == null) return null;
  const speed = rec.subjectOtherLaneSpeed ?? "normal";
  return { pp: rec.subjectOtherLanePp, label: speedBucketLabel(speed), speed };
}

// Mods in words for a sentence. "NM" is the internal bucket name, not something
// a player reads mid-sentence, so the no-mod case spells it out; the compact
// stat cells keep the short badge form.
function modsPhrase(speed: string, i18n: I18nLike): string {
  if (speed === "normal") return i18n._(msg`with no mods`);
  const mods = speedBucketLabel(speed);
  return i18n._(msg`with ${mods}`);
}

// What the "your best" stat can honestly show for a lane the board has no
// score of theirs on. The board only ever sees the player's top plays, so an
// absent map means "not in your top plays", never "never played": a HT pb
// worth more pp than a nomod one hides the nomod score from that window
// entirely.
function subjectBestLabel(rec: LiveFarmHelperRec, i18n: I18nLike): string {
  if (rec.subjectPp != null) return `${formatPp(rec.subjectPp)}pp`;
  const other = otherLaneBest(rec);
  if (other) return `${formatPp(other.pp)}pp ${other.label}`;
  return i18n._(msg`not in top plays`);
}

// One plain-language line explaining why this map is on the board. The
// improve/stale/push/owned templates all quote the player's own score, so they
// only run with a real one; a null subjectPp falls back to a sentence that
// neither invents a 0pp best nor claims they never played the map.
function whySentence(rec: LiveFarmHelperRec, i18n: I18nLike): string {
  const pct = Math.round(rec.peerFraction * 100);
  const median = formatPp(rec.peerPpMedian);
  const subjectPp = rec.subjectPp;
  if (rec.reason === "practice") {
    return i18n._(
      msg`${pct}% of the players around your pp farm this and hold ${median}pp on it, but its difficulty sits above what your plays have shown so far. Practice material, not farm yet.`,
    );
  }
  if (rec.reason === "new") {
    const age = formatAge(rec.newMap?.rankedAt ?? null, i18n);
    const acc = formatAccPct(rec.newMap?.predictedAccuracy ?? 0);
    const target = formatPp(rec.benchmarkPp);
    const mods = modsPhrase(rec.speedBucket, i18n);
    return rec.status === "qualified"
      ? i18n._(msg`Qualified ${age} ago, it gives pp once it is ranked. Players at your pp hold ${acc}% on charts this hard ${mods}, which is ${target}pp here.`)
      : i18n._(msg`Ranked ${age} ago. Players at your pp hold ${acc}% on charts this hard ${mods}, which is ${target}pp here.`);
  }
  if (subjectPp == null) {
    const other = otherLaneBest(rec);
    if (other) {
      const otherPp = formatPp(other.pp);
      const otherMods = modsPhrase(other.speed, i18n);
      // The row's own mods are already on the badge next to the title, so they
      // are only worth naming here when they are what makes this row different
      // from the score the player has.
      if (rec.speedBucket === "normal") {
        return i18n._(
          msg`${pct}% of the players around your pp farm this and average ${median}pp. Your best on the map is ${otherPp}pp ${otherMods}.`,
        );
      }
      const rowMods = modsPhrase(rec.speedBucket, i18n);
      return i18n._(
        msg`${pct}% of the players around your pp farm this ${rowMods} and average ${median}pp. Your best on the map is ${otherPp}pp ${otherMods}.`,
      );
    }
    return i18n._(
      msg`${pct}% of the players around your pp farm this and it is not in your top plays. They average ${median}pp on it.`,
    );
  }
  const yourPp = formatPp(subjectPp);
  if (rec.reason === "stale") {
    const age = formatAge(rec.subjectPlayedAt, i18n);
    const p75 = formatPp(rec.peerPpP75);
    return i18n._(msg`Your ${yourPp}pp score is ${age} old. The top quarter of players near you sits at ${p75}pp.`);
  }
  if (rec.reason === "push") {
    const target = formatPp(rec.benchmarkPp);
    const misses = rec.subjectMissCount;
    // The real ask, in the numbers the pp math runs on: misses to cut, or the
    // 320-weighted acc to raise. "Cleaner acc" told a 99.8% FC nothing. The miss
    // framing only fires for a handful of misses; "cut those 119 misses"
    // reads as "FC it", which nobody is being asked to do - the target is a
    // small accuracy step, and past a few misses the rate framing says that.
    if (misses != null && misses > 0 && misses <= 5) {
      return i18n._(
        msg`You already beat the typical score here with ${yourPp}pp, but that run had ${plural(misses, { one: "# miss", other: "# misses" })}. Cutting them out is worth about ${target}pp.`,
      );
    }
    if (rec.subjectAccuracy != null && rec.pushTargetAccuracy != null) {
      const from = formatAccPct(rec.subjectAccuracy);
      const to = formatAccPct(rec.pushTargetAccuracy);
      if (misses === 0) {
        return i18n._(
          msg`You already beat the typical score here with a miss-free ${yourPp}pp. Raising your 320-weighted acc from ${from}% to ${to}% is worth about ${target}pp.`,
        );
      }
      return i18n._(
        msg`You already beat the typical score here with ${yourPp}pp. Raising your 320-weighted acc from ${from}% to ${to}% is worth about ${target}pp.`,
      );
    }
    return i18n._(msg`You already beat the typical score here with ${yourPp}pp. A cleaner acc run is worth about ${target}pp.`);
  }
  if (rec.reason === "owned") {
    return i18n._(
      msg`${pct}% of the players around your pp farm this. You already have ${yourPp}pp here against their ${median}pp median.`,
    );
  }
  return i18n._(msg`You sit at ${yourPp}pp while players near you average ${median}pp, so there is headroom on a rerun.`);
}

/* ------------------------------------------------------------------ */
/* Loading / empty states                                              */
/* ------------------------------------------------------------------ */

// `subject` is whatever the click already told us about the player (their own
// account, or a recent pick). Painting it straight away means the board is the
// only thing waiting on the request, not the whole surface.
function LoadingState({ subject, view }: { subject?: KnownSubject | null; view: LiveFarmHelperView }) {
  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-osu-b3/25 bg-osu-b4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-4 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {subject ? (
              <Avatar url={subject.avatarUrl} userId={subject.userId} size={48} />
            ) : (
              <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              {subject ? (
                <div className="truncate text-base font-bold leading-none text-osu-c1"><UsernameText username={subject.username} userId={subject.userId} /></div>
              ) : (
                <Skeleton className="h-4 w-40 max-w-full" />
              )}
              {view === "skills" ? null : <Skeleton className="h-2.5 w-56 max-w-full" />}
            </div>
          </div>
          <div className="shrink-0 space-y-2 sm:border-l sm:border-osu-b3/25 sm:pl-5">
            <Skeleton className="h-2.5 w-20" />
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-2.5 w-40" />
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-osu-b3/20 bg-osu-b5/40 px-3 py-2 sm:px-4">
          <Skeleton className="h-7 w-20 rounded-lg" />
          <Skeleton className="h-7 w-20 rounded-lg" />
          <Skeleton className="h-7 w-16 rounded-lg" />
          <Skeleton className="ml-auto h-6 w-28 rounded-lg" />
        </div>
      </div>

      {view === "skills" ? (
        <div className="mt-4">
          <SkillBoardSkeleton />
        </div>
      ) : (
      <div className="mt-4">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-osu-b3/20 px-3 py-2">
            <Skeleton className="h-7 w-24 rounded-lg" />
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="ml-auto h-7 w-[200px] rounded-lg" />
            <Skeleton className="h-7 w-24 rounded-lg" />
          </div>
          <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
            <div className="divide-y divide-osu-b3/15">
              {Array.from({ length: 8 }).map((_, i) => (
                <RecRowSkeleton key={i} index={i} />
              ))}
            </div>
          </div>
        </div>
      </div>
      )}
    </>
  );
}

function BoardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4/60">
      <div className="divide-y divide-osu-b3/15">
        {Array.from({ length: 10 }).map((_, i) => (
          <RecRowSkeleton key={i} index={i} />
        ))}
      </div>
    </div>
  );
}

function RecRowSkeleton({ index }: { index: number }) {
  const accents = ["bg-osu-blue", "bg-osu-green-light", "bg-osu-yellow"];
  const widths = ["78%", "62%", "50%", "43%", "36%", "30%", "25%", "20%", "16%", "12%"];
  return (
    <div className="relative bg-osu-b4/40">
      <span
        className={`absolute inset-y-0 right-0 opacity-[0.08] ${accents[index % accents.length]}`}
        style={{ width: widths[index % widths.length] }}
      />
      <span
        className={`absolute inset-y-0 left-0 w-[3px] opacity-40 ${accents[index % accents.length]}`}
      />
      <div className="relative flex items-center gap-3 py-2 pl-3 pr-3 sm:pl-4">
        <Skeleton className="h-3 w-4 shrink-0" />
        <Skeleton className="h-9 w-14 shrink-0 rounded sm:h-10 sm:w-16" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-3.5 w-[300px] max-w-[70%]" />
          <Skeleton className="h-2.5 w-[220px] max-w-[55%]" />
        </div>
        <Skeleton className="hidden h-4 w-[86px] shrink-0 md:block" />
        <Skeleton className="h-5 w-[74px] shrink-0 sm:w-[88px]" />
      </div>
    </div>
  );
}

function EmptyNotice({
  eyebrow,
  title,
  body,
  action,
}: {
  eyebrow: string;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-osu-f1">{eyebrow}</div>
      <h2 className="mt-1 text-lg font-bold text-osu-c1">{title}</h2>
      <p className="mt-2 text-sm text-osu-f1">{body}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

function ModList({ mods, size = 0.58, className = "" }: { mods: string[]; size?: number; className?: string }) {
  if (mods.length === 0) return null;
  return (
    <div className={`flex shrink-0 items-center justify-end gap-0.5 overflow-hidden ${className}`}>
      {mods.map((mod) => (
        <ModBadge key={mod} mod={mod} size={size} />
      ))}
    </div>
  );
}

function comparisonBar(rec: LiveFarmHelperRec, i18n: I18nLike): { left: string; right: string; pct: number } {
  // New maps have no peer scores yet: the share of players at this pp who hold
  // a play as hard, and the accuracy the target needs.
  if (rec.reason === "new") {
    const pct = Math.round((rec.newMap?.cohortShare ?? 0) * 100);
    const acc = formatAccPct(rec.newMap?.predictedAccuracy ?? 0);
    return {
      left: i18n._(msg`${pct}% of players at your pp have a play this hard`),
      right: i18n._(msg`${acc}% acc`),
      pct: clampPct(pct),
    };
  }
  // Missing rows, and any row without a recorded score, compare peers only:
  // there is no real subject score to anchor the other templates on, and a
  // fake "your 0pp" would be worse than the popularity framing.
  if (rec.reason === "missing" || rec.subjectPp == null) {
    const pct = Math.round(rec.peerFraction * 100);
    const median = formatPp(rec.peerPpMedian);
    return {
      left: i18n._(msg`${pct}% of players near you farm this`),
      right: i18n._(msg`median ${median}pp`),
      pct: clampPct(pct),
    };
  }
  const subjectPp = rec.subjectPp;
  const yourPp = formatPp(subjectPp);
  if (rec.reason === "push") {
    // Self-improvement target: the peer median sits at or below the player's
    // own score, so compare against the accuracy-rescaled benchmark instead.
    const pushTarget = rec.benchmarkPp;
    const target = formatPp(pushTarget);
    return {
      left: i18n._(msg`your ${yourPp}pp`),
      right: i18n._(msg`skillboost ${target}pp`),
      pct: pushTarget > 0 ? clampPct(Math.round((subjectPp / pushTarget) * 100)) : 4,
    };
  }
  const targetPp = rec.reason === "stale" ? rec.peerPpP75 : rec.peerPpMedian;
  const target = formatPp(targetPp);
  const pct = targetPp > 0 ? clampPct(Math.round((subjectPp / targetPp) * 100)) : 4;
  if (rec.reason === "stale") {
    const age = formatAge(rec.subjectPlayedAt, i18n);
    return {
      left: i18n._(msg`your ${yourPp}pp · ${age} old`),
      right: i18n._(msg`top 25% ${target}pp`),
      pct,
    };
  }
  return {
    left: i18n._(msg`your ${yourPp}pp`),
    right: i18n._(msg`median ${target}pp`),
    pct,
  };
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 4;
  return Math.max(4, Math.min(100, value));
}

function countReasons(recs: LiveFarmHelperRec[]): Record<ReasonFilter, number> {
  const counts: Record<ReasonFilter, number> = { all: recs.length, missing: 0, improve: 0, stale: 0, push: 0 };
  // "owned" only appears in the popular view, where the reason filter is
  // hidden; "practice" and "new" rows never enter `recs` at all.
  for (const rec of recs) {
    if (rec.reason !== "owned" && rec.reason !== "practice" && rec.reason !== "new") counts[rec.reason] += 1;
  }
  return counts;
}

// A gain under 1pp rounds to "+0" or "+1", neither of which is true.
function formatRecGain(gain: number): string {
  return gain < MIN_VISIBLE_GAIN_PP ? "<1" : `+${formatPp(gain)}`;
}

function formatPp(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

// 320-weighted accuracy as a percentage with enough precision to show the
// push delta (99.65 vs 99.9).
function formatAccPct(value: number): string {
  return (value * 100).toFixed(2);
}

function formatCompactPp(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10_000 ? 1 : 2).replace(/\.0+$/, "")}k`;
  return formatPp(value);
}

function formatLength(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatAge(iso: string | null, i18n: I18nLike): string {
  if (!iso) return i18n._(msg`a while`);
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return i18n._(msg`a while`);
  const months = Math.floor(ms / (30 * 86_400_000));
  if (months >= 12) {
    const years = Math.floor(months / 12);
    return i18n._(msg`${years}y`);
  }
  if (months >= 1) return i18n._(msg`${months}mo`);
  const days = Math.max(1, Math.floor(ms / 86_400_000));
  return i18n._(msg`${days}d`);
}
