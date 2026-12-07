import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";

export type PlayerTab = "best" | "recent" | "firsts" | "card" | "about" | "activity" | "skills";

export const PLAYER_TABS: PlayerTab[] = ["best", "recent", "firsts", "skills", "about", "card", "activity"];

/* Literal route paths, so a Link to a tab keeps its typed params. */
export const PLAYER_TAB_ROUTES = {
  best: "/player/$username",
  recent: "/player/$username/recent",
  firsts: "/player/$username/first-places",
  skills: "/player/$username/skills",
  about: "/player/$username/about",
  card: "/player/$username/maniacard",
  activity: "/player/$username/activity",
} as const satisfies Record<PlayerTab, string>;

export function getPlayerTabLabelMsg(tab: PlayerTab): MessageDescriptor {
  if (tab === "best") return msg`Best Performance`;
  if (tab === "recent") return msg`Recent Plays`;
  if (tab === "firsts") return msg`First Places`;
  if (tab === "card") return msg`Maniacard`;
  if (tab === "activity") return msg`Activity`;
  if (tab === "skills") return msg`Skills`;
  return msg`About`;
}
