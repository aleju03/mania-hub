import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { titlePlayerName } from "../lib/shown-names-server";
import { ArrowLeft, Check, Download, Flag, Heart, Lock, MonitorPlay, Settings } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { getI18n } from "../lib/i18n";
import { PageHeader } from "../components/layout/PageHeader";
import { SKIN_FALLBACK_ACCENT, SkinKeymodeTags, SkinPreviewImage } from "../components/skins/SkinCard";
import { SkinAssetExplorer } from "../components/skins/SkinAssetExplorer";
import { SimilarSkins } from "../components/skins/SimilarSkins";
import { SkinPreviewEditorModal } from "../components/skins/SkinPreviewEditorModal";
import { SkinSettingsModal } from "../components/skins/SkinSettingsModal";
import { SkinReportModal } from "../components/skins/SkinReportModal";
import { SkinUpdateModal } from "../components/skins/SkinUpdateModal";
import { Avatar } from "../components/ui/Avatar";
import { useAuth } from "../lib/auth-context";
import { formatTimeAgo } from "../lib/format";
import { useLocale } from "../lib/locale-context";
import { linkify } from "../lib/linkify";
import { skinEventProperties } from "../lib/analytics-skins";
import { track } from "../lib/analytics";
import {
  dehydrateReplaySkinSettings,
  fetchMyReplaySkinCached,
  setMyReplaySkin,
  writeMyReplaySkinMemory,
} from "../lib/replay-owner-skin";
import { importReplaySkinFromOsk } from "../lib/replay-skin-import";
import { canModerateSkinKeymodes, fetchSkinById, formatKeymodes, formatSkinFileSize, keymodeLabel, pickedSkinLazerBodies, pingSkinView, readSkinsBrowseEntry, skinDownloadUrl, skinNoteShapeLabel, skinOskFileUrl, skinScreenshotLabel, type SkinSummary } from "../lib/skins";
import { useSkinLike } from "../lib/use-liked-skins";
import { pageSeo } from "../lib/seo";
import { useScrollRestoreRef } from "../lib/use-scroll-restore";
import { UsernameText } from "../components/ui/UsernameText";

export const Route = createFileRoute("/skins_/$id")({
  loader: async ({ params }) => {
    try {
      return await fetchSkinById({ data: { id: params.id } });
    } catch {
      return null;
    }
  },
  head: ({ match }) => {
    const skin = match.loaderData as SkinSummary | null | undefined;
    const i18n = getI18n(match.context.locale);
    if (!skin) {
      return pageSeo({
        title: i18n._(msg`Skin`),
        description: i18n._(msg`osu!mania skins on Mania Tracker.`),
        path: `/skins/${match.params.id}`,
        origin: match.context.origin,
        imageKind: "skins",
        noindex: true,
      });
    }
    const keymodes = formatKeymodes(skin.keymodes, skin.specialKeymodes) || "mania";
    return pageSeo({
      title: skin.name,
      description: skin.description?.replace(/\s+/g, " ").slice(0, 160)
        || i18n._(msg`${skin.name}, an osu!mania skin for ${keymodes} uploaded by ${titlePlayerName(skin.ownerUserId, skin.ownerUsername)}. Download the .osk or browse more skins.`),
      path: `/skins/${skin.slug ?? skin.id}`,
      origin: match.context.origin,
      // A private skin only ever renders for its uploader, so the page must not
      // be indexed and its art must not travel in an embed card.
      noindex: skin.visibility === "private",
      // Skins without a rendered preview fall back to the falling-notes card.
      // The preview renders 16:9, not the 1.91:1 of the generated cards, so its
      // real size travels with it or scrapers crop the embed.
      // The preview of a private skin is behind a capability URL no scraper
      // holds, so it would render as a broken card anyway.
      image: (skin.visibility === "private" ? null : skin.previewUrl) ?? undefined,
      imageWidth: skin.previewWidth,
      imageHeight: skin.previewHeight,
      imageKind: "skins",
    });
  },
  component: SkinDetailPage,
});

interface GalleryItem {
  url: string;
  width: number | null;
  height: number | null;
  label: string;
  // The keymode this render is of, when it is one: the similar-skins strip
  // fronts every card with the same keymode the viewer has open here.
  keys: number | null;
}

function SkinDetailPage() {
  const loaded = Route.useLoaderData() as SkinSummary | null;
  // The similar strip links skin pages to each other, so this component now
  // re-renders in place instead of remounting when the param changes. Keying
  // the view by skin resets everything held per skin: the chosen hero image,
  // the replay-skin button, whichever modal was open.
  return <SkinDetailView key={loaded?.id ?? "missing"} loaded={loaded} />;
}

function SkinDetailView({ loaded }: { loaded: SkinSummary | null }) {
  const locale = useLocale();
  // Editing the previews hands back the updated skin; holding it locally shows
  // the new cover and renders right away, without waiting out the browser
  // cache on /api/skins/get.
  const [edited, setEdited] = useState<SkinSummary | null>(null);
  const skin = edited?.id === loaded?.id ? edited ?? loaded : loaded;
  const { t } = useLingui();
  const params = Route.useParams();
  const auth = useAuth();
  const navigate = useNavigate();
  const historyIndex = useRouterState({ select: (state) => state.location.state.__TSR_index });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [editingPreviews, setEditingPreviews] = useState(false);
  const [updatingFile, setUpdatingFile] = useState(false);

  // Stepping back keeps the browse page's filters, page and scroll; only a skin
  // reached from somewhere else takes the plain /skins route.
  const goBackToBrowse = () => {
    const browseEntry = readSkinsBrowseEntry();
    if (browseEntry != null && browseEntry === historyIndex - 1 && typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
      return;
    }
    void navigate({ to: "/skins", search: {} });
  };

  // Opened from a scrolled grid, this page would otherwise paint its first
  // frame at the offset the browser clamped into the shorter document.
  const scrollRestoreRef = useScrollRestoreRef();

  // Canonicalize pre-slug links: a skin opened via its raw id gets its URL
  // swapped for the slug without a reload.
  useEffect(() => {
    if (skin?.slug && params.id !== skin.slug) {
      void navigate({ to: "/skins/$id", params: { id: skin.slug }, replace: true });
    }
  }, [skin?.slug, params.id, navigate]);
  // Counts the open. Fired from the browser so the backend sees the reader's
  // own address for its per-visitor dedup - the loader below runs on the
  // server, which would put everyone in one bucket - and so the crawlers the
  // skins sitemap invites, which never run this, never count. Silent either
  // way: a view that failed to register is not worth a message on the page.
  const viewedRef = skin?.slug ?? skin?.id ?? null;
  const viewCountable = skin?.status === "published" && skin.visibility !== "private";
  useEffect(() => {
    if (!viewedRef || !viewCountable) return;
    pingSkinView(viewedRef);
  }, [viewedRef, viewCountable]);

  // "Use for my replays": idle -> working (download + import + save) -> set.
  const [replaySkinStatus, setReplaySkinStatus] = useState<"idle" | "working" | "set">("idle");
  const [replaySkinError, setReplaySkinError] = useState<string | null>(null);

  // Whether THIS skin is already the viewer's replay skin, fetched after
  // mount so the page never blocks on it; the button starts in its idle
  // state and flips to "yours" once the answer lands.
  const viewerId = auth.viewer?.id ?? null;
  const skinId = skin?.id ?? null;
  const skinStatus = skin?.status ?? null;
  useEffect(() => {
    if (!viewerId || !skinId || skinStatus !== "published") return;
    let cancelled = false;
    void fetchMyReplaySkinCached(viewerId)
      .then((record) => {
        if (!cancelled) setReplaySkinStatus(record?.skin.id === skinId ? "set" : "idle");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [viewerId, skinId, skinStatus]);

  const setAsMyReplaySkin = async () => {
    if (!skin || !viewerId || replaySkinStatus !== "idle") return;
    // The streaming endpoint is CORS-safe and does not count as a download.
    const oskFileUrl = skinOskFileUrl(skin);
    if (!oskFileUrl) return;
    setReplaySkinStatus("working");
    setReplaySkinError(null);
    try {
      const response = await fetch(oskFileUrl);
      if (!response.ok) throw new Error("osk_fetch_failed");
      const blob = await response.blob();
      const result = await importReplaySkinFromOsk(new File([blob], `${skin.name}.osk`), {
        targetKeyCount: skin.keymodes[0] ?? 4,
        lazerBodies: pickedSkinLazerBodies(skin),
      });
      const payload = dehydrateReplaySkinSettings(result.settings);
      const outcome = await setMyReplaySkin({ data: { skinId: skin.id, settingsJson: JSON.stringify(payload) } });
      if (!outcome.ok) {
        setReplaySkinStatus("idle");
        setReplaySkinError(
          outcome.error === "not_logged_in"
            ? t`Sign in to set a replay skin.`
            : outcome.error === "payload_too_large"
              ? t`This skin's settings are too large to store.`
              : t`Setting the replay skin failed. Try again.`,
        );
        return;
      }
      writeMyReplaySkinMemory(viewerId, {
        skin,
        settings: payload,
        updatedAt: new Date().toISOString(),
        private: skin.visibility === "private",
      });
      setReplaySkinStatus("set");
    } catch {
      setReplaySkinStatus("idle");
      setReplaySkinError(t`Setting the replay skin failed. Try again.`);
    }
  };

  // Gallery: one playfield preview per keymode, then uploader screenshots.
  // Older uploads only have the single cover preview.
  const gallery = useMemo<GalleryItem[]>(() => {
    if (!skin) return [];
    const previews: GalleryItem[] = skin.previews.length > 0
      ? skin.previews.map((preview) => ({ url: preview.url, width: preview.width, height: preview.height, label: keymodeLabel(preview.keys, skin.specialKeymodes), keys: preview.keys }))
      : skin.previewUrl
        ? [{ url: skin.previewUrl, width: skin.previewWidth, height: skin.previewHeight, label: t`Preview`, keys: null }]
        : [];
    const screenshots: GalleryItem[] = skin.screenshots.map((shot, index) => ({
      url: shot.url,
      width: shot.width,
      height: shot.height,
      label: skinScreenshotLabel(shot, index),
      keys: null,
    }));
    return [...previews, ...screenshots];
  }, [skin, t]);
  const [heroIndex, setHeroIndex] = useState(() => {
    const coverIndex = skin?.previewUrl ? gallery.findIndex((item) => item.url === skin.previewUrl) : -1;
    return coverIndex >= 0 ? coverIndex : 0;
  });
  const hero = gallery[Math.min(heroIndex, Math.max(0, gallery.length - 1))];

  const isOwner = skin != null && auth.viewer?.id === skin.ownerUserId;
  const isPrivate = skin?.visibility === "private";
  const canReport = skin != null && !isOwner && skin.status === "published" && !isPrivate;
  // Only a skin everyone can see can be liked.
  const likeable = skin?.status === "published" && !isPrivate;
  // Older cached/backend summaries only carry the primary shape, so keep that
  // as a fallback while newer ones can name every keymode's distinct art.
  const noteShapes = skin?.noteShapes?.length
    ? skin.noteShapes
    : skin?.noteShape
      ? [skin.noteShape]
      : [];
  // The keymode-moderator grant: the settings entry point opens for them on
  // anyone's public skin, and the modal shows only the keymode labels and the
  // screenshot prune.
  const isKeymodeModerator = skin != null && !isOwner && !auth.isAdmin
    && canModerateSkinKeymodes(auth.viewer?.id)
    && skin.visibility === "public"
    && (skin.keymodes.some((keys) => keys >= 2) || skin.screenshots.length > 0);

  return (
    <div ref={scrollRestoreRef} className="relative flex min-h-screen flex-col [&_.bg-osu-b4]:bg-[color-mix(in_srgb,var(--color-osu-b3)_80%,var(--color-osu-b5))]">
      <div className="relative z-10 flex flex-1 flex-col overflow-clip">
        <div className="relative z-10 flex flex-1 flex-col">
          <PageHeader
            iconSrc="/images/icons/skins.svg"
            title={
              <Link to="/skins" search={{}} className="transition-colors hover:text-white">
                <Trans>osu!mania skins</Trans>
              </Link>
            }
            right={
              <button
                type="button"
                onClick={goBackToBrowse}
                className="inline-flex items-center gap-1.5 rounded-lg bg-osu-b4 px-2.5 py-1.5 text-[11px] font-semibold text-osu-l2 transition-colors cursor-pointer hover:bg-osu-b3 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span><Trans>back to skins</Trans></span>
              </button>
            }
          />

          <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-6 sm:px-5">
            {!skin ? (
              <div className="mx-auto max-w-md px-4 py-20 text-center">
                <div className="text-sm font-bold text-white"><Trans>This skin is not available.</Trans></div>
                <p className="mt-2 text-[12px] text-osu-f1"><Trans>It may have been removed by its uploader.</Trans></p>
                <Link
                  to="/skins"
                  search={{}}
                  className="mt-4 inline-block rounded-full bg-osu-pink px-5 py-1.5 text-[12.5px] font-bold text-white transition hover:brightness-110"
                >
                  <Trans>Browse skins</Trans>
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="min-w-0">
                  <div className="overflow-hidden rounded-xl border border-osu-b3/20 bg-osu-b4">
                    {hero ? (
                      // Keyed on the url so a gallery click remounts it: the
                      // thumbnail strip has already decoded that image, so the
                      // fade only ever plays on the first load, and swapping
                      // previews stays instant.
                      <SkinPreviewImage
                        key={hero.url}
                        src={hero.url}
                        alt={`${skin.name} ${hero.label}`}
                        width={hero.width ?? 1280}
                        height={hero.height ?? 720}
                        loading="eager"
                        className="aspect-video w-full object-cover"
                      />
                    ) : (
                      <div className="flex aspect-video w-full items-center justify-center text-[12px] text-osu-f1">
                        <Trans>No preview available.</Trans>
                      </div>
                    )}
                    {/* Accent bar, same note-art colour the browse card carries. */}
                    <div
                      className="h-[3px] w-full"
                      style={{ backgroundColor: skin.accentColor ?? SKIN_FALLBACK_ACCENT }}
                      aria-hidden="true"
                    />
                  </div>
                  {gallery.length > 1 && (
                    // Thumbnails share the column evenly instead of stopping
                    // short of it: a fixed width left a stub of dead space at
                    // the end of the row, against the full-width hero above and
                    // the .osk strip below. auto-fit drops the tracks nothing
                    // sits in, so the row fills whatever the gallery holds. The
                    // width cap is for the two or three preview case, where a
                    // track would otherwise run a third of the column wide: it
                    // holds tiles to 160px and centres the short row.
                    // (The track max has to stay 1fr. A definite one - 160px,
                    // say - is what auto-fit counts columns with, which lays
                    // five previews out three-then-two.)
                    <div
                      className="mx-auto mt-3 grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-2"
                      style={{ maxWidth: gallery.length * 160 + (gallery.length - 1) * 8 }}
                    >
                      {gallery.map((item, index) => (
                        <button
                          key={item.url}
                          type="button"
                          onClick={() => setHeroIndex(index)}
                          aria-pressed={index === heroIndex}
                          aria-label={t`Show ${item.label}`}
                          // Uploader-typed names run longer than "4K" does, so
                          // the strip truncates and the full one lives here.
                          title={item.label}
                          className={`w-full overflow-hidden rounded-lg border text-left transition-colors duration-100 cursor-pointer ${
                            index === heroIndex ? "border-osu-pink" : "border-osu-b3/40 hover:border-osu-f1/40"
                          }`}
                        >
                          <SkinPreviewImage
                            src={item.url}
                            alt={item.label}
                            className="aspect-video w-full object-cover"
                          />
                          <div className={`truncate px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums ${
                            index === heroIndex ? "bg-osu-pink text-white" : "bg-osu-b4 text-osu-l2"
                          }`}>
                            {item.label}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                  <SkinAssetExplorer skin={skin} />
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                  <div className="relative rounded-xl border border-osu-b3/20 bg-osu-b4 px-4 py-4">
                    {canReport && (
                      <button
                        type="button"
                        onClick={() => setReportOpen(true)}
                        title={t`Report skin`}
                        aria-label={t`Report skin`}
                        className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full text-osu-f1/70 transition-colors cursor-pointer hover:bg-osu-b3/50 hover:text-white"
                      >
                        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <div className={`flex flex-wrap items-center gap-2 ${canReport ? "pr-7" : ""}`}>
                      {/* Skin names run long and often carry no spaces, so the
                          heading breaks mid-word rather than spilling out of
                          the 320px column. */}
                      <h1 className="min-w-0 max-w-full break-words text-[18px] font-bold leading-tight text-white [overflow-wrap:anywhere]">
                        {skin.name}
                      </h1>
                      {skin.status === "hidden" && (
                        <span className="rounded bg-osu-b5 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-osu-f1">
                          <Trans>hidden</Trans>
                        </span>
                      )}
                      {isPrivate && (
                        <span className="inline-flex items-center gap-1 rounded bg-osu-b5 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-osu-f1">
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          <Trans>private</Trans>
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-osu-f1">
                      {skin.author && (
                        <>
                          <span>
                            <Trans>by <span className="font-semibold text-osu-l2">{skin.author}</span></Trans>
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span><Trans>uploaded by</Trans></span>
                      <Link
                        to="/player/$username"
                        params={{ username: skin.ownerUsername }}
                        className="inline-flex items-center gap-1.5 font-semibold text-osu-l2 transition-colors hover:text-white"
                      >
                        <Avatar userId={skin.ownerUserId} size={16} shape="circle" />
                        <UsernameText username={skin.ownerUsername} userId={skin.ownerUserId} />
                      </Link>
                      {/* Reads as the browse card does: time in the catalog,
                          not time since the upload. The exact upload date is a
                          fact row further down. */}
                      {(skin.listedAt ?? skin.publishedAt) && (
                        <span suppressHydrationWarning>{formatTimeAgo(skin.listedAt ?? skin.publishedAt!, locale)}</span>
                      )}
                    </div>
                    {skin.description && (
                      /* Descriptions credit sources with long unbroken URLs, so
                         break anywhere rather than spill out of the column. */
                      <p className="mt-3 whitespace-pre-line break-words text-[13px] leading-relaxed text-osu-l2 [overflow-wrap:anywhere]">
                        {linkify(skin.description).map((segment, index) =>
                          segment.kind === "link" ? (
                            <a
                              key={index}
                              href={segment.href}
                              target="_blank"
                              rel="noopener noreferrer nofollow ugc"
                              className="font-semibold text-osu-l2 underline decoration-osu-pink/50 underline-offset-2 transition-colors hover:text-white hover:decoration-osu-pink"
                            >
                              {segment.text}
                            </a>
                          ) : (
                            <span key={index}>{segment.text}</span>
                          ),
                        )}
                      </p>
                    )}
                    {(skin.oskUrl || likeable) && (
                      <div className="mt-4 flex gap-2">
                        {skin.oskUrl && (
                          <a
                            href={(isPrivate ? null : skinDownloadUrl(skin.id)) ?? skin.oskUrl}
                            onClick={() => track("skin_download", skinEventProperties(skin))}
                            className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-osu-pink px-5 py-2 text-[13px] font-bold text-white transition hover:brightness-110"
                          >
                            <Download className="h-4 w-4" aria-hidden="true" />
                            <Trans>Download .osk</Trans>
                            {skin.oskSizeBytes ? (
                              <span className="font-semibold text-white/75 tabular-nums">{formatSkinFileSize(skin.oskSizeBytes)}</span>
                            ) : null}
                          </a>
                        )}
                        {likeable && <SkinLikeButton key={skin.id} skin={skin} />}
                      </div>
                    )}
                    {auth.viewer && skin.status === "published" && skin.oskUrl && (
                      <div className="mt-2">
                        {replaySkinStatus === "set" ? (
                          <>
                            <div className="flex w-full items-center justify-center gap-2 rounded-full border border-osu-pink/45 bg-osu-pink/10 px-5 py-2 text-[13px] font-bold text-osu-pink-light">
                              <Check className="h-4 w-4" aria-hidden="true" />
                              <Trans>Your replay skin</Trans>
                            </div>
                            <p className="mt-1.5 text-center text-[11px] text-osu-f1">
                              <Trans>
                                Anyone watching your replays sees it.{" "}
                                <Link to="/settings" className="font-semibold text-osu-l2 transition-colors hover:text-white">
                                  customize it in settings
                                </Link>
                              </Trans>
                            </p>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void setAsMyReplaySkin()}
                            disabled={replaySkinStatus === "working"}
                            title={t`Play this skin in your own replays for everyone who watches them`}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-osu-b3/50 px-5 py-2 text-[13px] font-bold text-osu-l2 transition-colors cursor-pointer hover:border-osu-pink/45 hover:text-white disabled:opacity-50"
                          >
                            <MonitorPlay className="h-4 w-4" aria-hidden="true" />
                            {replaySkinStatus === "working" ? <Trans>Setting up…</Trans> : <Trans>Use for my replays</Trans>}
                          </button>
                        )}
                        {replaySkinError && (
                          <p className="mt-1.5 text-center text-[12px] font-semibold text-osu-red-light">{replaySkinError}</p>
                        )}
                      </div>
                    )}
                  </div>

                  <dl className="rounded-xl border border-osu-b3/20 bg-osu-b4 px-4 py-1 text-[12.5px]">
                    <FactRow label={t`Keymodes`}>
                      <SkinKeymodeTags keymodes={skin.keymodes} specialKeymodes={skin.specialKeymodes} max={10} />
                    </FactRow>
                    {isPrivate ? (
                      <FactRow label={t`Visible to`}>
                        <span className="text-osu-l1"><Trans>only you</Trans></span>
                      </FactRow>
                    ) : (
                      <>
                        <FactRow label={t`Downloads`}>
                          <span className="tabular-nums text-osu-l1">{skin.downloadCount.toLocaleString("en-US")}</span>
                        </FactRow>
                        <FactRow label={t`Views`}>
                          <span className="tabular-nums text-osu-l1">{(skin.viewCount ?? 0).toLocaleString("en-US")}</span>
                        </FactRow>
                      </>
                    )}
                    {noteShapes.length > 0 && (
                      <FactRow label={t`Notes`}>
                        <span className="text-osu-l1">{noteShapes.map(skinNoteShapeLabel).join(", ")}</span>
                      </FactRow>
                    )}
                    {skin.resolution && (
                      <FactRow label={t`Made for`}>
                        <span className="tabular-nums text-osu-l1">{skin.resolution}</span>
                      </FactRow>
                    )}
                    {(skin.laneCover || skin.maniaStage || skin.lazer || skin.percy) && (
                      <FactRow label={t`Includes`}>
                        <span className="text-osu-l1">
                          {[
                            skin.percy ? t`Percy LNs` : null,
                            skin.laneCover ? t`lane cover` : null,
                            skin.maniaStage ? t`mania stage` : null,
                            skin.lazer ? t`lazer edits` : null,
                          ].filter(Boolean).join(", ")}
                        </span>
                      </FactRow>
                    )}
                    {skin.oskSizeBytes ? (
                      <FactRow label={t`File size`}>
                        <span className="tabular-nums text-osu-l1">{formatSkinFileSize(skin.oskSizeBytes)}</span>
                      </FactRow>
                    ) : null}
                    {skin.publishedAt && (
                      <FactRow label={t`Uploaded`}>
                        <span className="tabular-nums text-osu-l1" suppressHydrationWarning>
                          {new Date(skin.publishedAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
                        </span>
                      </FactRow>
                    )}
                    {/* Only there once the uploader has shipped a newer build
                        of the file; a rename or a preview edit is not that. */}
                    {skin.oskUpdatedAt && (
                      <FactRow label={t`File updated`}>
                        <span className="tabular-nums text-osu-l1" suppressHydrationWarning>
                          {new Date(skin.oskUpdatedAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
                        </span>
                      </FactRow>
                    )}
                  </dl>

                  {canReport && <SkinReportModal skin={skin} open={reportOpen} onClose={() => setReportOpen(false)} />}

                  {(isOwner || auth.isAdmin || isKeymodeModerator) && (
                    <>
                      {/* One entry point for everything owner-side; the modal
                          holds name, keymodes, visibility, file, previews and
                          delete, so the sidebar stays one button. A keymode
                          moderator gets the same button, but their modal is
                          just the keymode labels and the screenshot prune. */}
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-osu-b3/50 px-5 py-2 text-[13px] font-bold text-osu-l2 transition-colors cursor-pointer hover:border-osu-pink/45 hover:text-white"
                      >
                        <Settings className="h-4 w-4" aria-hidden="true" />
                        {isOwner ? <Trans>Skin settings</Trans> : <Trans>Moderate skin</Trans>}
                      </button>
                      <SkinSettingsModal
                        skin={skin}
                        open={settingsOpen}
                        onClose={() => setSettingsOpen(false)}
                        onSaved={setEdited}
                        onDeleted={() => {
                          setSettingsOpen(false);
                          void navigate({ to: "/skins", search: {} });
                        }}
                        onUpdateFile={() => {
                          setSettingsOpen(false);
                          setUpdatingFile(true);
                        }}
                        onEditPreviews={() => {
                          setSettingsOpen(false);
                          setEditingPreviews(true);
                        }}
                      />
                      <SkinPreviewEditorModal
                        skin={skin}
                        open={editingPreviews}
                        onClose={() => setEditingPreviews(false)}
                        onSaved={setEdited}
                      />
                      <SkinUpdateModal
                        skin={skin}
                        open={updatingFile}
                        onClose={() => setUpdatingFile(false)}
                        onUpdated={(next) => {
                          setEdited(next);
                          setHeroIndex(0);
                        }}
                      />
                    </>
                  )}
                </div>
              </div>
            )}
            {/* Only a skin on the catalog offers lookalikes: the endpoint
                404s hidden and private refs (it is tokenless, so it answers
                only for skins with a public page), and asking anyway would
                just burn a request. */}
            {skin && skin.status === "published" && skin.visibility === "public" && (
              <SimilarSkins skinRef={skin.slug ?? skin.id} keys={hero?.keys ?? null} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SkinLikeButton({ skin }: { skin: SkinSummary }) {
  const { t } = useLingui();
  const { liked, likeCount, canLike, own, toggle } = useSkinLike(skin);
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!canLike}
      aria-pressed={liked}
      aria-label={t`${likeCount.toLocaleString("en-US")} likes`}
      title={own ? t`Your skin` : liked ? t`Unlike` : t`Like`}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-[13px] font-bold transition-colors ${
        liked ? "border-osu-pink/45 bg-osu-pink/10 text-osu-pink-light" : "border-osu-b3/50 text-osu-l2"
      } ${canLike ? "cursor-pointer hover:border-osu-pink/45 hover:text-osu-pink-light" : "cursor-default"}`}
    >
      <Heart className="h-4 w-4" fill={liked ? "currentColor" : "none"} aria-hidden="true" />
      <span className="tabular-nums">{likeCount.toLocaleString("en-US")}</span>
    </button>
  );
}

function FactRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-osu-b3/25 py-2.5 last:border-b-0">
      <dt className="shrink-0 text-osu-f1">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
