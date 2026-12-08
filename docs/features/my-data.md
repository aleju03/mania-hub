# My Data

A signed-in player's personal dashboard at `/my-data`. The skill rating card on it is documented in [skill-ratings.md](skill-ratings.md).

## Summary and feeds

`backend/src/features/my-data.ts` adds no table of its own. Endpoints: `/api/my-data/{summary,dashboard,feed,top-plays,skills,insights}`.

- `getMyDataSummary`: stats an osu! profile does not show (personal records, a play-rhythm clock bucketed in the country's timezone, a mods fingerprint, key/card/goal counts), on a 30s per-user cache.
- `getUserTrackedFeed`: the player's tracker feed over `player_activity_score_refs` joined to `score_events`. Unfiltered and in play order (how the page opens), the count and the order come from the refs in memory and only the page's plays are joined; a filter or another sort joins the whole history in SQL.
- `getUserTopPlaysFeed`: the player's durable `top_play_events`.

The page (`MyDataPanel.tsx`) paints its header from `summary` alone, then asks for the first tracked page, the first top plays page and `skills` side by side, and for `insights` once both pages are in. An untracked player gets only the summary. `/api/my-data/dashboard` (all four in one answer) is no longer called by the frontend.

## Insights

`my-data-insights.ts`, on its own endpoint (`/api/my-data/insights`) and a 60s cache so the feed paints first. Four bounded per-user reads, no new table:

- **Play diet**: how many analyzed plays (the `plays_json` pool) carry each chart-analysis pattern tag, per keymode, using the same tag rule as the pattern ratings.
- **Session shape**: `player_activity_score_refs` folded on the 45-minute session gap `activity.ts` uses. A span runs from first play to last play, so it understates by the last map's length.
- **Grind record**: the most-played map by `player_activity_maps.play_count`.
- **Judgement fingerprint**: MAX:300 ratio, MAX share, misses per 1k notes and accuracy per keymode, from `player_activity_maps.best_statistics_json`. Accuracy is recomputed from judgement counts so stable and lazer compare. It reads the activity projection rather than `score_events`, because raw scores are pruned after `SCORE_EVENT_RETENTION_DAYS` (14). The cost is that a row is the best play per map per day, so the numbers read slightly cleaner than a true average. The card states its sample size and how far back it reaches.

## Removing tracked plays

Any tracked player, top 100 included, can remove their own tracked plays from the Tracked tab and stop tracking, keeping or removing what was recorded. A single osu! play can be removed only on a graveyard or loved map (either the map's or the set's stored status, with neither ranked, approved or qualified, since one of them can be stale; `backend/src/shared/removable-score-status.ts`), or when osu! itself does not rank the play (`isUnrankedPlay`: the stored score has no pp and either `ranked` false or, since osu! sends `ranked` true for every play on a ranked map, a finished play whose mods keep it off the snipe boards, as with a lazer custom rate), since ranked plays also feed top plays, snipes, the profile best list and the maniacard. A removed play also leaves the map's Scores boards. The Tracked tab also lists the plays an app (Companella, Hashi) sent that osu! never got, merged into the page by the feed's sort (`getUserTrackedFeed`) under a `companella:<import id>` identity; any of them can be removed, which deletes the import; removing osu!'s copy of an app-sent play (on a graveyard or loved map) deletes the import behind it, and "Remove all" deletes every listed import. "Remove all" and stopping tracking take everything. A removed play never comes back through ingest, except when its score link is submitted again (`forgetOwnScoreRemoval`), which only works for loved plays since graveyard ones have no osu! score page. Each action needs a 1.2s hold (`RemovePlaysSheet.tsx`).

`own-score-removal.ts` deletes the play's `score_events` rows and its activity projection (`player_activity_score_refs`/`days`/`maps`) and writes a `user_removed_scores` row that ingest and the osu! recents load check, so the play is never recorded again. The row also matches on beatmap plus `ended_at`, covering an official copy of a play first stored without an id. Skill ratings drop the play too: the skill compute filters `user_removed_scores` out of every input, retained evidence included (`backend/src/shared/own-removed-scores.ts`), and removal clears the play's `unrated_plays` and recovered-score rows and queues a recompute. Before that, a removed play stayed on Skills; the one-time boot step `ensureOwnRemovedSkillsRecomputed` puts a "remove all" back (boards from the stored skill copy, removal row lifted) for players tracking again, then recomputes everyone with removals. The compute ignores removals until it has run. Endpoint `/api/my-data/remove-scores` (bridge-gated, `{ all: true }` or up to 200 `scoreIdentities`).
