import { useState, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { BarChart3, Brush, Bug, ChevronDown, ChevronRight, Globe, Heart, Image as ImageIcon, LogIn, LogOut, Settings, Target, UserRound } from "lucide-react";
import { SearchInput } from "../ui/SearchInput";
import { GuestAvatar } from "../ui/GuestAvatar";
import { Avatar } from "../ui/Avatar";
import { CountryFlag } from "../ui/CountryFlag";
import { RegionIcon } from "../ui/RegionIcon";
import { CountrySelector } from "./CountrySelector";
import { SettingsDrawer } from "./SettingsDrawer";
import { preloadSettingsPanel } from "../settings/LazySettingsPanel";
import { ThemePicker } from "./ThemePicker";
import { useAuth } from "../../lib/auth-context";
import { useBugReportAlert } from "../../lib/bug-report-alert";
import { useReplyAlert } from "../../lib/reply-alert";
import { useViewerIsSupporter } from "../../lib/viewer-supporter";
import { searchPlayers, searchPlayersOnOsu } from "../../lib/player-search";
import { DEFAULT_SNIPES_FILTERS, useAppStore, useHasHydrated, useSelectedCountry } from "../../store";
import { readCountryFromSearchStr } from "../../lib/country-search";
import { displayCountryName, getCountryFlagGradient, getCountryFlagLargeUrl, isGlobalScope, isSupportedCountryCode } from "../../lib/country";
import { isRegionScope } from "../../lib/regions";
import { isLiveBackendConfigured } from "../../lib/live-backend";
import { showPlayerCountryFlagState } from "../../lib/player-profile-navigation";
import { playerTabScrollState } from "../../lib/player-tab-scroll";
import { getPlayerTabLabelMsg, PLAYER_TAB_ROUTES, PLAYER_TABS } from "../../lib/player-tabs";
import { PlayerTabIcon } from "./PlayerTabIcon";
import { getCachedCountryTier, useCountryWarming } from "../../lib/use-country-warming";
import { useDynamicFavicon } from "../../lib/favicon";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import { useLocale } from "../../lib/locale-context";
import { UsernameText } from "../ui/UsernameText";
import { scaledPx } from "#/lib/ui-scale-values";
import { track } from "../../lib/analytics";
import { SupporterMark } from "../supporter/SupporterRankBadge";

// The crest arrow shows the flag mirrored, except where that reads as another
// country (IE/CI, ML/GN) or reverses writing on the flag.
const UNMIRRORED_CREST_FLAGS = new Set([
  "IE", "CI", "ML", "GN",
  "SA", "IQ", "AF", "IR", "BR",
]);

// Leaf destinations. Kept `as const` (not typed) so each `to` stays a literal
// route path; TanStack Router's Link types reject a widened `string`.
const NAV_LEAVES = {
  home: { id: "home", to: "/", label: "home" },
  rankings: { id: "rankings", to: "/rankings", label: "rankings" },
  teams: { id: "teams", to: "/teams", label: "teams" },
  "top-plays": { id: "top-plays", to: "/top-plays", label: "top plays" },
  tracker: { id: "tracker", to: "/tracker", label: "tracker" },
  maps: { id: "maps", to: "/maps", label: "maps" },
  /* Listed before "packs" on purpose: the active-leaf lookup below is a
     startsWith scan in this object's order, and /packs/collections also starts
     with /packs, so the longer path has to be tested first. */
  "pack-collections": { id: "pack-collections", to: "/packs/collections", label: "collections" },
  packs: { id: "packs", to: "/packs", label: "open packs" },
  skins: { id: "skins", to: "/skins", label: "skins" },
  snipes: { id: "snipes", to: "/snipes", label: "snipes" },
  "farm-helper": { id: "farm-helper", to: "/recommendations", label: "recommended maps" },
  replay: { id: "replay", to: "/replay", label: "watch replays" },
  bbcode: { id: "bbcode", to: "/bbcode", label: "BBCode editor" },
  // One entry for both Discord pages (the server directory and the bot); the
  // pages switch between each other with tabs. `also` marks the bot page active.
  discord: { id: "discord", to: "/communities", label: "Discord", also: "/discord" },
} as const;

type NavLeafId = keyof typeof NAV_LEAVES;
type NavLeaf = (typeof NAV_LEAVES)[NavLeafId];

// Top-level nav: a few standalone links plus grouped dropdowns, osu!-style.
type NavTop =
  | { kind: "link"; id: NavLeafId }
  | { kind: "group"; id: string; label: string; items: NavLeafId[] };

const NAV_TOP: NavTop[] = [
  { kind: "link", id: "home" },
  { kind: "group", id: "players", label: "players", items: ["tracker", "rankings", "teams", "top-plays"] },
  { kind: "link", id: "maps" },
  { kind: "group", id: "packs", label: "packs", items: ["packs", "pack-collections"] },
  { kind: "link", id: "skins" },
  { kind: "link", id: "snipes" },
  /* Everything that is not one of the data surfaces above. Called "more" rather
     than "tools" because it stopped being one: the replay viewer and the BBCode
     editor are tools, but the Discord bot page is a pitch and the server
     directory is a place. A deliberately broad label so the next thing added
     here does not restart the argument. */
  { kind: "group", id: "more", label: "more", items: ["farm-helper", "replay", "bbcode", "discord"] },
];

/* The `label` fields above are the English source and double as stable ids in
   a few places, so they stay plain strings; this parallel map carries the
   translatable descriptors the render sites resolve through useLingui().
   Admin tools keep their English labels (admin surfaces are out of scope). */
const NAV_LABELS: Record<NavLeafId, ReturnType<typeof msg>> = {
  home: msg`home`,
  rankings: msg`rankings`,
  teams: msg`teams`,
  "top-plays": msg`top plays`,
  tracker: msg`tracker`,
  maps: msg`maps`,
  "pack-collections": msg`collections`,
  packs: msg`open packs`,
  skins: msg`skins`,
  snipes: msg`snipes`,
  "farm-helper": msg`recommended maps`,
  replay: msg`watch replays`,
  bbcode: msg`BBCode editor`,
  discord: msg`Discord servers`,
};

// Those who can see the bot page (still a dev preview) get the merged entry's
// short name, since it opens both pages; everyone else only has the directory.
const DEV_NAV_LABELS: Partial<Record<NavLeafId, ReturnType<typeof msg>>> = {
  discord: msg`Discord`,
};

// The Discord entry branches into its two pages: a flyout on desktop, two rows
// in the mobile menu.
const DISCORD_BRANCHES = [
  { to: "/discord" as const, label: msg`Bot`, mobileLabel: msg`Discord bot` },
  { to: "/communities" as const, label: msg`Servers`, mobileLabel: msg`Discord servers` },
];

function dropdownItemClass(active: boolean): string {
  return `relative py-2 pl-4 pr-3 text-[13px] font-semibold capitalize [text-shadow:0_1px_5px_rgba(0,0,0,0.95)] transition-colors before:absolute before:left-1 before:top-1/2 before:h-[15px] before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-osu-yellow before:transition-opacity ${
    active
      ? "text-white before:opacity-100"
      : "text-osu-pink-light before:opacity-0 hover:text-white hover:before:opacity-100"
  }`;
}

// "packs" names both the group and its opener leaf with different labels, so
// group labels get their own map instead of sharing the leaf one.
const NAV_GROUP_LABELS: Record<string, ReturnType<typeof msg>> = {
  players: msg`players`,
  packs: msg`packs`,
  more: msg`more`,
};

// Each leaf maps to its top-level item id so the active-link bar can sit under
// the group that owns the current page.
const LEAF_TO_TOP: Record<string, string> = {};
for (const top of NAV_TOP) {
  if (top.kind === "link") LEAF_TO_TOP[top.id] = top.id;
  else for (const id of top.items) LEAF_TO_TOP[id] = top.id;
}

const ALL_LEAVES = Object.values(NAV_LEAVES);

/* Country changes made while already on /maps or /snipes preserve that
   route's filters. Keep this reducer away from links into another route:
   `prev` is the current route's validated search, so using it for a
   skins -> maps link would copy every normalized skin default into the URL. */
function preserveSearchWithCountry(country: string) {
  return ((prev: Record<string, unknown>) => ({ ...prev, country })) as never;
}

function preserveSearchWithCountryOnFirstPage(country: string) {
  return ((prev: Record<string, unknown>) => ({ ...prev, country, page: 0 })) as never;
}

/* /maps validates a fully populated MapsSearch, while a nav link only needs
   the country and lets validateSearch supply the defaults. Cast the partial
   object instead of using a search reducer: a reducer would inherit unrelated
   params from whichever page the reader is leaving. */
export function freshMapsSearch(country: string) {
  return { country } as never;
}

/* The dev-tools menu, listed once and rendered by both the desktop dropdown
   and the phone drawer (it used to be the same eight links written out twice).
   The dropdown shows each ADMIN_TOOL_GROUPS group as a column; the drawer
   stacks them, two across within a group. `adminOnly` items need real admin; Chart Patterns and OG preview also
   show in plain dev mode. Kept `as const` for the same reason NAV_LEAVES is. */
const ADMIN_TOOLS = [
  { to: "/admin/todos", label: "Todos", accent: "#fde047", adminOnly: true, group: "Reports" },
  { to: "/admin/bug-reports", label: "Bug reports", accent: "#fca5a5", adminOnly: true, group: "Reports" },
  { to: "/admin/translation-reports", label: "Translations", accent: "#5eead4", adminOnly: true, group: "Reports" },
  { to: "/admin/players", label: "Players", accent: "#fb7185", adminOnly: true, group: "Players" },
  { to: "/admin/bridgers", label: "Bridgers", accent: "#fcd34d", adminOnly: true, group: "Players" },
  { to: "/admin/collections", label: "Collections", accent: "#f9a8d4", adminOnly: true, group: "Players" },
  { to: "/admin/live-backend", label: "Monitoring", accent: "#7dd3fc", adminOnly: true, group: "Site" },
  { to: "/valley", label: "Valley", accent: "#86efac", adminOnly: true, group: "Site" },
  { to: "/admin/r2", label: "R2", accent: "#67e8f9", adminOnly: true, group: "Site", search: { prefix: "replay-cache/" } },
  { to: "/admin/discord", label: "Discord", accent: "#a5b4fc", adminOnly: true, group: "Site" },
  { to: "/admin/mascot", label: "Ralsei", accent: "#c4b5fd", adminOnly: true, group: "Site" },
  { to: "/admin/dan-classifier", label: "Chart Patterns", accent: "#bef264", adminOnly: false, group: "Content" },
  { to: "/admin/disabled-charts", label: "Disabled charts", accent: "#fca5a5", adminOnly: true, group: "Content" },
  { to: "/admin/bbcode-images", label: "BBCode images", accent: "#fdba74", adminOnly: true, group: "Content" },
  { to: "/admin/og-preview", label: "OG preview", accent: "#fda4af", adminOnly: false, group: "Content" },
  { to: "/admin/dynamic-renders", label: "Dynamic renders", accent: "#e879f9", adminOnly: true, group: "Content" },
] as const;

const ADMIN_TOOL_GROUPS = ["Reports", "Players", "Site", "Content"] as const;

type AdminTool = (typeof ADMIN_TOOLS)[number];

function adminToolsFor(adminMode: boolean): AdminTool[] {
  return ADMIN_TOOLS.filter((tool) => adminMode || !tool.adminOnly);
}

function groupAdminTools(tools: AdminTool[]): { group: string; tools: AdminTool[] }[] {
  return ADMIN_TOOL_GROUPS
    .map((group) => ({ group, tools: tools.filter((tool) => tool.group === group) }))
    .filter((entry) => entry.tools.length > 0);
}

/* The r2 entry is the only one that carries search params, and TanStack types
   `search` per route, so it is passed through untyped rather than making every
   other entry declare an empty one. */
function adminToolSearch(tool: AdminTool): never | undefined {
  return "search" in tool ? (tool.search as never) : undefined;
}

/* The unread badge. It rides the Admin button and the one tool the count is
   about, so the menu does not have to be opened to know whether it is worth
   opening. Same pill the bug report board wears on its status tabs. */
function UnreadBadge({ count, className = "" }: { count: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-osu-red px-1 text-[9px] font-bold tabular-nums leading-none text-white ${className}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/* The account menu's Profile row, with the profile's tabs branching off its
   right side. A mouse opens them by hovering; the arrow is there for touch. */
function ProfileMenuRow({ username, onNavigate }: { username: string; onNavigate: () => void }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <div className={`flex items-stretch transition-colors hover:bg-osu-b4 hover:text-white ${open ? "bg-osu-b4 text-white" : "text-osu-l2"}`}>
        <Link
          to="/player/$username"
          params={{ username }}
          onClick={onNavigate}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 text-[11px] font-semibold"
          role="menuitem"
        >
          <UserRound className="h-3.5 w-3.5" />
          <Trans>Profile</Trans>
        </Link>
        <button
          type="button"
          /* A mouse already has the tabs open by the time it gets here. */
          onPointerUp={(event) => {
            if (event.pointerType !== "mouse") setOpen((current) => !current);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            setOpen((current) => !current);
          }}
          className="flex w-9 shrink-0 cursor-pointer items-center justify-center"
          aria-label={t`Profile tabs`}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <ChevronRight className="h-3.5 w-3.5 opacity-70" strokeWidth={2.5} />
        </button>
      </div>
      {open ? (
        <div className="absolute left-full top-0 -mt-px pl-1" role="menu" aria-label={t`Profile tabs`}>
          <div className="w-40 overflow-hidden rounded-lg border border-osu-b3/50 bg-osu-b5 shadow-xl">
            {PLAYER_TABS.map((tab) => (
              <Link
                key={tab}
                to={PLAYER_TAB_ROUTES[tab]}
                params={{ username }}
                state={playerTabScrollState}
                resetScroll={false}
                onClick={onNavigate}
                className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 transition-colors hover:bg-osu-b4 hover:text-white"
                role="menuitem"
              >
                <PlayerTabIcon tab={tab} className="h-3.5 w-3.5 shrink-0" />
                {i18n._(getPlayerTabLabelMsg(tab))}
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* Its drawer counterpart: the tabs unfold underneath. */
function MobileProfileMenuRow({ username, onNavigate }: { username: string; onNavigate: () => void }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex items-stretch">
        <Link
          to="/player/$username"
          params={{ username }}
          onClick={onNavigate}
          className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
        >
          <UserRound className="h-3.5 w-3.5 shrink-0 opacity-75" />
          <Trans>Profile</Trans>
        </Link>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="flex w-10 shrink-0 cursor-pointer items-center justify-center text-osu-f1 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
          aria-label={t`Profile tabs`}
          aria-expanded={open}
        >
          <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? "rotate-180" : ""}`} strokeWidth={2.2} />
        </button>
      </div>
      {open
        ? PLAYER_TABS.map((tab) => (
            <Link
              key={tab}
              to={PLAYER_TAB_ROUTES[tab]}
              params={{ username }}
              state={playerTabScrollState}
              resetScroll={false}
              onClick={onNavigate}
              className="flex items-center gap-2.5 py-2 pl-9 pr-3 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
            >
              <PlayerTabIcon tab={tab} className="h-3.5 w-3.5 shrink-0 opacity-75" />
              {i18n._(getPlayerTabLabelMsg(tab))}
            </Link>
          ))
        : null}
    </>
  );
}

export function Nav() {
  const { t, i18n } = useLingui();
  const locale = useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const [mobileCountryOpen, setMobileCountryOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [discordBranchOpen, setDiscordBranchOpen] = useState(false);
  useEffect(() => {
    if (!openGroup) setDiscordBranchOpen(false);
  }, [openGroup]);
  const [mobileOpenGroups, setMobileOpenGroups] = useState<Set<string>>(() => new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fallbackCountry = useSelectedCountry();
  const setSelectedCountry = useAppStore((state) => state.setSelectedCountry);
  const routeCountry = readCountryFromSearchStr(location.searchStr);
  const selectedCountry = routeCountry ?? fallbackCountry;
  const liveBackendConfigured = isLiveBackendConfigured();
  const viewerCountryCode = auth.viewer?.countryCode?.trim().toUpperCase() || null;
  // Only offer the one-click country switch when the viewer's country is one the
  // backend actually tracks, so the destination view has data. When the live
  // backend isn't configured there's no track list, so any supported country goes.
  const viewerCountryTracked = Boolean(
    viewerCountryCode
      && !isGlobalScope(viewerCountryCode)
      && isSupportedCountryCode(viewerCountryCode)
      && (!liveBackendConfigured || getCachedCountryTier(viewerCountryCode) != null),
  );
  // Resolves the country's feature tier (cached per country, so a switch
  // between two already-seen countries never flickers the Snipes tab).
  const { featureTier: selectedCountryFeatureTier } = useCountryWarming(selectedCountry);
  const devMode = auth.canUseDevFeatures;
  const adminMode = auth.canUseAdminFeatures;
  const devToolsLabel = adminMode ? "Admin" : (
    <img src="/images/icons/ninja.svg" alt="Ninja" draggable={false} className="h-4 w-4" />
  );
  const devToolsTitle = adminMode ? "Admin tools" : "Dev tools";
  const adminTools = adminToolsFor(adminMode);
  // Reporters answering a thread are the one admin surface that goes stale
  // silently, so the button says so before it is opened.
  const bugReportAlert = useBugReportAlert(adminMode);
  const adminAlertCount = bugReportAlert.count;
  const adminAlertTitle = bugReportAlert.count ? `${bugReportAlert.count} unread bug report${bugReportAlert.count === 1 ? "" : "s"}` : "";
  // The other direction: an answer the owner chose to notify the viewer about.
  // It rides their own avatar, and /report is what clears it.
  const replyAlert = useReplyAlert(Boolean(auth.viewer));
  // supporters manage their look there; for everyone else it is the way in, so it says what is inside
  const viewerIsSupporter = useViewerIsSupporter(auth.viewer?.id);
  /* The way in to /support for everyone who is not a supporter yet, signed in
     or not. Before this the footer pill and the account menu were the only
     links, and the payment page got well under 1% of visitors. */
  /* Supporters never see it. Their status is only known in the browser, so
     for a signed-in viewer it waits for hydration instead of rendering on the
     server and then vanishing. */
  const hydrated = useHasHydrated();
  const supporterStatusKnown = !auth.viewer || hydrated;
  const showSupportLink = supporterStatusKnown && !viewerIsSupporter && !location.pathname.startsWith("/support");
  const openSupportFromNav = () => track("support_page_open", { source: "nav" });
  const returnTo = `${location.pathname}${location.searchStr}`;
  const loginHref = `/api/auth/osu?next=${encodeURIComponent(returnTo)}`;
  const logoutHref = `/api/auth/logout?next=${encodeURIComponent(returnTo)}`;
  // When the server is off, Snipes is always shown. Otherwise it shows for
  // Global and for a live or snipes country, and also while the tier is still
  // unknown: the server render and the hydration render never know it (it is
  // cached in this browser), and most countries visited are live, so it stays
  // put there and only leaves for a country known not to be live.
  const showSnipesLink = !liveBackendConfigured
    || isGlobalScope(selectedCountry)
    || selectedCountryFeatureTier == null
    || selectedCountryFeatureTier === "live"
    || selectedCountryFeatureTier === "snipes";
  const navLabel = (id: NavLeafId) => (devMode && DEV_NAV_LABELS[id]) || NAV_LABELS[id];
  const isLeafVisible = (leaf: NavLeaf) => {
    if (leaf.id === "snipes") return showSnipesLink;
    return true;
  };
  const visibleLeaves = ALL_LEAVES.filter(isLeafVisible);
  const topPlaysRange = useAppStore((state) => state.topPlaysRangeByCountry[selectedCountry] ?? "7d");
  const snipesFilters = useAppStore((state) => state.snipesFiltersByCountry[selectedCountry] ?? DEFAULT_SNIPES_FILTERS);
  const topPlaysRangeForLink = hydrated && topPlaysRange !== "7d" ? topPlaysRange : "7d";
  const snipesFiltersForLink = hydrated ? snipesFilters : DEFAULT_SNIPES_FILTERS;
  const settingsActive = location.pathname.startsWith("/settings");
  const leafMatches = (l: NavLeaf) => location.pathname.startsWith(l.to === "/" ? "/__home" : l.to)
    || ("also" in l && location.pathname.startsWith(l.also));
  const current = visibleLeaves.find(leafMatches) ||
    (location.pathname === "/" ? NAV_LEAVES.home : location.pathname.startsWith("/player") || location.pathname.startsWith("/team/") || settingsActive || (location.pathname === "/snipes" && !showSnipesLink) ? null : visibleLeaves[0]);
  // The active page's top-level item; the indicator bar sits under this.
  const activeTopId = current ? (LEAF_TO_TOP[current.id] ?? null) : null;

  // Active-link indicator: single always-mounted bar, measured from the
  // active link's rect. Replaces an earlier Framer Motion `layoutId` shared
  // layout animation that crashed the React tree on rapid nav clicks when a
  // remount happened mid-spring.
  const linksContainerRef = useRef<HTMLDivElement>(null);
  const adminMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const mobileAccountMenuRef = useRef<HTMLDivElement>(null);
  const restoreMenuAfterSettingsCloseRef = useRef(false);
  // Keyed by top-level item id (home link + group triggers); used to measure
  // the active-link indicator bar.
  const linkRefs = useRef<Map<string, HTMLElement>>(new Map());
  const closeGroupTimer = useRef<number | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement | null>(null);
  const [dimHeight, setDimHeight] = useState(0);
  const [barRect, setBarRect] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const id = activeTopId;
      const container = linksContainerRef.current;
      if (!id || !container) {
        setBarRect(null);
        return;
      }
      const link = linkRefs.current.get(id);
      if (!link) {
        setBarRect(null);
        return;
      }
      const c = container.getBoundingClientRect();
      const l = link.getBoundingClientRect();
      setBarRect({ left: l.left - c.left + 8, width: Math.max(0, l.width - 16) });
    };
    measure();
    const container = linksContainerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    linkRefs.current.forEach((el) => ro.observe(el));
    let cancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [activeTopId]);

  // Size the dim band to the open dropdown so only the menu area darkens, not
  // the whole page. Stored as the band height BELOW the 60px navbar, with a bit
  // of extra room so the gradient fades out past the last item before its
  // accent line. Left at its last value while closing so it fades out cleanly.
  useLayoutEffect(() => {
    if (!openGroup) return;
    const el = dropdownRef.current;
    if (!el) return;
    // Measured from the band's own top, which is the navbar's height at the
    // current UI scale.
    const bandTop = dimRef.current?.getBoundingClientRect().top ?? 60;
    // An open Discord flyout can reach below the menu's last row.
    const flyout = el.querySelector("[data-nav-flyout]");
    const bottom = Math.max(el.getBoundingClientRect().bottom, flyout?.getBoundingClientRect().bottom ?? 0);
    setDimHeight(Math.max(0, Math.ceil(bottom - bandTop) + 22));
  }, [openGroup, discordBranchOpen]);

  const selectedIsGlobal = isGlobalScope(selectedCountry);
  const selectedIsRegion = isRegionScope(selectedCountry);
  // A CSS background can't onError-fall-back like <img>, so source the flag from
  // flagcdn (universal coverage, incl. countries osu! lacks e.g. Curaçao) rather
  // than osu!'s set, whose missing PNGs would leave the nav crest blank.
  const flagBackground = getCountryFlagGradient(selectedCountry)
    ?? `url(${getCountryFlagLargeUrl(selectedCountry)}) center/cover no-repeat`;
  const unmirrorFlag = UNMIRRORED_CREST_FLAGS.has(selectedCountry);

  useDynamicFavicon(selectedCountry);

  useEffect(() => {
    if (routeCountry && routeCountry !== fallbackCountry) {
      setSelectedCountry(routeCountry);
    }
  }, [fallbackCountry, routeCountry, setSelectedCountry]);

  // Close drawer on route change
  useEffect(() => {
    restoreMenuAfterSettingsCloseRef.current = false;
    setMenuOpen(false);
    setAdminMenuOpen(false);
    setUserMenuOpen(false);
    setMobileAccountOpen(false);
    setOpenGroup(null);
    setSettingsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) {
      setMobileAccountOpen(false);
      setMobileCountryOpen(false);
    }
  }, [menuOpen]);

  // The account links expand inside the drawer's scroll flow. Bring their
  // lower edge into view on short phones, where the browser's bottom toolbar
  // can otherwise leave the newly opened links below the visible viewport.
  useEffect(() => {
    if (!mobileAccountOpen) return;
    const frame = requestAnimationFrame(() => {
      mobileAccountMenuRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [mobileAccountOpen]);

  // When the drawer opens, expand whichever group owns the current page so the
  // active item is visible without a tap.
  useEffect(() => {
    if (menuOpen && activeTopId) {
      setMobileOpenGroups((prev) => (prev.has(activeTopId) ? prev : new Set(prev).add(activeTopId)));
    }
  }, [menuOpen, activeTopId]);

  useEffect(() => {
    if (!adminMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && adminMenuRef.current?.contains(target)) return;
      setAdminMenuOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [adminMenuOpen]);

  useEffect(() => {
    if (!userMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && userMenuRef.current?.contains(target)) return;
      setUserMenuOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [userMenuOpen]);

  // Nav group dropdowns: close on outside click or Escape.
  useEffect(() => {
    if (!openGroup) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && linksContainerRef.current?.contains(target)) return;
      setOpenGroup(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenGroup(null);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openGroup]);

  useEffect(() => () => {
    if (closeGroupTimer.current) clearTimeout(closeGroupTimer.current);
  }, []);

  // Prevent body scroll when drawer is open. Defer the layout-invalidating
  // style write by two rAFs so the drawer's transform transition gets a clean
  // first frame on the compositor before we trigger a full-document restyle
  // (otherwise the first frame stutters on mid-tier Android browsers).
  useEffect(() => {
    if (menuOpen) {
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          document.body.style.overflow = "hidden";
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
        document.body.style.overflow = "";
      };
    }
    document.body.style.overflow = "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  // Per-leaf search params. Routes like /maps and /snipes have many required
  // search fields; validateSearch fills the rest from defaults at runtime.
  const linkSearch = (id: NavLeafId) => {
    switch (id) {
      case "home":
      case "tracker":
        return { country: selectedCountry };
      case "rankings":
        return { country: selectedCountry, page: 1 };
      case "top-plays":
        return { country: selectedCountry, range: topPlaysRangeForLink };
      case "maps":
        return freshMapsSearch(selectedCountry);
      case "snipes":
        return { country: selectedCountry, ...snipesFiltersForLink, page: 0 };
      default:
        return undefined;
    }
  };

  const openGroupNow = (id: string) => {
    if (closeGroupTimer.current) {
      clearTimeout(closeGroupTimer.current);
      closeGroupTimer.current = null;
    }
    setOpenGroup(id);
  };

  const scheduleCloseGroup = () => {
    if (closeGroupTimer.current) clearTimeout(closeGroupTimer.current);
    closeGroupTimer.current = window.setTimeout(() => setOpenGroup(null), 120);
  };

  /* A group whose own name is also a destination navigates on click and only
     opens on hover, so making Packs a dropdown does not cost it its tab. */
  const handleGroupTriggerClick = (top: Extract<NavTop, { kind: "group" }>) => {
    if (top.id === "players") {
      setOpenGroup(null);
      navigate({ to: "/rankings", search: { country: selectedCountry, page: 1 } });
      return;
    }
    if (top.id === "packs") {
      setOpenGroup(null);
      navigate({ to: "/packs" });
      return;
    }

    openGroupNow(top.id);
  };

  const toggleMobileGroup = (id: string) =>
    setMobileOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderMobileLink = (leaf: NavLeaf, opts?: { nested?: boolean; label?: string }) => (
    <Link
      key={leaf.id}
      to={leaf.to}
      search={linkSearch(leaf.id)}
      preload={leaf.id === "tracker" ? false : "intent"}
      onClick={() => setMenuOpen(false)}
      draggable={false}
      className={`flex items-center gap-3 border-l-3 py-3 text-sm font-medium capitalize transition-colors duration-[120ms] ${
        opts?.nested ? "pl-9 pr-5 text-[13px]" : "px-5"
      } ${
        current?.id === leaf.id
          ? "border-osu-yellow bg-osu-pink/10 text-white"
          : "border-transparent text-osu-pink-light hover:bg-osu-b4/50 hover:text-white"
      }`}
    >
      {opts?.label ?? i18n._(navLabel(leaf.id))}
    </Link>
  );

  /* One tab in the desktop row. Also what a group renders as once everything
     but one of its leaves is gated away: a dropdown holding a single item is a
     link wearing a chevron, so it falls back to the group's own name pointing
     at the page that is left. */
  const renderTopLink = (topId: string, leaf: NavLeaf, label: string) => (
    <Link
      key={topId}
      ref={(el: HTMLAnchorElement | null) => {
        if (el) linkRefs.current.set(topId, el);
        else linkRefs.current.delete(topId);
      }}
      to={leaf.to}
      search={linkSearch(leaf.id)}
      preload={leaf.id === "tracker" ? false : "intent"}
      draggable={false}
      className={`relative px-2.5 py-[19px] text-[12px] font-semibold capitalize whitespace-nowrap transition-colors duration-[120ms] ${
        activeTopId === topId ? "text-white" : "text-osu-pink-light hover:text-white"
      }`}
    >
      {label}
    </Link>
  );

  // Stored players answer this without an osu! call; the API is only asked when
  // the name belongs to nobody we track (see lib/player-search).
  const handleSearch = (q: string) => searchPlayers(q);

  const handleCountrySelect = (country: string) => {
    setSelectedCountry(country);
    setMenuOpen(false);

    if (location.pathname === "/") {
      navigate({ to: "/", search: { country }, replace: true });
      return;
    }
    if (location.pathname === "/rankings") {
      // Keep whichever board the reader is on: dropping tab/keys/axis here
      // would silently bounce them from the skill leaderboard back to pp.
      navigate({
        to: "/rankings",
        search: ((prev: Record<string, unknown>) => ({ ...prev, country, page: 1 })) as never,
        replace: true,
      });
      return;
    }
    if (location.pathname === "/top-plays") {
      // Keep the reader's sort and keymode across countries.
      navigate({
        to: "/top-plays",
        search: ((prev: Record<string, unknown>) => ({ ...prev, country, range: topPlaysRangeForLink })) as never,
        replace: true,
      });
      return;
    }
    if (location.pathname === "/tracker") {
      navigate({ to: "/tracker", search: { country, page: undefined }, replace: true });
      return;
    }
    // For /snipes and /maps reuse route search via the reducer form
    // (see preserveSearchWithCountry for why we cast). Maps resets page
    // because other routes also use `page` with different expectations.
    if (location.pathname === "/snipes") {
      navigate({ to: "/snipes", search: preserveSearchWithCountry(country), replace: true });
      return;
    }
    if (location.pathname === "/recommendations") {
      // Recommendations are global; changing country only updates the app shell.
      return;
    }
    if (location.pathname === "/maps") {
      navigate({ to: "/maps", search: preserveSearchWithCountryOnFirstPage(country), replace: true });
    }
  };

  const handleSettingsClose = () => {
    setSettingsOpen(false);
    if (restoreMenuAfterSettingsCloseRef.current) {
      restoreMenuAfterSettingsCloseRef.current = false;
      setMenuOpen(true);
    }
  };

  const handleSettingsBackdropClose = () => {
    restoreMenuAfterSettingsCloseRef.current = false;
    setSettingsOpen(false);
    setMenuOpen(false);
  };

  return (
    <>
      {/* osu!-style dim behind an open nav dropdown: a band only as tall as the
          menu, dark under the navbar and fading to transparent, capped by a
          themed accent line marking its end. Sits below the header (z-50) so the
          bar and dropdown stay bright, and above the full-viewport game tables
          (z-40) so it blurs them too. */}
      <div
        ref={dimRef}
        className={`fixed inset-x-0 top-[60px] z-[45] bg-gradient-to-b from-black/25 via-black/40 to-black/55 backdrop-blur-md transition-opacity duration-150 ${
          openGroup ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        style={{ height: dimHeight }}
        onClick={() => setOpenGroup(null)}
        aria-hidden
      >
        <div className="absolute inset-x-0 bottom-0 h-px bg-osu-pink/40" />
      </div>
      {/* This header used to carry translate="no" as crash armor: browser
          auto-translate rewraps the trigger labels in <font> nodes and React's
          next commit over them threw NotFoundError. dom-translate-guard.ts
          absorbs that now, and the nav labels are the first thing a translated
          visitor needs, so the whole header stays translatable. */}
      <header className="fixed top-0 left-0 right-0 z-50">
      <div className="absolute inset-0 bg-osu-b6">
        <img
          src="/images/layout/nav2-background-hue0.webp"
          alt=""
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover opacity-50"
          style={{ filter: `saturate(var(--theme-sat))` }}
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ backgroundColor: "hsl(calc(var(--theme-hue) * 1deg) calc(55% * var(--theme-sat)) 22% / 0.35)" }}
        />
      </div>
      <div className="absolute inset-0 bg-[#111]/60" />
      <div
        className="absolute inset-0 pointer-events-none mix-blend-hue"
        style={{
          backgroundColor: "hsl(calc(var(--theme-hue) * 1deg) calc(100% * var(--theme-sat)) 50%)",
          opacity: "var(--theme-hue-mix, 0)",
        }}
      />
      <div className="absolute bottom-0 left-0 right-0 h-px bg-osu-pink/20" />
      <nav
        className="relative flex items-center justify-between h-[60px] px-4 sm:px-5 max-w-[1200px] mx-auto select-none"
        onDragStart={(event) => event.preventDefault()}
      >
        <div className="flex items-center gap-1">
          <motion.div
            className="cursor-pointer mr-2"
            whileHover={{ scale: 1.11 }}
            transition={{ duration: 0.1 }}
          >
            <Link to="/" search={{ country: selectedCountry }} preload="intent" draggable={false} className="flex items-center gap-2">
              <div className="relative w-9 h-9 rounded-full shadow-md ring-1 ring-white/15 overflow-hidden transition-all duration-300">
                {selectedIsGlobal ? (
                  <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-osu-pink/35 to-osu-b6">
                    <Globe className="h-5 w-5 text-osu-pink-light" strokeWidth={2.2} />
                  </div>
                ) : selectedIsRegion ? (
                  <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-osu-pink/35 to-osu-b6">
                    <RegionIcon code={selectedCountry} className="h-[22px] w-[22px] text-osu-pink-light" />
                  </div>
                ) : (
                  <>
                    {/* Dimmed flag base */}
                    <div
                      className="absolute inset-0"
                      style={{
                        background: flagBackground,
                        filter: "brightness(0.45) saturate(0.75)",
                      }}
                    />
                    {/* Bright flag clipped to arrow shape (clipping mask + outer glow) */}
                    <div
                      className="absolute inset-0"
                      style={{
                        background: unmirrorFlag ? undefined : flagBackground,
                        maskImage: "url(/images/notes/arrow-left-pink.png)",
                        WebkitMaskImage: "url(/images/notes/arrow-left-pink.png)",
                        maskSize: "62%",
                        WebkitMaskSize: "62%",
                        maskRepeat: "no-repeat",
                        WebkitMaskRepeat: "no-repeat",
                        maskPosition: "center",
                        WebkitMaskPosition: "center",
                        transform: "scaleX(-1)",
                        filter: [
                          "brightness(1.4)",
                          "saturate(1.45)",
                          "drop-shadow(1.5px 0 0 rgba(0,0,0,0.95))",
                          "drop-shadow(-1.5px 0 0 rgba(0,0,0,0.95))",
                          "drop-shadow(0 1.5px 0 rgba(0,0,0,0.95))",
                          "drop-shadow(0 -1.5px 0 rgba(0,0,0,0.95))",
                          "drop-shadow(0 0 4px rgba(255,255,255,0.45))",
                        ].join(" "),
                      }}
                    >
                      {unmirrorFlag && (
                        <div
                          className="absolute inset-0"
                          style={{ background: flagBackground, transform: "scaleX(-1)" }}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
              <span className="mode-icon text-osu-pink text-lg" title="mania">{"\ue802"}</span>
            </Link>
          </motion.div>

          {/* Desktop nav links */}
          <div ref={linksContainerRef} className="relative hidden lg:flex items-center gap-1">
            {NAV_TOP.map((top) => {
              if (top.kind === "link") {
                const leaf = NAV_LEAVES[top.id];
                if (!isLeafVisible(leaf)) return null;
                return renderTopLink(top.id, leaf, i18n._(navLabel(leaf.id)));
              }

              const groupItems = top.items.map((id) => NAV_LEAVES[id]).filter(isLeafVisible);
              if (groupItems.length === 0) return null;
              if (groupItems.length === 1) return renderTopLink(top.id, groupItems[0], i18n._(NAV_GROUP_LABELS[top.id]));
              const open = openGroup === top.id;
              return (
                <div
                  key={top.id}
                  className="relative"
                  onMouseEnter={() => openGroupNow(top.id)}
                  onMouseLeave={scheduleCloseGroup}
                >
                  <button
                    type="button"
                    ref={(el: HTMLButtonElement | null) => {
                      if (el) linkRefs.current.set(top.id, el);
                      else linkRefs.current.delete(top.id);
                    }}
                    onClick={() => handleGroupTriggerClick(top)}
                    className={`relative flex cursor-pointer items-center gap-1 px-2.5 py-[19px] text-[12px] font-semibold capitalize whitespace-nowrap transition-colors duration-[120ms] ${
                      activeTopId === top.id || open ? "text-white" : "text-osu-pink-light hover:text-white"
                    }`}
                    aria-haspopup="menu"
                    aria-expanded={open}
                  >
                    {i18n._(NAV_GROUP_LABELS[top.id])}
                    <ChevronDown
                      className={`h-3 w-3 opacity-70 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
                      strokeWidth={2.5}
                    />
                  </button>
                  {open && (
                    <div
                      ref={dropdownRef}
                      className="absolute left-0 top-full z-[70] flex min-w-[150px] flex-col whitespace-nowrap pt-1 pb-2"
                      role="menu"
                    >
                      {groupItems.map((leaf) => {
                        const itemActive = current?.id === leaf.id;
                        if (leaf.id === "discord") {
                          return (
                            <div
                              key={leaf.id}
                              className="relative self-start"
                              onMouseEnter={() => setDiscordBranchOpen(true)}
                              onMouseLeave={() => setDiscordBranchOpen(false)}
                              onFocus={() => setDiscordBranchOpen(true)}
                            >
                              <Link
                                to={leaf.to}
                                onClick={() => setOpenGroup(null)}
                                draggable={false}
                                role="menuitem"
                                aria-haspopup="menu"
                                className={`${dropdownItemClass(itemActive)} flex items-center gap-1.5`}
                              >
                                {i18n._(navLabel(leaf.id))}
                                <ChevronRight className="h-3.5 w-3.5 opacity-70" strokeWidth={2.5} />
                              </Link>
                              {/* Bot and Servers branch off right next to the
                                  Discord row and run downward; the dim band grows
                                  to cover them. */}
                              {discordBranchOpen ? (
                              <div data-nav-flyout className="absolute left-full top-0 -ml-2 flex flex-col" role="menu">
                                {DISCORD_BRANCHES.map((branch) => (
                                  <Link
                                    key={branch.to}
                                    to={branch.to}
                                    onClick={() => setOpenGroup(null)}
                                    draggable={false}
                                    role="menuitem"
                                    className={dropdownItemClass(location.pathname.startsWith(branch.to))}
                                  >
                                    {i18n._(branch.label)}
                                  </Link>
                                ))}
                              </div>
                              ) : null}
                            </div>
                          );
                        }
                        return (
                          <Link
                            key={leaf.id}
                            to={leaf.to}
                            search={linkSearch(leaf.id)}
                            preload={leaf.id === "tracker" ? false : "intent"}
                            onClick={() => setOpenGroup(null)}
                            draggable={false}
                            role="menuitem"
                            className={dropdownItemClass(itemActive)}
                          >
                            {i18n._(navLabel(leaf.id))}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {barRect && (
              <motion.div
                className="absolute bottom-0 h-[3px] rounded-full bg-osu-yellow pointer-events-none"
                initial={false}
                animate={{ left: barRect.left, width: barRect.width }}
                transition={{ type: "spring", stiffness: 500, damping: 35 }}
              />
            )}
          </div>
        </div>

        {/* Desktop search + dev tools. The bar needs about 1,170px with the
            full-width picker and search, so the desktop layout starts at lg
            and the two stay narrow until xl. */}
        <div className="hidden lg:flex items-center gap-2 ml-3">
          {devMode && (
            <>
              <div ref={adminMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setAdminMenuOpen((open) => !open)}
                  className="relative px-2 py-1 rounded-lg bg-osu-yellow/15 text-[10px] text-osu-yellow font-semibold whitespace-nowrap hover:bg-osu-yellow/25 transition-colors cursor-pointer border border-osu-yellow/30"
                  title={adminAlertTitle ? `${devToolsTitle} - ${adminAlertTitle}` : devToolsTitle}
                  aria-haspopup="menu"
                  aria-expanded={adminMenuOpen}
                >
                  {devToolsLabel}
                  {adminAlertCount ? <UnreadBadge count={adminAlertCount} className="-right-1.5 -top-1.5" /> : null}
                </button>
                {adminMenuOpen && (
                  /* One column per group, side by side: a single list ran most
                     of the way down the page, and stacked groups in a grid
                     read as a wall of cells. */
                  <div
                    className="absolute right-0 top-full mt-2 flex rounded-lg bg-osu-b5 border border-osu-b3/50 shadow-xl overflow-hidden z-[80]"
                    role="menu"
                  >
                    {groupAdminTools(adminTools).map(({ group, tools }, groupIndex) => (
                      <div key={group} className={`min-w-[132px] py-2 ${groupIndex > 0 ? "border-l border-white/[0.07]" : ""}`}>
                        <div className="px-3 pb-1 text-[11px] text-osu-f1">{group}</div>
                        {tools.map((tool) => (
                          <Link
                            key={tool.to}
                            to={tool.to}
                            search={adminToolSearch(tool)}
                            onClick={() => setAdminMenuOpen(false)}
                            style={{ "--admin-tool-accent": tool.accent } as CSSProperties}
                            className="admin-tool-link relative block whitespace-nowrap px-3 py-1.5 pr-7 text-[12px] font-semibold transition-colors"
                            role="menuitem"
                          >
                            {tool.label}
                            {tool.to === "/admin/bug-reports" && bugReportAlert.count ? (
                              <UnreadBadge count={bugReportAlert.count} className="right-2 top-1/2 -translate-y-1/2" />
                            ) : null}
                          </Link>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          {auth.viewer || auth.loginAvailable ? (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((open) => !open)}
                data-supporter-welcome-target
                className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full ring-1 ring-osu-b3/60 text-osu-pink-light transition hover:ring-osu-pink/60 cursor-pointer"
                title={
                  replyAlert.count
                    ? t`${plural(replyAlert.count, { one: "# new reply", other: "# new replies" })} on your reports`
                    : auth.viewer ? t`Signed in as ${auth.viewer.username}` : t`Account`
                }
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
              >
                {auth.viewer ? (
                  <Avatar url={auth.viewer.avatarUrl} userId={auth.viewer.id} size={32} />
                ) : (
                  <GuestAvatar className="h-full w-full" />
                )}
              </button>
              {replyAlert.count ? (
                <UnreadBadge count={replyAlert.count} className="-right-1 -top-1 z-[1]" />
              ) : null}
              {userMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-44 rounded-lg bg-osu-b5 border border-osu-b3/50 shadow-xl z-[80]"
                  role="menu"
                >
                  {auth.viewer ? (
                    <>
                      <div className="px-3 py-2 border-b border-osu-b3/30">
                        <div className="text-[10px] font-medium text-osu-l3 leading-tight"><Trans>Signed in as</Trans></div>
                        <div className="flex items-center gap-1.5">
                          <UsernameText username={auth.viewer.username} userId={auth.viewer.id} className="min-w-0 flex-1 truncate text-[12px] font-semibold text-white" />
                          {viewerCountryTracked && viewerCountryCode ? (
                            <button
                              type="button"
                              onClick={() => {
                                handleCountrySelect(viewerCountryCode);
                                setUserMenuOpen(false);
                              }}
                              title={t`Switch to ${displayCountryName(viewerCountryCode, locale)}`}
                              aria-label={t`Switch country to ${displayCountryName(viewerCountryCode, locale)}`}
                              className="-my-1 flex shrink-0 items-center justify-center rounded-md p-1 transition-colors hover:bg-osu-b3/70 cursor-pointer"
                            >
                              <CountryFlag code={viewerCountryCode} size="md" decorative />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <ProfileMenuRow username={auth.viewer.username} onNavigate={() => setUserMenuOpen(false)} />
                      <Link
                        to="/my-stats"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        <Trans>My Stats</Trans>
                      </Link>
                      <Link
                        to="/goals"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <Target className="h-3.5 w-3.5" />
                        <Trans>Goals</Trans>
                      </Link>
                      <Link
                        to="/dynamic-renders"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <Trans>Dynamic Renders</Trans>
                      </Link>
                      <Link
                        to="/supporter"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <Heart className={`h-3.5 w-3.5 ${viewerIsSupporter ? "" : "fill-osu-pink text-osu-pink"}`} />
                        {viewerIsSupporter ? <Trans>Supporter</Trans> : <Trans>Supporter perks</Trans>}
                      </Link>
                      <Link
                        to="/workshop"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <Brush className="h-3.5 w-3.5" />
                        <Trans>Workshop</Trans>
                      </Link>
                      {/* Logout is a POST (the route rejects GET), so it needs a
                          form; `contents` keeps the button laid out as if it
                          were still a direct child of the menu. */}
                      <form method="post" action={logoutHref} className="contents">
                        <button
                          type="submit"
                          className="flex w-full items-center gap-2 border-t border-osu-b3/30 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                          role="menuitem"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <Trans>Logout</Trans>
                        </button>
                      </form>
                    </>
                  ) : (
                    <>
                      <div className="px-3 py-2 border-b border-osu-b3/30 text-[12px] font-semibold text-white">
                        <Trans>Not signed in</Trans>
                      </div>
                      <a
                        href={loginHref}
                        className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <Trans>Log in with osu!</Trans>
                      </a>
                    </>
                  )}
                  {/* Outside the signed-in branch on purpose: most people hit
                      a bug before they ever log in, and the form takes a report
                      or feedback either way. */}
                  <Link
                    to="/report"
                    search={{ from: location.pathname === "/report" ? undefined : location.pathname }}
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 rounded-b-[7px] border-t border-osu-b3/30 px-3 py-2 text-[11px] font-semibold text-osu-l2 hover:bg-osu-b4 hover:text-white transition-colors"
                    role="menuitem"
                  >
                    <Bug className="h-3.5 w-3.5" />
                    <Trans>Bugs and feedback</Trans>
                    {replyAlert.count ? (
                      <span className="relative ml-auto inline-flex">
                        <UnreadBadge count={replyAlert.count} className="static" />
                      </span>
                    ) : null}
                  </Link>
                </div>
              )}
            </div>
          ) : null}
          <CountrySelector className="max-w-36 xl:max-w-52" selectedCountry={selectedCountry} onSelect={handleCountrySelect} showGlobal={liveBackendConfigured} />
          <SearchInput
            className="w-32 xl:w-52"
            placeholder={t`find player...`}
            onSearch={handleSearch}
            onSearchOsu={searchPlayersOnOsu}
            onSelect={(u) => navigate({
              to: "/player/$username",
              params: { username: u.username },
              state: showPlayerCountryFlagState,
            })}
          />
          <button
            type="button"
            onClick={() => {
              restoreMenuAfterSettingsCloseRef.current = false;
              setSettingsOpen((open) => !open);
            }}
            className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
              settingsOpen || settingsActive
                ? "bg-osu-pink/20 text-white"
                : "text-osu-pink-light hover:bg-osu-b3/50 hover:text-white"
            }`}
            title={t`Settings`}
            aria-label={t`Settings`}
            onPointerEnter={preloadSettingsPanel}
            onFocus={preloadSettingsPanel}
            onPointerDown={preloadSettingsPanel}
            aria-expanded={settingsOpen}
          >
            <Settings className="h-5 w-5" strokeWidth={2.1} />
          </button>
          <ThemePicker />
          {showSupportLink ? (
            <Link
              to="/support"
              onClick={openSupportFromNav}
              draggable={false}
              title={t`Support`}
              aria-label={t`Support`}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-osu-pink-light transition-colors hover:bg-osu-b3/50 hover:text-white"
            >
              <SupporterMark className="h-5 w-5" />
            </Link>
          ) : null}
        </div>

        <button
          className="lg:hidden flex items-center justify-center w-9 h-9 rounded-lg hover:bg-osu-b3/50 transition-colors cursor-pointer"
          onClick={() => {
            restoreMenuAfterSettingsCloseRef.current = false;
            setMenuOpen(!menuOpen);
          }}
          aria-label={t`Toggle menu`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-5 h-5 text-osu-pink-light">
            {menuOpen ? (
              <>
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </>
            ) : (
              <>
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="17" x2="20" y2="17" />
              </>
            )}
          </svg>
        </button>
      </nav>

      {/* Mobile drawer — pure CSS transitions for compositor-thread animation */}
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-[55] bg-black/60 lg:hidden transition-opacity duration-200 ease-out ${
          menuOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={() => setMenuOpen(false)}
        style={{ top: scaledPx(60) }}
        aria-hidden={!menuOpen}
      />
      {/* Drawer panel. Closed, it is invisible as well as moved off screen:
          browsers without the CSS translate property (Chrome < 104) ignore
          translate-x-full and left it covering the page. */}
      <div
        className={`fixed top-[60px] right-0 h-[calc(100dvh-60px)] w-64 bg-osu-b5 z-[60] lg:hidden border-l border-osu-b3/30 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] transform-gpu will-change-transform transition-[transform,translate,visibility] duration-250 ease-out ${
          menuOpen ? "translate-x-0" : "invisible translate-x-full pointer-events-none"
        }`}
        aria-hidden={!menuOpen}
      >
              <div className="py-2">
                {NAV_TOP.map((top) => {
                  if (top.kind === "link") {
                    if (!isLeafVisible(NAV_LEAVES[top.id])) return null;
                    return renderMobileLink(NAV_LEAVES[top.id]);
                  }
                  const groupItems = top.items.map((id) => NAV_LEAVES[id]).filter(isLeafVisible);
                  if (groupItems.length === 0) return null;
                  if (groupItems.length === 1) return renderMobileLink(groupItems[0], { label: i18n._(NAV_GROUP_LABELS[top.id]) });
                  const expanded = mobileOpenGroups.has(top.id);
                  return (
                    <div key={top.id}>
                      <button
                        type="button"
                        onClick={() => toggleMobileGroup(top.id)}
                        aria-expanded={expanded}
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 border-l-3 px-5 py-3 text-sm font-medium capitalize transition-colors duration-[120ms] ${
                          activeTopId === top.id
                            ? "border-osu-yellow text-white"
                            : "border-transparent text-osu-pink-light hover:bg-osu-b4/50 hover:text-white"
                        }`}
                      >
                        <span>{i18n._(NAV_GROUP_LABELS[top.id])}</span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 opacity-70 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
                          strokeWidth={2.5}
                        />
                      </button>
                      <AnimatePresence initial={false}>
                        {expanded ? (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.2, ease: "easeOut" }}
                            className="overflow-hidden bg-osu-b6/40"
                          >
                            {groupItems.map((leaf) => leaf.id === "discord"
                              ? DISCORD_BRANCHES.map((branch) => (
                                <Link
                                  key={branch.to}
                                  to={branch.to}
                                  onClick={() => setMenuOpen(false)}
                                  draggable={false}
                                  className={`flex items-center gap-3 border-l-3 py-3 pl-9 pr-5 text-[13px] font-medium transition-colors duration-[120ms] ${
                                    location.pathname.startsWith(branch.to)
                                      ? "border-osu-yellow bg-osu-pink/10 text-white"
                                      : "border-transparent text-osu-pink-light hover:bg-osu-b4/50 hover:text-white"
                                  }`}
                                >
                                  {i18n._(branch.mobileLabel)}
                                </Link>
                              ))
                              : renderMobileLink(leaf, { nested: true }))}
                          </motion.div>
                        ) : null}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-osu-b3/30 px-4 py-4">
                <SearchInput
                  className="w-full"
                  placeholder={t`find player...`}
                  onSearch={handleSearch}
                  onSearchOsu={searchPlayersOnOsu}
                  onSelect={(u) => {
                    setMenuOpen(false);
                    navigate({
                      to: "/player/$username",
                      params: { username: u.username },
                      state: showPlayerCountryFlagState,
                    });
                  }}
                />
              </div>

              <div className="border-t border-osu-b3/30 px-4 py-3 space-y-2">
                <CountrySelector
                  className="w-full"
                  selectedCountry={selectedCountry}
                  onSelect={handleCountrySelect}
                  showGlobal={liveBackendConfigured}
                  open={mobileCountryOpen}
                  onOpenChange={(next) => {
                    setMobileCountryOpen(next);
                    if (next) setMobileAccountOpen(false);
                  }}
                />
                <ThemePicker variant="mobile" />
                {auth.viewer ? (
                  <div className="relative">
                    <div className="flex items-stretch gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMobileAccountOpen((open) => !open);
                          setMobileCountryOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-osu-b3/30 bg-osu-b4/60 px-2.5 py-1.5 text-osu-l2 transition-colors duration-[120ms] hover:border-osu-b3/60 hover:bg-osu-b4/80"
                        aria-label={t`Account menu`}
                        aria-expanded={mobileAccountOpen}
                      >
                        <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-1 ring-osu-b3/60">
                          <span className="h-full w-full overflow-hidden rounded-full">
                            <Avatar url={auth.viewer.avatarUrl} userId={auth.viewer.id} size={24} />
                          </span>
                          {replyAlert.count ? (
                            <UnreadBadge count={replyAlert.count} className="-right-1.5 -top-1.5" />
                          ) : null}
                        </span>
                        {/* the name truncates itself: a clipping wrapper cut a name style's glow off its first letter */}
                        <UsernameText username={auth.viewer.username} userId={auth.viewer.id} className="min-w-0 flex-1 truncate text-left text-[11px] font-semibold" />
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-osu-f1 transition-transform duration-150 ${mobileAccountOpen ? "rotate-180" : ""}`} strokeWidth={2.2} />
                      </button>
                      {viewerCountryTracked && viewerCountryCode ? (
                        <button
                          type="button"
                          onClick={() => {
                            handleCountrySelect(viewerCountryCode);
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          title={t`Switch to ${displayCountryName(viewerCountryCode, locale)}`}
                          aria-label={t`Switch country to ${displayCountryName(viewerCountryCode, locale)}`}
                          className="flex shrink-0 items-center justify-center rounded-lg border border-osu-b3/30 bg-osu-b4/60 px-2.5 transition-colors duration-[120ms] hover:border-osu-b3/60 hover:bg-osu-b4/80 cursor-pointer"
                        >
                          <CountryFlag code={viewerCountryCode} size="md" decorative />
                        </button>
                      ) : null}
                    </div>

                    {mobileAccountOpen ? (
                      <div
                        ref={mobileAccountMenuRef}
                        className="mt-1 overflow-hidden rounded-lg border border-osu-b3/50 bg-osu-b5 shadow-[0_10px_25px_rgba(0,0,0,0.5)]"
                      >
                        <MobileProfileMenuRow
                          username={auth.viewer.username}
                          onNavigate={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                        />
                        <Link
                          to="/my-stats"
                          onClick={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                        >
                          <BarChart3 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <Trans>My Stats</Trans>
                        </Link>
                        <Link
                          to="/goals"
                          onClick={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                        >
                          <Target className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <Trans>Goals</Trans>
                        </Link>
                        <Link
                          to="/dynamic-renders"
                          onClick={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                        >
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <Trans>Dynamic Renders</Trans>
                        </Link>
                        <Link
                          to="/supporter"
                          onClick={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                        >
                          <Heart className={`h-3.5 w-3.5 shrink-0 ${viewerIsSupporter ? "opacity-75" : "fill-osu-pink text-osu-pink"}`} />
                          {viewerIsSupporter ? <Trans>Supporter</Trans> : <Trans>Supporter perks</Trans>}
                        </Link>
                        <Link
                          to="/workshop"
                          onClick={() => {
                            setMobileAccountOpen(false);
                            setMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                        >
                          <Brush className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <Trans>Workshop</Trans>
                        </Link>
                        <form method="post" action={logoutHref} className="contents">
                          <button
                            type="submit"
                            className="flex w-full items-center gap-2.5 border-t border-osu-b3/30 px-3 py-2 text-left text-[11px] font-medium text-osu-l2 transition-colors duration-[80ms] hover:bg-osu-b3/50 hover:text-white"
                          >
                            <LogOut className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            <Trans>Logout</Trans>
                          </button>
                        </form>
                      </div>
                    ) : null}
                  </div>
                ) : auth.loginAvailable ? (
                  <a
                    href={loginHref}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-osu-pink/30 bg-osu-pink/10 px-3 py-2 text-[12px] font-semibold text-osu-pink-light transition-colors hover:bg-osu-pink/20 hover:text-white"
                  >
                    <LogIn className="h-4 w-4" />
                    Login
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    restoreMenuAfterSettingsCloseRef.current = true;
                    setMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  onPointerEnter={preloadSettingsPanel}
                  onFocus={preloadSettingsPanel}
                  onPointerDown={preloadSettingsPanel}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[12px] font-semibold capitalize transition-colors ${
                    settingsOpen || settingsActive
                      ? "bg-osu-pink/15 text-white"
                      : "bg-osu-b4/60 text-osu-pink-light hover:bg-osu-b4 hover:text-white"
                  }`}
                >
                  <Settings className="h-5 w-5" strokeWidth={2.1} />
                  {t`Settings`}
                </button>
                {/* on phones it lives here rather than in the bar, where it stood out on every page */}
                {showSupportLink ? (
                  <Link
                    to="/support"
                    onClick={() => {
                      openSupportFromNav();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-lg bg-osu-b4/60 px-3 py-2 text-[12px] font-semibold text-osu-pink-light transition-colors hover:bg-osu-b4 hover:text-white"
                  >
                    <SupporterMark className="h-5 w-5" />
                    {t`Support`}
                  </Link>
                ) : null}
                <Link
                  to="/report"
                  search={{ from: location.pathname === "/report" ? undefined : location.pathname }}
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full items-center gap-3 rounded-lg bg-osu-b4/60 px-3 py-2 text-[12px] font-semibold text-osu-pink-light transition-colors hover:bg-osu-b4 hover:text-white"
                >
                  <Bug className="h-5 w-5" strokeWidth={2.1} />
                  {t`Bugs and feedback`}
                  {replyAlert.count ? (
                    <span className="relative ml-auto inline-flex">
                      <UnreadBadge count={replyAlert.count} className="static" />
                    </span>
                  ) : null}
                </Link>
              </div>

              {devMode && (
                <div className="border-t border-osu-b3/30 px-4 py-3 space-y-2">
                  <div className="text-[10px] uppercase tracking-wide text-osu-f1 font-semibold px-1">
                    {devToolsLabel}
                  </div>
                  {/* Same groups, two across: the drawer is already long by
                      the time it reaches this. */}
                  {groupAdminTools(adminTools).map(({ group, tools }) => (
                    <div key={group} className="space-y-1.5">
                      <div className="px-1 text-[11px] text-osu-f1">{group}</div>
                      <div className="grid grid-cols-2 gap-2">
                        {tools.map((tool) => (
                          <Link
                            key={tool.to}
                            to={tool.to}
                            search={adminToolSearch(tool)}
                            onClick={() => setMenuOpen(false)}
                            style={{ "--admin-tool-accent": tool.accent } as CSSProperties}
                            className="admin-tool-card relative text-center px-3 py-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer border"
                          >
                            {tool.label}
                            {tool.to === "/admin/bug-reports" && bugReportAlert.count ? (
                              <UnreadBadge count={bugReportAlert.count} className="right-1.5 top-1.5" />
                            ) : null}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
      </div>

      <SettingsDrawer
        open={settingsOpen}
        onClose={handleSettingsClose}
        onBackdropClose={handleSettingsBackdropClose}
      />
    </header>
    </>
  );
}
