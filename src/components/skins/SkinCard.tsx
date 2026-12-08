import { Link } from "@tanstack/react-router";
import { Download, Eye, Heart, Lock } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { rememberSkinName, skinEventProperties } from "../../lib/analytics-skins";
import { track } from "../../lib/analytics";
import { formatCompactCount, formatTimeAgo } from "../../lib/format";
import { useLocale } from "../../lib/locale-context";
import { queueSkinView } from "../../lib/skin-view-queue";
import { useSkinLike } from "../../lib/use-liked-skins";
import { formatSkinFileSize, keymodeLabel, rememberSkinsBrowseEntry, skinDownloadUrl, type SkinSummary } from "../../lib/skins";
import { Avatar } from "../ui/Avatar";
import { useShownNames } from "../ui/UsernameText";

const MAX_KEYMODE_TAGS = 3;
export const SKIN_FALLBACK_ACCENT = "#ff66ab";

// Grid views require half the card to stay in the upper half of the viewport
// for three continuous seconds while the page is visible. Hovering does not
// bypass that wait. Opening the skin page and downloading count separately,
// through the backend's shared per-skin, per-IP dedup.
export const SEEN_VIEW_DWELL_MS = 3000;
export const SEEN_VIEW_RATIO = 0.5;

// One observer for every card on the page rather than one per card. The
// callback fires on crossing the ratio either way, so the ratio is checked
// rather than isIntersecting, which is still true on the way out.
type SeenWatch = { timer: ReturnType<typeof setTimeout> | null; onSeen: () => void };
const seenWatches = new Map<Element, SeenWatch>();
let seenObserver: IntersectionObserver | null = null;

function resetSeenObserver(): void {
  seenObserver?.disconnect();
  seenObserver = null;
  for (const watch of seenWatches.values()) {
    if (watch.timer != null) clearTimeout(watch.timer);
    watch.timer = null;
  }
  if (document.visibilityState === "hidden") return;
  seenObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const watch = seenWatches.get(entry.target);
        if (!watch) continue;
        if (entry.intersectionRatio >= SEEN_VIEW_RATIO && document.visibilityState !== "hidden") {
          watch.timer ??= setTimeout(() => {
            watch.timer = null;
            if (document.visibilityState !== "hidden") watch.onSeen();
          }, SEEN_VIEW_DWELL_MS);
        } else if (watch.timer != null) {
          clearTimeout(watch.timer);
          watch.timer = null;
        }
      }
    },
    // Percentage root margins use the viewport width, even for bottom/top.
    // Use its height in pixels and rebuild when the viewport changes size.
    { threshold: SEEN_VIEW_RATIO, rootMargin: `0px 0px -${window.innerHeight / 2}px 0px` },
  );
  for (const element of seenWatches.keys()) seenObserver.observe(element);
}

function watchSeen(element: Element, onSeen: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  seenWatches.set(element, { timer: null, onSeen });
  if (seenWatches.size === 1) {
    document.addEventListener("visibilitychange", resetSeenObserver);
    window.addEventListener("resize", resetSeenObserver);
    resetSeenObserver();
  } else {
    seenObserver?.observe(element);
  }
  return () => {
    const watch = seenWatches.get(element);
    if (watch?.timer != null) clearTimeout(watch.timer);
    seenWatches.delete(element);
    seenObserver?.unobserve(element);
    if (seenWatches.size === 0) {
      seenObserver?.disconnect();
      seenObserver = null;
      document.removeEventListener("visibilitychange", resetSeenObserver);
      window.removeEventListener("resize", resetSeenObserver);
    }
  };
}

export function SkinKeymodeTags({ keymodes, specialKeymodes, overlay = false, max = MAX_KEYMODE_TAGS }: { keymodes: number[]; specialKeymodes?: number[]; overlay?: boolean; max?: number }) {
  const shown = keymodes.slice(0, max);
  const rest = keymodes.length - shown.length;
  const pill = overlay
    ? "rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white/90 tabular-nums"
    : "rounded bg-osu-b5/80 px-1.5 py-0.5 text-[10px] font-bold text-osu-l2 tabular-nums";
  return (
    // Wraps and stays right-aligned: a 1K-to-10K skin lists ten pills, which
    // overflowed the fact row on the skin page. The overlay use sits in an
    // absolutely positioned corner with three pills, so it never wraps.
    <div className={`flex items-center gap-1 ${overlay ? "shrink-0" : "flex-wrap justify-end gap-y-1"}`}>
      {shown.map((keys) => (
        <span key={keys} className={pill}>
          {keymodeLabel(keys, specialKeymodes)}
        </span>
      ))}
      {rest > 0 && <span className={pill}>+{rest}</span>}
    </div>
  );
}

// Previews this session has already put on screen. A card in the browse grid
// and the hero on the skin page it opens are usually the same file, and the
// fade below starts every fresh img at zero opacity: `complete` is still false
// the moment React attaches the ref, even for a picture sitting in the memory
// cache, because the fetch is queued as a task. So the cover you were just
// looking at blinks out and fades back in on the page you opened. Remembering
// what has painted keeps that one instant. Populated only from the ref and the
// load handler, neither of which runs on the server, so SSR always renders the
// un-faded markup the client's first pass expects.
const PAINTED_PREVIEW_LIMIT = 400;
const paintedPreviewUrls = new Set<string>();

function markPreviewPainted(url: string) {
  if (paintedPreviewUrls.has(url)) return;
  // Oldest out first. Re-fading a preview scrolled past long ago is no worse
  // than the fade it would have had anyway.
  if (paintedPreviewUrls.size >= PAINTED_PREVIEW_LIMIT) {
    const oldest = paintedPreviewUrls.values().next().value;
    if (oldest !== undefined) paintedPreviewUrls.delete(oldest);
  }
  paintedPreviewUrls.add(url);
}

// Previews are lazy-loaded and land one at a time well after the markup around
// them: fading them in stops the grid from snapping. Mount the img with a key
// on its url so swapping which preview is shown starts the fade over. The ref
// check is for an already-decoded image (a back-navigation, a re-render): its
// load event fires before React attaches onLoad, so without it the preview
// would sit at zero opacity forever.
export function SkinPreviewImage({
  src,
  alt,
  width,
  height,
  className,
  loading = "lazy",
}: { src: string; alt: string; width?: number; height?: number; className: string; loading?: "lazy" | "eager" }) {
  const [loaded, setLoaded] = useState(() => paintedPreviewUrls.has(src));
  const markLoaded = useCallback((node: HTMLImageElement | null) => {
    if (node?.complete) {
      markPreviewPainted(src);
      setLoaded(true);
    }
  }, [src]);
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      ref={markLoaded}
      onLoad={() => {
        markPreviewPainted(src);
        setLoaded(true);
      }}
      className={`${className} transition-[opacity,filter] duration-150 ${loaded ? "opacity-100" : "opacity-0"}`}
    />
  );
}

// onClick is for callers that render the card outside the browse grid (the
// upload modal's publish confirmation) and need to tear their own UI down as
// the navigation happens.
// previewKeys is an explicit keymode chosen by the caller: with it set the
// card fronts that keymode's own render. A note-shape-filtered list can also
// carry filterKeys, the backend-selected render that proves a mixed skin has
// the requested notes. The explicit keymode wins when both filters are on.
// preferScreenshot is the screenshots filter: the card fronts one of the
// uploader's own shots (the cover, when the cover is one) over any render.
// showUploader is for the admin private shelf, which mixes every uploader's
// skins and would otherwise give no way to tell whose is whose.
// Memoized so pages that hold UI state above a grid (the skins filter drawer)
// can toggle it without re-rendering every card.
export const SkinCard = memo(function SkinCard({ skin, previewKeys, preferScreenshot = false, showUploader = false, onClick }: { skin: SkinSummary; previewKeys?: number; preferScreenshot?: boolean; showUploader?: boolean; onClick?: () => void }) {
  const shown = useShownNames();
  const { t } = useLingui();
  const locale = useLocale();
  const accent = skin.accentColor ?? SKIN_FALLBACK_ACCENT;
  const isPrivate = skin.visibility === "private";
  const selectedPreviewKeys = previewKeys ?? skin.filterKeys ?? undefined;
  const keymodePreview = selectedPreviewKeys != null ? skin.previews.find((preview) => preview.keys === selectedPreviewKeys) : undefined;
  const screenshot = preferScreenshot
    ? skin.screenshots.find((shot) => shot.url === skin.previewUrl) ?? skin.screenshots[0]
    : undefined;
  const preview = screenshot
    ? { url: screenshot.url, width: screenshot.width, height: screenshot.height }
    : keymodePreview
    ? { url: keymodePreview.url, width: keymodePreview.width, height: keymodePreview.height }
    : { url: skin.previewUrl, width: skin.previewWidth, height: skin.previewHeight };
  // A private skin has no counted download, and a card for one only reaches its
  // owner or a moderating admin: the corner button links straight at the
  // capability URL on that copy of the summary.
  const downloadUrl = !skin.oskUrl ? null : isPrivate ? skin.oskUrl : skinDownloadUrl(skin.id) ?? skin.oskUrl;
  const downloadCount = skin.downloadCount ?? 0;
  // Absent on a summary cached before views existed, which reads as zero until
  // the list refetches rather than rendering a hole in the row.
  const viewCount = skin.viewCount ?? 0;
  const like = useSkinLike(skin);
  const likeCount = like.likeCount;
  // Spelled out for the labels the icons stand in for; the icons themselves
  // carry the compact figure.
  const downloadCountLabel = downloadCount.toLocaleString("en-US");
  const viewCountLabel = viewCount.toLocaleString("en-US");
  const likeCountLabel = likeCount.toLocaleString("en-US");
  // Only a published public skin has a public number to move, same predicate
  // as the skin page's own ping; the backend refuses anything else anyway.
  const viewRef = skin.slug ?? skin.id;
  const viewCountable = skin.status === "published" && !isPrivate;
  const pingView = useCallback(() => {
    if (viewCountable) queueSkinView(viewRef);
  }, [viewCountable, viewRef]);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!viewCountable || !rootRef.current) return;
    return watchSeen(rootRef.current, pingView);
  }, [viewCountable, pingView]);
  return (
    // The link is the skin's name, stretched over the whole card, so the
    // download and the like can sit on the card as buttons of their own (an
    // anchor or button cannot nest in a link). The download is overlaid on
    // the preview's corner so a skin can be grabbed without opening its page.
    <div
      ref={rootRef}
      style={{ "--skin-accent": accent } as CSSProperties}
      className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4 transition-[border-color,box-shadow] hover:border-(--skin-accent) hover:shadow-[0_0_18px_-8px_var(--skin-accent)] has-[a:focus-visible]:border-(--skin-accent)"
    >
      {/* overflow-hidden + absolute: an aspect-ratio box still grows to fit
          its content, so a cover screenshot taller than 16:9 would stretch
          this card past every other one in the grid. */}
      <div className="relative aspect-video w-full overflow-hidden bg-osu-b5">
        {preview.url ? (
          <SkinPreviewImage
            key={preview.url}
            src={preview.url}
            alt={t`${skin.name} preview`}
            width={preview.width ?? 1280}
            height={preview.height ?? 720}
            className="absolute inset-0 h-full w-full object-cover group-hover:brightness-110"
          />
        ) : null}
        <div className="absolute right-1.5 top-1.5">
          <SkinKeymodeTags keymodes={skin.keymodes} specialKeymodes={skin.specialKeymodes} overlay />
        </div>
        {(skin.status === "hidden" || isPrivate) && (
          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-extrabold uppercase leading-none tracking-wide text-white/80">
            {isPrivate && <Lock className="h-2.5 w-2.5" aria-hidden="true" />}
            {isPrivate ? <Trans>private</Trans> : <Trans>hidden</Trans>}
          </span>
        )}
      </div>
      {/* Accent bar, colour sampled from the skin's own note art. */}
      <div className="h-[3px] w-full shrink-0" style={{ backgroundColor: accent }} aria-hidden="true" />
      <div className="flex flex-1 flex-col gap-1 px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <Link
            to="/skins/$id"
            params={{ id: skin.slug ?? skin.id }}
            onClick={() => {
              // The detail pageview only sees a slug, so the card hands the real
              // name forward for the activity feed.
              rememberSkinName(skin.slug ?? skin.id, skin.name);
              // Lets the skin page's back button return to this exact browse state.
              rememberSkinsBrowseEntry();
              onClick?.();
            }}
            className="truncate text-[13px] font-bold leading-tight text-white outline-none after:absolute after:inset-0"
          >
            {skin.name}
          </Link>
          {/* Three counts where one spelled-out figure used to sit, so all
              give up their words. The download glyph here is a statistic and
              the one over the preview is the button that does something;
              they read as a pair rather than a mistake because they are in
              different blocks of the card, and neither number is ever the
              only thing saying what it is - the labels live on the group and
              the heart, and the page itself spells them out. The heart is a
              button: it likes the skin right from the grid. */}
          {isPrivate ? (
            <span className="shrink-0 text-[11px] text-osu-f1">
              <Trans>only you</Trans>
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-2 text-[11px] text-osu-f1">
              <span className="inline-flex items-center" aria-label={t`${downloadCountLabel} downloads, ${viewCountLabel} views`}>
                <span className="inline-flex items-center gap-2" aria-hidden="true">
                  <span className="inline-flex items-center gap-1" title={t`${downloadCountLabel} downloads`}>
                    <Download className="h-3 w-3" />
                    <span className="tabular-nums">{formatCompactCount(downloadCount)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1" title={t`${viewCountLabel} views`}>
                    <Eye className="h-3 w-3" />
                    <span className="tabular-nums">{formatCompactCount(viewCount)}</span>
                  </span>
                </span>
              </span>
              <button
                type="button"
                onClick={like.toggle}
                disabled={!like.canLike}
                aria-pressed={like.liked}
                aria-label={t`${likeCountLabel} likes`}
                title={like.own ? t`${likeCountLabel} likes` : like.liked ? t`Unlike` : t`Like`}
                className={`relative z-[1] -m-1 inline-flex items-center gap-1 rounded p-1 transition-colors ${
                  like.liked ? "text-osu-pink-light" : ""
                } ${like.canLike ? "cursor-pointer hover:text-osu-pink-light" : "cursor-default"}`}
              >
                <Heart className="h-3 w-3" fill={like.liked ? "currentColor" : "none"} aria-hidden="true" />
                <span className="tabular-nums">{formatCompactCount(likeCount)}</span>
              </button>
            </span>
          )}
        </div>
        {/* Credit is for whoever made the skin. With no author on file the
            line just drops it: standing the uploader in that spot read as a
            claim they drew it, and the skin's page says "uploaded by" in
            full. showUploader is the moderation shelf, where an admin is
            looking at every uploader's skins at once and needs to tell them
            apart; it is labelled there, never bare. */}
        <div className="flex items-center gap-1.5 text-[11px] text-osu-f1">
          {skin.author ? (
            <span className="truncate">
              <Trans>by <span className="font-semibold text-osu-l2">{skin.author}</span></Trans>
            </span>
          ) : showUploader ? (
            <>
              <Avatar userId={skin.ownerUserId} size={14} shape="circle" />
              <span className="truncate">
                <Trans>uploaded by <span className="font-semibold text-osu-l2">{shown(skin.ownerUserId, skin.ownerUsername)}</span></Trans>
              </span>
            </>
          ) : null}
          {/* How long the skin has been on /skins, which is not how old the
              file is once it spent its first weeks private. Same date the
              newest sort puts it in order by. */}
          {(skin.listedAt ?? skin.publishedAt) && (
            <>
              {(skin.author || showUploader) && <span aria-hidden="true">·</span>}
              <span className="shrink-0" suppressHydrationWarning>{formatTimeAgo(skin.listedAt ?? skin.publishedAt!, locale)}</span>
            </>
          )}
          {skin.oskSizeBytes ? (
            <span className="ml-auto shrink-0 tabular-nums">{formatSkinFileSize(skin.oskSizeBytes)}</span>
          ) : null}
        </div>
      </div>
      {downloadUrl && (
        // Pinned to the preview box, which is the card's leading aspect-video
        // block. Always there on touch, where there is no hover to reveal it.
        <div className="pointer-events-none absolute inset-x-0 top-0 aspect-video">
          <a
            href={downloadUrl}
            onClick={() => track("skin_download", skinEventProperties(skin))}
            title={skin.oskSizeBytes ? t`Download the .osk, ${formatSkinFileSize(skin.oskSizeBytes)}` : t`Download the .osk`}
            aria-label={t`Download ${skin.name}`}
            className="pointer-events-auto absolute bottom-1.5 right-1.5 grid h-8 w-8 place-items-center rounded-full bg-black/70 text-white opacity-100 backdrop-blur-[2px] transition-[opacity,background-color] hover:bg-osu-pink sm:opacity-0 sm:group-hover:opacity-100"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
});
