import { useEffect, useState } from "react";

import { removeAdminScores } from "../../lib/admin-score-removal";
import { useAuth } from "../../lib/auth-context";
import { canUseAdminFeatures } from "../../lib/auth-shared";
import { removeCompanellaPlay, setRateFlagHeld } from "../../lib/companella-rate-flags";
import { ConfirmModal } from "../ui/ConfirmModal";

/** Which stored play the card shows: an import by its import id, an osu! play by its score id. */
export interface RemovablePlay {
  userId: number;
  username: string;
  scoreId?: number | null;
  importId?: string | null;
}

// Lists keep the row until the skill recompute lands, so a card reopened from
// one still says the play is gone.
const removedPlays = new Set<string>();

/** An import's numeric row id is the site's own, so only its import id names it. */
function playKey(play: RemovablePlay): string | null {
  if (!(play.userId > 0)) return null;
  if (play.importId) return `import:${play.importId}`;
  return play.scoreId != null && Number.isSafeInteger(play.scoreId) && play.scoreId > 0 ? `official:${play.userId}:${play.scoreId}` : null;
}

/** The score card's Remove, for admins: the same removal as /admin/players?tab=remove. */
export function AdminRemovePlayButton({ play, hidden }: { play: RemovablePlay; hidden: boolean }) {
  const key = playKey(play);
  const admin = canUseAdminFeatures(useAuth());
  // Keyed by play: the card stays mounted while another play replaces this one.
  return admin && key ? <RemoveButton key={key} playKey={key} play={play} hidden={hidden} /> : null;
}

function RemoveButton({ playKey, play, hidden }: { playKey: string; play: RemovablePlay; hidden: boolean }) {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done">(() => removedPlays.has(playKey) ? "done" : "idle");
  const [error, setError] = useState<string | null>(null);

  // Escape answers the question and stops there; the card under it listens too.
  useEffect(() => {
    if (!asking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setAsking(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [asking]);

  const remove = async () => {
    setState("busy");
    setError(null);
    try {
      if (play.importId) {
        await setRateFlagHeld({ data: { scoreId: play.importId, held: true } });
        await removeCompanellaPlay({ data: { scoreId: play.importId } });
      } else {
        await removeAdminScores({ data: { userId: play.userId, scoreIds: [Number(play.scoreId)] } });
      }
      removedPlays.add(playKey);
      setState("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setState("idle");
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={state !== "idle"}
        onClick={() => setAsking(true)}
        className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-osu-red/10 px-3 py-2 text-[12px] font-semibold text-osu-red-light hover:bg-osu-red/20 transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50 disabled:hover:bg-osu-red/10 sm:justify-start sm:px-3 ${hidden ? "invisible" : ""}`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
          <path d="M4 7h16" />
          <path d="M9 7V4h6v3" />
          <path d="m6 7 1 13h10l1-13" />
        </svg>
        {state === "done" ? "Removed" : state === "busy" ? "Removing..." : "Remove"}
      </button>
      {error && !hidden ? <span role="alert" className="col-span-2 self-center text-[12px] text-osu-red-light">{error}</span> : null}
      {asking ? (
        <ConfirmModal
          title={play.importId ? `Remove this Hashi play from ${play.username}?` : `Remove this play from ${play.username}?`}
          body={play.importId
            ? "Its replay is deleted and the same replay is refused if sent again."
            : "It leaves every surface and stays out when osu! serves it again."}
          confirmLabel="Remove"
          danger
          onConfirm={() => void remove()}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}
