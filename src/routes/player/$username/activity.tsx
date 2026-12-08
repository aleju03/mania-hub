import { createFileRoute } from "@tanstack/react-router";
import { buildPlayerRouteHead, playerHeadDisplayName } from "../$username";

const TAB = "activity";

export const Route = createFileRoute("/player/$username/activity")({
  head: ({ params, match, matches }) => buildPlayerRouteHead({ username: params.username, displayName: playerHeadDisplayName(matches), origin: match.context.origin, tab: TAB }),
});
