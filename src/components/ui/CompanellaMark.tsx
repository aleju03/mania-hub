import { useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useLingui } from "@lingui/react/macro";

import { Video } from "lucide-react";

import { KNOWN_APPS, MAMESTAGRAM_APP, MANUAL_ENTRY_APP, PPYSB_APP, REPLAY_IMPORT_APP, TORII_APP, knownApp } from "../../lib/companella-integration/shared";
import { useScoreVideo } from "../../lib/score-videos";
import { privateServer, privateServerLogo } from "../../lib/private-servers";

// Marks a score row that came from an app import (Companella, Hashi) instead of osu!, with the icon of the
// app that sent it; a row without one predates the field and was Companella. The icon is full colour on a solid
// disc, so it is an <img>, not a mask like the mod glyphs. The small mark copies keep a row from pulling the originals.
// Rows draw their content above a full-row button with pointer events off, so the mark turns them back on for its
// own hover label and, on a Hashi play, its link to /hashi. A play an admin imported from the player's replay
// files carries no mark, and one an admin entered by hand carries a link to its video when it has one.
// A play added from a private server (Mamestagram, Torii, ppy.sb) carries the server's logo.
export function CompanellaMark({ app, video, className = "h-[18px] w-[18px]" }: { app?: string; video?: string; className?: string }) {
  const { t } = useLingui();
  const known = knownApp(app) ?? KNOWN_APPS.companella;
  const { hover, tooltip } = useMarkTip(t`Sent through ${known.name}`);
  const isBridge = app === "mania-bridge";

  if (app === MANUAL_ENTRY_APP) return video ? <VideoMark video={video} className={className} /> : null;
  if (app === REPLAY_IMPORT_APP) return null;
  if (app === MAMESTAGRAM_APP || app === TORII_APP || app === PPYSB_APP) return <ServerMark server={app} className={className} />;

  const image = (
    <img
      src={known.mark}
      alt={t`Sent through ${known.name}`}
      width={48}
      height={48}
      loading="lazy"
      // Companella's mark is a dark disc inside a thin ring with a pixel of
      // margin, so at the same box it reads smaller than Hashi's full-bleed one.
      className={`inline-block rounded-full align-middle ${isBridge ? "" : "scale-[1.15]"} ${className}`}
      // Hashi's mark is drawn in the default pink (hue 333), so it turns with the theme's hue and saturation.
      style={isBridge ? { filter: "hue-rotate(calc((var(--theme-hue) - 333) * 1deg)) saturate(var(--theme-sat))" } : undefined}
    />
  );

  return (
    <>
      {isBridge ? (
        <Link
          to="/hashi"
          onClick={(event) => event.stopPropagation()}
          className="pointer-events-auto relative z-10 inline-flex flex-shrink-0 rounded-full hover:brightness-110"
          {...hover}
        >
          {image}
        </Link>
      ) : (
        <span className="pointer-events-auto relative z-10 inline-flex flex-shrink-0 cursor-default" {...hover}>
          {image}
        </span>
      )}
      {tooltip}
    </>
  );
}

/** The logo of the private server a play was added from. */
export function ServerMark({ server, className = "h-[18px] w-[18px]" }: { server: string; className?: string }) {
  const { t } = useLingui();
  const name = privateServer(server)?.name ?? server;
  const label = t`Played on ${name}`;
  const { hover, tooltip } = useMarkTip(label);
  return (
    <>
      <span className="pointer-events-auto relative z-10 inline-flex flex-shrink-0 cursor-default" {...hover}>
        <img
          src={privateServerLogo(server)}
          alt={label}
          width={64}
          height={64}
          loading="lazy"
          className={`inline-block rounded-full align-middle ${className}`}
        />
      </span>
      {tooltip}
    </>
  );
}

/** The app a play was sent through, as the details line names it, linked to
 *  its about page: none for a play an admin entered or imported from replay files. */
export function sentThrough(app: string | undefined, imported: boolean): { name: string; to?: "/hashi" | "/news/companella" } | null {
  if (!imported || app === MANUAL_ENTRY_APP || app === REPLAY_IMPORT_APP) return null;
  if (app === MAMESTAGRAM_APP) return { name: "Mamestagram" };
  if (app === TORII_APP) return { name: "Torii" };
  if (app === PPYSB_APP) return { name: "ppy.sb" };
  if (app === "mania-bridge") return { name: KNOWN_APPS["mania-bridge"].name, to: "/hashi" };
  return { name: (knownApp(app) ?? KNOWN_APPS.companella).name, to: "/news/companella" };
}

// A link to a play's video: the one an admin entered a play from, or a proof
// video an admin attached to an official play.
export function VideoMark({ video, className = "h-[18px] w-[18px]" }: { video: string; className?: string }) {
  const { t } = useLingui();
  const label = t`Watch video`;
  const { hover, tooltip } = useMarkTip(label);
  return (
    <>
      <a
        href={video}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        className={`pointer-events-auto relative z-10 inline-flex flex-shrink-0 items-center justify-center rounded-full bg-osu-b3 text-white hover:brightness-110 ${className}`}
        {...hover}
      >
        <Video className="h-[60%] w-[60%]" strokeWidth={2.25} />
      </a>
      {tooltip}
    </>
  );
}

/** The proof video mark of an official play named by any of its ids, for rows drawn in a loop. */
export function ScoreVideoMark({ ids, className }: { ids: Array<number | null | undefined>; className?: string }) {
  const video = useScoreVideo(...ids);
  return video ? <VideoMark video={video} className={className} /> : null;
}

/** A hover label in the marks' style, for an element in a row whose content has
 *  pointer events off: spread `hover` on it and render `tooltip` beside it. */
export function useMarkTip(label: string) {
  const [tip, setTip] = useState<{ left: number; top: number } | null>(null);
  const showTip = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({ left: rect.left + rect.width / 2, top: rect.top });
  };
  // A tap toggles the label where there is no hover (phones): the next tap
  // anywhere or a scroll closes it.
  const tapTip = (event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (!label) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTip((current) => (current ? null : { left: rect.left + rect.width / 2, top: rect.top }));
  };
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener("scroll", hide, true);
    // Deferred, so the tap that opened the label does not close it.
    const timer = setTimeout(() => window.addEventListener("click", hide, true), 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("click", hide, true);
    };
  }, [tip]);
  const hover = { onPointerEnter: showTip, onPointerLeave: () => setTip(null) };
  const tooltip = tip && typeof document !== "undefined" ? createPortal(
    <div
      className="pointer-events-none fixed z-[60] -translate-x-1/2 -translate-y-full w-max max-w-60 text-center rounded-lg bg-osu-b3 px-3 py-1.5 text-[12px] font-semibold text-white shadow-xl shadow-black/50"
      // Kept off the screen edges on a phone, where a long difficulty name would overflow.
      style={{ left: Math.min(Math.max(tip.left, 128), window.innerWidth - 128), top: tip.top - 6 }}
    >
      {label}
    </div>,
    document.body,
  ) : null;
  return { hover, tapTip, tooltip };
}

/** Etterna's own logo (etternagame/etterna, Docs/images/etterna-logo-light.svg, MIT), on a play made in Etterna. */
export function EtternaMark({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  const { t } = useLingui();
  const label = t`Played on Etterna`;
  const { hover, tooltip } = useMarkTip(label);
  return (
    <>
      <span className="pointer-events-auto relative z-10 inline-flex flex-shrink-0 cursor-default" {...hover}>
        <svg viewBox="0 0 256 256" role="img" aria-label={label} className={`inline-block rounded-full align-middle ${className}`}>
          <path fill="#333" d="M0 0h256v256H0z" />
          <path fill="#fff" d="M195.3 78.7V39.2h-63.6l-70.4 70.4V216h134v-39.5h-82.4v-28.9h72.3v-40.1h-72.3V78.7z" />
          <path fill="#805faf" d="M61.3 39.2h49.8L61.3 88.9z" />
        </svg>
      </span>
      {tooltip}
    </>
  );
}
