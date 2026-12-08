import { skillPlayShareLink } from "../../lib/skill-play-share";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, CircleHelp, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  fetchLivePlayerDanEvidenceDirect,
  loadLiveMapSearchEntry,
  peekLiveMapSearchEntry,
  prefetchLiveMapSearchEntry,
  type LiveMapSearchEntry,
  type LivePlayerDanCourseEvidence,
  type LivePlayerDanEvidence,
  type LivePlayerDanEvidencePlay,
  type LivePlayerDanPendingPlay,
  type LivePlayerSkillPlay,
} from "../../lib/live-backend";
import { formatAccuracy, formatTimeAgo } from "../../lib/format";
import { danBareLabel, danScaleContextFor, danTierName, danTierSuffix, danWholeLabel, formatDanValue, getDanTierImageSrc } from "../../lib/dan-images";
import { DanStepRail } from "./DanStepRail";
import { DAN_SKILLSET_META } from "../../lib/skill-axes";
import { Skeleton } from "../ui/LoadingSkeleton";
import { MapDetailModal } from "../maps/MapDetailModal";
import { PlayModBadges, rateModFor, stubEntry } from "./SkillPlaysModal";
import type { MapDetailPlayContext } from "../maps/MapDetailModal";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";
import { useLocale } from "../../lib/locale-context";
import { useWholeDans } from "../../store";
import { SongTitle } from "../../lib/original-titles";
import { useShownNames } from "../ui/UsernameText";

// The dan chip's accent per side; decorative only, identity stays on the text.
const SIDE_COLOR: Record<"rc" | "ln", string> = { rc: "#e0b04c", ln: "#f07474" };

// How many more clears one "Load more" click appends to the "all" list.
const MORE_CLEARS_PAGE = 50;

interface DanEvidenceModalProps {
  userId: number;
  username: string;
  keyCount: number;
  side: "rc" | "ln";
  onClose: () => void;
  /* Opening a score card belongs to the profile, which owns the card and knows
     the viewer it is by; the window only hands the run up. A graveyard course
     has no osu! page to link, so this is the only proof it can offer. */
  onOpenCourseScore?: (course: LivePlayerDanCourseEvidence) => void;
}

export function DanEvidenceModal({ userId, username: osuName, keyCount, side, onClose, onOpenCourseScore }: DanEvidenceModalProps) {
  // The name the player shows; links and lookups keep the osu! name.
  const username = useShownNames()(userId, osuName);
  const { t, i18n } = useLingui();
  const [evidence, setEvidence] = useState<LivePlayerDanEvidence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Which row's clears are unfolded, if any. Everything is collapsed on open:
  // the breakdown is a handful of dan numbers, and the plays behind each one
  // are the follow-up question, not the answer. On 4K LN, where the clears
  // are the answer, null means the "all" list and a skillset swaps it out.
  const [openSection, setOpenSection] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The "still analyzing" list takes the breakdown's place while it is open:
  // one modal, one question at a time, and a way back at the top.
  const [pendingOpen, setPendingOpen] = useState(false);
  // The map-detail view for a clicked clear, stacked on top of this list,
  // same pattern as SkillPlaysModal: opens on the click with what the row
  // knows and upgrades in place when the catalog entry lands.
  // `dan` is null for a play still analyzing: it has no dan marks to draw.
  const [detail, setDetail] = useState<
    { play: LivePlayerSkillPlay; dan: DetailDan | null; entry: LiveMapSearchEntry; status: "ready" | "pending" | "missing" | "error" } | null
  >(null);
  // The "all clears" list opens on the window the average reads; the rest
  // pages in a batch at a time, appended under the first twenty.
  const [moreClears, setMoreClears] = useState<{ loading: boolean; plays: LivePlayerDanEvidencePlay[] }>({ loading: false, plays: [] });
  const mountedRef = useRef(true);

  useBodyScrollLock(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // While the map-detail modal sits on top, Escape belongs to it.
      if (event.key === "Escape" && !detail) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [detail, onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setEvidence(null);
    setOpenSection(null);
    setMoreClears({ loading: false, plays: [] });
    setLoading(true);
    setError(null);
    fetchLivePlayerDanEvidenceDirect(userId, keyCount, side, { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setEvidence(payload);
      })
      .catch((fetchError) => {
        if (controller.signal.aborted) return;
        setError(fetchError instanceof Error ? fetchError.message : t`Could not load the clears behind this estimate.`);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [keyCount, reloadKey, side, userId]);

  const openDetail = (play: LivePlayerSkillPlay, dan: DetailDan | null) => {
    const cached = peekLiveMapSearchEntry(play.beatmapId);
    if (cached !== undefined) {
      setDetail({ play, dan, entry: cached ?? stubEntry(play), status: cached ? "ready" : "missing" });
      return;
    }
    setDetail({ play, dan, entry: stubEntry(play), status: "pending" });
    loadLiveMapSearchEntry(play.beatmapId)
      .then((entry) => {
        if (!mountedRef.current) return;
        setDetail((current) => (
          current && current.play.beatmapId === play.beatmapId && current.status === "pending"
            ? { ...current, entry: entry ?? current.entry, status: entry ? "ready" : "missing" }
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
  };

  // The same evidence read, offset past what is already on screen. Only the
  // "all" list pages, so only its slice is kept; a failure re-enables the
  // button and the next click asks for the same page again.
  const loadMoreClears = () => {
    if (!evidence || moreClears.loading) return;
    const offset = evidence.clears.length + moreClears.plays.length;
    setMoreClears((current) => ({ ...current, loading: true }));
    fetchLivePlayerDanEvidenceDirect(userId, keyCount, side, { limit: MORE_CLEARS_PAGE, offset })
      .then((payload) => {
        if (!mountedRef.current) return;
        setMoreClears((current) => ({ loading: false, plays: [...current.plays, ...payload.clears] }));
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setMoreClears((current) => ({ ...current, loading: false }));
      });
  };

  const color = SIDE_COLOR[side];
  const sideLabel = side === "ln" ? t`LN` : t`Regular`;
  // A numbered course reads as a level, not a name, so it needs the word;
  // named ladders already read as one (same rule as the chip).
  const formatDan = (label: string): string => (/^\d/.test(label) ? t`${label} dan` : label);
  const dan = evidence?.dan ?? null;
  // The step rail opens under the exact estimate. It is portalled with a fixed
  // position because the header clips its overflow.
  const [stepsAt, setStepsAt] = useState<{ left: number; top: number } | null>(null);
  const stepsButtonRef = useRef<HTMLButtonElement>(null);
  const stepsPopoverRef = useRef<HTMLDivElement>(null);
  const toggleSteps = () => {
    const box = stepsButtonRef.current?.getBoundingClientRect();
    setStepsAt((open) => (open || !box ? null : { left: box.left, top: box.bottom + 8 }));
  };
  useEffect(() => {
    if (!stepsAt) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      const target = event.target as Node | null;
      if (event.type === "pointerdown" && target && (stepsPopoverRef.current?.contains(target) || stepsButtonRef.current?.contains(target))) return;
      // Escape closes the rail first and leaves the modal open.
      if (event instanceof KeyboardEvent) event.stopImmediatePropagation();
      setStepsAt(null);
    };
    document.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("resize", close);
    };
  }, [stepsAt]);
  // At the ladder's ceiling the level is a floor, not a reading (6K regular
  // ends at 9th), so the headline says "beyond" and drops the tier suffix.
  const beyond = dan?.beyondTable === true;
  // Present only when a verified dan course clear sat above the averaged
  // estimate. The badge never says so - the number is the number - but the
  // window has to explain why the headline outruns the skill rows under it.
  const courseClear = evidence?.courseClear ?? null;
  const courseName = courseClear?.courseName ?? "";
  // The formula rides on the number rather than in a sentence of its own: when
  // the client showed something else (a lazer play displays ScoreV2, and the
  // ladder is judged on stable), naming it is the whole explanation, and the
  // score card behind the link shows the player's own number anyway. Both
  // words are client/formula names, untranslated like the mod acronyms.
  const courseAccuracy = courseClear
    ? formatAccuracy(courseClear.accuracy) + (courseClear.displayedAccuracy != null ? (courseClear.currency === "v2" ? " ScoreV2" : " stable") : "")
    : "";
  const courseBar = courseClear ? formatAccuracy(courseClear.bar) : "";
  const courseUnderBar = courseClear != null && courseClear.accuracy < courseClear.bar;
  // osu! only keeps a score page for a map with a leaderboard. The loved
  // courses have one; the graveyard ones open the site's own card instead.
  //
  // Only a real solo id gets linked. The 2-year archive kept one id column for
  // years and its ids do not resolve: the id on the sample row 404s on osu! in
  // both URL forms, and none of the 2,391 archived course rows carry a solo id
  // at all. Guessing the form there buys a dead link, so anything without one
  // opens the site's own card, which is built from data actually held.
  const courseScoreUrl = (() => {
    if (!courseClear || courseClear.soloScoreId == null) return null;
    const status = courseClear.beatmapStatus;
    if (status !== "loved" && status !== "ranked" && status !== "approved" && status !== "qualified") return null;
    return `https://osu.ppy.sh/scores/${courseClear.soloScoreId}`;
  })();
  const wholeDans = useWholeDans();
  const danLabel = dan ? (beyond ? danBareLabel(dan.label) : wholeDans ? danWholeLabel(dan.label, keyCount, side) : dan.label) : "";
  // Clearing a course puts the player at that level's mid, so a headline sitting
  // there (or under it) on the course they cleared just names the level.
  const atClearedLevel = dan != null && !beyond && courseClear != null && !courseUnderBar
    && !danTierSuffix(danLabel).startsWith("+")
    && danBareLabel(danLabel).toLowerCase() === danBareLabel(courseClear.level).toLowerCase();
  const image = dan ? getDanTierImageSrc(danLabel, side === "ln" ? "ln" : undefined, keyCount) : null;
  const minAccuracyPercent = Math.round((evidence?.minAccuracy ?? 0.92) * 100);
  const barAccuracyPercent = Math.round((evidence?.barAccuracy ?? 0.96) * 100);
  const quorum = evidence?.quorum ?? 4;
  const averageWindow = evidence?.averageWindow ?? 20;

  // 4K LN's headline is the average of the best clears, never of its
  // skillsets (headlineAlwaysFromClears on the backend). Skillset columns
  // beside it read as what the number is made of, and a headline above every
  // skillset then looks wrong, so that window opens on the clears themselves
  // and the skillsets are only filters over them, with no dan of their own.
  const clearsFirst = side === "ln" && keyCount === 4;
  // Everywhere else the window opens on the breakdown, never on a wall of
  // plays: every row is one dan number, and the clears behind it unfold on
  // the click. The headline estimate leads as the first row and is the
  // average of the skill rows next to it, so "all clears" and "your jack
  // clears" are the same gesture instead of two different-looking surfaces.
  const sections = evidence
    ? [
      {
        id: "all",
        skillsetClear: undefined as LivePlayerDanCourseEvidence | undefined,
        verified: false,
        nearClear: false,
        label: t`All clears`,
        color,
        dan: evidence.dan,
        clears: evidence.totalClears,
        weightedClears: evidence.weightedClears ?? Math.min(evidence.totalClears, averageWindow),
        plays: moreClears.plays.length > 0 ? [...evidence.clears, ...moreClears.plays] : evidence.clears,
      },
      ...evidence.skillsets.map((skillset) => {
        const meta = DAN_SKILLSET_META[skillset.id];
        return {
          id: skillset.id,
          skillsetClear: skillset.skillsetClear,
          // A run just under the bar lifts the tile without being a clear.
          verified: skillset.skillsetClear != null && skillset.skillsetClear.accuracy + 1e-9 >= skillset.skillsetClear.bar,
          nearClear: skillset.skillsetClear != null && skillset.skillsetClear.accuracy + 1e-9 < skillset.skillsetClear.bar,
          label: meta ? i18n._(meta.labelMsg) : skillset.id,
          color: meta?.color ?? color,
          dan: skillset.dan,
          clears: skillset.clears,
          weightedClears: skillset.weightedClears ?? Math.min(skillset.clears, averageWindow),
          plays: skillset.plays,
        };
      }),
    ]
    : [];
  // 7K LN's headline follows General rather than averaging the four tiles,
  // because the scene makes almost no release (or inverse) charts near the
  // top and those tiles top out where the maps do. Named here so the caveat
  // under the columns can say which tile the estimate follows.
  const anchorSection = evidence?.anchorSkillset
    ? sections.find((section) => section.id === evidence.anchorSkillset) ?? null
    : null;
  const openedSection = sections.find((section) => section.id === openSection) ?? null;
  const listSection = openedSection ?? sections[0] ?? null;
  const skillsetSections = sections.slice(1);
  // The headline is the "all clears" reading, so once there is one the strip
  // under it holds the skills alone and the count beside the exact estimate
  // opens every clear. Without a headline number (under the quorum, or past
  // the ladder's end) that count is not shown, so the column stays.
  const allInHeader = !clearsFirst && dan != null && !beyond && sections.length > 1;
  const stripSections = allInHeader ? skillsetSections : sections;
  // Picked from the profile under the list, so the swapped list starts at
  // its top rather than wherever the old one was scrolled.
  const showSkillsetClears = (id: string | null) => {
    setOpenSection((current) => (current === id ? null : id));
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  // The loading state stands in for the same column strip the loaded window
  // opens on, so nothing jumps when the estimate lands. Only 7K LN has
  // columns of skill buckets on the LN side; every other LN keymode is the
  // one "all" column, and 4K LN loads as rows. The "all" reading sits in the
  // header, so the strip is the four skills.
  const skeletonColumns = side === "ln" && keyCount !== 7 ? 1 : 4;
  // A lone column has nothing to sit beside, so it takes the whole row instead
  // of half of one - otherwise the only reading in the window hugs the left
  // edge on phones, where the columns wrap two to a row.
  const columnBasis = (count: number) => (count === 1 ? "basis-full" : "basis-1/2");
  // The near-clear run that set a tile, when it is also one of the rows: it
  // moves up into the credential row, so the list does not show it twice.
  const nearClearRunOf = (section: (typeof sections)[number]) => section.nearClear && section.skillsetClear
    ? section.plays.find((clear) => clear.play.beatmapId === section.skillsetClear!.beatmapId
      && Math.abs(clear.clearAccuracy - section.skillsetClear!.accuracy) < 1e-6) ?? null
    : null;
  // A practice-chart run opens the same score screen as the clears under it.
  // A near clear that is also one of the rows brings that row's play along;
  // otherwise the play is rebuilt from the run the credential carries.
  const openCredential = (section: (typeof sections)[number]) => {
    const credential = section.skillsetClear;
    if (!credential) return;
    const run = nearClearRunOf(section);
    const passed = credential.accuracy + 1e-9 >= credential.bar;
    openDetail(run?.play ?? credentialPlay(credential, keyCount), {
      chartRating: run?.chartDan ?? (passed ? credential.rawDan : null),
      chartLabel: run?.chartDanLabel ?? credential.level,
      creditedRating: credential.rawDan,
      creditedLabel: credential.label,
      courseCredit: true,
      accuracy: credential.accuracy,
      ...(credential.displayedAccuracy != null ? { currency: credential.currency } : {}),
      family: side,
    });
  };
  const renderClears = (section: (typeof sections)[number]) => (
    <>
      {/* A verified clear only when it is not in the list under it: a stored
          play of the practice chart already carries the credential in its own
          row. A near clear always leads, lifted out of the list, since it is
          the whole reason the tile reads above the clears and only this row
          shows the bar it fell short of. */}
      {section.skillsetClear && (section.nearClear || !section.plays.some((clear) =>
        clear.play.beatmapId === section.skillsetClear!.beatmapId)) ? (
        // Split off from the numbered list: it sets the tile, it is not one
        // of the clears the tile averages.
        <div className="mb-1 border-b border-white/[0.07] pb-1">
          <CredentialRow
            credential={section.skillsetClear}
            color={section.color}
            keyCount={keyCount}
            side={side}
            formatDan={formatDan}
            onOpen={() => openCredential(section)}
            onPrefetch={() => prefetchLiveMapSearchEntry(section.skillsetClear!.beatmapId)}
          />
        </div>
      ) : null}
      {section.plays.filter((clear) => clear !== nearClearRunOf(section)).map((clear, index) => (
        <ClearRow
          key={`${section.id}:${clear.play.beatmapId}:${clear.play.rate}:${clear.play.scoreId ?? index}`}
          clear={clear}
          position={index + 1}
          color={section.color}
          keyCount={keyCount}
          side={side}
          formatDan={formatDan}
          onOpen={() => openDetail(clear.play, clearDan(clear, side))}
          onPrefetch={() => prefetchLiveMapSearchEntry(clear.play.beatmapId)}
        />
      ))}
      {section.clears > section.plays.length ? (
        section.id === "all" ? (
          /* Only the "all" list can grow: the skillset lists already ship
             every clear their average reads, and past those the note says so. */
          <div className="flex items-baseline gap-2 px-2 pt-1.5 text-[10px]">
            <button
              type="button"
              onClick={loadMoreClears}
              disabled={moreClears.loading}
              className="font-semibold text-osu-pink-light transition-colors hover:text-white disabled:text-osu-f1"
            >
              <Trans>Load more</Trans>
            </button>
            <span className="text-osu-f1">
              <Trans>
                and {section.clears - section.plays.length} more below these
              </Trans>
            </span>
          </div>
        ) : (
          <div className="px-2 pt-1.5 text-[10px] text-osu-f1">
            <Trans>
              and {section.clears - section.plays.length} more below these
            </Trans>
          </div>
        )
      ) : null}
    </>
  );

  return (
    <>
      {/* Rendered directly under <body> like the other site modals, so no
          ancestor in the Skills tab can clip or restack the dim layer (one
          Firefox setup left the bottom 16px of the page uncovered). */}
      {typeof document !== "undefined" ? createPortal(
        <AnimatePresence>
          <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 backdrop-blur-sm sm:p-4"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={t`${username}'s ${sideLabel} dan estimate`}
              className="modal-card-mobile-safe flex max-h-[calc(100dvh-1rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-osu-b3/25 bg-osu-b5 shadow-[0_18px_70px_rgba(0,0,0,0.65)] sm:max-h-[calc(100vh-2rem)]"
              onClick={(event) => event.stopPropagation()}
              initial={{ opacity: 0, y: 10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.985 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
            >
              {/* The estimate leads: course artwork on the left, then the keymode,
                  the sentence, and one line with the exact number and the clear
                  count. No panel, bar or eyebrow. */}
              <header className="relative shrink-0 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
                <div className="flex flex-row-reverse items-center justify-end gap-5 pr-10">
                  <div className="flex flex-col items-start">
                    <div className="flex items-center gap-1.5 text-[12px] text-osu-f1">
                      <Trans>{keyCount}K {sideLabel} dan</Trans>
                      {/* The rules used to be spelled out under the title. Everyone has read
                          the article by now, so this is just a quiet way back to it. */}
                      <Link
                        to="/dan-estimates"
                        aria-label={t`How dans are estimated`}
                        title={t`How dans are estimated`}
                        className="text-osu-f1/60 transition-colors hover:text-white"
                      >
                        <CircleHelp size={12} />
                      </Link>
                    </div>
                    <h2 className="mt-1 text-xl font-black text-white sm:text-2xl">
                      {dan && beyond ? (
                        <Trans>{username} is beyond <span style={{ color }}>{formatDan(danLabel)}</span></Trans>
                      ) : dan && atClearedLevel ? (
                        <Trans>{username} is <span style={{ color }}>{formatDan(danBareLabel(danLabel))}</span></Trans>
                      ) : dan ? (
                        <Trans>{username} is around <span style={{ color }}>{wholeDans ? formatDan(danLabel) : danTierName(danLabel, formatDan)}</span></Trans>
                      ) : (
                        <Trans>{username}'s {sideLabel} dan estimate</Trans>
                      )}
                    </h2>
                    {dan && !beyond ? (
                      <div className="mt-1">
                        <button
                          ref={stepsButtonRef}
                          type="button"
                          onClick={toggleSteps}
                          aria-expanded={stepsAt != null}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] tabular-nums text-osu-f1 transition-colors hover:text-white"
                        >
                          <Trans>Exact estimate: {formatDanValue(dan.rawDan)}</Trans>
                          <ChevronDown size={12} className={`transition-transform ${stepsAt ? "rotate-180" : ""}`} />
                        </button>
                        {allInHeader && evidence ? (
                          <>
                            <span className="mx-2 hidden h-3 w-px translate-y-0.5 bg-white/15 sm:inline-block" aria-hidden="true" />
                            <button
                              type="button"
                              onClick={() => setOpenSection(openSection === "all" ? null : "all")}
                              aria-expanded={openSection === "all"}
                              className="mt-1 flex w-fit cursor-pointer items-center gap-1 text-[11px] tabular-nums text-osu-f1 transition-colors hover:text-white sm:mt-0 sm:inline-flex"
                            >
                              {t`${evidence.totalClears} plays`}
                              <ChevronDown size={12} className={`transition-transform ${openSection === "all" ? "rotate-180" : ""}`} />
                            </button>
                          </>
                        ) : null}
                        {/* A popover, so opening it never pushes the clears list down. */}
                        {typeof document !== "undefined" ? createPortal(
                          <AnimatePresence>
                            {stepsAt ? (
                              <motion.div
                                ref={stepsPopoverRef}
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.12 }}
                                className="fixed z-[60] rounded-lg bg-osu-b3 px-3 py-3 shadow-xl shadow-black/50"
                                style={{ left: stepsAt.left, top: stepsAt.top }}
                              >
                                <DanStepRail
                                  rawDan={dan.rawDan}
                                  context={danScaleContextFor(keyCount, side === "ln" ? "ln" : null)}
                                  formatDan={formatDan}
                                />
                              </motion.div>
                            ) : null}
                          </AnimatePresence>,
                          document.body,
                        ) : null}
                      </div>
                    ) : null}
                    {beyond ? (
                      <p className="mt-1.5 max-w-2xl text-[11px] leading-relaxed text-white/70 sm:text-xs">
                        <Trans>
                          The {keyCount}K {sideLabel} course ladder ends at {formatDan(danLabel)}, so the analyzer cannot rate
                          anything above it. The real level may be higher.
                        </Trans>
                      </p>
                    ) : null}
                    {courseClear ? (
                      <p className="mt-1.5 max-w-2xl text-[11px] leading-relaxed text-white/70 sm:text-xs">
                        {courseUnderBar ? (
                          <Trans>{courseAccuracy} on {courseName}, under its {courseBar}.</Trans>
                        ) : (
                          <Trans>Cleared {courseName} at {courseAccuracy}.</Trans>
                        )}{' '}
                        {courseScoreUrl ? (
                          <a
                            href={courseScoreUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-osu-pink-light underline underline-offset-2 transition-colors hover:text-white"
                          >
                            <Trans>See the score</Trans>
                          </a>
                        ) : onOpenCourseScore ? (
                          <button
                            type="button"
                            onClick={() => onOpenCourseScore(courseClear)}
                            className="text-osu-pink-light underline underline-offset-2 transition-colors hover:text-white"
                          >
                            <Trans>See the score</Trans>
                          </button>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  {image ? (
                    <img src={image} alt={formatDan(danLabel)} className="h-16 w-auto max-w-none shrink-0 object-contain sm:h-20" />
                  ) : loading ? (
                    <Skeleton className="h-16 w-16 shrink-0 rounded-full sm:h-20 sm:w-20" />
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t`Close dan details`}
                  className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full text-osu-f1 transition-colors hover:bg-osu-b3/50 hover:text-white sm:right-4 sm:top-4"
                >
                  <X size={16} />
                </button>
              </header>

              <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-3 [scrollbar-gutter:stable] sm:px-4">
                {loading && clearsFirst ? (
                  <div className="space-y-2.5 px-2 py-1">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <Skeleton key={index} className="h-4 w-full" />
                    ))}
                  </div>
                ) : loading ? (
                  <div className="flex flex-wrap border-y border-white/[0.07]">
                    {Array.from({ length: skeletonColumns }).map((_, index) => (
                      <div
                        key={index}
                        className={`flex min-w-0 ${columnBasis(skeletonColumns)} flex-col items-center gap-1.5 border-l border-white/[0.07] px-2 py-3 first:border-l-0 max-sm:odd:border-l-0 sm:basis-0 sm:flex-1`}
                      >
                        <Skeleton className="h-3 w-14" />
                        <Skeleton className="h-12 w-12 rounded-full" />
                        <Skeleton className="h-3.5 w-16" />
                        <Skeleton className="h-2.5 w-12" />
                      </div>
                    ))}
                  </div>
                ) : pendingOpen && evidence?.pending && evidence.pending.length > 0 ? (
                  <PendingPlaysView evidence={evidence} onBack={() => setPendingOpen(false)} onOpen={(play) => openDetail(play, null)} />
                ) : !evidence || (evidence.clears.length === 0 && !evidence.skillsets.some((skill) => skill.skillsetClear)) ? (
                  <div className="px-4 py-14 text-center">
                    <div className="text-sm font-semibold text-osu-l2">
                      {error ? t`Could not load the clears` : t`No qualifying clears yet`}
                    </div>
                    <div className="mt-1 text-xs text-osu-f1">
                      {error ?? t`The estimate appears once ${quorum} clears at ${minAccuracyPercent}%+ accuracy land on rated charts. A ${barAccuracyPercent}%+ pass credits the chart's full level; anything under that credits less.`}
                    </div>
                    {error ? (
                      <button
                        type="button"
                        onClick={() => setReloadKey((key) => key + 1)}
                        className="mt-4 rounded-lg bg-osu-pink/15 px-4 py-2 text-xs font-semibold text-osu-pink-light hover:bg-osu-pink/25"
                      >
                        <Trans>Try again</Trans>
                      </button>
                    ) : null}
                    {/* A profile with nothing rated yet is exactly the one
                        whose plays are all still in line. */}
                    {evidence ? (
                      <div className="mt-4">
                        <PendingPlaysNote evidence={evidence} onOpen={() => setPendingOpen(true)} />
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {!dan ? (
                      <div className="px-2 pb-2 text-[11px] text-osu-l2">
                        <Trans>
                          Not enough qualifying clears for an estimate yet ({evidence.totalClears} of {quorum}).
                        </Trans>
                      </div>
                    ) : null}
                    {clearsFirst && listSection ? (
                      <>
                        {/* The skillsets only filter the list here: a 4K LN skillset
                            has no dan of its own worth reading, so each is a name
                            and a play count. */}
                        {skillsetSections.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/[0.07] px-2 pb-2">
                            {sections.map((section) => {
                              const active = listSection.id === section.id;
                              return (
                                <button
                                  key={section.id}
                                  type="button"
                                  onClick={() => showSkillsetClears(section.id === "all" ? null : section.id)}
                                  aria-pressed={active}
                                  className={`relative inline-flex cursor-pointer items-baseline gap-1.5 py-1 text-[12px] font-semibold transition-colors ${
                                    active ? "text-white" : "text-osu-f1 hover:text-white"
                                  }`}
                                >
                                  {section.label}
                                  <span className="text-[11px] font-normal tabular-nums text-osu-f1">{section.clears}</span>
                                  {active ? (
                                    <span className="absolute inset-x-0 -bottom-[9px] h-[2px]" style={{ backgroundColor: section.color }} />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                        {listSection.id === "all" ? (
                          <PendingPlaysNote evidence={evidence} onOpen={() => setPendingOpen(true)} />
                        ) : null}
                        <div className="pt-2">{renderClears(listSection)}</div>
                      </>
                    ) : (
                      <>
                        {/* The breakdown is the window. Each skill is a column with
                            its course artwork at a size you can actually read, and
                            the clears behind it open underneath the one you pick -
                            so nothing is a list of plays until you ask for one. */}
                        <div className="flex flex-wrap border-y border-white/[0.07]">
                          {stripSections.map((section) => {
                            const open = openSection === section.id;
                            const sectionBeyond = section.id === "all" && beyond;
                            const bare = section.dan ? danBareLabel(section.dan.label) : null;
                            const shownLabel = section.dan ? (sectionBeyond ? bare! : wholeDans ? danWholeLabel(section.dan.label, keyCount, side) : section.dan.label) : null;
                            const sectionLabel = shownLabel ? formatDan(shownLabel) : null;
                            const sectionImage = shownLabel ? getDanTierImageSrc(shownLabel, side === "ln" ? "ln" : undefined, keyCount) : null;
                            return (
                              <button
                                key={section.id}
                                type="button"
                                onClick={() => setOpenSection(open ? null : section.id)}
                                aria-expanded={open}
                                title={open ? t`Hide the ${section.label} clears` : t`Show the ${section.label} clears`}
                                className={`relative flex min-w-0 ${columnBasis(stripSections.length)} flex-col items-center gap-1.5 border-l border-white/[0.07] px-2 py-3 text-center transition-colors first:border-l-0 max-sm:odd:border-l-0 sm:basis-0 sm:flex-1 ${
                                  open ? "bg-osu-b4" : "hover:bg-osu-b4/50"
                                }`}
                              >
                                <span className="max-w-full truncate text-[12px] font-semibold text-osu-f1">
                                  {section.label}
                                </span>
                                <span className="flex h-12 items-center justify-center">
                                  {sectionImage ? (
                                    <img src={sectionImage} alt="" className="h-12 w-auto max-w-none object-contain" />
                                  ) : (
                                    <span className="text-2xl font-black leading-none text-osu-b3">-</span>
                                  )}
                                </span>
                                {sectionLabel ? (
                                  <span className="flex max-w-full items-baseline gap-1.5">
                                    <span className="min-w-0 truncate text-[15px] font-black leading-tight text-white">
                                      {sectionBeyond ? ">" : section.verified ? "" : "~"}{sectionLabel}
                                    </span>
                                    {section.dan && !sectionBeyond ? (
                                      <span className="shrink-0 text-[11px] leading-none tabular-nums text-osu-f1">
                                        {formatDanValue(section.dan.rawDan)}
                                      </span>
                                    ) : null}
                                  </span>
                                ) : (
                                  <span className="text-[11px] leading-none text-osu-f1">
                                    <Trans>needs {quorum}</Trans>
                                  </span>
                                )}
                                <span className="text-[11px] tabular-nums text-osu-f1">
                                  {/* Under the averaging window the count reads as
                                      progress toward it: this dan is averaged from
                                      fewer plays than it wants. */}
                                  {section.verified ? t`Verified clear` : section.nearClear ? t`Near clear` : t`${section.clears} plays`}
                                  {!section.verified && !section.nearClear && section.weightedClears < averageWindow ? (
                                    <span className="ml-1">
                                      {t`· ${(Math.floor(section.weightedClears * 10) / 10).toLocaleString("en-US")}/${averageWindow} counted`}
                                    </span>
                                  ) : null}
                                </span>
                                {open ? (
                                  <span className="absolute inset-x-0 bottom-0 h-[2px]" style={{ backgroundColor: section.color }} />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                        {/* Shown only while some column is short of the window, so a
                            filled-out breakdown carries no caveat at all. */}
                        {sections.some((section) => !section.verified && !section.nearClear && section.weightedClears < averageWindow) ? (
                          <div className="px-2 pt-2 text-[11px] text-osu-f1">
                            <Trans>
                              Each skillset averages up to {averageWindow} clears. Only your best rate play per chart counts.
                              With less evidence, it averages what you have and the estimate is still filling in.
                            </Trans>
                          </div>
                        ) : null}
                        {anchorSection && sections.length > 2 ? (
                          <div className="px-2 pt-2 text-[11px] text-osu-f1">
                            <Trans>
                              The estimate stays within one level of your {anchorSection.label} dan,
                              whichever way the other skillsets point.
                            </Trans>
                          </div>
                        ) : null}
                        {/* A pass that ran out of budget publishes what it has; say
                            so here, where the dan is read, not only on the card. */}
                        <PendingPlaysNote evidence={evidence} onOpen={() => setPendingOpen(true)} />
                        <AnimatePresence initial={false}>
                          {openedSection ? (
                            <motion.div
                              key={openedSection.id}
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.16, ease: "easeOut" }}
                              className="overflow-hidden"
                            >
                              <div className="pt-2">{renderClears(openedSection)}</div>
                            </motion.div>
                          ) : null}
                        </AnimatePresence>
                      </>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          </motion.div>
        </AnimatePresence>,
        document.body,
      ) : null}
      {detail ? (
        <MapDetailModal
          entry={detail.entry}
          status={detail.status}
          onClose={() => setDetail(null)}
          play={{
            beatmapId: detail.play.beatmapId,
            username: osuName,
            accuracy: detail.play.accuracy,
            pp: detail.play.pp,
            rateMod: rateModFor(detail.play.rate, detail.play.rateMod),
            playedAt: detail.play.playedAt,
            source: detail.play.source,
            mods: detail.play.mods ?? null,
            daOd: detail.play.daOd ?? null,
            playedOd: detail.play.playedOd ?? null,
            scoreId: detail.play.scoreId,
            userId,
            importId: detail.play.importId,
            sharePath: skillPlayShareLink(osuName, detail.play, `dan:${side}`),
            score: detail.play.score,
            skillRatings: detail.play.skillRatings,
            rating: detail.dan?.chartRating ?? 0,
            ratingLabel: t`chart dan`,
            ratingColor: color,
            // A play still analyzing has no dan marks yet: the card says so
            // where the rating would print, the same way an unrated skill
            // play does, and the rail stays empty until it is rated.
            ...(detail.dan
              ? { dan: detail.dan }
              : { ratingExcluded: true, ratingExclusionReason: "pending_calibration" as const }),
          }}
        />
      ) : null}
    </>
  );
}

type DetailDan = NonNullable<MapDetailPlayContext["dan"]>;

// The chart's dan and the level this clear credited are the rail's two marks,
// so the score screen reads them as dan rather than as a generic rating pair.
function clearDan(clear: LivePlayerDanEvidencePlay, side: "rc" | "ln"): DetailDan {
  return {
    chartRating: clear.chartDan,
    chartLabel: clear.chartDanLabel,
    creditedRating: clear.creditedDan,
    creditedLabel: clear.creditedDanLabel,
    courseCredit: clear.credential != null,
    accuracy: clear.clearAccuracy,
    family: side,
  };
}

const SPEED_MODS: Record<string, number> = { DT: 1.5, NC: 1.5, HT: 0.75, DC: 0.75 };

// A practice-chart run as a play row, for a credential the clears list does
// not carry. The score card shows the accuracy the player's client did.
function credentialPlay(credential: LivePlayerDanCourseEvidence, keyCount: number): LivePlayerSkillPlay {
  const rateMod = credential.mods.find((mod) => mod in SPEED_MODS) ?? null;
  // Only a solo id on a chart with a leaderboard resolves on osu!, the same
  // rule as the headline's course link.
  const status = credential.beatmapStatus;
  const linkable = credential.soloScoreId != null && !credential.companella
    && (status === "loved" || status === "ranked" || status === "approved" || status === "qualified");
  return {
    beatmapId: credential.beatmapId,
    beatmapsetId: credential.beatmapsetId,
    title: credential.title,
    artist: credential.artist,
    creator: null,
    version: credential.version,
    coverUrl: credential.beatmapsetId ? `https://assets.ppy.sh/beatmaps/${credential.beatmapsetId}/covers/list.jpg` : null,
    beatmapStatus: credential.beatmapStatus,
    keyCount,
    rating: credential.rawDan,
    overallRating: credential.rawDan,
    pp: null,
    accuracy: credential.displayedAccuracy ?? credential.accuracy,
    rate: credential.modRate ?? (rateMod ? SPEED_MODS[rateMod] : 1),
    mods: credential.mods,
    rateMod,
    playedAt: credential.playedAt,
    source: "tracked",
    scoreId: credential.scoreId,
    ...(credential.companella ? { importId: credential.companella.importId } : {}),
    score: {
      statistics: credential.statistics,
      maxCombo: credential.maxCombo,
      totalScore: credential.totalScore,
      rank: credential.rank,
      scoreUrl: linkable ? `https://osu.ppy.sh/scores/${credential.soloScoreId}` : null,
    },
  };
}

// The "still analyzing" line. Only the count is the link: it swaps the whole
// breakdown for the list of waiting plays (PendingPlaysView), the way a
// column opens its clears, but one level deeper. Older backends send the
// count alone, and then it stays a plain line.
function PendingPlaysNote({ evidence, onOpen }: { evidence: LivePlayerDanEvidence; onOpen: () => void }) {
  const { t } = useLingui();
  const pendingPlays = evidence.pendingPlays ?? 0;
  if (pendingPlays <= 0) return null;
  const count = evidence.pending && evidence.pending.length > 0
    ? (
      <button
        type="button"
        onClick={onOpen}
        title={t`See which plays are waiting`}
        className="cursor-pointer rounded-sm font-semibold text-osu-l2 transition-colors hover:text-white"
      >
        {t`${pendingPlays} plays`}
      </button>
    )
    : <span>{t`${pendingPlays} plays`}</span>;
  return (
    <div className="px-2 pt-2 text-[11px] text-osu-f1">
      <Trans>{count} still analyzing, so this estimate can still move.</Trans>
    </div>
  );
}

// The waiting plays, in the breakdown's place: a back link where the columns
// were, then one row per play with why it waits.
function PendingPlaysView({
  evidence,
  onBack,
  onOpen,
}: {
  evidence: LivePlayerDanEvidence;
  onBack: () => void;
  onOpen: (play: LivePlayerSkillPlay) => void;
}) {
  const { t } = useLingui();
  const pendingPlays = evidence.pendingPlays ?? 0;
  const pending = evidence.pending ?? [];
  return (
    <div>
      <div className="flex items-center gap-2 px-2 pb-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md py-1 pr-2 text-[11px] font-semibold text-osu-f1 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <Trans>Back</Trans>
        </button>
        <span className="text-[11px] text-osu-f1">
          <Trans>{pendingPlays} plays still analyzing, so this estimate can still move.</Trans>
        </span>
      </div>
      {pending.map((entry, index) => (
        <PendingRow
          key={`pending:${entry.play.beatmapId}:${entry.play.rate}:${entry.play.scoreId ?? index}`}
          entry={entry}
          position={index + 1}
          onOpen={() => onOpen(entry.play)}
          onPrefetch={() => prefetchLiveMapSearchEntry(entry.play.beatmapId)}
        />
      ))}
      {pending.length < pendingPlays ? (
        <div className="px-2 pt-1 text-[10px] text-osu-f1">{t`Showing the newest ${pending.length}.`}</div>
      ) : null}
    </div>
  );
}

// A play the rating has not reached yet, in the clear rows' grammar minus the
// dan column: the reason it waits sits where the credit would.
function PendingRow({
  entry,
  position,
  onOpen,
  onPrefetch,
}: {
  entry: LivePlayerDanPendingPlay;
  position: number;
  onOpen: () => void;
  onPrefetch: () => void;
}) {
  const { t } = useLingui();
  const locale = useLocale();
  const play = entry.play;
  const played = play.playedAt ? formatTimeAgo(play.playedAt, locale) : null;
  const reason = entry.reason === "revision"
    ? t`chart changed on osu!, waiting for a fresh check`
    : entry.reason === "rate_vibro"
      ? t`waiting for a vibro check`
      : t`waiting for the next rating pass`;
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className="group flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-osu-b4"
      title={`${play.artist} - ${play.title} [${play.version}]${played ? ` · ${played}` : ""} · ${reason} · ${t`view map details`}`}
    >
      <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-osu-f1">{position}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-semibold text-osu-l1 group-hover:text-white">
          <SongTitle beatmapsetId={play.beatmapsetId} title={play.title} />
          <span className="ml-1.5 text-[10px] font-normal text-osu-f1">[{play.version}]</span>
        </span>
        {/* A phone has no hover for the title tooltip and no room for a
            reason column, so the reason takes a second line under the chart. */}
        <span className="block truncate text-[10px] text-osu-f1 sm:hidden">{reason}</span>
      </span>
      <span className="flex shrink-0 items-center"><PlayModBadges play={play} size={0.75} /></span>
      <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-osu-l2">
        {play.accuracy != null ? formatAccuracy(play.accuracy) : ""}
      </span>
      <span className="hidden shrink-0 text-right text-[10px] text-osu-f1 sm:block">{reason}</span>
    </button>
  );
}

// What a row was credited: the exact number and the dan. A phone draws the dan
// as its ladder image, since the word beside the number leaves the title no
// room. Whole dans hides the number.
function CreditCell({ rawDan, label, color, keyCount, side, formatDan, struck = false }: {
  rawDan: number;
  label: string;
  color: string;
  keyCount: number;
  side: "rc" | "ln";
  formatDan: (label: string) => string;
  struck?: boolean;
}) {
  const wholeDans = useWholeDans();
  const image = getDanTierImageSrc(label, side === "ln" ? "ln" : undefined, keyCount);
  return (
    <span
      className={`flex shrink-0 items-center gap-1.5 sm:items-baseline sm:gap-2 ${struck ? "line-through" : ""}`}
      style={{ "--credit": color } as CSSProperties}
    >
      {wholeDans ? null : (
        <span className="w-[30px] text-right text-[11px] font-bold tabular-nums text-(--credit) sm:w-9 sm:text-[12px] sm:font-semibold sm:text-osu-l1">{formatDanValue(rawDan)}</span>
      )}
      {image ? (
        <span className="-my-1 flex w-[34px] sm:hidden">
          <img src={image} alt={formatDan(label)} className="h-[26px] w-auto max-w-none object-contain" />
        </span>
      ) : null}
      <span className={`text-right text-[11px] font-black text-(--credit) sm:block sm:w-20 ${image ? "hidden" : "block"}`}>{formatDan(label)}</span>
    </span>
  );
}

// The practice-chart credential, in the same row grammar as the clears under
// it: the skillset header already says "Verified clear", so the row only has to
// name the chart and show what it granted. Everything the old panel spelled out
// lives in the tooltip.
function CredentialRow({
  credential,
  color,
  keyCount,
  side,
  formatDan,
  onOpen,
  onPrefetch,
}: {
  credential: LivePlayerDanCourseEvidence;
  color: string;
  keyCount: number;
  side: "rc" | "ln";
  formatDan: (label: string) => string;
  onOpen: () => void;
  onPrefetch: () => void;
}) {
  const { t } = useLingui();
  const currency = credential.displayedAccuracy != null
    ? credential.currency === "v2" ? " (ScoreV2)" : " (stable)"
    : "";
  const passed = credential.accuracy + 1e-9 >= credential.bar;
  const level = formatDan(credential.level);
  const credited = formatDan(credential.label);
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className="group flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md sm:gap-2 px-2 py-1 text-left transition-colors hover:bg-osu-b4"
      title={`${credential.artist} - ${credential.title} [${credential.version}] · ${
        passed
          ? t`The ${formatDan(credential.level)} chart of this skillset ladder: clearing it sets the level outright, and a higher estimate is kept`
          : t`The ${level} chart of this skillset ladder: a run within one point of the bar sets ${credited}, and a higher estimate is kept`
      } · ${t`view map details`}`}
    >
      <span className="w-4 shrink-0 text-right text-[10px] leading-none" style={{ color }} aria-hidden>{passed ? "✓" : ""}</span>
      <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-osu-l1 group-hover:text-white">
        <SongTitle beatmapsetId={credential.beatmapsetId} title={credential.title} />
        <span className="ml-1.5 text-[10px] font-normal text-osu-f1">[{credential.version}]</span>
      </span>
      <span
        className={`${passed ? "w-[41px] sm:w-12" : ""} shrink-0 text-right text-[11px] tabular-nums text-osu-l2`}
        title={t`Accuracy this clear was judged on, against its ${formatAccuracy(credential.bar)} bar` + currency}
      >
        {formatAccuracy(credential.accuracy)}
        {/* A run under the bar says so on its face. */}
        {passed ? null : <span className="text-osu-f1">{` / ${Number((credential.bar * 100).toFixed(2))}%`}</span>}
      </span>
      {passed ? null : (
        <span className="shrink-0 text-right text-[10px] tabular-nums text-osu-f1">{level}</span>
      )}
      <CreditCell rawDan={credential.rawDan} label={credential.label} color={color} keyCount={keyCount} side={side} formatDan={formatDan} />
    </button>
  );
}

function ClearRow({
  clear,
  position,
  color,
  keyCount,
  side,
  formatDan,
  onOpen,
  onPrefetch,
}: {
  clear: LivePlayerDanEvidencePlay;
  position: number;
  color: string;
  keyCount: number;
  side: "rc" | "ln";
  formatDan: (label: string) => string;
  onOpen: () => void;
  // Warms the catalog entry ahead of the click, same as the skill plays list.
  onPrefetch: () => void;
}) {
  const { t } = useLingui();
  const locale = useLocale();
  const wholeDans = useWholeDans();
  const play = clear.play;
  // One line per clear, deliberately unlike the top-plays rows this modal used
  // to borrow: a breakdown row is read as a column of dan credits, so artist,
  // cover art and the played-at line move into the tooltip and only the
  // numbers that set the estimate keep their own column.
  const played = play.playedAt ? formatTimeAgo(play.playedAt, locale) : null;
  const reduced = clear.creditedDan < clear.chartDan;
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className={`group flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md sm:gap-2 px-2 py-1 text-left transition-colors hover:bg-osu-b4 ${
        clear.ignoredAsStray ? "opacity-45" : ""
      }`}
      title={`${play.artist} - ${play.title} [${play.version}]${played ? ` · ${played}` : ""}${
        clear.credential
          ? ` · ${t`The ${formatDan(clear.credential.level)} chart of this skillset ladder: the clear sets that level, whatever the estimator reads the file as`}`
          : reduced
            ? ` · ${t`Below the full-clear requirement: reduced credit, even if the dan label stays the same`}`
            : clear.creditedDanLabel !== clear.chartDanLabel
              ? ` · ${t`A ${formatDan(clear.chartDanLabel)} chart, credited as ${formatDan(clear.creditedDanLabel)} at this accuracy`}`
              : ""
      }${
        clear.ignoredAsStray
          ? ` · ${t`Not counted: this clear sits more than five levels under the best clears in this list, so it is left out of the average`}`
          : ""
      } · ${t`view map details`}`}
    >
      <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-osu-f1">{position}</span>
      <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-osu-l1 group-hover:text-white">
        <SongTitle beatmapsetId={play.beatmapsetId} title={play.title} />
        <span className="ml-1.5 text-[10px] font-normal text-osu-f1">[{play.version}]</span>
      </span>
      <span className="flex shrink-0 items-center"><PlayModBadges play={play} size={0.75} classicOnPhone={false} /></span>
      <span
        className="w-[41px] shrink-0 sm:w-12 text-right text-[11px] tabular-nums text-osu-l2"
        title={t`Accuracy this clear was judged on, in the ladder's own scoring`}
      >
        {formatAccuracy(clear.clearAccuracy)}
      </span>
      {/* On a phone the exact number takes the chart dan's room. */}
      {clear.creditedDanLabel !== clear.chartDanLabel ? (
        <span className={`shrink-0 text-right text-[10px] tabular-nums text-osu-f1 ${wholeDans ? "" : "max-sm:hidden"}`}>
          {formatDan(clear.chartDanLabel)}
        </span>
      ) : null}
      {/* An ignored clear keeps its row and its number, struck through: the
          player did clear it, it just does not set the level. */}
      {clear.ignoredAsStray ? (
        <span className="shrink-0 text-[10px] text-osu-f1">{t`not counted`}</span>
      ) : null}
      {!clear.ignoredAsStray && clear.averagingWeight != null && clear.averagingWeight < 1 ? (
        <span
          className="shrink-0 text-[10px] tabular-nums text-osu-f1"
          title={clear.averagingWeight === 0
            ? t`Outside this average's best-clear window`
            : t`Influence in this average; Dan credit is unchanged`}
        >
          {clear.averagingWeight === 0 ? t`outside average`
            : clear.averagingWeight < 0.01 ? t`<1% weight`
              : t`${Math.round(clear.averagingWeight * 100)}% weight`}
        </span>
      ) : null}
      <CreditCell rawDan={clear.creditedDan} label={clear.creditedDanLabel} color={color} keyCount={keyCount} side={side} formatDan={formatDan} struck={clear.ignoredAsStray} />
    </button>
  );
}
