/* The names players show from their own private server accounts (the backend's
   display-names.ts), by osu! user id. live-backend.ts fills this from the name
   style map's fetch and registers how to ask for it; the store lives apart so a
   hook, the card builder and the thumbnail keys can read it without pulling
   that module in. */

const NO_NAMES: ReadonlyMap<number, string> = new Map();
let names: ReadonlyMap<number, string> = NO_NAMES;
const listeners = new Set<() => void>();
let load: (() => void) | null = null;

export function getListDisplayNames(): ReadonlyMap<number, string> {
  return names;
}

export function getListDisplayName(userId: number): string | null {
  return names.get(userId) ?? null;
}

export function subscribeListDisplayNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* Replaces the map. It is read again every few minutes, so listeners hear of
   it only when a name really changed. */
export function setListDisplayNames(next: ReadonlyMap<number, string>): void {
  if (next.size === names.size && [...next].every(([id, name]) => names.get(id) === name)) return;
  names = next;
  for (const listener of listeners) listener();
}

export function setListDisplayNamesLoader(loader: () => void): void {
  load = loader;
}

/* Asks for the map when it is missing or old; nothing happens where no loader
   is registered (the server render). */
export function requestListDisplayNames(): void {
  load?.();
}
