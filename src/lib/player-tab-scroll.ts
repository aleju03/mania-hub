import { useLayoutEffect } from "react";
import { useLocation } from "@tanstack/react-router";
import type { ParsedHistoryState } from "@tanstack/history";

declare module "@tanstack/history" {
  interface HistoryState {
    /* Set by a link that opens a profile at its tabs. The number is new on
       every click, so picking the tab already open scrolls to it again. */
    playerTabScroll?: number;
  }
}

const SETTLE_MS = 20_000;
const doneScrolls = new Set<number>();
/* History state survives a reload, and a reload keeps the reader's place. */
const bootScroll: unknown = typeof window === "undefined" ? undefined : window.history.state?.playerTabScroll;
if (typeof bootScroll === "number") doneScrolls.add(bootScroll);
let lastScroll = 0;

export function playerTabScrollState(prev: ParsedHistoryState) {
  lastScroll = Math.max(Date.now(), lastScroll + 1);
  return { ...prev, playerTabScroll: lastScroll };
}

export function isPlayerTabScrollPending(scroll: number | undefined): scroll is number {
  return scroll !== undefined && !doneScrolls.has(scroll);
}

/* Keeps the tab strip in place while the profile above and below it loads,
   until the reader does anything. On desktop the strip sits under the top
   play cards; on a phone it goes right below the navbar. */
export function usePlayerTabScroll() {
  const scroll = useLocation({ select: (location) => location.state.playerTabScroll });

  useLayoutEffect(() => {
    if (!isPlayerTabScrollPending(scroll)) return;

    const place = () => {
      const strip = document.querySelector("[data-player-tabs]");
      if (!strip) return;
      const navBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 60;
      const offset = window.matchMedia("(min-width: 1024px)").matches ? window.innerHeight * 0.3 : navBottom;
      const top = Math.max(0, strip.getBoundingClientRect().top + window.scrollY - offset);
      if (Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, behavior: "instant" });
    };
    const observer = new ResizeObserver(place);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, finish);
    };
    const finish = () => {
      doneScrolls.add(scroll);
      stop();
    };
    const timer = window.setTimeout(finish, SETTLE_MS);

    place();
    observer.observe(document.body);
    for (const event of events) window.addEventListener(event, finish, { passive: true });
    return () => {
      stop();
      // StrictMode's second run follows at once; a real unmount has no such
      // run, and coming Back must not scroll again.
      window.setTimeout(() => {
        if (window.history.state?.playerTabScroll !== scroll) doneScrolls.add(scroll);
      }, 0);
    };
  }, [scroll]);
}
