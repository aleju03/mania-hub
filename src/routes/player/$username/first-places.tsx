import { createFileRoute } from "@tanstack/react-router";
import { buildPlayerRouteHead } from "../$username";

const TAB = "firsts";

export const Route = createFileRoute("/player/$username/first-places")({
  head: ({ params, match }) => buildPlayerRouteHead({ username: params.username, origin: match.context.origin, tab: TAB }),
});
