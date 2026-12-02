import { useId, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

// The empty search answer for a lone id or link: the catalog has nothing
// there, and only osu! can say whether it is a map, so the button asks it. Inked like the Friends
// board doodle and the /bbcode margin doodles.

export type AddMapStatus = "adding" | "missing" | "error" | "busy" | null;

function Sketch({ children }: { children: ReactNode }) {
  return (
    <>
      <g>{children}</g>
      <g transform="translate(0.6 -0.5)" opacity={0.4}>{children}</g>
    </>
  );
}

function Rough({ id, scale = 1.1, children }: { id: string; scale?: number; children: ReactNode }) {
  return (
    <>
      <defs>
        <filter id={id}>
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves={2} seed={7} />
          <feDisplacementMap in="SourceGraphic" scale={scale} />
        </filter>
      </defs>
      <g filter={`url(#${id})`}>{children}</g>
    </>
  );
}

/** One mania lane: a note, an empty dashed note above it, and a plus. */
function NoteDoodle({ className }: { className: string }) {
  const id = `add-map-note-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 30 24" className={`${className} shrink-0 overflow-visible`} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <Rough id={id}>
        <Sketch>
          <path d="M 2.6 1.8 C 2.8 9 2.4 15 2.7 22.4 M 18.4 1.7 C 18.2 9 18.6 15 18.3 22.5" opacity={0.45} strokeWidth={1.2} />
          <path d="M 5.3 15.2 L 15.7 15 L 15.8 19.3 L 5.4 19.5 Z" />
          <path d="M 5.4 4.6 L 15.6 4.4 L 15.7 8.7 L 5.5 8.9 Z" strokeDasharray="2.2 2" />
          <path d="M 25.1 7.6 L 25.2 15.2 M 21.4 11.5 L 28.9 11.3" strokeWidth={1.5} />
        </Sketch>
      </Rough>
    </svg>
  );
}

export function AddMapPrompt({ status, onAdd }: { status: AddMapStatus; onAdd: () => void }) {
  const { t } = useLingui();
  const line = status === "missing"
    ? t`osu! has no mania map with that id.`
    : status === "error"
      ? t`Couldn't reach osu!. Try again in a bit.`
      : status === "busy"
        ? t`A lot of maps were added just now. Try again in a few minutes.`
      : t`Nothing here with that id yet.`;
  const action = status === "adding" ? t`Looking it up...` : t`Look it up on osu!`;
  const canAct = status !== "missing";

  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center">
      <span className="text-[13px] text-osu-f1">{line}</span>
      {canAct ? (
        <button
          type="button"
          onClick={onAdd}
          disabled={status === "adding"}
          className="group flex items-center gap-2.5 rounded-xl py-2 pl-3 pr-4 text-[14px] font-semibold text-osu-pink-light transition-colors hover:text-white disabled:cursor-default disabled:opacity-60"
        >
          <NoteDoodle className="h-6 w-[30px] group-hover:animate-[friends-doodle-wobble_0.55s_ease-in-out]" />
          {action}
        </button>
      ) : null}
    </div>
  );
}
