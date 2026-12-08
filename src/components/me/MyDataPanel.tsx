import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShownNames } from "../ui/UsernameText";
import { Link, useLocation } from "@tanstack/react-router";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Search, X } from "lucide-react";

import { PageHeader } from "../layout/PageHeader";
import { Avatar } from "../ui/Avatar";
import { CountryFlag } from "../ui/CountryFlag";
import { OsuLogo } from "../ui/OsuLogo";
import { useAuth } from "../../lib/auth-context";
import {
  fetchMyDataFeed,
  fetchMyDataInsights,
  fetchMyDataSkills,
  fetchMyDataSummary,
  fetchMyDataTopPlays,
  MY_DATA_PAGE_SIZE,
  removeMyTrackedScores,
  type MyDataArchiveFilter,
  type MyDataInsights,
  type MyDataModFilter,
  type MyDataSkillBreakdown,
  type MyDataSummary,
  type MyDataPage,
  type MyDataTopPlay,
  type MyDataTopPlaysParams,
  type MyDataTopPlaySort,
  type MyDataTrackedFeedParams,
  type MyDataTrackedPlay,
  type MyDataTrackedSort,
} from "../../lib/my-data";
import { fetchLiveSupporterProfileLook, loadLiveMapSearchEntry, openLiveEventSource, peekLiveMapSearchEntry, prefetchLiveMapSearchEntry, type LiveMapSearchEntry, peekLiveSupporterCustomTheme, peekLiveSupporterFrame, peekLiveSupporterNameFont, peekLiveSupporterNameStyle, peekLiveSupporterProfileTheme } from "../../lib/live-backend";
import { frameOverhangMargins, SupporterAvatarFrame } from "../player/SupporterAvatarFrame";
import { SupporterStyledName } from "../supporter/SupporterNameStyle";
import { framedAvatarStyle, type SupporterAvatarFrameId } from "../../lib/supporter-avatar-frames";
import type { SupporterNameStyleId } from "../../lib/supporter-name-styles";
import type { SupporterNameFontId } from "../../lib/supporter-name-fonts";
import { profileThemeStyle, type SupporterProfileThemeId } from "../../lib/supporter-profile-themes";
import { customThemeStyle, type CustomTheme } from "../../lib/custom-themes";
import { ProfileThemeBackdrop } from "../supporter/ProfileThemeBackdrop";
import { MapDetailModal, type MapDetailPlayContext } from "../maps/MapDetailModal";
import { rateModFor } from "../player/SkillPlaysModal";
import { SkillBreakdownBody } from "../player/SkillBreakdown";
import { DanEvidenceModal } from "../player/DanEvidenceModal";
import { SkillPlaysExplorer } from "../player/SkillPlaysExplorer";
import { useNoDans } from "../../store";
import { qualifyingSkillModes, skillRatingAccent } from "../../lib/skill-axes";
import { getDisplayedAccuracy, getDisplayedRank, getManiaKeyModCount, getModDisplayList, getScoreTimestamp } from "../../lib/score";
import { MeScoreRow, type MyDataScoreRow } from "./MeScoreRow";
import {
  compact,
  formatDay,
  InsightCard,
  JudgementCard,
  KEY_LABEL,
  PlayDietCard,
  SessionShapeCard,
} from "./MyStatsInsights";
import { ModBadge } from "../ui/ModBadge";
import { RosterOptInCard } from "./RosterOptInCard";
import { RemovalPill, RemovePlaysSheet, type RemovePlaysSheetKind } from "./RemovePlaysSheet";
import { removeSelfFromRoster } from "../../lib/roster-self-track";
import { cancelSelfDeletion, requestSelfDeletion, type SelfDeletionStatus } from "../../lib/self-deletion";
import { formatDate } from "../../lib/format";
import { useLocale } from "../../lib/locale-context";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";

const DAY_NAMES: MessageDescriptor[] = [
  msg`Sundays`,
  msg`Mondays`,
  msg`Tuesdays`,
  msg`Wednesdays`,
  msg`Thursdays`,
  msg`Fridays`,
  msg`Saturdays`,
];
type FeedTabId = "tracked" | "top";


const MOD_FILTER_OPTIONS: Array<{ value: MyDataModFilter; label: MessageDescriptor }> = [
  { value: "all", label: msg`All mods` },
  { value: "nomod", label: msg`No mods` },
  { value: "modded", label: msg`Modded` },
];

const ARCHIVE_FILTER_OPTIONS: Array<{ value: MyDataArchiveFilter; label: MessageDescriptor }> = [
  { value: "all", label: msg`All rows` },
  { value: "current", label: msg`Current` },
  { value: "archived", label: msg`Archived` },
];

const TRACKED_SORT_OPTIONS: Array<{ value: MyDataTrackedSort; label: MessageDescriptor }> = [
  { value: "recent_desc", label: msg`Newest` },
  { value: "recent_asc", label: msg`Oldest` },
  { value: "pp_desc", label: msg`PP` },
  { value: "accuracy_desc", label: msg`Accuracy` },
  { value: "stars_desc", label: msg`Stars` },
];

const TOP_SORT_OPTIONS: Array<{ value: MyDataTopPlaySort; label: MessageDescriptor }> = [
  { value: "pp_desc", label: msg`PP` },
  { value: "pp_asc", label: msg`Low PP` },
  { value: "recent_desc", label: msg`Newest` },
  { value: "recent_asc", label: msg`Oldest` },
  { value: "gain_desc", label: msg`PP gain` },
  { value: "accuracy_desc", label: msg`Accuracy` },
];

/* A supporter's profile theme plays behind the page as it does on their
   profile, through a see-through body band (the panels stay opaque). */
function PageShell({ profileTheme = null, customTheme = null, children }: { profileTheme?: SupporterProfileThemeId | null; customTheme?: CustomTheme | null; children: React.ReactNode }) {
  const { t } = useLingui();
  const themed = profileTheme ?? customTheme;
  return (
    <div className={`${themed ? "relative overflow-clip" : ""} flex min-h-screen flex-col`} style={customTheme && !profileTheme ? customThemeStyle(customTheme) : profileThemeStyle(profileTheme)}>
      {themed && (
        <div aria-hidden className="pointer-events-none sticky top-0 h-0">
          <ProfileThemeBackdrop theme={themed} scroll className="absolute inset-x-0 top-0 h-screen" />
        </div>
      )}
      {/* positioned, or the backdrop above paints over the header */}
      <div className={themed ? "relative" : undefined}>
        <PageHeader iconSrc="/images/icons/profile.svg" title={t`my stats`} />
      </div>
      <div className={`${themed ? "relative bg-osu-b5/[0.78]" : "bg-osu-b5"} min-h-[80vh] flex-1`}>
        <div className="mx-auto max-w-[1080px] px-3 py-5 sm:px-5 sm:py-7 space-y-5">{children}</div>
      </div>
    </div>
  );
}

function HighlightStat({ label, value, sub, accent, tallSub }: { label: string; value: string; sub?: string; accent: string; tallSub?: boolean }) {
  return (
    <div className="min-w-0 px-3 py-2.5 sm:px-4">
      <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-osu-l3">{label}</div>
      <div className="mt-0.5 truncate text-[15px] font-bold leading-tight tabular-nums sm:text-[18px]" style={{ color: accent }} title={value}>{value || "\u00a0"}</div>
      {/* Two lines, not one truncated one: a map name is the whole point of
          the tile it sits under and never fits on a quarter-width line. */}
      {sub || tallSub ? <div className={`mt-1 line-clamp-2 text-[11px] leading-tight text-osu-f1${tallSub ? " min-h-[2lh]" : ""}`} title={sub}>{sub}</div> : null}
    </div>
  );
}

function formatDayRange(range: { startDay: string; endDay: string } | null | undefined): string | undefined {
  if (!range) return undefined;
  const start = formatDay(range.startDay);
  const end = formatDay(range.endDay);
  return start === end ? start : `${start} - ${end}`;
}

function formatHour(h: number): string {
  const period = h < 12 ? "am" : "pm";
  const base = h % 12 === 0 ? 12 : h % 12;
  return `${base}${period}`;
}

function normalizedQuery(value: string): string | undefined {
  const query = value.trim().toLowerCase();
  return query ? query : undefined;
}

function feedFilterKey(filters: MyDataTrackedFeedParams | MyDataTopPlaysParams): string {
  return [
    filters.query ?? "",
    filters.key ?? "all",
    filters.mods ?? "all",
    "archive" in filters ? filters.archive ?? "all" : "all",
    filters.sort ?? "",
  ].join("|");
}

function scoreHasMods(score: MyDataTrackedPlay): boolean {
  return (score.mods ?? []).length > 0;
}

function scoreMatchesTrackedFilters(score: MyDataTrackedPlay, filters: MyDataTrackedFeedParams): boolean {
  if (filters.archive === "archived" && !score.archived) return false;
  if (filters.archive === "current" && score.archived) return false;
  if (filters.key && filters.key !== "all" && (getManiaKeyModCount(score.mods) ?? Math.round(score.beatmap?.cs ?? 0)) !== Number(filters.key)) return false;
  if (filters.mods === "nomod" && scoreHasMods(score)) return false;
  if (filters.mods === "modded" && !scoreHasMods(score)) return false;
  const query = normalizedQuery(filters.query ?? "");
  if (!query) return true;
  const haystack = [
    score.beatmapset?.title,
    score.beatmapset?.artist,
    score.beatmap?.version,
    score.beatmap?.id,
    score.beatmapset?.id,
  ].filter((part) => part != null).join(" ").toLowerCase();
  return haystack.includes(query);
}

export function MyDataPanel() {
  const nameOf = useShownNames();
  const { t } = useLingui();
  const auth = useAuth();
  const location = useLocation();
  const viewer = auth.viewer;
  const noDans = useNoDans();
  // Keep the feed tab and its pagination intact while exploring skill plays.
  const [skillPlaysView, setSkillPlaysView] = useState<"msd" | "dan" | "unrated" | null>(null);

  /* The viewer's supporter frame, name style and name font, as their profile wears them. */
  const [look, setLook] = useState<{ frame: SupporterAvatarFrameId | null; nameStyle: SupporterNameStyleId | null; nameFont: SupporterNameFontId | null; profileTheme: SupporterProfileThemeId | null; customTheme: CustomTheme | null } | null>(null);
  const viewerId = viewer?.id ?? 0;
  useEffect(() => {
    if (!viewerId) return;
    let alive = true;
    const known = peekLiveSupporterFrame(viewerId);
    if (known !== undefined) setLook({ frame: known, nameStyle: peekLiveSupporterNameStyle(viewerId) ?? null, nameFont: peekLiveSupporterNameFont(viewerId) ?? null, profileTheme: peekLiveSupporterProfileTheme(viewerId) ?? null, customTheme: peekLiveSupporterCustomTheme(viewerId) ?? null });
    void fetchLiveSupporterProfileLook(viewerId).then((value) => {
      if (alive) setLook({ frame: value.frame, nameStyle: value.nameStyle, nameFont: value.nameFont, profileTheme: value.profileTheme, customTheme: value.customTheme });
    });
    return () => {
      alive = false;
    };
  }, [viewerId]);

  const [summary, setSummary] = useState<MyDataSummary | null>(null);
  const [feed, setFeed] = useState<MyDataTrackedPlay[]>([]);
  const [topPlays, setTopPlays] = useState<MyDataTopPlay[]>([]);
  const [feedTab, setFeedTab] = useState<FeedTabId>("tracked");
  const feedTabRef = useRef(feedTab);
  feedTabRef.current = feedTab;
  const [feedQuery, setFeedQuery] = useState("");
  const [debouncedFeedQuery, setDebouncedFeedQuery] = useState("");
  const [keyFilter, setKeyFilter] = useState("all");
  const [modFilter, setModFilter] = useState<MyDataModFilter>("all");
  const [archiveFilter, setArchiveFilter] = useState<MyDataArchiveFilter>("all");
  const [trackedSort, setTrackedSort] = useState<MyDataTrackedSort>("recent_desc");
  const [topSort, setTopSort] = useState<MyDataTopPlaySort>("pp_desc");
  const [trackedPageIndex, setTrackedPageIndex] = useState(0);
  const [topPageIndex, setTopPageIndex] = useState(0);
  const [trackedTotal, setTrackedTotal] = useState(0);
  const [topTotal, setTopTotal] = useState(0);
  const [trackedLimit, setTrackedLimit] = useState(MY_DATA_PAGE_SIZE);
  const [topLimit, setTopLimit] = useState(MY_DATA_PAGE_SIZE);
  const [pageLoading, setPageLoading] = useState<"tracked" | "top" | null>(null);
  const [skills, setSkills] = useState<MyDataSkillBreakdown | null>(null);
  const [insights, setInsights] = useState<MyDataInsights | null>(null);
  const [selectedDan, setSelectedDan] = useState<{ side: "rc" | "ln"; keyCount: number } | null>(null);
  const [sidebarRef, sidebarTop] = useStickySidebarTop();
  const [mapDetail, setMapDetail] = useState<{ entry: LiveMapSearchEntry; play: MapDetailPlayContext | null } | null>(null);
  // Tracked and top rows open their play on the map's card. A hovered row
  // answers from memory; a chart the catalog does not have opens its osu!
  // page instead.
  const mapOpenProps = (score: MyDataScoreRow, source: "top" | "tracked") => {
    const beatmapId = score.beatmap?.id;
    // An app-sent play on a chart osu! does not have carries no official map.
    if (!beatmapId || beatmapId < 0) return {};
    const openOsuPage = () => window.open(score.beatmap?.url ?? `https://osu.ppy.sh/beatmaps/${beatmapId}`, "_blank", "noopener");
    const open = (entry: LiveMapSearchEntry) => setMapDetail({ entry, play: scorePlayContext(score, beatmapId, username, source) });
    return {
      onPrefetch: () => prefetchLiveMapSearchEntry(beatmapId),
      onOpen: () => {
        const cached = peekLiveMapSearchEntry(beatmapId);
        if (cached) return open(cached);
        if (cached === null) return openOsuPage();
        loadLiveMapSearchEntry(beatmapId).then((entry) => (entry ? open(entry) : openOsuPage()), openOsuPage);
      },
    };
  };
  const [loading, setLoading] = useState(true);
  // What is still on its way after the header has painted.
  const [pending, setPending] = useState({ tracked: true, top: true, skills: true, insights: true });
  const loadRunRef = useRef(0);
  const trackedRequestRef = useRef(0);
  const topRequestRef = useRef(0);
  const newKeysRef = useRef<Set<string>>(new Set());
  const filterFetchReadyRef = useRef(false);
  const trackedFiltersRef = useRef<MyDataTrackedFeedParams>({ key: "all", mods: "all", archive: "all", sort: "recent_desc" });
  // Plays picked for removal, kept across pages so the sheet can show them.
  const [selectedPlays, setSelectedPlays] = useState<Map<string, MyDataTrackedPlay>>(() => new Map());
  const [removalSheet, setRemovalSheet] = useState<RemovePlaysSheetKind | null>(null);
  const [removalBusy, setRemovalBusy] = useState(false);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const locale = useLocale();

  const applyTrackedPage = useCallback((page: MyDataPage<MyDataTrackedPlay>) => {
    setFeed(page.items);
    setTrackedTotal(page.total);
    setTrackedLimit(page.limit);
    setTrackedPageIndex(Math.floor(page.offset / Math.max(1, page.limit)));
  }, []);

  const applyTopPage = useCallback((page: MyDataPage<MyDataTopPlay>) => {
    setTopPlays(page.items);
    setTopTotal(page.total);
    setTopLimit(page.limit);
    setTopPageIndex(Math.floor(page.offset / Math.max(1, page.limit)));
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedFeedQuery(feedQuery.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [feedQuery]);

  useEffect(() => {
    filterFetchReadyRef.current = false;
  }, [viewer?.id]);

  const keyFilterOptions = useMemo(() => {
    const keys = new Set<number>([4, 7]);
    for (const stat of summary?.keyStats ?? []) keys.add(stat.keyCount);
    return [
      { value: "all", label: t`All keys` },
      ...[...keys].sort((a, b) => a - b).map((key) => ({ value: String(key), label: KEY_LABEL[key] ?? `${key}K` })),
    ];
  }, [summary?.keyStats]);

  const trackedFilters = useMemo<MyDataTrackedFeedParams>(() => ({
    query: debouncedFeedQuery || undefined,
    key: keyFilter,
    mods: modFilter,
    archive: archiveFilter,
    sort: trackedSort,
  }), [archiveFilter, debouncedFeedQuery, keyFilter, modFilter, trackedSort]);

  const topFilters = useMemo<MyDataTopPlaysParams>(() => ({
    query: debouncedFeedQuery || undefined,
    key: keyFilter,
    mods: modFilter,
    sort: topSort,
  }), [debouncedFeedQuery, keyFilter, modFilter, topSort]);

  const trackedFiltersKey = useMemo(() => feedFilterKey(trackedFilters), [trackedFilters]);
  const topFiltersKey = useMemo(() => feedFilterKey(topFilters), [topFilters]);
  const activeFiltersKey = feedTab === "tracked" ? trackedFiltersKey : topFiltersKey;
  const hasActiveFeedControls = feedTab === "tracked"
    ? !!debouncedFeedQuery || keyFilter !== "all" || modFilter !== "all" || archiveFilter !== "all" || trackedSort !== "recent_desc"
    : !!debouncedFeedQuery || keyFilter !== "all" || modFilter !== "all" || topSort !== "pp_desc";

  useEffect(() => {
    trackedFiltersRef.current = trackedFilters;
  }, [trackedFilters]);

  const load = useCallback(async (options?: { quiet?: boolean }) => {
    const run = ++loadRunRef.current;
    const current = () => loadRunRef.current === run;
    const emptyTracked = { items: [], total: 0, limit: MY_DATA_PAGE_SIZE, offset: 0 } satisfies MyDataPage<MyDataTrackedPlay>;
    const emptyTop = { items: [], total: 0, limit: MY_DATA_PAGE_SIZE, offset: 0 } satisfies MyDataPage<MyDataTopPlay>;
    if (!options?.quiet) {
      setLoading(true);
      setPending({ tracked: true, top: true, skills: true, insights: true });
    }
    // The header paints from the summary alone. The feed, the top plays and
    // the skill rating follow, each as it lands.
    const next = await fetchMyDataSummary().catch(() => null);
    if (!current()) return;
    setSummary(next);
    // The effect that refetches on a filter change also runs when `loading`
    // flips, and that one run is not a filter change.
    if (!options?.quiet) filterFetchReadyRef.current = false;
    setLoading(false);
    if (!next?.tracked) {
      trackedRequestRef.current += 1;
      topRequestRef.current += 1;
      applyTrackedPage(emptyTracked);
      applyTopPage(emptyTop);
      setSkills(null);
      setInsights(null);
      setFeedTab("tracked");
      setPending({ tracked: false, top: false, skills: false, insights: false });
      return;
    }
    const trackedRequest = ++trackedRequestRef.current;
    const topRequest = ++topRequestRef.current;
    const trackedPage = fetchMyDataFeed({ data: { pageIndex: 0 } }).catch(() => emptyTracked).then((page) => {
      // A filter or page change made since then has its own answer coming.
      if (!current() || trackedRequestRef.current !== trackedRequest) return null;
      applyTrackedPage(page);
      setPending((state) => ({ ...state, tracked: false }));
      return page;
    });
    const topPage = fetchMyDataTopPlays({ data: { pageIndex: 0 } }).catch(() => emptyTop).then((page) => {
      if (!current() || topRequestRef.current !== topRequest) return null;
      applyTopPage(page);
      setPending((state) => ({ ...state, top: false }));
      return page;
    });
    void fetchMyDataSkills().catch(() => null).then((value) => {
      if (!current()) return;
      setSkills(value);
      setPending((state) => ({ ...state, skills: false }));
    });
    const [tracked, top] = await Promise.all([trackedPage, topPage]);
    if (!current()) return;
    // Default to the tab that actually has something to show.
    if (tracked && top && tracked.total === 0 && top.total > 0 && feedTabRef.current !== "top") {
      // The page for that tab is already here; the tab change is not a reason to fetch it again.
      filterFetchReadyRef.current = false;
      setFeedTab("top");
    }
    // Insights go last: they scan the player's whole ref history, and the
    // plays shouldn't wait behind that.
    void fetchMyDataInsights().catch(() => null).then((value) => {
      if (!current()) return;
      setInsights(value);
      setPending((state) => ({ ...state, insights: false }));
    });
  }, [applyTopPage, applyTrackedPage]);

  const loadTrackedPage = useCallback(async (pageIndex: number) => {
    const request = ++trackedRequestRef.current;
    setPageLoading("tracked");
    try {
      const page = await fetchMyDataFeed({ data: { pageIndex, ...trackedFilters } });
      if (trackedRequestRef.current !== request) return;
      applyTrackedPage(page);
      setPending((state) => (state.tracked ? { ...state, tracked: false } : state));
    } finally {
      if (trackedRequestRef.current === request) setPageLoading(null);
    }
  }, [applyTrackedPage, trackedFilters]);

  const loadTopPage = useCallback(async (pageIndex: number) => {
    const request = ++topRequestRef.current;
    setPageLoading("top");
    try {
      const page = await fetchMyDataTopPlays({ data: { pageIndex, ...topFilters } });
      if (topRequestRef.current !== request) return;
      applyTopPage(page);
      setPending((state) => (state.top ? { ...state, top: false } : state));
    } finally {
      if (topRequestRef.current === request) setPageLoading(null);
    }
  }, [applyTopPage, topFilters]);

  useEffect(() => {
    if (!viewer) {
      setLoading(false);
      return;
    }
    void load();
  }, [viewer, load]);

  useEffect(() => {
    setSelectedPlays(new Map());
    setRemovalSheet(null);
  }, [viewer?.id]);

  const toggleSelectedPlay = useCallback((identity: string, play: MyDataTrackedPlay) => {
    setRemovalError(null);
    setSelectedPlays((current) => {
      const next = new Map(current);
      if (next.has(identity)) next.delete(identity);
      else next.set(identity, play);
      return next;
    });
  }, []);

  const openRemovalSheet = useCallback((kind: RemovePlaysSheetKind) => {
    setRemovalError(null);
    setRemovalSheet(kind);
  }, []);

  const finishRemoval = useCallback(async () => {
    setSelectedPlays(new Map());
    setRemovalSheet(null);
    await load({ quiet: true });
  }, [load]);

  const runRemoval = useCallback(async (all: boolean) => {
    setRemovalBusy(true);
    setRemovalError(null);
    const result = await removeMyTrackedScores({ data: all ? { all: true } : { scoreIdentities: [...selectedPlays.keys()] } })
      .catch(() => ({ ok: false, removed: 0 }));
    setRemovalBusy(false);
    if (!result.ok) {
      setRemovalError(t`Couldn't remove those plays right now. Try again in a moment.`);
      return;
    }
    await finishRemoval();
  }, [finishRemoval, selectedPlays, t]);

  // "Remove all" ignores the feed filters, so it counts every tracked play.
  const allTrackedCount = Math.max(summary?.totalScores ?? 0, trackedTotal);
  // Once tracking stops, its own card offers removing every play instead.
  const canRemovePlays = summary?.tracked === true;
  const selfDeletion = summary?.selfDeletion ?? null;
  // Shown in the sheet before anything runs; the backend's own deadline is what the banner shows after.
  // A pending profile deletion that turns into "everything" keeps its deadline;
  // anything asked for fresh gets its own 7 days.
  const pendingProfile = selfDeletion?.scope === "profile" && selfDeletion.cancellable && !selfDeletion.profileDeleted;
  const deleteOn = formatDate(
    pendingProfile && selfDeletion ? selfDeletion.finalizeAfter : new Date(Date.now() + SELF_DELETION_DAYS * 86_400_000).toISOString(),
    "UTC",
    locale,
  );
  // Once the profile is gone (or a pending one is being widened), only "everything" is left to ask for.
  const canAskDeletion = summary != null && (!selfDeletion || selfDeletion.finalized || pendingProfile);

  const runDelete = useCallback(async (scope: "profile" | "account") => {
    setRemovalBusy(true);
    setRemovalError(null);
    const result = await requestSelfDeletion({ data: { scope } }).catch(() => null);
    setRemovalBusy(false);
    if (!result?.ok) {
      setRemovalError(scope === "account"
        ? t`Couldn't delete everything right now. Try again in a moment.`
        : t`Couldn't delete your profile right now. Try again in a moment.`);
      return;
    }
    setRemovalSheet(null);
    await load({ quiet: true });
  }, [load, t]);

  const runCancelDeletion = useCallback(async () => {
    setCancelBusy(true);
    setCancelError(null);
    const result = await cancelSelfDeletion().catch(() => null);
    setCancelBusy(false);
    if (!result?.ok) {
      setCancelError(result?.ok === false && result.error !== "unavailable"
        ? t`It's too late to cancel.`
        : t`Couldn't cancel right now. Try again in a moment.`);
      if (result?.ok === false && result.error !== "unavailable") await load({ quiet: true });
      return;
    }
    await load({ quiet: true });
  }, [load, t]);

  // Untrack first, so no new play lands between the removal and the opt-out.
  const runStopTracking = useCallback(async (removePlays: boolean) => {
    setRemovalBusy(true);
    setRemovalError(null);
    const stopped = await removeSelfFromRoster().catch(() => null);
    if (!stopped?.ok) {
      setRemovalBusy(false);
      setRemovalError(t`Couldn't stop tracking right now. Try again in a moment.`);
      return;
    }
    if (removePlays) {
      const removed = await removeMyTrackedScores({ data: { all: true } }).catch(() => ({ ok: false, removed: 0 }));
      if (!removed.ok) {
        // Tracking is already off; the retry is the plain "remove all".
        setRemovalBusy(false);
        setRemovalError(t`Tracking is off, but your plays couldn't be removed right now. Try again in a moment.`);
        setRemovalSheet("all");
        return;
      }
    }
    setRemovalBusy(false);
    await finishRemoval();
  }, [finishRemoval, t]);

  useEffect(() => {
    if (!viewer || !summary?.tracked || loading) return;
    if (!filterFetchReadyRef.current) {
      filterFetchReadyRef.current = true;
      return;
    }
    if (feedTab === "tracked") void loadTrackedPage(0);
    else void loadTopPage(0);
  }, [activeFiltersKey, feedTab, loading, summary?.tracked, viewer?.id]);

  // Live feed: tracker_score events for the viewer's country, filtered to their own plays.
  useEffect(() => {
    if (!viewer || !summary?.tracked || !viewer.countryCode) return;
    const source = openLiveEventSource(viewer.countryCode);
    if (!source) return;
    const onScore = (event: Event) => {
      try {
        const score = JSON.parse((event as MessageEvent).data) as MyDataTrackedPlay;
        if (score.user_id !== viewer.id || !score.passed) return;
        const filters = trackedFiltersRef.current;
        if (!scoreMatchesTrackedFilters(score, filters)) return;
        const key = `${score.beatmap?.id}-${getScoreTimestamp(score)}-${score.pp}`;
        setFeed((prev) => {
          if (prev.some((s) => `${s.beatmap?.id}-${getScoreTimestamp(s)}-${s.pp}` === key)) return prev;
          newKeysRef.current.add(key);
          setTrackedTotal((total) => total + 1);
          if (trackedPageIndex !== 0 || filters.sort !== "recent_desc") return prev;
          return [score, ...prev].slice(0, trackedLimit);
        });
      } catch {
        // ignore malformed events
      }
    };
    source.addEventListener("tracker_score", onScore);
    return () => source.close();
  }, [viewer, summary?.tracked, trackedLimit, trackedPageIndex]);

  const skillModes = useMemo(() => qualifyingSkillModes(skills), [skills]);
  const canExploreSkills = skills?.status === "ready" && skillModes.length > 0;
  const activeSkillPlaysView = canExploreSkills && !(noDans && skillPlaysView === "dan") ? skillPlaysView : null;
  useEffect(() => {
    setSkillPlaysView(null);
  }, [viewer?.id]);
  useEffect(() => {
    if (!canExploreSkills || noDans) {
      setSkillPlaysView((view) => !canExploreSkills || view === "dan" ? null : view);
    }
    if (noDans) setSelectedDan(null);
  }, [canExploreSkills, noDans]);
  const [skillModeKey, setSkillModeKey] = useState<number | null>(null);
  const activeSkillMode = useMemo(
    () => (skillModes.length > 0 ? skillModes.find((mode) => mode.keyCount === skillModeKey) ?? skillModes[0] : null),
    [skillModes, skillModeKey],
  );

  // The first compute after a deploy (or a fresh top-play stack) runs as a
  // background job; poll until it lands instead of asking for a page reload.
  // Stale-ready snapshots poll too: the backend serves the old numbers while
  // a recompute runs, and without the poll the fresh value would only appear
  // as a surprise swap on the next visit.
  const skillsRefreshing = skills?.status === "pending" || (skills?.status === "ready" && skills.stale === true);
  useEffect(() => {
    if (!viewer || !summary?.tracked || !skillsRefreshing) return;
    let attempts = 0;
    let cancelled = false;
    const interval = window.setInterval(() => {
      attempts += 1;
      if (attempts > 24) {
        window.clearInterval(interval);
        return;
      }
      void fetchMyDataSkills().then((next) => {
        if (cancelled || !next) return;
        setSkills((prev) => {
          // Never replace a ready snapshot with an older one: the poll races
          // the recompute, and computedAt decides which value is the truth.
          if (prev?.status === "ready" && next.status === "ready" && prev.computedAt && next.computedAt && next.computedAt < prev.computedAt) {
            return prev;
          }
          if (prev?.status === "ready" && next.status !== "ready") return prev;
          return next;
        });
      }).catch(() => {});
    }, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [viewer, summary?.tracked, skillsRefreshing]);
  const highlightStats = useMemo(() => {
    if (!summary) return [];
    const stats: Array<{ key: string; label: string; value: string; sub?: string; accent: string; tallSub?: boolean }> = [];
    if (summary.highlights.biggestDay) {
      stats.push({
        key: "biggest-day",
        label: t`Biggest day`,
        value: t`${compact(summary.highlights.biggestDay.count)} plays`,
        sub: formatDay(summary.highlights.biggestDay.day),
        accent: "#d8a657",
      });
    }
    if (summary.highlights.longestStreak > 0) {
      stats.push({
        key: "longest-streak",
        label: t`Longest streak`,
        value: summary.highlights.longestStreak === 1
          ? t`${summary.highlights.longestStreak} day`
          : t`${summary.highlights.longestStreak} days`,
        sub: formatDayRange(summary.highlights.longestStreakRange),
        accent: "#7fb89a",
      });
    }
    if (summary.highlights.ppGainedTracked >= 1) {
      stats.push({
        key: "pp-gained",
        label: t`PP gained`,
        value: `+${Math.round(summary.highlights.ppGainedTracked)}pp`,
        sub: t`while tracked`,
        accent: "#e173a6",
      });
    }
    if (insights?.grind.mostPlayed) {
      stats.push({
        key: "most-played",
        label: t`Most played`,
        value: t`${compact(insights.grind.mostPlayed.plays)} plays`,
        sub: insights.grind.mostPlayed.beatmap?.shortLabel ?? insights.grind.mostPlayed.beatmap?.label ?? undefined,
        accent: "#5ab2f2",
        tallSub: true,
      });
    } else if (pending.insights && summary.totalScores > 0) {
      // Its cell is held until insights land, so the row keeps its columns and height.
      stats.push({ key: "most-played", label: t`Most played`, value: "", accent: "#5ab2f2", tallSub: true });
    }
    return stats;
  }, [summary, insights, pending.insights]);
  // One card with separators instead of four floating boxes. The divider rules
  // have to know the column count, since a wrapped 2-column layout needs a rule
  // on top of the second row and no left border where a row starts.
  const highlightGridClass = highlightStats.length >= 4
    ? "grid-cols-2 lg:grid-cols-4 [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t lg:[&>*:not(:first-child)]:border-l lg:[&>*:nth-child(n+3)]:border-t-0"
    : highlightStats.length === 3
      ? "grid-cols-3 [&>*:not(:first-child)]:border-l"
      : highlightStats.length === 2 ? "grid-cols-2 [&>*:not(:first-child)]:border-l" : "grid-cols-1";

  if (!viewer) {
    const loginHref = `/api/auth/osu?next=${encodeURIComponent(`${location.pathname}${location.searchStr}`)}`;
    return (
      <PageShell>
        <div className="rounded-xl border border-osu-b3/20 bg-osu-b4 p-8 text-center">
          <div className="text-sm font-semibold text-osu-l2">{t`Log in to see your data`}</div>
          <div className="mx-auto mt-1.5 max-w-md text-[13px] text-osu-f1">
            {t`A live feed of your tracked plays, your playstyle fingerprint, when you play, and records the osu! profile never shows you.`}
          </div>
          <a href={loginHref} className="mt-4 inline-flex items-center gap-2 rounded-lg border border-osu-pink/40 bg-osu-pink/15 px-4 py-2 text-[12px] font-semibold text-osu-pink-light transition-colors hover:bg-osu-pink/25 hover:text-white">
            <OsuLogo className="h-4 w-4" />
            {t`Log in with osu!`}
          </a>
        </div>
      </PageShell>
    );
  }

  if (loading) {
    return (
      <PageShell profileTheme={look?.profileTheme} customTheme={look?.customTheme}>
        <div className="flex items-center justify-center gap-2 py-20 text-[13px] text-osu-f1">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t`Loading your data…`}
        </div>
      </PageShell>
    );
  }

  const username = summary?.username ?? viewer.username;
  // A player with plays almost always has a rating, so its card and the one under it hold their usual height while they load.
  const ratedBefore = (summary?.totalScores ?? 0) > 0 || (summary?.topPlayCount ?? 0) > 0;
  const country = summary?.countryCode ?? viewer.countryCode ?? null;
  const tracked = summary?.tracked ?? false;
  const frame = look?.frame ?? null;

  return (
    <PageShell profileTheme={look?.profileTheme} customTheme={look?.customTheme}>
      {selfDeletion ? (
        <SelfDeletionNotice
          status={selfDeletion}
          deletesOn={formatDate(selfDeletion.finalizeAfter, "UTC", locale)}
          busy={cancelBusy}
          error={cancelError}
          onCancel={() => void runCancelDeletion()}
          onDeleteEverything={canAskDeletion ? () => openRemovalSheet("stop") : undefined}
        />
      ) : null}
      <div className="relative overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4">
        {summary?.coverUrl ? (
          <>
            <img src={summary.coverUrl} alt="" className="absolute inset-x-0 top-0 h-32 w-full object-cover" />
            {/* Single gradient fades the cover into the card color, so it dissolves smoothly with no
                hard bottom edge. The content below is padded down to sit over the faded region. */}
            <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-transparent via-osu-b4/45 to-osu-b4" />
          </>
        ) : null}
        <div className={`relative flex items-end gap-3.5 px-4 pb-3 ${summary?.coverUrl ? "pt-16" : "pt-4"}`}>
          {frame ? (
            // round, as the avatar is here unframed, unless the art frames a square window;
            // a frame whose art passes behind the avatar shows its round version (a still unless it has a round loop)
            <div className="relative shrink-0" style={frameOverhangMargins(frame, "68px", "12px")}>
              <div className="h-[68px] w-[68px] overflow-hidden" style={framedAvatarStyle(frame, { round: true })}>
                <Avatar url={summary?.avatarUrl ?? viewer.avatarUrl} userId={viewer.id} size={68} shape="square" />
              </div>
              <SupporterAvatarFrame frame={frame} userId={viewer.id} round />
            </div>
          ) : (
            <Avatar url={summary?.avatarUrl ?? viewer.avatarUrl} userId={viewer.id} size={68} />
          )}
          <div className="min-w-0 flex-1 pb-0.5">
            <div className="flex items-center gap-2">
              {look?.nameStyle || look?.nameFont ? (
                <Link to="/player/$username" params={{ username }} className="flex min-w-0 transition-opacity hover:opacity-85">
                  {/* the name truncates itself, so its style's glow draws past the box */}
                  <SupporterStyledName nameStyle={look.nameStyle} nameFont={look.nameFont} name={nameOf(viewer.id, username)} className="min-w-0 truncate text-[17px] font-bold text-white" />
                </Link>
              ) : (
                <Link to="/player/$username" params={{ username }} className="truncate text-[17px] font-bold text-white hover:text-osu-pink-light">
                  {nameOf(viewer.id, username)}
                </Link>
              )}
              {country ? <CountryFlag code={country} size="md" decorative /> : null}
            </div>
            {/* translate="no": these spans mount as the summary loads and
                rewrite on refresh; browser auto-translate's <font> rewrites
                make React's commits over translated runs throw NotFoundError
                (the /my-stats slice of the /packs crash in the analytics). */}
            <div translate="no" className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-osu-f1 tabular-nums">
              {summary?.pp != null ? <span className="font-semibold text-osu-pink-light">{Math.round(summary.pp).toLocaleString("en-US")}pp</span> : null}
              {summary?.globalRank != null ? <span><Trans>#{summary.globalRank.toLocaleString("en-US")} global</Trans></span> : null}
              {summary?.countryRank != null && country ? <span>#{summary.countryRank.toLocaleString("en-US")} {country}</span> : null}
            </div>
          </div>
          <div className="hidden shrink-0 gap-4 pb-0.5 pr-1 text-right sm:flex">
            <HeaderStat label={t`plays`} value={compact(summary?.totalScores ?? 0)} />
            <HeaderStat label={t`active days`} value={compact(summary?.activeDays ?? 0)} />
            <HeaderStat label={t`top plays`} value={compact(summary?.topPlayCount ?? 0)} />
          </div>
        </div>
        {/* The header stat trio doesn't fit next to the avatar on phones; give it its own strip. */}
        <div className="relative grid grid-cols-3 gap-3 border-t border-osu-b3/25 px-4 py-2.5 sm:hidden">
          <HeaderStat label={t`plays`} value={compact(summary?.totalScores ?? 0)} />
          <HeaderStat label={t`active days`} value={compact(summary?.activeDays ?? 0)} />
          <HeaderStat label={t`top plays`} value={compact(summary?.topPlayCount ?? 0)} />
        </div>
        {tracked && highlightStats.length > 0 ? (
          <div className={`relative grid border-t border-osu-b3/25 [&>*]:border-osu-b3/20 ${highlightGridClass}`}>
            {highlightStats.map((stat) => (
              <HighlightStat key={stat.key} label={stat.label} value={stat.value} sub={stat.sub} accent={stat.accent} tallSub={stat.tallSub} />
            ))}
          </div>
        ) : null}
      </div>

      {!tracked ? (
        <>
          {selfDeletion ? null : summary?.trackingStoppedAt ? (
            <TrackingStoppedCard
              stoppedOn={formatDate(summary.trackingStoppedAt, "UTC", locale)}
              playCount={summary.totalScores}
              onRemovePlays={() => openRemovalSheet("all")}
              onTracked={load}
            />
          ) : (
            <RosterOptInCard
              description={t`Your plays aren't being recorded yet because you're not in your country's top 100. Add yourself to the tracker and this page comes alive: a live feed of your plays, your playstyle, and records. Then you can set goals that auto-complete as you play.`}
              onTracked={load}
            />
          )}
          {removalError ? <div className="text-center text-[12px] text-osu-red-light">{removalError}</div> : null}
          {summary && !selfDeletion ? (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={removalBusy}
                onClick={() => openRemovalSheet("stop")}
                className="px-2 py-2 text-[12px] font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-red-light disabled:cursor-default disabled:opacity-50"
              >
                {t`Delete my data`}
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <div className="mb-2 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <FeedTab active={!activeSkillPlaysView && feedTab === "tracked"} onClick={() => { setSkillPlaysView(null); setFeedTab("tracked"); }}>{t`Tracked`}</FeedTab>
                  <FeedTab active={!activeSkillPlaysView && feedTab === "top"} onClick={() => { setSkillPlaysView(null); setFeedTab("top"); }}>{t`Top plays`}</FeedTab>
                  {canExploreSkills ? (
                    <>
                      <FeedTab active={activeSkillPlaysView === "msd"} onClick={() => setSkillPlaysView("msd")}>{t`Rated plays`}</FeedTab>
                      {!noDans ? <FeedTab active={activeSkillPlaysView === "dan"} onClick={() => setSkillPlaysView("dan")}>{t`Dan plays`}</FeedTab> : null}
                      <FeedTab active={activeSkillPlaysView === "unrated"} onClick={() => setSkillPlaysView("unrated")}>{t`Unrated plays`}</FeedTab>
                    </>
                  ) : null}
                  {canRemovePlays && !activeSkillPlaysView && feedTab === "tracked" && trackedTotal > 0 ? (
                    <button
                      type="button"
                      onClick={() => openRemovalSheet("all")}
                      className="ml-auto px-2 py-1 text-[12px] font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-red-light"
                    >
                      {t`Remove all`}
                    </button>
                  ) : null}
                </div>
                {!activeSkillPlaysView ? (
                  <FeedControls
                    tab={feedTab}
                    query={feedQuery}
                    keyFilter={keyFilter}
                    keyOptions={keyFilterOptions}
                    modFilter={modFilter}
                    archiveFilter={archiveFilter}
                    trackedSort={trackedSort}
                    topSort={topSort}
                    onQueryChange={setFeedQuery}
                    onKeyFilterChange={setKeyFilter}
                    onModFilterChange={setModFilter}
                    onArchiveFilterChange={setArchiveFilter}
                    onTrackedSortChange={setTrackedSort}
                    onTopSortChange={setTopSort}
                  />
                ) : null}
              </div>
              {activeSkillPlaysView ? (
                <SkillPlaysExplorer
                  key={viewer.id}
                  userId={viewer.id}
                  username={username}
                  modes={skillModes}
                  view={activeSkillPlaysView}
                />
              ) : (feedTab === "tracked" ? pending.tracked : pending.top) ? (
                <FeedPlaceholder expected={feedTab === "tracked" ? summary?.totalScores ?? 0 : summary?.topPlayCount ?? 0} />
              ) : feedTab === "tracked" ? (
                feed.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-osu-b3/30 bg-osu-b4/40 p-8 text-center text-[13px] text-osu-f1">
                    {hasActiveFeedControls
                      ? t`No tracked plays match those controls.`
                      : topTotal > 0
                        ? t`No tracked plays. Play some ranked maps and they show up here live, or check your top plays.`
                        : t`No tracked plays. Play some ranked maps and they show up here live.`}
                  </div>
                ) : (
                  /* translate="no": rows prepend live off the SSE stream and
                     the tail row drops — auto-translate's <font> rewrites
                     crash React's commits over translated rows. Map titles
                     and numbers aren't translatable content anyway. */
                  <div translate="no" className="space-y-1.5">
                    {feed.map((score) => {
                      const key = `${score.beatmap?.id}-${getScoreTimestamp(score)}-${score.pp}`;
                      const identity = score.removable ? score.scoreIdentity : undefined;
                      return (
                        <MeScoreRow
                          key={key}
                          score={score}
                          isNew={newKeysRef.current.has(key)}
                          selected={canRemovePlays && identity ? selectedPlays.has(identity) : undefined}
                          onToggleSelected={canRemovePlays && identity ? () => toggleSelectedPlay(identity, score) : undefined}
                          {...mapOpenProps(score, "tracked")}
                        />
                      );
                    })}
                    <Pagination
                      pageIndex={trackedPageIndex}
                      total={trackedTotal}
                      limit={trackedLimit}
                      loading={pageLoading === "tracked"}
                      onPageChange={loadTrackedPage}
                    />
                  </div>
                )
              ) : topPlays.length === 0 ? (
                <div className="rounded-xl border border-dashed border-osu-b3/30 bg-osu-b4/40 p-8 text-center text-[13px] text-osu-f1">
                  {hasActiveFeedControls ? t`No top plays match those controls.` : t`No top plays recorded yet. As you set new personal bests while tracked, they're saved here.`}
                </div>
              ) : (
                <div translate="no" className="space-y-1.5">
                  {topPlays.map((tp, i) => (
                    <MeScoreRow key={`${tp.score.beatmap?.id}-${getScoreTimestamp(tp.score)}-${topPageIndex * topLimit + i}`} score={tp.score} ppGain={tp.ppGain} {...mapOpenProps(tp.score, "top")} />
                  ))}
                  <Pagination
                    pageIndex={topPageIndex}
                    total={topTotal}
                    limit={topLimit}
                    loading={pageLoading === "top"}
                    onPageChange={loadTopPage}
                  />
                </div>
              )}
            </div>

            <div ref={sidebarRef} style={{ top: sidebarTop }} className="space-y-4 lg:sticky lg:self-start">
              <InsightCard
                title={t`Skill rating`}
                accent={skillRatingAccent(activeSkillMode)}
                right={skillModes.length > 1 ? <KeymodeToggle modes={skillModes} active={activeSkillMode?.keyCount ?? null} onChange={setSkillModeKey} /> : undefined}
              >
                {pending.skills ? (
                  <div className={`flex items-center justify-center text-osu-f1 ${ratedBefore ? "min-h-[23rem]" : "py-6"}`}>
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                ) : (
                  <SkillBreakdownBody
                    skills={skills}
                    mode={activeSkillMode}
                    userId={viewer.id}
                    own
                    onSelectDan={activeSkillMode ? (side) => setSelectedDan({ side, keyCount: activeSkillMode.keyCount }) : undefined}
                  />
                )}
              </InsightCard>
              {selectedDan && !noDans ? (
                <DanEvidenceModal
                  userId={viewer.id}
                  username={username}
                  keyCount={selectedDan.keyCount}
                  side={selectedDan.side}
                  onClose={() => setSelectedDan(null)}
                />
              ) : null}

              {insights ? (
                <PlayDietCard insights={insights} mode={activeSkillMode} />
              ) : pending.insights && ratedBefore && (pending.skills || activeSkillMode) ? (
                <InsightCard title={t`What you play`} accent="#5ab2f2">
                  <div className="flex min-h-[11.5rem] items-center justify-center text-osu-f1">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                </InsightCard>
              ) : null}

              {summary && summary.rhythm.sampleSize > 0 ? (
                <InsightCard title={t`When you play`} accent="#57aeba" right={summary.rhythm.timezone}>
                  <RhythmChart byHour={summary.rhythm.byHour} peakHour={summary.rhythm.peakHour} peakDay={summary.rhythm.peakDay} />
                </InsightCard>
              ) : null}

              {summary && summary.mods.sample > 0 ? (
                <InsightCard title={t`Mods`} accent="#d8a657">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <ModUsage mod="NM" pct={summary.mods.noModPct} />
                    {summary.mods.top.map((m) => (
                      <ModUsage key={m.mod} mod={m.mod} pct={m.pct} />
                    ))}
                  </div>
                </InsightCard>
              ) : null}

              {insights?.sessions ? <SessionShapeCard sessions={insights.sessions} /> : null}
              {insights?.judgement ? <JudgementCard judgement={insights.judgement} /> : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link to="/player/$username/activity" params={{ username }} className="inline-flex items-center rounded-lg border border-osu-b3/40 bg-osu-b5/60 px-3.5 py-2 text-[12px] font-semibold text-osu-l2 transition-colors hover:border-osu-pink/40 hover:bg-osu-pink/10 hover:text-osu-pink-light">
              {t`Full activity`}
            </Link>
            <Link to="/goals" className="inline-flex items-center rounded-lg border border-osu-b3/40 bg-osu-b5/60 px-3.5 py-2 text-[12px] font-semibold text-osu-l2 transition-colors hover:border-osu-pink/40 hover:bg-osu-pink/10 hover:text-osu-pink-light">
              {summary?.goalsOpen ? t`Goals (${summary.goalsOpen} open)` : t`Goals`}
            </Link>
            {summary && !selfDeletion ? (
              <button
                type="button"
                disabled={removalBusy}
                onClick={() => {
                  setRemovalError(null);
                  openRemovalSheet("stop");
                }}
                className="ml-auto px-2 py-2 text-[12px] font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-red-light disabled:cursor-default disabled:opacity-50"
              >
                {t`Stop tracking or delete`}
              </button>
            ) : null}
          </div>
        </>
      )}
      {mapDetail ? <MapDetailModal entry={mapDetail.entry} play={mapDetail.play} onClose={() => setMapDetail(null)} /> : null}
      {canRemovePlays && !removalSheet ? (
        <RemovalPill
          count={selectedPlays.size}
          busy={removalBusy}
          error={removalError}
          onConfirm={() => void runRemoval(false)}
          onClear={() => {
            setRemovalError(null);
            setSelectedPlays(new Map());
          }}
        />
      ) : null}
      {removalSheet ? (
        <RemovePlaysSheet
          kind={removalSheet}
          plays={feed.slice(0, 3)}
          count={allTrackedCount}
          busy={removalBusy}
          error={removalError}
          onRemove={() => void runRemoval(true)}
          onStopTracking={(removePlays) => void runStopTracking(removePlays)}
          canStopTracking={tracked && !selfDeletion}
          canDeleteProfile={!selfDeletion}
          deleteOn={canAskDeletion ? deleteOn : undefined}
          onDelete={canAskDeletion ? (scope) => void runDelete(scope) : undefined}
          onClose={() => {
            setRemovalSheet(null);
            // A failed removal after tracking went off still leaves the page on the old state.
            if (removalError && summary?.tracked) void load({ quiet: true });
          }}
        />
      ) : null}
    </PageShell>
  );
}

const SELF_DELETION_DAYS = 7;

function SelfDeletionNotice({ status, deletesOn, busy, error, onCancel, onDeleteEverything }: {
  status: SelfDeletionStatus;
  deletesOn: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  /** Offered once a profile deletion finished: the rest can still go. */
  onDeleteEverything?: () => void;
}) {
  const { t } = useLingui();
  // Past the deadline the sweep may already be deleting; the backend refuses a cancel then.
  const deadlineAhead = status.cancellable && Date.parse(status.finalizeAfter) > Date.now();
  const everything = status.scope === "account";
  const message = status.finalized
    ? everything ? t`Everything was deleted.` : t`Your profile was deleted.`
    : deadlineAhead
    ? everything
      ? status.profileDeleted
        ? t`Your packs, skins and everything else get deleted on ${deletesOn}.`
        : t`Your profile is hidden and everything gets deleted on ${deletesOn}.`
      : t`Your profile is hidden and gets deleted on ${deletesOn}.`
    : everything ? t`Everything is being deleted.` : t`Your profile is being deleted.`;
  return (
    <div className="rounded-xl bg-osu-b4 px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 text-[13px] text-osu-l2">{message}</div>
        {onDeleteEverything ? (
          <button
            type="button"
            onClick={onDeleteEverything}
            className="shrink-0 px-2 py-2 text-[12px] font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-red-light"
          >
            {status.finalized && everything ? t`Delete what's new` : t`Delete everything`}
          </button>
        ) : null}
        {deadlineAhead ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="shrink-0 rounded-lg bg-osu-b3 px-3.5 py-2 text-[12px] font-semibold text-white transition hover:brightness-110 cursor-pointer disabled:cursor-default disabled:opacity-60"
          >
            {busy ? t`Restoring…` : everything && status.profileDeleted ? t`Keep the rest` : t`Keep my profile`}
          </button>
        ) : null}
      </div>
      {error ? <div className="mt-2 text-[12px] text-osu-red-light">{error}</div> : null}
    </div>
  );
}

function TrackingStoppedCard({ stoppedOn, playCount, onRemovePlays, onTracked }: {
  stoppedOn: string;
  playCount: number;
  onRemovePlays: () => void;
  onTracked: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <RosterOptInCard
        title={t`You stopped tracking on ${stoppedOn}`}
        description={playCount > 0
          ? t`New plays aren't recorded. The plays recorded before stay on your profile.`
          : t`New plays aren't recorded.`}
        actionLabel={t`Track my plays again`}
        onTracked={onTracked}
      />
      {playCount > 0 ? (
        <div className="-mt-1 flex justify-center">
          <button
            type="button"
            onClick={onRemovePlays}
            className="px-2 py-1 text-[12px] font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-red-light"
          >
            {t`Remove my ${plural(playCount, { one: "# play", other: "# plays" })}`}
          </button>
        </div>
      ) : null}
    </>
  );
}

function FeedControls({
  tab,
  query,
  keyFilter,
  keyOptions,
  modFilter,
  archiveFilter,
  trackedSort,
  topSort,
  onQueryChange,
  onKeyFilterChange,
  onModFilterChange,
  onArchiveFilterChange,
  onTrackedSortChange,
  onTopSortChange,
}: {
  tab: FeedTabId;
  query: string;
  keyFilter: string;
  keyOptions: Array<{ value: string; label: string }>;
  modFilter: MyDataModFilter;
  archiveFilter: MyDataArchiveFilter;
  trackedSort: MyDataTrackedSort;
  topSort: MyDataTopPlaySort;
  onQueryChange: (value: string) => void;
  onKeyFilterChange: (value: string) => void;
  onModFilterChange: (value: MyDataModFilter) => void;
  onArchiveFilterChange: (value: MyDataArchiveFilter) => void;
  onTrackedSortChange: (value: MyDataTrackedSort) => void;
  onTopSortChange: (value: MyDataTopPlaySort) => void;
}) {
  const { t } = useLingui();
  const sortOptions = tab === "tracked" ? TRACKED_SORT_OPTIONS : TOP_SORT_OPTIONS;
  const sortValue = tab === "tracked" ? trackedSort : topSort;
  return (
    <div className="grid grid-cols-2 gap-2 rounded-lg border border-osu-b3/20 bg-osu-b4 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="relative col-span-2 min-w-0 sm:col-span-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-osu-f1" />
        <input
          type="text"
          value={query}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          placeholder={t`search maps...`}
          aria-label={t`Search maps`}
          className="h-8 w-full rounded-md border border-osu-b3/30 bg-osu-b5/70 pl-8 pr-8 text-[12px] text-white outline-none transition-colors placeholder:text-osu-f1/70 focus:border-osu-pink/40"
        />
        {query ? (
          <button
            type="button"
            aria-label={t`Clear search`}
            onClick={() => onQueryChange("")}
            className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-osu-f1 transition-colors hover:bg-osu-b3/50 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-1.5 sm:col-span-1 sm:justify-end">
        <ControlDropdown ariaLabel={t`Keymode filter`} value={keyFilter} options={keyOptions} onChange={onKeyFilterChange} />
        <ControlDropdown ariaLabel={t`Mod filter`} value={modFilter} options={MOD_FILTER_OPTIONS} onChange={(value) => onModFilterChange(value as MyDataModFilter)} />
        {tab === "tracked" ? (
          <ControlDropdown ariaLabel={t`Archive filter`} value={archiveFilter} options={ARCHIVE_FILTER_OPTIONS} onChange={(value) => onArchiveFilterChange(value as MyDataArchiveFilter)} />
        ) : null}
        <ControlDropdown
          ariaLabel={t`Sort plays`}
          value={sortValue}
          options={sortOptions}
          onChange={(value) => {
            if (tab === "tracked") onTrackedSortChange(value as MyDataTrackedSort);
            else onTopSortChange(value as MyDataTopPlaySort);
          }}
        />
      </div>
    </div>
  );
}

function ControlDropdown({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  options: Array<{ value: string; label: string | MessageDescriptor }>;
  onChange: (value: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const active = options.find((option) => option.value === value) ?? options[0];
  const isFiltered = value !== options[0]?.value;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target;
      if (target instanceof Node && ref.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((next) => !next)}
        className={`flex h-8 min-w-[96px] max-w-[132px] items-center justify-between gap-1.5 rounded-md border px-2 text-[11px] font-semibold transition-colors duration-[120ms] cursor-pointer ${
          isFiltered
            ? "border-osu-pink/40 bg-osu-pink/15 text-white"
            : "border-osu-b3/30 bg-osu-b5/70 text-osu-l2 hover:border-osu-pink/30 hover:text-white"
        }`}
      >
        <span className="truncate">{active?.label == null ? t`Any` : typeof active.label === "string" ? active.label : i18n._(active.label)}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-osu-f1 transition-transform duration-150 ${open ? "rotate-180" : ""}`} strokeWidth={2.4} />
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 top-full z-50 mt-1 min-w-full overflow-hidden rounded-lg border border-osu-b3/50 bg-osu-b5 py-1 shadow-[0_12px_26px_rgba(0,0,0,0.48)]"
        >
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={`flex h-8 w-full min-w-[116px] items-center gap-2 px-2.5 text-left text-[11px] font-semibold transition-colors duration-[120ms] cursor-pointer ${
                  selected
                    ? "bg-osu-pink/15 text-osu-pink-light"
                    : "text-osu-l2 hover:bg-osu-b4 hover:text-white"
                }`}
              >
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {selected ? <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> : null}
                </span>
                <span className="whitespace-nowrap">{typeof option.label === "string" ? option.label : i18n._(option.label)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function paginationPages(pageIndex: number, pageCount: number): Array<number | "gap"> {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i);
  const pages = new Set([0, pageCount - 1, pageIndex - 1, pageIndex, pageIndex + 1]);
  const sorted = [...pages]
    .filter((page) => page >= 0 && page < pageCount)
    .sort((a, b) => a - b);
  const out: Array<number | "gap"> = [];
  for (const page of sorted) {
    const previous = out[out.length - 1];
    if (typeof previous === "number" && page - previous > 1) out.push("gap");
    out.push(page);
  }
  return out;
}

function Pagination({
  pageIndex,
  total,
  limit,
  loading,
  onPageChange,
}: {
  pageIndex: number;
  total: number;
  limit: number;
  loading: boolean;
  onPageChange: (pageIndex: number) => void | Promise<void>;
}) {
  const { t } = useLingui();
  const safeLimit = Math.max(1, limit);
  const pageCount = Math.max(1, Math.ceil(total / safeLimit));
  if (pageCount <= 1) return null;
  const first = pageIndex * safeLimit + 1;
  const last = Math.min(total, (pageIndex + 1) * safeLimit);
  const go = (next: number) => {
    if (next < 0 || next >= pageCount || next === pageIndex || loading) return;
    void onPageChange(next);
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
      {/* translate="no": the total climbs live with every tracked play. */}
      <div translate="no" className="text-[10px] font-semibold text-osu-f1 tabular-nums">
        {first}-{last} of {total.toLocaleString("en-US")}
      </div>
      <div className="flex items-center gap-1">
        <PaginationIconButton label={t`Previous page`} disabled={loading || pageIndex === 0} onClick={() => go(pageIndex - 1)}>
          <ChevronLeft className="h-3.5 w-3.5" />
        </PaginationIconButton>
        {paginationPages(pageIndex, pageCount).map((page, i) => page === "gap" ? (
          <span key={`gap-${i}`} className="px-1 text-[10px] font-semibold text-osu-f1">...</span>
        ) : (
          <button
            key={page}
            type="button"
            disabled={loading || page === pageIndex}
            onClick={() => go(page)}
            className={`h-7 min-w-7 rounded-md px-2 text-[11px] font-semibold transition-colors ${
              page === pageIndex
                ? "bg-osu-pink/15 text-osu-pink-light"
                : "bg-osu-b4 text-osu-l2 hover:bg-osu-pink/10 hover:text-osu-pink-light"
            } disabled:cursor-default disabled:opacity-80`}
          >
            {page + 1}
          </button>
        ))}
        <PaginationIconButton label={t`Next page`} disabled={loading || pageIndex >= pageCount - 1} onClick={() => go(pageIndex + 1)}>
          <ChevronRight className="h-3.5 w-3.5" />
        </PaginationIconButton>
      </div>
    </div>
  );
}

function PaginationIconButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className="flex h-7 w-7 items-center justify-center rounded-md bg-osu-b4 text-osu-l2 transition-colors hover:bg-osu-pink/10 hover:text-osu-pink-light disabled:cursor-default disabled:opacity-40"
      >
        {children}
      </button>
  );
}

/** Holds the first page's space while it loads: rows and pagination the size of the real ones. */
function FeedPlaceholder({ expected }: { expected: number }) {
  if (expected <= 0) {
    return (
      <div className="flex justify-center py-8 text-osu-f1">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }
  return (
    <div className="space-y-1.5" aria-busy="true">
      {Array.from({ length: Math.min(expected, MY_DATA_PAGE_SIZE) }, (_, index) => (
        <div key={index} className="flex items-center rounded-xl border border-transparent bg-osu-b4/55 px-2 py-2 sm:px-3">
          <div className="h-10 w-16 shrink-0 rounded-md bg-osu-b3/35 sm:h-12 sm:w-20" />
        </div>
      ))}
      {expected > MY_DATA_PAGE_SIZE ? <div className="h-9" /> : null}
    </div>
  );
}

function FeedTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
        active ? "bg-osu-pink/15 text-osu-pink-light" : "text-osu-l3 hover:text-osu-l1"
      }`}
    >
      {children}
    </button>
  );
}

function KeymodeToggle({ modes, active, onChange }: { modes: Array<{ keyCount: number | null }>; active: number | null; onChange: (keyCount: number | null) => void }) {
  return (
    // MinaCalc rates 4K-18K, so a card header can be asked to hold fifteen
    // keymodes. They wrap onto as many rows as they need rather than scrolling
    // out of reach: the header has the width, and a chip nobody can see is a
    // keymode nobody knows is rated.
    <span className="flex max-w-full flex-wrap justify-end gap-1">
      {modes.map((mode) => {
        const label = mode.keyCount == null ? "?" : KEY_LABEL[mode.keyCount] ?? `${mode.keyCount}K`;
        return (
          <button
            key={mode.keyCount ?? "unknown"}
            type="button"
            onClick={() => onChange(mode.keyCount)}
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition-colors cursor-pointer ${
              mode.keyCount === active ? "bg-osu-pink/15 text-osu-pink-light" : "text-osu-l3 hover:text-osu-l1"
            }`}
          >
            {label}
          </button>
        );
      })}
    </span>
  );
}

function HeaderStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[16px] font-bold leading-none text-white tabular-nums">{value}</div>
      <div className="mt-0.5 text-[10px] text-osu-f1">{label}</div>
    </div>
  );
}

function ModUsage({ mod, pct }: { mod: string; pct: number }) {
  const { t } = useLingui();
  return (
    <div className="flex items-center gap-1.5" title={mod === "NM" ? t`No mod: ${pct}% of plays` : t`${mod}: ${pct}% of plays`}>
      <ModBadge mod={mod} size={0.85} color={mod === "NM" ? "#a8b2bf" : undefined} />
      <span className="text-[11px] text-osu-l2 tabular-nums">{pct}%</span>
    </div>
  );
}

function RhythmChart({ byHour, peakHour, peakDay }: { byHour: number[]; peakHour: number | null; peakDay: number | null }) {
  const { t, i18n } = useLingui();
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(1, ...byHour);
  const total = byHour.reduce((sum, count) => sum + count, 0);
  return (
    <div onMouseLeave={() => setHovered(null)}>
      <div className="flex h-12 items-stretch gap-[2px]">
        {byHour.map((count, hour) => (
          <button
            type="button"
            key={hour}
            className="flex flex-1 cursor-pointer items-end outline-none"
            onMouseEnter={() => setHovered(hour)}
            onFocus={() => setHovered(hour)}
            onBlur={() => setHovered((prev) => (prev === hour ? null : prev))}
            aria-label={count === 1 ? t`${formatHour(hour)}: ${count} play` : t`${formatHour(hour)}: ${count} plays`}
          >
            <div
              className={`w-full rounded-sm ${hovered === hour ? "bg-osu-pink" : "bg-osu-pink/45"}`}
              style={{ height: `${Math.max(4, (count / max) * 100)}%` }}
            />
          </button>
        ))}
      </div>
      {/* Both lines share one grid cell, so the card keeps the taller one's
          height: the summary wraps in longer languages and the hour readout
          does not, and swapping them on hover moved everything below. */}
      <div className="mt-2 grid text-[12px] text-osu-l2 [&>*]:col-start-1 [&>*]:row-start-1">
        <div className={hovered != null ? "invisible" : undefined} aria-hidden={hovered != null}>
          {peakHour != null ? (
            <Trans>Most active around <span className="font-semibold text-white">{formatHour(peakHour)}</span></Trans>
          ) : null}
          {peakDay != null ? (
            <Trans>, mostly on <span className="font-semibold text-white">{i18n._(DAY_NAMES[peakDay])}</span></Trans>
          ) : null}
        </div>
        {hovered != null ? (
          <div>
            <span className="font-semibold text-white">{formatHour(hovered)}</span>
            {" "}&middot; <Plural value={byHour[hovered]} one="# play" other="# plays" />
            {total > 0 ? <span className="text-osu-f1"> ({Math.round((byHour[hovered] / total) * 100)}%)</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const SIDEBAR_TOP_PX = 80;
const SIDEBAR_BOTTOM_PX = 16;

/** Sticky offset for a sidebar beside a longer list. A sidebar that fits the
 *  viewport holds under the nav; a taller one scrolls with the list until its
 *  last card shows and holds there, so the column is never left empty. */
function useStickySidebarTop(): [(node: HTMLDivElement | null) => void, number] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [top, setTop] = useState(SIDEBAR_TOP_PX);
  useEffect(() => {
    if (!node) return;
    const update = () => setTop(Math.min(SIDEBAR_TOP_PX, window.innerHeight - node.offsetHeight - SIDEBAR_BOTTOM_PX));
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [node]);
  return [setNode, top];
}

const RATE_MOD_DEFAULTS: Record<string, number> = { DT: 1.5, NC: 1.5, HT: 0.75, DC: 0.75 };

/** A tracked or top row as the map card's play. It carries no skill rating,
 *  so the card shows the score without a rating panel. An archived row that
 *  kept only a summary has no score to show and opens the map alone. */
function scorePlayContext(score: MyDataScoreRow, beatmapId: number, username: string, source: "top" | "tracked"): MapDetailPlayContext | null {
  if (score.archived && !score.archivedExact) return null;
  const mods = getModDisplayList(score.mods);
  const speed = mods.find((mod) => RATE_MOD_DEFAULTS[mod.acronym] !== undefined);
  return {
    beatmapId,
    username,
    accuracy: getDisplayedAccuracy(score),
    pp: score.pp,
    rateMod: speed ? rateModFor(speed.rate ?? RATE_MOD_DEFAULTS[speed.acronym], speed.acronym) : null,
    playedAt: getScoreTimestamp(score) || null,
    source,
    mods: mods.map((mod) => mod.acronym),
    score: {
      statistics: score.statistics ?? null,
      maxCombo: score.max_combo ?? null,
      totalScore: score.total_score ?? score.score ?? null,
      rank: getDisplayedRank(score),
      scoreUrl: null,
    },
    ratingLabel: "",
    ratingColor: "",
  };
}
