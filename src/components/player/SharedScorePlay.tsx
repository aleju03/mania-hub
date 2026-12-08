import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocation } from "@tanstack/react-router";
import { getScore } from "../../lib/osu";
import type { OsuScore } from "../../lib/types";
import { ScorePlayDetailModal } from "./ScorePlayDetailModal";

/** Opens the osu! play a `?scoreId=` link names, when it is this player's. */
export function SharedScorePlay({ userId, username }: { userId: number; username: string }) {
  const { t } = useLingui();
  const searchStr = useLocation({ select: (location) => location.searchStr });
  const raw = Number(new URLSearchParams(searchStr).get("scoreId"));
  const scoreId = Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  const [score, setScore] = useState<OsuScore | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error" | "closed">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!scoreId) return;
    let cancelled = false;
    setScore(null);
    setState("loading");
    getScore({ data: { scoreId, mode: "mania" } })
      .then((found) => {
        if (cancelled) return;
        // The id came from the URL, so the play has to be this profile's own.
        if (!found || (found.user_id ?? found.user?.id) !== userId) return setState("missing");
        setScore(found);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState(error instanceof Error && error.message.includes("404") ? "missing" : "error");
      });
    return () => { cancelled = true; };
  }, [userId, scoreId, retry]);

  if (!scoreId || state === "closed" || state === "loading") return null;
  if (state === "ready" && score) return <ScorePlayDetailModal score={score} username={username} onClose={() => setState("closed")} />;
  return (
    <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-osu-b4 p-4 text-sm text-osu-l2">
      <span>{state === "error" ? t`Could not load this score.` : t`This score is no longer on the player's profile.`}</span>
      {state === "error" && <button type="button" onClick={() => setRetry((value) => value + 1)} className="text-osu-pink"><Trans>Retry</Trans></button>}
      <button type="button" onClick={() => setState("closed")} className="text-osu-f1"><Trans>Dismiss</Trans></button>
    </div>
  );
}
