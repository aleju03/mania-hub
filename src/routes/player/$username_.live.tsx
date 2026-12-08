import { createFileRoute } from "@tanstack/react-router";
import { msg } from "@lingui/core/macro";

import { LiveSpectatePage } from "../../components/live/LiveSpectatePage";
import { getI18n } from "../../lib/i18n";
import { fetchLivePlayerSummaryDirect } from "../../lib/live-backend";
import { loadTitlePlayerName } from "../../lib/shown-names-server";
import { pageSeo } from "../../lib/seo";

export const Route = createFileRoute("/player/$username_/live")({
  // The link may carry an id, and the player may show another name: the title reads by that one.
  loader: async ({ params }): Promise<{ name: string; userId: number } | null> => {
    const key = params.username;
    const summary = await fetchLivePlayerSummaryDirect(key, /^\d+$/.test(key) ? { lookup: "id" } : {}).catch(() => null);
    return summary ? { name: await loadTitlePlayerName(summary.user.id, summary.user.username), userId: summary.user.id } : null;
  },
  head: ({ params, match, loaderData }) => {
    const i18n = getI18n(match.context.locale);
    return pageSeo({
      title: i18n._(msg`Spectating ${loaderData?.name ?? params.username}`),
      description: i18n._(msg`Spectate ${loaderData?.name ?? params.username} playing osu!mania live.`),
      path: `/player/${encodeURIComponent(params.username)}/live`,
      origin: match.context.origin,
      imageTitle: "Live",
      // Live only while they stream; nothing here for a crawler.
      noindex: true,
    });
  },
  component: LivePage,
});

function LivePage() {
  const { username } = Route.useParams();
  return <LiveSpectatePage user={username} userId={Route.useLoaderData()?.userId ?? null} />;
}
