import { ImageResponse } from "../../lib/og-image-response";
import { getDanTierImageSrc } from "../../lib/dan-images";
import { createFileRoute } from "@tanstack/react-router";
import { createElement as h } from "react";
import type { ReactNode } from "react";
import {
  clamp,
  formatOgAcc,
  formatOgInt,
  getFont,
  getNoteSpriteDataUrl,
  imageResponse,
  isOgFallbackError,
  loadOgFonts,
  loadOgArt,
  ogLookSources,
  MAX_CONCURRENT_OG_RENDERS,
  ogFontList,
  OgFallbackError,
  ogRenderGate,
  pngResponse,
  scheduleDetached,
} from "../../lib/og-render";
import {
  getCachedUser,
  getRankings,
  getScore,
} from "../../lib/osu";
import { fetchLivePlayerSummaryDirect, fetchPublicCompanellaImport, getServerLiveBackendUrl } from "../../lib/live-backend";
import { drawnPlayerName, refreshShownNames } from "../../lib/shown-names-server";
import { bridgeAuthHeaders } from "../../lib/live-backend-tokens";
import { parsePackCardKey } from "../../lib/pack-collection";
import { getCountryName, isGlobalScope, isSupportedCountryCode, isSupportedCountryScope } from "../../lib/country";
import { getAssetOrigin } from "../../lib/origin";
import { OVERJOY_RUN_OG_LAYOUT, renderOverjoyRunOg } from "../../lib/og-overjoy-run";
import { drawPlayBanner, fetchPlayBannerSources, type PlayBannerStats } from "../../lib/play-banner";
import { drawPlayCard, fetchPlayCardSources, playCardGradeFile, readPlayCard, type PlayCardData } from "../../lib/play-card";
import { drawProfileCard, fetchProfileCardSources, readProfileCard, type ProfileCardData } from "../../lib/profile-card";
import { liveBridgeToken } from "../../lib/live-backend-tokens";
import { readBannerLook, type OgSupporterLook } from "../../lib/og-supporter-look";
import { drawTopBoard, fetchTopBoardCovers, readTopBoard, type TopBoardData } from "../../lib/top-board";
import { drawRankingsBoard, fetchRankingsBoardAvatars, fetchRankingsBoardFlags, readRankingsBoard, type RankingsBoardRow } from "../../lib/rankings-board";
import {
  getDisplayedAccuracy,
  getDisplayedRank,
  getDisplayedTotalScore,
  getManiaJudgementCounts,
  getModDisplayList,
  withModRate,
} from "../../lib/score";
import { loadRenderModBadges, renderModBadge, type ModBadgeInput } from "../../lib/og-mod-badge";
import { readCurrentAuth } from "../../lib/auth-server";
import { getCachedOgImage, putOgImage } from "../../lib/r2-cache";
import { countryTopPlaysTitle, OG_IMAGE_VERSION } from "../../lib/seo";
import { describeUploadedReplayById, type UploadedReplayDescription } from "../../lib/uploaded-replay-describe";
import { normalizeUploadedReplayId } from "../../lib/uploaded-replay-store";
import { computeManiaSkills, getManiaCardTier, MANIA_TIER_STYLES } from "../../lib/maniacard";
import { honoraryAvatarUrl } from "../../lib/honorary-players";
import type { ManiaCardTier } from "../../lib/maniacard";
import { parseCardMotif } from "../../lib/card-motif";
import { supporterFoilStillDataUrl } from "../../lib/supporter-foil-stills";
import { effectiveCardLook, parseSupporterLook, supporterLookSignature, type EffectiveCardLook } from "../../lib/supporter-card-looks";
import { getCosmicTierPalette } from "../../lib/maniacard-cosmic";
import {
  cardMotifDataUrl,
  cosmicBackgroundDataUrl,
  cosmicLaurelDataUrl,
  maniaTierCardElement,
  starDataUrl,
  triangleOverlayDataUrl,
  MANIA_GLYPH_D,
  MANIACARD_FOOTER_H,
  MANIACARD_H,
  MANIACARD_W,
  type ManiaTierCardArt,
} from "../../lib/maniacard-art";
import type { OsuCovers, OsuScore, OsuUser, SnipeEvent } from "../../lib/types";

const WIDTH = 1200;
const HEIGHT = 630;
const MAX_TITLE_LEN = 38;

// Every OG URL carries v=OG_IMAGE_VERSION, so layout changes always mint new
// URLs; a long shared-cache TTL is safe and keeps daily edge re-misses (a full
// incompressible PNG from origin each time) from recurring per URL.
const OG_CACHE_HEADER = "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800";

// Rasterizing an OG card (Satori + resvg) is the most CPU-heavy work on the
// frontend server, multiple seconds per image. The CDN caches each URL for a day,
// but every miss/revalidation re-renders from scratch. We back that with an R2
// cache keyed by the card identity and server-owned OG version so a miss becomes
// a fast object read. Request query params must not expand R2 key cardinality
// (the maniacard pp stamp only reaches a key when it matches the player's pp).

function ogImageResponse(buffer: Buffer): Response {
  return pngResponse(buffer, OG_CACHE_HEADER);
}

/* A render that must not be stored in R2 (or kept long by a CDN) sets this
   header; renderAndStoreOg strips it and serves the image uncached. */
const OG_NO_STORE_HEADER = "x-og-no-store";

function scheduleOgStore(cacheKey: string, buffer: Buffer, ttlMs?: number): void {
  scheduleDetached(putOgImage(cacheKey, buffer, ttlMs));
}

const inFlightOgRenders = new Map<string, Promise<Response>>();

function defaultOgCacheKey(): string {
  return `default:v${OG_IMAGE_VERSION}`;
}

/* The R2 key for the player and maniacard cards is the username, so the shape
   of what may become a key has to be the shape of a real osu! username
   (letters, digits, spaces, `_`, `-`, `[`, `]`, and up to 15 of them) or a bare
   user id. Anything else is refused before the osu! lookup and before any
   render: it could never have resolved to a player anyway, and rejecting it
   here is what stops junk from costing a request an osu! call apiece. Returns
   the lowercased key, or null for a name no osu! account can have. */
const OSU_USERNAME_RE = /^[A-Za-z0-9_[\] -]{1,15}$/;

export function ogUsernameKey(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || !OSU_USERNAME_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

async function renderAndStoreOg(cacheKey: string, render: () => Promise<Response>, ttlMs?: number): Promise<Response> {
  const inFlight = inFlightOgRenders.get(cacheKey);
  // Every joiner needs its own Response: a body can only be read once.
  if (inFlight) return (await inFlight).clone();

  const attempt = ogRenderGate.run(async () => {
    const response = await render();
    if (!response.ok) return response;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (response.headers.has(OG_NO_STORE_HEADER)) return pngResponse(buffer, "public, max-age=300");
    scheduleOgStore(cacheKey, buffer, ttlMs);
    return ogImageResponse(buffer);
  }).finally(() => {
    inFlightOgRenders.delete(cacheKey);
  });
  inFlightOgRenders.set(cacheKey, attempt);
  return (await attempt).clone();
}

async function serveOg(
  request: Request,
  cacheKey: string,
  render: () => Promise<Response>,
  options: { ttlMs?: number } = {},
): Promise<Response> {
  const cached = await getCachedOgImage(cacheKey, options.ttlMs);
  if (cached) return ogImageResponse(cached);

  const defaultKey = defaultOgCacheKey();
  if (cacheKey !== defaultKey && ogRenderGate.activeCount >= MAX_CONCURRENT_OG_RENDERS && !inFlightOgRenders.has(cacheKey)) {
    const fallback = await getCachedOgImage(defaultKey);
    if (fallback) return ogImageResponse(fallback);
    // Nothing cached to hand back yet (first request after a version bump).
    // The default card single-flights and waits for a render slot. The gate in
    // renderAndStoreOg keeps this cold-cache path inside the same hard cap.
    return renderAndStoreOg(defaultKey, () => renderDefaultBrandOg(request));
  }

  return renderAndStoreOg(cacheKey, render, options.ttlMs);
}

/* The `tier` query param, honoured only for dev users. Anyone else gets the
   card's own minted rarity, so a shared OG URL always tells the truth. */
async function readDevTierOverride(url: URL): Promise<ManiaCardTier | null> {
  const raw = url.searchParams.get("tier");
  if (!raw || !(raw in MANIA_TIER_STYLES)) return null;
  try {
    const auth = await readCurrentAuth();
    return auth.canUseDevFeatures ? (raw as ManiaCardTier) : null;
  } catch {
    return null;
  }
}

// Mirrors src/components/ui/GradeImg.tsx so the OG and the in-app pages
// show identical grade artwork. Returns an absolute URL because Satori
// fetches assets via fetch() and won't resolve relative paths.
const GRADE_FILE: Record<string, string> = {
  XH: "GradeSmall-SS-Silver",
  X: "GradeSmall-SS",
  SH: "GradeSmall-S-Silver",
  S: "GradeSmall-S",
  A: "GradeSmall-A",
  B: "GradeSmall-B",
  C: "GradeSmall-C",
  D: "GradeSmall-D",
  SS: "GradeSmall-SS",
  SSH: "GradeSmall-SS-Silver",
  F: "GradeSmall-F",
};

function gradeImgUrl(request: Request, rank: string): string {
  const file = GRADE_FILE[rank] ?? `GradeSmall-${rank}`;
  return new URL(`/images/badges/score-ranks-v2019/${file}.svg`, getAssetOrigin(request)).toString();
}

// Judgement palette mirrors styles.css osu-* tokens. Used for the
// MAX/300/200/100/50/Miss chips on the replay OG.
const JUDGEMENT_COLORS: Record<string, string> = {
  MAX: "#ffcc22",
  "300": "#66ccff",
  "200": "#b3d944",
  "100": "#88b300",
  "50": "#ff8e5d",
  Miss: "#ed7887",
};

function pickBeatmapsetCover(score: OsuScore): string | null {
  const covers = score.beatmapset?.covers;
  if (!covers) return null;
  return covers["cover@2x"] || covers.cover || covers["card@2x"] || covers.card || null;
}

function scoreAwardsRankedPp(score: OsuScore): boolean {
  if (score.pp == null || !Number.isFinite(score.pp)) return false;
  if (score.ranked === false) return false;

  const status = score.beatmapset?.status?.toLowerCase();
  return !status || status === "ranked" || status === "approved";
}

// Higher-res raster flags than osu!'s 70×47 PNG. flagcdn.com serves
// width-keyed PNGs (`w640/<lower>.png`) so our polaroid card stays
// crisp at 320px+ render sizes instead of getting blurry.
function flagImageUrl(country: string): string {
  return `https://flagcdn.com/w640/${country.toLowerCase()}.png`;
}

/* Maps: full-bleed mosaic of beatmapset covers pulled from the country's
   favourites pool. The pool is country-seeded so the same OG renders
   stable across requests until the underlying data rebuilds. If we
   have no maps data for the country, fall through to the country
   scoreboard layout.

   The mosaic needs ~18 cover URLs and a pool count, nothing else, and
   both sources below are plain DB reads. The OG route must never
   trigger osu! API work: a cold favourites rebuild is 50 users of
   rate-limited calls, which used to stall this endpoint for minutes. */
const MAPS_MOSAIC_COLS = 6;
const MAPS_MOSAIC_ROWS = 3;
const MAPS_MOSAIC_COUNT = MAPS_MOSAIC_COLS * MAPS_MOSAIC_ROWS;

// Deterministic small-state PRNG. Seeded by country code so mosaics are
// stable per-country until the source data rebuilds.
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

type MapsOgPool = { covers: string[]; poolSize: number };

const MAPS_OG_LIVE_FETCH_TIMEOUT_MS = 8_000;

// Primary source: the server's stored maps snapshot. One paged read of
// a maps tab gives covers + total; the backend keeps these fresh on its own
// refresh schedule for every tracked country. The maps OG reads favourites;
// the farm helper OG reads farmed.
async function fetchMapsOgPoolFromLiveBackend(
  country: string,
  tab: "favourites" | "farmed" = "favourites",
): Promise<MapsOgPool | null> {
  const base = getServerLiveBackendUrl();
  if (!base) return null;
  const query = new URLSearchParams({
    country,
    tab,
    pageSize: String(MAPS_MOSAIC_COUNT * 2),
    // Read-only: don't activate/warm a country just because its OG rendered.
    observe: "1",
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MAPS_OG_LIVE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/snapshots/maps-page?${query.toString()}`, {
      headers: bridgeAuthHeaders(),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const snapshot = (await response.json()) as {
      value: { total: number; items: Array<{ covers?: OsuCovers }> } | null;
    };
    const items = snapshot.value?.items ?? [];
    const covers = items
      .map((item) => (item.covers ? pickCover(item.covers) : null))
      .filter((cover): cover is string => !!cover);
    if (covers.length === 0) return null;
    return { covers, poolSize: snapshot.value?.total ?? covers.length };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function renderMapsOg(request: Request, country: string): Promise<Response> {
  const pool = await fetchMapsOgPoolFromLiveBackend(country);
  if (!pool) {
    // No maps data for this country: fall through to the scoreboard layout
    // without storing that fallback under the maps-specific R2 key.
    throw new OgFallbackError(`no maps data for ${country}`);
  }

  const rng = mulberry32(hashString(country));
  const picked = shuffle(pool.covers, rng).slice(0, MAPS_MOSAIC_COUNT);
  // If the pool is smaller than the grid, repeat (still shuffled) so we
  // always fill the canvas instead of leaving blank cells.
  while (picked.length < MAPS_MOSAIC_COUNT && pool.covers.length > 0) {
    picked.push(...shuffle(pool.covers, rng).slice(0, MAPS_MOSAIC_COUNT - picked.length));
  }

  const [regularFont, heavyFont] = await loadOgFonts(request);

  const countryName = getCountryName(country) || country;
  const flagUrl = `https://osu.ppy.sh/images/flags/${country}.png`;
  // "Costa Rica's mania maps" read as maps *made* by Costa Ricans; the page is
  // about what the country plays.
  const title = `Maps played in ${countryName}`;
  // Long country names would otherwise wrap the title onto a second line.
  const titleFontSize = title.length > 30 ? 44 : 54;

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          overflow: "hidden",
          background: "#0b070a",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Mosaic grid: explicit pixel dims so Satori's flex impl
        // doesn't collapse the rows/cells.
        h(
          "div",
          {
            key: "grid",
            style: {
              position: "absolute",
              inset: "0",
              display: "flex",
              flexDirection: "column",
              width: `${WIDTH}px`,
              height: `${HEIGHT}px`,
            },
          },
          Array.from({ length: MAPS_MOSAIC_ROWS }, (_, r) =>
            h(
              "div",
              {
                key: `row-${r}`,
                style: {
                  display: "flex",
                  flexDirection: "row",
                  width: `${WIDTH}px`,
                  height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
                },
              },
              Array.from({ length: MAPS_MOSAIC_COLS }, (_, c) => {
                const cover = picked[r * MAPS_MOSAIC_COLS + c] ?? null;
                return h(
                  "div",
                  {
                    key: `cell-${r}-${c}`,
                    style: {
                      display: "flex",
                      width: `${WIDTH / MAPS_MOSAIC_COLS}px`,
                      height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
                      overflow: "hidden",
                      background: "#1a1317",
                    },
                  },
                  cover
                    ? h("img", {
                        src: cover,
                        style: {
                          width: `${WIDTH / MAPS_MOSAIC_COLS}px`,
                          height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
                          objectFit: "cover",
                        },
                      })
                    : null,
                );
              }),
            ),
          ),
        ),

        // Bottom gradient overlay carrying the title, flag, and brand.
        h(
          "div",
          {
            key: "overlay",
            style: {
              position: "absolute",
              left: "0",
              right: "0",
              bottom: "0",
              display: "flex",
              flexDirection: "column",
              padding: "120px 60px 40px",
              background:
                "linear-gradient(180deg, rgba(11,7,10,0) 0%, rgba(11,7,10,0.65) 50%, rgba(11,7,10,0.95) 100%)",
            },
          },
          [
            h(
              "div",
              {
                key: "title-row",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: "18px",
                },
              },
              [
                h("img", {
                  key: "flag",
                  src: flagUrl,
                  style: {
                    width: "56px",
                    height: "38px",
                    borderRadius: "4px",
                    objectFit: "cover",
                    border: "1px solid rgba(255,255,255,0.15)",
                  },
                }),
                h(
                  "div",
                  {
                    key: "title",
                    style: {
                      fontSize: `${titleFontSize}px`,
                      fontWeight: 900,
                      lineHeight: "1.0",
                    },
                  },
                  title,
                ),
              ],
            ),
            h(
              "div",
              {
                key: "sub",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: "12px",
                  marginTop: "10px",
                  fontSize: "20px",
                  color: "#c7b8c1",
                },
              },
              [
                h(
                  "div",
                  { key: "pool" },
                  `${pool.poolSize} community-picked mania maps`,
                ),
                h("div", { key: "dot", style: { color: "#5a4a52" } }, "/"),
                h(
                  "div",
                  { key: "brand", style: { color: "#7a6b74", letterSpacing: "0.06em" } },
                  "Mania Tracker",
                ),
              ],
            ),
          ],
        ),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

function pickCover(covers: OsuCovers): string | null {
  return covers["cover@2x"] || covers.cover || covers["card@2x"] || covers.card || null;
}

/* Judgement breakdown, laid out like the osu! result screen: one column
   per bucket, count on top of a colored label. The thin bar above turns
   the same numbers into a shape readable at thumbnail size (wide yellow
   = clean play, red sliver = the miss that ended the run). Skipped when
   total = 0 (e.g. unsupported score statistics). */
function judgementStrip(judgements: Array<{ label: string; value: number }>) {
  const total = judgements.reduce((s, j) => s + j.value, 0);
  if (total === 0) return null;
  const visible = judgements.filter((j) => j.value > 0);

  return h(
    "div",
    {
      key: "judgements",
      style: {
        display: "flex",
        flexDirection: "column",
        marginTop: "26px",
      },
    },
    [
      h(
        "div",
        {
          key: "bar",
          style: {
            display: "flex",
            flexDirection: "row",
            width: "100%",
            height: "10px",
            borderRadius: "5px",
            overflow: "hidden",
            background: "rgba(0,0,0,0.45)",
          },
        },
        visible.map((j, i) =>
          h("div", {
            key: `seg-${j.label}`,
            style: {
              display: "flex",
              flexGrow: j.value,
              flexShrink: 0,
              flexBasis: "0",
              background: JUDGEMENT_COLORS[j.label] ?? "#c7b8c1",
              // Keep a hairline gap between segments so colors don't bleed
              // into each other when adjacent values differ wildly.
              marginLeft: i === 0 ? "0" : "2px",
            },
          }),
        ),
      ),
      h(
        "div",
        {
          key: "cells",
          style: {
            display: "flex",
            flexDirection: "row",
            justifyContent: "space-between",
            marginTop: "16px",
          },
        },
        judgements.map((j) =>
          h(
            "div",
            {
              key: `cell-${j.label}`,
              style: {
                display: "flex",
                flexDirection: "column",
              },
            },
            [
              h(
                "div",
                {
                  key: "v",
                  style: {
                    fontSize: "34px",
                    fontWeight: 900,
                    lineHeight: "1.0",
                    // Empty buckets stay grey so a clean play reads clean:
                    // only the judgements that happened carry color.
                    color: j.value === 0 ? "#6b5a63" : (JUDGEMENT_COLORS[j.label] ?? "#ffffff"),
                  },
                },
                formatOgInt(j.value),
              ),
              h(
                "div",
                {
                  key: "l",
                  style: {
                    marginTop: "6px",
                    fontSize: "15px",
                    letterSpacing: "0.14em",
                    color: "#9d8d97",
                  },
                },
                j.label.toUpperCase(),
              ),
            ],
          ),
        ),
      ),
    ],
  );
}

// Big number over a small caps label: the unit the score-screen stat row
// and the judgement columns are both built from.
function ogStatCell(
  key: string,
  label: string,
  value: string,
  options: { color?: string; size?: number } = {},
) {
  return h(
    "div",
    { key, style: { display: "flex", flexDirection: "column" } },
    [
      h(
        "div",
        {
          key: "v",
          style: {
            fontSize: `${options.size ?? 46}px`,
            fontWeight: 900,
            lineHeight: "1.0",
            color: options.color ?? "#ffffff",
          },
        },
        value,
      ),
      h(
        "div",
        {
          key: "l",
          style: {
            marginTop: "8px",
            fontSize: "15px",
            letterSpacing: "0.14em",
            color: "#9d8d97",
          },
        },
        label,
      ),
    ],
  );
}

// One entry of the replay card's map metadata line. Returns null for empty
// values so the caller can drop it along with its separator.
function metaPart(key: string, text: string): ReactNode {
  if (!text) return null;
  return h("div", { key }, text);
}

function formatOgScoreDate(score: OsuScore): string {
  const raw = score.ended_at || score.created_at;
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    .toUpperCase();
}

interface ReplayOgCardData {
  cover: string | null;
  title: string;
  artist: string;
  version: string;
  keyCount: number | null;
  stars: number | null;
  mapper: string;
  playerName: string;
  avatarUrl: string;
  avatarUserId?: number;
  countryCode: string;
  mods: ModBadgeInput[];
  rank: string;
  accuracy: number;
  totalScore: number | null;
  maxCombo: number | null;
  pp: number | null;
  playDate: string;
  judgements: Array<{ label: string; value: number }>;
}

function scoreReplayOgData(score: OsuScore): ReplayOgCardData {
  return {
    cover: pickBeatmapsetCover(score),
    title: score.beatmapset?.title ?? "Unknown beatmap",
    artist: score.beatmapset?.artist ?? "",
    version: score.beatmap?.version ?? "",
    keyCount: score.beatmap?.cs ? Math.round(score.beatmap.cs) : null,
    stars: Number.isFinite(score.beatmap?.difficulty_rating) ? score.beatmap.difficulty_rating : null,
    mapper: score.beatmapset?.creator ?? "",
    playerName: score.user ? drawnPlayerName(score.user.id, score.user.username) : "Unknown player",
    avatarUrl: score.user?.avatar_url ?? "",
    avatarUserId: score.user?.id,
    countryCode: score.user?.country_code ?? "",
    mods: getModDisplayList(score.mods),
    rank: getDisplayedRank(score),
    // Stable plays are judged on the 300-weighted scale, but osu! reports the
    // 305-weighted (rainbow-MAX) accuracy for them too, so read the same
    // normalized value the replay page shows instead of the raw field.
    accuracy: getDisplayedAccuracy(score),
    totalScore: getDisplayedTotalScore(score),
    maxCombo: score.max_combo ?? score.beatmap?.max_combo ?? null,
    pp: scoreAwardsRankedPp(score) ? score.pp : null,
    playDate: formatOgScoreDate(score),
    judgements: getManiaJudgementCounts(score.statistics),
  };
}

function uploadedReplayOgData(description: UploadedReplayDescription): ReplayOgCardData {
  const beatmap = description.beatmap;
  return {
    cover: beatmap?.beatmapsetId
      ? `https://assets.ppy.sh/beatmaps/${beatmap.beatmapsetId}/covers/cover@2x.jpg`
      : null,
    title: beatmap?.title || "Unknown beatmap",
    artist: beatmap?.artist ?? "",
    version: beatmap?.version ?? "",
    keyCount: description.keyCount > 0 ? description.keyCount : null,
    stars: beatmap?.starRating ?? null,
    mapper: beatmap?.creator ?? "",
    playerName: description.playerName || "Unknown player",
    // An .osr names the player but carries no user id or avatar. The guest
    // portrait keeps the result-card layout intact without turning an OG view
    // into a second username lookup against osu!.
    avatarUrl: "https://osu.ppy.sh/images/layout/avatar-guest@2x.png",
    countryCode: "",
    mods: withModRate(description.mods, description.modRate),
    rank: description.grade,
    accuracy: description.accuracy,
    totalScore: description.totalScore,
    maxCombo: description.maxCombo,
    pp: null,
    playDate: "",
    judgements: [
      { label: "MAX", value: description.judgements.max },
      { label: "300", value: description.judgements.count300 },
      { label: "200", value: description.judgements.count200 },
      { label: "100", value: description.judgements.count100 },
      { label: "50", value: description.judgements.count50 },
      { label: "Miss", value: description.judgements.miss },
    ],
  };
}

// Fixed parts of the replay hero row, shared by the layout and the one
// measurement it has to make (how much room the username has left).
const CONTENT_PAD_X = 60;
const AVATAR_SIZE = 120;
const HERO_GAP = 24;
const MOD_BADGE_GAP = 8;
const GRADE_W = 184;
const GRADE_H = 92;

/* Replay: an osu! result screen rebuilt for a 1200x630 embed. Reading
   order top to bottom is the same as the game's: which map, who played
   it, how it went. Bands are plain flex rows inside one absolutely
   positioned content layer, kept apart from the background layers so
   Satori can't mix the two coordinate systems (an older version had an
   offset bug from exactly that).

   Band 1: eyebrow + play date. Band 2: map identity (title, artist,
   difficulty, keys, stars, mapper). Band 3: player and grade, the two
   things a passer-by reads first. Band 4: score / accuracy / combo / pp.
   Band 5: judgement breakdown. */
async function renderReplayOgCard(
  request: Request,
  data: ReplayOgCardData,
  regularFont: ArrayBuffer,
  heavyFont: ArrayBuffer,
): Promise<Response> {
  const {
    cover,
    rank: displayedRank,
    accuracy,
    judgements,
    totalScore,
    maxCombo,
    playDate,
  } = data;

  // Keep room for the username, and disclose any mods beyond the four badges
  // that fit instead of making a larger stack look like a four-mod play.
  const modBadges = await loadRenderModBadges(request, data.mods.slice(0, 4));
  const extraMods = Math.max(0, data.mods.length - modBadges.length);
  const extraModsWidth = 40;

  /* The hero row is one line of fixed parts (avatar, badges, grade) plus one
     elastic part (the username), and satori has neither ellipsis nor a way to
     shrink text to fit. So measure the fixed parts here and give the name
     whatever is left: a four-mod play keeps its username whole, just set a
     little smaller, instead of running under the badges. */
  const modBadgeHeight = modBadges.length >= 3 ? 44 : 52;
  const modsWidth = modBadges.reduce((total, badge) => {
    const pill = modBadgeHeight * 1.5;
    const tail = badge.tail ? Math.round(modBadgeHeight * 2.2) - Math.round(modBadgeHeight * 0.5) : 0;
    return total + pill + tail;
  }, 0) + Math.max(0, modBadges.length - 1) * MOD_BADGE_GAP
    + (extraMods ? MOD_BADGE_GAP + extraModsWidth : 0);
  const resultWidth = GRADE_W + (modsWidth > 0 ? modsWidth + HERO_GAP : 0);
  const nameRoom = WIDTH - CONTENT_PAD_X * 2 - AVATAR_SIZE - HERO_GAP - resultWidth - 36;
  // 0.62em per character is Tracker Round Heavy's average advance, measured off the
  // rendered card. The name gives up size first and characters only once the
  // smallest size it may take still would not fit.
  const NAME_CHAR_EM = 0.62;
  const NAME_MIN_SIZE = 38;
  const playerName = clamp(data.playerName, Math.max(8, Math.min(20, Math.floor(nameRoom / (NAME_MIN_SIZE * NAME_CHAR_EM)))));
  const nameSize = Math.max(
    NAME_MIN_SIZE,
    Math.min(62, Math.floor(nameRoom / Math.max(1, playerName.length * NAME_CHAR_EM))),
  );

  // Difficulty names routinely already carry the key count ("[7K] Dum
  // spiro,"), so only add the keymode chip when it isn't in there.
  const keys = data.keyCount ? `${data.keyCount}K` : "";
  const version = data.version.trim();
  const showKeys = !!keys && !new RegExp(`\\b${keys}\\b`, "i").test(version);
  const metaParts: ReactNode[] = [
    metaPart("artist", clamp(data.artist, 34)),
    metaPart("version", version ? clamp(version, 32) : ""),
    metaPart("keys", showKeys ? keys : ""),
    data.stars != null && Number.isFinite(data.stars)
      ? h(
          "div",
          {
            key: "stars",
            style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "7px" },
          },
          [
            // Tracker Round has no ★ glyph (it rasterizes as tofu), so the star is
            // the same inline svg the other cards use.
            h("img", {
              key: "icon",
              src: starDataUrl("#ffcc22"),
              style: { width: "19px", height: "19px" },
            }),
            h("div", { key: "sr" }, data.stars.toFixed(2)),
          ],
        )
      : null,
    metaPart("mapper", data.mapper ? `mapped by ${clamp(data.mapper, 20)}` : ""),
  ].filter(Boolean);

  const response = new ImageResponse(
    h(
      "div",
      {
        // Outer canvas: background art and content stack via absolute
        // positioning so layout glitches like "content offset by parent
        // flex" can't happen.
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: "linear-gradient(135deg, #140f12 0%, #2a1a26 100%)",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        cover
          ? h("img", {
              key: "cover",
              src: cover,
              style: {
                position: "absolute",
                top: 0,
                left: 0,
                width: `${WIDTH}px`,
                height: `${HEIGHT}px`,
                objectFit: "cover",
                objectPosition: "center center",
                opacity: 0.5,
              },
            })
          : null,
        // Two scrims: a vertical one that darkens toward the stats, and a
        // wash that keeps the art from fighting the text anywhere.
        h("div", {
          key: "dim",
          style: {
            position: "absolute",
            top: 0,
            left: 0,
            width: `${WIDTH}px`,
            height: `${HEIGHT}px`,
            background:
              "linear-gradient(180deg, rgba(12,8,11,0.58) 0%, rgba(12,8,11,0.74) 44%, rgba(12,8,11,0.93) 100%)",
          },
        }),
        h("div", {
          key: "side-vignette",
          style: {
            position: "absolute",
            top: 0,
            left: 0,
            width: `${WIDTH}px`,
            height: `${HEIGHT}px`,
            background:
              "linear-gradient(90deg, rgba(9,5,8,0.66) 0%, rgba(9,5,8,0.10) 42%, rgba(9,5,8,0.10) 62%, rgba(9,5,8,0.62) 100%)",
          },
        }),

        // Content layer: one absolutely-positioned flex column that owns
        // its own padding, decoupled from the background layers.
        h(
          "div",
          {
            key: "content",
            style: {
              position: "absolute",
              top: 0,
              left: 0,
              width: `${WIDTH}px`,
              height: `${HEIGHT}px`,
              display: "flex",
              flexDirection: "column",
              padding: "44px 60px 46px",
            },
          },
          [
            h(
              "div",
              {
                key: "top",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                },
              },
              [
                h(
                  "div",
                  {
                    key: "eyebrow",
                    style: {
                      fontSize: "22px",
                      fontWeight: 900,
                      letterSpacing: "0.30em",
                      color: "#ff8ec2",
                    },
                  },
                  "REPLAY",
                ),
                playDate
                  ? h(
                      "div",
                      {
                        key: "date",
                        style: {
                          fontSize: "19px",
                          letterSpacing: "0.14em",
                          color: "#9d8d97",
                        },
                      },
                      playDate,
                    )
                  : null,
              ],
            ),

            // Map identity.
            h(
              "div",
              {
                key: "map",
                style: {
                  display: "flex",
                  flexDirection: "column",
                  marginTop: "22px",
                },
              },
              [
                h(
                  "div",
                  {
                    key: "title",
                    style: {
                      fontSize: "48px",
                      fontWeight: 900,
                      // overflow:hidden clips at the line box, so the line
                      // needs room for descenders (g, y, j) or they lose
                      // their tails.
                      lineHeight: "1.22",
                      overflow: "hidden",
                    },
                  },
                  clamp(data.title, 42),
                ),
                h(
                  "div",
                  {
                    key: "meta",
                    style: {
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "center",
                      marginTop: "14px",
                      fontSize: "21px",
                      // Wide gaps carry the line instead of dot separators:
                      // every part already says what it is (a difficulty in
                      // brackets, a star, "mapped by"), so the dots were only
                      // adding grit between them.
                      gap: "30px",
                      color: "#c7b8c1",
                    },
                  },
                  metaParts,
                ),
              ],
            ),

            // Player and grade: the hero band absorbs the spare vertical
            // room so the card breathes on short titles.
            h(
              "div",
              {
                key: "hero",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flex: "1",
                },
              },
              [
                h(
                  "div",
                  {
                    key: "player",
                    style: {
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: `${HERO_GAP}px`,
                      minWidth: "0",
                    },
                  },
                  [
                    h("img", {
                      key: "avatar",
                      src: ogAvatarUrl(request, data.avatarUrl, data.avatarUserId),
                      style: {
                        width: `${AVATAR_SIZE}px`,
                        height: `${AVATAR_SIZE}px`,
                        borderRadius: "26px",
                        objectFit: "cover",
                        flexShrink: 0,
                      },
                    }),
                    h(
                      "div",
                      {
                        key: "who",
                        style: { display: "flex", flexDirection: "column", minWidth: "0" },
                      },
                      [
                        h(
                          "div",
                          {
                            key: "name",
                            style: {
                              fontSize: `${nameSize}px`,
                              fontWeight: 900,
                              // Same as the title: leave descender room so
                              // usernames like "Aleju03" keep the j's tail.
                              lineHeight: "1.22",
                              overflow: "hidden",
                            },
                          },
                          playerName,
                        ),
                        data.countryCode
                          ? h(
                              "div",
                              {
                                key: "country",
                                style: {
                                  display: "flex",
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: "10px",
                                  marginTop: "12px",
                                },
                              },
                              [
                                h("img", {
                                  key: "flag",
                                  src: flagImageUrl(data.countryCode),
                                  style: {
                                    width: "32px",
                                    height: "22px",
                                    borderRadius: "3px",
                                    objectFit: "cover",
                                  },
                                }),
                                h(
                                  "div",
                                  {
                                    key: "cname",
                                    style: { fontSize: "20px", color: "#c7b8c1" },
                                  },
                                  getCountryName(data.countryCode) || data.countryCode,
                                ),
                              ],
                            )
                          : null,
                      ],
                    ),
                  ],
                ),
                h(
                  "div",
                  {
                    key: "result",
                    style: {
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: `${HERO_GAP}px`,
                      flexShrink: 0,
                    },
                  },
                  [
                    modBadges.length
                      ? h(
                          "div",
                          {
                            key: "mods",
                            style: {
                              display: "flex",
                              flexDirection: "row",
                              alignItems: "center",
                              gap: `${MOD_BADGE_GAP}px`,
                              flexShrink: 0,
                            },
                          },
                          [
                            ...modBadges.map((badge, i) => renderModBadge(badge, i, modBadgeHeight)),
                            extraMods ? h("div", {
                              key: "more-mods",
                              style: { width: `${extraModsWidth}px`, fontSize: "22px", color: "#c7b8c1", flexShrink: 0 },
                            }, `+${extraMods}`) : null,
                          ],
                        )
                      : null,
                    h("img", {
                      key: "grade",
                      src: gradeImgUrl(request, displayedRank),
                      // The grade artwork is 32x16, so keep that ratio.
                      style: { width: `${GRADE_W}px`, height: `${GRADE_H}px`, flexShrink: 0 },
                    }),
                  ],
                ),
              ],
            ),

            // Score / accuracy / combo / pp, the result-screen numbers.
            h(
              "div",
              {
                key: "stats",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  marginTop: "12px",
                  paddingTop: "28px",
                  borderTop: "1px solid rgba(255,255,255,0.14)",
                },
              },
              [
                ogStatCell("score", "SCORE", formatOgInt(totalScore)),
                ogStatCell("acc", "ACCURACY", formatOgAcc(accuracy)),
                ogStatCell(
                  "combo",
                  "MAX COMBO",
                  maxCombo != null ? `${formatOgInt(maxCombo)}x` : "--",
                ),
                data.pp != null
                  ? ogStatCell("pp", "PERFORMANCE", `${formatOgInt(data.pp)}pp`, {
                      color: "#ff66aa",
                    })
                  : null,
              ],
            ),

            judgementStrip(judgements),
          ],
        ),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

async function renderReplayOg(request: Request, scoreId: number): Promise<Response> {
  const [[regularFont, heavyFont], score] = await Promise.all([
    loadOgFonts(request),
    getScore({ data: { scoreId } }),
  ]);
  return renderReplayOgCard(request, scoreReplayOgData(score), regularFont, heavyFont);
}

// A listed Companella import: the backend's feed row carries the player,
// the official map and the result, shaped like an osu! score.
async function renderImportReplayOg(request: Request, importId: string): Promise<Response> {
  const [[regularFont, heavyFont], score] = await Promise.all([
    loadOgFonts(request),
    fetchPublicCompanellaImport(importId),
  ]);
  if (!score) throw new OgFallbackError(`no public import for ${importId}`);
  return renderReplayOgCard(request, scoreReplayOgData(score as unknown as OsuScore), regularFont, heavyFont);
}

async function renderUploadedReplayOg(request: Request, uploadId: string): Promise<Response> {
  const [[regularFont, heavyFont], description] = await Promise.all([
    loadOgFonts(request),
    describeUploadedReplayById(uploadId),
  ]);
  if (!description) throw new OgFallbackError(`no uploaded replay for ${uploadId}`);
  return renderReplayOgCard(request, uploadedReplayOgData(description), regularFont, heavyFont);
}

/* Archived players (deleted osu! accounts, seeded into profile_snapshots)
   404 on every osu! API path, so the OG render falls back to the backend's
   cached snapshot: the same row the profile page itself renders from. A
   snapshot is also better than the generic card during an osu! outage, so
   any lookup failure takes this path, not just 404s. */
async function fetchCachedProfileUser(key: string): Promise<OsuUser | null> {
  const base = getServerLiveBackendUrl();
  if (!base) return null;
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(key)}/cached-snapshot`);
  if (!response.ok) return null;
  const snapshot = (await response.json()) as { user?: OsuUser | null };
  return snapshot.user ?? null;
}

/* Satori fetches avatars itself, so a snapshot's site-relative path (archived
   players keep their portrait in public/) has to be absolute. */
function ogAvatarUrl(request: Request, avatarUrl: string | null | undefined, userId?: number): string {
  if (avatarUrl && !/^(https?:)?\/\//i.test(avatarUrl) && !avatarUrl.startsWith("data:")) {
    return new URL(avatarUrl, getAssetOrigin(request)).toString();
  }
  if (avatarUrl) return avatarUrl;
  return userId ? `https://a.ppy.sh/${userId}` : "";
}

async function resolveOgPlayer(request: Request, username: string): Promise<OsuUser> {
  try {
    return await getCachedUser(username);
  } catch (error) {
    const cached = await fetchCachedProfileUser(username);
    if (!cached?.statistics) throw error;
    return { ...cached, avatar_url: ogAvatarUrl(request, cached.avatar_url, cached.id) };
  }
}

/* Player card, laid out like an osu! profile header: the player's own cover
   across the top, the avatar sitting on the seam, name, country and team
   beside it, the last 90 days of global rank on the right, and one row of
   numbers split by keymode along the bottom. Flat fills only. */
const PLAYER_OG = {
  panel: "#241e21",
  coverless: "#1b1619",
  line: "rgba(255,255,255,0.09)",
  label: "#bcaeb5",
  sub: "#8d8088",
  graph: "#ff66aa",
  coverHeight: 250,
  graphLeft: 836,
  graphWidth: 308,
  graphHeight: 90,
};

/* Ranks drawn the way osu! draws them: lower is better, so the line rises as
   the player climbs. The vertical span has a floor, so a #4 to #5 wobble does
   not draw as a cliff. Null when there is nothing to draw. */
function playerRankGraph(history: number[] | null | undefined): ReactNode {
  const data = (history ?? []).filter((rank) => Number.isFinite(rank) && rank > 0);
  if (data.length < 2) return null;
  const { graphWidth: w, graphHeight: height } = PLAYER_OG;
  const lo = Math.min(...data);
  const hi = Math.max(...data);
  const span = Math.max(hi - lo, lo * 0.5, 4);
  const base = (lo + hi) / 2 - span / 2;
  const points = data
    .map((rank, index) => `${((index / (data.length - 1)) * w).toFixed(1)},${(4 + ((rank - base) / span) * (height - 8)).toFixed(1)}`)
    .join(" ");
  return h(
    "svg",
    { key: "line", width: w, height, viewBox: `0 0 ${w} ${height}` },
    h("polyline", {
      points,
      fill: "none",
      stroke: PLAYER_OG.graph,
      strokeWidth: 4,
      strokeLinejoin: "round",
      strokeLinecap: "round",
    }),
  );
}

async function renderPlayerOg(request: Request, rawUsername: string): Promise<Response> {
  const username = rawUsername.trim().slice(0, 64);
  const [regularFont, heavyFont, user] = await Promise.all([
    getFont(request, "TrackerRound-Regular.ttf"),
    getFont(request, "TrackerRound-Heavy-v2.ttf"),
    resolveOgPlayer(request, username),
  ]);

  const stats = user.statistics;
  const country = user.country?.name || getCountryName(user.country_code) || user.country_code;
  const cover = user.cover?.custom_url || user.cover?.url || user.cover_url || null;
  const flagUrl = `https://osu.ppy.sh/images/flags/${user.country_code}.png`;
  const team = user.team ?? null;
  // An unranked player's history is the line up to when they dropped off,
  // which reads as a current rank it is not.
  const graph = stats.global_rank != null ? playerRankGraph(user.rank_history?.data) : null;
  const peak = user.rank_highest?.rank ?? null;
  // A keymode the player has no pp in has no rank either; its column goes.
  const keymodes = (["4k", "7k"] as const)
    .map((variant) => stats.variants?.find((entry) => entry.variant === variant) ?? null)
    .filter((entry): entry is NonNullable<typeof entry> => entry != null && entry.pp > 0);
  const { panel, line, label, sub, coverHeight } = PLAYER_OG;

  // Satori has no ellipsis, so the name shrinks to the room it has: up to the
  // graph when there is one, the full width otherwise.
  const nameRoom = (graph ? PLAYER_OG.graphLeft - 32 : 1144) - 296;
  const playerName = drawnPlayerName(user.id, user.username);
  const nameSize = Math.max(44, Math.min(68, Math.floor(nameRoom / Math.max(1, playerName.length * 0.6))));

  const column = (key: string, title: string, value: string, note: string | null) =>
    h(
      "div",
      { key, style: { display: "flex", flexDirection: "column", gap: "6px" } },
      [
        h("div", { key: "t", style: { display: "flex", fontSize: "22px", color: label } }, title),
        h("div", { key: "v", style: { display: "flex", fontSize: "46px", fontWeight: 900, lineHeight: 1 } }, value),
        note ? h("div", { key: "n", style: { display: "flex", fontSize: "22px", color: sub } }, note) : null,
      ],
    );
  const divider = (key: string) =>
    h("div", { key, style: { display: "flex", width: "1px", height: "110px", background: line, flexShrink: 0 } });
  const columns: ReactNode[] = [
    column("global", "Global", stats.global_rank != null ? `#${formatOgInt(stats.global_rank)}` : "--", `${formatOgInt(stats.pp)}pp`),
    column("country", clamp(country, 18), stats.country_rank != null ? `#${formatOgInt(stats.country_rank)}` : "--", null),
    ...keymodes.map((entry) =>
      column(entry.variant, entry.variant.toUpperCase(), entry.global_rank != null ? `#${formatOgInt(entry.global_rank)}` : "--", `${formatOgInt(entry.pp)}pp`),
    ),
    column("acc", "Accuracy", `${stats.hit_accuracy.toFixed(2)}%`, `${formatOgInt(stats.play_count)} plays`),
  ].flatMap((node, index) => (index === 0 ? [node] : [divider(`d${index}`), node]));

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: panel,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // satori ignores `inset`, so every full-bleed layer spells out its box.
        cover
          ? h("img", {
              key: "cover",
              src: cover,
              style: { position: "absolute", top: 0, left: 0, width: "1200px", height: `${coverHeight}px`, objectFit: "cover" },
            })
          : h("div", {
              key: "cover",
              style: { display: "flex", position: "absolute", top: 0, left: 0, width: "1200px", height: `${coverHeight}px`, background: PLAYER_OG.coverless },
            }),
        cover
          ? h("div", {
              key: "shade",
              style: { display: "flex", position: "absolute", top: 0, left: 0, width: "1200px", height: `${coverHeight}px`, background: "rgba(0,0,0,0.15)" },
            })
          : null,
        // The avatar sits on the seam inside a ring of the panel colour.
        h(
          "div",
          {
            key: "avatar",
            style: {
              display: "flex",
              position: "absolute",
              top: "140px",
              left: "56px",
              width: "212px",
              height: "212px",
              padding: "8px",
              borderRadius: "36px",
              background: panel,
            },
          },
          h("img", {
            src: user.avatar_url,
            style: { width: "196px", height: "196px", borderRadius: "30px", objectFit: "cover" },
          }),
        ),
        h(
          "div",
          {
            key: "identity",
            style: { display: "flex", flexDirection: "column", gap: "10px", position: "absolute", top: "268px", left: "296px", maxWidth: `${nameRoom}px` },
          },
          [
            h("div", { key: "name", style: { display: "flex", fontSize: `${nameSize}px`, fontWeight: 900, lineHeight: 1 } }, playerName),
            h(
              "div",
              { key: "where", style: { display: "flex", alignItems: "center", gap: "14px", fontSize: "25px", color: label } },
              [
                h("img", { key: "flag", src: flagUrl, style: { width: "36px", height: "24px", borderRadius: "3px" } }),
                h("div", { key: "country", style: { display: "flex" } }, clamp(country, 22)),
                team ? h("div", { key: "sep", style: { display: "flex", width: "1px", height: "22px", background: line } }) : null,
                team?.flag_url
                  ? h("img", { key: "tflag", src: team.flag_url, style: { width: "48px", height: "24px", borderRadius: "3px", objectFit: "cover" } })
                  : null,
                team ? h("div", { key: "team", style: { display: "flex" } }, clamp(team.name, 18)) : null,
              ],
            ),
          ],
        ),
        graph
          ? h(
              "div",
              {
                key: "graph",
                style: {
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  position: "absolute",
                  top: "276px",
                  left: `${PLAYER_OG.graphLeft}px`,
                  width: `${PLAYER_OG.graphWidth}px`,
                },
              },
              [
                h(
                  "div",
                  { key: "labels", style: { display: "flex", justifyContent: "space-between", fontSize: "22px", color: label } },
                  [
                    h("div", { key: "span", style: { display: "flex" } }, "90 days"),
                    peak != null ? h("div", { key: "peak", style: { display: "flex" } }, `peak #${formatOgInt(peak)}`) : null,
                  ],
                ),
                graph,
              ],
            )
          : null,
        h(
          "div",
          {
            key: "stats",
            style: {
              display: "flex",
              alignItems: "flex-start",
              // Five columns fill the row; fewer keep their spacing instead of
              // drifting to the edges. satori throws on a style key set to
              // undefined, so the gap is left out rather than unset.
              justifyContent: keymodes.length === 2 ? "space-between" : "flex-start",
              ...(keymodes.length === 2 ? {} : { gap: "48px" }),
              position: "absolute",
              top: "430px",
              left: "56px",
              width: "1088px",
              paddingTop: "34px",
              borderTop: `1px solid ${line}`,
            },
          },
          columns,
        ),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

// ---------------------------------------------------------------------------
// Maniacard: a player's skill-tier card, rendered flat for social sharing and
// for the Discord /maniacard command. Reuses the same skill engine and tier
// palette as the in-app 3D card so the numbers and colours match exactly.
// ---------------------------------------------------------------------------

interface ManiacardSnapshot {
  user: {
    id?: number;
    username?: string;
    avatar_url?: string;
    country_code?: string;
    statistics?: { global_rank?: number | null; pp?: number | null } | null;
  };
  bestScores?: OsuScore[];
}

async function fetchManiacardSnapshot(base: string, key: string): Promise<ManiacardSnapshot | null> {
  const response = await fetch(`${base}/api/profiles/${encodeURIComponent(key)}/snapshot`, { headers: bridgeAuthHeaders() });
  if (response.status === 404) return null;
  if (!response.ok) throw new OgFallbackError(`maniacard snapshot ${response.status}`);
  return (await response.json()) as ManiacardSnapshot;
}

/* The player's supporter look and the backend's name for it (`lookStamp`),
   null look for anyone who is not an active supporter. A failed read draws
   the plain card. */
async function fetchManiacardLook(base: string, userId: number | undefined): Promise<{ look: unknown; stamp: string }> {
  if (!userId) return { look: null, stamp: "" };
  try {
    const response = await fetch(`${base}/api/supporters/look/${userId}`);
    if (!response.ok) return { look: null, stamp: "" };
    const body = (await response.json()) as { look?: unknown; lookStamp?: unknown };
    return { look: body.look ?? null, stamp: typeof body.lookStamp === "string" ? body.lookStamp : "" };
  } catch {
    return { look: null, stamp: "" };
  }
}

/* A maniacard URL may also carry `sl=<look stamp>` (the bot adds it for a
   supporter), so a changed look is a new URL and a new R2 entry too. */
export function maniacardLookStamp(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return /^[a-f0-9]{10}$/.test(trimmed) ? trimmed : null;
}

/* The R2 key of a maniacard. Without a stamp it is the key those cards have
   always had. */
export function maniacardCacheKey(username: string, ppStamp: number | null, lookStamp: string | null, version: number | string): string {
  return `maniacard:${username}${ppStamp == null ? "" : `:pp${ppStamp}`}${lookStamp == null ? "" : `:sl-${lookStamp}`}:v${version}`;
}

/* A maniacard URL may carry `pp=<rounded pp>` (the Discord bot adds it), so a
   player whose top plays changed gets a new URL and a new R2 entry. A stamped
   entry can then live as long as the og/ lifecycle rule keeps it. */
const MANIACARD_STAMPED_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function maniacardPpStamp(raw: string | null | undefined): number | null {
  const trimmed = raw?.trim() ?? "";
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  return Number(trimmed);
}

async function renderManiacardOg(request: Request, rawUsername: string, ppStamp: number | null = null, lookStamp: string | null = null): Promise<Response> {
  const username = rawUsername.trim().slice(0, 64);
  const base = getServerLiveBackendUrl();
  if (!base) throw new OgFallbackError("live backend not configured");

  const [[regularFont, heavyFont], snapshot] = await Promise.all([
    loadOgFonts(request),
    fetchManiacardSnapshot(base, username),
  ]);
  if (!snapshot?.user) throw new OgFallbackError(`no profile for ${username}`);

  const user = snapshot.user;
  const scores = snapshot.bestScores ?? [];
  const skills = computeManiaSkills(
    scores.map((score) => ({ ...score, statistics: score.statistics ?? {} })),
    { globalPp: user.statistics?.pp },
  );
  if (!skills) throw new OgFallbackError(`no card for ${username}`);

  const tier = getManiaCardTier(skills.cardPower);
  const avatarUrl = ogAvatarUrl(request, user.avatar_url, user.id);
  const [laurelUrl, supporter] = await Promise.all([cosmicLaurelDataUrl(request, tier), fetchManiacardLook(base, user.id)]);
  const art: ManiaTierCardArt = { username: drawnPlayerName(user.id, user.username ?? "") || "Unknown", avatarUrl, tier, skills, laurelUrl };
  await applyCardLook(art, effectiveCardLook(null, supporter.look), request);

  const response = new ImageResponse(
    maniaTierCardElement(art),
    {
      width: MANIACARD_W,
      height: MANIACARD_H,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  // A stamp that is not the player's pp would mint a key per made-up number;
  // still show the card, but keep it out of R2.
  const pp = user.statistics?.pp;
  if (ppStamp != null && (pp == null || Math.round(pp) !== ppStamp)) response.headers.set(OG_NO_STORE_HEADER, "1");
  // The same for a look stamp that is not the player's, and for a pp-stamped
  // URL that names no look while the player has one: that key lives a month.
  if ((ppStamp != null || lookStamp != null) && (lookStamp ?? "") !== supporter.stamp) response.headers.set(OG_NO_STORE_HEADER, "1");
  return response;
}

/* Lays a card's look on its art: the foil, and the motif with its palette. A
   motif whose image cannot be fetched leaves the tier's own pattern in place. */
async function applyCardLook(art: ManiaTierCardArt, look: EffectiveCardLook, request: Request): Promise<void> {
  if (look.foil) {
    art.foil = true;
    art.foilStillUrl = await supporterFoilStillDataUrl(look.foil, MANIACARD_W, MANIACARD_H);
  }
  const motif = look.motif;
  if (!motif) return;
  // The palette rides the motif and applies whether or not the image could
  // be fetched; the sprites need the image (maniaTierCardElement checks both).
  art.motif = motif;
  const inlined = await cardMotifDataUrl(motif, request);
  if (inlined) {
    art.motifUrl = inlined.dataUrl;
    art.motifAspect = inlined.aspect;
  }
}

// ---------------------------------------------------------------------------
// Pulled card: the /pull/{owner}/{card} permalink embed. Same card art as the
// maniacard OG but rendered from the minted skills snapshot stored on the
// owner's collection row, with a "pulled by" footer.
// ---------------------------------------------------------------------------

interface SharedPackCardPayload {
  owner?: { userId?: number; username?: string };
  team?: unknown;
  card?: {
    userId?: number;
    username?: string;
    avatarUrl?: string;
    tier?: string | null;
    /* Badge text given to this one holding, which the card art prints instead
       of the tier's name. The share image has to draw the same card the page
       does, or the preview says GOAT for a card that reads something else. */
    customLabel?: string | null;
    /* And the background art it floats, for the same reason. */
    motif?: unknown;
    /* The player's supporter look, present only while they are an active
       supporter: the foil, and the motif and palette when the holding has
       no motif of its own. */
    supporterLook?: unknown;
    skills?: {
      fingerControl?: number;
      speed?: number;
      accuracy?: number;
      starAvg?: number;
      cardPower?: number;
    } | null;
  };
}

/* The pulled card's payload, read before the cache key is: a supporter's look
   lives on the player rather than in the pull, so the key has to carry it or a
   look changed after the first render would keep the old image forever. */
async function fetchPulledCardPayload(ownerId: number, cardKey: string): Promise<SharedPackCardPayload> {
  const base = getServerLiveBackendUrl();
  if (!base) throw new OgFallbackError("live backend not configured");
  const payloadResponse = await fetch(`${base}/api/packs/pulled-card/${ownerId}/${encodeURIComponent(cardKey)}`);
  if (payloadResponse.status === 404) throw new OgFallbackError(`no pulled card ${ownerId}/${cardKey}`);
  if (!payloadResponse.ok) throw new OgFallbackError(`pulled card ${payloadResponse.status}`);
  return (await payloadResponse.json()) as SharedPackCardPayload;
}

/* The cache key's supporter segment: empty for every ordinary card, so their
   keys are the ones already in R2. Dashes, not colons, like the card key. */
export function pulledCardLookKeySegment(payload: Pick<SharedPackCardPayload, "card" | "team">): string {
  if (payload.team) return "";
  const signature = supporterLookSignature(parseSupporterLook(payload.card?.supporterLook ?? null));
  return signature ? `:sl-${signature.replace(":", "-")}` : "";
}

async function renderPulledCardOg(
  request: Request,
  ownerId: number,
  cardKey: string,
  /* Dev-only: render this pull's art at another rarity so the admin OG preview
     can show every tier without hunting for a real pull of each one. */
  tierOverride?: ManiaCardTier,
  /* Already read by the caller to build the cache key; fetched here otherwise. */
  knownPayload?: SharedPackCardPayload,
): Promise<Response> {
  const [[regularFont, heavyFont], payload] = await Promise.all([
    loadOgFonts(request),
    knownPayload ? Promise.resolve(knownPayload) : fetchPulledCardPayload(ownerId, cardKey),
  ]);
  // The OG card art has no team banner face, so a team pull shares the
  // default image rather than a player card with an empty portrait.
  if (payload.team) throw new OgFallbackError(`pulled card ${ownerId}/${cardKey} is a team card`);
  const card = payload.card;
  const skills = card?.skills;
  if (
    !card ||
    !skills ||
    ![skills.fingerControl, skills.speed, skills.accuracy, skills.starAvg].every((value) => Number.isFinite(Number(value)))
  ) {
    throw new OgFallbackError(`pulled card ${ownerId}/${cardKey} has no minted skills`);
  }

  const tier: ManiaCardTier =
    tierOverride ??
    (card.tier && card.tier in MANIA_TIER_STYLES
      ? (card.tier as ManiaCardTier)
      : getManiaCardTier(Number(skills.cardPower) || 0));
  const style = MANIA_TIER_STYLES[tier];
  const art: ManiaTierCardArt = {
    username: drawnPlayerName(card.userId, card.username ?? "") || "Unknown",
    // Same archived-portrait override the in-app card draws, so the share
    // image is not the only place a deleted account still reads as a guest.
    avatarUrl: ogAvatarUrl(request, honoraryAvatarUrl(card.userId) ?? card.avatarUrl, card.userId),
    tier,
    label: card.customLabel,
    skills: {
      fingerControl: Number(skills.fingerControl),
      speed: Number(skills.speed),
      accuracy: Number(skills.accuracy),
      starAvg: Number(skills.starAvg),
    },
    laurelUrl: await cosmicLaurelDataUrl(request, tier),
  };
  /* Re-parsed rather than trusted: this payload crossed a network hop, and the
     numbers drive how large each copy is drawn. A motif whose image cannot be
     fetched simply leaves the tier's own pattern in place. */
  /* The holding's own motif wins; a supporter's look fills in when it has
     none, and its foil applies either way (effectiveCardLook). */
  await applyCardLook(art, effectiveCardLook(parseCardMotif(card.motif), card.supporterLook), request);
  const ownerName = drawnPlayerName(payload.owner?.userId, payload.owner?.username ?? "") || "a collector";

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#120d15",
          fontFamily: '"Tracker Round OG"',
        },
      },
      [
        maniaTierCardElement(art),
        h(
          "div",
          {
            key: "footer",
            style: {
              width: "100%",
              height: `${MANIACARD_FOOTER_H}px`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "#120d15",
              borderTop: `3px solid ${style.glowColor}`,
            },
          },
          [
            h("div", { key: "by", style: { display: "flex", fontSize: "27px", color: "rgba(255,255,255,0.55)" } }, "Pulled by"),
            h("div", { key: "owner", style: { display: "flex", fontSize: "30px", fontWeight: 900, color: "#ffffff", marginLeft: "12px" } }, ownerName),
          ],
        ),
      ],
    ),
    {
      width: MANIACARD_W,
      height: MANIACARD_H + MANIACARD_FOOTER_H,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

// ---------------------------------------------------------------------------
// Dan emblem: a single rasterized dan logo, used as the /dan command thumbnail.
// Discord cannot render the SVG emblems, so this route fetches the asset and
// re-emits it as a square transparent PNG.
// ---------------------------------------------------------------------------

// The emblem a keymode's ladder uses, from the same rules as the site's badges
// (4K Reform and 4K LN, 6K and 7K sets; no art for the other keymodes). A
// label with a tier ("gamma++", "7-") picks the drawing with its marks.
function danEmblemAssetPath(label: string, family: string, keyCount: number | null): string | null {
  return getDanTierImageSrc(label, family === "ln" ? "ln" : family, keyCount ?? undefined);
}

// Rasterizes the emblem for Discord, which shows no SVG. Transparent and always
// square: Discord crops a thumbnail to a square, which cut the tier marks off
// the wider tier drawings, so those are fitted inside the square instead.
const DAN_EMBLEM_SIZE = 384;

/** A dan badge's art, as stored: an SVG or a raster, or null when the ladder has none for the level. */
async function fetchDanEmblemSource(request: Request, label: string, family: string, keyCount: number | null): Promise<{ source: Buffer; isSvg: boolean } | null> {
  const assetPath = danEmblemAssetPath(label, family, keyCount);
  if (!assetPath) return null;
  const assetResponse = await fetch(new URL(assetPath, getAssetOrigin(request)).toString());
  if (!assetResponse.ok) return null;
  return { source: Buffer.from(await assetResponse.arrayBuffer()), isSvg: assetPath.split("?")[0]!.endsWith(".svg") };
}

async function renderDanEmblemOg(request: Request, label: string, family: string, keyCount: number | null): Promise<Response> {
  const art = await fetchDanEmblemSource(request, label, family, keyCount);
  if (!art) throw new OgFallbackError(`no dan emblem for ${keyCount ?? 4}K ${family}/${label}`);
  const { source, isSvg } = art;
  const { default: sharp } = await import("sharp");
  const png = await sharp(source, isSvg ? { density: 300 } : undefined)
    .resize(DAN_EMBLEM_SIZE, DAN_EMBLEM_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": OG_CACHE_HEADER } });
}

// The strip on the Discord bot's top play post (lib/play-banner.ts). Only
// numbers come from the request: the name is read from the stored player, so a
// URL cannot put its own text on a banner. Not kept in R2: Discord fetches a
// post's banner once and holds its own copy.
const inFlightPlayBanners = new Map<string, Promise<Buffer | null>>();

function bannerNumber(value: string | null, max: number): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= max ? number : null;
}

/** The play's pp, accuracy and gain from the query, or null when the banner carries none. */
function playBannerStats(params: URLSearchParams): PlayBannerStats | null {
  const pp = bannerNumber(params.get("pp"), 100_000);
  if (pp == null) return null;
  return { pp, accuracy: bannerNumber(params.get("acc"), 100), gain: bannerNumber(params.get("gain"), 100_000) };
}

/** A dan badge for the banner's right end (a Dan clears post), from the query. */
function playBannerDan(params: URLSearchParams): { label: string; family: string; keyCount: number } | null {
  const label = (params.get("dan") ?? "").trim().toLowerCase().slice(0, 14);
  if (!/^[a-z0-9]+$/.test(label)) return null;
  const keyCount = Number(params.get("dk"));
  return { label, family: params.get("df") === "ln" ? "ln" : "dan", keyCount: Number.isInteger(keyCount) && keyCount > 0 && keyCount <= 18 ? keyCount : 4 };
}

async function renderPlayBannerOg(
  request: Request,
  beatmapsetId: number,
  userId: number,
  stats: PlayBannerStats | null,
  dan: { label: string; family: string; keyCount: number } | null = null,
  /** A supporter's look and its payload, which names it among the renders under way. */
  look: { look: OgSupporterLook; payload: string } | null = null,
): Promise<Response> {
  const key = `${beatmapsetId}:${userId}:${stats ? `${stats.pp}:${stats.accuracy}:${stats.gain}` : ""}:${dan ? `${dan.keyCount}${dan.family}${dan.label}` : ""}:${look?.payload ?? ""}`;
  let pending = inFlightPlayBanners.get(key);
  if (!pending) {
    pending = (async () => {
      const [player, fonts, [cover, avatar], emblem] = await Promise.all([
        fetchLivePlayerSummaryDirect(String(userId), { lookup: "id" }).catch(() => null),
        loadOgFonts(request),
        fetchPlayBannerSources(beatmapsetId, userId),
        dan ? fetchDanEmblemSource(request, dan.label, dan.family, dan.keyCount).catch(() => null) : null,
      ]);
      if (!player && !cover) return null;
      // Only the drawing holds a render slot, not the waits on osu!'s image hosts.
      return ogRenderGate.run(() => drawPlayBanner({
        cover,
        avatar: player ? avatar : null,
        username: player ? drawnPlayerName(player.user.id, player.user.username) : null,
        stats: player && !emblem ? stats : null,
        emblem: player ? emblem : null,
        fonts,
        look: look?.look ?? null,
        lookSources: ogLookSources(request, fonts[1]),
      }));
    })().finally(() => {
      inFlightPlayBanners.delete(key);
    });
    inFlightPlayBanners.set(key, pending);
  }
  const buffer = await pending;
  if (!buffer) return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
  return imageResponse(buffer, "image/jpeg", OG_CACHE_HEADER);
}

// The picture a Recent plays or Dan clears post is (lib/play-card.ts). Not
// kept in R2: a play makes one URL, which Discord and the CDN keep by.
const inFlightPlayCards = new Map<string, Promise<Buffer>>();
const playCardIcons = new Map<string, Promise<string | null>>();

// The grade pills and mod badges are a few dozen small files: read once each.
function playCardIcon(request: Request, path: string, mime: string): Promise<string | null> {
  const url = new URL(path, getAssetOrigin(request)).toString();
  let pending = playCardIcons.get(url);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(url);
      if (!response.ok) return null;
      return `data:${mime};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
    })().catch(() => null);
    playCardIcons.set(url, pending);
    void pending.then((icon) => {
      if (!icon) playCardIcons.delete(url);
    });
  }
  return pending;
}

async function renderPlayCardOg(request: Request, key: string, data: PlayCardData): Promise<Response> {
  let pending = inFlightPlayCards.get(key);
  if (!pending) {
    pending = (async () => {
      const [fonts, sources, emblem, gradeIcon, modIcons] = await Promise.all([
        loadOgFonts(request),
        fetchPlayCardSources(data),
        data.emblem ? fetchDanEmblemSource(request, data.emblem.label, data.emblem.family, data.emblem.keyCount).catch(() => null) : null,
        playCardIcon(request, `/images/badges/score-ranks-v2019/${playCardGradeFile(data.grade)}.svg`, "image/svg+xml"),
        Promise.all(data.mods.map((mod) => playCardIcon(request, `/images/discord/emojis/mod_${mod}.png`, "image/png"))),
      ]);
      // Only the drawing holds a render slot, not the waits on the image hosts.
      return ogRenderGate.run(() => drawPlayCard({ data, ...sources, emblem, gradeIcon, modIcons, fonts, lookSources: ogLookSources(request, fonts[1]) }));
    })().finally(() => {
      inFlightPlayCards.delete(key);
    });
    inFlightPlayCards.set(key, pending);
  }
  // The bot posts the picture only once it has read a card back: a site that
  // does not know this kind yet answers with its default card.
  return imageResponse(await pending, "image/jpeg", OG_CACHE_HEADER, { "X-Og-Kind": "play-card" });
}

// The picture the Discord bot's /profile reply can be (lib/profile-card.ts).
// Not kept in R2: the URL is the player's standing, and Discord and the CDN
// hold their copies by URL.
const inFlightProfileCards = new Map<string, Promise<Buffer>>();

async function renderProfileCardOg(request: Request, key: string, data: ProfileCardData): Promise<Response> {
  let pending = inFlightProfileCards.get(key);
  if (!pending) {
    pending = (async () => {
      const badge = (label: string | null, family: string, keyCount: number) =>
        label ? fetchDanEmblemSource(request, label, family, keyCount).catch(() => null) : null;
      const [fonts, sources, emblems, gradeIcons, modIcons, stand] = await Promise.all([
        loadOgFonts(request),
        fetchProfileCardSources(data),
        Promise.all(data.modes.map(async (mode) => ({ rice: await badge(mode.rice, "dan", mode.keyCount), ln: await badge(mode.ln, "ln", mode.keyCount) }))),
        Promise.all(data.plays.map((play) => playCardIcon(request, `/images/badges/score-ranks-v2019/${playCardGradeFile(play.grade)}.svg`, "image/svg+xml"))),
        Promise.all(data.plays.map((play) => Promise.all(play.mods.map((mod) => playCardIcon(request, `/images/discord/emojis/mod_${mod}.png`, "image/png"))))),
        data.stand ? loadOgArt(request, data.stand) : null,
      ]);
      // Only the drawing holds a render slot, not the waits on the image hosts.
      return ogRenderGate.run(() => drawProfileCard({ data, ...sources, emblems, gradeIcons, modIcons, fonts, stand, lookSources: ogLookSources(request, fonts[1]) }));
    })().finally(() => {
      inFlightProfileCards.delete(key);
    });
    inFlightProfileCards.set(key, pending);
  }
  // The bot sends the picture only once it has read a card back: a site that
  // does not know this kind yet answers with its default card.
  return imageResponse(await pending, "image/jpeg", OG_CACHE_HEADER, { "X-Og-Kind": "profile-card" });
}

// The picture in the Discord bot's /top reply (lib/top-board.ts). Not kept
// in R2: the URL is the page's contents, and Discord and the CDN hold their
// copies by URL.
const inFlightTopBoards = new Map<string, Promise<Buffer>>();

async function renderTopBoardOg(request: Request, key: string, data: TopBoardData): Promise<Response> {
  let pending = inFlightTopBoards.get(key);
  if (!pending) {
    pending = (async () => {
      const family = data.sort === "ln" ? "ln" : "dan";
      // One fetch per badge, however many rows wear it.
      const badges = new Map<string, ReturnType<typeof fetchDanEmblemSource>>();
      const badgeFor = (label: string | null) => {
        if (!label || !data.keyCount) return null;
        let art = badges.get(label);
        if (!art) {
          art = fetchDanEmblemSource(request, label, family, data.keyCount).catch(() => null);
          badges.set(label, art);
        }
        return art;
      };
      const [fonts, covers, emblems, gradeIcons, modIcons] = await Promise.all([
        loadOgFonts(request),
        fetchTopBoardCovers(data),
        Promise.all(data.rows.map((item) => badgeFor(item.emblem))),
        // A play with no stored grade draws none, not an F.
        Promise.all(data.rows.map((item) => item.grade ? playCardIcon(request, `/images/badges/score-ranks-v2019/${playCardGradeFile(item.grade)}.svg`, "image/svg+xml") : null)),
        Promise.all(data.rows.map((item) => Promise.all(item.mods.map((mod) => playCardIcon(request, `/images/discord/emojis/mod_${mod}.png`, "image/png"))))),
      ]);
      // Only the drawing holds a render slot, not the waits on the image hosts.
      return ogRenderGate.run(() => drawTopBoard({ data, covers, emblems, gradeIcons, modIcons, fonts }));
    })().finally(() => {
      inFlightTopBoards.delete(key);
    });
    inFlightTopBoards.set(key, pending);
  }
  // The bot sends the picture only once it has read a board back: a site that
  // does not know this kind yet answers with its default card.
  return imageResponse(await pending, "image/jpeg", OG_CACHE_HEADER, { "X-Og-Kind": "top-board" });
}

// The picture in the Discord bot's /rankings reply (lib/rankings-board.ts).
// Not kept in R2: the URL is the board's contents, and Discord and the CDN
// hold their copies by URL.
const inFlightRankingsBoards = new Map<string, Promise<Buffer>>();

async function renderRankingsBoardOg(request: Request, key: string, rows: RankingsBoardRow[]): Promise<Response> {
  let pending = inFlightRankingsBoards.get(key);
  if (!pending) {
    pending = (async () => {
      // One fetch per badge, however many rows wear it.
      const badges = new Map<string, ReturnType<typeof fetchDanEmblemSource>>();
      const badgeFor = (row: RankingsBoardRow) => {
        if (!row.emblem) return null;
        const id = `${row.emblem.keyCount}:${row.emblem.family}:${row.emblem.label}`;
        let art = badges.get(id);
        if (!art) {
          art = fetchDanEmblemSource(request, row.emblem.label, row.emblem.family, row.emblem.keyCount).catch(() => null);
          badges.set(id, art);
        }
        return art;
      };
      const [fonts, avatars, emblems, flags] = await Promise.all([loadOgFonts(request), fetchRankingsBoardAvatars(rows), Promise.all(rows.map(badgeFor)), fetchRankingsBoardFlags(rows)]);
      // Only the drawing holds a render slot, not the waits on osu!'s image host.
      return ogRenderGate.run(() => drawRankingsBoard(rows, avatars, fonts, emblems, flags, ogLookSources(request, fonts[1])));
    })().finally(() => {
      inFlightRankingsBoards.delete(key);
    });
    inFlightRankingsBoards.set(key, pending);
  }
  return imageResponse(await pending, "image/png", OG_CACHE_HEADER);
}

/* Polaroid card primitive used by both home and rankings OGs. Renders an
   image inside a flat off-white frame with a small caption strip below.
   No gradients/shadows/glows — just the frame, the photo, and the
   caption — so the card reads as a paper print on a flat surface. The
   caller positions and rotates each card to scatter it across the
   canvas. */
type PolaroidProps = {
  imgSrc: string;
  caption?: string;
  subCaption?: string;
  captionFontSize?: number;
  size: number;
  rotate: number;
  top: number;
  left: number;
  badge?: string;
  badgeColor?: string;
  variant?: "photo" | "flag";
  /* 0..1: fades the frame toward the surface and the photo toward its dark
     backing, so a card reads as set behind the others. */
  dim?: number;
  key: string;
};

function polaroid(props: PolaroidProps) {
  const {
    imgSrc,
    caption,
    subCaption,
    captionFontSize = 22,
    size,
    rotate,
    top,
    left,
    badge,
    badgeColor,
    variant = "photo",
    dim = 0,
    key,
  } = props;
  const frameColor = dim > 0 ? lerpHex(POLAROID_FRAME_COLOR, SURFACE_COLOR, dim) : POLAROID_FRAME_COLOR;
  const captionColor = dim > 0 ? lerpHex("#1a1317", "#7a6b74", dim) : "#1a1317";
  const frameWidth = size + 28;
  const captionHeight = caption
    ? subCaption
      ? captionFontSize + 40
      : captionFontSize + 24
    : 28;
  const photoHeight = variant === "flag" ? Math.round(size * 0.66) : size;
  const frameHeight = 14 + photoHeight + 14 + captionHeight;
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        top: `${top}px`,
        left: `${left}px`,
        display: "flex",
        flexDirection: "column",
        width: `${frameWidth}px`,
        height: `${frameHeight}px`,
        padding: "14px 14px 0",
        background: frameColor,
        boxSizing: "border-box",
        transform: `rotate(${rotate}deg)`,
      },
    },
    [
      h(
        "div",
        {
          key: "frame",
          style: {
            position: "relative",
            display: "flex",
            width: `${size}px`,
            height: `${photoHeight}px`,
            background: "#1a1317",
            overflow: "hidden",
          },
        },
        [
          h("img", {
            key: "img",
            src: imgSrc,
            style: {
              width: `${size}px`,
              height: `${photoHeight}px`,
              objectFit: "cover",
              opacity: 1 - dim,
            },
          }),
          badge
            ? h(
                "div",
                {
                  key: "badge",
                  style: {
                    position: "absolute",
                    top: "10px",
                    left: "10px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "4px 10px",
                    background: badgeColor ?? "#ff66aa",
                    color: "#1a1317",
                    fontSize: "20px",
                    fontWeight: 900,
                    letterSpacing: "0.04em",
                  },
                },
                badge,
              )
            : null,
        ],
      ),
      caption
        ? h(
            "div",
            {
              key: "cap",
              style: {
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                width: `${size}px`,
                paddingTop: "10px",
              },
            },
            [
              h(
                "div",
                {
                  key: "main",
                  style: {
                    fontSize: `${captionFontSize}px`,
                    fontWeight: 900,
                    color: captionColor,
                    lineHeight: "1.0",
                    overflow: "hidden",
                    maxWidth: `${size}px`,
                  },
                },
                caption,
              ),
              subCaption
                ? h(
                    "div",
                    {
                      key: "sub",
                      style: {
                        fontSize: "16px",
                        fontWeight: 900,
                        color: "#7a6b74",
                        lineHeight: "1.0",
                        marginTop: "4px",
                      },
                    },
                    subCaption,
                  )
                : null,
            ],
          )
        : null,
    ],
  );
}

/* Dimmed avatar backdrop. Renders the country's tail-end ranked
   players as small frameless tinted avatars scattered across the
   canvas so the focal polaroids on top read as "the country's mania
   scene" rather than just 8 isolated faces. Positions/rotations are
   deterministic per-country via mulberry32 so the same country renders
   the same backdrop until the upstream rankings shift.

   The scatter is generated on a coarse grid then jittered: it
   guarantees full coverage without piling cards on each other, while
   still feeling hand-placed. */
// Linear-interpolate two #rrggbb hex colours. Used to pre-bake "dimmed"
// frame colours into solid hex so the polaroid frame stays fully
// opaque and occludes cards behind it. (Using CSS opacity on the whole
// card would let stacked cards bleed through each other.)
function lerpHex(from: string, to: string, t: number): string {
  const fr = parseInt(from.slice(1, 3), 16);
  const fg = parseInt(from.slice(3, 5), 16);
  const fb = parseInt(from.slice(5, 7), 16);
  const tr = parseInt(to.slice(1, 3), 16);
  const tg = parseInt(to.slice(3, 5), 16);
  const tb = parseInt(to.slice(5, 7), 16);
  const r = Math.round(fr + (tr - fr) * t);
  const g = Math.round(fg + (tg - fg) * t);
  const b = Math.round(fb + (tb - fb) * t);
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const SURFACE_COLOR = "#1a1620";
const POLAROID_FRAME_COLOR = "#f3ece4";
const PHOTO_BG_COLOR = "#1a1317";

function backdropAvatars(
  country: string,
  avatars: Array<{ url: string }>,
  // Scales every card's depth; below 1 pushes the whole pile further back.
  depthScale = 1,
): ReactNode[] {
  if (avatars.length === 0) return [];
  // Dense grid so coverage stays even (no large empty patches), with
  // moderate jitter so the result still reads as scattered. Cards CAN
  // overlap — that's part of the pile-of-polaroids feel — but we
  // pre-bake the frame's dimming into a solid hex colour so each card
  // fully occludes anything behind it (no bleed-through from CSS
  // alpha-blending stacked translucent cards).
  const cols = 11;
  const rows = 5;
  const cellW = WIDTH / cols;
  const cellH = HEIGHT / rows;
  const rng = mulberry32(hashString(country));
  const cells: ReactNode[] = [];
  let cursor = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const avatar = avatars[cursor % avatars.length];
      cursor++;
      // Size varies — smaller = further away, larger = closer.
      const photoSize = 56 + Math.floor(rng() * 56);
      const cardW = photoSize + 28;
      const cardH = photoSize + 14 + 28;
      // Moderate jitter (~55% of cell) keeps coverage even while
      // breaking the grid and letting cards overlap their neighbours.
      const jitterX = (rng() - 0.5) * cellW * 0.55;
      const jitterY = (rng() - 0.5) * cellH * 0.55;
      const left = c * cellW + (cellW - cardW) / 2 + jitterX;
      const top = r * cellH + (cellH - cardH) / 2 + jitterY;
      const rotate = (rng() - 0.5) * 22;
      // "Depth" drives both size (already done) and brightness here.
      // Lower depth = further back = frame fades toward the surface
      // colour, avatar fades toward photo-bg. Higher depth = closer
      // to foreground.
      const depth = (0.18 + rng() * 0.6) * depthScale;
      const frameColor = lerpHex(SURFACE_COLOR, POLAROID_FRAME_COLOR, depth);
      // Avatar opacity is applied inside the frame, on top of the dark
      // photo bg. That blends toward the photo bg (still inside the
      // card), never toward whatever's behind the frame.
      const avatarOpacity = depth;
      cells.push(
        h(
          "div",
          {
            key: `bg-${r}-${c}`,
            style: {
              position: "absolute",
              top: `${top}px`,
              left: `${left}px`,
              width: `${cardW}px`,
              height: `${cardH}px`,
              padding: "14px 14px 0",
              background: frameColor,
              boxSizing: "border-box",
              transform: `rotate(${rotate.toFixed(2)}deg)`,
              display: "flex",
            },
          },
          h(
            "div",
            {
              key: "frame",
              style: {
                display: "flex",
                width: `${photoSize}px`,
                height: `${photoSize}px`,
                background: PHOTO_BG_COLOR,
                overflow: "hidden",
              },
            },
            h("img", {
              src: avatar.url,
              style: {
                width: `${photoSize}px`,
                height: `${photoSize}px`,
                objectFit: "cover",
                opacity: avatarOpacity,
              },
            }),
          ),
        ),
      );
    }
  }
  return cells;
}

/* Sticker primitive: a flat solid-colour rectangle of text. No image,
   no caption — used for "Costa Rica", "rankings", "the mania scene" etc.
   Stuck onto the scrapbook surface alongside the polaroids with the
   same tilt mechanic so it sits in the same plane as the photo cards. */
type StickerProps = {
  text: string;
  subText?: string;
  fontSize: number;
  background: string;
  color: string;
  paddingX: number;
  paddingY: number;
  rotate: number;
  top: number;
  left: number;
  key: string;
};

function sticker(props: StickerProps) {
  const {
    text,
    subText,
    fontSize,
    background,
    color,
    paddingX,
    paddingY,
    rotate,
    top,
    left,
    key,
  } = props;
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        top: `${top}px`,
        left: `${left}px`,
        display: "flex",
        flexDirection: "column",
        padding: `${paddingY}px ${paddingX}px`,
        background,
        color,
        transform: `rotate(${rotate}deg)`,
      },
    },
    [
      h(
        "div",
        {
          key: "t",
          style: {
            fontSize: `${fontSize}px`,
            fontWeight: 900,
            lineHeight: "1.0",
            letterSpacing: "0.01em",
          },
        },
        text,
      ),
      subText
        ? h(
            "div",
            {
              key: "s",
              style: {
                fontSize: `${Math.round(fontSize * 0.22)}px`,
                fontWeight: 900,
                lineHeight: "1.0",
                marginTop: "8px",
                letterSpacing: "0.18em",
                opacity: 0.75,
              },
            },
            subText,
          )
        : null,
    ],
  );
}

/* Home layout: scrapbook scatter. The country's top players' avatars
   are pinned to the canvas as polaroids at varying tilts. A flag
   polaroid and a country/title sticker sit in the centre band so the
   identity reads without dominating. Flat #15131a paper-on-table
   surface; no gradients, glows, or radial decorations. */
async function renderHomeOg(request: Request, country: string): Promise<Response> {
  const [regularFont, heavyFont, rankings] = await Promise.all([
    getFont(request, "TrackerRound-Regular.ttf"),
    getFont(request, "TrackerRound-Heavy-v2.ttf"),
    getRankings({ data: { type: "performance", page: 1, country } }),
  ]);

  const players = rankings.ranking.slice(0, 8);
  // Backdrop pulls from positions 8..50 — the rest of the country's
  // ranked roster — so the foreground polaroids and the dimmed
  // background never show the same avatar twice.
  const backdropPlayers = rankings.ranking
    .slice(8, 50)
    .map((entry) => ({ url: entry.user.avatar_url }));
  const countryName = getCountryName(country) || country;
  const flagUrl = flagImageUrl(country);

  // Hand-tuned scatter so the centre band stays open for the country
  // sticker and the corners get filled by polaroids. Coordinates are
  // top/left of each card's bounding box pre-rotation — Satori applies
  // the rotate transform around the card's centre.
  const playerSlots: Array<{
    top: number;
    left: number;
    rotate: number;
    size: number;
  }> = [
    { top: 30, left: 30, rotate: -7, size: 150 },
    { top: 12, left: 230, rotate: 4, size: 130 },
    { top: 56, left: 980, rotate: 6, size: 150 },
    { top: 22, left: 800, rotate: -5, size: 130 },
    { top: 380, left: 60, rotate: 5, size: 140 },
    { top: 410, left: 260, rotate: -4, size: 120 },
    { top: 380, left: 880, rotate: -6, size: 140 },
    { top: 420, left: 1060, rotate: 7, size: 120 },
  ];

  const polaroids = players.map((entry, i) => {
    const slot = playerSlots[i];
    if (!slot) return null;
    return polaroid({
      key: `p-${i}`,
      imgSrc: entry.user.avatar_url,
      caption: drawnPlayerName(entry.user.id, entry.user.username),
      size: slot.size,
      rotate: slot.rotate,
      top: slot.top,
      left: slot.left,
    });
  });

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: "#1a1620",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Dimmed avatar backdrop — the rest of the country's ranked
        // roster, scattered behind the foreground polaroids.
        ...backdropAvatars(country, backdropPlayers),

        ...polaroids,

        // Flag polaroid as the focal centrepiece — country name doubles
        // as its caption so flag and label live on the same card. Larger
        // and more upright than the surrounding scatter so the eye lands
        // here first.
        polaroid({
          key: "flag-card",
          imgSrc: flagUrl,
          variant: "flag",
          caption: countryName,
          captionFontSize: 56,
          size: 320,
          rotate: -2,
          top: 130,
          left: 440,
        }),

        // Brand sticker — small, taped at the bottom-centre, tilted.
        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 22,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 14,
          paddingY: 10,
          rotate: -3,
          top: 568,
          left: 510,
        }),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Rankings layout: same scrapbook language, tighter composition. Top 3
   players' polaroids fanned out across the centre, each stamped with
   their rank and PP. The country flag polaroid + a "rankings" sticker
   complete the identity. */
async function renderRankingsOg(
  request: Request,
  country: string,
): Promise<Response> {
  const [regularFont, heavyFont, rankings] = await Promise.all([
    getFont(request, "TrackerRound-Regular.ttf"),
    getFont(request, "TrackerRound-Heavy-v2.ttf"),
    getRankings({ data: { type: "performance", page: 1, country } }),
  ]);

  const top3 = rankings.ranking.slice(0, 3);
  // Backdrop pulls from positions 3..50 — everyone else in the country's
  // ranked roster — so dimmed extras don't duplicate the fanned three.
  const backdropPlayers = rankings.ranking
    .slice(3, 50)
    .map((entry) => ({ url: entry.user.avatar_url }));
  const countryName = getCountryName(country) || country;
  const flagUrl = flagImageUrl(country);

  // Centre card (#1) is the largest and sits on top. #2 leans left,
  // #3 leans right — fanned-deck feel. PP as the sub-caption, rank as
  // a corner stamp on the photo. Render order matters: Satori uses DOM
  // order for stacking (z-index isn't supported), so #1 must be last
  // among the three cards to land on top of #2 and #3.
  const slots = [
    { rank: 2, entry: top3[1] ?? null, size: 230, rotate: -8, top: 145, left: 130 },
    { rank: 3, entry: top3[2] ?? null, size: 220, rotate: 9, top: 160, left: 830 },
    { rank: 1, entry: top3[0] ?? null, size: 280, rotate: 3, top: 110, left: 470 },
  ];

  const cards = slots
    .filter((s) => s.entry !== null)
    .map((s) =>
      polaroid({
        key: `r-${s.rank}`,
        imgSrc: s.entry!.user.avatar_url,
        caption: drawnPlayerName(s.entry!.user.id, s.entry!.user.username),
        subCaption: `${formatOgInt(s.entry!.pp)}pp`,
        size: s.size,
        rotate: s.rotate,
        top: s.top,
        left: s.left,
        badge: `#${s.rank}`,
        badgeColor: s.rank === 1 ? "#ff66aa" : "#f3ece4",
      }),
    );

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: "#1a1620",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Dimmed avatar backdrop — the rest of the country's ranked
        // roster, scattered behind the fanned polaroids.
        ...backdropAvatars(country, backdropPlayers),

        // Flag polaroid pinned bottom-left.
        polaroid({
          key: "flag",
          imgSrc: flagUrl,
          variant: "flag",
          size: 170,
          rotate: -6,
          top: 460,
          left: 70,
        }),

        ...cards,

        // "rankings" sticker, top-left corner, tilted.
        sticker({
          key: "label",
          text: "rankings",
          fontSize: 56,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 22,
          paddingY: 14,
          rotate: -4,
          top: 30,
          left: 60,
        }),

        // Country sticker bottom-right, tilted opposite for balance.
        sticker({
          key: "country",
          text: countryName,
          fontSize: 52,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 22,
          paddingY: 14,
          rotate: 4,
          top: 510,
          left: 720,
        }),

        // Tiny brand mark, taped corner.
        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#1a1317",
          color: "#7a6b74",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 50,
          left: 1010,
        }),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Snipes: one recent snipe pinned to the scrapbook. The map's cover sits on
   top as a wide photo; the sniper's polaroid is stuck over the victim's,
   which is faded back. Everyone else in the scope's recent snipes fills the
   dim backdrop. Global and regions are scopes here too, so the scope reads
   from a sticker rather than a flag. The snapshot read is observe-only: an
   OG render must never activate or warm a country. */
const SNIPES_OG_EVENT_LIMIT = 80;

async function fetchSnipesOgEvents(scope: string): Promise<SnipeEvent[]> {
  const base = getServerLiveBackendUrl();
  if (!base) return [];
  const query = new URLSearchParams({ country: scope, limit: String(SNIPES_OG_EVENT_LIMIT), observe: "1" });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MAPS_OG_LIVE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/api/snapshots/snipes?${query.toString()}`, {
      headers: bridgeAuthHeaders(),
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const snapshot = (await response.json()) as { events?: SnipeEvent[] };
    return snapshot.events ?? [];
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// The newest snipe that took a #1 spot; failing that, the newest snipe.
function pickSnipesOgHero(events: SnipeEvent[]): SnipeEvent | null {
  return events.find((event) => event.boardRank === 1 && !event.isSeeded)
    ?? events.find((event) => event.boardRank === 1)
    ?? events[0]
    ?? null;
}

async function renderSnipesOg(request: Request, scope: string): Promise<Response> {
  const [regularFont, heavyFont, events] = await Promise.all([
    getFont(request, "TrackerRound-Regular.ttf"),
    getFont(request, "TrackerRound-Heavy-v2.ttf"),
    fetchSnipesOgEvents(scope),
  ]);
  const hero = pickSnipesOgHero(events);
  if (!hero) throw new OgFallbackError(`no snipes for ${scope}`);

  const heroIds = new Set([hero.sniper.id, hero.victim.id]);
  const seen = new Set<number>();
  const backdropPlayers: Array<{ url: string }> = [];
  for (const event of events) {
    for (const player of [event.sniper, event.victim]) {
      if (heroIds.has(player.id) || seen.has(player.id)) continue;
      seen.add(player.id);
      backdropPlayers.push({ url: ogAvatarUrl(request, player.avatar_url, player.id) });
    }
  }

  const scopeName = getCountryName(scope) || scope;
  const coverW = 560;
  const coverH = Math.round(coverW / 3.6);

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        ...backdropAvatars(`snipes:${scope}`, backdropPlayers, 0.6),

        // The map, as a wide photo with its title for a caption.
        h(
          "div",
          {
            key: "map",
            style: {
              position: "absolute",
              top: "112px",
              left: "566px",
              display: "flex",
              flexDirection: "column",
              width: `${coverW + 28}px`,
              padding: "14px 14px 18px",
              background: POLAROID_FRAME_COLOR,
              boxSizing: "border-box",
              transform: "rotate(-2deg)",
            },
          },
          [
            h(
              "div",
              {
                key: "photo",
                style: {
                  display: "flex",
                  width: `${coverW}px`,
                  height: `${coverH}px`,
                  background: PHOTO_BG_COLOR,
                  overflow: "hidden",
                },
              },
              h("img", {
                src: hero.beatmapset.cover_url,
                style: { width: `${coverW}px`, height: `${coverH}px`, objectFit: "cover" },
              }),
            ),
            h(
              "div",
              {
                key: "title",
                style: {
                  display: "flex",
                  marginTop: "14px",
                  fontSize: "34px",
                  fontWeight: 900,
                  color: "#1a1317",
                  lineHeight: "1.0",
                },
              },
              clamp(hero.beatmapset.title, 30),
            ),
            h(
              "div",
              {
                key: "diff",
                style: {
                  display: "flex",
                  marginTop: "8px",
                  fontSize: "22px",
                  fontWeight: 900,
                  color: "#7a6b74",
                  lineHeight: "1.0",
                },
              },
              clamp(hero.beatmap.version, 44),
            ),
          ],
        ),

        // Victim first so the sniper's card lands on top of it.
        polaroid({
          key: "victim",
          imgSrc: ogAvatarUrl(request, hero.victim.avatar_url, hero.victim.id),
          caption: clamp(drawnPlayerName(hero.victim.id, hero.victim.username), 15),
          subCaption: hero.victimTotalScore != null ? formatOgInt(hero.victimTotalScore) : undefined,
          size: 190,
          rotate: -8,
          top: 196,
          left: 44,
          dim: 0.3,
        }),
        polaroid({
          key: "sniper",
          imgSrc: ogAvatarUrl(request, hero.sniper.avatar_url, hero.sniper.id),
          caption: clamp(drawnPlayerName(hero.sniper.id, hero.sniper.username), 15),
          subCaption: formatOgInt(hero.totalScore),
          captionFontSize: 26,
          size: 230,
          rotate: 5,
          top: 238,
          left: 222,
        }),

        hero.boardRank
          ? sticker({
              key: "rank",
              text: `#${hero.boardRank}`,
              fontSize: 72,
              background: OG_PINK,
              color: "#1a1317",
              paddingX: 22,
              paddingY: 12,
              rotate: 8,
              top: 70,
              left: 1040,
            })
          : null,

        sticker({
          key: "label",
          text: "snipes",
          fontSize: 56,
          background: OG_PINK,
          color: "#1a1317",
          paddingX: 22,
          paddingY: 14,
          rotate: -4,
          top: 36,
          left: 56,
        }),

        sticker({
          key: "scope",
          text: scopeName,
          fontSize: 52,
          background: POLAROID_FRAME_COLOR,
          color: "#1a1317",
          paddingX: 22,
          paddingY: 14,
          rotate: 3,
          top: 470,
          left: 700,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#1a1317",
          color: "#7a6b74",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 574,
          left: 1030,
        }),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Country layout: a scoreboard preview showing the top 5 of the country's
   current ranking. Generic fallback for any page that bakes
   `?country=XX` into its og:image URL without specifying a `kind`. The
   country name is the focal element; the title from the URL appears as
   a small muted caption so each page still reads distinctly.
   Description/subtitle is intentionally not rendered here — it lives in
   the HTML <meta> so the social-card body text shows it once, not
   duplicated inside the image. */
async function renderCountryOg(
  request: Request,
  country: string,
  rawTitle: string,
): Promise<Response> {
  const [regularFont, heavyFont, rankings] = await Promise.all([
    getFont(request, "TrackerRound-Regular.ttf"),
    getFont(request, "TrackerRound-Heavy-v2.ttf"),
    getRankings({ data: { type: "performance", page: 1, country } }),
  ]);

  const top5 = rankings.ranking.slice(0, 5);
  const countryName = getCountryName(country) || country;
  const flagUrl = `https://osu.ppy.sh/images/flags/${country}.png`;

  const title = clamp(rawTitle, MAX_TITLE_LEN);
  // Skip showing the title when it's just the site name (home page), so
  // we don't duplicate the brand mark that sits at the bottom already.
  const showTitle = title && title !== "Mania Tracker";

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "row",
          position: "relative",
          overflow: "hidden",
          background: "linear-gradient(135deg, #140f12 0%, #2a1a26 100%)",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        h("div", {
          key: "glow",
          style: {
            position: "absolute",
            inset: "0",
            background:
              "radial-gradient(circle at 16% 48%, rgba(255, 102, 170, 0.22) 0%, rgba(255, 102, 170, 0) 50%)",
          },
        }),

        // Left column: flag + country name + small title caption + brand mark.
        h(
          "div",
          {
            key: "left",
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              width: "520px",
              height: "100%",
              padding: "60px 40px 60px 60px",
              justifyContent: "space-between",
            },
          },
          [
            h(
              "div",
              {
                key: "top",
                style: { display: "flex", flexDirection: "column" },
              },
              [
                h("img", {
                  key: "flag",
                  src: flagUrl,
                  style: {
                    width: "200px",
                    height: "134px",
                    borderRadius: "6px",
                    objectFit: "cover",
                    border: "1px solid rgba(255,255,255,0.08)",
                    boxShadow: "0 10px 36px rgba(0,0,0,0.45)",
                    marginBottom: "28px",
                  },
                }),
                h(
                  "div",
                  {
                    key: "country",
                    style: {
                      fontSize: "78px",
                      fontWeight: 900,
                      lineHeight: "1.0",
                      marginBottom: showTitle ? "16px" : "0",
                    },
                  },
                  countryName,
                ),
                showTitle
                  ? h(
                      "div",
                      {
                        key: "title",
                        style: {
                          fontSize: "24px",
                          color: "#c7b8c1",
                          lineHeight: "1.2",
                        },
                      },
                      title,
                    )
                  : null,
              ],
            ),
            h(
              "div",
              {
                key: "brand",
                style: {
                  fontSize: "20px",
                  color: "#7a6b74",
                  letterSpacing: "0.06em",
                },
              },
              "Mania Tracker",
            ),
          ],
        ),

        // Right column: scoreboard.
        h(
          "div",
          {
            key: "right",
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              width: "680px",
              height: "100%",
              padding: "60px 60px 60px 20px",
              justifyContent: "center",
              gap: "10px",
            },
          },
          top5.length > 0
            ? top5.map((entry, idx) => scoreboardRow(entry, idx))
            : [
                h(
                  "div",
                  {
                    key: "empty",
                    style: {
                      color: "#7a6b74",
                      fontSize: "22px",
                    },
                  },
                  "no ranked mania players found",
                ),
              ],
        ),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

function scoreboardRow(
  entry: { user: { id?: number; avatar_url: string; username: string }; pp: number; global_rank: number },
  idx: number,
) {
  const rank = idx + 1;
  return h(
    "div",
    {
      key: `row-${idx}`,
      style: {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: "18px",
        padding: "12px 18px",
        borderRadius: "12px",
        background: rank === 1 ? "rgba(255,102,170,0.09)" : "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.05)",
        height: "78px",
      },
    },
    [
      h(
        "div",
        {
          key: "pos",
          style: {
            fontSize: "28px",
            fontWeight: 900,
            color: rank === 1 ? "#ff66aa" : "#8a7a82",
            width: "46px",
            textAlign: "right",
          },
        },
        `#${rank}`,
      ),
      h(
        "div",
        {
          key: "avatar",
          style: {
            width: "48px",
            height: "48px",
            borderRadius: "10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#1a1317",
            border: "1px solid rgba(255,255,255,0.08)",
            boxSizing: "border-box",
            flexShrink: 0,
          },
        },
        h("img", {
          src: entry.user.avatar_url,
          style: {
            width: "46px",
            height: "46px",
            borderRadius: "9px",
            objectFit: "cover",
          },
        }),
      ),
      h(
        "div",
        {
          key: "name",
          style: {
            flex: "1",
            fontSize: "26px",
            fontWeight: 900,
            color: "#ffffff",
            overflow: "hidden",
            minWidth: "0",
          },
        },
        drawnPlayerName(entry.user.id, entry.user.username),
      ),
      h(
        "div",
        {
          key: "pp",
          style: {
            fontSize: "24px",
            fontWeight: 900,
            color: rank === 1 ? "#ff66aa" : "#e8e3ec",
          },
        },
        `${Math.round(entry.pp).toLocaleString("en-US")}pp`,
      ),
    ],
  );
}

/* Palette for the default card. The rest of the OG layouts inline
   these hex values; they only get names here because the playfield
   helper below needs them in a few places. */
const OG_PINK = "#ff66aa";

// The site's own note shapes, the same paths as public/images/notes/mania-*.svg
// draw on the home page. Drawn inline so the card has no asset dependency.
const MANIA_ARROW_PATHS = [
  "M6 17.5h20a6.5 6.5 0 0 1 0 13H6a6.5 6.5 0 0 1 0-13Z",
  "M18.8 2.8a6.5 6.5 0 0 1 9.2 0l17.2 17.2a6.5 6.5 0 0 1 0 9.2L28 46.2a6.5 6.5 0 0 1-9.2-9.2L31.5 24 18.8 11.8a6.5 6.5 0 0 1 0-9Z",
];

type LaneNoteKind = "arrow" | "bar" | "circle";

/* One note shape in a square box. Alpha rides the wrapper rather than the
   fill: the arrow is two overlapping paths, and a translucent fill doubles
   up where the shaft meets the head. */
function laneNote(props: {
  key: string;
  kind: LaneNoteKind;
  size: number;
  color: string;
  opacity?: number;
  rotate?: number;
  left: number;
  top: number;
}) {
  const { key, kind, size, color, opacity = 1, rotate = 0, left, top } = props;
  const inner =
    kind === "arrow"
      ? MANIA_ARROW_PATHS.map((d, i) => h("path", { key: `p-${i}`, d, fill: color }))
      : kind === "bar"
        ? [h("rect", { key: "r", x: 4, y: 16, width: 40, height: 16, rx: 6, fill: color })]
        : [h("circle", { key: "c", cx: 24, cy: 24, r: 18, fill: color })];
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        left: `${left}px`,
        top: `${top}px`,
        width: `${size}px`,
        height: `${size}px`,
        display: "flex",
        opacity,
        transform: `rotate(${rotate}deg)`,
      },
    },
    h("svg", { viewBox: "0 0 48 48", width: size, height: size }, inner),
  );
}

/* The lockup as the site header draws it: the mania mode glyph from the
   osu-extra font in pink, then the lowercase Tracker Round wordmark with the
   second word in pink. The whole group is what flex centres, as in the
   header; centring the words alone left the glyph hanging too far out. */
function brandLockup(key: string, top: number, fontSize: number) {
  const glyphSize = Math.round(fontSize * 0.88);
  const gap = Math.round(fontSize * 0.22);
  const word = (text: string, color?: string) =>
    h(
      "div",
      {
        key: text,
        style: {
          display: "flex",
          marginLeft: `${gap}px`,
          fontSize: `${fontSize}px`,
          fontWeight: 900,
          lineHeight: 1,
          letterSpacing: "-0.01em",
          ...(color ? { color } : {}),
        },
      },
      text,
    );
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        left: "0px",
        top: `${top}px`,
        width: `${WIDTH}px`,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
      },
    },
    [
      h(
        "div",
        {
          key: "glyph",
          style: {
            display: "flex",
            fontFamily: '"osu-extra"',
            fontSize: `${glyphSize}px`,
            lineHeight: 1,
            color: OG_PINK,
          },
        },
        "\ue802",
      ),
      word("mania"),
      word("tracker", OG_PINK),
    ],
  );
}

const DEFAULT_OG_LANES = 8;
const DEFAULT_OG_NOTE_SIZE = 92;

// The site's page background, --color-osu-b6 at the default theme
// (hsl 333 10% 10%), so the card matches the header it is quoting.
const DEFAULT_OG_SURFACE = "#1c171a";

// Where each note sits: lane index, centre y, shape, colour, alpha and
// rotation. Hand-placed rather than scattered so the middle band stays
// clear for the lockup, pink lands on both halves, and no two heavy notes
// sit in the same lane.
const DEFAULT_OG_NOTES: Array<{
  lane: number;
  y: number;
  kind: LaneNoteKind;
  color: string;
  opacity?: number;
  rotate?: number;
}> = [
  { lane: 0, y: 118, kind: "arrow", color: "#ffffff", opacity: 0.16, rotate: 90 },
  { lane: 1, y: 48, kind: "bar", color: "#ffffff" },
  { lane: 2, y: 150, kind: "circle", color: OG_PINK, opacity: 0.38 },
  { lane: 3, y: 80, kind: "arrow", color: OG_PINK },
  { lane: 4, y: 140, kind: "bar", color: "#ffffff", opacity: 0.16 },
  { lane: 5, y: 40, kind: "arrow", color: "#ffffff", rotate: 180 },
  { lane: 6, y: 120, kind: "circle", color: "#ffffff", opacity: 0.55 },
  { lane: 7, y: 60, kind: "bar", color: OG_PINK, opacity: 0.38 },
  { lane: 0, y: 500, kind: "circle", color: "#ffffff" },
  { lane: 1, y: 580, kind: "arrow", color: OG_PINK, opacity: 0.38, rotate: -90 },
  { lane: 2, y: 470, kind: "bar", color: "#ffffff", opacity: 0.16 },
  { lane: 3, y: 560, kind: "circle", color: "#ffffff", opacity: 0.16 },
  { lane: 4, y: 490, kind: "arrow", color: "#ffffff", rotate: 90 },
  { lane: 5, y: 590, kind: "bar", color: OG_PINK },
  { lane: 6, y: 520, kind: "arrow", color: "#ffffff", opacity: 0.16 },
  { lane: 7, y: 470, kind: "circle", color: OG_PINK, opacity: 0.38 },
];

/* Default layout: shown when nobody has selected a country (bare site
   URL). It quotes the site rather than inventing a brand for the
   preview: the header lockup every page opens with, centred, over eight
   faint lanes with the home page's own note shapes falling upright in
   them. The site is named once; the platform already shows the URL.
   Deliberately not the scrapbook language of the country/player cards,
   and it takes no upstream data, so the most-shared card of the site
   never waits on the osu! API.

   Bump OG_IMAGE_VERSION in src/lib/seo.ts when this layout changes.
*/
async function renderDefaultBrandOg(request: Request): Promise<Response> {
  const [[regularFont, heavyFont], extraFont] = await Promise.all([
    loadOgFonts(request),
    getFont(request, "extra.ttf"),
  ]);

  const laneWidth = WIDTH / DEFAULT_OG_LANES;
  const size = DEFAULT_OG_NOTE_SIZE;
  const LOCKUP_FONT_SIZE = 104;

  const dividers = Array.from({ length: DEFAULT_OG_LANES - 1 }, (_, i) =>
    h("div", {
      key: `lane-${i}`,
      style: {
        position: "absolute",
        left: `${Math.round((i + 1) * laneWidth)}px`,
        top: "0px",
        width: "1px",
        height: `${HEIGHT}px`,
        background: "rgba(255,255,255,0.05)",
      },
    }),
  );

  const notes = DEFAULT_OG_NOTES.map((note, i) =>
    laneNote({
      key: `note-${i}`,
      kind: note.kind,
      size,
      color: note.color,
      opacity: note.opacity,
      rotate: note.rotate,
      left: Math.round(note.lane * laneWidth + laneWidth / 2 - size / 2),
      top: Math.round(note.y - size / 2),
    }),
  );

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: DEFAULT_OG_SURFACE,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        ...dividers,
        ...notes,
        brandLockup("lockup", Math.round((HEIGHT - LOCKUP_FONT_SIZE) / 2) - 6, LOCKUP_FONT_SIZE),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: [
        ...ogFontList(regularFont, heavyFont),
        { name: "osu-extra", data: extraFont, style: "normal", weight: 400 },
      ],
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Recommendations layout (the page was the farm helper until 2026-09-30):
   one paper list shaped like the page's own rows, with the title sticker
   pinned over its top-left corner. Rows mix the two things the page hands
   out: pp gains with their reason chip (missing / improve in the app's
   accent colours) and skill picks with their MSD and skillset, one on DT.
   Covers are real farmed-map art; title and artist stay abstract bars.
   Behind it sits a heavily dimmed mosaic of farmed-map covers (the maps
   snapshot's farmed tab); with no farmed data the card renders on the flat
   surface and the thumbnails as dark blocks. */
function recommendationRow(props: {
  rank: number;
  cover: string | null;
  titleBarWidth: number;
  subBarWidth: number;
  chip: { text: string; background: string } | null;
  value: string;
  label: string | null;
  last: boolean;
  key: string;
}) {
  const { rank, cover, titleBarWidth, subBarWidth, chip, value, label, last, key } = props;
  return h(
    "div",
    {
      key,
      style: {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        padding: "14px 0",
        gap: "20px",
        borderBottom: last ? "none" : "2px solid #e2d8cd",
      },
    },
    [
      h(
        "div",
        { key: "rank", style: { display: "flex", width: "28px", justifyContent: "flex-end", fontSize: "26px", fontWeight: 900, color: "#9a8f86" } },
        String(rank),
      ),
      h(
        "div",
        { key: "thumb", style: { display: "flex", width: "112px", height: "63px", background: PHOTO_BG_COLOR, overflow: "hidden", flexShrink: 0 } },
        cover ? h("img", { src: cover, style: { width: "112px", height: "63px", objectFit: "cover" } }) : null,
      ),
      h(
        "div",
        { key: "bars", style: { display: "flex", flexDirection: "column", gap: "12px", width: "300px", flexShrink: 0 } },
        [
          h("div", { key: "title", style: { display: "flex", width: `${titleBarWidth}px`, height: "16px", borderRadius: "8px", background: "#cfc4b8" } }),
          h("div", { key: "sub", style: { display: "flex", width: `${subBarWidth}px`, height: "12px", borderRadius: "6px", background: "#ddd3c8" } }),
        ],
      ),
      chip
        ? h(
            "div",
            {
              key: "chip",
              style: { display: "flex", padding: "6px 12px", background: chip.background, color: "#1a1317", fontSize: "24px", fontWeight: 900, lineHeight: "1.0" },
            },
            chip.text,
          )
        : null,
      h(
        "div",
        { key: "value", style: { display: "flex", flexDirection: "column", alignItems: "flex-end", marginLeft: "auto", flexShrink: 0 } },
        [
          h("div", { key: "num", style: { fontSize: "44px", fontWeight: 900, color: "#1a1317", lineHeight: "1.0" } }, value),
          label
            ? h("div", { key: "label", style: { marginTop: "4px", fontSize: "20px", fontWeight: 900, color: "#8a7f76", lineHeight: "1.0" } }, label)
            : null,
        ],
      ),
    ],
  );
}

/* The card behind a shared /collections/<slug> link: the collection's own cover
   collage as the backdrop, its title, who built it, and how much is in it.
   Keyed on the collection id rather than the title, since a rename keeps the
   link and should re-mint the image. */
interface CollectionOgData {
  title: string;
  description: string | null;
  memberCount: number;
  keyCount: number | null;
  favouriteCount: number;
  tags: string[];
  coverSetIds: number[];
  owner: { userId: number; username: string; avatarUrl: string | null };
}

async function fetchCollectionForOg(base: string, id: string): Promise<CollectionOgData | null> {
  // Bridge-gated like every /api/map-collections route; this runs on our own
  // server, which is the only caller that credential is for.
  const response = await fetch(
    `${base}/api/map-collections/get?id=${encodeURIComponent(id)}`,
    { headers: bridgeAuthHeaders() },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new OgFallbackError(`collection ${response.status}`);
  const body = (await response.json()) as { ok?: boolean; collection?: CollectionOgData };
  return body.ok && body.collection ? body.collection : null;
}

async function renderCollectionOg(request: Request, id: string): Promise<Response> {
  const base = getServerLiveBackendUrl();
  if (!base) throw new OgFallbackError("live backend not configured");
  const [[regularFont, heavyFont], collection] = await Promise.all([
    loadOgFonts(request),
    fetchCollectionForOg(base, id),
  ]);
  if (!collection) throw new OgFallbackError(`no collection ${id}`);

  // The collage is the collection's own covers, stretched across the card and
  // dimmed to texture. One cover fills it; three split it into columns.
  const covers = collection.coverSetIds.slice(0, 3);
  const columnWidth = covers.length > 0 ? WIDTH / covers.length : WIDTH;
  const facts = [
    `${collection.memberCount} ${collection.memberCount === 1 ? "map" : "maps"}`,
    collection.keyCount != null ? `${collection.keyCount}K` : "",
    collection.favouriteCount > 0 ? `${collection.favouriteCount} likes` : "",
  ].filter(Boolean).join("  ·  ");
  const blurb = (collection.description ?? "").replace(/\s+/g, " ").trim().slice(0, 120);

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        h(
          "div",
          { key: "covers", style: { position: "absolute", inset: "0", display: "flex", flexDirection: "row" } },
          covers.map((setId) =>
            h("img", {
              key: `cover-${setId}`,
              src: `https://assets.ppy.sh/beatmaps/${setId}/covers/cover@2x.jpg`,
              style: { width: `${columnWidth}px`, height: `${HEIGHT}px`, objectFit: "cover", opacity: 0.42 },
            }),
          ),
        ),
        // Satori has no `inset` support, so the scrim is sized explicitly.
        h("div", {
          key: "scrim",
          style: {
            position: "absolute",
            top: "0",
            left: "0",
            width: `${WIDTH}px`,
            height: `${HEIGHT}px`,
            display: "flex",
            background: "linear-gradient(180deg, rgba(20,16,24,0.55) 0%, rgba(20,16,24,0.88) 55%, rgba(20,16,24,0.97) 100%)",
          },
        }),
        h(
          "div",
          {
            key: "body",
            style: {
              position: "absolute",
              top: "0",
              left: "0",
              width: `${WIDTH}px`,
              height: `${HEIGHT}px`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
              padding: "64px 72px",
            },
          },
          [
            h(
              "div",
              {
                key: "kicker",
                style: {
                  display: "flex",
                  fontSize: "22px",
                  letterSpacing: "4px",
                  textTransform: "uppercase",
                  color: "#ff8ec2",
                  marginBottom: "14px",
                },
              },
              "map collection",
            ),
            h(
              "div",
              { key: "title", style: { display: "flex", fontSize: collection.title.length > 34 ? "58px" : "74px", fontWeight: 900, lineHeight: 1.05 } },
              collection.title.slice(0, 64),
            ),
            blurb
              ? h(
                  "div",
                  { key: "blurb", style: { display: "flex", marginTop: "16px", fontSize: "26px", color: "rgba(255,255,255,0.78)", lineHeight: 1.3 } },
                  blurb,
                )
              : null,
            h(
              "div",
              { key: "meta", style: { display: "flex", alignItems: "center", marginTop: "26px", gap: "16px" } },
              [
                h("img", {
                  key: "avatar",
                  src: ogAvatarUrl(request, collection.owner.avatarUrl, collection.owner.userId),
                  style: { width: "48px", height: "48px", borderRadius: "24px" },
                }),
                h(
                  "div",
                  { key: "by", style: { display: "flex", fontSize: "28px", fontWeight: 700 } },
                  drawnPlayerName(collection.owner.userId, collection.owner.username),
                ),
                h(
                  "div",
                  { key: "facts", style: { display: "flex", fontSize: "26px", color: "rgba(255,255,255,0.7)" } },
                  facts,
                ),
              ],
            ),
          ],
        ),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

async function renderFarmHelperOg(request: Request): Promise<Response> {
  // Farmed-map covers for the backdrop. The tool itself is global, but
  // farmed data is per-country; CR (the project's home scene) seeds the
  // texture. Purely decorative, so a missing pool just means no backdrop.
  const [[regularFont, heavyFont], pool] = await Promise.all([
    loadOgFonts(request),
    fetchMapsOgPoolFromLiveBackend("CR", "farmed"),
  ]);

  let mosaic: ReactNode = null;
  if (pool && pool.covers.length > 0) {
    const rng = mulberry32(hashString("farm-helper"));
    const picked = shuffle(pool.covers, rng).slice(0, MAPS_MOSAIC_COUNT);
    while (picked.length < MAPS_MOSAIC_COUNT && pool.covers.length > 0) {
      picked.push(...shuffle(pool.covers, rng).slice(0, MAPS_MOSAIC_COUNT - picked.length));
    }
    mosaic = h(
      "div",
      {
        key: "mosaic",
        style: {
          position: "absolute",
          inset: "0",
          display: "flex",
          flexDirection: "column",
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
        },
      },
      Array.from({ length: MAPS_MOSAIC_ROWS }, (_, r) =>
        h(
          "div",
          {
            key: `row-${r}`,
            style: {
              display: "flex",
              flexDirection: "row",
              width: `${WIDTH}px`,
              height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
            },
          },
          Array.from({ length: MAPS_MOSAIC_COLS }, (_, c) => {
            const cover = picked[r * MAPS_MOSAIC_COLS + c] ?? null;
            return h(
              "div",
              {
                key: `cell-${r}-${c}`,
                style: {
                  display: "flex",
                  width: `${WIDTH / MAPS_MOSAIC_COLS}px`,
                  height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
                  overflow: "hidden",
                },
              },
              cover
                ? h("img", {
                    src: cover,
                    style: {
                      width: `${WIDTH / MAPS_MOSAIC_COLS}px`,
                      height: `${HEIGHT / MAPS_MOSAIC_ROWS}px`,
                      objectFit: "cover",
                      // Low opacity over the dark surface keeps the art
                      // as texture, not content.
                      opacity: 0.12,
                    },
                  })
                : null,
            );
          }),
        ),
      ),
    );
  }

  // Reason colours mirror REASON_META in src/routes/recommendations.tsx
  // (osu-blue, osu-green-light); DT is the site's mod-badge purple.
  const covers = pool ? shuffle(pool.covers, mulberry32(hashString("recommendations"))).slice(0, 4) : [];
  const rows = [
    { chip: { text: "missing", background: "#66ccff" }, value: "+41pp", label: null, titleBarWidth: 250, subBarWidth: 160 },
    { chip: { text: "DT", background: "#c79bff" }, value: "21.94", label: "tech", titleBarWidth: 210, subBarWidth: 180 },
    { chip: { text: "improve", background: "#b3d944" }, value: "+24pp", label: null, titleBarWidth: 280, subBarWidth: 140 },
    { chip: null, value: "21.90", label: "stream", titleBarWidth: 240, subBarWidth: 170 },
  ];

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Dimmed farmed-map cover mosaic (when available).
        mosaic,

        // The list, one paper sheet.
        h(
          "div",
          {
            key: "list",
            style: {
              position: "absolute",
              top: "176px",
              left: "236px",
              display: "flex",
              flexDirection: "column",
              width: "880px",
              padding: "22px 36px 8px",
              background: "#f3ece4",
              boxSizing: "border-box",
              transform: "rotate(0.8deg)",
            },
          },
          rows.map((row, i) =>
            recommendationRow({
              key: `row-${i}`,
              rank: i + 1,
              cover: covers[i] ?? null,
              titleBarWidth: row.titleBarWidth,
              subBarWidth: row.subBarWidth,
              chip: row.chip,
              value: row.value,
              label: row.label,
              last: i === rows.length - 1,
            }),
          ),
        ),

        // Title sticker pinned over the list's top-left corner.
        sticker({
          key: "title",
          text: "recommendations",
          subText: "MAPS WORTH PLAYING",
          fontSize: 64,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 28,
          paddingY: 20,
          rotate: -2,
          top: 76,
          left: 80,
        }),

        // Small brand mark, bottom-left corner.
        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 560,
          left: 84,
        }),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Maps search layout: the global catalog's search tab. A paper search
   bar with a typed query and caret, three result-row cards with real
   cover thumbnails (title/artist stay abstract bars — no fake beatmap
   names), and the search tab's filter chips as small stickers. Cover
   art comes from the same maps snapshot pool the other cards use;
   missing pool just means dark thumbnail blocks. */
function magnifierDataUrl(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="40" cy="40" r="26" fill="none" stroke="${color}" stroke-width="11"/><line x1="60" y1="60" x2="88" y2="88" stroke="${color}" stroke-width="13" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function searchResultRow(props: {
  cover: string | null;
  titleBarWidth: number;
  subBarWidth: number;
  stars: string;
  keymode: string;
  keymodeColor: string;
  rotate: number;
  top: number;
  left: number;
  key: string;
}) {
  const { cover, titleBarWidth, subBarWidth, stars, keymode, keymodeColor, rotate, top, left, key } = props;
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        top: `${top}px`,
        left: `${left}px`,
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        width: "660px",
        padding: "16px 22px",
        background: "#f3ece4",
        boxSizing: "border-box",
        transform: `rotate(${rotate}deg)`,
        gap: "20px",
      },
    },
    [
      h(
        "div",
        {
          key: "thumb",
          style: {
            display: "flex",
            width: "128px",
            height: "72px",
            background: PHOTO_BG_COLOR,
            overflow: "hidden",
            flexShrink: 0,
          },
        },
        cover
          ? h("img", {
              src: cover,
              style: { width: "128px", height: "72px", objectFit: "cover" },
            })
          : null,
      ),
      // Abstract title + artist bars, farm-helper style: honest
      // placeholders instead of invented beatmap names.
      h(
        "div",
        {
          key: "bars",
          style: {
            display: "flex",
            flexDirection: "column",
            flex: "1",
            gap: "12px",
          },
        },
        [
          h("div", {
            key: "title",
            style: { display: "flex", width: `${titleBarWidth}px`, height: "16px", borderRadius: "8px", background: "#cfc4b8" },
          }),
          h("div", {
            key: "sub",
            style: { display: "flex", width: `${subBarWidth}px`, height: "12px", borderRadius: "6px", background: "#ddd3c8" },
          }),
        ],
      ),
      h(
        "div",
        {
          key: "stars",
          style: {
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: "6px",
            flexShrink: 0,
          },
        },
        [
          h("img", { key: "icon", src: starDataUrl("#b3830f"), style: { width: "22px", height: "22px" } }),
          h("div", { key: "num", style: { fontSize: "24px", fontWeight: 900, color: "#1a1317" } }, stars),
        ],
      ),
      h(
        "div",
        {
          key: "keys",
          style: {
            display: "flex",
            padding: "5px 12px",
            background: keymodeColor,
            color: "#1a1317",
            fontSize: "22px",
            fontWeight: 900,
            lineHeight: "1.0",
            flexShrink: 0,
          },
        },
        keymode,
      ),
    ],
  );
}

async function renderMapsSearchOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);

  // The real top results for "chordjack 4k" (playcount sort): covers and star
  // ratings are the genuine maps, so the example search holds up to scrutiny.
  // The bars still stand in for title/artist, farm-helper style.
  const rows = [
    // davay rasskazhem (ily Frenchcore Remix) [4K] d-_-b
    { cover: "https://assets.ppy.sh/beatmaps/2087660/covers/cover@2x.jpg", stars: "5.47", keymode: "4K", keymodeColor: "#66ccff", titleBarWidth: 260, subBarWidth: 170, rotate: -1.0, top: 178, left: 440 },
    // tp na ame [4K] krip kripochek
    { cover: "https://assets.ppy.sh/beatmaps/2004998/covers/cover@2x.jpg", stars: "5.26", keymode: "4K", keymodeColor: "#66ccff", titleBarWidth: 220, subBarWidth: 190, rotate: 0.9, top: 316, left: 470 },
    // 166 - Suzuya Homerarete Nobiru Type Nandesu. [4K] Hydria's Insane
    { cover: "https://assets.ppy.sh/beatmaps/717834/covers/cover@2x.jpg", stars: "4.04", keymode: "4K", keymodeColor: "#66ccff", titleBarWidth: 280, subBarWidth: 150, rotate: -0.7, top: 454, left: 450 },
  ];

  // Filter-chip stickers on the left rail: the real search filters.
  const chips = [
    { text: "4K", background: "#66ccff", top: 250, left: 96, rotate: -5 },
    { text: "7K", background: "#c98bff", top: 252, left: 196, rotate: 4 },
    { text: "ranked", background: "#f3ece4", top: 330, left: 110, rotate: -3 },
    { text: "loved", background: "#ff99cc", top: 402, left: 150, rotate: 5 },
  ];

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Search bar: paper card with magnifier, typed query, and caret.
        h(
          "div",
          {
            key: "searchbar",
            style: {
              position: "absolute",
              top: "48px",
              left: "440px",
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              width: "680px",
              padding: "20px 26px",
              background: "#f3ece4",
              boxSizing: "border-box",
              transform: "rotate(-1.2deg)",
              gap: "18px",
            },
          },
          [
            h("img", { key: "mag", src: magnifierDataUrl("#1a1317"), style: { width: "38px", height: "38px" } }),
            h(
              "div",
              { key: "query", style: { fontSize: "36px", fontWeight: 900, color: "#1a1317", lineHeight: "1.0" } },
              "chordjack 4k",
            ),
            h("div", {
              key: "caret",
              style: { display: "flex", width: "6px", height: "40px", background: "#ff66aa" },
            }),
          ],
        ),

        ...rows.map((row, i) =>
          searchResultRow({
            key: `row-${i}`,
            cover: row.cover,
            titleBarWidth: row.titleBarWidth,
            subBarWidth: row.subBarWidth,
            stars: row.stars,
            keymode: row.keymode,
            keymodeColor: row.keymodeColor,
            rotate: row.rotate,
            top: row.top,
            left: row.left,
          }),
        ),

        ...chips.map((chip, i) =>
          sticker({
            key: `chip-${i}`,
            text: chip.text,
            fontSize: 26,
            background: chip.background,
            color: "#1a1317",
            paddingX: 14,
            paddingY: 10,
            rotate: chip.rotate,
            top: chip.top,
            left: chip.left,
          }),
        ),

        // Title sticker, top-left.
        sticker({
          key: "title",
          text: "map search",
          subText: "EVERY RANKED MANIA MAP",
          fontSize: 58,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 26,
          paddingY: 18,
          rotate: -3,
          top: 60,
          left: 60,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 560,
          left: 74,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Maps collections layout: three stacks of cover cards, one per pattern
   collection, labelled with real pattern archetypes and star buckets
   (the collections tab's actual grouping). Each stack is two tilted
   backing covers under a captioned polaroid, so it reads as "sets of
   maps" at a glance. */
function collectionStack(props: {
  covers: Array<string | null>;
  label: string;
  bucket: string;
  badge?: string;
  badgeColor?: string;
  top: number;
  left: number;
  key: string;
}) {
  const { covers, label, bucket, badge, badgeColor, top, left, key } = props;
  const backSize = 210;
  const backHeight = Math.round(backSize * 0.56);
  const back = (cover: string | null, dx: number, dy: number, rotate: number, backKey: string) =>
    h(
      "div",
      {
        key: backKey,
        style: {
          position: "absolute",
          top: `${top + dy}px`,
          left: `${left + dx}px`,
          display: "flex",
          width: `${backSize + 20}px`,
          height: `${backHeight + 20}px`,
          padding: "10px",
          background: POLAROID_FRAME_COLOR,
          boxSizing: "border-box",
          transform: `rotate(${rotate}deg)`,
        },
      },
      h(
        "div",
        { style: { display: "flex", width: `${backSize}px`, height: `${backHeight}px`, background: PHOTO_BG_COLOR, overflow: "hidden" } },
        cover
          ? h("img", { src: cover, style: { width: `${backSize}px`, height: `${backHeight}px`, objectFit: "cover" } })
          : null,
      ),
    );

  return [
    back(covers[1] ?? null, -26, 26, -7, `${key}-b1`),
    back(covers[2] ?? null, 60, 40, 6, `${key}-b2`),
    polaroid({
      key: `${key}-front`,
      imgSrc: covers[0] ?? "",
      variant: "flag",
      caption: label,
      subCaption: bucket,
      captionFontSize: 30,
      size: 250,
      rotate: -1.5,
      top,
      left,
      badge,
      badgeColor,
    }),
  ];
}

async function renderMapsCollectionsOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);

  // Three real collections (pattern x keymode x dan bucket), each stack built
  // from actual member covers of that collection, so the card's example
  // groupings hold up to scrutiny.
  const stacks = [
    {
      // Jumpstream · 4K · 7-8 dan
      label: "jumpstream",
      bucket: "4K · 7-8 dan",
      covers: [
        "https://assets.ppy.sh/beatmaps/420394/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/2203988/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/1629872/covers/cover@2x.jpg",
      ],
      top: 200,
      left: 96,
    },
    {
      // Chordjack · 4K · 9-10 dan
      label: "chordjack",
      bucket: "4K · 9-10 dan",
      covers: [
        "https://assets.ppy.sh/beatmaps/1108344/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/2024519/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/500905/covers/cover@2x.jpg",
      ],
      top: 168,
      left: 470,
      badge: "40 maps",
      badgeColor: "#ff66aa",
    },
    {
      // LN · 7K · 7-8 dan
      label: "long notes",
      bucket: "7K · 7-8 dan",
      covers: [
        "https://assets.ppy.sh/beatmaps/1192129/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/1052801/covers/cover@2x.jpg",
        "https://assets.ppy.sh/beatmaps/686472/covers/cover@2x.jpg",
      ],
      top: 212,
      left: 844,
    },
  ];

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        ...stacks.flatMap((stack, i) =>
          collectionStack({
            key: `stack-${i}`,
            covers: stack.covers,
            label: stack.label,
            bucket: stack.bucket,
            badge: stack.badge,
            badgeColor: stack.badgeColor,
            top: stack.top,
            left: stack.left,
          }),
        ),

        sticker({
          key: "title",
          text: "collections",
          subText: "MANIA MAPS BY PATTERN AND DAN",
          fontSize: 58,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 26,
          paddingY: 18,
          rotate: -3,
          top: 44,
          left: 60,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: 2,
          top: 566,
          left: 1006,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Card packs layout: a hand of five mini maniacards fanned out, one per
   rarity tier, using the real tier gradients + triangle texture from
   the in-app card (that colour ramp IS the tier identity). The player
   slot on each card is a "?" — you don't know who you'll pull until
   you tear the pack open. */
/* Badge tile + mania glyph baked into one padded SVG. Satori can clip image
   contents strangely inside rotated cards; the extra transparent margin gives
   that clipping room so the rounded badge corners and real glyph survive. */
function packBadgeDataUrl(): string {
  const scale = (52 / 1080).toFixed(5);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">` +
    `<rect x="21.5" y="21.5" width="85" height="85" rx="20" fill="#000000" fill-opacity="0.22" stroke="#ffffff" stroke-opacity="0.34" stroke-width="3"/>` +
    `<g transform="translate(38,38) scale(${scale}) translate(40,40) matrix(1,0,0,-1,0,860)"><path d="${MANIA_GLYPH_D}" fill="#ffffff"/></g>` +
    `</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function packBadge(key: string) {
  return h("img", {
    key,
    src: packBadgeDataUrl(),
    style: { position: "absolute", top: "8px", left: "8px", width: "64px", height: "64px" },
  });
}

function packCard(props: {
  tier: ManiaCardTier;
  rotate: number;
  top: number;
  left: number;
  key: string;
}) {
  const { tier, rotate, top, left, key } = props;
  const style = MANIA_TIER_STYLES[tier];
  const cosmic = getCosmicTierPalette(tier);
  const W = 220;
  const H = 312;
  // Keep images as direct children of the rotated card. Nested images drift
  // under Satori transforms, while direct images stay anchored.
  return h(
    "div",
    {
      key,
      style: {
        position: "absolute",
        top: `${top}px`,
        left: `${left}px`,
        display: "flex",
        width: `${W}px`,
        height: `${H}px`,
        borderRadius: "16px",
        border: "3px solid rgba(255,255,255,0.30)",
        boxSizing: "border-box",
        background: cosmic ? "#000000" : style.badgeGradient,
        overflow: "hidden",
        transform: `rotate(${rotate}deg)`,
        boxShadow: `0 0 34px ${style.glowColor}`,
      },
    },
    [
      // Same swap the full card makes: the cosmic tiers get their starfield
      // front instead of the tier gradient and its triangle flecks.
      h("img", {
        key: "tris",
        src: cosmic ? cosmicBackgroundDataUrl(cosmic) : triangleOverlayDataUrl(W, H),
        style: { position: "absolute", top: "0", left: "0", width: `${W}px`, height: `${H}px` },
      }),
      // Mini mode badge + blank name plate, echoing the full card's header.
      packBadge("badge"),
      h("div", {
        key: "plate",
        style: {
          position: "absolute",
          top: "29px",
          left: "74px",
          width: "124px",
          height: "22px",
          borderRadius: "7px",
          background: "rgba(0,0,0,0.32)",
        },
      }),
      // Mystery player slot.
      h(
        "div",
        {
          key: "slot",
          style: {
            position: "absolute",
            top: "78px",
            left: "30px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: "160px",
            height: "150px",
            borderRadius: "12px",
            background: "rgba(0,0,0,0.28)",
            border: "3px solid rgba(255,255,255,0.16)",
            boxSizing: "border-box",
          },
        },
        h(
          "div",
          { style: { fontSize: "84px", fontWeight: 900, color: "rgba(255,255,255,0.55)", lineHeight: "1.0" } },
          "?",
        ),
      ),
      // No tier labels: naming the top card gives away a rarity the packs
      // page never spoils before you open one. The ramp is carried by the
      // colours alone.
    ],
  );
}

async function renderPacksOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);

  // Rarity ramp fanned left to right (five of the ten tiers, in
  // order), unlabelled: the colours carry the ramp and nothing names the
  // rarity on top. Tilts stay within ~7deg: Satori offsets images inside
  // rotated subtrees proportionally to the angle, so steeper fans smear
  // the badge art off the cards.
  const fan: Array<{ tier: ManiaCardTier; rotate: number; top: number; left: number }> = [
    { tier: "common", rotate: -7, top: 200, left: 548 },
    { tier: "rare", rotate: -3.5, top: 176, left: 654 },
    { tier: "legendary", rotate: 0, top: 164, left: 760 },
    { tier: "ascendant", rotate: 3.5, top: 176, left: 866 },
    { tier: "worldClass", rotate: 7, top: 200, left: 950 },
  ];

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        ...fan.map((slot, i) =>
          packCard({
            key: `card-${i}`,
            tier: slot.tier,
            rotate: slot.rotate,
            top: slot.top,
            left: slot.left,
          }),
        ),

        // Pack sizes differ per pack type, so the sticker stays a title:
        // no count, and no rarity legend under it.
        sticker({
          key: "title",
          text: "card packs",
          fontSize: 72,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 30,
          paddingY: 22,
          rotate: -2,
          // Dropping the subtitle shortens the sticker by 24px; half that
          // keeps the title on the centre line it sat on before.
          top: 248,
          left: 70,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 560,
          left: 74,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Skins layout: the falling-note rain from the skins page frozen
   mid-fall. The scatter reuses the sprites ManiaRain drops, at mixed
   sizes and opacities for depth, two of them stretched into long notes
   (rounded body trailing above the head, ManiaRain's LN shape), plus a
   few colour-matched streaks so the fall still reads in a still. */
interface SkinsOgNote {
  img: string; // file name under /images/notes, without extension
  x: number; // centre of the note head on the canvas
  y: number;
  size: number; // head box; bars draw at ManiaRain's 1.4w x 0.3h of this
  rotate?: number;
  opacity: number;
  lnHeight?: number; // long note: body extends this far above the head
  trail?: string; // motion streak colour fading in above the head
}

// Listed back-to-front: faint background notes first so brighter
// foreground notes overlap them, stickers draw over everything.
const SKINS_OG_NOTES: SkinsOgNote[] = [
  { img: "circle-pink", x: 726, y: 96, size: 28, rotate: 40, opacity: 0.25 },
  { img: "circle-green", x: 516, y: 306, size: 26, rotate: -20, opacity: 0.2 },
  { img: "circle-blue", x: 1084, y: 614, size: 24, rotate: 10, opacity: 0.3 },
  { img: "circle-white", x: 68, y: 352, size: 26, rotate: -12, opacity: 0.25 },
  { img: "circle-white", x: 486, y: 478, size: 34, rotate: -35, opacity: 0.35 },
  { img: "circle-gray", x: 146, y: 472, size: 42, rotate: 22, opacity: 0.4 },
  { img: "circle-navy", x: 972, y: 306, size: 40, rotate: 15, opacity: 0.45 },
  { img: "arrow-down-gray", x: 298, y: 170, size: 44, rotate: 10, opacity: 0.45 },
  { img: "circle-white", x: 1146, y: 196, size: 42, rotate: -32, opacity: 0.5 },
  { img: "circle-violet", x: 66, y: 204, size: 38, rotate: -25, opacity: 0.5 },
  { img: "bar-blue", x: 588, y: 586, size: 52, rotate: 6, opacity: 0.5 },
  { img: "bar-gray", x: 556, y: 138, size: 58, rotate: -12, opacity: 0.55 },
  { img: "arrow-left-gray", x: 394, y: 64, size: 50, rotate: 20, opacity: 0.6 },
  { img: "circle-blue-light", x: 648, y: 54, size: 46, rotate: 30, opacity: 0.6 },
  { img: "bar-blue", x: 668, y: 568, size: 62, opacity: 0.62, lnHeight: 150 },
  { img: "arrow-right-green", x: 838, y: 252, size: 54, rotate: -10, opacity: 0.65 },
  { img: "circle-blue", x: 338, y: 516, size: 54, rotate: 18, opacity: 0.7 },
  { img: "circle-purple", x: 1122, y: 514, size: 54, rotate: 38, opacity: 0.7 },
  { img: "bar-red", x: 1158, y: 342, size: 68, rotate: -6, opacity: 0.75 },
  { img: "bar-yellow", x: 1032, y: 84, size: 88, rotate: 7, opacity: 0.8 },
  { img: "circle-green", x: 924, y: 556, size: 58, rotate: 24, opacity: 0.85, trail: "rgba(166,228,120,0.3)" },
  { img: "circle-pink", x: 176, y: 96, size: 64, rotate: -15, opacity: 0.9, trail: "rgba(255,131,192,0.3)" },
  { img: "circle-blue", x: 872, y: 138, size: 74, rotate: -18, opacity: 0.9, trail: "rgba(102,186,255,0.3)" },
  { img: "arrow-up-pink", x: 748, y: 338, size: 78, rotate: 12, opacity: 0.95, trail: "rgba(255,131,192,0.3)" },
  { img: "circle-pink-glow", x: 1048, y: 442, size: 92, opacity: 0.95, lnHeight: 230 },
];

function skinsFallingNote(src: string, note: SkinsOgNote, key: string): ReactNode[] {
  const isBar = note.img.startsWith("bar");
  const headW = isBar ? note.size * 1.4 : note.size;
  const headH = isBar ? note.size * 0.3 : note.size;
  const parts: ReactNode[] = [];

  if (note.trail) {
    // Wide, short, and ending under the head centre so it reads as motion
    // blur; a narrow line reads as a string the note hangs from instead.
    const trailW = Math.round(note.size * 0.5);
    const trailH = Math.round(note.size * 1.8);
    parts.push(
      h("div", {
        key: `${key}-trail`,
        style: {
          position: "absolute",
          left: `${Math.round(note.x - trailW / 2)}px`,
          top: `${Math.round(note.y - trailH)}px`,
          width: `${trailW}px`,
          height: `${trailH}px`,
          borderRadius: `${trailW / 2}px`,
          background: `linear-gradient(to bottom, rgba(0,0,0,0) 0%, ${note.trail} 100%)`,
          opacity: note.opacity,
        },
      }),
    );
  }

  if (note.lnHeight) {
    // The body's flat bottom ends at the head centre, so the opaque
    // middle of the head sprite covers the seam (ManiaRain punches the
    // head out of the body instead, which Satori can't do).
    const bodyW = Math.round(note.size * 0.5);
    parts.push(
      h("div", {
        key: `${key}-body`,
        style: {
          position: "absolute",
          left: `${Math.round(note.x - bodyW / 2)}px`,
          top: `${Math.round(note.y - note.lnHeight)}px`,
          width: `${bodyW}px`,
          height: `${note.lnHeight}px`,
          borderTopLeftRadius: `${bodyW / 2}px`,
          borderTopRightRadius: `${bodyW / 2}px`,
          background: "rgba(255,255,255,0.3)",
          opacity: note.opacity,
        },
      }),
    );
  }

  parts.push(
    h("img", {
      key: `${key}-head`,
      src,
      style: {
        position: "absolute",
        left: `${Math.round(note.x - headW / 2)}px`,
        top: `${Math.round(note.y - headH / 2)}px`,
        width: `${Math.round(headW)}px`,
        height: `${Math.round(headH)}px`,
        opacity: note.opacity,
        ...(note.rotate ? { transform: `rotate(${note.rotate}deg)` } : {}),
      },
    }),
  );

  return parts;
}

async function renderSkinsOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);
  const origin = getAssetOrigin(request);

  // Sequential on purpose: the dev server serving this route also serves
  // the sprites, and a parallel burst is what broke satori's own loading.
  const sprites = new Map<string, string>();
  for (const img of new Set(SKINS_OG_NOTES.map((note) => note.img))) {
    sprites.set(img, await getNoteSpriteDataUrl(origin, img));
  }

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        ...SKINS_OG_NOTES.flatMap((note, i) =>
          skinsFallingNote(sprites.get(note.img) ?? "", note, `note-${i}`),
        ),

        sticker({
          key: "title",
          text: "skins",
          subText: "PREVIEWS FROM EACH SKIN'S OWN NOTES",
          fontSize: 72,
          background: "#ff66aa",
          color: "#1a1317",
          paddingX: 30,
          paddingY: 22,
          rotate: -2,
          top: 236,
          left: 70,
        }),

        sticker({
          key: "how",
          text: "browse, download, or publish an .osk",
          fontSize: 24,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 14,
          paddingY: 10,
          rotate: 2,
          top: 404,
          left: 96,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 560,
          left: 74,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* BBCode editor layout: the tool is a visual editor, not a text field
   you type tags into, so the card leads with the editor window — a
   formatting toolbar over a paper page of already-styled content — and
   keeps the markup off to the side as dimmed output under a Copy
   button. The two corner stickers name which half is yours. */
const BB_ICON_STROKE = "#d9d3e2";

function bbIconUrl(inner: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ` +
    `stroke="${BB_ICON_STROKE}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

const BB_LINK_ICON = bbIconUrl(
  `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>` +
    `<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`,
);
const BB_IMAGE_ICON = bbIconUrl(
  `<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/>` +
    `<path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>`,
);

/* Toolbar key: a 36px square with either a letter glyph or an icon in it. */
function bbToolButton(key: string, child: ReactNode) {
  return h(
    "div",
    {
      key,
      style: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "36px",
        height: "36px",
        borderRadius: "8px",
        background: "rgba(255,255,255,0.06)",
        flexShrink: 0,
      },
    },
    child,
  );
}

function bbGlyphButton(key: string, glyph: string, extra: Record<string, string> = {}) {
  return bbToolButton(
    key,
    h(
      "div",
      {
        key: "g",
        style: {
          fontSize: "20px",
          fontWeight: 900,
          color: "#e8e3ec",
          lineHeight: "1.0",
          ...extra,
        },
      },
      glyph,
    ),
  );
}

function bbIconButton(key: string, src: string) {
  return bbToolButton(key, h("img", { key: "i", src, style: { width: "20px", height: "20px" } }));
}

function bbToolDivider(key: string) {
  return h("div", {
    key,
    style: { display: "flex", width: "1px", height: "22px", background: "rgba(255,255,255,0.16)", flexShrink: 0 },
  });
}

/* One line of generated markup in the output strip. Dimmed on purpose:
   it's what the editor hands you, not something you sit and type. */
function bbcodeLine(key: string, tokens: Array<{ text: string; muted?: boolean }>) {
  return h(
    "div",
    { key, style: { display: "flex", flexDirection: "row" } },
    tokens.map((token, i) =>
      h(
        "div",
        {
          key: `t-${i}`,
          style: {
            fontSize: "18px",
            fontWeight: token.muted ? 400 : 900,
            color: token.muted ? "#736d80" : "#b7b1c2",
            lineHeight: "1.0",
            whiteSpace: "pre",
          },
        },
        token.text,
      ),
    ),
  );
}

async function renderBBCodeOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);

  const PINK = "#ff66aa";
  const PAPER = "#f3ece4";
  const INK = "#1a1317";

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Editor window: toolbar over the page you're styling.
        h(
          "div",
          {
            key: "editor",
            style: {
              position: "absolute",
              top: "208px",
              left: "76px",
              display: "flex",
              flexDirection: "column",
              width: "630px",
              height: "340px",
              background: PHOTO_BG_COLOR,
              border: "1px solid rgba(255,255,255,0.10)",
              borderRadius: "12px",
              boxSizing: "border-box",
              overflow: "hidden",
              transform: "rotate(-1.4deg)",
            },
          },
          [
            // Formatting toolbar: the buttons are the whole point.
            h(
              "div",
              {
                key: "toolbar",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: "8px",
                  padding: "13px 16px",
                  borderBottom: "1px solid rgba(255,255,255,0.10)",
                },
              },
              [
                bbGlyphButton("b", "B"),
                bbGlyphButton("i", "I", { fontStyle: "italic", transform: "skewX(-12deg)" }),
                bbGlyphButton("u", "U", { textDecoration: "underline" }),
                bbGlyphButton("s", "S", { textDecoration: "line-through" }),
                bbToolDivider("d1"),
                bbToolButton(
                  "color",
                  h("div", {
                    key: "swatch",
                    style: { display: "flex", width: "18px", height: "18px", borderRadius: "9px", background: PINK },
                  }),
                ),
                bbIconButton("link", BB_LINK_ICON),
                bbIconButton("image", BB_IMAGE_ICON),
                bbToolDivider("d2"),
                bbGlyphButton("h", "H"),
                // Mode toggle, sitting where it sits in the real editor.
                h(
                  "div",
                  {
                    key: "modes",
                    style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "6px", marginLeft: "auto" },
                  },
                  [
                    h(
                      "div",
                      {
                        key: "visual",
                        style: {
                          display: "flex",
                          padding: "7px 12px",
                          borderRadius: "7px",
                          background: PINK,
                          color: INK,
                          fontSize: "15px",
                          fontWeight: 900,
                          lineHeight: "1.0",
                          letterSpacing: "0.04em",
                        },
                      },
                      "VISUAL",
                    ),
                    h(
                      "div",
                      {
                        key: "source",
                        style: {
                          display: "flex",
                          padding: "7px 12px",
                          borderRadius: "7px",
                          color: "rgba(255,255,255,0.42)",
                          fontSize: "15px",
                          fontWeight: 900,
                          lineHeight: "1.0",
                          letterSpacing: "0.04em",
                        },
                      },
                      "BBCODE",
                    ),
                  ],
                ),
              ],
            ),

            // The page itself: already styled, no tags in sight.
            h(
              "div",
              {
                key: "page",
                style: {
                  display: "flex",
                  flexDirection: "column",
                  flex: "1",
                  background: PAPER,
                  padding: "26px 28px",
                  gap: "18px",
                },
              },
              [
                h(
                  "div",
                  { key: "p1", style: { fontSize: "30px", fontWeight: 900, color: INK, lineHeight: "1.0" } },
                  "about me",
                ),
                // Body copy as bars: the card is about the tool, not about
                // whatever sentence a profile happens to have on it.
                h("div", {
                  key: "p2",
                  style: { display: "flex", width: "420px", height: "12px", borderRadius: "6px", background: "#d6cabb" },
                }),
                h("div", {
                  key: "p3",
                  style: { display: "flex", width: "300px", height: "12px", borderRadius: "6px", background: "#d6cabb" },
                }),
                // Image placeholder standing in for a maniacard, centred the
                // way a profile image usually is.
                h("div", {
                  key: "p4",
                  style: {
                    display: "flex",
                    alignSelf: "center",
                    width: "250px",
                    height: "74px",
                    borderRadius: "6px",
                    background: "#cfc4b8",
                  },
                }),
                h("div", {
                  key: "p5",
                  style: { display: "flex", width: "360px", height: "12px", borderRadius: "6px", background: "#d6cabb" },
                }),
              ],
            ),
          ],
        ),

        // Output strip: the markup the editor produced, plus the copy button.
        h(
          "div",
          {
            key: "output",
            style: {
              position: "absolute",
              top: "244px",
              left: "744px",
              display: "flex",
              flexDirection: "column",
              width: "382px",
              height: "270px",
              padding: "26px 24px",
              background: PHOTO_BG_COLOR,
              border: "1px solid rgba(255,255,255,0.10)",
              borderRadius: "12px",
              boxSizing: "border-box",
              transform: "rotate(1.4deg)",
              gap: "18px",
            },
          },
          [
            bbcodeLine("l1", [
              { text: "[b]", muted: true },
              { text: "about me" },
              { text: "[/b]", muted: true },
            ]),
            bbcodeLine("l2", [{ text: "[centre]", muted: true }]),
            bbcodeLine("l3", [
              { text: "  [img]", muted: true },
              { text: "maniacard.png" },
              { text: "[/img]", muted: true },
            ]),
            bbcodeLine("l4", [{ text: "[/centre]", muted: true }]),
            h(
              "div",
              {
                key: "copy",
                style: {
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginTop: "auto",
                  padding: "13px 18px",
                  borderRadius: "9px",
                  background: PINK,
                  color: INK,
                  fontSize: "22px",
                  fontWeight: 900,
                  lineHeight: "1.0",
                },
              },
              "Copy BBCode",
            ),
          ],
        ),

        // One label, on the half you never touch.
        sticker({
          key: "tags",
          text: "paste into your me! page",
          fontSize: 22,
          background: "#ff99cc",
          color: INK,
          paddingX: 12,
          paddingY: 8,
          rotate: 2,
          top: 212,
          left: 762,
        }),

        sticker({
          key: "title",
          text: "bbcode editor",
          subText: "OSU! PROFILE EDITOR",
          fontSize: 64,
          background: PINK,
          color: INK,
          paddingX: 28,
          paddingY: 20,
          rotate: -3,
          top: 42,
          left: 60,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: PAPER,
          color: INK,
          paddingX: 10,
          paddingY: 6,
          rotate: 2,
          top: 570,
          left: 1006,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Discord (maniabot) layout: a Discord-style chat panel — someone runs
   a slash command, maniabot answers with an embed — next to a blurple
   title sticker and a few real command chips. The panel stays untilted
   so it reads as an app window, not a scrapbook card. */
const DISCORD_BLURPLE = "#5865F2";
const DISCORD_SURFACE = "#313338";
const DISCORD_EMBED = "#2b2d31";
const DISCORD_MUTED = "#4e5058";

function discordUserRow(key: string, command: string) {
  return h(
    "div",
    { key, style: { display: "flex", flexDirection: "row", gap: "16px" } },
    [
      h("div", {
        key: "avatar",
        style: { display: "flex", width: "44px", height: "44px", borderRadius: "22px", background: DISCORD_MUTED, flexShrink: 0 },
      }),
      h(
        "div",
        { key: "body", style: { display: "flex", flexDirection: "column", gap: "10px", paddingTop: "4px" } },
        [
          h("div", {
            key: "name",
            style: { display: "flex", width: "110px", height: "12px", borderRadius: "6px", background: DISCORD_MUTED },
          }),
          h(
            "div",
            {
              key: "cmd",
              style: {
                display: "flex",
                padding: "6px 12px",
                borderRadius: "6px",
                background: "rgba(88,101,242,0.30)",
                color: "#c9cdfb",
                fontSize: "24px",
                fontWeight: 900,
                lineHeight: "1.0",
              },
            },
            command,
          ),
        ],
      ),
    ],
  );
}

async function renderDiscordOg(request: Request): Promise<Response> {
  const [regularFont, heavyFont] = await loadOgFonts(request);
  const botAvatarUrl = new URL("/images/discord/bot-avatar.png", getAssetOrigin(request)).toString();

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: `${WIDTH}px`,
          height: `${HEIGHT}px`,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          background: SURFACE_COLOR,
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        // Chat panel.
        h(
          "div",
          {
            key: "chat",
            style: {
              position: "absolute",
              top: "64px",
              left: "510px",
              display: "flex",
              flexDirection: "column",
              width: "620px",
              height: "502px",
              padding: "28px 30px",
              borderRadius: "14px",
              background: DISCORD_SURFACE,
              boxSizing: "border-box",
              gap: "24px",
            },
          },
          [
            discordUserRow("user1", "/recent"),

            // maniabot reply with embed.
            h(
              "div",
              { key: "bot", style: { display: "flex", flexDirection: "row", gap: "16px" } },
              [
                h("img", {
                  key: "avatar",
                  src: botAvatarUrl,
                  style: { width: "44px", height: "44px", borderRadius: "22px", flexShrink: 0 },
                }),
                h(
                  "div",
                  { key: "body", style: { display: "flex", flexDirection: "column", gap: "10px", paddingTop: "2px" } },
                  [
                    h(
                      "div",
                      { key: "name", style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "8px" } },
                      [
                        h("div", { key: "n", style: { fontSize: "22px", fontWeight: 900, color: "#ffffff", lineHeight: "1.0" } }, "maniabot"),
                        h(
                          "div",
                          {
                            key: "badge",
                            style: {
                              display: "flex",
                              padding: "3px 7px",
                              borderRadius: "4px",
                              background: DISCORD_BLURPLE,
                              color: "#ffffff",
                              fontSize: "13px",
                              fontWeight: 900,
                              lineHeight: "1.0",
                              letterSpacing: "0.04em",
                            },
                          },
                          "APP",
                        ),
                      ],
                    ),
                    h(
                      "div",
                      {
                        key: "embed",
                        style: {
                          display: "flex",
                          flexDirection: "row",
                          borderRadius: "8px",
                          overflow: "hidden",
                          background: DISCORD_EMBED,
                        },
                      },
                      [
                        h("div", { key: "bar", style: { display: "flex", width: "5px", background: "#ff66aa", flexShrink: 0 } }),
                        h(
                          "div",
                          { key: "content", style: { display: "flex", flexDirection: "column", padding: "18px 22px", gap: "14px", width: "440px" } },
                          [
                            h("div", {
                              key: "title",
                              style: { display: "flex", width: "240px", height: "14px", borderRadius: "7px", background: DISCORD_MUTED },
                            }),
                            h(
                              "div",
                              { key: "stats", style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "16px" } },
                              [
                                h("img", { key: "grade", src: gradeImgUrl(request, "S"), style: { width: "64px", height: "32px" } }),
                                h("div", { key: "pp", style: { fontSize: "30px", fontWeight: 900, color: "#ff66aa", lineHeight: "1.0" } }, "264pp"),
                                h("div", { key: "acc", style: { fontSize: "22px", color: "#b5bac1", lineHeight: "1.0" } }, "98.12%"),
                              ],
                            ),
                            h("div", {
                              key: "body1",
                              style: { display: "flex", width: "330px", height: "10px", borderRadius: "5px", background: "#3f4147" },
                            }),
                            h("div", {
                              key: "body2",
                              style: { display: "flex", width: "260px", height: "10px", borderRadius: "5px", background: "#3f4147" },
                            }),
                          ],
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),

            discordUserRow("user2", "/farm"),

            // Message input bar pinned to the panel's bottom.
            h(
              "div",
              {
                key: "input",
                style: {
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  marginTop: "auto",
                  padding: "12px 16px",
                  borderRadius: "10px",
                  background: "#383a40",
                  gap: "14px",
                },
              },
              [
                h("div", {
                  key: "plus",
                  style: { display: "flex", width: "26px", height: "26px", borderRadius: "13px", background: DISCORD_MUTED, flexShrink: 0 },
                }),
                h("div", {
                  key: "ph",
                  style: { display: "flex", width: "190px", height: "12px", borderRadius: "6px", background: DISCORD_MUTED },
                }),
              ],
            ),
          ],
        ),

        // Blurple title sticker.
        sticker({
          key: "title",
          text: "maniabot",
          subText: "MANIA TRACKER FOR DISCORD",
          fontSize: 72,
          background: DISCORD_BLURPLE,
          color: "#ffffff",
          paddingX: 30,
          paddingY: 22,
          rotate: -2,
          top: 150,
          left: 70,
        }),

        // Real slash-command chips.
        sticker({
          key: "cmd1",
          text: "/maniacard",
          fontSize: 24,
          background: "#f3ece4",
          color: DISCORD_BLURPLE,
          paddingX: 14,
          paddingY: 10,
          rotate: -4,
          top: 330,
          left: 90,
        }),
        sticker({
          key: "cmd2",
          text: "/rankings",
          fontSize: 24,
          background: "#f3ece4",
          color: DISCORD_BLURPLE,
          paddingX: 14,
          paddingY: 10,
          rotate: 3,
          top: 392,
          left: 170,
        }),
        sticker({
          key: "cmd3",
          text: "/snipes",
          fontSize: 24,
          background: "#f3ece4",
          color: DISCORD_BLURPLE,
          paddingX: 14,
          paddingY: 10,
          rotate: -2,
          top: 456,
          left: 104,
        }),

        sticker({
          key: "brand",
          text: "Mania Tracker",
          fontSize: 16,
          background: "#f3ece4",
          color: "#1a1317",
          paddingX: 10,
          paddingY: 6,
          rotate: -2,
          top: 574,
          left: 74,
        }),
      ],
    ),
    { width: WIDTH, height: HEIGHT, fonts: ogFontList(regularFont, heavyFont) },
  );
  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

/* Title-only fallback. Used as a last resort if the polaroid default
   render fails, and for any odd preview-tool presets that pass a raw
   title without a country. The description lives in the HTML <meta>
   so the social card body text carries it — baking it into the image
   too would just duplicate. */
async function renderDefaultOg(request: Request, url: URL): Promise<Response> {
  const title = clamp(url.searchParams.get("title"), MAX_TITLE_LEN) || "Mania Tracker";
  const showBrand = title !== "Mania Tracker";

  const [regularFont, heavyFont] = await loadOgFonts(request);

  const response = new ImageResponse(
    h(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          position: "relative",
          overflow: "hidden",
          background: "linear-gradient(135deg, #140f12 0%, #2a1a26 100%)",
          padding: "80px",
          fontFamily: '"Tracker Round OG"',
          color: "#ffffff",
        },
      },
      [
        h("div", {
          key: "glow",
          style: {
            position: "absolute",
            inset: "0",
            background:
              "radial-gradient(circle at 22% 50%, rgba(255, 102, 170, 0.18) 0%, rgba(255, 102, 170, 0) 55%)",
          },
        }),
        h(
          "div",
          {
            key: "content",
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
            },
          },
          [
            showBrand
              ? h(
                  "div",
                  {
                    key: "mark",
                    style: {
                      fontSize: "28px",
                      color: "#ff99cc",
                      marginBottom: "22px",
                      letterSpacing: "0.04em",
                    },
                  },
                  "Mania Tracker",
                )
              : null,
            h(
              "div",
              {
                key: "title",
                style: {
                  fontSize: "88px",
                  fontWeight: 900,
                  lineHeight: "0.98",
                  maxWidth: "1000px",
                },
              },
              title,
            ),
          ],
        ),
      ],
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: ogFontList(regularFont, heavyFont),
    },
  );

  response.headers.set("Cache-Control", OG_CACHE_HEADER);
  return response;
}

export const Route = createFileRoute("/api/og")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        // The names players show, for every card drawn below.
        await refreshShownNames();
        const kind = url.searchParams.get("kind");
        const rawCountry = url.searchParams.get("country");
        const country = rawCountry?.trim().toUpperCase();
        // Global is not a real country, so it has no flag/scoreboard OG layout;
        // let it fall through to the default branded card.
        const countryValid = country && isSupportedCountryCode(country) && !isGlobalScope(country);
        const version = OG_IMAGE_VERSION;

        // Player route. Username in URL, data comes from osu! API.
        if (kind === "player") {
          const username = ogUsernameKey(url.searchParams.get("username"));
          if (!username) return new Response("Missing username", { status: 400 });
          try {
            return await serveOg(
              request,
              // n: the stamp of the name the player shows (seo.ts), so a new name is a new image.
              `player:${username}${/^[a-f0-9]{8}$/.test(url.searchParams.get("n") ?? "") ? `:n-${url.searchParams.get("n")}` : ""}:v${version}`,
              () => renderPlayerOg(request, username),
            );
          } catch (err) {
            console.warn("[og] player render failed, falling back", err);
          }
        }

        // Maniacard route. Username in URL; skills computed from the player's
        // top plays via the live backend, rendered as a tier card.
        if (kind === "maniacard") {
          const username = ogUsernameKey(url.searchParams.get("username"));
          if (!username) return new Response("Missing username", { status: 400 });
          const ppStamp = maniacardPpStamp(url.searchParams.get("pp"));
          const lookStamp = maniacardLookStamp(url.searchParams.get("sl"));
          try {
            return await serveOg(
              request,
              maniacardCacheKey(username, ppStamp, lookStamp, version),
              () => renderManiacardOg(request, username, ppStamp, lookStamp),
              ppStamp == null ? {} : { ttlMs: MANIACARD_STAMPED_TTL_MS },
            );
          } catch (err) {
            if (!isOgFallbackError(err)) console.warn("[og] maniacard render failed, falling back", err);
          }
        }

        // A posted map collection, for the link its author shares.
        if (kind === "collection") {
          const collectionId = (url.searchParams.get("id") ?? "").trim().slice(0, 64);
          if (/^[a-zA-Z0-9_-]+$/.test(collectionId)) {
            try {
              return await serveOg(
                request,
                `collection:${collectionId}:v${version}`,
                () => renderCollectionOg(request, collectionId),
              );
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] collection render failed, falling back", err);
            }
          }
        }

        // An Overjoy run's share link. A share never changes once made.
        if (kind === "overjoy-run") {
          const shareId = (url.searchParams.get("id") ?? "").trim();
          if (/^[a-zA-Z0-9]{6,16}$/.test(shareId)) {
            try {
              return await serveOg(request, `overjoy-run:${shareId}:l${OVERJOY_RUN_OG_LAYOUT}:v${version}`, () => renderOverjoyRunOg(request, shareId));
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] overjoy run render failed, falling back", err);
            }
          }
        }

        // Pull permalink route: owner + card ids, art from the stored mint.
        if (kind === "pull") {
          const ownerId = Number(url.searchParams.get("owner"));
          // A card key, so a collector's several cards of one player each get
          // their own image rather than sharing the highest tier's.
          const cardKey = parsePackCardKey(url.searchParams.get("card") ?? "") ? String(url.searchParams.get("card")) : "";
          if (Number.isInteger(ownerId) && ownerId > 0 && cardKey) {
            try {
              // `tier` re-skins a real pull at another rarity for the admin OG
              // preview. Dev-only so nobody can pass a common pull off as a
              // GOAT, and never cached — nothing on the site links to it.
              const tierOverride = await readDevTierOverride(url);
              if (tierOverride) {
                const preview = await renderPulledCardOg(request, ownerId, cardKey, tierOverride);
                preview.headers.set("Cache-Control", "private, no-store");
                return preview;
              }
              /* A backend that is down must not cost the cached image: without
                 the payload the key falls back to the plain one, which is what
                 every ordinary card's key is anyway. A missing card still
                 falls back to the default image. */
              const payload = await fetchPulledCardPayload(ownerId, cardKey).catch((err: unknown) => {
                if (isOgFallbackError(err) && /^no pulled card/.test(err.message)) throw err;
                return undefined;
              });
              return await serveOg(
                request,
                // The key's own colon would read as another field of the cache
                // key, so it travels as a dash here. A supporter's look is
                // appended, so changing it (or the status lapsing) renders anew.
                `pull:${ownerId}:${cardKey.replace(":", "-")}:v${version}${payload ? pulledCardLookKeySegment(payload) : ""}`,
                () => renderPulledCardOg(request, ownerId, cardKey, undefined, payload),
              );
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] pull render failed, falling back", err);
            }
          }
        }

        // Dan emblem thumbnail for the /dan command (rasterizes an svg emblem).
        if (kind === "dan-emblem") {
          const label = (url.searchParams.get("label") ?? "").trim().toLowerCase().slice(0, 14);
          const family = (url.searchParams.get("family") ?? "").trim().toLowerCase().slice(0, 16);
          const rawKeys = Number(url.searchParams.get("keys"));
          const keyCount = Number.isInteger(rawKeys) && rawKeys > 0 && rawKeys <= 18 ? rawKeys : null;
          if (label) {
            try {
              return await serveOg(
                request,
                `dan-emblem:${keyCount ?? 4}k:${family}:${label}:square:v${version}`,
                () => renderDanEmblemOg(request, label, family, keyCount),
              );
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] dan-emblem render failed, falling back", err);
            }
          }
        }

        if (kind === "top-board") {
          const payload = url.searchParams.get("d");
          const data = readTopBoard(payload, url.searchParams.get("s"), liveBridgeToken());
          if (!data || !payload) return new Response(null, { status: 400 });
          try {
            return await renderTopBoardOg(request, payload, data);
          } catch (err) {
            console.warn("[og] top board render failed", err);
            return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
        }

        if (kind === "rankings-board") {
          const rows = readRankingsBoard(url.searchParams.get("d"), url.searchParams.get("s"), liveBridgeToken());
          if (!rows || rows.length === 0) return new Response(null, { status: 400 });
          try {
            return await renderRankingsBoardOg(request, url.searchParams.get("d") ?? "", rows);
          } catch (err) {
            console.warn("[og] rankings board render failed", err);
            return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
        }

        if (kind === "play-card") {
          const payload = url.searchParams.get("d");
          const data = readPlayCard(payload, url.searchParams.get("s"), liveBridgeToken());
          if (!data || !payload) return new Response(null, { status: 400 });
          try {
            return await renderPlayCardOg(request, payload, data);
          } catch (err) {
            console.warn("[og] play card render failed", err);
            return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
        }

        if (kind === "profile-card") {
          const payload = url.searchParams.get("d");
          const data = readProfileCard(payload, url.searchParams.get("s"), liveBridgeToken());
          if (!data || !payload) return new Response(null, { status: 400 });
          try {
            return await renderProfileCardOg(request, payload, data);
          } catch (err) {
            console.warn("[og] profile card render failed", err);
            return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
        }

        if (kind === "play-banner") {
          const beatmapsetId = Number(url.searchParams.get("set"));
          const userId = Number(url.searchParams.get("user"));
          if (!Number.isInteger(beatmapsetId) || beatmapsetId <= 0 || !Number.isInteger(userId) || userId <= 0) {
            return new Response(null, { status: 400 });
          }
          try {
            const lookPayload = url.searchParams.get("lk");
            const look = readBannerLook(lookPayload, url.searchParams.get("ls"), userId, liveBridgeToken());
            return await renderPlayBannerOg(request, beatmapsetId, userId, playBannerStats(url.searchParams), playBannerDan(url.searchParams), look && lookPayload ? { look, payload: lookPayload } : null);
          } catch (err) {
            console.warn("[og] play banner render failed", err);
            return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
        }

        // Replay route. Needs a scoreId, no country concept.
        if (kind === "replay") {
          const scoreId = Number(url.searchParams.get("scoreId"));
          if (Number.isFinite(scoreId) && scoreId > 0) {
            try {
              return await serveOg(
                request,
                `replay:${scoreId}:v${version}`,
                () => renderReplayOg(request, scoreId),
              );
            } catch (err) {
              console.warn("[og] replay render failed, falling back", err);
            }
          }
        }

        if (kind === "import-replay") {
          const importId = url.searchParams.get("importId") ?? "";
          if (/^[A-Za-z0-9_-]{8,64}$/.test(importId)) {
            try {
              return await serveOg(
                request,
                `import-replay:${importId}:v${version}`,
                () => renderImportReplayOg(request, importId),
              );
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] import replay render failed, falling back", err);
            }
          }
        }

        // A manually uploaded .osr has no guaranteed public score id. Its
        // persisted description still has everything needed for the replay
        // result card, and the random upload id gives that card a stable key.
        if (kind === "uploaded-replay") {
          const uploadId = normalizeUploadedReplayId(url.searchParams.get("uploadId"));
          if (uploadId) {
            try {
              return await serveOg(
                request,
                `uploaded-replay:${uploadId}:v${version}`,
                () => renderUploadedReplayOg(request, uploadId),
              );
            } catch (err) {
              if (!isOgFallbackError(err)) console.warn("[og] uploaded replay render failed, falling back", err);
            }
          }
        }

        // Farm helper route. Global tool, no country concept; one static
        // branded card shared by every share of the page.
        if (kind === "farm-helper") {
          try {
            return await serveOg(request, `farm-helper:v${version}`, () => renderFarmHelperOg(request));
          } catch (err) {
            console.warn("[og] farm-helper render failed, falling back", err);
          }
        }

        // Static tool cards: global surfaces with no inputs, one shared
        // image per kind per version.
        const staticKindRenderers: Record<string, (request: Request) => Promise<Response>> = {
          "maps-search": renderMapsSearchOg,
          "maps-collections": renderMapsCollectionsOg,
          packs: renderPacksOg,
          skins: renderSkinsOg,
          bbcode: renderBBCodeOg,
          discord: renderDiscordOg,
        };
        const staticRender = kind ? staticKindRenderers[kind] : undefined;
        if (kind && staticRender) {
          try {
            return await serveOg(request, `${kind}:v${version}`, () => staticRender(request));
          } catch (err) {
            console.warn(`[og] ${kind} render failed, falling back`, err);
          }
        }

        // Snipes covers Global and regions as well as countries; a bare
        // /snipes link gets the Global card.
        if (kind === "snipes") {
          const scope = country && isSupportedCountryScope(country) ? country : "GLOBAL";
          try {
            return await serveOg(request, `snipes:${scope}:v${version}`, () => renderSnipesOg(request, scope));
          } catch (err) {
            if (!isOgFallbackError(err)) {
              console.warn("[og] snipes render failed, falling back", err);
            }
          }
        }

        // Country-specific custom layouts. Pages without a custom image fall
        // through to the country scoreboard fallback below.
        if (countryValid) {
          if (kind === "maps") {
            try {
              return await serveOg(request, `maps:${country}:v${version}`, () => renderMapsOg(request, country));
            } catch (err) {
              if (!isOgFallbackError(err)) {
                console.warn("[og] maps render failed, falling back", err);
              }
            }
          }

          if (kind === "home") {
            try {
              return await serveOg(request, `home:${country}:v${version}`, () => renderHomeOg(request, country));
            } catch (err) {
              console.warn("[og] home render failed, falling back", err);
            }
          }

          if (kind === "rankings") {
            try {
              return await serveOg(request, `rankings:${country}:v${version}`, () => renderRankingsOg(request, country));
            } catch (err) {
              console.warn("[og] rankings render failed, falling back", err);
            }
          }

          // No recognized kind — generic country scoreboard fallback. The
          // rendered title is part of the card, so it would join the R2 key,
          // and a caller-chosen title is then a caller-chosen key: every
          // `?title=<random>` was a guaranteed miss, a multi-second render and
          // a new R2 object. Only the one title the site sends for this card is
          // rendered (see countryTopPlaysTitle); anything else gets the
          // untitled country card. Two keys per country, whatever is asked for.
          const requestedTitle = clamp(url.searchParams.get("title") ?? "", MAX_TITLE_LEN);
          const knownTitle = clamp(countryTopPlaysTitle(getCountryName(country) || country), MAX_TITLE_LEN);
          const fallbackTitle = requestedTitle === knownTitle ? requestedTitle : "";
          const fallbackTitleKey = fallbackTitle ? "top-plays" : "none";
          try {
            return await serveOg(
              request,
              `country:${country}:${fallbackTitleKey}:v${version}`,
              () => renderCountryOg(request, country, fallbackTitle),
            );
          } catch (err) {
            console.warn("[og] country render failed, falling back", err);
          }
        }

        // Default branded layout — used when nothing else matched
        // (no country, no recognised kind). Falls back to the
        // title-only minimal layout on error.
        try {
          return await serveOg(request, `default:v${version}`, () => renderDefaultBrandOg(request));
        } catch (err) {
          console.warn("[og] default brand render failed, falling back", err);
        }
        return renderDefaultOg(request, url);
      },
    },
  },
});
