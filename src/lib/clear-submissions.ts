import { createServerFn } from "@tanstack/react-start";

import { adminAuthHeaders, bridgeAuthHeaders } from "./live-backend-tokens";
import { getServerLiveBackendUrl } from "./live-backend";
import { reporterKeyFor } from "./reporter-key";

/* Clears anyone sends in as a video from the Clears tab of /rankings, and the admin's Clear videos tab on /admin/players that works
   through them (backend features/clear-submissions.ts). */

export type ClearSubmissionStatus = "open" | "done" | "dismissed";

export interface ClearSubmission {
  id: number;
  /** The signed-in sender, null for a visitor. Not necessarily whose clear it is. */
  userId: number | null;
  username: string | null;
  videoUrl: string;
  status: ClearSubmissionStatus;
  createdAt: string;
  resolvedAt: string | null;
}

/* Mirrors the backend's list, so a wrong link is caught before sending. */
const VIDEO_HOSTS = ["youtube.com", "youtu.be", "bilibili.com", "b23.tv", "twitch.tv", "streamable.com", "medal.tv"];

export function isAcceptedClearVideoUrl(value: string): boolean {
  const raw = value.trim();
  if (!raw || raw.length > 300) return false;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return VIDEO_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)) && (url.pathname !== "/" || url.search !== "");
  } catch {
    return false;
  }
}

/** What already happened to a video sent before: waiting, added as a play, or seen and set aside. */
export type ClearVideoPrior = "waiting" | "added" | "received";

export type SubmitClearResult = { ok: true; prior?: ClearVideoPrior } | { ok: false; error: "invalid_video_url" | "too_many_open" | "too_many_today" | "failed" };

/* Open to everyone: a signed-in sender is named, a visitor is counted by a
   hashed address (reporter-key.ts), the same way translation reports are. */
export const submitClearVideo = createServerFn({ method: "POST" })
  .validator((data: { videoUrl?: unknown }) => ({
    videoUrl: String(data?.videoUrl ?? "").trim().slice(0, 300),
  }))
  .handler(async ({ data }): Promise<SubmitClearResult> => {
    const { getRequest, setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const base = getServerLiveBackendUrl();
    if (!base) return { ok: false, error: "failed" };
    const { readCurrentAuth } = await import("./auth-server");
    const viewer = (await readCurrentAuth()).viewer;
    const request = getRequest();
    const headers: Record<string, string> = { ...bridgeAuthHeaders(true) };
    const forwardedFor = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for");
    if (forwardedFor) headers["x-forwarded-for"] = forwardedFor;
    try {
      const response = await fetch(`${base}/api/clear-submissions/submit`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          videoUrl: data.videoUrl,
          userId: viewer?.id ?? null,
          username: viewer?.username ?? null,
          reporterKey: await reporterKeyFor(request, viewer?.id ?? null),
        }),
      });
      const body = await response.json().catch(() => null) as { error?: unknown; prior?: unknown } | null;
      if (response.ok) {
        const prior = body?.prior;
        return prior === "waiting" || prior === "added" || prior === "received" ? { ok: true, prior } : { ok: true };
      }
      const error = body?.error;
      if (error === "invalid_video_url" || error === "too_many_open" || error === "too_many_today") return { ok: false, error };
      return { ok: false, error: response.status === 429 ? "too_many_today" : "failed" };
    } catch {
      return { ok: false, error: "failed" };
    }
  });

async function adminFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const base = getServerLiveBackendUrl();
  if (!base) throw new Error("LIVE_BACKEND_URL is not configured.");
  return fetch(`${base}${path}`, { ...init, headers: { ...adminAuthHeaders(init.method === "POST"), ...(init.headers ?? {}) } });
}

export const listAdminClearSubmissions = createServerFn({ method: "GET" })
  .validator((data: { status?: unknown }) => ({
    status: data?.status === "done" || data?.status === "dismissed" || data?.status === "all" ? data.status : "open",
  }))
  .handler(async ({ data }): Promise<{ entries: ClearSubmission[]; open: number }> => {
    const { requireAdminAccess } = await import("./auth");
    await requireAdminAccess("List clear videos");
    const response = await adminFetch(`/api/admin/clear-submissions?status=${data.status}`);
    if (!response.ok) throw new Error(`Server ${response.status} for /api/admin/clear-submissions`);
    return await response.json() as { entries: ClearSubmission[]; open: number };
  });

export const setAdminClearSubmissionStatus = createServerFn({ method: "POST" })
  .validator((data: { id?: unknown; status?: unknown }) => {
    const id = Number(data?.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid submission id.");
    const status: ClearSubmissionStatus = data?.status === "done" || data?.status === "dismissed" ? data.status : "open";
    return { id, status };
  })
  .handler(async ({ data }): Promise<void> => {
    const { requireAdminAccess } = await import("./auth");
    await requireAdminAccess("Mark a clear video");
    const response = await adminFetch("/api/admin/clear-submissions/status", { method: "POST", body: JSON.stringify(data) });
    if (!response.ok) throw new Error(`Server ${response.status} for /api/admin/clear-submissions/status`);
  });
