import { createFileRoute } from "@tanstack/react-router";
import { buildPlayerRouteHead, playerHeadDisplayName } from "../$username";

const TAB = "recent";

export const Route = createFileRoute("/player/$username/recent")({
  head: ({ params, match, matches }) => buildPlayerRouteHead({ username: params.username, displayName: playerHeadDisplayName(matches), origin: match.context.origin, tab: TAB }),
});
