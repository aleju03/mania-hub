import { Link } from "@tanstack/react-router";
import { ExternalLink, Plus, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { SegmentedControl } from "../../ui/SegmentedControl";
import {
  listAdminClearSubmissions,
  setAdminClearSubmissionStatus,
  type ClearSubmission,
  type ClearSubmissionStatus,
} from "../../../lib/clear-submissions";
import { formatTimeAgo } from "../../../lib/format";
import { AddPlaysPanel } from "./AddPlaysPanel";

/* The Clear videos tab of /admin/players: clears anyone sent in as a video
 * from the Clears tab of /rankings (backend features/clear-submissions.ts).
 * Each row shows the video's thumbnail and title where the site answers a
 * browser lookup, and opens the Add plays form under itself with the video
 * filled in; adding the play moves the row to Added.
 */

const BUTTON_CLASS =
  "inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] transition-colors duration-[120ms] disabled:opacity-50 disabled:cursor-default cursor-pointer";
const ACTION_CLASS = `${BUTTON_CLASS} border-osu-b3/30 bg-osu-b4/60 text-osu-l2 hover:bg-osu-b3/60 hover:text-white`;

interface VideoPreview {
  title: string;
  author: string | null;
  thumbnail: string | null;
}

/* oEmbed endpoints that answer a cross-origin fetch from the admin's browser.
   Bilibili refuses lookups without its own cookies, and Twitch and Medal
   render their titles in the page script, so those rows show the link alone. */
function oembedUrl(videoUrl: string): string | null {
  let host: string;
  try {
    host = new URL(videoUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  const on = (site: string) => host === site || host.endsWith(`.${site}`);
  if (on("youtube.com") || on("youtu.be")) return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(videoUrl)}`;
  if (on("streamable.com")) return `https://api.streamable.com/oembed.json?url=${encodeURIComponent(videoUrl)}`;
  return null;
}

const previews = new Map<string, Promise<VideoPreview | null>>();

function loadPreview(videoUrl: string): Promise<VideoPreview | null> {
  const cached = previews.get(videoUrl);
  if (cached) return cached;
  const endpoint = oembedUrl(videoUrl);
  const pending: Promise<VideoPreview | null> = endpoint
    ? fetch(endpoint)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { title?: unknown; author_name?: unknown; thumbnail_url?: unknown } | null) =>
        body && typeof body.title === "string"
          ? {
            title: body.title,
            author: typeof body.author_name === "string" ? body.author_name : null,
            thumbnail: typeof body.thumbnail_url === "string" ? body.thumbnail_url : null,
          }
          : null)
      .catch(() => null)
    : Promise.resolve(null);
  previews.set(videoUrl, pending);
  return pending;
}

function useVideoPreview(videoUrl: string): VideoPreview | null {
  const [preview, setPreview] = useState<VideoPreview | null>(null);
  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    void loadPreview(videoUrl).then((next) => {
      if (!cancelled) setPreview(next);
    });
    return () => {
      cancelled = true;
    };
  }, [videoUrl]);
  return preview;
}

export function ClearVideosPanel({ onOpenCount }: { onOpenCount?: (open: number) => void }) {
  const [status, setStatus] = useState<ClearSubmissionStatus>("open");
  const [entries, setEntries] = useState<ClearSubmission[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (next: ClearSubmissionStatus) => {
    setError(null);
    try {
      const result = await listAdminClearSubmissions({ data: { status: next } });
      setEntries(result.entries);
      onOpenCount?.(result.open);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [onOpenCount]);

  useEffect(() => {
    setEntries(null);
    setAdding(null);
    void load(status);
  }, [load, status]);

  const mark = async (entry: ClearSubmission, next: ClearSubmissionStatus, done?: string) => {
    setBusy(entry.id);
    setError(null);
    setMessage(null);
    try {
      await setAdminClearSubmissionStatus({ data: { id: entry.id, status: next } });
      if (adding === entry.id) setAdding(null);
      if (done) setMessage(done);
      await load(status);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <SegmentedControl
        id="admin-clear-videos-status"
        value={status}
        options={[
          { value: "open", label: "Waiting" },
          { value: "done", label: "Added" },
          { value: "dismissed", label: "Dismissed" },
        ]}
        onChange={setStatus}
      />
      {error ? <p className="text-[12px] text-osu-red">{error}</p> : null}
      {message ? <p className="text-[13px] text-osu-l2">{message}</p> : null}
      {entries == null ? (
        <p className="text-[13px] text-osu-f1">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-[13px] text-osu-f1">Nothing here.</p>
      ) : (
        <div>
          {entries.map((entry) => (
            <div key={entry.id} className="border-t border-white/[0.07] py-3 first:border-t-0">
              <div className="flex flex-wrap items-start gap-3">
                <SubmissionVideo entry={entry} />
                <div className="flex shrink-0 items-center gap-1.5">
                  {entry.status === "open" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setAdding(adding === entry.id ? null : entry.id)}
                        aria-expanded={adding === entry.id}
                        className={ACTION_CLASS}
                      >
                        {adding === entry.id ? <X size={13} /> : <Plus size={13} />}
                        Add play
                      </button>
                      <button type="button" disabled={busy === entry.id} onClick={() => void mark(entry, "done")} className={ACTION_CLASS}>
                        Added
                      </button>
                      <button type="button" disabled={busy === entry.id} onClick={() => void mark(entry, "dismissed")} className={ACTION_CLASS}>
                        Dismiss
                      </button>
                    </>
                  ) : (
                    <button type="button" disabled={busy === entry.id} onClick={() => void mark(entry, "open")} className={ACTION_CLASS}>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
              {adding === entry.id ? (
                <div className="mt-3 border-t border-white/[0.07] pt-3">
                  <ClearVideoAddPlay
                    entry={entry}
                    onAdded={(username) => void mark(entry, "done", `Added the play to ${username} and moved the video to Added.`)}
                  />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* The sender's account, or for a visitor's send the video channel's name,
 * which is often the player's osu! name. */
function ClearVideoAddPlay({ entry, onAdded }: { entry: ClearSubmission; onAdded: (username: string) => void }) {
  const preview = useVideoPreview(entry.videoUrl);
  const player = entry.userId != null ? String(entry.userId) : preview?.author ?? null;
  return <AddPlaysPanel prefillVideo={entry.videoUrl} prefillUser={player} onAdded={onAdded} />;
}

function SubmissionVideo({ entry }: { entry: ClearSubmission }) {
  const preview = useVideoPreview(entry.videoUrl);
  return (
    <div className="flex min-w-0 flex-1 gap-3">
      {preview?.thumbnail ? (
        <a href={entry.videoUrl} target="_blank" rel="noopener noreferrer nofollow" className="shrink-0">
          <img
            src={preview.thumbnail}
            alt=""
            referrerPolicy="no-referrer"
            className="aspect-video w-40 rounded-md bg-osu-b4 object-cover hover:brightness-110"
          />
        </a>
      ) : null}
      <div className="min-w-0 flex-1">
        {preview ? (
          <a
            href={entry.videoUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="line-clamp-2 text-[14px] font-semibold text-white hover:underline"
          >
            {preview.title}
          </a>
        ) : (
          <a
            href={entry.videoUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex max-w-full items-center gap-1 text-[13px] text-osu-l2 hover:text-white"
          >
            <span className="truncate">{entry.videoUrl}</span>
            <ExternalLink size={12} className="shrink-0" />
          </a>
        )}
        {preview?.author ? <div className="mt-0.5 text-[12px] text-osu-l2">{preview.author}</div> : null}
        {/* The sender, not necessarily whose clear it is: anyone can send anyone's. */}
        <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[12px] text-osu-f1">
          {entry.userId != null ? (
            <>
              <span>Sent by</span>
              <Link
                to="/player/$username"
                params={{ username: String(entry.userId) }}
                className="font-semibold text-osu-l1 hover:underline"
              >
                {entry.username ?? `#${entry.userId}`}
              </Link>
            </>
          ) : (
            <span>Sent by a visitor</span>
          )}
          <span title={entry.createdAt}>{formatTimeAgo(entry.createdAt)}</span>
        </div>
      </div>
    </div>
  );
}
