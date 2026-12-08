import { createServerFn } from "@tanstack/react-start";
import { liveBridgeToken } from "./live-backend-tokens";
import { privateServer } from "./private-servers";

/* The signed-in player's account on a private server, the one their profile
   link for that server (ServerLinks) points at. Its name can be shown as their
   display name on their word alone. The link here is the proof it is theirs, a
   code on its userpage: asked for only when another player holds the same
   account, for an Etterna name always, and on Mamestagram, Torii and ppy.sb
   before "Add a missing score" takes its plays. Server functions like the wishlist's: the viewer comes from the osu!
   login cookie, never from client input, and the backend routes only answer
   the bridge token. */

/* The servers whose links the score import keeps, each under a route of its own. */
const SCORE_SERVERS: readonly string[] = ["mamestagram", "torii", "ppysb"];

export interface ServerAccountLink {
  /* What the player puts on their userpage on that server to prove the account. */
  code: string;
  accountName: string | null;
  verifiedAt: string | null;
}

export type ServerAccountLinkError =
  | "no_profile_link"
  | "code_missing"
  | "player_not_found"
  | "taken"
  | "unavailable"
  | "rate_limited"
  | "failed";

export type ServerAccountLinkResult = { ok: true; link: ServerAccountLink } | { ok: false; error: ServerAccountLinkError };

/* The backend's codes carry the server's prefix (mames_taken, torii_taken). */
function readError(value: unknown): ServerAccountLinkError | null {
  if (typeof value !== "string") return null;
  if (value === "no_profile_link" || value === "code_missing" || value === "rate_limited") return value;
  const bare = value.replace(/^(mames|torii|ppysb)_/, "");
  return bare === "player_not_found" || bare === "taken" || bare === "unavailable" ? bare : null;
}

function readServer(value: unknown): string {
  if (typeof value === "string" && privateServer(value)) return value;
  throw new Error("Unknown private server.");
}

/* The backend as the signed-in viewer; null when signed out or without a backend. */
async function asViewer(): Promise<{ base: string; viewerId: number; headers: HeadersInit } | null> {
  const { readCurrentAuth } = await import("./auth-server");
  const auth = await readCurrentAuth();
  if (!auth.viewer) return null;
  const base = process.env.LIVE_BACKEND_URL?.trim().replace(/\/$/, "");
  if (!base) return null;
  const headers: HeadersInit = { "content-type": "application/json" };
  const bridgeToken = liveBridgeToken();
  if (bridgeToken) headers.authorization = `Bearer ${bridgeToken}`;
  return { base, viewerId: auth.viewer.id, headers };
}

async function getLinkTarget(server: string): Promise<{ url: string; headers: HeadersInit } | null> {
  const viewer = await asViewer();
  if (!viewer) return null;
  const path = SCORE_SERVERS.includes(server) ? `/api/${server}/link/${viewer.viewerId}` : `/api/server-accounts/${server}/link/${viewer.viewerId}`;
  return { url: `${viewer.base}${path}`, headers: viewer.headers };
}

function parseLink(value: unknown): ServerAccountLink | null {
  const link = (value as { link?: Record<string, unknown> } | null)?.link;
  if (!link || typeof link.code !== "string") return null;
  const name = link.mamesName ?? link.toriiName ?? link.accountName;
  return {
    code: link.code,
    accountName: typeof name === "string" ? name : null,
    verifiedAt: typeof link.verifiedAt === "string" ? link.verifiedAt : null,
  };
}

/* Null when signed out or without a backend. */
export const fetchOwnServerLink = createServerFn({ method: "GET" })
  .validator((input: { server?: unknown }) => ({ server: readServer(input?.server) }))
  .handler(async ({ data }): Promise<ServerAccountLink | null> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const target = await getLinkTarget(data.server);
    if (!target) return null;
    const response = await fetch(target.url, { headers: target.headers });
    if (!response.ok) throw new Error(`Private server link fetch failed (${response.status}).`);
    return parseLink(await response.json());
  });

export const changeOwnServerLink = createServerFn({ method: "POST" })
  .validator((input: { server?: unknown; action?: unknown }) => {
    const action = input?.action === "unlink" ? "unlink" : input?.action === "verify" ? "verify" : null;
    if (!action) throw new Error("Invalid private server link change.");
    return { server: readServer(input?.server), action };
  })
  .handler(async ({ data }): Promise<ServerAccountLinkResult> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const target = await getLinkTarget(data.server);
    if (!target) return { ok: false, error: "failed" };
    const response = await fetch(target.url, { method: "POST", headers: target.headers, body: JSON.stringify({ action: data.action }) });
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    if (!response.ok) {
      return { ok: false, error: readError(body?.error) ?? (response.status === 429 ? "rate_limited" : "failed") };
    }
    const link = parseLink(body);
    return link ? { ok: true, link } : { ok: false, error: "failed" };
  });

/* The accounts the viewer holds, and the server whose name their profile shows. */
export interface OwnServerAccounts {
  accounts: Array<{ server: string; accountName: string }>;
  source: string | null;
}

/* Null when signed out or without a backend. */
export const fetchOwnServerAccounts = createServerFn({ method: "GET" })
  .handler(async (): Promise<OwnServerAccounts | null> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const viewer = await asViewer();
    if (!viewer) return null;
    const response = await fetch(`${viewer.base}/api/session/server-accounts?userId=${viewer.viewerId}`, { headers: viewer.headers });
    if (!response.ok) throw new Error(`Private server accounts fetch failed (${response.status}).`);
    const body = await response.json() as { accounts?: unknown; source?: unknown } | null;
    const accounts = (Array.isArray(body?.accounts) ? body.accounts as Array<Record<string, unknown> | null> : [])
      .flatMap((account) => (
        typeof account?.server === "string" && typeof account.accountName === "string"
          ? [{ server: account.server, accountName: account.accountName }]
          : []
      ));
    return { accounts, source: typeof body?.source === "string" ? body.source : null };
  });

export type ServerDisplayNameError =
  | "account_taken"
  | "not_proven"
  | "same_name"
  | "invalid_name"
  | "name_taken"
  | "no_profile_link"
  | "player_not_found"
  | "unavailable"
  | "rate_limited"
  | "failed";

const DISPLAY_NAME_ERRORS: readonly ServerDisplayNameError[] = [
  "account_taken", "not_proven", "same_name", "invalid_name", "name_taken", "no_profile_link", "player_not_found", "unavailable", "rate_limited",
];

export type ServerDisplayNameResult =
  | { ok: true; displayName: string | null; source: string | null }
  /* canProve: the account has to be proven first (another player holds it, or
     the server's accounts always are), and a code can do that. */
  | { ok: false; error: ServerDisplayNameError; canProve?: boolean };

/* Shows the viewer's name on `server` as their display name; null goes back
   to their osu! name. */
export const setOwnDisplayNameSource = createServerFn({ method: "POST" })
  .validator((input: { server?: unknown }) => ({ server: input?.server == null ? null : readServer(input.server) }))
  .handler(async ({ data }): Promise<ServerDisplayNameResult> => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const viewer = await asViewer();
    if (!viewer) return { ok: false, error: "failed" };
    const response = await fetch(`${viewer.base}/api/session/display-name-source`, {
      method: "POST",
      headers: viewer.headers,
      body: JSON.stringify({ userId: viewer.viewerId, server: data.server }),
    });
    const body = await response.json().catch(() => null) as { ok?: unknown; displayName?: unknown; source?: unknown; error?: unknown; canProve?: unknown } | null;
    if (response.ok && body?.ok === true) {
      return {
        ok: true,
        displayName: typeof body.displayName === "string" ? body.displayName : null,
        source: typeof body.source === "string" ? body.source : null,
      };
    }
    const error = DISPLAY_NAME_ERRORS.find((code) => code === body?.error) ?? (response.status === 429 ? "rate_limited" : "failed");
    return { ok: false, error, ...(error === "account_taken" || error === "not_proven" ? { canProve: body?.canProve === true } : {}) };
  });
