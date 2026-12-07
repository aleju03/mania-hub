import type { ReactNode } from "react";
import type { PlayerTab } from "../../lib/player-tabs";

/* Drawn on the 24 grid with the account menu's two-unit stroke, so they sit
   next to its other icons at the same weight. */
const TAB_ICONS: Record<PlayerTab, ReactNode> = {
  // a cup
  best: (
    <>
      <path d="M7 3.5h10v6.2a5 5 0 0 1-10 0z" />
      <path d="M7 5.5H3.8c0 3.4 1.2 5.2 3.6 5.6" />
      <path d="M17 5.5h3.2c0 3.4-1.2 5.2-3.6 5.6" />
      <path d="M12 14.7v3.6" />
      <path d="M7.5 20.8c.4-1.7 1.7-2.5 4.5-2.5s4.1.8 4.5 2.5z" />
    </>
  ),
  // a clock winding back
  recent: (
    <>
      <path d="M4.6 8.2A8.6 8.6 0 1 1 3.4 13" />
      <path d="M3.6 3.6l.9 4.8 4.8-.9" />
      <path d="M12 7.6v4.9l3.3 2" />
    </>
  ),
  // a medal on its ribbon
  firsts: (
    <>
      <path d="M7.6 2.8l4.4 6.6 4.4-6.6" />
      <circle cx="12" cy="15.2" r="5.9" />
      <path d="M10.9 13.6l1.5-1v5.3" strokeWidth="1.6" />
    </>
  ),
  // the skill chart
  skills: (
    <>
      <path d="M12 2.8l9.2 6.7-3.5 10.8H6.3L2.8 9.5z" />
      <path d="M12 8.2l4.6 2.4-2.2 5.2-4.2-.6-2.4-4z" fill="currentColor" fillOpacity="0.35" strokeWidth="1.6" />
    </>
  ),
  // a written page
  about: (
    <>
      <path d="M5 4.4A1.6 1.6 0 0 1 6.6 2.8h7.6L19 7.6v12a1.6 1.6 0 0 1-1.6 1.6H6.6A1.6 1.6 0 0 1 5 19.6z" />
      <path d="M14 3v4.8h4.8" />
      <path d="M8.8 12.4h6.4" />
      <path d="M8.8 16.4h4" />
    </>
  ),
  // a card with another fanned out behind it
  card: (
    <>
      <path d="M7 5.2L4 6.2a1.8 1.8 0 0 0-1.1 2.3L7 19.6" />
      <rect x="9" y="3" width="12" height="18" rx="2" />
      <path d="M15 8.6l2.6 3.4-2.6 3.4-2.6-3.4z" fill="currentColor" fillOpacity="0.35" strokeWidth="1.6" />
    </>
  ),
  // the activity calendar
  activity: (
    <>
      <rect x="3" y="3" width="7.4" height="7.4" rx="1.6" />
      <rect x="13.6" y="3" width="7.4" height="7.4" rx="1.6" fill="currentColor" />
      <rect x="3" y="13.6" width="7.4" height="7.4" rx="1.6" fill="currentColor" />
      <rect x="13.6" y="13.6" width="7.4" height="7.4" rx="1.6" fill="currentColor" fillOpacity="0.35" />
    </>
  ),
};

export function PlayerTabIcon({ tab, className = "" }: { tab: PlayerTab; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {TAB_ICONS[tab]}
    </svg>
  );
}
