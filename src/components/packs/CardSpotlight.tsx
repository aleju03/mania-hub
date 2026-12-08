import type { PackSpell } from "#/lib/pack-pending";
import { spellSeed } from "#/lib/pack-spell-art";
import { SpellFace } from "./SpellFace";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useSupporterSleeve } from "#/lib/use-supporter-pack-style";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Share2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "#/lib/auth-context";
import { formatDate } from "#/lib/format";
import { MasteryLine } from "./run/MasteryBadge";
import { useLocale } from "#/lib/locale-context";
import { useViewerTimeZone } from "#/lib/use-viewer-time-zone";
import { fetchLivePackCardGifts, fetchLivePackCardStats, isLiveBackendConfigured, packCollectorParam, type LivePackCardGifts } from "#/lib/live-backend";
import { MANIA_TIER_STYLES, type ManiaCardTier } from "#/lib/maniacard";
import { collectedCardTier, packCardKeyOf, type CollectedCard } from "#/lib/pack-collection";
import { ManiaCardRenderer } from "../player/maniacard3d/ManiaCardRenderer";
import { sleeveReach } from "../player/maniacard3d/cardSleeve";
import { cardHaloLook } from "../player/maniacard3d/cardHalo";
import { CountryFlag } from "../ui/CountryFlag";
import { renderCardSkeletonThumbnail, renderCardThumbnail } from "./cardSnapshot";
import { collectedCardRenderData } from "./cardThumbnailCache";
import { EditionSheen } from "./run/EditionSheen";
import { masteryLevel, type RunEdition } from "#/lib/pack-run";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";
import { rememberTeamName } from "../../lib/analytics-teams";
import { effectiveCardLook } from "../../lib/supporter-card-looks";
import { UsernameText, useShownNames } from "../ui/UsernameText";
import { scaledMediaQuery } from "#/lib/ui-scale-values";

export interface CardSpotlightTarget {
  card: CollectedCard;
  /* The grid tile's thumbnail at open time; the card flies up wearing it
     until the live 3D card (or a 600px re-render) takes over. */
  thumbnail: string | null;
  /* Where the clicked tile sat, so the card can lift out of the grid and
     land back in it on close. */
  rect: { top: number; left: number; width: number; height: number };
  /* Whose copy this is, for surfaces that show somebody else's cards. Left
     unset on the viewer's own collection, where it is the viewer. It decides
     what "in N collections" counts: a holding /admin/collections gave its own
     tier, badge or background art is a collectible of its own. */
  ownerUserId?: number | null;
  /* Who chose to put this card on the showcase wall, where the tiles carry no
     name of their own and finding this out is the point of opening one. */
  showcasedBy?: { userId: number; username: string; avatarUrl: string; countryCode: string | null } | null;
  /* The pack run finish on this copy (or the best one the viewer holds),
     drawn by the 3D card's overlay and the sheen over the still. */
  edition?: RunEdition | null;
  /* The still is a plain thumbnail of a burnt or frozen copy (the pack
     summary's, which lays the look on as a SpellFace): it gets the same
     overlay until the 3D card, which bakes the look in, takes over. */
  spellOverStill?: PackSpell | null;
}

/* The WebGL card fills the host's height divided by the renderer's 1.05
   breathing-room factor; oversizing the host by that factor makes the canvas
   card land exactly on the static image it replaces. */
const CANVAS_BREATHING_INSET = "-2.5%";

function isMobileViewport() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(scaledMediaQuery("(max-width: 640px)")).matches
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

function spotlightCardTier(card: CollectedCard): ManiaCardTier {
  return collectedCardTier(card);
}

/* The vivid rgb triplet of a tier's palette (from its badge halo), same
   extraction the collection filter chips use. */
function tierAccentRgb(tier: ManiaCardTier): string {
  const match = MANIA_TIER_STYLES[tier].badgeHalo.match(/([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  return match ? `${match[1]}, ${match[2]}, ${match[3]}` : "148, 163, 184";
}

export function CardSpotlight({
  target,
  onClose,
  onExitComplete,
}: {
  target: CardSpotlightTarget | null;
  onClose: () => void;
  /* Fires once the close flight has landed back in the grid slot, so the
     owner can reveal the source tile again without a duplicate frame. */
  onExitComplete?: () => void;
}) {
  const shown = useShownNames();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<ManiaCardRenderer | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const [hiResFallback, setHiResFallback] = useState<string | null>(null);
  const [ownerCount, setOwnerCount] = useState<number | null>(null);
  const [giftTally, setGiftTally] = useState<LivePackCardGifts | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const reducedMotion = prefersReducedMotion();
  const viewerId = useAuth().viewer?.id ?? null;
  const { t } = useLingui();
  const locale = useLocale();

  /* Community context: how many collections hold this card. Asked for by key,
     so a collector who holds a player's ordinary card and a granted one is
     told about the card in front of them rather than about the player. */
  const cardOwnerId = target?.ownerUserId ?? viewerId;
  // The holder's case, around the live card.
  const ownerSleeve = useSupporterSleeve(cardOwnerId);
  const ownerSleeveRef = useRef(ownerSleeve);
  ownerSleeveRef.current = ownerSleeve;
  useEffect(() => {
    rendererRef.current?.setSleeve(ownerSleeve);
  }, [ownerSleeve]);
  const showcasedBy = target?.showcasedBy ?? null;
  /* The day the holder got it, however they got it. Shown on every card: a
     pull with no date said only how it ranked, which is the less interesting
     half of where a card came from. */
  const gotAt = target ? (target.card.grantedAt || target.card.firstPulledAt || 0) : 0;
  const viewerTimeZone = useViewerTimeZone();
  // A team card has no community stats, gifts or share page.
  const spotlightCardKey = target && !target.card.team ? packCardKeyOf(target.card) : null;
  useEffect(() => {
    setOwnerCount(null);
    if (!spotlightCardKey || !isLiveBackendConfigured()) return;
    let cancelled = false;
    void fetchLivePackCardStats([spotlightCardKey])
      .then((stats) => {
        if (!cancelled) setOwnerCount(stats[0]?.owners ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [spotlightCardKey]);

  /* The gift log for whoever holds the card in front of the reader. A gifted
     copy that lands on a card its owner already held is folded into the copy
     count and leaves nothing on the holding, so the row cannot say it
     happened; this is the one place that can. Said of the holder rather than
     of the reader, since the same card is opened on other people's shelves. */
  useEffect(() => {
    setGiftTally(null);
    if (!spotlightCardKey || !cardOwnerId || !isLiveBackendConfigured()) return;
    let cancelled = false;
    void fetchLivePackCardGifts(cardOwnerId, spotlightCardKey)
      .then((summary) => {
        if (!cancelled && summary.copies > 0) setGiftTally(summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [spotlightCardKey, cardOwnerId]);

  useEffect(() => {
    setShareCopied(false);
  }, [target?.card.userId]);

  const shareCard = async (card: CollectedCard) => {
    /* Signed-in collectors share the pull itself (/pull/{owner}/{card}: their
       minted card, "pulled by them", with an OG embed). Local-only wallets
       have no server row to link, so those share the player's card page.
       Addressed by card key, so a collector holding a player's ordinary card,
       their GOAT and a granted one shares the card they are looking at rather
       than whichever of the three ranks highest. */
    const url = cardOwnerId
      ? `${window.location.origin}/pull/${cardOwnerId}/${packCardKeyOf(card)}`
      : `${window.location.origin}/player/${encodeURIComponent(card.username)}/maniacard`;
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 1600);
    } catch {
      // Clipboard can be unavailable (permissions, http); the native share
      // sheet is the fallback rather than the default so desktop gets the
      // predictable copy behavior.
      try {
        await navigator.share?.({ url, title: t`${shown(card.userId, card.username)} maniacard` });
      } catch {
        // The user closed the share sheet; nothing to do.
      }
    }
  };

  useEffect(() => {
    if (!target) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [target, onClose]);

  useBodyScrollLock(target != null);

  /* Where the card lands: centered, leaving room for the info block below,
     and for the holder's case around it: the card keeps its size in a case
     and the case takes the room it needs. */
  const layout = useMemo(() => {
    if (!target || typeof window === "undefined") return null;
    const reach = ownerSleeve ? sleeveReach(ownerSleeve) : { top: 0, bottom: 0, side: 0 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    /* Room under the card for the info block. On a narrow screen the
       provenance line wraps to two or three lines, so it needs more than the
       desktop single line. */
    const infoHeight = vw < 640 ? 154 : 118;
    const gap = 16;
    const margin = 16;
    const tall = 1 + reach.top + reach.bottom;
    const maxHeight = Math.min(470, (vh - infoHeight - gap - margin * 2) / tall);
    const width = Math.min((vw * 0.82) / (1 + (2 * reach.side * 7) / 5), (maxHeight * 5) / 7);
    const height = (width * 7) / 5;
    const left = (vw - width) / 2;
    const top = Math.max(margin, (vh - (height * tall + gap + infoHeight)) / 2) + reach.top * height;
    return { left, top, width, height, infoTop: top + height * (1 + reach.bottom) + gap };
  }, [target, ownerSleeve]);

  // A case arriving after the card mounted moves the card; the canvas follows.
  useEffect(() => {
    rendererRef.current?.resize();
  }, [layout]);

  /* Mount the live 3D card once the flight has mostly settled; the texture
     pipeline is heavy enough to stutter the spring if started right away.
     WebGL failure falls back to a 600px re-render of the front. */
  useEffect(() => {
    setCanvasReady(false);
    setHiResFallback(null);
    const card = target?.card;
    if (!card?.skills) return;
    let cancelled = false;
    const base = collectedCardRenderData(card, card.skills);
    const edition = target?.edition ?? null;
    const serial = card.serial && card.serial > 0 ? { number: card.serial, total: card.mintedTotal ?? null } : null;
    const data = base.status === "ready" ? { ...base, edition, serial } : base;
    const fallbackTo2d = () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
      void renderCardThumbnail(data, 600)
        .then((url) => {
          if (!cancelled) setHiResFallback(url);
        })
        .catch(() => {});
    };
    const timer = window.setTimeout(() => {
      const host = hostRef.current;
      if (!host || cancelled) return;
      try {
        rendererRef.current = new ManiaCardRenderer({
          host,
          data,
          mobile: isMobileViewport(),
          reducedMotion: prefersReducedMotion(),
          devicePixelRatio: window.devicePixelRatio || 1,
          // Keep the inspected card's foil alive between touches without
          // opting mobile into the more expensive desktop quality profile.
          continuousIdle: true,
          // Alone on screen, so it can afford antialiasing on phones.
          sharp: true,
          // Touch drag still tilts it, but the modal does not follow the gyro.
          gyro: false,
          sleeveGrows: true,
          lazyBack: true,
          onReady: () => {
            if (cancelled) return;
            setCanvasReady(true);
            // The canvas was sized while the card was still flying in; its
            // width is capped by the distance to the screen's edge, so a card
            // opened from the edge came out cropped. Measure it again here.
            rendererRef.current?.resize();
          },
          onError: () => {
            if (!cancelled) fallbackTo2d();
          },
        });
        rendererRef.current.setSleeve(ownerSleeveRef.current);
        rendererRef.current.setHalo(cardHaloLook(masteryLevel(card.copies + (card.recycledCopies ?? 0))));
        rendererRef.current.resize();
      } catch {
        if (!cancelled) fallbackTo2d();
      }
    }, 340);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      const renderer = rendererRef.current;
      rendererRef.current = null;
      if (!renderer) return;
      /* dispose() removes the canvas immediately, but the exit flight still
         shows this card for ~220ms; keep the live card visible on its way
         back to the grid, then release. */
      window.setTimeout(() => renderer.dispose({ deferGpuRelease: true }), 450);
    };
  }, [target?.card]);

  if (typeof document === "undefined") return null;

  const card = target?.card ?? null;
  const from =
    target && layout
      ? {
          x: target.rect.left - layout.left,
          y: target.rect.top - layout.top,
          scale: target.rect.width / layout.width,
        }
      : null;
  const tier = card ? spotlightCardTier(card) : null;
  const tierLabel = card?.tierLabel ?? (card?.tier ? MANIA_TIER_STYLES[card.tier].label : null);
  const baseImage =
    target?.thumbnail ?? (tier ? renderCardSkeletonThumbnail(tier, 600, effectiveCardLook(card?.motif, card?.team ? null : card?.supporterLook).motif, Boolean(card?.team)) : null);

  return createPortal(
    <AnimatePresence onExitComplete={onExitComplete}>
      {target && card && layout && from && (
        <div key={`spotlight-${card.userId}`} className="fixed inset-0 z-[120]">
          <motion.div
            className="absolute inset-0 bg-black/80"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          />
          <motion.button
            type="button"
            onClick={onClose}
            aria-label={t`Close`}
            className="absolute top-3 right-3 z-20 grid h-8 w-8 place-items-center rounded-full bg-black/50 text-white/80 transition-colors hover:bg-black/70 hover:text-white cursor-pointer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="h-4 w-4">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </motion.button>

          {/* The card, flying from its grid slot to center stage. Overflow
              stays visible so the tilted 3D card can poke past the box. */}
          <motion.div
            className="fixed z-10 origin-top-left"
            style={{ left: layout.left, top: layout.top, width: layout.width, height: layout.height }}
            initial={reducedMotion ? { opacity: 0 } : { x: from.x, y: from.y, scale: from.scale }}
            animate={
              reducedMotion
                ? { opacity: 1, transition: { duration: 0.15 } }
                : { x: 0, y: 0, scale: 1, transition: { type: "spring", stiffness: 300, damping: 28, mass: 0.8 } }
            }
            exit={
              reducedMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { x: from.x, y: from.y, scale: from.scale, transition: { duration: 0.22, ease: "easeInOut" } }
            }
          >
            {baseImage ? (
              <span
                className="relative block h-full w-full overflow-hidden rounded-[14px]"
                style={{ opacity: canvasReady ? 0 : 1, transition: "opacity 0.2s ease-out" }}
              >
                {(() => {
                  const still = (
                    <img
                      src={hiResFallback ?? baseImage}
                      alt={t`${shown(card.userId, card.username)} maniacard`}
                      className="h-full w-full rounded-[14px] object-cover shadow-[0_18px_48px_rgba(0,0,0,0.6)]"
                      draggable={false}
                    />
                  );
                  // the 2D fallback is rendered from the card's data, which bakes the look in already
                  return target?.spellOverStill && !hiResFallback ? (
                    <SpellFace spell={target.spellOverStill} seed={spellSeed(card.userId)}>{still}</SpellFace>
                  ) : still;
                })()}
                <EditionSheen edition={target?.edition} />
              </span>
            ) : (
              <div className="h-full w-full rounded-[14px] bg-osu-b4 shadow-[0_18px_48px_rgba(0,0,0,0.6)]" />
            )}
            <div
              ref={hostRef}
              className="absolute"
              style={{
                inset: CANVAS_BREATHING_INSET,
                opacity: canvasReady ? 1 : 0,
                pointerEvents: canvasReady ? "auto" : "none",
                transition: "opacity 0.2s ease-out",
                touchAction: "none",
              }}
              role="img"
              aria-label={canvasReady ? t`${shown(card.userId, card.username)} maniacard` : undefined}
            />
          </motion.div>

          {/* Player info under the card */}
          <motion.div
            className="fixed inset-x-0 z-10 flex justify-center px-4"
            style={{ top: layout.infoTop }}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: { delay: reducedMotion ? 0 : 0.12, duration: 0.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
          >
            <div className="flex flex-col items-center gap-1.5 text-center">
              <div className="flex items-center gap-2">
                {!card.team && <CountryFlag code={card.countryCode} size="sm" />}
                <UsernameText username={card.username} userId={card.userId} className="text-[15px] font-bold text-white" />
                {tierLabel && tier && (
                  <span
                    className="rounded-full border px-2 py-px text-[10px] font-bold uppercase tracking-wide"
                    style={{
                      color: `rgb(${tierAccentRgb(tier)})`,
                      borderColor: `rgba(${tierAccentRgb(tier)}, 0.4)`,
                      backgroundColor: `rgba(${tierAccentRgb(tier)}, 0.1)`,
                    }}
                  >
                    {tierLabel}
                  </span>
                )}
              </div>
              <div className="text-[12px] text-osu-f1 tabular-nums">
                {!card.team && (
                  <>
                    {Math.round(card.pp).toLocaleString("en-US")}pp
                    {card.globalRank > 0 && <> &middot; {t`#${card.globalRank.toLocaleString("en-US")} global`}</>}
                  </>
                )}
                {card.copies > 1 && (
                  <>
                    {card.team ? null : <>{" "}&middot; </>}
                    <Plural value={Number(card.copies)} one="x# copy" other="x# copies" />
                  </>
                )}
                {ownerCount !== null && ownerCount > 0 && (
                  <>
                    {" "}
                    {/* Number() keeps the catalog id positional so this shares
                        the pull page's already-translated entry. */}
                    &middot; <Plural value={Number(ownerCount)} one="in # collection" other="in # collections" />
                  </>
                )}
              </div>
              {/* How this holding came to be, in one line.
               *
               * A card the grant desk handed out was never pulled, and it is
               * minted a serial like any other, so left to the serial alone it
               * claimed its holder was the Nth person to pull something nobody
               * pulled. `grantedAt` is what tells the two apart.
               *
               * Said in the holder's name wherever there is one. Unattributed
               * it read as the viewer's own pull, which on a wall of other
               * people's cards is the wrong person every time. */}
              {gotAt > 0 || card.serial ? (
                <div className="mt-1 max-w-[min(30rem,88vw)] text-[12px] text-osu-f1">
                  {/* The avatar rides inline with the name rather than as a
                      flex sibling: on a narrow screen the sentence wraps to
                      two or three lines, and a sibling ends up floating at the
                      left edge, level with the middle of a block it no longer
                      looks attached to. */}
                  <span>
                    {showcasedBy ? (
                      <img
                        src={showcasedBy.avatarUrl}
                        alt=""
                        width={18}
                        height={18}
                        loading="lazy"
                        className="mr-1.5 inline-block h-[18px] w-[18px] rounded-full object-cover align-[-4px]"
                        draggable={false}
                      />
                    ) : null}
                    {/* "Obtained" rather than "was given": how a card that
                        never came out of a pack came to be somebody's is not
                        the card's business to announce. The exception is the
                        one grant with a person behind it: a gift from another
                        collector names them, because that is the whole of what
                        happened and both sides want it on the card. */}
                    {(() => {
                      const nameLink = showcasedBy ? (
                        <Link
                          to="/packs/collections"
                          search={{ collector: packCollectorParam(showcasedBy) }}
                          preload="intent"
                          className="font-semibold text-white transition-colors hover:text-osu-pink-light"
                        >
                          <UsernameText username={showcasedBy.username} userId={showcasedBy.userId} />
                        </Link>
                      ) : null;
                      const dateText = gotAt > 0 ? formatDate(new Date(gotAt).toISOString(), viewerTimeZone, locale) : null;
                      const giftedBy = card.giftedBy ?? null;
                      if (giftedBy) {
                        const giverLink = (
                          <Link
                            to="/packs/collections"
                            search={{ collector: packCollectorParam(giftedBy) }}
                            preload="intent"
                            className="font-semibold text-white transition-colors hover:text-osu-pink-light"
                          >
                            <UsernameText username={giftedBy.username} userId={giftedBy.userId} />
                          </Link>
                        );
                        if (nameLink) {
                          return dateText ? (
                            <Trans>{nameLink} was gifted this card on {dateText} by {giverLink}</Trans>
                          ) : (
                            <Trans>{nameLink} was gifted this card by {giverLink}</Trans>
                          );
                        }
                        return dateText ? (
                          <Trans>Gifted on {dateText} by {giverLink}</Trans>
                        ) : (
                          <Trans>Gifted by {giverLink}</Trans>
                        );
                      }
                      if (card.grantedAt) {
                        if (nameLink) {
                          return dateText ? (
                            <Trans>{nameLink} obtained this card on {dateText}</Trans>
                          ) : (
                            <Trans>{nameLink} obtained this card</Trans>
                          );
                        }
                        return dateText ? <Trans>Obtained on {dateText}</Trans> : <Trans>Obtained</Trans>;
                      }
                      if (nameLink) {
                        return dateText ? (
                          <Trans>{nameLink} pulled this on {dateText}</Trans>
                        ) : (
                          <Trans>{nameLink} pulled this</Trans>
                        );
                      }
                      return dateText ? <Trans>Pulled on {dateText}</Trans> : <Trans>Pulled</Trans>;
                    })()}
                    {/* The copy's number, whoever pulled it and however it
                        got here: every copy has one, so it says nothing a
                        grant or a gift would make untrue. */}
                    {card.serial ? (
                      <span className={`tabular-nums ${card.serial === 1 ? "font-bold text-amber-300" : ""}`}>
                        {(() => {
                          const serialText = card.serial.toLocaleString("en-US");
                          // Skip the total when it just repeats the number ("#61 of 61").
                          if (card.mintedTotal && card.mintedTotal !== card.serial) {
                            const totalText = card.mintedTotal.toLocaleString("en-US");
                            return <Trans>, copy #{serialText} of {totalText}</Trans>;
                          }
                          return <Trans>, copy #{serialText}</Trans>;
                        })()}
                      </span>
                    ) : null}
                    {/* A copy that came from someone else still says who
                        pulled it. Its own line: the one above is about how
                        this holder got the card. */}
                    {card.serialFrom?.pulled ? (() => {
                      const from = card.serialFrom;
                      const pullerLink = (
                        <Link
                          to="/packs/collections"
                          search={{ collector: packCollectorParam(from) }}
                          preload="intent"
                          className="font-semibold text-white transition-colors hover:text-osu-pink-light"
                        >
                          <UsernameText username={from.username} userId={from.userId} />
                        </Link>
                      );
                      const pulledText = from.pulledAt > 0 ? formatDate(new Date(from.pulledAt).toISOString(), viewerTimeZone, locale) : null;
                      return (
                        <span className="mt-0.5 block">
                          {pulledText ? <Trans>Pulled by {pullerLink} on {pulledText}</Trans> : <Trans>Pulled by {pullerLink}</Trans>}
                        </span>
                      );
                    })() : null}
                  </span>
                </div>
              ) : null}
              {/* Mastery, for anyone looking: the copies a collector has
                  been through are part of what a card on their shelf says. */}
              <MasteryLine copies={card.copies + (card.recycledCopies ?? 0)} own={!showcasedBy && target?.ownerUserId == null} />
              {/* The gifts the holding itself cannot account for. One line
                  however many there were: a card given ten times is a tally,
                  not ten receipts. Said as history rather than as a count of
                  what is held, because a gifted copy can be recycled like any
                  other and the giving still happened. Skipped when the line
                  above already named that one gift, so it is said once. */}
              {giftTally && !(giftTally.copies === 1 && card.giftedBy?.userId === giftTally.senders[0]?.userId) ? (
                <div className="max-w-[min(30rem,88vw)] text-[12px] text-osu-f1">
                  {(() => {
                    const names = giftTally.senders.map((sender) => sender.username);
                    const shown = names.slice(0, 2);
                    const rest = names.length - shown.length;
                    const sendersText = new Intl.ListFormat(locale, { style: "short", type: "conjunction" }).format(
                      rest > 0 ? [...shown, rest === 1 ? t`1 other` : t`${rest} others`] : shown,
                    );
                    if (giftTally.copies === 1) return <Trans>Received as a gift from {sendersText}</Trans>;
                    const timesText = giftTally.copies.toLocaleString("en-US");
                    return <Trans>Received as a gift {timesText} times, from {sendersText}</Trans>;
                  })()}
                </div>
              ) : null}
              {card.team ? (
                <div className="mt-1.5 flex items-center gap-2">
                  <Link
                    to="/team/$teamId"
                    params={{ teamId: String(card.team.teamId) }}
                    onClick={() => card.team && rememberTeamName(card.team.teamId, card.team.name)}
                    className="rounded-full bg-osu-pink px-4 py-1.5 text-[12px] font-bold text-white transition hover:brightness-110"
                  >
                    <Trans>View team</Trans>
                  </Link>
                </div>
              ) : (
              <div className="mt-1.5 flex items-center gap-2">
                <Link
                  to="/player/$username"
                  params={{ username: card.username }}
                  className="rounded-full bg-osu-pink px-4 py-1.5 text-[12px] font-bold text-white transition hover:brightness-110"
                >
                  <Trans>View profile</Trans>
                </Link>
                <button
                  type="button"
                  onClick={() => void shareCard(card)}
                  className="flex items-center gap-1.5 rounded-full bg-osu-b3/80 px-4 py-1.5 text-[12px] font-bold text-white transition hover:bg-osu-b3 cursor-pointer"
                  aria-label={t`Share ${shown(card.userId, card.username)}'s maniacard`}
                >
                  {shareCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <Trans>Copied</Trans>
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <Trans>Share</Trans>
                    </>
                  )}
                </button>
              </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
