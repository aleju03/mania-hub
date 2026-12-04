import { createFileRoute } from "@tanstack/react-router";
import { fetchLiveMapSearchEntry } from "#/lib/live-backend";

// One click from a Discord button into osu!: a link button takes only http(s),
// so the bot links here and this page hands the browser osu://dl/<set>, the
// same link the site's own "open in osu!" buttons use. The tab stays behind,
// so it says what it opened: the map from `?b=<beatmap id>`, or the set's
// cover alone without one.

interface DirectMap {
  title: string;
  artist: string;
  version: string;
  keyCount: number;
  stars: number;
}

const FONT_FACES = [
  [600, "TrackerRound-SemiBold"],
  [400, "TrackerRound-Regular"],
  [900, "TrackerRound-Heavy-v2"],
]
  .map(([weight, file]) => `@font-face { font-family: "Tracker Round"; font-weight: ${weight}; src: url("/fonts/${file}.woff2") format("woff2"); font-display: swap; }`)
  .join("\n");

const PAGE_STYLE = `
  ${FONT_FACES}
  html { color-scheme: dark; }
  html, body { margin: 0; min-height: 100%; }
  body { min-height: 100vh; display: grid; place-items: center; background: hsl(333, 10%, 10%); color: #fff;
    font-family: "Tracker Round", "Inter", "Helvetica Neue", Arial, sans-serif; }
  a { color: inherit; }
  main { width: min(680px, calc(100vw - 48px)); }
  .top { display: flex; gap: 22px; align-items: center; }
  .thumb { width: 112px; height: 112px; border-radius: 12px; background: hsl(333, 10%, 20%) center / cover; flex: none; }
  h1 { margin: 0 0 6px; font-size: 34px; font-weight: 900; line-height: 1.1; }
  .map { font-size: 18px; font-weight: 600; }
  .map span { color: hsl(333, 40%, 90%); font-weight: 400; }
  .diff { font-size: 13px; color: hsl(333, 10%, 70%); margin-top: 4px; }
  .sep { display: inline-block; width: 1px; height: 0.9em; background: currentColor; opacity: .35; margin: 0 10px; vertical-align: -1px; }
  .row { margin-top: 26px; padding-top: 18px; border-top: 1px solid rgb(255 255 255 / .07); display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
  .hint { font-size: 13px; color: hsl(333, 10%, 70%); }
  .row .hint:first-child { flex: 1 1 220px; }
  .btn { padding: 10px 22px; border-radius: 10px; background: hsl(333, 100%, 70%); color: hsl(333, 40%, 10%); font-weight: 900; font-size: 15px; text-decoration: none; }
  .btn:hover { filter: brightness(1.1); }
  @media (max-width: 520px) {
    .top { gap: 16px; }
    .thumb { width: 80px; height: 80px; }
    h1 { font-size: 26px; }
  }
`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function directPage(beatmapsetId: string, map: DirectMap | null): string {
  const direct = `osu://dl/${beatmapsetId}`;
  const web = `https://osu.ppy.sh/beatmapsets/${beatmapsetId}`;
  const cover = `https://assets.ppy.sh/beatmaps/${beatmapsetId}/covers/list@2x.jpg`;
  const details = map
    ? `<div class="map">${escapeHtml(map.title)} <span>by ${escapeHtml(map.artist)}</span></div>
<div class="diff">${escapeHtml(map.version)}<span class="sep"></span>${map.keyCount}K<span class="sep"></span>${map.stars.toFixed(2)}★</div>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${map ? `${escapeHtml(map.title)} - ` : ""}Opening in osu!</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
<div class="top"><div class="thumb" style="background-image: url('${cover}')"></div><div>
<h1>Opening in osu!</h1>
${details}
</div></div>
<div class="row"><span class="hint">Didn't open? Tick "Always allow" when your browser asks.</span><a class="btn" href="${direct}">Open again</a><a class="hint" href="${web}">Beatmap page</a></div>
</main>
<script>location.href = ${JSON.stringify(direct)};</script>
</body>
</html>`;
}

async function loadDirectMap(beatmapsetId: string, beatmapParam: string | null): Promise<DirectMap | null> {
  if (!beatmapParam || !/^\d{1,10}$/.test(beatmapParam)) return null;
  const entry = await fetchLiveMapSearchEntry(Number(beatmapParam));
  // A beatmap id from another set would name the wrong map.
  if (!entry || String(entry.beatmapsetId) !== beatmapsetId) return null;
  return { title: entry.title, artist: entry.artist, version: entry.version, keyCount: entry.keyCount, stars: entry.stars };
}

export const Route = createFileRoute("/osu-direct/$beatmapsetId")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const beatmapsetId = params.beatmapsetId;
        if (!/^\d{1,10}$/.test(beatmapsetId)) return new Response("Invalid beatmapset id", { status: 400 });
        const map = await loadDirectMap(beatmapsetId, new URL(request.url).searchParams.get("b"));
        return new Response(directPage(beatmapsetId, map), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": map ? "public, max-age=3600" : "public, max-age=300",
          },
        });
      },
    },
  },
});
