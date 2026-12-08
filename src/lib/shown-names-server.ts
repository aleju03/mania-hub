/* The names players show from their private server accounts, for what the
   server draws: OG images. The browser reads the same map through
   list-display-names.ts; here it is read from the backend at most once a
   minute per instance, and a failed read keeps the last one. */
import { getListDisplayName } from "./list-display-names";
import { getServerLiveBackendUrl } from "./live-backend";

const TTL_MS = 60_000;
let held: { at: number; names: ReadonlyMap<number, string> } = { at: 0, names: new Map() };
let inflight: Promise<void> | null = null;

/** Brings the held map up to date; call once before drawing. Never throws. */
export async function refreshShownNames(now = Date.now()): Promise<void> {
  if (now - held.at < TTL_MS) return;
  inflight ??= (async () => {
    try {
      const base = getServerLiveBackendUrl();
      if (!base) return;
      const response = await fetch(`${base}/api/supporters/name-styles`, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) return;
      const body = (await response.json()) as { names?: Record<string, unknown> } | null;
      const names = new Map<number, string>();
      for (const [id, name] of Object.entries(body?.names ?? {})) {
        if (typeof name === "string" && name) names.set(Number(id), name);
      }
      held = { at: Date.now(), names };
    } catch {
      // The last map stands; the next draw asks again.
      held = { ...held, at: Date.now() - TTL_MS + 10_000 };
    } finally {
      inflight = null;
    }
  })();
  await inflight;
}

/* The OG fonts carry Latin letters only, so a name with anything else would
   draw as empty boxes: that player keeps their osu! name on images. */
const DRAWABLE_NAME = /^[ -~ -ɏ]+$/;

/** The name to print for a player on a server-drawn image. */
export function drawnPlayerName(userId: number | null | undefined, username: string): string {
  const shown = userId != null && userId > 0 ? held.names.get(userId) : undefined;
  return shown && DRAWABLE_NAME.test(shown) ? shown : username;
}

/* The name to write for a player in a page's title or description. A head is
   built without waiting, so on the server this reads the map as last held and
   asks for a fresh one behind it; in the browser it reads the store the
   page's names come from. */
/** The same, for a loader, which can wait for the map to be current. */
export async function loadTitlePlayerName(userId: number | null | undefined, username: string): Promise<string> {
  if (typeof window === "undefined") await refreshShownNames();
  return titlePlayerName(userId, username);
}

export function titlePlayerName(userId: number | null | undefined, username: string): string {
  if (userId == null || userId <= 0) return username;
  if (typeof window !== "undefined") return getListDisplayName(userId) ?? username;
  void refreshShownNames();
  return held.names.get(userId) ?? username;
}
