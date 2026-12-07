import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  fetchLivePlayerFirstPlacesDirect,
  type LiveFirstPlacePlay,
  type LiveFirstPlacesSort,
  type LivePlayerFirstPlaces,
} from "../../lib/live-backend";
import { formatNumber } from "../../lib/format";
import { useLocale } from "../../lib/locale-context";
import { ScoreRowSkeleton } from "../ui/LoadingSkeleton";
import { KeyModeControl, type KeyFilter } from "./BestScoresControls";
import { TrackedScoreRow, getScoreRowLayout } from "./ScoreRows";

const PAGE_SIZE = 50;

function keyFilterKeys(keyFilter: KeyFilter): number {
  return keyFilter === "all" ? 0 : Number.parseInt(keyFilter, 10) || 0;
}

/* The maps a player stands first on among tracked players, read from the
   stored map boards (no osu! call), so unranked maps are in it. */
export function PlayerFirstPlacesPanel({
  userId,
  onOpenDetails,
}: {
  userId: number;
  onOpenDetails: (play: LiveFirstPlacePlay) => void;
}) {
  const { t } = useLingui();
  const locale = useLocale();
  const [keyFilter, setKeyFilter] = useState<KeyFilter>("all");
  const [sort, setSort] = useState<LiveFirstPlacesSort>("recent");
  // Only the maps someone else has a play on too.
  const [shared, setShared] = useState(false);
  const [page, setPage] = useState<LivePlayerFirstPlaces | null>(null);
  const [plays, setPlays] = useState<LiveFirstPlacePlay[]>([]);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const keys = keyFilterKeys(keyFilter);
  const minPlayers = shared ? 2 : 1;
  // The list on screen, so a page that lands after the filter changed is dropped.
  const listKey = `${userId}:${keys}:${minPlayers}:${sort}`;
  const listKeyRef = useRef(listKey);
  listKeyRef.current = listKey;

  useEffect(() => {
    setPage(null);
    setPlays([]);
    setKeyFilter("all");
    setSort("recent");
    setShared(false);
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    setPending(true);
    setFailed(false);
    setEnded(false);
    setLoadingMore(false);
    fetchLivePlayerFirstPlacesDirect(userId, { limit: PAGE_SIZE, keys, minPlayers, sort })
      .then((next) => {
        if (cancelled) return;
        setPage(next);
        setPlays(next.plays);
        setPending(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [keys, minPlayers, sort, userId]);

  // The picked keymode can have nothing left once the player filter is on.
  useEffect(() => {
    if (!page || pending || keyFilter === "all") return;
    if (!page.keyCounts.some((entry) => `${entry.keyCount}k` === keyFilter)) setKeyFilter("all");
  }, [keyFilter, page, pending]);

  const showMore = useCallback(() => {
    setLoadingMore(true);
    fetchLivePlayerFirstPlacesDirect(userId, { limit: PAGE_SIZE, offset: plays.length, keys, minPlayers, sort })
      .then((next) => {
        if (listKeyRef.current !== listKey) return;
        // The list can move between pages (a new first place shifts it down).
        setPlays((current) => {
          const seen = new Set(current.map((play) => play.beatmapId));
          return [...current, ...next.plays.filter((play) => !seen.has(play.beatmapId))];
        });
        if (next.plays.length === 0) setEnded(true);
      })
      .catch(() => {})
      .finally(() => {
        if (listKeyRef.current === listKey) setLoadingMore(false);
      });
  }, [keys, listKey, minPlayers, plays.length, sort, userId]);

  const layout = useMemo(() => ({
    ...getScoreRowLayout(plays.map((play) => ({ kind: "tracked" as const, play: { ...play, pp: play.pp ?? 0 } }))),
    showPp: plays.some((play) => play.pp != null),
  }), [plays]);

  if (failed && !page) return <div className="py-8 text-center text-sm text-osu-f1">{t`Couldn't load first places right now.`}</div>;
  if (!page) {
    return (
      <div className="space-y-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <ScoreRowSkeleton key={i} />
        ))}
      </div>
    );
  }

  const everyKeymode = page.keyCounts.reduce((sum, entry) => sum + entry.count, 0);
  if (everyKeymode === 0 && !shared) return <div className="py-8 text-center text-sm text-osu-f1">{t`No first places`}</div>;

  const keyModes = page.keyCounts.filter((entry) => entry.keyCount > 0);
  const total = Math.max(page.total, plays.length);
  const hasMore = !ended && page.total > plays.length;
  const sortButton = (value: LiveFirstPlacesSort, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setSort(value)}
      className={`shrink-0 cursor-pointer rounded-md px-2 py-1.5 text-[10px] font-semibold transition-colors sm:px-3 sm:text-[11px] ${
        sort === value ? "bg-osu-pink/15 text-osu-pink-light" : "text-osu-f1 hover:bg-osu-b3/50 hover:text-osu-l2"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-3">
        <div className="flex items-baseline gap-2">
          <span className="text-[26px] font-black leading-none tabular-nums text-white">{formatNumber(total, locale)}</span>
          <span className="text-[12px] text-osu-f1">{t`${plural(total, { one: "first place", other: "first places" })}`}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-osu-b3/20 bg-osu-b4/60 p-0.5 sm:gap-1 sm:p-1">
            {sortButton("recent", t`Newest`)}
            {sortButton("players", t`Most players`)}
          </div>
          <div className="inline-flex items-center rounded-lg border border-osu-b3/20 bg-osu-b4/60 p-0.5 sm:p-1">
            <button
              type="button"
              aria-pressed={shared}
              onClick={() => setShared((current) => !current)}
              className={`shrink-0 cursor-pointer rounded-md px-2 py-1.5 text-[10px] font-semibold transition-colors sm:px-3 sm:text-[11px] ${
                shared ? "bg-osu-pink/15 text-osu-pink-light" : "text-osu-f1 hover:bg-osu-b3/50 hover:text-osu-l2"
              }`}
            >
              {t`2+ players`}
            </button>
          </div>
          {keyModes.length > 1 && (
            <KeyModeControl
              availableKeyModes={keyModes.map((entry) => `${entry.keyCount}k`)}
              keyFilter={keyFilter}
              onChangeKeyFilter={setKeyFilter}
              playCounts={Object.fromEntries(keyModes.map((entry) => [`${entry.keyCount}k`, entry.count]))}
              maxVisible={5}
            />
          )}
        </div>
      </div>

      <div className={`space-y-1.5 transition-opacity duration-100 ${pending ? "opacity-50" : ""}`}>
        {plays.length === 0 && !pending && <div className="py-8 text-center text-sm text-osu-f1">{t`No first places`}</div>}
        {plays.map((play, i) => (
          <TrackedScoreRow
            key={play.beatmapId}
            play={play}
            position={i + 1}
            layout={layout}
            onOpenDetails={onOpenDetails}
            extra={t`#1 of ${formatNumber(play.players, locale)}`}
          />
        ))}
      </div>

      {hasMore && (
        <div className="flex justify-center pt-4">
          <button
            type="button"
            onClick={showMore}
            disabled={loadingMore}
            className="cursor-pointer rounded-lg border border-osu-b3/30 bg-osu-b4 px-4 py-2 text-[12px] font-semibold text-osu-l2 transition-colors hover:bg-osu-b3 disabled:cursor-default disabled:opacity-60"
          >
            {loadingMore ? t`Loading...` : t`Show more`}
          </button>
        </div>
      )}
    </div>
  );
}
