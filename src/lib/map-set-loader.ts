import { useSyncExternalStore } from "react";
import { fetchFreshLiveMapSearchEntry, lookupLiveMapSet, MapSetBusyError, type LiveMapSearchEntry } from "./live-backend";

/*
 * Loading every difficulty of a set the catalog holds only part of (or none
 * of), shared by the /maps "Add map" prompt and the map modal's "Load all
 * difficulties". The backend reads the set from osu! and indexes one diff on
 * the spot; the rest follow on its job lane, one .osu download each, so the
 * entry is polled until it lists them all. State is per set and per tab.
 */

export type MapSetLoadState =
  | { status: "loading" }
  | { status: "filling"; entry: LiveMapSearchEntry; total: number }
  | { status: "done"; entry: LiveMapSearchEntry }
  | { status: "failed" }
  | { status: "busy" };

const POLL_MS = 4_000;
const POLL_LIMIT_MS = 3 * 60_000;

const states = new Map<number, MapSetLoadState>();
const listeners = new Set<() => void>();

function setState(setId: number, state: MapSetLoadState): void {
  states.set(setId, state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function diffCount(entry: LiveMapSearchEntry): number {
  return entry.diffs?.length ?? 1;
}

function poll(setId: number, beatmapId: number, total: number, startedAt: number): void {
  window.setTimeout(async () => {
    const current = states.get(setId);
    if (current?.status !== "filling") return;
    const entry = await fetchFreshLiveMapSearchEntry(beatmapId);
    const latest = entry && diffCount(entry) >= diffCount(current.entry) ? entry : current.entry;
    if (diffCount(latest) >= total || Date.now() - startedAt > POLL_LIMIT_MS) {
      setState(setId, { status: "done", entry: latest });
      return;
    }
    setState(setId, { status: "filling", entry: latest, total });
    poll(setId, beatmapId, total, startedAt);
  }, POLL_MS);
}

/**
 * Loads the whole set a query names. Resolves to the entry the backend
 * answered with (null when osu! has no mania map there); rejects when the
 * backend could not answer. `knownSetId` marks the set as loading before the
 * answer, for a modal that already shows it.
 */
export async function loadMapSet(query: string, knownSetId?: number): Promise<LiveMapSearchEntry | null> {
  if (knownSetId) setState(knownSetId, { status: "loading" });
  let result: Awaited<ReturnType<typeof lookupLiveMapSet>>;
  try {
    result = await lookupLiveMapSet(query);
  } catch (error) {
    if (knownSetId) setState(knownSetId, { status: error instanceof MapSetBusyError ? "busy" : "failed" });
    throw error;
  }
  if (!result) {
    if (knownSetId) setState(knownSetId, { status: "failed" });
    return null;
  }
  const { entry, total } = result;
  if (diffCount(entry) >= total) {
    setState(entry.beatmapsetId, { status: "done", entry });
  } else {
    setState(entry.beatmapsetId, { status: "filling", entry, total });
    poll(entry.beatmapsetId, entry.beatmapId, total, Date.now());
  }
  return entry;
}

export function useMapSetLoad(setId: number | null | undefined): MapSetLoadState | null {
  return useSyncExternalStore(
    subscribe,
    () => (setId ? states.get(setId) ?? null : null),
    () => null,
  );
}
