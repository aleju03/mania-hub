import { createFileRoute } from "@tanstack/react-router";

// One click from a Discord button into osu!: a link button takes only http(s),
// so the bot links here and this page hands the browser osu://dl/<set>, the
// same link the site's own "open in osu!" buttons use. The page stays as a
// fallback for a browser that asks first or has no osu! handler.

const PAGE_STYLE = `
  html { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: hsl(333, 10%, 15%); color: #fff;
    font: 15px/1.5 system-ui, sans-serif; }
  main { display: grid; gap: 12px; justify-items: center; text-align: center; padding: 24px; }
  a { color: inherit; }
  .open { padding: 10px 20px; border-radius: 8px; background: hsl(333, 100%, 65%); color: #000; font-weight: 700; text-decoration: none; }
  .open:hover { filter: brightness(1.1); }
  .muted { color: hsl(333, 10%, 70%); font-size: 13px; }
`;

function directPage(beatmapsetId: string): string {
  const direct = `osu://dl/${beatmapsetId}`;
  const web = `https://osu.ppy.sh/beatmapsets/${beatmapsetId}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Open in osu!</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
<a class="open" href="${direct}">Open in osu!</a>
<a class="muted" href="${web}">Beatmap page</a>
</main>
<script>location.href = ${JSON.stringify(direct)};</script>
</body>
</html>`;
}

export const Route = createFileRoute("/osu-direct/$beatmapsetId")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const beatmapsetId = params.beatmapsetId;
        if (!/^\d{1,10}$/.test(beatmapsetId)) return new Response("Invalid beatmapset id", { status: 400 });
        return new Response(directPage(beatmapsetId), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          },
        });
      },
    },
  },
});
