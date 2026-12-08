import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLingui } from "@lingui/react/macro";

import { isAcceptedClearVideoUrl, submitClearVideo, type ClearVideoPrior, type SubmitClearResult } from "../../lib/clear-submissions";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";

const INPUT_CLASS =
  "w-full rounded-lg border border-osu-b3/30 bg-osu-b4/60 px-3 py-2 text-[13px] text-white placeholder:text-osu-f1 outline-none focus:border-osu-b3";

/* Anyone sending in a video of a clear the board does not have
   (backend features/clear-submissions.ts). An admin enters it by hand. */
export function SubmitClearModal({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const [videoUrl, setVideoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [prior, setPrior] = useState<ClearVideoPrior | null>(null);
  const [error, setError] = useState<string | null>(null);
  useBodyScrollLock(true);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const errorText = (result: Exclude<SubmitClearResult, { ok: true }>["error"]): string => {
    switch (result) {
      case "invalid_video_url":
        return t`That link isn't from YouTube, Bilibili, Twitch, Streamable or Medal.`;
      case "too_many_open":
        return t`You already have a few clears waiting. Try again once they're added.`;
      case "too_many_today":
        return t`You've sent a lot of clears today. Try again tomorrow.`;
      default:
        return t`Could not send that. Try again in a bit.`;
    }
  };

  const submit = async () => {
    if (busy) return;
    if (!isAcceptedClearVideoUrl(videoUrl)) {
      setError(errorText("invalid_video_url"));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await submitClearVideo({ data: { videoUrl } }).catch((): SubmitClearResult => ({ ok: false, error: "failed" }));
    setBusy(false);
    if (result.ok) {
      setPrior(result.prior ?? null);
      setSent(true);
    }
    else setError(errorText(result.error));
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex justify-center overflow-y-auto bg-black/70 py-3 pl-3 pr-[calc(0.75rem+var(--modal-scrollbar-compensation,0px))] sm:py-4 sm:pl-4 sm:pr-[calc(1rem+var(--modal-scrollbar-compensation,0px))]"
      role="dialog"
      aria-modal="true"
      aria-label={t`Submit a clear`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="my-auto w-full max-w-md rounded-xl border border-osu-b3/30 bg-osu-b5 px-4 py-4">
        <h2 className="text-[14.5px] font-bold text-white">{t`Submit a clear`}</h2>
        {sent ? (
          <>
            <p className="mt-2 text-[12.5px] leading-5 text-osu-l2">
              {prior === "waiting"
                ? t`This video was already sent. It shows up on the board once it's added.`
                : prior === "added"
                  ? t`This video was already added.`
                  : prior === "received"
                    ? t`This video was already sent.`
                    : t`Sent. It shows up on the board once it's added.`}
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                autoFocus
                className="rounded-lg px-3.5 py-2 text-[12.5px] font-bold text-osu-l2 transition-colors cursor-pointer hover:bg-osu-b3/40 hover:text-white"
              >
                {t`Close`}
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <p className="mt-2 text-[12.5px] leading-5 text-osu-f1">
              {t`A video of a dan course clear that isn't on the board. YouTube, Bilibili, Twitch, Streamable and Medal links work.`}
            </p>
            <label className="mt-3 block">
              <span className="mb-1 block text-[12px] font-semibold text-osu-l1">{t`Video link`}</span>
              <input
                autoFocus
                value={videoUrl}
                onChange={(event) => setVideoUrl(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                className={INPUT_CLASS}
              />
            </label>
            {error ? <p className="mt-2 text-[12px] text-osu-red">{error}</p> : null}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-3.5 py-2 text-[12.5px] font-bold text-osu-l2 transition-colors cursor-pointer hover:bg-osu-b3/40 hover:text-white"
              >
                {t`Cancel`}
              </button>
              <button
                type="submit"
                disabled={busy || !videoUrl.trim()}
                className="rounded-lg border border-osu-pink/50 bg-osu-pink/15 px-3.5 py-2 text-[12.5px] font-bold text-osu-pink-light transition-colors cursor-pointer hover:bg-osu-pink/25 hover:text-white disabled:cursor-default disabled:opacity-50"
              >
                {busy ? t`Sending…` : t`Submit`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
