import { GiftSpareDialog } from "./GiftSpareDialog";
import { ReleaseCopyDialog } from "./ReleaseCopyDialog";
import { useCardContextMenu } from "./useCardContextMenu";
import { MissingPlayerTile } from "./MissingPlayerTile";
import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Gift, Check, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ImageOff, Loader2, LogIn, Recycle, Search, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import { MANIA_TIER_STYLES, type ManiaCardTier } from "#/lib/maniacard";
import {
  duplicateShardTotal,
  duplicateShardValue,
  ownedCards,
  packCardKeyOf,
  shardValueForTier,
  tierRank,
  wholeCardShardValue,
  type CollectedCard,
  type PackCardMark,
  type PackWallet,
} from "#/lib/pack-collection";
import { honoraryAvatarUrl, HONORARY_PLAYERS, type HonoraryPlayer } from "#/lib/honorary-players";
import { BinderMenuItems, type PackBinderActions } from "./SetsView";
import {
  fetchServerPackCollectionMissing,
  fetchServerPackCollectionPage,
  type ServerPackCollectionMissingPage,
  type ServerPackCollectionMissingTeam,
  type ServerPackCollectionPage,
} from "#/lib/pack-wallet-sync";
import { CountryFlag } from "../ui/CountryFlag";
import { CardSpotlight, type CardSpotlightTarget } from "./CardSpotlight";
import { CollectionCardPlaceholder, CollectionCardTile, type CardMint } from "./CardTile";
import { cardThumbnailKeyForCollectionCard, getMemoryCardThumbnail } from "./cardThumbnailCache";
import { useCardThumbnails } from "./useCardThumbnails";
import { playRecycleClink } from "./packSfx";
import { MarkFilters } from "./collections/MarkFilters";
import { teamImageProxyUrl } from "#/lib/team-image";
import { useAuth } from "#/lib/auth-context";
import { useSupporterPackStyle } from "#/lib/use-supporter-pack-style";
import type { SupporterBinderId } from "#/lib/supporter-pack-style";
import { BINDER_PAGE_SIZE, BinderPages } from "./BinderPages";
import { rememberTeamName } from "../../lib/analytics-teams";
import { UsernameText, useShownNames } from "../ui/UsernameText";
import { fetchLivePackBoardOwner, fetchLivePackEditions } from "#/lib/live-backend";
import type { RunEdition } from "#/lib/pack-run";

export type { CardMint };


/* "untracked" is the pseudo-filter for owned players who left the draw pool;
   like "unrated" it rides the tier param, but the server resolves it by pool
   membership rather than by tier. Server collections only: a local wallet has
   no idea who is still in the pool. */
type CollectionTierFilter = ManiaCardTier | "all" | "unrated" | "untracked";

/* "newest" orders by when the card first joined the collection (dup pulls do
   not resurface a card); "copies" puts the most duplicated cards first;
   "mastery" puts the cards held most over time first (recycled copies count);
   "rarity" is the classic tier-then-pp order. */
type CollectionSortMode = "rarity" | "newest" | "copies" | "mastery";

const COLLECTION_SORTS: Array<{
  id: CollectionSortMode;
  label: ReturnType<typeof msg>;
  hint: ReturnType<typeof msg>;
}> = [
  { id: "rarity", label: msg`Rarity`, hint: msg`Highest tier first, then pp` },
  { id: "newest", label: msg`Newest`, hint: msg`When each card first joined your collection` },
  { id: "copies", label: msg`Copies`, hint: msg`Most copies first` },
  { id: "mastery", label: msg`Card level`, hint: msg`Highest card level first, counting recycled copies` },
];

/* How you read your own collection is a standing preference, not a transient
   lens like the rarity chips, so it survives a reload. On its own key rather
   than in the packs cache, like the maps search sort: a cache-version bump or
   a quota eviction must not take it with them. */
const COLLECTION_SORT_STORAGE_KEY = "mania-hub-collection-sort-v1";

function readStoredCollectionSort(): CollectionSortMode {
  if (typeof window === "undefined") return "rarity";
  try {
    const stored = window.localStorage.getItem(COLLECTION_SORT_STORAGE_KEY);
    return stored === "newest" || stored === "copies" || stored === "mastery" ? stored : "rarity";
  } catch {
    return "rarity";
  }
}

function writeStoredCollectionSort(mode: CollectionSortMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COLLECTION_SORT_STORAGE_KEY, mode);
  } catch {
    // Private mode or a full quota: the choice just lasts this session.
  }
}

/* Hiding the team cards, or looking at nothing else, is the same kind of
   standing preference, so it rides a key of its own next to the sort. */
type CollectionCardKind = "players" | "teams";
const COLLECTION_KIND_STORAGE_KEY = "mania-hub-collection-kind-v1";

function readStoredCollectionKind(): CollectionCardKind | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(COLLECTION_KIND_STORAGE_KEY);
    return stored === "players" || stored === "teams" ? stored : null;
  } catch {
    return null;
  }
}

function writeStoredCollectionKind(kind: CollectionCardKind | null): void {
  if (typeof window === "undefined") return;
  try {
    if (kind) window.localStorage.setItem(COLLECTION_KIND_STORAGE_KEY, kind);
    else window.localStorage.removeItem(COLLECTION_KIND_STORAGE_KEY);
  } catch {
    // Private mode or a full quota: the choice just lasts this session.
  }
}

interface CollectionPanelProps {
  wallet: PackWallet | null;
  showLoginNudge: boolean;
  syncStatus: "local" | "syncing" | "synced";
  collectionRevision?: number;
  onGiftSent?: () => void;
  /* Recycle callbacks return the shards gained so the panel can play the
     clink and spawn the "+N" burst at the click point. */
  onRecycleCard: (cardKey: string) => number | Promise<number>;
  /* Puts one numbered copy back in the pool (synced collections only). */
  onReleaseCopy?: (cardKey: string, serial: number) => Promise<{ released: boolean; gained: number } | null>;
  onRecycleWhole: (cardKey: string) => number | Promise<number>;
  onRecycleWholeMany: (cardKeys: string[]) => number | Promise<number>;
  onRecycleWholeMatching: (filter: {
    tier: CollectionTierFilter;
    query: string;
    duplicatesOnly: boolean;
    mark: PackCardMark | null;
    teamsOnly: boolean;
    playersOnly: boolean;
  }) => number | Promise<number>;
  onRecycleAll: (scope?: { teamsOnly: boolean; playersOnly: boolean }) => number | Promise<number>;
  /* Resolves true when the repair actually landed (locally or server-side). */
  onApplyMint: (cardKey: string, mint: CardMint) => boolean | Promise<boolean>;
  /* Present for a synced collection only: what the card menu's "Add to
     binder..." item reads and writes (src/components/packs/SetsView.tsx). */
  binders?: PackBinderActions;
  /* The signed-in collector's wishlist, so a missing player can be put on it
     from the row that says they are missing. Absent for a local wallet, which
     has no server-side list. */
  wishlist?: {
    userIds: Set<number>;
    toggle: (userId: number) => Promise<void>;
    full: boolean;
  };
  /* Set while the collector has pack runs: the grid then wears each card's
     best edition, and a new value refetches the editions (it moves with
     every scored pack). */
  editionsVersion?: string | null;
}

interface LoadedServerCollectionPage {
  cacheKey: string;
  filterKey: string;
  page: ServerPackCollectionPage;
}

/* The chips that are not a rarity: one shape for the mark seals, the
   duplicates and the players who left the pool, so the row under the rarity
   filters reads as one group. Borderless on purpose - see the rarity row. */
const lensChipClass =
  "flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors";

const COLLECTION_PAGE_SIZE = 15;
/* Long enough that no ordinary click reaches it, short enough that someone who
   means it is not left waiting on a progress bar. */
const RECYCLE_ALL_HOLD_MS = 700;
const serverCollectionPageCache = new Map<string, ServerPackCollectionPage>();
const COLLECTION_TIER_ORDER: ManiaCardTier[] = [
  "goat",
  "eternal",
  "worldClass",
  "ascendant",
  "mythic",
  "legendary",
  "ultraRare",
  "superRare",
  "elite",
  "rare",
  "common",
];

function placeholderTiersForPage({
  count,
  pageStart,
  tierFilter,
  tierCounts,
}: {
  count: number;
  pageStart: number;
  tierFilter: CollectionTierFilter;
  tierCounts: Record<string, number>;
}): Array<ManiaCardTier | null> {
  if (tierFilter !== "all") {
    // Unrated and untracked cards keep whatever rarity they were pulled at, so
    // their skeletons take the rarity-less face rather than claiming a page of
    // commons the loaded cards then contradict.
    const tier = tierFilter === "unrated" || tierFilter === "untracked" ? null : tierFilter;
    return Array.from({ length: count }, () => tier);
  }

  // Counts are filter-independent, so on "all" we lay the skeletons out in the
  // real rarity order the loaded cards will follow.
  const tiers: ManiaCardTier[] = [];
  let remainingBeforePage = pageStart;
  for (const tier of COLLECTION_TIER_ORDER) {
    const tierCount = Math.max(0, Math.floor(Number(tierCounts[tier]) || 0));
    if (tierCount <= 0) continue;
    if (remainingBeforePage >= tierCount) {
      remainingBeforePage -= tierCount;
      continue;
    }
    const visibleFromTier = Math.min(tierCount - remainingBeforePage, count - tiers.length);
    tiers.push(...Array.from({ length: visibleFromTier }, () => tier));
    remainingBeforePage = 0;
    if (tiers.length >= count) break;
  }

  while (tiers.length < count) tiers.push("common");
  return tiers;
}

function serverCollectionCacheKey({
  page,
  pageSize,
  tier,
  query,
  sort,
  duplicatesOnly,
  mark,
  teamsOnly,
  playersOnly,
}: {
  page: number;
  pageSize: number;
  tier: CollectionTierFilter;
  query: string;
  sort: CollectionSortMode;
  duplicatesOnly: boolean;
  mark: PackCardMark | null;
  teamsOnly: boolean;
  playersOnly: boolean;
}) {
  return `${page}:${pageSize}:${tier}:${sort}:${duplicatesOnly ? "dupes" : "all"}:${mark ?? ""}:${teamsOnly ? "teams" : playersOnly ? "players" : ""}:${query}`;
}

/* Which rows the filter selects, not the order they come back in: totals,
   rarity counts, shard sums and pool progress are all order-independent, so a
   page loaded under the other sort still carries them. That keeps the pager
   and the chips on screen while a sort switch loads instead of collapsing to
   "0 cards" for a beat. */
function serverCollectionFilterKey({
  pageSize,
  tier,
  query,
  duplicatesOnly,
  mark,
  teamsOnly,
  playersOnly,
}: {
  pageSize: number;
  tier: CollectionTierFilter;
  query: string;
  duplicatesOnly: boolean;
  mark: PackCardMark | null;
  teamsOnly: boolean;
  playersOnly: boolean;
}) {
  return `${pageSize}:${tier}:${duplicatesOnly ? "dupes" : "all"}:${mark ?? ""}:${teamsOnly ? "teams" : playersOnly ? "players" : ""}:${query}`;
}

function CollectionPager({
  page,
  totalPages,
  pageStart,
  pageEnd,
  total,
  noun = "cards",
  onPageChange,
}: {
  page: number;
  totalPages: number;
  pageStart: number;
  pageEnd: number;
  total: number;
  /* What the total counts. The missing list pages players, not cards. */
  noun?: "cards" | "players";
  onPageChange: (page: number) => void;
}) {
  const { t } = useLingui();
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState("");

  const submitJump = () => {
    const parsed = Number.parseInt(jumpValue, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= totalPages) onPageChange(parsed - 1);
    setJumpOpen(false);
    setJumpValue("");
  };

  const navButton =
    "grid h-7 w-7 place-items-center rounded-lg border border-osu-b3/40 bg-osu-b4/40 text-osu-f1 transition-colors hover:bg-osu-b4/70 hover:text-white disabled:cursor-default disabled:opacity-40 cursor-pointer";
  const jumpInputLabel = t`Page number, 1 to ${totalPages}`;
  const totalText = total.toLocaleString("en-US");
  const rangeStart = pageStart + 1;

  return (
    <div className="flex items-center gap-1.5 text-[11px] text-osu-f1">
      <button
        type="button"
        onClick={() => onPageChange(0)}
        disabled={page <= 0}
        className={navButton}
        aria-label={t`First collection page`}
      >
        <ChevronsLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onPageChange(Math.max(0, page - 1))}
        disabled={page <= 0}
        className={navButton}
        aria-label={t`Previous collection page`}
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      {jumpOpen ? (
        <form
          className="flex min-w-[132px] items-center justify-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            submitJump();
          }}
        >
          <Trans>
            <span>Page</span>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={jumpValue}
              onChange={(event) => setJumpValue(event.target.value)}
              onBlur={submitJump}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                setJumpValue("");
                setJumpOpen(false);
              }}
              autoFocus
              placeholder={String(page + 1)}
              className="w-12 rounded-md border border-osu-b3/60 bg-osu-b5/70 px-1.5 py-0.5 text-center tabular-nums text-white outline-none focus:border-osu-pink/50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              aria-label={jumpInputLabel}
            />
            <span>of {totalPages}</span>
          </Trans>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => {
            setJumpValue("");
            setJumpOpen(true);
          }}
          className="min-w-[132px] rounded-md px-2 py-0.5 text-center tabular-nums transition-colors hover:bg-osu-b4/60 hover:text-white cursor-pointer"
          title={t`Jump to a page`}
        >
          {/* Both nouns spelled out per branch: the count and its noun are one
              phrase in most languages, not a slot to drop a word into. */}
          {total === 0
            ? noun === "players"
              ? t`No players`
              : t`No cards`
            : noun === "players"
              ? t`${rangeStart}–${pageEnd} of ${totalText} players`
              : t`${rangeStart}–${pageEnd} of ${totalText} cards`}
        </button>
      )}
      <button
        type="button"
        onClick={() => onPageChange(Math.min(totalPages - 1, page + 1))}
        disabled={page >= totalPages - 1}
        className={navButton}
        aria-label={t`Next collection page`}
      >
        <ChevronRight className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onPageChange(totalPages - 1)}
        disabled={page >= totalPages - 1}
        className={navButton}
        aria-label={t`Last collection page`}
      >
        <ChevronsRight className="h-4 w-4" />
      </button>
    </div>
  );
}

/* The vivid rgb triplet of a tier's palette (from its badge halo), used to
   tint the filter chips so they read as the tier instead of white pills. */
function tierChipRgb(tier: ManiaCardTier): string {
  const match = MANIA_TIER_STYLES[tier].badgeHalo.match(/([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  return match ? `${match[1]}, ${match[2]}, ${match[3]}` : "148, 163, 184";
}

function MissingGoatTile({ player }: { player: HonoraryPlayer }) {
  return (
    <Link
      to="/player/$username/maniacard"
      params={{ username: player.username }}
      className="relative flex flex-col items-center justify-center overflow-hidden rounded-[10px] border border-dashed border-amber-300/30 bg-amber-950/15 px-1.5 transition-colors hover:border-amber-200/55 hover:bg-amber-950/25"
      style={{ aspectRatio: "5 / 7" }}
    >
      <span className="absolute left-1.5 top-1.5 text-[9px] font-bold tracking-wide text-amber-200/70">GOAT</span>
      <CountryFlag code={player.countryCode} size="xs" decorative className="absolute right-1.5 top-2" />
      <img
        src={player.avatarUrl}
        alt=""
        className="h-1/2 w-auto rounded-full object-cover opacity-35 grayscale"
        loading="lazy"
        draggable={false}
      />
      <span className="mt-2 w-full truncate text-center text-[11px] text-osu-f1">
        {player.cardName ?? player.username}
      </span>
    </Link>
  );
}

function MissingTeamTile({ team }: { team: ServerPackCollectionMissingTeam }) {
  const flag = teamImageProxyUrl(team.flagUrl);
  return (
    <Link
      to="/team/$teamId"
      params={{ teamId: String(team.teamId) }}
      onClick={() => rememberTeamName(team.teamId, team.name)}
      className="relative flex flex-col items-center justify-center overflow-hidden rounded-[10px] border border-dashed border-white/12 bg-black/20 px-1.5 transition-colors hover:border-white/25 hover:bg-black/30"
      style={{ aspectRatio: "5 / 7" }}
    >
      <span className="absolute left-1.5 top-1.5 text-[10px] text-osu-f1/60">{team.shortName}</span>
      {flag ? (
        <img src={flag} alt="" className="aspect-[2/1] w-3/4 rounded-[3px] object-cover opacity-30 grayscale" loading="lazy" draggable={false} />
      ) : (
        <span className="aspect-[2/1] w-3/4 rounded-[3px] bg-white/5" />
      )}
      <span className="mt-2 w-full truncate text-center text-[11px] text-osu-f1">{team.name}</span>
    </Link>
  );
}

function MissingPlayerPlaceholder() {
  return (
    <div
      className="rounded-[10px] border border-dashed border-white/8 bg-black/15"
      style={{ aspectRatio: "5 / 7" }}
    />
  );
}

export function CollectionPanel({
  wallet,
  showLoginNudge,
  syncStatus,
  collectionRevision = 0,
  onGiftSent,
  onRecycleCard,
  onReleaseCopy,
  onRecycleWhole,
  onRecycleWholeMany,
  onRecycleWholeMatching,
  onRecycleAll,
  onApplyMint,
  binders,
  wishlist,
  editionsVersion = null,
}: CollectionPanelProps) {
  const shown = useShownNames();
  const { t, i18n } = useLingui();
  // Only for the self chip's badge, which wears the collector's own face.
  const viewer = useAuth().viewer;
  // How many of each card the viewer has down on the board: a recycle that
  // leaves fewer copies takes the rest off, so the buttons say so first.
  const [boardRead, setBoardRead] = useState(0);
  const [onBoard, setOnBoard] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!viewer?.id) return;
    let live = true;
    fetchLivePackBoardOwner(viewer.id, true)
      .then((owner) => {
        if (!live) return;
        const counts = new Map<string, number>();
        for (const [, , key] of owner.cards) counts.set(key, (counts.get(key) ?? 0) + 1);
        setOnBoard(counts);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [viewer?.id, boardRead]);
  // placements that come off when only `keep` copies stay
  const offBoard = (cardKey: string, keep: number) => Math.max(0, (onBoard.get(cardKey) ?? 0) - keep);
  // A supporter's own collection reads as their binder: two 3x3 pages a spread.
  const binder = useSupporterPackStyle(viewer?.id, { own: true }).binder;
  const collectionPageSize = binder ? BINDER_PAGE_SIZE : COLLECTION_PAGE_SIZE;
  const [editions, setEditions] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (editionsVersion === null || !viewer) {
      setEditions({});
      return;
    }
    let cancelled = false;
    void fetchLivePackEditions(viewer.id)
      .then((next) => {
        if (!cancelled) setEditions(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editionsVersion, viewer]);
  const [query, setQuery] = useState("");
  // Searching a synced collection is a server round trip per distinct query, so
  // it waits for a pause in typing instead of firing a request per keystroke.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [tierFilter, setTierFilter] = useState<CollectionTierFilter>("all");
  /* Narrows the grid to the cards held at two copies or more. A set filter
     like the rarity chips, not a lens: every bulk action over "everything
     matching" carries it too. */
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  /* Which mark the grid is narrowed to, or none. A chip is a toggle rather
     than a row with an "all" because none of them is the resting state. Like
     the duplicates chip it cuts across every tier, and every bulk action over
     "everything matching" carries it. */
  const [mark, setMark] = useState<PackCardMark | null>(null);
  /* Narrows the grid to the team cards, which sit in it next to the players
     (live-backend pack-teams.ts), or to the players without them. A set
     filter like the duplicates chip; the two chips exclude each other. */
  const [chosenCardKind, setChosenCardKind] = useState<CollectionCardKind | null>(readStoredCollectionKind);
  const applyCardKind = (kind: CollectionCardKind | null) => {
    setChosenCardKind(kind);
    writeStoredCollectionKind(kind);
    setCollectionPage(0);
    setMissingPageIndex(0);
    setMissingPage(null);
    setQuery("");
    setTierFilter("all");
    setDuplicatesOnly(false);
    exitSelecting();
  };
  // Safe to read storage in the initializer: the panel renders null until the
  // wallet hydrates, so its first real render is already client-side.
  const [sortMode, setSortMode] = useState<CollectionSortMode>(readStoredCollectionSort);
  // Recycling the last copy removes the card from the collection, so it
  // takes a second tap to confirm.
  const [confirmCardKey, setConfirmCardKey] = useState<string | null>(null);
  // Right-click menu on a card tile; whole-recycle inside it confirms on a
  // second click too.
  const cardContextMenu = useCardContextMenu();
  const [menu, setMenu] = useState<{ card: CollectedCard; cardKeys: string[]; cardCount: number; x: number; y: number } | null>(null);
  const [menuConfirm, setMenuConfirm] = useState(false);
  // Clicking a tile lifts the card to center stage instead of navigating;
  // the spotlight offers the profile link.
  const [spotlight, setSpotlight] = useState<CardSpotlightTarget | null>(null);
  // The lifted card's grid tile stays hidden past close (spotlight becoming
  // null) until the return flight lands back in the slot, so the card never
  // shows twice. Keyed by wallet card key, not player: a GOAT and an ordinary
  // card of the same player are two tiles and only the clicked one hides.
  const [liftedCardKey, setLiftedCardKey] = useState<string | null>(null);
  // Select mode: tiles toggle instead of navigating, and the floating bar
  // recycles every selected card at once (all copies, second click confirms).
  const [selecting, setSelecting] = useState(false);
  // Keyed by wallet card key, not player: a GOAT and an ordinary card of the
  // same player are two tiles and select, confirm and recycle independently.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectionScope, setSelectionScope] = useState<"manual" | "all">("manual");
  const [confirmBulk, setConfirmBulk] = useState(false);
  /* The header's recycle-all sits next to Select and the shard count, and it
     empties every duplicate in the collection in one go, so a stray click
     cannot be what fires it. It takes a press and hold instead: one gesture,
     no second click and no dialog in the way of someone who meant it, and a
     fill that has to finish before anything is spent. Letting go early aborts
     and says what the button wanted, since a press that did nothing otherwise
     reads as a dead button. */
  const [holdingRecycleAll, setHoldingRecycleAll] = useState(false);
  const [recycleAllHint, setRecycleAllHint] = useState(false);
  const recycleAllTimerRef = useRef<number | null>(null);
  const recycleAllHintTimerRef = useRef<number | null>(null);
  /* Android's long-press menu opens before the 700ms hold finishes and sends
     a pointercancel that aborts it. Preventing contextmenu is not enough on
     every device (a tablet in desktop-site mode still opened it), so the
     native gesture is refused at touchstart. That listener has to be
     non-passive, which React's onTouchStart is not, so it is attached by
     hand through a callback ref: the button mounts and unmounts with the
     duplicate count, so a plain effect would miss it. Pointer events still
     fire after a prevented touchstart, so the hold itself is unaffected. */
  const recycleAllTouchCleanupRef = useRef<(() => void) | null>(null);
  const recycleAllButtonRef = (node: HTMLButtonElement | null) => {
    recycleAllTouchCleanupRef.current?.();
    recycleAllTouchCleanupRef.current = null;
    if (!node) return;
    const refuseNativeGesture = (event: TouchEvent) => {
      if (event.touches.length === 1) event.preventDefault();
    };
    node.addEventListener("touchstart", refuseNativeGesture, { passive: false });
    recycleAllTouchCleanupRef.current = () => node.removeEventListener("touchstart", refuseNativeGesture);
  };
  const [bulkBusy, setBulkBusy] = useState(false);
  const [collectionPage, setCollectionPage] = useState(0);
  /* Dev-only skeleton sim. "cards" blanks the thumbnails on real tiles (the
     face fallback while a thumbnail renders); "page" holds the placeholder
     grid a pending page shows, which locally loads too fast to look at. */
  const [skeletonSim, setSkeletonSim] = useState<"off" | "cards" | "page">("off");
  const [serverPage, setServerPage] = useState<LoadedServerCollectionPage | null>(() => {
    const initialRequest = {
      page: 0,
      pageSize: COLLECTION_PAGE_SIZE,
      tier: "all" as const,
      query: "",
      // The stored sort, so a remembered order still hits the page cache on
      // the way back to /packs instead of always missing it.
      sort: readStoredCollectionSort(),
      duplicatesOnly: false,
      mark: null,
      // The stored kind too, for the same reason.
      teamsOnly: readStoredCollectionKind() === "teams",
      playersOnly: readStoredCollectionKind() === "players",
    };
    const cacheKey = serverCollectionCacheKey(initialRequest);
    const page = serverCollectionPageCache.get(cacheKey) ?? null;
    return page
      ? {
          cacheKey,
          filterKey: serverCollectionFilterKey(initialRequest),
          page,
        }
      : null;
  });
  const [serverLoading, setServerLoading] = useState(false);
  const [serverMissingKey, setServerMissingKey] = useState<string | null>(null);
  const [serverRefreshKey, setServerRefreshKey] = useState(0);
  const [giftCard, setGiftCard] = useState<CollectedCard | null>(null);
  const [releaseCard, setReleaseCard] = useState<CollectedCard | null>(null);
  const lastCollectionRevision = useRef(collectionRevision);
  useEffect(() => {
    if (lastCollectionRevision.current === collectionRevision) return;
    lastCollectionRevision.current = collectionRevision;
    serverCollectionPageCache.clear();
    setServerRefreshKey((value) => value + 1);
  }, [collectionRevision]);
  /* A wallet push landing (syncing -> synced) is the moment freshly pulled
     cards exist server-side, so it's the earliest a re-read can show them.
     Without this, an open pack never reaches the cached page and a "newest"
     collection sits stale until a filter change happens to revalidate. */
  const prevSyncStatusRef = useRef(syncStatus);
  useEffect(() => {
    const prev = prevSyncStatusRef.current;
    prevSyncStatusRef.current = syncStatus;
    if (prev === "syncing" && syncStatus === "synced") setServerRefreshKey((key) => key + 1);
  }, [syncStatus]);
  // One-shot "+N" shard floats spawned at the click point of a recycle.
  const [shardBursts, setShardBursts] = useState<Array<{ id: number; x: number; y: number; amount: number }>>([]);
  const burstIdRef = useRef(0);

  /* Quick feedback when a recycle lands: shard clink plus a short "+N"
     float with a few flying slivers, anchored to the clicked control. */
  const celebrateRecycle = (gained: number, anchor: Element | null) => {
    if (gained <= 0) return;
    playRecycleClink(gained);
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const rect = anchor?.getBoundingClientRect();
    if (!rect) return;
    burstIdRef.current += 1;
    const id = burstIdRef.current;
    setShardBursts((current) => [
      ...current.slice(-5),
      { id, x: rect.left + rect.width / 2, y: rect.top, amount: gained },
    ]);
    window.setTimeout(() => {
      setShardBursts((current) => current.filter((burst) => burst.id !== id));
    }, 800);
  };
  const runRecycle = (action: () => number | Promise<number>, anchor: Element | null) => {
    void Promise.resolve(action()).then((gained) => {
      celebrateRecycle(gained, anchor);
      if (gained > 0 && useServerCollection) setServerRefreshKey((key) => key + 1);
      if (gained > 0) setBoardRead((read) => read + 1);
    });
  };
  const clearRecycleAllHold = () => {
    if (recycleAllTimerRef.current === null) return false;
    window.clearTimeout(recycleAllTimerRef.current);
    recycleAllTimerRef.current = null;
    setHoldingRecycleAll(false);
    return true;
  };
  /* The anchor is read at press time and handed to the burst on completion:
     the shards fly from the button the hold started on, not from wherever the
     pointer ended up. */
  const startRecycleAllHold = (anchor: Element | null) => {
    if (recycleAllTimerRef.current !== null) return;
    if (recycleAllHintTimerRef.current !== null) {
      window.clearTimeout(recycleAllHintTimerRef.current);
      recycleAllHintTimerRef.current = null;
    }
    setRecycleAllHint(false);
    setHoldingRecycleAll(true);
    recycleAllTimerRef.current = window.setTimeout(() => {
      recycleAllTimerRef.current = null;
      setHoldingRecycleAll(false);
      runRecycle(() => useServerCollection ? onRecycleAll({ teamsOnly, playersOnly }) : onRecycleAll(), anchor);
    }, RECYCLE_ALL_HOLD_MS);
  };
  const cancelRecycleAllHold = () => {
    if (!clearRecycleAllHold()) return;
    setRecycleAllHint(true);
    if (recycleAllHintTimerRef.current !== null) window.clearTimeout(recycleAllHintTimerRef.current);
    recycleAllHintTimerRef.current = window.setTimeout(() => {
      recycleAllHintTimerRef.current = null;
      setRecycleAllHint(false);
    }, 1600);
  };
  useEffect(() => () => {
    if (recycleAllTimerRef.current !== null) window.clearTimeout(recycleAllTimerRef.current);
    if (recycleAllHintTimerRef.current !== null) window.clearTimeout(recycleAllHintTimerRef.current);
  }, []);
  /* A synced collection renders server rows, so a repaired card only shows its
     real face once the page is re-read. Tiles repair one at a time, so the
     re-read is coalesced into a single fetch. */
  const mintRefreshTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (mintRefreshTimerRef.current !== null) window.clearTimeout(mintRefreshTimerRef.current);
  }, []);
  const applyMintAndRefresh = (cardKey: string, mint: CardMint) => {
    const result = onApplyMint(cardKey, mint);
    if (typeof result === "boolean") return result;
    return result.then((applied) => {
      if (applied && mintRefreshTimerRef.current === null) {
        mintRefreshTimerRef.current = window.setTimeout(() => {
          mintRefreshTimerRef.current = null;
          setServerRefreshKey((key) => key + 1);
        }, 1500);
      }
      return applied;
    });
  };
  useEffect(() => {
    if (confirmCardKey === null) return;
    const timer = setTimeout(() => setConfirmCardKey(null), 3000);
    return () => clearTimeout(timer);
  }, [confirmCardKey]);
  useEffect(() => {
    if (!confirmBulk) return;
    const timer = setTimeout(() => setConfirmBulk(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmBulk]);
  useEffect(() => {
    if (!menu && !selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (menu) {
        setMenu(null);
        return;
      }
      setSelecting(false);
      setSelected(new Set());
      setSelectionScope("manual");
      setConfirmBulk(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, selecting]);

  // The one place the order changes, so remembering it lives here rather than
  // in an effect that would rewrite storage on every mount.
  const applySortMode = (mode: CollectionSortMode) => {
    setSortMode(mode);
    writeStoredCollectionSort(mode);
  };

  const toggleSelected = (cardKey: string) => {
    if (selectionScope === "all") {
      setSelectionScope("manual");
      setSelected(new Set(pageCards.map(packCardKeyOf).filter((key) => key !== cardKey)));
      setConfirmBulk(false);
      return;
    }
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(cardKey)) next.delete(cardKey);
      else next.add(cardKey);
      return next;
    });
    setConfirmBulk(false);
  };

  const applySelect = (cardKey: string, on: boolean) => {
    if (selectionScope === "all") {
      const next = new Set(pageCards.map(packCardKeyOf));
      if (on) next.add(cardKey);
      else next.delete(cardKey);
      setSelectionScope("manual");
      setSelected(next);
      setConfirmBulk(false);
      return;
    }
    setSelected((previous) => {
      if (on === previous.has(cardKey)) return previous;
      const next = new Set(previous);
      if (on) next.add(cardKey);
      else next.delete(cardKey);
      return next;
    });
    setConfirmBulk(false);
  };

  const exitSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
    setSelectionScope("manual");
    setConfirmBulk(false);
  };

  // Mouse drag-select: pressing on a tile picks add-or-remove from that
  // card's state, sweeping extends it. The click that follows the press is
  // suppressed so the first card isn't toggled twice.
  const dragRef = useRef<{ mode: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (!selecting) return;
    const onMove = (event: PointerEvent) => {
      if (!dragRef.current || !(event.target instanceof Element)) return;
      const tile = event.target.closest("[data-card-id]");
      const cardKey = tile?.getAttribute("data-card-id");
      if (cardKey) applySelect(cardKey, dragRef.current.mode);
    };
    const onUp = () => {
      dragRef.current = null;
    };
    // Clicking empty space (anything not marked as part of the selection UI)
    // leaves select mode.
    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest("[data-select-keep]")) return;
      exitSelecting();
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      document.removeEventListener("pointerdown", onDown);
      dragRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selecting]);

  const walletReady = wallet !== null;
  const useServerCollection = walletReady && syncStatus !== "local";
  // Teams only exist on a synced collection, so a local wallet ignores the
  // stored choice rather than filtering by something it cannot see.
  const cardKind = useServerCollection ? chosenCardKind : null;
  const teamsOnly = cardKind === "teams";
  const playersOnly = cardKind === "players";
  // Only the server path pays for a keystroke; a local wallet filters in
  // memory, so it keeps searching as you type.
  const activeQuery = useServerCollection ? debouncedQuery : query;
  const serverRequest = {
    page: collectionPage,
    pageSize: collectionPageSize,
    tier: tierFilter,
    query: activeQuery.trim().toLowerCase(),
    sort: sortMode,
    duplicatesOnly,
    mark,
    teamsOnly,
    playersOnly,
  };
  const serverCacheKey = serverCollectionCacheKey(serverRequest);
  const serverFilterKey = serverCollectionFilterKey(serverRequest);
  const cachedServerPage = useServerCollection ? serverCollectionPageCache.get(serverCacheKey) ?? null : null;
  const activeServerPage = useServerCollection
    ? cachedServerPage ?? (serverPage?.cacheKey === serverCacheKey ? serverPage.page : null)
    : null;
  const serverMetaPage = useServerCollection
    ? activeServerPage ?? (serverPage?.filterKey === serverFilterKey ? serverPage.page : null)
    : null;
  const localCards = wallet
    ? ownedCards(wallet).sort((a, b) =>
        sortMode === "newest"
          ? b.firstPulledAt - a.firstPulledAt || tierRank(b.tier) - tierRank(a.tier) || b.pp - a.pp
          : sortMode === "copies"
            ? b.copies - a.copies || tierRank(b.tier) - tierRank(a.tier) || b.pp - a.pp
            : sortMode === "mastery"
              ? b.copies + (b.recycledCopies ?? 0) - a.copies - (a.recycledCopies ?? 0) || tierRank(b.tier) - tierRank(a.tier) || b.pp - a.pp
              : tierRank(b.tier) - tierRank(a.tier) || b.pp - a.pp,
      )
    : [];
  const cards = useServerCollection ? (activeServerPage?.cards as CollectedCard[] | undefined) ?? [] : localCards;
  // tierCounts describe the whole collection (the server computes them without
  // the tier/query filter), so the last page loaded under any filter still
  // carries them. Keeping them across filter switches stops the rarity chips
  // from flashing and lets the loading skeletons match the real per-rarity counts.
  const serverTierCounts = serverMetaPage?.tierCounts ?? serverPage?.page.tierCounts ?? {};
  const filterCounts = serverMetaPage?.filterCounts ?? serverPage?.page.filterCounts;
  const availableTierCounts = filterCounts?.tiers ?? serverTierCounts;
  // Like tierCounts, pool progress describes the whole collection, so any
  // loaded page's copy is current enough to keep the header from flashing.
  const serverPoolProgress = useServerCollection
    ? serverMetaPage?.poolProgress ?? serverPage?.page.poolProgress ?? null
    : null;
  /* Completion and its missing list cover ordinary players, GOATs and teams.
     The detailed missing list is fetched separately. */
  const poolMissingCount = serverPoolProgress
    ? Math.max(0, serverPoolProgress.poolTotal - serverPoolProgress.poolOwnedCount)
    : 0;
  const goatMissingCount = useServerCollection
    ? serverMetaPage?.goatMissing ?? serverPage?.page.goatMissing ?? 0
    : 0;
  const teamMissingCount = useServerCollection
    ? serverMetaPage?.teamMissing ?? serverPage?.page.teamMissing ?? 0
    : 0;
  const teamPoolTotal = useServerCollection
    ? serverMetaPage?.teamPoolTotal ?? serverPage?.page.teamPoolTotal ?? 0
    : 0;
  const teamsOwned = Math.max(0, teamPoolTotal - teamMissingCount);
  const missingCount = teamsOnly ? teamMissingCount : poolMissingCount + goatMissingCount + (playersOnly ? 0 : teamMissingCount);
  const [showMissing, setShowMissing] = useState(false);
  const missingOpen = showMissing && useServerCollection;
  const [missingPageIndex, setMissingPageIndex] = useState(0);
  // Tagged with the page and search it answered, so a stale page never gets
  // rendered as the answer to a newer one.
  const [missingPage, setMissingPage] = useState<{ key: string; page: ServerPackCollectionMissingPage } | null>(null);
  const [missingFailed, setMissingFailed] = useState(false);
  // Lets the card-page read tell "the filter moved" from "the collection
  // itself changed" when it decides whether to run behind the missing list.
  const lastServerRefreshRef = useRef(0);
  // The chip this filter lives on disappears when its count reaches zero
  // (recycled away, or the players came back); don't strand the view there.
  useEffect(() => {
    if (tierFilter !== "untracked") return;
    if (!useServerCollection || (serverPoolProgress !== null && serverPoolProgress.retiredOwnedCount === 0)) {
      setTierFilter("all");
    }
  }, [tierFilter, useServerCollection, serverPoolProgress]);
  /* Whole-collection figures like tierCounts: they label a chip while the
     chip is off, so they cannot come from the filtered page. The backend
     counts every mark over the shelf whatever the page was narrowed to. */
  const markCounts = useServerCollection
    ? serverMetaPage?.markCounts ?? serverPage?.page.markCounts ?? null
    : null;
  const duplicateCardCount = useServerCollection
    ? serverMetaPage?.duplicateCardCount ?? serverPage?.page.duplicateCardCount ?? 0
    : localCards.reduce((count, card) => count + (card.copies > 1 ? 1 : 0), 0);
  // Same for the duplicates chip: recycling the last spare takes the chip
  // away, and with it the only way back out of an empty grid.
  useEffect(() => {
    if (duplicatesOnly && duplicateCardCount === 0) setDuplicatesOnly(false);
  }, [duplicatesOnly, duplicateCardCount]);
  const teamCount = useServerCollection ? serverMetaPage?.teamCount ?? serverPage?.page.teamCount ?? 0 : 0;
  const serverCollectionTotal = Object.values(serverTierCounts).reduce((sum, count) => sum + count, 0);
  const ownedTiers: Array<ManiaCardTier | null> = useServerCollection
    ? Object.keys(availableTierCounts)
        .map((tier) => (tier === "unrated" ? null : tier as ManiaCardTier))
        .sort((a, b) => tierRank(b) - tierRank(a))
    : [...new Set(localCards.map((card) => card.tier))].sort((a, b) => tierRank(b) - tierRank(a));
  const tierCounts = new Map<ManiaCardTier | "unrated", number>();
  if (useServerCollection) {
    for (const [tier, count] of Object.entries(serverTierCounts)) {
      tierCounts.set(tier === "unrated" ? "unrated" : tier as ManiaCardTier, count);
    }
  } else {
    for (const card of localCards) {
      const key = card.tier ?? "unrated";
      tierCounts.set(key, (tierCounts.get(key) ?? 0) + 1);
    }
  }
  const trimmedQuery = serverRequest.query;
  const visibleCards = useServerCollection ? cards : cards.filter((card) => {
    if (trimmedQuery && !card.username.toLowerCase().includes(trimmedQuery)) return false;
    if (duplicatesOnly && card.copies <= 1) return false;
    if (tierFilter === "all") return true;
    if (tierFilter === "unrated") return card.tier === null;
    // Pool membership is server knowledge; the chip never renders locally.
    if (tierFilter === "untracked") return false;
    return card.tier === tierFilter;
  });
  const collectionTotal = useServerCollection ? serverCollectionTotal : localCards.length;
  /* What the current filter will most likely return, from the whole-collection
     counts every loaded page carries. The first read under a new filter has no
     total of its own yet, and without one the pager unmounted for a beat and
     the grid jumped up under the pointer; the skeletons size off this too. */
  const estimatedFilteredTotal = mark
    ? markCounts?.[mark] ?? 0
    : teamsOnly
      ? teamCount
      : playersOnly && !duplicatesOnly && tierFilter === "all"
      ? collectionTotal
      : duplicatesOnly
      ? duplicateCardCount
      : tierFilter === "all"
        ? collectionTotal
        : tierFilter === "untracked"
          ? serverPoolProgress?.retiredOwnedCount ?? 0
          : Math.max(0, Math.floor(Number(serverTierCounts[tierFilter === "unrated" ? "unrated" : tierFilter]) || 0));
  const filteredTotal = useServerCollection ? serverMetaPage?.total ?? estimatedFilteredTotal : visibleCards.length;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / collectionPageSize));
  const currentPage = Math.min(collectionPage, totalPages - 1);
  const pageStart = currentPage * collectionPageSize;
  const pageEnd = Math.min(filteredTotal, pageStart + collectionPageSize);
  const pageCards = useServerCollection ? cards : visibleCards.slice(pageStart, pageEnd);
  // Faces for the page, filled in cheapest-source-first.
  const { onThumbnailError: handleThumbnailError } = useCardThumbnails(pageCards);
  /* The binder's next and previous spreads, their faces made while this one
     is being read, the ones no store has too: left for the turn, those held
     it back most of a second on a phone. */
  const [readAhead, setReadAhead] = useState<CollectedCard[]>([]);
  useCardThumbnails(readAhead);
  /* The missing list pages on its own index and shares the search box. Its
     last known total keeps the pager on screen while the next page loads,
     the same way the collection's counts do. */
  const missingRequestKey = `${cardKind}:${missingPageIndex}:${trimmedQuery}`;
  const activeMissingPage = missingPage?.key === missingRequestKey ? missingPage.page : null;
  // Players then teams, as the endpoint pages them; GOATs follow client-side.
  const poolMissingTotal = activeMissingPage?.total ?? (teamsOnly ? teamMissingCount : poolMissingCount + (playersOnly ? 0 : teamMissingCount));
  const missingGoatIds = new Set(activeMissingPage?.goatMissingUserIds ?? []);
  const allMissingGoats = activeMissingPage && !teamsOnly
    ? HONORARY_PLAYERS.filter((player) => {
        if (!missingGoatIds.has(player.id)) return false;
        if (!trimmedQuery) return true;
        return (
          player.username.toLowerCase().includes(trimmedQuery) ||
          !!player.cardName?.toLowerCase().includes(trimmedQuery)
        );
      })
    : [];
  /* Before the first missing response, the normal collection page already
     knows the unfiltered GOAT count. A search has to wait for the ids so it
     can match their checked-in names honestly. */
  const missingGoatTotal = teamsOnly ? 0 : activeMissingPage
    ? allMissingGoats.length
    : trimmedQuery
      ? 0
      : Math.min(HONORARY_PLAYERS.length, goatMissingCount);
  /* Ordinary cards come first, then GOAT variants continue the same paged
     sequence. The endpoint can serve an ordinary page beyond its own end (an
     empty array plus the total), while the client slices its complete 24-id
     GOAT roster into whatever space remains on that combined page. */
  const missingTotal = poolMissingTotal + missingGoatTotal;
  const missingTotalPages = Math.max(1, Math.ceil(missingTotal / COLLECTION_PAGE_SIZE));
  const missingCurrentPage = Math.min(missingPageIndex, missingTotalPages - 1);
  const missingPageStart = missingCurrentPage * COLLECTION_PAGE_SIZE;
  const missingPageEnd = Math.min(missingTotal, missingPageStart + COLLECTION_PAGE_SIZE);
  /* How many slots the list holds while a page is in flight. Since the count
     above is known before the first page is even asked for, the list opens at
     the height it will settle at: all the movement happens in the click's own
     frame and nothing shifts afterwards. A spinner box here instead collapsed
     the panel and shoved the whole page around, twice, in the time one fetch
     took. */
  const pendingMissingTileCount = Math.max(
    0,
    Math.min(COLLECTION_PAGE_SIZE, poolMissingTotal - missingPageStart),
  );
  const goatPageStart = Math.max(0, missingPageStart - poolMissingTotal);
  const goatPageCapacity = COLLECTION_PAGE_SIZE - (activeMissingPage
    ? activeMissingPage.players.length + activeMissingPage.teams.length
    : pendingMissingTileCount);
  const missingGoats = allMissingGoats.slice(goatPageStart, goatPageStart + goatPageCapacity);
  const pendingGoatTileCount = activeMissingPage
    ? 0
    : Math.max(0, Math.min(goatPageCapacity, missingGoatTotal - goatPageStart));
  const serverPagePending = useServerCollection && !activeServerPage && serverMissingKey !== serverCacheKey;
  const showPagePlaceholders = serverPagePending || (serverLoading && pageCards.length === 0);
  // On the very first sync nothing has loaded yet, so we don't know the
  // rarities or the size; a search is just as unpredictable. In those cases show
  // a "Loading collection..." line instead of guessing a grid of cards.
  const knownCollectionShape = Object.keys(serverTierCounts).length > 0;
  const showLoadingMessage = showPagePlaceholders && (!knownCollectionShape || Boolean(trimmedQuery));
  const showSkeletonGrid = skeletonSim === "page" || (showPagePlaceholders && !showLoadingMessage);
  // Skeletons mirror what the current filter will return: a rarity filter
  // (without a search) resolves to exactly that rarity's count rather than a
  // full page of placeholders.
  const placeholderCount = Math.max(1, Math.min(collectionPageSize, filteredTotal - pageStart));
  const placeholderTiers: Array<ManiaCardTier | null> = showSkeletonGrid
    ? (sortMode !== "rarity" || duplicatesOnly || mark !== null || cardKind !== null) && tierFilter === "all"
      // Sorted by pull date the page mixes rarities unpredictably, so the
      // skeletons take a rarity-less face rather than claiming a page of
      // commons that the loaded cards then contradict.
      ? Array.from({ length: placeholderCount }, () => null)
      : placeholderTiersForPage({
          count: placeholderCount,
          pageStart,
          tierFilter,
          tierCounts: serverTierCounts,
        })
    : [];
  const recyclable = useServerCollection ? serverMetaPage?.duplicateShardTotal ?? 0 : wallet ? duplicateShardTotal(wallet) : 0;
  const selectedShardTotal = cards
    .filter((card) => selected.has(packCardKeyOf(card)))
    .reduce((sum, card) => sum + wholeCardShardValue(card), 0);
  const filteredShardTotal = useServerCollection
    ? serverMetaPage?.filteredShardTotal ?? 0
    : visibleCards.reduce((sum, card) => sum + wholeCardShardValue(card), 0);
  const selectedCount = selectionScope === "all" ? filteredTotal : selected.size;
  const bulkShardTotal = selectionScope === "all" ? filteredShardTotal : selectedShardTotal;
  // Board copies a recycle would take: every board card past its last copy
  // (duplicates), or all of a picked card's (whole).
  const duplicatesOffBoard = [...onBoard.keys()].reduce((sum, key) => sum + offBoard(key, 1), 0);
  const selectedOffBoard = [...selected].reduce((sum, key) => sum + offBoard(key, 0), 0);
  // "Select all" recycles on the server's filter, so which board cards match isn't known here.
  const boardHasCards = [...onBoard.values()].some((count) => count > 0);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setCollectionPage(0);
    setMissingPageIndex(0);
    setSelected(new Set());
    setSelectionScope("manual");
    setConfirmBulk(false);
  }, [trimmedQuery, tierFilter, sortMode, duplicatesOnly, mark, cardKind]);

  useEffect(() => {
    if (selectionScope !== "all") setSelected(new Set());
    setConfirmBulk(false);
  }, [currentPage, selectionScope]);

  useEffect(() => {
    if (collectionPage <= totalPages - 1) return;
    setCollectionPage(Math.max(0, totalPages - 1));
  }, [collectionPage, totalPages]);

  // Pulling the last players off a page while the list is open shrinks it
  // under the reader's feet; land them on the new last page instead.
  useEffect(() => {
    if (!missingOpen || missingPageIndex <= missingTotalPages - 1) return;
    setMissingPageIndex(Math.max(0, missingTotalPages - 1));
  }, [missingOpen, missingPageIndex, missingTotalPages]);

  useEffect(() => {
    if (!walletReady || !useServerCollection) {
      setServerPage(null);
      setServerLoading(false);
      setServerMissingKey(null);
      return;
    }
    /* The missing list owns the grid and the search box while it is open, so
       the card pages behind it stop chasing the query: typing would otherwise
       cost two round trips per keystroke and re-render card thumbnails nobody
       is looking at. What still gets through is a wallet push landing, since
       that is the one thing that moves the header's own counts, and a header
       that disagreed with the list under it would read as a bug. Closing the
       list re-runs this with whatever filter is current. */
    const refreshed = lastServerRefreshRef.current !== serverRefreshKey;
    lastServerRefreshRef.current = serverRefreshKey;
    if (missingOpen && !refreshed) return;
    let cancelled = false;
    const cachedPage = serverCollectionPageCache.get(serverCacheKey) ?? null;
    setServerMissingKey((key) => (key === serverCacheKey ? null : key));
    if (cachedPage) {
      setServerPage({ cacheKey: serverCacheKey, filterKey: serverFilterKey, page: cachedPage });
    }
    setServerLoading(!cachedPage);
    void fetchServerPackCollectionPage({
      data: {
        page: collectionPage,
        pageSize: collectionPageSize,
        tier: tierFilter,
        query: trimmedQuery,
        sort: sortMode,
        duplicatesOnly,
        mark,
        teams: true,
        teamsOnly,
        playersOnly,
      },
    })
      .then((page) => {
        if (cancelled) return;
        if (page) serverCollectionPageCache.set(serverCacheKey, page);
        const nextPage = page ?? cachedPage;
        if (nextPage) setServerPage({ cacheKey: serverCacheKey, filterKey: serverFilterKey, page: nextPage });
        else setServerMissingKey(serverCacheKey);
      })
      .catch(() => {
        if (!cancelled && !cachedPage) {
          setServerMissingKey(serverCacheKey);
          setServerPage((current) => (current?.cacheKey === serverCacheKey ? null : current));
        }
      })
      .finally(() => {
        if (!cancelled) setServerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [walletReady, useServerCollection, missingOpen, collectionPage, tierFilter, trimmedQuery, sortMode, duplicatesOnly, mark, teamsOnly, playersOnly, serverCacheKey, serverFilterKey, serverRefreshKey]);

  /* A binder turns its page as a page, so the spreads either side are read
     ahead, faces and all: by the time the reader turns, the next page is a
     cache hit and the leaf lands on cards rather than on loading slots. */
  useEffect(() => {
    // Whatever was read ahead sat next to a page that is no longer on screen.
    setReadAhead((current) => (current.length ? [] : current));
    if (!binder || !useServerCollection || missingOpen || !activeServerPage) return;
    let cancelled = false;
    // The next spread first: it is the likelier turn.
    const neighbours = [collectionPage + 1, collectionPage - 1].filter((index) => index >= 0 && index < totalPages);
    const found = new Map<number, CollectedCard[]>();
    const publish = () => {
      if (!cancelled) setReadAhead(neighbours.flatMap((index) => found.get(index) ?? []));
    };
    const timer = window.setTimeout(() => {
      for (const index of neighbours) {
        const request = { ...serverRequest, page: index };
        const key = serverCollectionCacheKey(request);
        const cached = serverCollectionPageCache.get(key);
        if (cached) {
          found.set(index, cached.cards as CollectedCard[]);
          continue;
        }
        void fetchServerPackCollectionPage({
          data: {
            page: index,
            pageSize: collectionPageSize,
            tier: tierFilter,
            query: trimmedQuery,
            sort: sortMode,
            duplicatesOnly,
            mark,
            teams: true,
            teamsOnly,
            playersOnly,
          },
        })
          .then((page) => {
            if (cancelled || !page) return;
            serverCollectionPageCache.set(key, page);
            found.set(index, page.cards as CollectedCard[]);
            publish();
          })
          .catch(() => {});
      }
      if (found.size > 0) publish();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // serverCacheKey stands for the whole request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binder, useServerCollection, missingOpen, Boolean(activeServerPage), serverCacheKey, totalPages]);

  /* The missing list, read only while it is on screen. Not cached across
     opens like the collection pages are: the point of the list is which
     players are still out there, and a pack pulled a minute ago has already
     changed the answer. */
  useEffect(() => {
    if (!missingOpen) return;
    let cancelled = false;
    setMissingFailed(false);
    void fetchServerPackCollectionMissing({
      data: { page: missingPageIndex, pageSize: COLLECTION_PAGE_SIZE, query: trimmedQuery, pool: teamsOnly ? "teams" : playersOnly ? "players" : "all" },
    })
      .then((page) => {
        if (cancelled) return;
        if (page) setMissingPage({ key: missingRequestKey, page });
        else setMissingFailed(true);
      })
      .catch(() => {
        if (!cancelled) setMissingFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [missingOpen, missingPageIndex, trimmedQuery, missingRequestKey, serverRefreshKey, teamsOnly, playersOnly]);


  if (!wallet) return null;

  // Merged by default. The Players and Teams lenses narrow progress and the
  // missing list to that reward pool; GOATs belong to player completion.
  const goatRosterTotal = HONORARY_PLAYERS.length;
  const goatsOwned = Math.max(0, goatRosterTotal - goatMissingCount);
  const progressOwned = teamsOnly ? teamsOwned : serverPoolProgress
    ? serverPoolProgress.poolOwnedCount + goatsOwned + (playersOnly ? 0 : teamsOwned)
    : collectionTotal;
  const progressPool = teamsOnly ? teamPoolTotal : serverPoolProgress
    ? serverPoolProgress.poolTotal + goatRosterTotal + (playersOnly ? 0 : teamPoolTotal)
    : wallet.poolTotal !== null
      ? wallet.poolTotal + goatRosterTotal
      : null;
  const retiredOwned = serverPoolProgress?.retiredOwnedCount ?? 0;
  const progressPercent =
    progressPool !== null && progressPool > 0 ? Math.min(100, (progressOwned / progressPool) * 100) : null;
  // One placeholder rather than two: the ratio is a single unit of text next
  // to the noun, and the noun is the only part a translator moves.
  const progressCounts = progressPool
    ? `${progressOwned.toLocaleString("en-US")} / ${progressPool.toLocaleString("en-US")}`
    : progressOwned.toLocaleString("en-US");

  return (
    <section className="mx-auto w-full max-w-[820px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-bold text-white"><Trans>Collection</Trans></h2>
            {/* translate="no": these counts rewrite as pool totals and wallet
                pushes land; auto-translate's <font> rewrites detach the text
                nodes React keeps updating. */}
            <span translate="no" className="text-[12px] text-osu-f1 tabular-nums">
              <Trans>{progressCounts} cards</Trans>
            </span>
          </div>
          {progressPercent !== null && (
            <div className="mt-1 flex items-center gap-1.5">
              <div className="h-1 w-[140px] overflow-hidden rounded-full bg-osu-b3/40">
                <div
                  className="h-full rounded-full bg-osu-pink/70 transition-[width] duration-500"
                  style={{ width: `${Math.max(0, progressPercent)}%` }}
                />
              </div>
              <span className="text-[10px] text-osu-f1 tabular-nums">
                {progressPercent.toFixed(1)}%
              </span>
              {/* The one place a collector asks "who am I still missing?", so
                  the answer hangs off the number that raised the question.
                  It's a real label ("N missing"), so it stays translatable;
                  dom-translate-guard.ts survives the rewrites as wallet
                  pushes land. */}
              {useServerCollection && (missingCount > 0 || missingOpen) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMissing((open) => !open);
                    exitSelecting();
                  }}
                  aria-pressed={missingOpen}
                  className={`text-[10px] font-semibold transition-colors cursor-pointer ${
                    missingOpen ? "text-white" : "text-osu-pink-light hover:text-white"
                  }`}
                >
                  {missingOpen
                    ? t`back to collection`
                    : t`${missingCount.toLocaleString("en-US")} missing`}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3" data-select-keep="">
          <span className="flex items-center gap-1.5 text-[12px] text-osu-f1">
            <Recycle className="h-3.5 w-3.5" />
            {/* Keyed on the value so each shard change replays a small pop */}
            <motion.span
              key={wallet.shards}
              className="inline-block font-semibold text-white tabular-nums"
              initial={{ scale: 1.25 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
            >
              {wallet.shards.toLocaleString("en-US")}
            </motion.span>
            {/* The count keeps its own message-free span: the key on it is
                what replays the pop, and a <Trans> around it would hand the
                placeholder a key of its own. */}
            <Trans>shards</Trans>
          </span>
          {recyclable > 0 && !selecting && !missingOpen && (
            <span className="relative inline-flex">
            {/* How many leave the board, as a note over the button: inside it,
                the longer text widened the button and re-wrapped the row. */}
            {recycleAllHint && duplicatesOffBoard > 0 && (
              <span className="pointer-events-none absolute bottom-full right-0 z-10 mb-1.5 whitespace-nowrap rounded-md border border-osu-b3/60 bg-osu-b5 px-2 py-1 text-[11px] font-semibold text-osu-l2 shadow-lg">
                {plural(duplicatesOffBoard, { one: "# comes off the board", other: "# come off the board" })}
              </span>
            )}
            <button
              ref={recycleAllButtonRef}
              type="button"
              onPointerDown={(event) => {
                // Primary button only; another pointer must never start a recycle.
                if (event.button !== 0) return;
                startRecycleAllHold(event.currentTarget);
              }}
              onPointerUp={cancelRecycleAllHold}
              onPointerLeave={cancelRecycleAllHold}
              onPointerCancel={cancelRecycleAllHold}
              /* Second line of defence behind the touchstart listener above,
                 for mouse and pen long-presses: the button has no context
                 action of its own, so the native menu is never wanted. */
              onContextMenu={(event) => event.preventDefault()}
              /* Enter and Space hold too, so the gesture is not pointer-only.
                 Both are prevented from firing the button's own click, and the
                 auto-repeat while a key is held is ignored by the guard in
                 startRecycleAllHold. */
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                startRecycleAllHold(event.currentTarget);
              }}
              onKeyUp={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                cancelRecycleAllHold();
              }}
              onBlur={cancelRecycleAllHold}
              // Holding on a phone is a press, not scrolling or a native callout.
              style={{ touchAction: "none", WebkitTouchCallout: "none" }}
              aria-label={t`Hold to recycle every duplicate, worth ${recyclable} shards`}
              className="relative overflow-hidden rounded-lg border border-osu-pink/30 bg-osu-pink/10 px-2.5 py-1 text-[11px] font-semibold text-osu-pink-light transition-colors select-none hover:border-osu-pink/50 hover:bg-osu-pink/20 hover:text-white cursor-pointer"
            >
              {/* The hold itself. Sweeps across on press and drains fast on an
                  early release, so an aborted hold reads as aborted. */}
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-osu-pink/40"
                style={{
                  width: holdingRecycleAll ? "100%" : "0%",
                  transition: `width ${holdingRecycleAll ? RECYCLE_ALL_HOLD_MS : 160}ms linear`,
                }}
              />
              {/* The hint is shorter than the label, so it rides an invisible
                  copy of the label as a sizer: an aborted hold swaps the text
                  without the button shrinking and nudging Select sideways. */}
              <span className="relative grid place-items-center">
                <span aria-hidden="true" className="col-start-1 row-start-1 invisible">
                  <Trans>Recycle duplicates +{recyclable}</Trans>
                </span>
                <span className="col-start-1 row-start-1">
                  {recycleAllHint ? t`hold to recycle` : t`Recycle duplicates +${recyclable}`}
                </span>
              </span>
            </button>
            </span>
          )}
          {/* Selecting and recycling act on held cards; the missing list has
              none, so both controls step aside while it is open. */}
          {collectionTotal > 0 && !missingOpen && (
            <button
              type="button"
              onClick={() => (selecting ? exitSelecting() : setSelecting(true))}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                selecting
                  ? "border-osu-pink/50 bg-osu-pink/15 text-white"
                  : "border-osu-b3/40 bg-osu-b4/40 text-osu-f1 hover:bg-osu-b4/70 hover:text-white"
              }`}
              aria-pressed={selecting}
            >
              {selecting ? t`Done` : t`Select`}
            </button>
          )}
        </div>
      </div>

      {showLoginNudge ? (
        <div className="mt-2 text-[11px] text-osu-f1">
          <Trans>
            Saved in this browser only.{" "}
            <a
              href={`/api/auth/osu?next=${encodeURIComponent("/packs")}`}
              className="inline-flex items-center gap-1 font-semibold text-osu-pink-light hover:text-white hover:underline underline-offset-2"
            >
              <LogIn className="h-3 w-3" />
              Log in with osu!
            </a>{" "}
            to sync your collection across devices.
          </Trans>
        </div>
      ) : syncStatus !== "local" ? (
        <div className="mt-2 text-[11px] text-osu-f1">
          {syncStatus === "synced" ? t`Synced to your osu! account.` : t`Syncing to your osu! account...`}
        </div>
      ) : null}

      {(collectionTotal > 0 || missingOpen || useServerCollection) && (
        <>
        <div
          className="mt-4 flex scroll-mt-[76px] flex-wrap items-center gap-x-3 gap-y-2"
          data-select-keep=""
        >
          <div className="relative w-[220px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-osu-f1" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={missingOpen ? t`find a missing card...` : t`find a card...`}
              className="w-full rounded-lg border border-osu-b3/40 bg-osu-b4/40 py-1.5 pl-8 pr-3 text-[12px] text-white placeholder:text-osu-f1/70 outline-none transition-colors focus:border-osu-pink/40"
            />
          </div>
          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={() =>
                setSkeletonSim((mode) => (mode === "off" ? "cards" : mode === "cards" ? "page" : "off"))
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                skeletonSim !== "off"
                  ? "border-osu-pink/50 bg-osu-pink/15 text-white"
                  : "border-osu-b3/40 bg-osu-b4/40 text-osu-f1 hover:bg-osu-b4/70 hover:text-white"
              }`}
              aria-pressed={skeletonSim !== "off"}
              title="Dev only: cycle card skeletons, then the pending-page grid"
            >
              <ImageOff className="h-3.5 w-3.5" />
              {skeletonSim === "off" ? "Skeletons" : skeletonSim === "cards" ? "Skeletons: cards" : "Skeletons: page"}
            </button>
          )}
        </div>

        {/* Rarity is a property of a minted card, so the row has nothing to
            say about players nobody has dealt this collector yet. Bare text in
            each tier's own colour rather than a bordered pill each: a dozen
            owned tiers filled three rows of chrome, and the tier name is
            already the loudest thing a chip could say. */}
        {ownedTiers.length > 1 && !missingOpen && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5" data-select-keep="">
            {(["all", ...ownedTiers] as Array<ManiaCardTier | "all" | null>).map((tier) => {
              const value = tier === null ? "unrated" : tier;
              const selected = tierFilter === value;
              // Tier names themselves stay English: the same label is
              // printed onto the card faces.
              const label = tier === "all" ? t`All` : tier === null ? t`Unrated` : MANIA_TIER_STYLES[tier].label;
              const count = tier === "all" ? collectionTotal : tierCounts.get(tier ?? "unrated") ?? 0;
              const availableCount = tier === "all"
                ? useServerCollection ? Object.values(availableTierCounts).reduce((sum, count) => sum + count, 0) : collectionTotal
                : availableTierCounts[tier ?? "unrated"] ?? count;
              const countWidth = String(availableCount).length + (tier === "goat" ? 1 + String(HONORARY_PLAYERS.length).length : 0);
              const rgb = tier === "all" || tier === null ? null : tierChipRgb(tier);
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTierFilter(selected ? "all" : (value as CollectionTierFilter))}
                  disabled={count === 0 && !selected}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-extrabold transition-colors disabled:cursor-default disabled:opacity-35 ${
                    rgb
                      ? selected
                        ? ""
                        : "opacity-65 hover:opacity-100"
                      : selected
                        ? "bg-osu-b4 text-white"
                        : "text-osu-f1 hover:text-white"
                  }`}
                  style={rgb ? { color: `rgb(${rgb})`, backgroundColor: selected ? `rgba(${rgb}, 0.16)` : undefined } : undefined}
                  aria-pressed={selected}
                >
                  {label}
                  {/* GOAT is a fixed, finite set, so the count reads as
                      progress against the roster rather than a bare total. */}
                  <span translate="no" className="text-right font-semibold tabular-nums opacity-60" style={{ width: `${countWidth}ch` }}>
                    {tier === "goat" ? `${count}/${HONORARY_PLAYERS.length}` : count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* The lenses that cut across every rarity, under it rather than
            over it: which rarity you are looking at is the bigger choice, and
            these stay on whichever one is picked. */}
        {(!missingOpen || useServerCollection) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1" data-select-keep="">
            {!missingOpen && <MarkFilters value={mark} counts={markCounts} availableCounts={filterCounts?.marks} onChange={(next) => {
              setMark(next);
              // A team is never its collector's own card.
              if (next === "self" && teamsOnly) applyCardKind("players");
            }} selfFace={viewer?.avatarUrl} />}
            {!missingOpen && (filterCounts?.duplicates ?? duplicateCardCount) > 0 && (
              <button
                type="button"
                onClick={() => setDuplicatesOnly((on) => !on)}
                disabled={duplicateCardCount === 0 && !duplicatesOnly}
                className={`${lensChipClass} disabled:cursor-default disabled:opacity-35 ${duplicatesOnly ? "bg-osu-pink/20 text-white" : "text-osu-f1 hover:text-white"}`}
                title={t`Cards you hold more than one copy of.`}
                aria-pressed={duplicatesOnly}
              >
                <Trans>Duplicates</Trans>
                <span translate="no" className="text-right tabular-nums opacity-60" style={{ width: `${String(filterCounts?.duplicates ?? duplicateCardCount).length}ch` }}>{duplicateCardCount}</span>
              </button>
            )}
            {useServerCollection && (
              <button
                type="button"
                onClick={() => applyCardKind(playersOnly ? null : "players")}
                className={`${lensChipClass} ${playersOnly ? "bg-osu-pink/20 text-white" : "text-osu-f1 hover:text-white"}`}
                aria-pressed={playersOnly}
              >
                <Trans>Players</Trans>
                <span translate="no" className="tabular-nums opacity-60">{serverMetaPage?.playerCount ?? serverPage?.page.playerCount ?? Math.max(0, collectionTotal - teamCount)}</span>
              </button>
            )}
            {useServerCollection && (
              <button
                type="button"
                onClick={() => {
                  applyCardKind(teamsOnly ? null : "teams");
                  if (mark === "self") setMark(null);
                  if (tierFilter === "untracked") setTierFilter("all");
                }}
                className={`${lensChipClass} ${teamsOnly ? "bg-osu-pink/20 text-white" : "text-osu-f1 hover:text-white"}`}
                aria-pressed={teamsOnly}
              >
                <Trans>Teams</Trans>
                <span translate="no" className="tabular-nums opacity-60">{teamCount}</span>
              </button>
            )}
            {!missingOpen && useServerCollection && retiredOwned > 0 && (
              <button
                type="button"
                onClick={() => setTierFilter(tierFilter === "untracked" ? "all" : "untracked")}
                disabled={teamsOnly}
                className={`${lensChipClass} disabled:cursor-default disabled:opacity-35 ${tierFilter === "untracked" ? "bg-osu-pink/20 text-white" : "text-osu-f1 hover:text-white"}`}
                title={t`Cards you own for players who can no longer be pulled: they are out of the top 100 in every tracked country and have not opted in. They rejoin the pool, and the completion count, if they come back.`}
                aria-pressed={tierFilter === "untracked"}
              >
                <Trans>Not tracked</Trans>
                <span translate="no" className="text-right tabular-nums opacity-60" style={{ width: `${String(retiredOwned).length}ch` }}>{teamsOnly ? 0 : retiredOwned}</span>
              </button>
            )}
          </div>
        )}

        {/* Ordering and paging, kept off the chip row above: chips change what
            is in the set, these change how it is presented. Plain text rather
            than pills, like the /maps and /skins listings, so a sort never
            reads as one more filter. */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2" data-select-keep="">
          {missingOpen ? (
            // The list runs in pool order, so there is nothing to sort by; the
            // label says what the grid below holds instead.
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">
              <Trans>Still missing</Trans>
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55"><Trans>Sort by</Trans></span>
              {COLLECTION_SORTS.map((option) => {
                const isActive = sortMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => applySortMode(option.id)}
                    aria-pressed={isActive}
                    title={i18n._(option.hint)}
                    className={`text-[12.5px] font-semibold transition-colors cursor-pointer ${
                      isActive ? "text-white" : "text-osu-f1 hover:text-osu-pink-light"
                    }`}
                  >
                    {i18n._(option.label)}
                  </button>
                );
              })}
            </div>
          )}
          {missingOpen
            ? missingTotalPages > 1 && (
                <CollectionPager
                  page={missingCurrentPage}
                  totalPages={missingTotalPages}
                  pageStart={missingPageStart}
                  pageEnd={missingPageEnd}
                  total={missingTotal}
                  noun="cards"
                  onPageChange={setMissingPageIndex}
                />
              )
            : totalPages > 1 && (
                <CollectionPager
                  page={currentPage}
                  totalPages={totalPages}
                  pageStart={pageStart}
                  pageEnd={pageEnd}
                  total={filteredTotal}
                  onPageChange={setCollectionPage}
                />
              )}
        </div>
        </>
      )}

      {missingOpen ? (
        <>
          {missingFailed && !activeMissingPage ? (
            <div className="mt-6 rounded-xl border border-osu-b3/40 bg-osu-b4/40 px-6 py-8 text-center text-[12px] text-osu-f1">
              <Trans>The draw pool could not be read just now. Try again in a moment.</Trans>
            </div>
          ) : activeMissingPage && missingTotal === 0 ? (
            <div className="mt-6 rounded-xl border border-osu-b3/40 bg-osu-b4/40 px-6 py-8 text-center text-[12px] text-osu-f1">
              {trimmedQuery
                ? t`No missing card matches "${activeQuery.trim()}".`
                : t`Nothing missing. Every card in this pool is in your collection.`}
            </div>
          ) : activeMissingPage?.total || missingGoats.length > 0 ||
            (!activeMissingPage && (pendingMissingTileCount > 0 || pendingGoatTileCount > 0)) ? (
            // translate="no" like the streak board's rows: usernames and pool
            // ranks, redrawn on every page turn. GOAT variants are part of the
            // same missing-card run; their gold chrome is enough distinction.
            <div translate="no" className="mt-4 grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-5">
              {activeMissingPage ? (
                <>
                  {activeMissingPage.players.map((player) => (
                    <MissingPlayerTile key={player.userId} player={player} wishlist={wishlist} />
                  ))}
                  {activeMissingPage.teams.map((team) => <MissingTeamTile key={`team:${team.teamId}`} team={team} />)}
                  {missingGoats.map((player) => <MissingGoatTile key={`goat:${player.id}`} player={player} />)}
                </>
              ) : (
                <>
                  {Array.from({ length: pendingMissingTileCount }, (_, index) => (
                    <MissingPlayerPlaceholder key={`missing-placeholder-${index}`} />
                  ))}
                  {Array.from({ length: pendingGoatTileCount }, (_, index) => (
                    <MissingPlayerPlaceholder key={`missing-goat-placeholder-${index}`} />
                  ))}
                </>
              )}
            </div>
          ) : null}
        </>
      ) : collectionTotal === 0 && !serverLoading && !serverPagePending ? (
        <div className="mt-6 rounded-xl border border-osu-b3/40 bg-osu-b4/40 px-6 py-8 text-center text-[12px] text-osu-f1">
          <Trans>No cards yet. Open a pack to start your collection.</Trans>
        </div>
      ) : showLoadingMessage ? (
        <div className="mt-4 flex min-h-[240px] items-center justify-center gap-2 rounded-xl border border-osu-b3/40 bg-osu-b4/40 text-[12px] text-osu-f1">
          <Loader2 className="h-4 w-4 animate-spin text-osu-pink" />
          <Trans>Loading collection...</Trans>
        </div>
      ) : filteredTotal === 0 && !serverLoading && !serverPagePending ? (
        <div className="mt-6 rounded-xl border border-osu-b3/40 bg-osu-b4/40 px-6 py-8 text-center text-[12px] text-osu-f1">
          {/* Quotes the query the results actually came from, not what is in
              the box right now, so the count and the text agree while a
              debounced search is still settling. */}
          {trimmedQuery
            ? t`No cards match "${activeQuery.trim()}".`
            : t`No cards match the selected rarity.`}
        </div>
      ) : (
        <BinderOrGrid
          binder={binder}
          page={currentPage}
          ready={!showSkeletonGrid}
          settled={pageCards.every((card) => !card.skills || Boolean(getMemoryCardThumbnail(cardThumbnailKeyForCollectionCard(card))))}
          className={`mt-4 ${selecting ? "select-none" : ""}`}
        >
          {showSkeletonGrid
            ? placeholderTiers.map((tier, index) => <CollectionCardPlaceholder key={`placeholder-${index}`} tier={tier} team={teamsOnly} />)
            : pageCards.map((card) => {
            const cardKey = packCardKeyOf(card);
            const dupValue = duplicateShardValue(card);
            const lastCopyValue = shardValueForTier(card.tier);
            const confirming = confirmCardKey === cardKey;
            const thumbnail = skeletonSim === "cards" ? null : getMemoryCardThumbnail(cardThumbnailKeyForCollectionCard(card));
            const cardSelected = selectionScope === "all" || selected.has(cardKey);
            return (
              <div
                key={cardKey}
                data-card-id={cardKey}
                data-select-keep=""
                {...cardContextMenu((x, y) => {
                  setMenuConfirm(false);
                  setMenu({
                    card,
                    cardKeys: selecting && cardSelected
                      ? selectionScope === "all" ? pageCards.map(packCardKeyOf) : Array.from(selected)
                      : [cardKey],
                    cardCount: selecting && cardSelected ? selectedCount : 1,
                    x: Math.max(8, Math.min(x, window.innerWidth - 208)),
                    y: Math.max(8, Math.min(y, window.innerHeight - 480)),
                  });
                })}
              >
                {selecting ? (
                  <button
                    type="button"
                    onPointerDown={(event) => {
                      if (event.pointerType !== "mouse") {
                        suppressClickRef.current = false;
                        return;
                      }
                      if (event.button !== 0) return;
                      // Native drag/text selection would hijack the sweep.
                      event.preventDefault();
                      suppressClickRef.current = true;
                      dragRef.current = { mode: !cardSelected };
                      applySelect(cardKey, dragRef.current.mode);
                    }}
                    onClick={() => {
                      // Touch taps and keyboard activation; mouse was already
                      // handled on pointer down.
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        return;
                      }
                      toggleSelected(cardKey);
                    }}
                    className="relative block w-full cursor-pointer"
                    aria-pressed={cardSelected}
                    aria-label={cardSelected ? t`Deselect ${shown(card.userId, card.username)}` : t`Select ${shown(card.userId, card.username)}`}
                  >
                    <CollectionCardTile card={card} thumbnail={thumbnail} canBackfill={syncStatus !== "syncing"} onApplyMint={applyMintAndRefresh} onThumbnailError={handleThumbnailError} edition={(editions[cardKey]?.[0] as RunEdition | undefined) ?? null} />
                    <span
                      className={`pointer-events-none absolute inset-0 rounded-[10px] ${
                        cardSelected ? "ring-2 ring-osu-pink" : "bg-black/45"
                      }`}
                    />
                    {cardSelected && (
                      <span className="absolute left-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-osu-pink text-white">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      setSpotlight({
                        card,
                        thumbnail,
                        rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
                        edition: (editions[cardKey]?.[0] as RunEdition | undefined) ?? null,
                      });
                      setLiftedCardKey(cardKey);
                    }}
                    className="block w-full transition-transform duration-150 hover:-translate-y-1 cursor-pointer"
                    style={liftedCardKey === cardKey ? { visibility: "hidden" } : undefined}
                    aria-label={t`View ${shown(card.userId, card.username)}'s card`}
                  >
                    <CollectionCardTile card={card} thumbnail={thumbnail} canBackfill={syncStatus !== "syncing"} onApplyMint={applyMintAndRefresh} onThumbnailError={handleThumbnailError} edition={(editions[cardKey]?.[0] as RunEdition | undefined) ?? null} />
                  </button>
                )}
                {/* A binder pocket holds the card alone; recycling goes through Select there. */}
                {selecting || binder || card.recyclable === false ? null : card.copies > 1 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      // cards of it on the board coming off: ask once first
                      if (offBoard(cardKey, 1) > 0 && !confirming) {
                        setConfirmCardKey(cardKey);
                        return;
                      }
                      setConfirmCardKey(null);
                      runRecycle(() => onRecycleCard(cardKey), event.currentTarget);
                    }}
                    className={`mx-auto mt-1.5 flex items-center gap-1 text-[10px] transition-colors hover:text-white cursor-pointer ${confirming ? "font-bold text-osu-pink-light" : "text-osu-f1"}`}
                    title={t`Recycle ${plural(card.copies - 1, {
                      one: "# duplicate copy",
                      other: "# duplicate copies",
                    })}`}
                  >
                    <Recycle className="h-3 w-3" />
                    {confirming ? t`sure? ${offBoard(cardKey, 1)} off the board` : `+${dupValue}`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(event) => {
                      if (!confirming) {
                        setConfirmCardKey(cardKey);
                        return;
                      }
                      setConfirmCardKey(null);
                      runRecycle(() => onRecycleWhole(cardKey), event.currentTarget);
                    }}
                    className={`mx-auto mt-1.5 flex items-center gap-1 text-[10px] transition-colors cursor-pointer ${
                      confirming ? "font-bold text-osu-pink-light" : "text-osu-f1/70 hover:text-white"
                    }`}
                    title={t`Recycle this card (removes it from your collection)`}
                  >
                    <Recycle className="h-3 w-3" />
                    {confirming ? (offBoard(cardKey, 0) > 0 ? t`sure? ${offBoard(cardKey, 0)} off the board` : t`sure? +${lastCopyValue}`) : `+${lastCopyValue}`}
                  </button>
                )}
              </div>
            );
          })}
        </BinderOrGrid>
      )}

      {missingOpen
        ? missingTotalPages > 1 && missingTotal > 0 && (
            <div className="mt-5 flex justify-center" data-select-keep="">
              <CollectionPager
                page={missingCurrentPage}
                totalPages={missingTotalPages}
                pageStart={missingPageStart}
                pageEnd={missingPageEnd}
                total={missingTotal}
                noun="players"
                onPageChange={setMissingPageIndex}
              />
            </div>
          )
        : totalPages > 1 && filteredTotal > 0 && (
            <div className="mt-5 flex justify-center" data-select-keep="">
              <CollectionPager
                page={currentPage}
                totalPages={totalPages}
                pageStart={pageStart}
                pageEnd={pageEnd}
                total={filteredTotal}
                // The page turns in place: the reader stays by this pager to
                // turn the next one rather than being sent back up to the top.
                onPageChange={setCollectionPage}
              />
            </div>
          )}

      {selecting && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div
            className="pointer-events-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-full border border-osu-b3/50 bg-osu-b5 px-5 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
            data-select-keep=""
          >
            <span className="text-[12px] text-osu-f1 tabular-nums">
              <Trans><span className="font-bold text-white">{selectedCount}</span> selected</Trans>
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectionScope("manual");
                setSelected(new Set(pageCards.map(packCardKeyOf)));
                setConfirmBulk(false);
              }}
              className="text-[12px] text-osu-f1 transition-colors hover:text-white cursor-pointer"
            >
              <Trans>select page</Trans>
            </button>
            {filteredTotal > pageCards.length && (
              <button
                type="button"
                onClick={() => {
                  setSelectionScope("all");
                  setSelected(new Set());
                  setConfirmBulk(false);
                }}
                className={`text-[12px] transition-colors cursor-pointer ${
                  selectionScope === "all" ? "font-bold text-white" : "text-osu-f1 hover:text-white"
                }`}
              >
                <Trans>select all</Trans>
              </button>
            )}
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelected(new Set());
                  setSelectionScope("manual");
                  setConfirmBulk(false);
                }}
                className="text-[12px] text-osu-f1 transition-colors hover:text-white cursor-pointer"
              >
                <Trans>clear</Trans>
              </button>
            )}
            <button
              type="button"
              disabled={selectedCount === 0 || bulkShardTotal === 0 || bulkBusy}
              onClick={(event) => {
                if (!confirmBulk) {
                  setConfirmBulk(true);
                  return;
                }
                const anchor = event.currentTarget;
                setBulkBusy(true);
                void (async () => {
                  try {
                    const gained = selectionScope === "all"
                      ? await onRecycleWholeMatching({ tier: tierFilter, query: trimmedQuery, duplicatesOnly, mark, teamsOnly, playersOnly })
                      : await onRecycleWholeMany(Array.from(selected));
                    celebrateRecycle(gained, anchor);
                    if (gained > 0 && useServerCollection) setServerRefreshKey((key) => key + 1);
                    if (gained > 0) setBoardRead((read) => read + 1);
                    exitSelecting();
                  } finally {
                    setBulkBusy(false);
                  }
                })();
              }}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12px] font-bold text-white transition cursor-pointer disabled:cursor-default disabled:opacity-40 ${
                confirmBulk ? "bg-osu-pink brightness-110" : "bg-osu-pink hover:brightness-110"
              }`}
            >
              <Recycle className={`h-3.5 w-3.5 ${bulkBusy ? "animate-spin" : ""}`} />
              {bulkBusy
                ? t`Recycling...`
                : confirmBulk && selectionScope !== "all" && selectedOffBoard > 0
                  ? t`Sure? This also takes ${plural(selectedOffBoard, { one: "# card off the board", other: "# cards off the board" })}`
                  : confirmBulk && selectionScope === "all" && boardHasCards
                  ? t`Sure? ${plural(selectedCount, {
                      one: "# card leaves the collection, and off the board if it's there",
                      other: "# cards leave the collection, and any on the board come off it",
                    })}`
                  : confirmBulk
                  ? t`Sure? ${plural(selectedCount, {
                      one: "# card leaves the collection",
                      other: "# cards leave the collection",
                    })}`
                  : t`Recycle +${bulkShardTotal}`}
            </button>
          </div>
        </div>
      )}

      {shardBursts.map((burst) => (
        <div
          key={burst.id}
          className="pointer-events-none fixed z-50"
          style={{ left: burst.x, top: burst.y }}
          aria-hidden="true"
        >
          <motion.div
            className="flex -translate-x-1/2 items-center gap-1 text-[12px] font-bold text-osu-pink-light"
            style={{ textShadow: "0 1px 6px rgba(0,0,0,0.7)" }}
            initial={{ y: 2, opacity: 0, scale: 0.7 }}
            animate={{ y: -26, opacity: [0, 1, 1, 0], scale: 1 }}
            transition={{ duration: 0.65, ease: "easeOut" }}
          >
            <Recycle className="h-3.5 w-3.5" />
            +{burst.amount}
          </motion.div>
          {[-1, 0, 1].map((spread) => (
            <motion.span
              key={spread}
              className="absolute left-0 top-0 h-1.5 w-1.5 rounded-full bg-osu-pink"
              initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
              animate={{ x: spread * 22, y: -34 - Math.abs(spread) * 8, opacity: 0, scale: 0.4 }}
              transition={{ duration: 0.55, ease: "easeOut" }}
            />
          ))}
        </div>
      ))}

      {giftCard && <GiftSpareDialog card={giftCard} onClose={() => setGiftCard(null)} onSent={() => {
        if (onGiftSent) onGiftSent();
        else {
          serverCollectionPageCache.clear();
          setServerRefreshKey((value) => value + 1);
        }
      }} />}

      {releaseCard && onReleaseCopy && <ReleaseCopyDialog card={releaseCard} onClose={() => setReleaseCard(null)} onRelease={onReleaseCopy} onReleased={(gained) => {
        playRecycleClink(gained);
        serverCollectionPageCache.clear();
        setServerRefreshKey((value) => value + 1);
      }} />}

      {menu && (
        <>
          <div
            className="fixed inset-0 z-40"
            data-select-keep=""
            onPointerDown={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="fixed z-50 w-[200px] overflow-y-auto overscroll-contain rounded-lg border border-osu-b3/50 bg-osu-b5 py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
            style={{ left: menu.x, top: menu.y, maxHeight: `calc(100dvh - ${menu.y + 8}px)` }}
            role="menu"
            data-select-keep=""
          >
            <div className="flex items-center gap-2 px-3 py-1.5">
              {menu.card.team ? (
                <img src={teamImageProxyUrl(menu.card.team.flagUrl) ?? ""} alt="" className="h-[10px] w-5 rounded-sm object-cover" draggable={false} />
              ) : (
                <img src={honoraryAvatarUrl(menu.card.userId) ?? menu.card.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" draggable={false} />
              )}
              <UsernameText username={menu.card.username} userId={menu.card.userId} className="truncate text-[12px] font-bold text-white" />
            </div>
            <div className="mx-2 my-1 h-px bg-osu-b3/40" />
            {menu.card.team ? (
              <Link
                to="/team/$teamId"
                params={{ teamId: String(menu.card.team.teamId) }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white"
                role="menuitem"
                onClick={() => {
                  if (menu.card.team) rememberTeamName(menu.card.team.teamId, menu.card.team.name);
                  setMenu(null);
                }}
              >
                <Trans>View team</Trans>
              </Link>
            ) : (
              <Link
                to="/player/$username"
                params={{ username: menu.card.username }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white"
                role="menuitem"
                onClick={() => setMenu(null)}
              >
                <Trans>Open profile</Trans>
              </Link>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSelecting(true);
                setSelected(new Set([packCardKeyOf(menu.card)]));
                setConfirmBulk(false);
                setMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white cursor-pointer"
            >
              <Check className="h-3 w-3" />
              <Trans>Select cards...</Trans>
            </button>
            {binders && (
              <BinderMenuItems
                cardKeys={menu.cardKeys}
                cardCount={menu.cardCount}
                actions={binders}
                onDone={() => setMenu(null)}
              />
            )}
            {syncStatus === "synced" && menu.card.copies > 0 && (
              <button type="button" role="menuitem" onClick={() => { setGiftCard(menu.card); setMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white cursor-pointer">
                <Gift className="h-3 w-3" />{t`Gift a card…`}
              </button>
            )}
            {onReleaseCopy && syncStatus === "synced" && !menu.card.team && menu.card.recyclable !== false && menu.card.copies > 0
              && canPutBack(menu.card) && (
              <button type="button" role="menuitem" onClick={() => { setReleaseCard(menu.card); setMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white cursor-pointer">
                <Undo2 className="h-3 w-3" />{t`Put back in the pool…`}
              </button>
            )}
            {menu.card.recyclable !== false && menu.card.copies > 1 && (
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  runRecycle(() => onRecycleCard(packCardKeyOf(menu.card)), event.currentTarget);
                  setMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-osu-f1 transition-colors hover:bg-osu-b4/60 hover:text-white cursor-pointer"
              >
                <Recycle className="h-3 w-3" />
                <Trans>Recycle duplicates +{duplicateShardValue(menu.card)}</Trans>
                {offBoard(packCardKeyOf(menu.card), 1) > 0 ? (
                  <span className="ml-auto pl-2 text-[10px] text-osu-pink-light">{t`${offBoard(packCardKeyOf(menu.card), 1)} off the board`}</span>
                ) : null}
              </button>
            )}
            {menu.card.recyclable !== false && (
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  if (!menuConfirm) {
                    setMenuConfirm(true);
                    return;
                  }
                  runRecycle(() => onRecycleWhole(packCardKeyOf(menu.card)), event.currentTarget);
                  setMenu(null);
                }}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-osu-b4/60 cursor-pointer ${
                  menuConfirm ? "font-bold text-osu-pink-light" : "text-osu-f1 hover:text-white"
                }`}
              >
                <Recycle className="h-3 w-3" />
                {menuConfirm
                  ? offBoard(packCardKeyOf(menu.card), 0) > 0
                    ? t`Sure? It leaves the collection and the board`
                    : t`Sure? The card leaves the collection`
                  : menu.card.copies > 1
                    ? t`Recycle all copies +${wholeCardShardValue(menu.card)}`
                    : t`Recycle card +${wholeCardShardValue(menu.card)}`}
              </button>
            )}
          </div>
        </>
      )}

      <CardSpotlight
        target={spotlight}
        onClose={() => setSpotlight(null)}
        onExitComplete={() => setLiftedCardKey(null)}
      />
    </section>
  );
}

/* Only cards a pack can deal go back in the pool: the card, its GOAT and its
   circulating Eternal. A hand-granted variant (award-style Eternals among them)
   is never pulled, so its number would never come out again. */
function canPutBack(card: CollectedCard): boolean {
  const key = packCardKeyOf(card);
  return key === String(card.userId) || key === `${card.userId}:goat` || key === `${card.userId}:eternal`;
}

/* The collection page: the usual grid, or a supporter's binder pages. */
function BinderOrGrid({ binder, page, ready, settled, className, children }: {
  binder: SupporterBinderId | null;
  page: number;
  ready: boolean;
  settled: boolean;
  className: string;
  children: ReactNode;
}) {
  if (binder) return <BinderPages binder={binder} page={page} ready={ready} settled={settled} className={className}>{children}</BinderPages>;
  return <div className={`grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-5 ${className}`}>{children}</div>;
}
