import { Fragment, useCallback, type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { fetchFreshLiveMapSearchEntry, fetchLiveChartAnalysis, fetchLiveRateChartAnalysis, isLocalChartId, type LiveChartAnalysisCluster, type LiveChartAnalysisDetail, type LiveMapSearchEntry, type LiveRateChartAnalysis, type LivePlayerSkillScoreDetails } from "../../lib/live-backend";
import type { MapsFavouriteBeatmapset, OsuScore } from "../../lib/types";
import { formatDuration, formatNumber, intlLocaleTag } from "../../lib/format";
import { useLocale } from "../../lib/locale-context";
import { OsuLogo } from "../ui/OsuLogo";
import { PlayGlyph } from "../ui/PlayGlyph";
import { Link } from "@tanstack/react-router";
import { EDITED_OD_COLOR, ModBadge } from "../ui/ModBadge";
import { ChartPreviewPanel } from "./ChartPreviewPanel";
import { invertManiaOsuText } from "#dan/invert-mod";
import { MapScoresBoard, mapScoreEntryScore, pendingFriendsBoard } from "./MapScoresBoard";
import { ScorePlayDetailModal } from "../player/ScorePlayDetailModal";
import { getBeatmapFile } from "../../lib/osu";
import { parseCachedManiaBeatmap } from "../../lib/parsed-beatmap-cache";
import type { ManiaBeatmap } from "../../lib/beatmap-parser";
import { calculateManiaStarRating } from "../../lib/mania-star-rating";
import { AdminRemovePlayButton } from "./AdminRemovePlayButton";
import { PatternRadar } from "./PatternRadar";
import { danScaleContextFor, formatDanValue, getDanTierImageSrc } from "../../lib/dan-images";
import { DanProgressRail } from "./DanProgressRail";
import { PlayResults } from "./PlayResults";
import { Skeleton } from "../ui/LoadingSkeleton";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import type { VibroAnalysis } from "#dan/vibro-sections";
import { hasLnAxis } from "#dan/ln-axis-keymodes";
import { usesPrism } from "#dan/prism/switch";
import { useNoDans, useWholeMapDans } from "../../store";
import { useMapDanLabel } from "../../lib/use-map-dan-label";
import { DAN_SKILLSET_META, msdSkillsetMeta } from "../../lib/skill-axes";
import { FamilyPatternChip, PATTERN_COLOR, SubPatternChip, entryDiffs, osuBeatmapUrl, osuDirectUrl, oszDownloadUrl, patternLabel, subPatternTags, isLnSkillsetTag, lnSkillTiles, skillTiles, mapBannerUrl } from "./SearchCard";
import { HoverTip } from "../ui/HoverTip";
import { ChartLabelSection } from "./ChartLabelReport";
import { useAuth } from "../../lib/auth-context";
import { resolveShownMsd } from "../../lib/shown-msd";
import { loadMapSet, useMapSetLoad } from "../../lib/map-set-loader";
import { DiffTabs, InlineStats, MapDetailHeader, type DetailStars, type InlineStat } from "./MapDetailHeader";

// The banner art lands after the modal does, so it fades in rather than
// snapping over the header. The ref check is for a cover already in the browser
// cache (the play row showed the same set): its load event fires before React
// attaches onLoad, and without it the banner would sit at zero opacity. Once a
// cover shows it stays for the set: a play opens on the background its row
// carried and the catalog entry then names the card art, and swapping to it
// blanked the banner while the second image loaded. Callers key this by set.
function BannerCover({ src }: { src: string }) {
  const [shownSrc, setShownSrc] = useState<string | null>(null);
  const layer = shownSrc ?? src;
  const markLoaded = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete && node.naturalWidth > 0) setShownSrc(node.getAttribute("src"));
  }, []);
  return (
    <img
      key={layer}
      ref={markLoaded}
      src={layer}
      alt=""
      onLoad={() => setShownSrc(layer)}
      onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${shownSrc ? "opacity-100" : "opacity-0"}`}
    />
  );
}

// A minimal beatmapset built from the search entry alone, enough for the chart
// preview: the .osu loads from mirrors and the audio preview URL is derivable, so
// opening the modal costs zero osu! API calls. All matching diffs of the set ride
// along so the preview can switch between them.
function buildPreviewBeatmapset(entry: LiveMapSearchEntry, diffs: LiveMapSearchEntry[]): MapsFavouriteBeatmapset {
  return {
    id: entry.beatmapsetId,
    title: entry.title,
    artist: entry.artist,
    creator: entry.creator,
    covers: (entry.covers ?? {}) as unknown as MapsFavouriteBeatmapset["covers"],
    status: entry.status,
    globalPlayCount: entry.playCount,
    globalFavouriteCount: 0,
    // A local chart has no osu! set, so no song: its preview plays silently.
    previewUrl: entry.beatmapsetId > 0 ? `https://b.ppy.sh/preview/${entry.beatmapsetId}.mp3` : "",
    maniaKeys: [...new Set(diffs.map((diff) => diff.keyCount))],
    maniaBeatmaps: diffs.map((diff) => ({
      id: diff.beatmapId,
      beatmapsetId: diff.beatmapsetId,
      version: diff.version,
      difficultyRating: diff.stars,
      totalLength: diff.length,
      cs: diff.keyCount,
    })),
    starMin: Math.min(...diffs.map((diff) => diff.stars)),
    starMax: Math.max(...diffs.map((diff) => diff.stars)),
    bpm: entry.bpm,
    patterns: [entry.primaryPattern],
  };
}

// A specific player's play on one diff of this set, when the modal is opened
// from a play row (the skill-plays modal) rather than from search. Rendered as
// its own stat strip while that diff is the active one.
export interface MapDetailPlayContext {
  sharePath?: string | null;
  score?: LivePlayerSkillScoreDetails | null;
  skillRatings?: Record<string, number>;
  dan?: {
    chartRating: number | null;
    chartLabel: string | null;
    creditedRating?: number;
    creditedLabel?: string;
    /** A practice course set creditedRating, not the accuracy curve. */
    courseCredit?: boolean;
    accuracy: number | null;
    /** The formula `accuracy` is written in, when it is not the one the score screen shows. */
    currency?: "stable" | "v2" | null;
    rejection?: ReactNode;
    /** The ladder side the clear testifies for, which picks the rail's courses. */
    family?: "rc" | "ln" | null;
  };
  vibroAdjustment?: Pick<VibroAnalysis, "excludedDurationMs" | "timeShare" | "noteShare" | "judgementShare">;
  unrateable?: boolean;
  beatmapId: number;
  username: string;
  accuracy: number | null;
  pp: number | null;
  // `pitched` is whether the mod resampled the audio (NC/DC) rather than
  // stretching it (DT/HT); true as well when the play's mods are no longer
  // known, where the rate is all there is to go on.
  rateMod: { acronym: string; rate: number; pitched: boolean } | null;
  /** A rate edit's own speed against the official chart it was matched to, on top of any
   *  speed mod. Kept apart from `rateMod` because no mod was played, so no badge shows it. */
  chartRate?: number;
  playedAt: string | null;
  source: "top" | "tracked";
  /** Replaces the source line under the play's time, for plays from neither list. */
  sourceLabel?: string;
  /** The app an imported play was sent through, named after the source line, and its page when it has one. */
  sentThrough?: { name: string; to?: "/hashi" | "/news/companella" } | null;
  /** Absent for a play no skill list rated, which leaves the score without a side panel. */
  rating?: number;
  ratingExcluded?: boolean;
  ratingExclusionReason?: "msd_floor" | "pending_calibration" | "unverifiable_revision" | "chart_disabled";
  ratingLabel: string;
  ratingColor: string;
  // Dan evidence has two distinct values: the chart's base rating and the
  // level this particular accuracy credits. Ordinary skill evidence only has
  // the first value, so both display names and the credit stay optional.
  ratingDisplayName?: string;
  credit?: {
    rating: number;
    displayName: string;
    label: string;
    color: string;
  };
  // Every mod acronym the score carried, when the projection still knows them.
  // Absent is not NoMod: an older retained play only remembers its speed mod,
  // and `rateMod` alone stands in for the badge row then.
  mods?: string[] | null;
  /** The OD a Difficulty Adjust play set, for the DA badge's tail. */
  daOd?: number | null;
  /** The OD of the edited file an app import was played on, for its own badge. */
  playedOd?: number | null;
  // Historical identity; its namespace is ambiguous. Only score.scoreUrl
  // provides a verified external link.
  scoreId?: number | null;
  /** Whose play it is, and its import id when an app sent it: what the admin Remove names. */
  userId?: number;
  importId?: string;
}

/** The DA badge's tail: "OD 9" rather than "OD 9.0" when the value is whole. */
function formatDaOd(od: number): string {
  return Number.isInteger(od) ? String(od) : od.toFixed(1);
}

// The score's mods, as the badge row of a score screen. A play whose full mod
// list aged out still shows its speed mod, which is all the projection kept.
export function PlayModRow({ play }: { play: MapDetailPlayContext }) {
  const mods = play.mods && play.mods.length > 0
    ? [...new Set(play.mods.filter((mod) => typeof mod === "string" && mod.length > 0))]
    : play.rateMod
      ? [play.rateMod.acronym]
      : [];
  const playedOd = typeof play.playedOd === "number" ? play.playedOd : null;
  if (mods.length === 0 && playedOd == null) return null;
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {playedOd != null && <ModBadge mod="OD" detail={formatDaOd(playedOd)} color={EDITED_OD_COLOR} size={0.75} />}
      {mods.map((mod) => (
        <ModBadge
          key={mod}
          mod={mod}
          size={0.75}
          rate={play.rateMod?.acronym === mod ? play.rateMod.rate : undefined}
          detail={mod === "DA" && typeof play.daOd === "number" ? `OD ${formatDaOd(play.daOd)}` : undefined}
        />
      ))}
    </span>
  );
}

// Everything displayed here arrives with the play list. Opening a score or
// switching tabs must not fetch osu! or insert another row after first paint.
export function PlayContextBlock({ play, entry }: { play: MapDetailPlayContext; entry?: LiveMapSearchEntry | null }) {
  const noDans = useNoDans();
  const shownDanLabel = useMapDanLabel();
  const showRail = !noDans && play.dan != null && play.dan.chartRating != null;
  const rejected = play.dan?.rejection != null;
  const showSkills = !play.dan && play.rating != null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className={`grid gap-5 sm:gap-6 ${showRail || showSkills ? "sm:grid-cols-[minmax(0,1fr)_15rem]" : ""}`}>
        <PlayResults play={play} />
        {showRail && play.dan ? (
          <div className="border-t border-white/[0.07] pt-5 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
            <DanProgressRail
              context={danScaleContextFor(entry?.keyCount, play.dan.family)}
              chart={play.dan.chartRating}
              chartLabel={play.dan.chartLabel ? shownDanLabel(play.dan.chartLabel, entry?.keyCount ?? 4, play.dan.family) : null}
              landed={play.dan.creditedRating ?? null}
              landedLabel={play.dan.creditedLabel ? shownDanLabel(play.dan.creditedLabel, entry?.keyCount ?? 4, play.dan.family) : null}
              rejected={rejected}
              courseCredit={play.dan.courseCredit}
              formatLabel={(label) => shownDanLabel(label, entry?.keyCount ?? 4, play.dan?.family)}
            />
          </div>
        ) : showSkills ? <PlaySkillRatings play={play} keyCount={entry?.keyCount} /> : null}
      </div>
      {play.vibroAdjustment && <p className="text-[11px] text-[#ffcf70]"><Trans>Vibro sections excluded from rating. Credit uses a conservative accuracy estimate for the remaining notes.</Trans></p>}
      {play.dan?.rejection ? (
        <div className="flex flex-col gap-1 rounded-lg bg-osu-red/10 px-3.5 py-2.5 text-osu-red-light">
          <span className="text-[10px] font-bold uppercase tracking-[0.08em]"><Trans>does not count</Trans></span>
          <span className="text-xs leading-relaxed">{play.dan.rejection}</span>
        </div>
      ) : null}
    </div>
  );
}

function PlaySkillRatings({ play, keyCount }: { play: MapDetailPlayContext; keyCount?: number }) {
  const { t, i18n } = useLingui();
  const skills = msdSkillsetsFor(keyCount).map((name) => ({ name, value: play.skillRatings?.[name] ?? 0 }))
    .filter(({ value }) => Number.isFinite(value) && value >= 1)
    .sort((a, b) => b.value - a.value);
  const max = Math.max(1, ...skills.map(({ value }) => value));
  const floored = prismFlooredSkillsets(keyCount, skills);
  // Opened from one skillset's list, the play is still headed by its own
  // strongest skillset: every play sits in every list, so a stream play
  // opened from Jack would otherwise read as a jack play.
  const fromSkillset = skills.some(({ name }) => skillsetLabel(i18n, name, keyCount) === play.ratingLabel);
  const top = fromSkillset ? skills[0] : null;
  const headline = top
    ? { label: skillsetLabel(i18n, top.name, keyCount), value: top.value, color: msdSkillsetMeta(keyCount).find(({ key }) => key === top.name)?.color ?? play.ratingColor }
    : { label: play.ratingLabel, value: play.rating ?? 0, color: play.ratingColor };
  return (
    <div className="flex flex-col gap-4 border-t border-white/[0.07] pt-5 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-osu-f1/60"><Trans>Skill rating</Trans></div>
          <div className="mt-1 text-xs text-osu-l2">{headline.label}</div>
        </div>
        {!play.ratingExcluded && <span className="text-[30px] font-black tabular-nums leading-none" style={{ color: headline.color }}>{headline.value.toFixed(2)}</span>}
      </div>
      {play.ratingExcluded ? (
        <p className="text-xs text-osu-red-light">{play.ratingExclusionReason === "pending_calibration" ? t`Skill rating recalculation pending`
          : play.ratingExclusionReason === "unverifiable_revision" ? t`Chart edited after this play`
          : play.ratingExclusionReason === "chart_disabled" ? t`Not counted for now`
          : play.ratingExclusionReason === "msd_floor" ? t`Accuracy below skill rating range` : play.unrateable ? t`Unrateable chart` : t`Vibro detected`}</p>
      ) : (
        <div className="flex flex-1 flex-col justify-center gap-2.5" aria-label={t`Skill breakdown`}>
          {skills.map(({ name, value }) => (
            <HoverTip key={name} className="grid grid-cols-[5rem_1fr_2.5rem] items-center gap-2" tip={halvesTip(i18n, name, keyCount, play.skillRatings)}>
              <span className="text-[10px] text-osu-l2">{skillsetLabel(i18n, name, keyCount)}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-white/5">
                <span className={`block h-full rounded-full ${floored.has(name) ? "bg-white/15" : "bg-osu-pink/70"}`} style={{ width: `${value / max * 100}%` }} />
              </span>
              <span className={`text-right text-[11px] font-semibold tabular-nums ${floored.has(name) ? "text-osu-f1/45" : "text-osu-l1"}`}>{value.toFixed(2)}</span>
            </HoverTip>
          ))}
          {skills.length === 0 && <p className="text-[11px] text-osu-f1/70"><Trans>Skill breakdown unavailable</Trans></p>}
        </div>
      )}
    </div>
  );
}

// The formula an accuracy is written in, as the badge next to it. Both are
// client/formula names, untranslated like the mod acronyms.
export function accuracyCurrencyLabel(currency: "stable" | "v2"): string {
  return currency === "v2" ? "ScoreV2" : "stable";
}

// The osu! bpm is the timing point that holds the most wall-clock time, so
// gimmick timing (a set timed at 999 as a joke) and long off-tempo intros
// misreport the tempo the notes run at. When the note-weighted tempo the chart
// analysis stored disagrees by more than rounding, it takes the stat and the
// timed figure becomes the footnote. Both are at the rate the modal reads the chart at.
function realBpm(bpm: number, noteBpm: number | null | undefined, rate: number): string | null {
  if (noteBpm == null || !(noteBpm > 0) || !(bpm > 0)) return null;
  if (Math.abs(noteBpm - bpm) / bpm < 0.03) return null;
  return String(Math.round(noteBpm * rate * 100) / 100);
}

// The MSD strip's frame while the entry is in flight. Every play in a skill
// list is rated, so this block is coming for all of them; holding its shape
// keeps the modal from resizing under the cursor when the numbers arrive.
// A speed mod as its badge: the icon turns it on and off, and the rate in its
// tail is typed, committed on Enter or on leaving the field and clamped to the
// mod's range.
function SpeedModBadge({ mod, rate, on, min, max, onToggle, onRate }: {
  mod: "HT" | "DT";
  rate: number;
  on: boolean;
  min: number;
  max: number;
  onToggle: () => void;
  onRate: (rate: number) => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const size = 0.85;
  const text = draft ?? rate.toFixed(2);
  const commit = (force: boolean) => {
    const text = draft;
    setDraft(null);
    if (cancelled.current || text == null) {
      cancelled.current = false;
      return;
    }
    const value = Number(text.trim().replace(",", "."));
    if (!text.trim() || !Number.isFinite(value)) return;
    const next = Math.min(max, Math.max(min, Math.round(value * 100) / 100));
    if (force || next !== rate || on) onRate(next);
  };
  return (
    <span className={`relative inline-flex transition-opacity hover:brightness-110 ${on ? "" : "opacity-50 grayscale mix-blend-luminosity"}`}>
      <ModBadge
        mod={mod}
        size={size}
        plain
        tail={(
          <>
            <input
              type="text"
              inputMode="decimal"
              aria-label={t`Rate`}
              value={text}
              onFocus={(e) => {
                setDraft(rate.toFixed(2));
                e.currentTarget.select();
              }}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => commit(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commit(true);
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.stopPropagation();
                  cancelled.current = true;
                  e.currentTarget.blur();
                }
              }}
              // Sized to its text (digits are tabular, 1ch each), so the
              // rate sits centered in the tail like a plain badge's.
              style={{ width: `${Math.max(1, text.replace(/[.,]/g, "").length + (/[.,]/.test(text) ? 0.4 : 0))}ch` }}
              className="cursor-text bg-transparent p-0 text-center font-bold tabular-nums outline-none"
            />
            ×
          </>
        )}
      />
      <button
        type="button"
        aria-pressed={on}
        aria-label={mod}
        onClick={onToggle}
        className="absolute inset-y-0 left-0 z-[2] cursor-pointer outline-none"
        style={{ width: 36 * size }}
      />
    </span>
  );
}

// How long an open modal waits for a just-added chart's analysis job.
const ANALYSIS_POLL_MS = 5_000;
const ANALYSIS_WAIT_MS = 3 * 60_000;
// Charts that never got their analysis while a modal waited, so reopening one
// shows the pattern profile instead of loading again.
const analysisGaveUp = new Set<number>();

function PendingMsdBlock({ label }: { label?: string }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{label ?? t`Rating`}</span>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg bg-white/[0.04] px-3.5 py-2.5">
        <div className="flex min-h-10 items-center gap-4 sm:border-r sm:border-white/10 sm:pr-5">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-[18px] w-12" />
        </div>
        <div className="grid min-w-0 flex-1 basis-[260px] grid-cols-[repeat(auto-fit,minmax(78px,1fr))] gap-x-3 gap-y-2.5">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-[14px] w-11" />
          ))}
        </div>
      </div>
    </div>
  );
}

// Skillset order used when every value ties (never in practice); display sorts
// by value, Overall stays the headline.
const MSD_SKILLSETS = ["Stream", "Jumpstream", "Handstream", "Stamina", "JackSpeed", "Chordjack", "Technical"];

// The standard keys are MinaCalc's; LN is Mania Tracker's independent model
// (on Prism key counts LN is Prism's own, so it gets no separate tip).
const MSD_SKILLSET_LABELS: Record<string, MessageDescriptor> = {
  Stream: msg`Stream`,
  Jumpstream: msg`Jumpstream`,
  Handstream: msg`Handstream`,
  Stamina: msg`Stamina`,
  JackSpeed: msg`Jackspeed`,
  Chordjack: msg`Chordjack`,
  Technical: msg`Technical`,
  LN: msg`LN`,
};

// Prism, the 6K-8K calculator, files its skillsets in MinaCalc's slots, as
// Etterna's seven-key handler does; these are the names they stand for.
const PRISM_SKILLSET_LABELS: Record<string, MessageDescriptor> = {
  Speed: msg`Delay`,
  Jumpstream: msg`Chordstream`,
  Handstream: msg`Bracket`,
  Chordjack: msg`Jack`,
};

// Prism's Chordstream and Jack take their single-note pattern in; Stream and
// JackSpeed hold only the single-note halves, shown with the chord halves
// when hovering the merged skillset.
function msdSkillsetsFor(keyCount: number | null | undefined): string[] {
  return usesPrism(keyCount) ? [...MSD_SKILLSETS.filter((name) => name !== "JackSpeed" && name !== "Stream" && name !== "Stamina"), "Speed"] : MSD_SKILLSETS;
}

// Prism keeps PRISM_SKILLSET_FLOOR (0.6) of a chart's demand in a skillset
// whose pattern the chart lacks, so on a one-pattern chart every other
// skillset sits at one shared value, about half the top. Those read as data;
// grey them. A floor exists when the lowest skillset is under 62% of the top,
// and a skillset within 3% of that lowest value sits on it.
function prismFlooredSkillsets(keyCount: number | null | undefined, skillsets: Array<{ name: string; value: number }>): Set<string> {
  const floored = new Set<string>();
  if (!usesPrism(keyCount)) return floored;
  const rice = skillsets.filter(({ name }) => name !== "LN");
  if (rice.length < 2) return floored;
  const top = rice[0].value, low = rice[rice.length - 1].value;
  if (!(low <= top * 0.62)) return floored;
  for (const { name, value } of rice) if (value <= low * 1.03) floored.add(name);
  return floored;
}

/** The site's hover tip, in place of the browser's title tooltip. Portaled and
 * kept inside the viewport so the modal's scroll box cannot clip it. */

function halvesTip(
  i18n: ReturnType<typeof useLingui>["i18n"], name: string, keyCount: number | null | undefined, values: Record<string, number> | null | undefined,
): ReactNode {
  if (!usesPrism(keyCount) || (name !== "Chordjack" && name !== "Jumpstream")) return undefined;
  const jack = name === "Chordjack";
  const single = Number(values?.[jack ? "JackSpeed" : "Stream"] ?? 0), chord = Number(values?.[jack ? "ChordjackOnly" : "JumpstreamOnly"] ?? 0);
  if (!(single >= 1) || !(chord >= 1)) return undefined;
  const rows = jack
    ? [[i18n._(msg`Single-note jacks`), single], [i18n._(msg`Chordjacks`), chord]] as const
    : [[i18n._(msg`Streams`), single], [i18n._(msg`Chordstreams`), chord]] as const;
  return (
    <div className="grid grid-cols-[auto_auto] items-baseline gap-x-5 gap-y-1">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <span className="text-[11px] text-osu-f1">{label}</span>
          <span className="text-right text-[13px] font-semibold tabular-nums text-osu-l1">{value.toFixed(2)}</span>
        </Fragment>
      ))}
    </div>
  );
}

function skillsetLabel(i18n: ReturnType<typeof useLingui>["i18n"], name: string, keyCount: number | null | undefined): string {
  const label = (usesPrism(keyCount) ? PRISM_SKILLSET_LABELS[name] : undefined) ?? MSD_SKILLSET_LABELS[name];
  return label ? i18n._(label) : name;
}

/** Matches osu-web's rate rendering on mod badges: 2 decimals + "x" (U+00D7). */
function formatRate(rate: number): string {
  return `${rate.toFixed(2)}\u00d7`;
}

/** Round before splitting minutes so fractions never leak floating-point digits. */
function formatSectionTime(milliseconds: number): string {
  const centiseconds = Math.max(0, Math.round(milliseconds / 10));
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = ((centiseconds % 6000) / 100).toFixed(2).padStart(5, "0");
  return `${minutes}:${seconds}`;
}

/** Group nearby detections for readability only; never expand calculator exclusions. */
function groupDetectedSections(sections: VibroAnalysis["sections"], rate: number) {
  const ranges: Array<{ startTime: number; endTime: number }> = [];
  const maxGapMs = 250 * rate;
  for (const section of [...sections].sort((a, b) => a.startTime - b.startTime)) {
    const previous = ranges.at(-1);
    if (previous && section.startTime - previous.endTime <= maxGapMs) {
      previous.endTime = Math.max(previous.endTime, section.endTime);
    } else {
      ranges.push({ startTime: section.startTime, endTime: section.endTime });
    }
  }
  return ranges;
}

// MSD skillset breakdown + the classifier's dan verdict, as a compact stat
// strip in the same value-over-label language as the BPM/LENGTH/PLAYS row.
// Sorted by value with the top skillset tinted; no bars, the numbers carry it.
// The skillset names are MinaCalc's 4K taxonomy for every keymode; the
// ClustersBlock below is where charts speak their own keymode's language.
type DanBadgeVerdict = { label: string; family: string; rawDan: number };

// isUnrateableExclusion in #dan/vibro-sections, kept here so the modal does not
// pull the detector into the client bundle.
const UNRATEABLE_REASONS: ReadonlySet<string> = new Set(["jumptrill", "stacked_heads", "flam_chords", "mash", "quads_only", "hand_blocks"]);
function isUnrateableExclusion(analysis: VibroAnalysis): boolean {
  const reasons = Object.keys(analysis.reasonShares ?? {});
  return analysis.status === "excluded" && reasons.length > 0
    && reasons.every((reason) => UNRATEABLE_REASONS.has(reason));
}

// A rice-and-LN hybrid is one chart with two faces, so it is one badge: the
// side identity filed it on at full size, the other side riding top-right,
// small, the way an exponent does. Nothing overlaps
// the big glyph.
function DanEstimateBadge({ dan: rawDan, other: rawOther = null, keyCount }: { dan: DanBadgeVerdict; other?: DanBadgeVerdict | null; keyCount: number }) {
  const { t } = useLingui();
  const shownDanLabel = useMapDanLabel();
  // A whole dan can be rounded down a level, so its exact number would disagree with it.
  const wholeDans = useWholeMapDans();
  const dan = { ...rawDan, label: shownDanLabel(rawDan.label, keyCount, rawDan.family) };
  const other = rawOther ? { ...rawOther, label: shownDanLabel(rawOther.label, keyCount, rawOther.family) } : null;
  const image = getDanTierImageSrc(dan.label, dan.family === "ln" ? "ln" : undefined, keyCount);
  const otherImage = other ? getDanTierImageSrc(other.label, other.family === "ln" ? "ln" : undefined, keyCount) : null;
  const sideName = (verdict: DanBadgeVerdict) => verdict.family === "ln" ? t`LN ${verdict.label}` : t`regular ${verdict.label}`;
  return (
    <div className="flex flex-col items-center" title={other ? t`Hybrid chart: ${sideName(dan)}, ${sideName(other)}` : undefined}>
      <span className="flex items-start gap-[2px] leading-none">
        {image ? (
          <img src={image} alt={dan.label} className="h-10 w-auto max-w-none object-contain" />
        ) : (
          <span className="text-[16px] font-bold leading-none text-osu-l1">{dan.label}</span>
        )}
        {/* The glyph art carries about a quarter of its box as transparent
            margin on each side, so the hybrid chip pulls back over that
            margin to sit against the visible strokes. */}
        {other ? (
          <span className="-ml-2 flex items-start">
            {otherImage ? (
              <img src={otherImage} alt={other.label} className="-mt-1 h-6 w-auto max-w-none object-contain" />
            ) : (
              <span className="text-[11px] font-bold leading-none text-osu-l1">{other.label}</span>
            )}
          </span>
        ) : null}
      </span>
      <span className="mt-1 text-[9px] uppercase tracking-wide text-osu-f1/70">
        {other ? t`hybrid` : dan.family === "ln" ? t`LN dan est.` : t`dan est.`}
      </span>
      {wholeDans ? null : (
        <span className="mt-0.5 text-[12px] font-semibold leading-none tabular-nums text-osu-l1">{formatDanValue(dan.rawDan)}</span>
      )}
    </div>
  );
}

interface ChartFileStats {
  bpm: number;
  length: number;
  lnCount: number;
  od: number;
  /** At 1.0x; another rate's come from rateStars, as a catalog chart's do. */
  stars: number | null;
}

// The modal's stat row off a chart's own .osu, for a chart the catalog does
// not have. Length is first note to last release, as osu! counts it.
function chartFileStats(beatmap: ManiaBeatmap): ChartFileStats {
  const first = beatmap.notes[0]?.time ?? 0;
  const stars = calculateManiaStarRating(beatmap.notes, beatmap.keyCount, 1);
  return {
    bpm: beatmap.stableScrollBpm ?? beatmap.bpm,
    length: beatmap.totalLength > first ? Math.floor((beatmap.totalLength - first) / 1000) : 0,
    lnCount: beatmap.notes.filter((note) => note.isHold).length,
    od: beatmap.od,
    stars: stars > 0 ? stars : null,
  };
}

export function MsdBlock({
  entry,
  msdLn,
  analysisMsd,
  analysisDan,
  analysisLnIdentity,
  rate = 1,
  rateMsd = null,
  rateDan = null,
  secondaryDan = null,
  rateSecondaryDan = null,
  vibroAnalysis,
  inverse = false,
  pending = false,
  labelReport = null,
}: {
  entry: LiveMapSearchEntry;
  msdLn?: Record<string, number> | null;
  analysisMsd?: Record<string, number> | null;
  analysisDan?: { label: string; family: string; rawDan: number } | null;
  analysisLnIdentity?: boolean | null;
  // The rate a play on this chart was set at; 1 whenever the modal is not
  // standing in for a rate-modded play.
  rate?: number;
  rateMsd?: Record<string, number> | null;
  rateDan?: { label: string; family: string; rawDan: number } | null;
  // The chart's other-side dan on a rice-and-LN hybrid (past the hold line),
  // from the 1.0x analysis. A rate-adjusted view of a 1.0x hybrid shows the
  // rate's own other half instead, present where it is a hybrid at that rate too.
  secondaryDan?: { label: string; family: string; rawDan: number } | null;
  rateSecondaryDan?: { label: string; family: string; rawDan: number } | null;
  vibroAnalysis?: VibroAnalysis;
  // The play was set under Invert: the rate values are the inverted chart's.
  inverse?: boolean;
  // A rate is loading: the block dims.
  pending?: boolean;
  // Lets a signed-in player report the chart as filed wrong (ChartLabelReport.tsx);
  // the tile it files under rides along so the form can show it.
  labelReport?: { filedTile: string | null } | null;
}) {
  const { t, i18n } = useLingui();
  const noDans = useNoDans();
  const signedIn = useAuth().viewer != null;
  const [sectionsOpen, setSectionsOpen] = useState(false);
  // Under a rate mod the chart the play met is not the stored one, so its own
  // MSD and dan replace the 1.0x pair wholesale: a rate-adjusted MSD next to a
  // 1.0x dan badge would describe two different charts. When the rate values
  // never landed the whole block falls back to 1.0x and says so.
  const { rateAdjusted, msd, overall } = resolveShownMsd({ entry, msdLn, analysisMsd, analysisLnIdentity, rate, rateMsd, rateDan, inverse });
  // The LN-adjusted (tail-aware) values simply ARE the msd shown when the
  // chart has an eligible tail pass, using the release-weighting policy shared
  // with player ratings. Bulk search rows carry them, so the number shows from first
  // paint; the lazily fetched analysis only overrides when it is fresher than
  // the index (base msd remains for pre-msdLn cached payloads).
  // A chart the calc could not rate comes back all zero: there is no rating to show.
  if (!msd || overall == null || !(overall > 0)) return null;
  // An LN number shows on 4K and on the keymodes whose LN axis is published
  // (hasLnAxis), never from an older cached artifact of another keymode. The backend
  // publishes the LN number on every chart past the hold line, LN identity
  // or not; identity only decides whether LN can be the headline.
  // 6K-8K's LN number shows whenever their LN axis is published (Prism).
  const lnShown = entry.keyCount === 4 || hasLnAxis(entry.keyCount);
  const skillsetNames = lnShown && Number(msd.LN ?? 0) > 0
    ? [...msdSkillsetsFor(entry.keyCount), "LN"]
    : msdSkillsetsFor(entry.keyCount);
  const skillsets = skillsetNames
    .map((name) => ({ name, value: Number(msd[name] ?? 0) }))
    // The 6K/7K calc engine returns ~0 for skillsets it does not rate
    // (Technical); a 0.18 next to real values reads as data, so drop it.
    .filter(({ value }) => value >= 1)
    .sort((a, b) => b.value - a.value);
  const topName = skillsets[0]?.name;
  const floored = prismFlooredSkillsets(entry.keyCount, skillsets);

  const dan = noDans ? null : rateAdjusted ? rateDan : analysisDan !== undefined ? analysisDan : entry.dan ?? null;
  // "MSD" alone at 1.0x; a rate-modded play names the speed the numbers are
  // for, including when only the 1.0x pair could be shown.
  const heading = inverse && rateAdjusted
    ? rate === 1 ? t`Rating with Inverse` : t`Rating at ${formatRate(rate)} with Inverse`
    : rate === 1 ? t`Rating` : t`Rating at ${formatRate(rateAdjusted ? rate : 1)}`;
  const sectionRate = rateAdjusted ? rate : 1;
  // An unrateable chart only leaves skill ratings; map info shows it as a plain chart.
  const shownVibro = vibroAnalysis && vibroAnalysis.status !== "clean" && !isUnrateableExclusion(vibroAnalysis) ? vibroAnalysis : null;
  const displaySections = groupDetectedSections(shownVibro?.sections ?? [], sectionRate);
  const other = rateAdjusted ? (secondaryDan ? rateSecondaryDan : null) : secondaryDan;
  const otherDan = dan && other && other.family !== dan.family ? other : null;

  return (
    <div className={`flex flex-col gap-1.5 transition-opacity ${pending ? "opacity-50" : ""}`}>
      {/* The sections toggle shares the heading line: a rate whose verdict
          finds vibro must not add a row and push the panel below it down. */}
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-baseline gap-3">
          <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{heading}</span>
          {shownVibro && (
            <button
              type="button"
              aria-expanded={sectionsOpen}
              onClick={() => setSectionsOpen((open) => !open)}
              className="cursor-pointer text-[11px] text-osu-f1/75 hover:brightness-110"
            >
              <span aria-hidden="true">{sectionsOpen ? "▾" : "▸"} </span><Trans>Detected sections</Trans>
            </button>
          )}
        </span>
        {(vibroAnalysis ? shownVibro : entry.vibro) && (
          <span className="text-[9.5px] font-semibold text-[#ffcf70]">
            {shownVibro?.status === "adjusted" ? t`localized vibro detected` : t`vibro chart, estimates unreliable`}
          </span>
        )}
      </div>
      {shownVibro && (
        <div hidden={!sectionsOpen} className="text-[11px] text-osu-f1/75">
          <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
            {displaySections.map((section) => (
              <li key={section.startTime} className="whitespace-nowrap rounded bg-white/[0.04] px-2 py-1 font-mono text-osu-f1/85 tabular-nums">
                {formatSectionTime(section.startTime / sectionRate)}–{formatSectionTime(section.endTime / sectionRate)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={`relative flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg bg-white/[0.04] px-3.5 py-2.5 ${labelReport && signedIn ? "pr-9" : ""}`}>
        {/* Verdict group: dan badge + Overall, split from the skillset grid.
            min-h keeps the row the badge's height even on diffs that have no
            dan verdict, so switching diffs doesn't resize the MSD box. */}
        <div className="flex min-h-10 items-center gap-4 sm:border-r sm:border-white/10 sm:pr-5">
          {dan && <DanEstimateBadge dan={dan} other={otherDan} keyCount={entry.keyCount} />}
          <div className="flex flex-col">
            <span className="text-[18px] font-bold tabular-nums leading-none text-osu-l1">{overall.toFixed(2)}</span>
            <span className="mt-1 text-[9px] uppercase tracking-wide text-osu-f1/70">{t`Overall`}</span>
          </div>
        </div>
        {/* Even columns keep the values aligned no matter how long the labels run. */}
        <div className="grid min-w-0 flex-1 basis-[260px] grid-cols-[repeat(auto-fit,minmax(78px,1fr))] gap-x-3 gap-y-2.5">
          {skillsets.map(({ name, value }) => (
            <HoverTip key={name} className="flex flex-col" tip={halvesTip(i18n, name, entry.keyCount, msd)}>
              <span
                className={`text-[14px] font-semibold tabular-nums leading-none ${
                  name === topName ? "text-osu-pink-light" : value < 1 || floored.has(name) ? "text-osu-f1/45" : "text-osu-l2"
                }`}
              >
                {value.toFixed(2)}
              </span>
              <span className="mt-1 text-[9px] uppercase tracking-wide text-osu-f1/55">
                {skillsetLabel(i18n, name, entry.keyCount)}
              </span>
            </HoverTip>
          ))}
        </div>
        {labelReport && (
          <ChartLabelSection
            context={{
              beatmapId: entry.beatmapId,
              rate: rateAdjusted ? rate : 1,
              keyCount: entry.keyCount,
              dan,
              filedTile: labelReport.filedTile,
              // Plays on it count for nothing at the rate shown: vibro or unrateable.
              unrated: vibroAnalysis ? vibroAnalysis.status === "excluded" : !!entry.vibro,
            }}
          />
        )}
      </div>
    </div>
  );
}

// A cluster label is "~87BPM Mixed Light Chordstream"; the BPM becomes the
// value (~ marks a mixed-BPM cluster), the rest is the pattern name.
function clusterPatternName(cluster: LiveChartAnalysisCluster): string {
  const stripped = cluster.label.replace(/^~?\d+\s*BPM\s+/i, "").replace(/^Mixed\s+/i, "").trim();
  return stripped || cluster.pattern;
}

// LeoBlack clusters are keyed by (pattern, BPM), so a chart with dense
// chordstream sections at three speeds yields three clusters. One pattern name
// per strip is enough: same-named clusters merge into a BPM range.
interface ClusterGroup {
  name: string;
  bpmMin: number;
  bpmMax: number;
  mixed: boolean;
}

// The clusters come from the 1.0x analysis; a rate plays every section at
// that multiple of its BPM.
function groupClusters(clusters: LiveChartAnalysisCluster[], rate: number): ClusterGroup[] {
  const groups = new Map<string, ClusterGroup>();
  for (const cluster of clusters) {
    const name = clusterPatternName(cluster);
    // BPM 0 is the analyzer's "no meaningful tempo" pool (inverse windows, LN
    // tail gaps); it renders as the name alone and must not drag a real
    // sibling's range down to "0-247bpm".
    const bpm = Math.round(cluster.bpm * rate);
    const existing = groups.get(name);
    if (existing) {
      if (bpm > 0) {
        existing.bpmMin = existing.bpmMin > 0 ? Math.min(existing.bpmMin, bpm) : bpm;
        existing.bpmMax = Math.max(existing.bpmMax, bpm);
      }
      existing.mixed = existing.mixed || cluster.mixed;
    } else {
      groups.set(name, { name, bpmMin: bpm, bpmMax: bpm, mixed: cluster.mixed });
    }
  }
  return [...groups.values()].slice(0, 4);
}

// The LeoBlack pattern clusters: what the chart is made of, in the analyzer's
// own per-keymode vocabulary (7K says Light Chordstream / Brackets / Shield /
// Jacky WC, 4K says Jumpstream / Rolls / ...). These are composition, not
// difficulty, so the value per pattern is the BPM it runs at. One inline row,
// importance-ordered with the dominant pattern tinted; no box of its own.
function ClustersBlock({ analysis, pending, rate = 1 }: { analysis: LiveChartAnalysisDetail | null; pending: boolean; rate?: number }) {
  const { t } = useLingui();
  const groups =
    analysis && analysis.status === "ready" && analysis.clusters.length > 0 ? groupClusters(analysis.clusters, rate) : [];
  // Done loading and genuinely nothing to show: collapse the row entirely.
  if (!pending && groups.length === 0) return null;
  // Fixed single-line height on desktop so the async result landing (or a diff
  // with more/wider pattern groups) can't grow this row and re-center the whole
  // centered modal. The pending "analyzing" state and the loaded state share the
  // exact height, so switching to an un-cached diff no longer jumps. On mobile
  // the card already sits at max-height (its scroll area absorbs changes), so we
  // let the strip wrap there instead of clipping pattern info.
  return (
    <div className="flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1.5 overflow-hidden sm:h-[22px] sm:flex-nowrap">
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{t`Patterns`}</span>
      {groups.map((group, index) => (
        <span key={group.name} className="flex shrink-0 items-baseline gap-1.5">
          {group.bpmMax > 0 && (
            <span
              className={`text-[12.5px] font-semibold tabular-nums leading-none ${
                index === 0 ? "text-osu-pink-light" : "text-osu-l2"
              }`}
            >
              {group.bpmMin === group.bpmMax ? `${group.mixed ? "~" : ""}${group.bpmMin}` : `${group.bpmMin}-${group.bpmMax}`}
              <span className="ml-0.5 text-[9px] font-normal text-osu-f1/55">{t`bpm`}</span>
            </span>
          )}
          <span
            className={`text-[9px] uppercase tracking-wide ${
              group.bpmMax === 0 && index === 0 ? "text-osu-pink-light" : "text-osu-f1/55"
            }`}
          >
            {group.name}
          </span>
        </span>
      ))}
      {pending && groups.length === 0 && (
        <span className="text-[9px] uppercase tracking-wide text-osu-f1/35">{t`analyzing…`}</span>
      )}
    </div>
  );
}

export function MapDetailModal({
  entry: entryProp,
  onClose,
  play,
  status = "ready",
  actions,
  initialRate = 1,
  starScale = "",
  scoreOnly = false,
}: {
  entry: LiveMapSearchEntry | null;
  onClose: () => void;
  /** The DT/HT toggle the modal opens on when there is no play, for a list
      that recommended the chart at that rate. */
  initialRate?: 1 | 1.5 | 0.75;
  /** "sunny" shows Sunny's Star Rating Rebirth where the catalog has it for
      the rate (1.0x, 0.75x, 1.5x), as the search view it was opened from does. */
  starScale?: "sunny" | "";
  /** Extra buttons for the footer, after Share. */
  actions?: ReactNode;
  /** Just the play, no tabs: the card was opened from this map's own Scores tab. */
  scoreOnly?: boolean;
  play?: MapDetailPlayContext | null;
  // "pending" means `entry` is the stub a list already had in hand (title,
  // cover, keys) and the catalog entry is still in flight, so the modal opens
  // on the click and the fields the stub cannot fill render as loading rather
  // than as zeroes. "missing"/"error": that fetch is done and brought nothing.
  status?: "ready" | "pending" | "missing" | "error";
}) {
  const { t, i18n } = useLingui();
  // "Load all difficulties" (here or from the /maps Add map prompt) swaps in
  // the set's fuller diff list as it is indexed; the rest of the entry stays.
  const setLoad = useMapSetLoad(entryProp && entryProp.beatmapId > 0 ? entryProp.beatmapsetId : null);
  const loadedSet = setLoad?.status === "filling" || setLoad?.status === "done" ? setLoad.entry : null;
  // Diffs whose chart analysis landed while the modal was open (see the poll
  // below), by beatmap id, swapped in over the entry's copies.
  const [analyzedDiffs, setAnalyzedDiffs] = useState<Record<number, LiveMapSearchEntry>>({});
  const entry = useMemo(() => {
    let next = entryProp;
    if (next && loadedSet?.diffs && loadedSet.beatmapsetId === next.beatmapsetId && loadedSet.diffs.length > (next.diffs?.length ?? 1)) {
      next = { ...next, diffs: loadedSet.diffs, diffCount: loadedSet.diffs.length };
    }
    if (!next || Object.keys(analyzedDiffs).length === 0) return next;
    const own = analyzedDiffs[next.beatmapId];
    return {
      ...next,
      ...(own ? { ...own, covers: next.covers, diffs: next.diffs, diffCount: next.diffCount } : {}),
      diffs: next.diffs?.map((diff) => analyzedDiffs[diff.beatmapId] ? { ...analyzedDiffs[diff.beatmapId], covers: null } : diff),
    };
  }, [entryProp, loadedSet, analyzedDiffs]);
  const intlLocale = intlLocaleTag(useLocale());
  const compactPlays = (n: number) => new Intl.NumberFormat(intlLocale, { notation: "compact", maximumFractionDigits: 1 }).format(Math.max(0, n));
  // Which diff of the set is in focus; defaults to the entry's representative.
  const [selectedDiffId, setSelectedDiffId] = useState<number | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  // Opened from a play row, the score is what was clicked; the map's own detail
  // waits behind the second tab. Opened from search there is no score, so the
  // map detail comes first ("score" then reads as "map").
  const [tab, setTab] = useState<"score" | "map" | "scores">("score");
  // A Scores tab row opens its play as a card stacked over this one.
  const [openedScore, setOpenedScore] = useState<OsuScore | null>(null);

  // Before paint: a reopened card would otherwise show the last map's tab for a frame.
  useLayoutEffect(() => {
    setSelectedDiffId(entry ? entry.beatmapId : null);
    setShareCopied(false);
    // Back from loading friends: straight to that map's Friends board.
    setTab(entry && !play && pendingFriendsBoard() === entry.beatmapId ? "scores" : "score");
    setOpenedScore(null);
  }, [entry?.beatmapId, play?.scoreId, play?.playedAt]);

  useEffect(() => {
    // The stacked card closes on its own Escape; this one stays.
    if (!entry || openedScore) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [entry, onClose, openedScore]);

  useBodyScrollLock(entry != null);

  const pending = status === "pending";
  // Only a real catalog entry carries stars, bpm, length, play counts and the
  // set's other diffs. A stub has zeroes there, so those blocks either wait
  // (pending) or stay out (a chart the catalog does not have).
  const numbersKnown = status === "ready";
  const diffs = useMemo(() => (entry ? entryDiffs(entry) : []), [entry]);
  const mixedKeys = useMemo(() => new Set(diffs.map((diff) => diff.keyCount)).size > 1, [diffs]);
  const active = diffs.find((diff) => diff.beatmapId === selectedDiffId) ?? entry;
  // The diff the score was set on, whatever the picker is pointing at: the
  // score tab is about that one chart and nothing else in the set.
  const playDiff = play ? diffs.find((diff) => diff.beatmapId === play.beatmapId) ?? entry : null;

  // A local chart (negative id) is one osu! does not have: an app sent a play
  // on it and the card is built from the chart itself, so everything osu!
  // supplies (links, plays, status, other diffs, the map's share link) stays out.
  const local = entry != null && (isLocalChartId(entry.beatmapId) || entry.status === "local");
  // A tracked play can name a chart the catalog never indexed, and a stub built
  // from a play row may not know the set either; both leave the set id at 0.
  const setKnown = entry != null && !local && entry.beatmapsetId > 0;
  // Never from a stub: its diffs carry no star rating, and the panel's own
  // footer would show the map as 0.00 stars. A local chart's notes come from
  // the Companella chart route, without audio.
  const catalogPreviewSet = useMemo(
    () => (entry && (setKnown || local) && numbersKnown && diffs.length > 0 ? buildPreviewBeatmapset(entry, diffs) : null),
    [entry, setKnown, local, numbersKnown, diffs],
  );

  const patterns = useMemo(
    () => (active ? Object.entries(active.patterns).sort((a, b) => b[1] - a[1]) : []),
    [active],
  );

  // The active diff's detected subfamily tags (bracket, speedjack, ...), all
  // of them: the modal is the exhaustive view, unlike the cards' capped strip.
  // Just the primary: the modal's Pattern profile already lists every family
  // with its number, so secondary chips here would say it twice.
  // A stub has no pattern, which would leave an empty chip.
  const familyTags = useMemo(() => (active?.primaryPattern ? [active.primaryPattern] : []), [active]);
  const allSubTags = useMemo(
    () => (active ? subPatternTags([active], familyTags, Infinity) : []),
    [active, familyTags],
  );
  // An LN chart's LN skillsets join its LN chip as one ("LN Tech/Release")
  // rather than trailing it as separate outlined tags.
  const lnSkillTags = familyTags[0] === "ln" ? allSubTags.filter(isLnSkillsetTag) : [];
  const subTags = lnSkillTags.length > 0 ? allSubTags.filter((tag) => !isLnSkillsetTag(tag)) : allSubTags;
  const primaryChipText = lnSkillTags.length > 0
    ? `${i18n._(DAN_SKILLSET_META.ln.labelMsg)} ${lnSkillTags.map((tag) => i18n._(DAN_SKILLSET_META[tag].labelMsg)).join("/")}`
    : undefined;

  // Chart-analysis detail per diff, fetched lazily so the modal can show the
  // LeoBlack cluster readout (the chart's own keymode vocabulary). Keyed by
  // beatmap id: switching diffs and reopening the modal stay warm.
  const [analysisByBeatmap, setAnalysisByBeatmap] = useState<Record<number, LiveChartAnalysisDetail | null>>({});
  const activeBeatmapId = active?.beatmapId ?? null;
  useEffect(() => {
    if (activeBeatmapId == null) return;
    if (analysisByBeatmap[activeBeatmapId] !== undefined) return;
    let cancelled = false;
    void fetchLiveChartAnalysis(activeBeatmapId).then((detail) => {
      if (cancelled) return;
      setAnalysisByBeatmap((prev) => ({ ...prev, [activeBeatmapId]: detail }));
    });
    return () => {
      cancelled = true;
    };
  }, [activeBeatmapId, analysisByBeatmap]);
  // A chart just added from osu! has its quick pattern pass but not yet its
  // full analysis (MSD, dan), which a job runs a moment later: poll the entry
  // until it lands, then refetch the analysis detail for it.
  // Only for a set loaded from osu! this visit, and only while the analysis
  // row is still missing: a chart that was analyzed and has no MSD keeps its
  // pattern profile.
  const awaitingAnalysisId = status === "ready" && loadedSet != null && active && active.beatmapId > 0 && !active.msd
    && (analysisByBeatmap[active.beatmapId] === undefined || analysisByBeatmap[active.beatmapId]?.status === "missing")
    && !analysisGaveUp.has(active.beatmapId)
    ? active.beatmapId : null;
  const [, setGaveUpTick] = useState(0);
  useEffect(() => {
    if (awaitingAnalysisId == null) return;
    const id = awaitingAnalysisId;
    const startedAt = Date.now();
    let timer = 0;
    let cancelled = false;
    const tick = async () => {
      const fresh = await fetchFreshLiveMapSearchEntry(id);
      if (cancelled) return;
      if (fresh?.msd) {
        setAnalyzedDiffs((prev) => ({ ...prev, [id]: fresh }));
        setAnalysisByBeatmap((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        return;
      }
      if (Date.now() - startedAt > ANALYSIS_WAIT_MS) {
        analysisGaveUp.add(id);
        setGaveUpTick((n) => n + 1);
        return;
      }
      timer = window.setTimeout(tick, ANALYSIS_POLL_MS);
    };
    timer = window.setTimeout(tick, ANALYSIS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [awaitingAnalysisId]);
  const activeAnalysis = activeBeatmapId != null ? analysisByBeatmap[activeBeatmapId] ?? null : null;
  const activeOd = active?.od ?? activeAnalysis?.od ?? null;
  // True while a freshly selected diff's analysis is still being fetched (its
  // slot is `undefined`, not `null`). Used to hold the Patterns row's height so
  // the async result landing can't grow the card and re-center the modal.
  const analysisPending = activeBeatmapId != null && analysisByBeatmap[activeBeatmapId] === undefined;

  // The rate the opening play was set at, and only while that play's own diff
  // is the active one: the set's other diffs were not the ones played.
  const playedRate = play && active && play.beatmapId === active.beatmapId ? (play.rateMod?.rate ?? 1) * (play.chartRate ?? 1) : 1;
  // Invert rewrites the chart itself, so a play set under it is described by
  // the inverted chart: its MSD, dan, stars, LN count and preview.
  const playedInverse = !!(play && active && play.beatmapId === active.beatmapId && play.mods?.includes("IN"));
  // The chart can be read at DT or HT: the preview plays at
  // that speed and the MSD and dan are rated there.
  // Each mod keeps the rate last typed into it, so turning it back on returns
  // to that rate.
  const [modRate, setModRate] = useState<number>(initialRate);
  const [htRate, setHtRate] = useState<number>(initialRate < 1 ? initialRate : 0.75);
  const [dtRate, setDtRate] = useState<number>(initialRate > 1 ? initialRate : 1.5);
  // A rate-modded play opens at its own rate, with its mod switched on; turning
  // it off reads the chart at 1.0x. Kept apart from `modRate` and tied to the
  // played rate, so switching diffs and back starts at the play's rate again.
  const [playedOverride, setPlayedOverride] = useState<{ played: number; rate: number } | null>(null);
  const seedRate = playedRate === 1 ? initialRate : playedRate;
  useLayoutEffect(() => {
    setModRate(initialRate);
    if (seedRate < 1) setHtRate(seedRate);
    if (seedRate > 1) setDtRate(seedRate);
  }, [entry?.beatmapId, initialRate, seedRate]);
  // The panel is centered, so a rate switch that changes its height would move
  // all of it. Switching pins its top where it was and lets it grow down.
  const panelRef = useRef<HTMLDivElement>(null);
  const [pinnedTop, setPinnedTop] = useState<number | null>(null);
  const pinPanel = () => {
    const top = panelRef.current?.getBoundingClientRect().top;
    if (top != null && pinnedTop == null) setPinnedTop(top);
  };
  const setSpeedRate = (rate: number) => {
    pinPanel();
    if (rate < 1) setHtRate(rate);
    if (rate > 1) setDtRate(rate);
    if (playedRate === 1) setModRate(rate);
    else setPlayedOverride({ played: playedRate, rate });
  };
  const pinKey = entry && active ? active.beatmapId : null;
  useEffect(() => {
    setPinnedTop(null);
  }, [pinKey]);
  useEffect(() => {
    if (pinnedTop == null) return;
    const release = () => setPinnedTop(null);
    window.addEventListener("resize", release);
    return () => window.removeEventListener("resize", release);
  }, [pinnedTop]);
  const playRate = playedRate === 1 ? modRate : playedOverride?.played === playedRate ? playedOverride.rate : playedRate;
  // BPM and length as the chart plays at that rate.
  const realBpmStat = active ? realBpm(active.bpm, active.noteBpm, playRate) : null;
  const ratePercent = Math.round(playRate * 100);
  // 1.5x is the one rate the catalog already carries (the DT sweep), and it
  // rides on the detail entry, so the common DT/NC play needs no request at all.
  const entryDt = !playedInverse && ratePercent === 150 && entry && active && active.beatmapId === entry.beatmapId && entry.msdDt
    ? { msd: entry.msdDt, dan: entry.danDt ?? null }
    : null;
  // Every other rate (and a chart the DT sweep never reached) is computed on
  // demand by the backend and cached there; keyed by rate as well as beatmap so
  // switching diffs mid-modal cannot show one diff's numbers under another's.
  const [rateAnalysisByKey, setRateAnalysisByKey] = useState<Record<string, LiveRateChartAnalysis | null>>({});
  // A chart the catalog never indexed has no stored analysis at any rate, so
  // it is rated from its own .osu at the rate played, 1.0x included.
  const offCatalog = status === "missing" && active != null && active.beatmapId > 0;
  const rateKey = (playRate !== 1 || offCatalog || playedInverse) && active ? `${active.beatmapId}:${ratePercent}${playedInverse ? ":IN" : ""}` : null;
  const needsRateFetch = rateKey != null && (entryDt == null || (active?.keyCount === 4 && (activeAnalysis?.lnRatio ?? 0) > 0));
  useEffect(() => {
    if (!needsRateFetch || rateKey == null) return;
    if (rateAnalysisByKey[rateKey] !== undefined) return;
    const [beatmapId, percent, mod] = rateKey.split(":");
    let cancelled = false;
    void fetchLiveRateChartAnalysis(Number(beatmapId), Number(percent) / 100, mod === "IN").then((result) => {
      if (cancelled) return;
      setRateAnalysisByKey((prev) => ({ ...prev, [rateKey]: result }));
    });
    return () => {
      cancelled = true;
    };
  }, [needsRateFetch, rateAnalysisByKey, rateKey]);
  const rateAnalysis = rateKey != null ? rateAnalysisByKey[rateKey] : undefined;
  const rateMsd = rateAnalysis?.msd ?? entryDt?.msd ?? null;
  const rateDan = rateAnalysis?.dan ?? entryDt?.dan ?? null;
  const ratePending = needsRateFetch && rateAnalysis === undefined;
  // The catalog carries the 1.0x star rating only, so off 1.0x the lazer
  // calculator is run on the .osu here; the badge holds the 1.0x value dimmed
  // until it lands.
  const [rateStarsByKey, setRateStarsByKey] = useState<Record<string, number | null>>({});
  // A local chart's .osu is never served, so off 1.0x it has no star rating to show.
  // An Invert play's LN count is the inverted chart's, read off the same file.
  const [inverseLnCountByKey, setInverseLnCountByKey] = useState<Record<string, number>>({});
  const starsKey = (playRate !== 1 || playedInverse) && active && active.beatmapId > 0
    ? `${active.beatmapId}:${active.beatmapsetId}:${playRate}:${playedInverse ? 1 : 0}` : null;
  const starsUnknown = local && playRate !== 1;
  useEffect(() => {
    if (starsKey == null || rateStarsByKey[starsKey] !== undefined) return;
    const [beatmapId, beatmapsetId, rate, inverse] = starsKey.split(":").map(Number);
    getBeatmapFile({ data: { beatmapId, beatmapsetId } })
      .then((result) => {
        const inverted = inverse ? invertManiaOsuText(result.content) : null;
        const beatmap = parseCachedManiaBeatmap(beatmapId, inverted ?? result.content);
        const stars = calculateManiaStarRating(beatmap.notes, beatmap.keyCount, rate);
        setRateStarsByKey((prev) => ({ ...prev, [starsKey]: stars > 0 ? stars : null }));
        if (inverted) setInverseLnCountByKey((prev) => ({ ...prev, [starsKey]: beatmap.notes.filter((note) => note.isHold).length }));
      })
      .catch(() => {
        setRateStarsByKey((prev) => ({ ...prev, [starsKey]: null }));
      });
  }, [rateStarsByKey, starsKey]);
  const rateStars = starsKey != null ? rateStarsByKey[starsKey] : undefined;
  const starsPending = starsKey != null && rateStars === undefined;
  // Off the catalog the stats come from the .osu as well: the file's own BPM,
  // length, LN count, OD and star rating at the rate played.
  const [fileStatsById, setFileStatsById] = useState<Record<number, ChartFileStats | null>>({});
  const fileStatsId = offCatalog && active ? active.beatmapId : null;
  useEffect(() => {
    if (fileStatsId == null || fileStatsById[fileStatsId] !== undefined) return;
    getBeatmapFile({ data: { beatmapId: fileStatsId, beatmapsetId: setKnown ? entry.beatmapsetId : null } })
      .then((result) => {
        const beatmap = parseCachedManiaBeatmap(fileStatsId, result.content);
        setFileStatsById((prev) => ({ ...prev, [fileStatsId]: chartFileStats(beatmap) }));
      })
      .catch(() => {
        setFileStatsById((prev) => ({ ...prev, [fileStatsId]: null }));
      });
  }, [entry, fileStatsById, fileStatsId, setKnown]);
  const fileStats = fileStatsId != null ? fileStatsById[fileStatsId] : undefined;
  const fileStatsPending = fileStatsId != null && fileStats === undefined;
  // Off the catalog the file that gave the stats is also the one to preview.
  const filePreviewSet = useMemo(
    () => (entry && active && setKnown && fileStats
      ? buildPreviewBeatmapset(entry, [{ ...active, stars: fileStats.stars ?? 0, length: fileStats.length }])
      : null),
    [active, entry, fileStats, setKnown],
  );
  const previewSet = catalogPreviewSet ?? filePreviewSet;
  const sunnyStars = starScale === "sunny" && active && !offCatalog && !playedInverse
    ? playRate === 1 ? active.sunnyStars : playRate === 0.75 ? active.sunnyHt : playRate === 1.5 ? active.sunnyDt : null
    : null;
  const shownStars = active ? sunnyStars ?? rateStars ?? fileStats?.stars ?? active.stars : 0;
  const diffStars = (diff: LiveMapSearchEntry) => {
    // A stub has no stars of its own; the file's are the active diff's.
    if (offCatalog) return diff.beatmapId === fileStatsId ? fileStats?.stars ?? null : null;
    if (!numbersKnown) return null;
    return starScale === "sunny" ? diff.sunnyStars ?? diff.stars : diff.stars;
  };
  const msdShown = !!(active?.msd || activeAnalysis?.msd || (offCatalog && rateMsd));
  // Both tails always show their rate, so turning one on never shifts the other.
  const speedMods = previewSet ? (
    <span className="flex items-center gap-1.5">
      <SpeedModBadge mod="HT" rate={htRate} on={playRate < 1} min={0.5} max={0.99} onToggle={() => setSpeedRate(playRate < 1 ? 1 : htRate)} onRate={setSpeedRate} />
      <SpeedModBadge mod="DT" rate={dtRate} on={playRate > 1} min={1.01} max={2} onToggle={() => setSpeedRate(playRate > 1 ? 1 : dtRate)} onRate={setSpeedRate} />
    </span>
  ) : null;

  // Score and Map info only when a score opened the card. A local chart whose
  // analysis has not landed has no map detail to show, so the play is the whole card.
  const showTabs = play != null && !scoreOnly && play.beatmapId !== 0 && !(local && status === "missing");
  // Tracked plays exist only on charts osu! has.
  const showScores = !local && active != null && active.beatmapId > 0 && (play == null || showTabs);
  const tabs = [
    ...(showTabs ? [["score", t`Score`] as const] : []),
    ...(showTabs || showScores ? [["map", t`Map info`] as const] : []),
    ...(showScores ? [["scores", t`Scores`] as const] : []),
  ];
  const shownTab = !play && tab === "score" ? "map" : tab;
  const hasBanner = entry != null && (setKnown || Object.keys(entry.covers ?? {}).length > 0);
  // The map's share link opens /maps, which a local chart is not on, so its
  // Share copies the score's link from either tab.
  const shareScore = play != null && (shownTab === "score" || local);

  const riceTiles = active ? skillTiles([active]) : [];
  const headerTiles = active ? (riceTiles.length > 0 ? riceTiles : lnSkillTiles(active)).slice(0, 2) : [];
  // What the rating panel rates, shared with the header's big number so the
  // two always read the same Overall.
  const shownMsdSource = active ? {
    entry: active,
    msdLn: activeAnalysis?.msdLn ?? null,
    analysisMsd: offCatalog && playRate === 1 ? rateMsd : activeAnalysis?.msd,
    analysisLnIdentity: activeAnalysis?.lnIdentity,
    rate: playRate,
    rateMsd,
    rateDan,
    inverse: playedInverse,
  } : null;
  const headerRating = shownMsdSource && msdShown ? resolveShownMsd(shownMsdSource).overall : null;
  const headerStars: DetailStars = numbersKnown
    ? starsUnknown ? null : { value: shownStars, dim: starsPending && sunnyStars == null }
    : fileStats?.stars ? { value: shownStars, dim: starsPending }
    : pending && !starsUnknown ? "pending" : null;
  const headerStatus = active && numbersKnown && !local ? active.status : null;
  const inlineStats: InlineStat[] = !active ? [] : fileStats || fileStatsPending
    ? [
      { key: "bpm", value: fileStats ? String(Math.round(fileStats.bpm * playRate)) : null, label: t`BPM` },
      { key: "length", value: fileStats ? formatDuration(Math.round(fileStats.length / playRate)) : null },
      { key: "ln", value: fileStats ? formatNumber(fileStats.lnCount) : null, label: t`Long Notes` },
      { key: "od", value: fileStats ? fileStats.od.toFixed(1) : null, label: t`OD`, labelFirst: true },
    ]
    : [
      { key: "bpm", value: numbersKnown ? realBpmStat ?? String(Math.round(active.bpm * playRate)) : null, label: t`BPM` },
      { key: "length", value: numbersKnown ? formatDuration(Math.round(active.length / playRate)) : null },
      ...(local ? [] : [{ key: "plays", value: numbersKnown ? compactPlays(active.playCount) : null, label: t`plays` }]),
      {
        key: "ln",
        value: numbersKnown ? formatNumber((starsKey != null ? inverseLnCountByKey[starsKey] : undefined) ?? active.lnCount) : null,
        label: t`Long Notes`,
      },
      {
        key: "od",
        value: !numbersKnown || (active.od == null && analysisPending) ? null : activeOd == null ? "—" : activeOd.toFixed(1),
        label: t`OD`,
        labelFirst: true,
      },
    ];

  // Every matching diff of the set, easiest first. Shared by Map info and
  // Scores, where switching diffs switches the board. A lone diff still gets
  // its tab: it is the only place the modal names the diff.
  // The catalog holds only the diffs someone played; this reads the rest of
  // the set from osu!. Gone once it ran for the set this visit.
  const remainingDiffs = setLoad?.status === "filling" ? Math.max(1, setLoad.total - (setLoad.entry.diffs?.length ?? 1)) : 0;
  const canLoadSet = entry != null && numbersKnown && !local && entry.beatmapId > 0 && entry.beatmapsetId > 0 && setLoad?.status !== "done";
  const loadSetButton = canLoadSet && entry ? (
    <button
      type="button"
      disabled={setLoad?.status === "loading" || setLoad?.status === "filling"}
      onClick={() => { void loadMapSet(`id=${entry.beatmapId}`, entry.beatmapsetId).catch(() => {}); }}
      className="shrink-0 cursor-pointer px-2.5 pb-1.5 pt-1 text-[11.5px] font-semibold text-osu-f1 hover:text-osu-l1 disabled:cursor-default disabled:hover:text-osu-f1"
    >
      {setLoad?.status === "loading"
        ? t`Loading difficulties...`
        : setLoad?.status === "filling"
          ? t`Loading ${remainingDiffs} more...`
          : setLoad?.status === "failed"
            ? t`Couldn't load them, try again`
            : setLoad?.status === "busy"
              ? t`Too many just now, try again later`
            : t`Load all difficulties`}
    </button>
  ) : null;
  const diffPicker = active && diffs.length > 0 ? (
    <DiffTabs diffs={diffs.map((diff) => ({ ...diff, stars: diffStars(diff) }))} activeId={active.beatmapId} mixedKeys={mixedKeys} onSelect={setSelectedDiffId} trailing={loadSetButton} />
  ) : null;

  if (typeof document === "undefined") return null;

  // Same enter/exit recipe as the maps tabs' details modal: quick opacity
  // fades, but the panel is its own composited layer (modal-card-mobile-safe:
  // translateZ(0) + contain: paint) with an opaque in-layer backdrop, so a
  // dropped frame on phones can't paint the content see-through mid-fade.
  return createPortal(
    <>
    <AnimatePresence>
      {entry && active && (
        <motion.div
          key="map-detail"
          className={`fixed inset-0 z-[120] flex justify-center p-3 sm:p-6 ${pinnedTop == null ? "items-center" : "items-start"}`}
          style={pinnedTop == null ? undefined : { paddingTop: pinnedTop }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <div className="absolute inset-0 bg-black/85" onClick={onClose} />
          <motion.div
            ref={panelRef}
            style={{
              ...(pinnedTop == null ? {} : { maxHeight: `calc(100dvh - ${pinnedTop}px - 0.75rem)` }),
            } as CSSProperties}
            className="modal-card-mobile-safe relative isolate z-10 w-full max-w-[760px] max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-3rem)] overflow-hidden rounded-2xl bg-osu-b5 ring-1 ring-white/10 shadow-2xl flex flex-col"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: "easeOut" }}
          >
            <div className="pointer-events-none absolute inset-0 bg-osu-b5" aria-hidden="true" />
            <div className="relative z-10 flex min-h-0 flex-1 flex-col">
              <MapDetailHeader
                entry={entry}
                active={active}
                cover={hasBanner ? <BannerCover key={local ? entry.beatmapId : entry.beatmapsetId} src={mapBannerUrl(entry)} /> : null}
                stars={headerStars}
                status={headerStatus}
                tiles={headerTiles}
                rating={headerRating}
                onClose={onClose}
              />

              {/* Two tabs only when a score opened the card: the play first,
                  the map's own detail behind it. A play on a chart with no
                  id at all has no map detail to fetch, so the play is the
                  whole card. */}
              {tabs.length > 1 ? (
                <div role="tablist" className="flex shrink-0 items-center gap-1 border-b border-white/5 px-3.5 pt-2.5">
                  {tabs.map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={shownTab === id}
                      onClick={() => {
                        // The banner names the diff on screen, so returning to
                        // the score returns the selection to the diff it was set on.
                        if (id === "score" && play) setSelectedDiffId(play.beatmapId);
                        setShareCopied(false);
                        setTab(id);
                      }}
                      className={`-mb-px cursor-pointer border-b-2 px-2.5 pb-2 text-[11.5px] font-bold uppercase tracking-[0.06em] transition-colors ${
                        shownTab === id ? "border-osu-pink text-white" : "border-transparent text-osu-f1/70 hover:text-osu-l1"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="scroll-slim flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
                {play && (shownTab === "score" || !showTabs) ? (
                  <PlayContextBlock play={play} entry={playDiff} />
                ) : shownTab === "scores" ? (
                  <>
                    {diffPicker}
                    <MapScoresBoard
                      key={active.beatmapId}
                      beatmapId={active.beatmapId}
                      onOpen={(row) => setOpenedScore(mapScoreEntryScore(row, active))}
                    />
                  </>
                ) : (
                  <>
                {diffPicker}
                {/* Stats: one plain line, "165 BPM | 2:09 | 2.4M plays | 109 Long Notes | OD 7". */}
                {fileStats || fileStatsPending || numbersKnown || pending ? (
                  <InlineStats
                    stats={inlineStats}
                    // The osu! timing figure, when the note-weighted tempo took the BPM.
                    note={numbersKnown && !fileStats && !fileStatsPending && realBpmStat ? t`timed at ${Math.round(active.bpm * playRate)}` : undefined}
                  />
                ) : null}

                {/* The catalog entry brought nothing back: say so where its
                    numbers would have been, the osu! link below still works. */}
                {(status === "missing" && !fileStats && !fileStatsPending && !rateMsd && !ratePending) || status === "error" ? (
                  <span className="text-[11.5px] text-osu-f1">
                    {status === "missing"
                      ? t`This chart is not in the map catalog, so there is nothing to show beyond the play itself.`
                      : t`Could not load the map details.`}
                  </span>
                ) : null}

                {/* MSD skillsets when the chart analysis has landed; the old
                    relative pattern mix stays as the fallback until then. */}
                {msdShown ? (
                  // While a rate loads, the 1.0x block stays up dimmed, so
                  // the panel keeps its height instead of dropping to a skeleton.
                  <div aria-busy={ratePending}>
                    <MsdBlock
                      pending={ratePending}
                      {...shownMsdSource!}
                      analysisDan={offCatalog && playRate === 1 ? rateDan : activeAnalysis?.status === "ready" ? activeAnalysis.primaryDan : undefined}
                      secondaryDan={(offCatalog && playRate === 1 ? rateAnalysis?.secondaryDan : activeAnalysis?.secondaryDan) ?? null}
                      rateSecondaryDan={rateAnalysis?.secondaryDan ?? null}
                      vibroAnalysis={offCatalog || (playedInverse && !ratePending) ? rateAnalysis?.vibroAnalysis : playRate === 1 || ratePending ? activeAnalysis?.vibroAnalysis : entryDt ? entry?.vibroAnalysisDt : rateAnalysis?.vibroAnalysis}
                      inverse={playedInverse}
                      labelReport={local || playedInverse ? null : { filedTile: headerTiles[0] ?? (active.dan?.family === "ln" ? "ln" : null) }}
                    />
                  </div>
                ) : pending || (offCatalog && ratePending) || awaitingAnalysisId != null ? <PendingMsdBlock /> : null}
                <ClustersBlock analysis={activeAnalysis} pending={analysisPending} rate={playRate} />

                {/* The card's filled primary chip (the index's family verdict)
                    then the analyzer's outlined subfamily attributes (bracket,
                    speedjack, ...), distinct from the BPM cluster readout above. */}
                {(familyTags.length > 0 || subTags.length > 0) && (
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
                    <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{t`Tags`}</span>
                    {familyTags.map((pattern, index) => (
                      <FamilyPatternChip key={pattern} pattern={pattern} primary={index === 0} text={index === 0 ? primaryChipText : undefined} />
                    ))}
                    {subTags.map((pattern) => (
                      <SubPatternChip key={pattern} pattern={pattern} />
                    ))}
                  </div>
                )}

                {/* Pattern profile: radar + the raw numbers */}
                {!active.msd && awaitingAnalysisId == null && patterns.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{t`Pattern profile`}</span>
                    <div className="grid items-center gap-3 rounded-lg bg-white/[0.04] p-3 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)]">
                      <div className="flex justify-center">
                        <PatternRadar patterns={active.patterns} />
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                        {patterns.map(([pattern, value]) => {
                          const color = PATTERN_COLOR[pattern] ?? "#cfcfe6";
                          const isPrimary = pattern === active.primaryPattern;
                          return (
                            <div key={pattern} className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
                                <span className={`truncate text-[11.5px] ${isPrimary ? "font-bold text-osu-l1" : "text-osu-l2"}`}>
                                  {patternLabel(pattern)}
                                </span>
                              </span>
                              <span className="shrink-0 text-[11.5px] font-semibold tabular-nums text-osu-l1">
                                {(value * active.stars * 10).toFixed(1)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Chart preview, held as an empty box of its own height while
                    the entry is in flight so it lands without moving. */}
                {speedMods ? <div className="-mb-1 flex justify-end">{speedMods}</div> : null}
                {previewSet ? (
                  <ChartPreviewPanel
                    beatmapset={previewSet}
                    selectedBeatmapId={active.beatmapId}
                    // A play's own speed and its own pitch: NC and DC resample
                    // the audio, DT and HT stretch it. A play whose mods are no
                    // longer known keeps the panel's default (pitch follows
                    // rate), which is what NC sounds like.
                    playbackRate={playRate}
                    inverse={playedInverse}
                    preservePitch={playRate !== playedRate ? true : playRate !== 1 && play?.rateMod ? !play.rateMod.pitched : undefined}
                    className="h-[300px] rounded-lg"
                    flatBackdrop
                  />
                ) : (pending && !local) || (fileStatsPending && setKnown) ? (
                  <div className="h-[300px] shrink-0 rounded-lg bg-white/[0.03]" aria-hidden="true" />
                ) : null}
                  </>
                )}
              </div>


              {/* Actions: one footer under both tabs, so switching tabs never
                  moves the links. */}
              <div className="shrink-0 border-t border-white/5 p-3.5">
                <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
                  {/* A local chart nobody matched has no osu! page to open. */}
                  {!local && (setKnown || active.beatmapId > 0) ? (
                  <a
                    href={setKnown ? osuBeatmapUrl(active) : `https://osu.ppy.sh/beatmaps/${active.beatmapId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-white/[0.07] px-3 py-2 text-[12px] font-semibold text-osu-l2 hover:bg-white/[0.12] hover:text-white transition-colors sm:justify-start sm:px-3"
                  >
                    osu! web
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden="true">
                      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                      <polyline points="15 3 21 3 21 9" />
                      <line x1="10" y1="14" x2="21" y2="3" />
                    </svg>
                  </a>
                  ) : null}
                  {/* Both need the set id, which a chart outside the catalog
                      does not have; the osu! link above resolves it instead. */}
                  {setKnown ? (
                    <>
                      <a
                        href={oszDownloadUrl(entry.beatmapsetId)}
                        className="order-first inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-osu-pink px-3.5 py-2 text-[12px] font-bold text-white hover:bg-osu-pink-light transition-colors sm:justify-start"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                          <path d="M12 3v10" />
                          <path d="m7 10 5 4 5-4" />
                          <path d="M5 20h14" />
                        </svg>
                        {t`Download .osz`}
                      </a>
                      <a
                        href={osuDirectUrl(entry.beatmapsetId)}
                        className={`hidden items-center gap-1.5 whitespace-nowrap rounded-lg bg-white/[0.07] px-3 py-2 text-[12px] font-semibold text-osu-l2 hover:bg-white/[0.12] hover:text-white transition-colors sm:inline-flex`}
                      >
                        <OsuLogo className="h-3.5 w-3.5" />
                        {t`Open in osu!`}
                      </a>
                    </>
                  ) : null}
                  {play?.scoreId != null && play.score?.hasReplay === true ? (
                    <Link
                      to="/replay"
                      search={{ scoreId: play.scoreId, beatmapsetId: setKnown ? entry.beatmapsetId : undefined }}
                      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-osu-b3/70 px-3 py-2 text-[12px] font-semibold text-osu-l2 hover:bg-osu-b3 hover:text-white transition-colors sm:justify-start sm:px-3"
                    >
                      <PlayGlyph className="h-[10px] w-[8.5px]" />
                      {t`Watch replay`}
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    disabled={shareScore ? !play?.sharePath && !play?.score?.scoreUrl : local}
                    title={shareScore ? t`Share score` : t`Share map`}
                    onClick={() => {
                      const url = play && shareScore
                        ? (play.sharePath ? `${window.location.origin}${play.sharePath}` : play.score?.scoreUrl)
                        : `${window.location.origin}/maps?map=${active.beatmapId}`;
                      if (!url) return;
                      void navigator.clipboard?.writeText(url).then(() => {
                        setShareCopied(true);
                        window.setTimeout(() => setShareCopied(false), 1600);
                      }).catch(() => {});
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-white/[0.07] px-3 py-2 text-[12px] font-semibold text-osu-l2 hover:bg-white/[0.12] hover:text-white transition-colors cursor-pointer disabled:cursor-default disabled:opacity-40 sm:justify-start sm:px-3`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                    {shareCopied ? t`Link copied!` : t`Share`}
                  </button>
                  {actions}
                  {play?.userId != null ? (
                    <AdminRemovePlayButton
                      play={{ userId: play.userId, username: play.username, scoreId: play.scoreId, importId: play.importId }}
                      hidden={!shareScore}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    {entry && openedScore ? (
      <ScorePlayDetailModal score={openedScore} username={openedScore.user?.username ?? ""} onClose={() => setOpenedScore(null)} scoreOnly />
    ) : null}
    </>,
    document.body,
  );
}
