import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown, Copy, Loader2, Search, X } from "lucide-react";
import {
  fetchLiveMapSearch,
  loadLiveMapSearchEntry,
  submitLiveMissingScore,
  submitLiveServerScore,
  privateServerOfLink,
  beatmapIdFromLink,
  fetchLiveServerPlays,
  fetchLiveScoreImportStatuses,
  type LiveScoreSubmissionResult,
  type LiveMapSearchEntry,
  type LiveScoreSubmissionFailure,
  type LiveScoreSubmissionPlay,
  type LivePrivateServer,
  type LiveServerPlay,
  type LiveServerPlayList,
  type LiveServerPlaysResult,
} from "../../lib/live-backend";
import { track } from "../../lib/analytics";
import { formatAccuracy, formatPP, formatTimeAgo } from "../../lib/format";
import { getModDisplayList } from "../../lib/score";
import { ModBadge } from "../ui/ModBadge";
import { useLocale } from "../../lib/locale-context";
import type { AppLocale } from "../../lib/locale";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";
import { useAuth } from "../../lib/auth-context";
import {
  getLeaderboardImportStatuses,
  importBeatmapLeaderboards,
  type LeaderboardImportFailure,
  type LeaderboardImportStatus,
} from "../../lib/leaderboard-import";
import { StatusChip } from "../maps/FilterChips";
import { ServerMark } from "../ui/CompanellaMark";
import { changeOwnServerLink, fetchOwnServerLink, type ServerAccountLink, type ServerAccountLinkError } from "../../lib/server-account-links";
import type { OsuScore } from "../../lib/types";
import { useNoDans } from "../../store";
import { RecentPlayRatingCells } from "./RecentPlayRatingCells";
import {
  recentPlayRatingKey,
  useRecentPlayRatingLookup,
  type RecentPlayRatingView,
} from "./recent-play-ratings";
import { useShownNames } from "../ui/UsernameText";

/*
 * Adding a missing score to a player, from their profile page.
 *
 * Anyone can do it, for anyone: the pasted link is fetched from the osu! API
 * and only counts if the score really belongs to this player, so the score
 * itself is the proof. What it earns is decided downstream by the same rules
 * a tracked score faces - this dialog promises nothing beyond "it's in".
 *
 * Shaped as a paste bar rather than a form: pasting is the whole interaction,
 * so the field is the dialog until a play lands, and then the play takes the
 * dialog over as its own score panel. That panel is also the receipt - it
 * names the chart the backend actually matched, which is the only way the
 * submitter can tell a wrong link from a right one. Older ones fall to thin
 * rows underneath, since the bar stays open for the next link.
 */

/* Focusing the field is a convenience for a mouse and keyboard: the link is
   already on the clipboard, so the caret is where the next keystroke belongs.
   On a phone the same call throws the on-screen keyboard over half the dialog
   before the visitor has decided to type anything, so a coarse pointer opens
   the bar unfocused and waits to be tapped. */
function focusOnDesktop(input: HTMLInputElement | null): void {
  if (!input || typeof window === "undefined") return;
  if (window.matchMedia?.("(pointer: coarse)").matches) return;
  input.focus();
}

/* What the analytics feed shows for a submitted play, in the same shape the
   dialog's own panel reads: the chart, not the score id. */
function scoreMapLabel(play: LiveScoreSubmissionPlay): string | null {
  const title = play.title?.trim() || null;
  const version = play.version?.trim() || null;
  if (title && version) return `${title} [${version}]`;
  return title ?? version;
}

interface QueuedScore {
  key: number;
  link: string;
  status: "queued" | "sending" | "running" | "failed";
  jobId?: number;
  error?: string;
}

interface AcceptedPlay {
  key: string;
  play: LiveScoreSubmissionPlay;
  alreadyTracked: boolean;
  /* Catalog detail (cover, keymode), fetched after the fact. Null until it
     lands, and for charts the map catalog does not know. */
  entry: LiveMapSearchEntry | null;
  addedAt: number;
}

/* The accepted play in the shape the Recent tab's rating lookup reads. It is
   dated to when it was added, not played: the skill recompute the add queued
   is what the MSD is waiting on, and the lookup only calls a missing MSD
   pending for plays newer than the last recompute. Null on a backend too old
   to name the legacy id, which is what the Skills tab keys a play by. */
function ratingScore(item: AcceptedPlay): OsuScore | null {
  const { play, entry } = item;
  const keyCount = play.keyCount ?? entry?.keyCount ?? null;
  if (play.legacyScoreId === undefined || play.beatmapId == null || keyCount == null) return null;
  return {
    id: play.scoreId,
    legacy_score_id: play.legacyScoreId,
    beatmap: { id: play.beatmapId, cs: keyCount },
    mods: play.mods ?? [],
    rank: play.rank ?? "",
    passed: true,
    ended_at: new Date(item.addedAt).toISOString(),
  } as unknown as OsuScore;
}

/* The private servers whose plays the dialog takes, in the order their
   sections show. */
const PRIVATE_SERVERS: readonly LivePrivateServer[] = ["mamestagram", "torii", "ppysb"];
const SERVER_NAMES: Record<LivePrivateServer, string> = { mamestagram: "Mamestagram", torii: "Torii", ppysb: "ppy.sb" };
/* The ones that can list an account's plays on one chart. */
const CHART_LIST_SERVERS: readonly LivePrivateServer[] = ["mamestagram", "ppysb"];
/* The prefix of each server's failure codes and analytics events. */
const SERVER_PREFIXES: Record<LivePrivateServer, string> = { mamestagram: "mames", torii: "torii", ppysb: "ppysb" };

interface ServerSection {
  /* The account linked to this profile, whose plays the dialog lists: null
     until the first list answers. */
  linked: boolean | null;
  /* The owner's link panel is open. */
  open: boolean;
  reload: number;
  /* Closed, the section is one row and asks the server nothing. */
  expanded: boolean;
  list: LiveServerPlayList;
}

const CLOSED_SECTION: ServerSection = { linked: null, open: false, reload: 0, expanded: false, list: "best" };

export function AddScoreModal({
  userId,
  username: osuName,
  serverProfiles = [],
  onClose,
  onSubmitted,
}: {
  userId: number;
  username: string;
  /** The private servers the profile links (ServerLinks) whose accounts the owner can link here. */
  serverProfiles?: readonly string[];
  onClose: () => void;
  /** A score was newly stored (not an already-tracked resubmission). */
  onSubmitted?: () => void;
}) {
  // The name the player shows; analytics keep the osu! name.
  const username = useShownNames()(userId, osuName);
  const { t } = useLingui();
  const locale = useLocale();
  const auth = useAuth();
  const [link, setLink] = useState("");
  const [submissions, setSubmissions] = useState<QueuedScore[]>([]);
  const queueRef = useRef<QueuedScore[]>([]);
  const processingRef = useRef(false);
  const pendingLinksRef = useRef(new Set<string>());
  const nextKeyRef = useRef(0);
  const [accepted, setAccepted] = useState<AcceptedPlay[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  /* Only the profile's owner can link their private server accounts. */
  const isOwner = auth.viewer?.id === userId;
  const servers = PRIVATE_SERVERS.filter((server) => serverProfiles.includes(server));
  const [sections, setSections] = useState<Record<LivePrivateServer, ServerSection>>({ mamestagram: CLOSED_SECTION, torii: CLOSED_SECTION, ppysb: CLOSED_SECTION });
  const updateSection = (server: LivePrivateServer, patch: Partial<ServerSection> | ((section: ServerSection) => Partial<ServerSection>)) => {
    setSections((current) => ({ ...current, [server]: { ...current[server], ...(typeof patch === "function" ? patch(current[server]) : patch) } }));
  };
  /* The chart a pasted beatmap link named, whose plays on the linked servers are listed. */
  const [listedChart, setListedChart] = useState<number | null>(null);
  const chartServers = CHART_LIST_SERVERS.filter((server) => sections[server].linked);

  useBodyScrollLock(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    focusOnDesktop(inputRef.current);
  }, []);

  /* The dialog is worth counting on its own: a pageview on a profile says
     nothing about whether anyone found this bar, and the outcome of a paste
     (stored, already tracked, or turned down and why) is the only way to see
     whether the feature works for people who are not us. The target player is
     carried on every one of them, since "who gets scores added" is half the
     question. */
  useEffect(() => {
    track("add_score_open", { add_score_player: osuName });
    // Opening the dialog is the event; a rename mid-dialog is not a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const failureMessage = (reason: LiveScoreSubmissionFailure, owner?: string | null, server: LivePrivateServer | null = null): string => {
    const name = server ? SERVER_NAMES[server] : "";
    switch (reason) {
      case "invalid_link":
        return server ? t`That doesn't look like a ${name} score link.` : t`That doesn't look like an osu! score link.`;
      case "score_not_found":
        return t`No score found at that link.`;
      case "not_mania":
        return t`That score isn't an osu!mania score.`;
      case "not_owned":
        return owner
          ? t`That score belongs to a different player (${owner}).`
          : t`That score belongs to a different player.`;
      case "not_passed":
        return t`That score is a fail, so it can't count.`;
      case "player_untracked":
        return t`This player's country isn't tracked yet.`;
      case "player_not_found":
        return t`This player can't receive scores.`;
      case "osu_unavailable":
        return t`osu! didn't answer. Try again in a minute.`;
      case "rate_limited":
        return t`Too many submissions right now. Try again later.`;
      case "failed":
        return t`Could not send that. Try again.`;
      case "mames_not_linked":
      case "torii_not_linked":
      case "ppysb_not_linked":
        return !isOwner
          ? t`That ${name} account isn't linked to an osu! account here.`
          : server && servers.includes(server)
            ? t`Link your ${name} account below first.`
            : t`Add your ${name} profile next to your name first.`;
      case "mames_unavailable":
      case "torii_unavailable":
      case "ppysb_unavailable":
        return t`${name} didn't answer. Try again later.`;
      case "beatmap_not_found":
        return t`That chart isn't on osu!.`;
      case "chart_outdated":
        return t`That chart has been updated on osu! since the play.`;
      case "chart_unavailable":
        return t`The chart's file couldn't be fetched. Try again in a minute.`;
      case "unsupported_mods":
        return t`Plays with those mods can't be added.`;
      case "rate_unknown":
        return t`Mamestagram doesn't say which rate that play was at, so it can't be added.`;
    }
  };

  const updateSubmission = (key: number, patch: Partial<QueuedScore>) => {
    if (!mountedRef.current) return;
    setSubmissions((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  };

  const acceptPlay = (result: Extract<LiveScoreSubmissionResult, { ok: true }>, key: string) => {
    track("add_score_submitted", {
      add_score_player: osuName,
      add_score_map: scoreMapLabel(result.play),
      add_score_repeat: result.alreadyTracked ? "1" : "0",
    });
    if (!result.alreadyTracked) onSubmitted?.();
    if (!mountedRef.current) return;
    setAccepted((current) => [
      { key, play: result.play, alreadyTracked: result.alreadyTracked, entry: null, addedAt: Date.now() },
      ...current.filter((accepted) => accepted.play.scoreId !== result.play.scoreId || accepted.play.source !== result.play.source),
    ]);
    if (result.play.beatmapId != null) void fillEntry(key, result.play.beatmapId);
  };

  /* A play picked from a server's list. Null when it was added, else what
     went wrong. */
  const addServerPlay = async (server: LivePrivateServer, scoreId: number): Promise<string | null> => {
    let result: LiveScoreSubmissionResult;
    try {
      result = await submitLiveServerScore(server, userId, { scoreId });
    } catch {
      result = { ok: false, reason: "failed" };
    }
    if (result.ok) {
      acceptPlay(result, `${server}:${scoreId}:${Date.now()}`);
      return null;
    }
    track("add_score_failed", { add_score_player: osuName, add_score_reason: result.reason });
    return failureMessage(result.reason, result.owner, server);
  };

  const settleSubmission = (item: QueuedScore, result: LiveScoreSubmissionResult) => {
    pendingLinksRef.current.delete(item.link);
    if (result.ok) {
      acceptPlay(result, `${result.play.scoreId}:${item.key}`);
      if (mountedRef.current) setSubmissions((current) => current.filter((queued) => queued.key !== item.key));
    } else {
      track("add_score_failed", { add_score_player: osuName, add_score_reason: result.reason });
      const server = privateServerOfLink(item.link);
      if (server && result.reason === `${SERVER_PREFIXES[server]}_not_linked` && isOwner && mountedRef.current) {
        updateSection(server, { open: true });
      }
      updateSubmission(item.key, { status: "failed", jobId: undefined, error: failureMessage(result.reason, result.owner, server) });
    }
  };

  // Serialize admission only. Each accepted job runs independently of this
  // dialog, and the next paste can be sent before the first score finishes.
  const drainQueue = async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const item = queueRef.current[0];
        updateSubmission(item.key, { status: "sending" });
        try {
          const server = privateServerOfLink(item.link);
          const result = server
            ? await submitLiveServerScore(server, userId, { link: item.link })
            : await submitLiveMissingScore(userId, item.link);
          if (result.ok && "queued" in result) {
            updateSubmission(item.key, { status: "queued", jobId: result.jobId });
          } else {
            settleSubmission(item, result);
          }
        } catch {
          settleSubmission(item, { ok: false, reason: "failed" });
        } finally {
          queueRef.current.shift();
        }
      }
    } finally {
      processingRef.current = false;
    }
  };

  const pendingJobs = submissions.filter((item) => item.jobId != null);
  const pendingJobKey = pendingJobs.map((item) => item.jobId).join(",");
  useEffect(() => {
    if (!pendingJobKey) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        // A single bounded request per batch, regardless of how many links
        // were pasted. Transport failures retry the read, never the import.
        for (let offset = 0; offset < pendingJobs.length; offset += 50) {
          const batch = pendingJobs.slice(offset, offset + 50);
          const statuses = await fetchLiveScoreImportStatuses(userId, batch.map((item) => item.jobId!), controller.signal);
          if (controller.signal.aborted) return;
          for (const item of batch) {
            const status = statuses.find((entry) => entry.jobId === item.jobId);
            if (!status || status.status === "done") {
              settleSubmission(item, status?.result ?? { ok: false, reason: "failed" });
            } else {
              updateSubmission(item.key, { status: status.status });
            }
          }
        }
      } catch {
        // Keep the acknowledged jobs visible while the backend reconnects.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 1_000);
      }
    };
    timer = setTimeout(poll, 1_000);
    return () => { controller.abort(); clearTimeout(timer); };
    // Status changes do not restart polling; only a changed set of jobs does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJobKey, userId]);

  const send = (raw: string, retryKey?: number) => {
    const value = raw.trim();
    if (!value) return;
    // A beatmap link lists the linked accounts' plays on that chart.
    const beatmapId = chartServers.length ? beatmapIdFromLink(value) : null;
    if (beatmapId != null) {
      setListedChart(beatmapId);
      for (const server of chartServers) updateSection(server, { list: "map", expanded: true });
      setLink("");
      return;
    }
    // The ref also catches duplicate pastes before React renders the queue.
    if (!pendingLinksRef.current.has(value)) {
      pendingLinksRef.current.add(value);
      const item: QueuedScore = { key: ++nextKeyRef.current, link: value, status: "queued" };
      queueRef.current.push(item);
      setSubmissions((current) => [...current.filter((queued) => queued.key !== retryKey), item]);
      void drainQueue();
    }
    // A completion must never clear or focus over the next link being typed.
    if (retryKey == null) {
      setLink("");
      focusOnDesktop(inputRef.current);
    }
  };

  /* The submission answers with the score, not the chart, so the cover art and
     the keymode come from the map catalog afterwards. A miss leaves the panel
     on what the score itself carried. */
  const fillEntry = async (key: string, beatmapId: number) => {
    try {
      const entry = await loadLiveMapSearchEntry(beatmapId);
      if (!mountedRef.current || !entry) return;
      setAccepted((current) => current.map((item) => (item.key === key ? { ...item, entry } : item)));
    } catch {
      /* the panel reads fine without it */
    }
  };

  const ratingScores = accepted.map(ratingScore);
  const ratings = useRecentPlayRatingLookup(userId, ratingScores.filter((score): score is OsuScore => score != null), true, { gain: true });
  const ratingOf = (index: number): RecentPlayRatingView | null | undefined => {
    const score = ratingScores[index];
    return score ? ratings.get(recentPlayRatingKey(score)) : null;
  };

  const [latest, ...older] = accepted;
  const busy = submissions.some((item) => item.status !== "failed");

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-black/80 py-3 pl-3 pr-[calc(0.75rem+var(--modal-scrollbar-compensation,0px))] backdrop-blur-sm sm:py-4 sm:pl-4 sm:pr-[calc(1rem+var(--modal-scrollbar-compensation,0px))]"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t`Add a missing score`}
          layout
          className="modal-card-mobile-safe relative my-auto w-full max-w-xl overflow-hidden rounded-2xl border border-osu-b3/25 bg-osu-b5 shadow-[0_18px_70px_rgba(0,0,0,0.65)]"
          initial={{ opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.985 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {/* Over the art once a play owns the top of the dialog; before that
              the dialog is one row, so it rides the end of that row instead of
              landing on top of the paste button. */}
          {latest ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={t`Close`}
              className="absolute right-2.5 top-2.5 z-20 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white/80 backdrop-blur-sm transition-colors hover:bg-black/65 hover:text-white"
            >
              <X size={16} />
            </button>
          ) : null}

          <AnimatePresence mode="popLayout" initial={false}>
            {latest ? <ScorePanel key={latest.key} item={latest} rating={ratingOf(0)} locale={locale} /> : null}
          </AnimatePresence>

          {older.length > 0 ? (
            <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {older.map((item, index) => (
                <AcceptedRow key={item.key} item={item} rating={ratingOf(index + 1)} />
              ))}
            </div>
          ) : null}

          {submissions.length > 0 ? (
            <div aria-live="polite" className="max-h-48 overflow-y-auto divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {submissions.map((item) => (
                <div key={item.key} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-osu-l2" title={item.link}>{item.link}</div>
                    {item.error ? <p className="mt-1 text-[11.5px] text-osu-red-light">{item.error}</p> : null}
                  </div>
                  {item.status === "failed" ? (
                    <button
                      type="button"
                      onClick={() => send(item.link, item.key)}
                      className="shrink-0 cursor-pointer text-[11px] font-bold text-osu-pink-light hover:text-white"
                    >
                      {t`Retry`}
                    </button>
                  ) : (
                    <span className="flex shrink-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-osu-f1">
                      {item.status === "running" ? <Loader2 className="h-3 w-3 animate-spin text-osu-pink" aria-hidden="true" /> : null}
                      {item.status === "sending" ? t`Sending...` : item.status === "running" ? t`importing` : t`queued`}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : null}

          <form
            className={`relative flex items-center gap-3 px-4 sm:px-5 ${latest || submissions.length > 0 ? "border-t border-white/[0.06] py-3" : "py-4"}`}
            onSubmit={(event) => {
              event.preventDefault();
              void send(link);
            }}
          >
            {busy ? (
              <motion.span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-px bg-osu-pink"
                initial={{ scaleX: 0, transformOrigin: "0% 50%" }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 2.4, ease: "easeOut" }}
              />
            ) : null}
            <img
              src={`https://a.ppy.sh/${userId}`}
              alt=""
              className="h-8 w-8 shrink-0 rounded-full bg-osu-b4 object-cover"
              onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
            />
            <input
              ref={inputRef}
              type="text"
              value={link}
              onChange={(event) => setLink(event.target.value)}
              onPaste={(event) => {
                // Pasting a score link is the whole interaction, so a paste
                // sends it instead of waiting for a second click.
                const text = event.clipboardData.getData("text");
                if (!text.trim()) return;
                event.preventDefault();
                void send(text);
              }}
              placeholder={chartServers.length ? t`paste a score or beatmap link for ${username}` : t`paste a score link for ${username}`}
              spellCheck={false}
              autoComplete="off"
              aria-label={t`osu! score link`}
              className="min-w-0 flex-1 bg-transparent text-[14px] text-osu-l1 outline-none placeholder:text-osu-f1"
            />
            {link.trim() ? (
              <button
                type="submit"
                aria-label={t`Add score`}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-osu-pink text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-60"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            {latest ? null : (
              <button
                type="button"
                onClick={onClose}
                aria-label={t`Close`}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-l border-white/[0.07] pl-2 text-osu-f1 transition-colors hover:text-white"
              >
                <X size={16} />
              </button>
            )}
          </form>

          {servers.map((server) => {
            const section = sections[server];
            if (section.linked !== false) {
              return (
                <ServerPlays
                  key={`${server}:${section.reload}`}
                  server={server}
                  userId={userId}
                  list={section.list}
                  beatmapId={CHART_LIST_SERVERS.includes(server) ? listedChart : null}
                  expanded={section.expanded}
                  isOwner={isOwner}
                  onExpanded={(expanded) => updateSection(server, { expanded })}
                  onList={(list) => updateSection(server, { list })}
                  onLinked={(linked) => updateSection(server, { linked })}
                  onAdd={(scoreId) => addServerPlay(server, scoreId)}
                />
              );
            }
            return isOwner ? (
              <ServerLinkPanel
                key={server}
                server={server}
                open={section.open}
                onOpen={() => updateSection(server, { open: true })}
                onLinked={() => updateSection(server, (current) => ({ linked: null, reload: current.reload + 1 }))}
              />
            ) : null;
          })}

          {auth.canUseAdminFeatures ? <LeaderboardImportPanel /> : null}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

/* ------------------------------------------------- private server plays

   Plays on Mamestagram have no page of their own, so there is no link to
   paste, and a Torii player would have to go find each one: the dialog lists
   the linked account's plays instead, its best, its latest, or (Mamestagram,
   ppy.sb) its plays on a chart whose beatmap link was pasted. */

type ServerRowState = { kind: "adding" } | { kind: "added" } | { kind: "failed"; message: string };

function ServerPlays({ server, userId, list, beatmapId, expanded, isOwner, onExpanded, onList, onLinked, onAdd }: {
  server: LivePrivateServer;
  userId: number;
  list: LiveServerPlayList;
  beatmapId: number | null;
  /* Closed, the section is one row and asks the server nothing. */
  expanded: boolean;
  isOwner: boolean;
  onExpanded: (expanded: boolean) => void;
  onList: (list: LiveServerPlayList) => void;
  onLinked: (linked: boolean) => void;
  onAdd: (scoreId: number) => Promise<string | null>;
}) {
  const { t } = useLingui();
  const locale = useLocale();
  const name = SERVER_NAMES[server];
  const [result, setResult] = useState<LiveServerPlaysResult | null>(null);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<number, ServerRowState>>({});
  const [unlinking, setUnlinking] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    void fetchLiveServerPlays(server, userId, expanded ? list : "account", expanded && list === "map" ? beatmapId : null).then((value) => {
      if (cancelled) return;
      setResult(value);
      if (value.ok) {
        setAccountName(value.accountName);
        onLinked(true);
      } else if (value.reason === "not_linked") {
        onLinked(false);
      }
    });
    return () => { cancelled = true; };
    // The callbacks are the parent's setters; only the list asked for matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, userId, expanded, list, beatmapId]);

  // Nothing to show until the account is known to be linked.
  if (!accountName) return null;

  const add = async (scoreId: number) => {
    setRows((current) => ({ ...current, [scoreId]: { kind: "adding" } }));
    const error = await onAdd(scoreId);
    setRows((current) => ({ ...current, [scoreId]: error ? { kind: "failed", message: error } : { kind: "added" } }));
  };

  const unlink = async () => {
    setUnlinking(true);
    try {
      const changed = await changeOwnServerLink({ data: { server, action: "unlink" } });
      if (changed.ok) {
        track(`${SERVER_PREFIXES[server]}_unlinked`);
        onLinked(false);
      }
    } catch {
      /* the button stays */
    } finally {
      setUnlinking(false);
    }
  };

  const tabs: Array<{ id: LiveServerPlayList; label: string }> = [
    { id: "best", label: t`Best` },
    { id: "recent", label: t`Recent` },
    ...(beatmapId != null ? [{ id: "map" as const, label: t`This chart` }] : []),
  ];

  const listError = result && !result.ok
    ? result.reason === "beatmap_not_found" ? t`That chart isn't on ${name}.`
      : result.reason === "rate_limited" ? t`Too many requests right now. Try again later.`
      : t`${name} didn't answer. Try again later.`
    : null;
  const needle = query.trim().toLowerCase();
  const plays = result?.ok
    ? result.plays.filter((play) => !needle || `${play.title ?? ""} ${play.version ?? ""}`.toLowerCase().includes(needle))
    : [];

  return (
    <div className="border-t border-white/[0.07]">
      <div className={`flex items-center gap-2.5 px-4 sm:px-5 ${expanded ? "pt-3" : "py-3"}`}>
        <button
          type="button"
          onClick={() => onExpanded(!expanded)}
          aria-expanded={expanded}
          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
        >
          <ServerMark server={server} className="h-5 w-5" />
          <span className="truncate text-[12px] font-semibold text-osu-l1 group-hover:text-white">{t`Plays from ${name}`}</span>
          <span className="truncate text-[12px] text-osu-f1">{accountName}</span>
          <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-osu-f1 transition-transform group-hover:text-white ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
        <div className="flex shrink-0 items-center gap-3">
          {expanded ? tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onList(tab.id)}
              className={`cursor-pointer text-[11px] font-bold transition-colors ${list === tab.id ? "text-white" : "text-osu-f1 hover:text-osu-l2"}`}
            >
              {tab.label}
            </button>
          )) : null}
          {isOwner ? (
            <>
              {expanded ? <span className="h-3 w-px bg-white/[0.12]" aria-hidden="true" /> : null}
              <button
                type="button"
                disabled={unlinking}
                onClick={() => void unlink()}
                className="cursor-pointer text-[11px] font-bold text-osu-f1 transition-colors hover:text-white disabled:cursor-default disabled:opacity-60"
              >
                {t`Unlink`}
              </button>
            </>
          ) : null}
        </div>
      </div>
      {expanded ? (
        <>
          {result?.ok && result.plays.length > 8 ? (
            <div className="mt-2.5 flex items-center gap-2 px-4 sm:px-5">
              <Search className="h-3.5 w-3.5 shrink-0 text-osu-f1" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t`Search these plays`}
                spellCheck={false}
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-[12.5px] text-osu-l1 outline-none placeholder:text-osu-f1"
              />
            </div>
          ) : null}
          <div className="mt-2 max-h-72 overflow-y-auto pb-1.5">
            {!result ? (
              <div className="flex justify-center py-5">
                <Loader2 className="h-4 w-4 animate-spin text-osu-f1" aria-hidden="true" />
              </div>
            ) : listError ? (
              <p className="px-4 py-4 text-[12px] text-osu-f1 sm:px-5">{listError}</p>
            ) : plays.length === 0 ? (
              <p className="px-4 py-4 text-[12px] text-osu-f1 sm:px-5">
                {needle ? t`No plays match.` : list === "map" ? t`No ${name} plays on this chart.` : t`No plays here.`}
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {plays.map((play) => (
                  <ServerPlayRow key={play.scoreId} play={play} state={rows[play.scoreId]} locale={locale} onAdd={() => void add(play.scoreId)} />
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ServerPlayRow({ play, state, locale, onAdd }: { play: LiveServerPlay; state: ServerRowState | undefined; locale: AppLocale; onAdd: () => void }) {
  const { t } = useLingui();
  const mods = getModDisplayList(play.mods);
  const added = play.added || state?.kind === "added";
  return (
    <div className="px-4 py-2 sm:px-5">
      <div className="flex items-baseline gap-2.5">
        <span className="truncate text-[12.5px] font-semibold text-osu-l1">{play.title ?? t`Unknown chart`}</span>
        {play.version ? <span className="hidden shrink-0 truncate text-[11px] text-osu-f1 sm:inline sm:max-w-[40%]">[{play.version}]</span> : null}
        {mods.length > 0 ? (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 self-center">
            {mods.map((mod, index) => (
              <ModBadge key={`${mod.acronym}-${index}`} mod={mod.acronym} rate={mod.rate} size={0.5} />
            ))}
          </span>
        ) : null}
        <span className={`shrink-0 text-[11px] tabular-nums text-osu-l2 ${mods.length > 0 ? "" : "ml-auto"}`}>{formatAccuracy(play.accuracy)}</span>
        {play.playedAt ? <span className="hidden shrink-0 text-[11px] text-osu-f1 sm:inline">{formatTimeAgo(play.playedAt, locale)}</span> : null}
        <span className="flex w-12 shrink-0 justify-end">
          {added ? (
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-osu-green-light">{t`added`}</span>
          ) : state?.kind === "adding" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-osu-pink" aria-hidden="true" />
          ) : (
            <button type="button" onClick={onAdd} className="cursor-pointer text-[11px] font-bold text-osu-pink-light hover:text-white">
              {state?.kind === "failed" ? t`Retry` : t`Add`}
            </button>
          )}
        </span>
      </div>
      {state?.kind === "failed" ? <p className="mt-1 text-[11.5px] text-osu-red-light">{state.message}</p> : null}
    </div>
  );
}

/* -------------------------------------------------- private server link

   The owner's own account on a private server, the one their profile link for
   that server points at. The servers have no login to hand out, so the proof
   is a code the owner puts on their userpage there. */

function ServerLinkPanel({ server, open, onOpen, onLinked }: { server: LivePrivateServer; open: boolean; onOpen: () => void; onLinked: () => void }) {
  const { t } = useLingui();
  const name = SERVER_NAMES[server];
  const [link, setLink] = useState<ServerAccountLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchOwnServerLink({ data: { server } })
      .then((value) => { if (!cancelled) setLink(value); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [server]);

  const errorMessage = (code: ServerAccountLinkError): string => {
    switch (code) {
      case "no_profile_link":
        return t`Add your ${name} profile next to your name first.`;
      case "code_missing":
        return t`The code isn't on that userpage yet.`;
      case "player_not_found":
        return t`Your ${name} profile link doesn't lead to a player.`;
      case "taken":
        return t`That ${name} account is linked to another osu! account.`;
      case "unavailable":
        return t`${name} didn't answer. Try again later.`;
      case "rate_limited":
        return t`Too many tries. Try again in a minute.`;
      case "failed":
        return t`Could not send that. Try again.`;
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await changeOwnServerLink({ data: { server, action: "verify" } });
      if (result.ok) {
        track(`${SERVER_PREFIXES[server]}_linked`);
        onLinked();
      } else {
        setError(errorMessage(result.error));
      }
    } catch {
      setError(errorMessage("failed"));
    } finally {
      setBusy(false);
    }
  };

  if (!link) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-2.5 border-t border-white/[0.07] px-4 py-3 text-left text-[12px] text-osu-f1 transition-colors hover:text-white sm:px-5"
      >
        <ServerMark server={server} className="h-5 w-5" />
        {t`Link your ${name} account`}
      </button>
    );
  }

  return (
    <div className="border-t border-white/[0.07] px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-2.5">
        <ServerMark server={server} className="h-5 w-5" />
        <p className="text-[12px] text-osu-l2">
          {t`Put this code on your ${name} userpage, then press Verify.`}
        </p>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <code className="rounded-md bg-osu-b4 px-2.5 py-1.5 font-mono text-[13px] text-white">{link.code}</code>
        <button
          type="button"
          aria-label={t`Copy code`}
          onClick={() => {
            void navigator.clipboard?.writeText(link.code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }).catch(() => {});
          }}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-osu-f1 transition-colors hover:text-white"
        >
          {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void verify()}
          className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-osu-pink px-3 py-2 text-[12px] font-bold text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          {t`Verify`}
        </button>
      </div>
      {error ? <p className="mt-2 text-[11.5px] text-osu-red-light">{error}</p> : null}
    </div>
  );
}

/* ------------------------------------------------- admin: leaderboard import

   Admin-only for now, so its copy is plain English like the rest of the admin
   surfaces. Search is the site's own map index, the one /maps searches, with
   the same token syntax (key=6, stars>5, creator=...) and the same debounce,
   narrowed to ranked or loved. Every chart on the results has one action:
   queue its global leaderboard for the ingest. osu! publishes a map's top 50
   and nothing past it, so that is the whole board. A set-level button queues
   the charts the index returned for that set. */

type ImportStatusFilter = "ranked" | "loved";

/* The index's sorts that mean something here. Its "relevance" is play count
   under another name (no relevance column exists), so it is not offered. */
type ImportSort = "playcount" | "stars" | "date";
type ImportDir = "desc" | "asc";

const IMPORT_SORTS: Array<{ id: ImportSort; label: string }> = [
  { id: "playcount", label: "plays" },
  { id: "stars", label: "stars" },
  { id: "date", label: "date" },
];

const IMPORT_SEARCH_DEBOUNCE_MS = 250;
const IMPORT_SEARCH_PAGE_SIZE = 60;

/* sending: the enqueue request is in flight. queued/running: the backend job,
   as the poll last saw it. done/failed: the job's end, with the retained or
   latest-run stored count and durable import time, or the job's reason. */
type ImportState =
  | { kind: "sending" }
  | { kind: "queued" }
  | { kind: "running" }
  | { kind: "done"; stored: number; importedAt: string | null; recent: boolean }
  | { kind: "failed"; message: string };

const IMPORT_POLL_MS = 2_500;

function importFailureMessage(reason: LeaderboardImportFailure): string {
  switch (reason) {
    case "rate_limited":
      return "Too many imports right now. Try again later.";
    case "failed":
      return "Could not queue that. Try again.";
  }
}

/* The job's last_error, as the dialog says it. Refusals are the worker's
   "leaderboard import refused: <reason>"; anything else is shown as is. */
function jobErrorMessage(error: string | null): string {
  const refused = /refused: (\w+)/.exec(error ?? "")?.[1];
  switch (refused) {
    case "beatmap_not_found":
      return "osu! doesn't know that chart.";
    case "not_mania":
      return "Not a mania chart.";
    case "no_leaderboard":
      return "That chart has no leaderboard.";
  }
  return error?.trim() || "The import failed.";
}

function importStateFromStatus(status: LeaderboardImportStatus): ImportState | null {
  if (status.status === "queued") return { kind: "queued" };
  if (status.status === "running") return { kind: "running" };
  if (status.status === "failed") return { kind: "failed", message: jobErrorMessage(status.error) };
  if (status.status === "done" || status.lastImportedAt) {
    return {
      kind: "done",
      stored: status.stored,
      importedAt: status.lastImportedAt,
      recent: status.recent === true,
    };
  }
  return null;
}

function importIsBusy(state: ImportState | undefined): boolean {
  return state?.kind === "sending" || state?.kind === "queued" || state?.kind === "running";
}

function importIsCoolingDown(state: ImportState | undefined): boolean {
  return state?.kind === "done" && state.recent;
}

function LeaderboardImportPanel() {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ImportStatusFilter>("ranked");
  const [sort, setSort] = useState<ImportSort>("playcount");
  const [dir, setDir] = useState<ImportDir>("desc");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<{ sets: ImportSet[]; total: number } | null>(null);
  const [imports, setImports] = useState<Record<number, ImportState>>({});
  const mountedRef = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (open) focusOnDesktop(searchRef.current);
  }, [open]);

  /* Searches as typed, like /maps: the query waits the same 250ms, filters
     fire at once. The counter lets a stale response lose to the newest. */
  const searchSeq = useRef(0);
  useEffect(() => {
    if (!open) return;
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchLiveMapSearch({
          q: query,
          keys: [],
          keysExclude: [],
          statuses: [status],
          statusesExclude: [],
          patterns: [],
          patternsExclude: [],
          starMin: null,
          starMax: null,
          bpmMin: null,
          bpmMax: null,
          lenMin: null,
          lenMax: null,
          danMin: null,
          danMax: null,
          lnMin: null,
          lnMax: null,
          country: null,
          sort,
          dir,
          page: 0,
          pageSize: IMPORT_SEARCH_PAGE_SIZE,
        });
        if (!mountedRef.current || seq !== searchSeq.current) return;
        setSearchError(null);
        setResults({ sets: groupBySet(res.items), total: res.total });
      } catch {
        if (mountedRef.current && seq === searchSeq.current) setSearchError("Search failed. Try again.");
      } finally {
        if (mountedRef.current && seq === searchSeq.current) setSearching(false);
      }
    }, IMPORT_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, query, status, sort, dir]);

  /* Search results come from the map index, which knows nothing about import
     jobs. Load the durable receipts separately so reopening the dialog still
     marks boards imported during the last seven days. */
  const resultBeatmapIds = results?.sets.flatMap((set) => set.charts.map((chart) => chart.beatmapId)) ?? [];
  const resultBeatmapIdsKey = [...new Set(resultBeatmapIds)].join(",");
  useEffect(() => {
    if (!open || !resultBeatmapIdsKey) return;
    let cancelled = false;
    const ids = resultBeatmapIdsKey.split(",").map(Number);
    const batches: number[][] = [];
    for (let offset = 0; offset < ids.length; offset += 200) batches.push(ids.slice(offset, offset + 200));
    void Promise.all(batches.map((beatmapIds) => getLeaderboardImportStatuses({ data: { beatmapIds } })))
      .then((batchStatuses) => {
        if (cancelled || !mountedRef.current) return;
        setImports((current) => {
          const next = { ...current };
          for (const status of batchStatuses.flat()) {
            // A click can race this background read. Never replace the newer
            // in-flight state with the snapshot taken before that click.
            if (importIsBusy(next[status.beatmapId])) continue;
            const state = importStateFromStatus(status);
            if (state) next[status.beatmapId] = state;
          }
          return next;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, resultBeatmapIdsKey]);

  /* One request for the whole list: enqueueing is cheap and the backend's
     lane runs the jobs one at a time, so a set's charts go out together. */
  const importMany = async (beatmapIds: number[]) => {
    setImports((current) => {
      const next = { ...current };
      for (const beatmapId of beatmapIds) next[beatmapId] = { kind: "sending" };
      return next;
    });
    try {
      const result = await importBeatmapLeaderboards({ data: { beatmapIds } });
      if (!mountedRef.current) return;
      setImports((current) => {
        const updated = { ...current };
        if (!result.ok) {
          const failed: ImportState = { kind: "failed", message: importFailureMessage(result.reason) };
          for (const beatmapId of beatmapIds) updated[beatmapId] = failed;
          return updated;
        }
        const byId = new Map(result.statuses.map((status) => [status.beatmapId, status]));
        for (const beatmapId of beatmapIds) {
          const status = byId.get(beatmapId);
          updated[beatmapId] = status ? importStateFromStatus(status) ?? { kind: "queued" } : { kind: "queued" };
        }
        return updated;
      });
    } catch {
      if (!mountedRef.current) return;
      setImports((current) => {
        const updated = { ...current };
        const failed: ImportState = { kind: "failed", message: importFailureMessage("failed") };
        for (const beatmapId of beatmapIds) updated[beatmapId] = failed;
        return updated;
      });
    }
  };
  const importOne = (beatmapId: number) => importMany([beatmapId]);

  /* Watches every queued or running job until it ends. The stored count is
     read off the job's chart, so the row can say what actually landed. */
  const pending = Object.entries(imports)
    .filter(([, state]) => state.kind === "queued" || state.kind === "running")
    .map(([id]) => Number(id));
  const pendingKey = pending.join(",");
  useEffect(() => {
    if (!pendingKey) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const statuses = await getLeaderboardImportStatuses({ data: { beatmapIds: pendingKey.split(",").map(Number) } });
        if (cancelled || !mountedRef.current) return;
        setImports((current) => {
          const next = { ...current };
          for (const status of statuses) {
            const state = next[status.beatmapId];
            if (!state || (state.kind !== "queued" && state.kind !== "running")) continue;
            const updated = importStateFromStatus(status);
            if (updated) next[status.beatmapId] = updated;
            else if (status.status === "none") next[status.beatmapId] = { kind: "failed", message: "The job went missing." };
          }
          return next;
        });
      } catch {
        /* next tick */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), IMPORT_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pendingKey]);

  return (
    <div className="border-t border-white/[0.06]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-osu-f1 transition-colors hover:text-osu-l2 sm:px-5"
      >
        <span>Import a leaderboard</span>
        <span className="text-[10px] font-semibold normal-case tracking-normal">admin</span>
      </button>
      {open ? (
        <div className="px-4 pb-4 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-osu-b4 px-3 py-2">
              <Search size={14} className="shrink-0 text-osu-f1" aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="search maps, e.g. key=6 stars>5 creator=..."
                spellCheck={false}
                autoComplete="off"
                aria-label="Map search"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-osu-l1 outline-none placeholder:text-osu-f1"
              />
              {searching ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-osu-f1" aria-hidden="true" /> : null}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(["ranked", "loved"] as const).map((option) => (
              <StatusChip key={option} id={option} label={option} active={status === option} onClick={() => setStatus(option)} />
            ))}
            <div className="ml-auto flex items-center gap-0.5 text-[11px] font-bold text-osu-f1">
              {IMPORT_SORTS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={sort === option.id}
                  onClick={() => setSort(option.id)}
                  className={`cursor-pointer rounded-md px-2 py-1 transition-colors ${sort === option.id ? "bg-osu-b4 text-osu-l1" : "hover:text-osu-l2"}`}
                >
                  {option.label}
                </button>
              ))}
              {/* Direction reads in the sort's own words: newest/oldest for
                  date, most/least for the rest. */}
              <button
                type="button"
                onClick={() => setDir((value) => (value === "desc" ? "asc" : "desc"))}
                aria-label={dir === "desc" ? "Sort descending" : "Sort ascending"}
                className="ml-1 flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-osu-l2 transition-colors hover:text-osu-l1"
              >
                {dir === "desc" ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />}
                {sort === "date" ? (dir === "desc" ? "newest" : "oldest") : dir === "desc" ? "most" : "least"}
              </button>
            </div>
          </div>

          {searchError ? <p className="mt-2 text-[11.5px] text-osu-red-light">{searchError}</p> : null}

          {results ? (
            results.sets.length === 0
              ? <p className="mt-3 text-[12px] text-osu-f1">No maps found.</p>
              : (
                <div className="mt-3 max-h-[50vh] space-y-3 overflow-y-auto pr-1">
                  {results.sets.map((set) => {
                    const anyBusy = set.charts.some((chart) => importIsBusy(imports[chart.beatmapId]));
                    const availableCharts = set.charts.filter((chart) => !importIsCoolingDown(imports[chart.beatmapId]));
                    return (
                      <div key={set.beatmapsetId}>
                        <div className="flex items-center gap-2.5">
                          <img
                            src={set.cover ?? `https://assets.ppy.sh/beatmaps/${set.beatmapsetId}/covers/list.jpg`}
                            alt=""
                            className="h-9 w-9 shrink-0 rounded-md bg-osu-b4 object-cover"
                            onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-bold text-osu-l1">
                              {set.title}
                              {set.year ? <span className="ml-1.5 text-[11px] font-semibold text-osu-f1">{set.year}</span> : null}
                            </div>
                            <div className="truncate text-[11px] text-osu-f1">{set.artist} · {set.creator}</div>
                          </div>
                          {set.charts.length > 1 ? (
                            <button
                              type="button"
                              disabled={anyBusy || availableCharts.length === 0}
                              onClick={() => importMany(availableCharts.map((chart) => chart.beatmapId))}
                              className="shrink-0 cursor-pointer rounded-full bg-osu-b3/60 px-2.5 py-1 text-[11px] font-bold text-osu-l2 transition hover:bg-osu-b3 disabled:cursor-default disabled:opacity-60"
                            >
                              {availableCharts.length === set.charts.length ? `Add all ${set.charts.length}` : `Add ${availableCharts.length} available`}
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-1.5 divide-y divide-white/[0.05]">
                          {set.charts.map((chart) => (
                            <ImportChartRow
                              key={chart.beatmapId}
                              chart={chart}
                              state={imports[chart.beatmapId]}
                              locale={locale}
                              onImport={() => void importOne(chart.beatmapId)}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {results.total > results.sets.length ? (
                    <p className="pb-1 text-[11px] text-osu-f1">Showing the first {IMPORT_SEARCH_PAGE_SIZE} sets of {results.total}. Narrow the search for the rest.</p>
                  ) : null}
                </div>
              )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* The index answers one entry per set, the representative diff on top and
   every filter-matching diff of the set under `diffs` (easiest first); a set
   here is that list, with the representative itself when a cached payload
   predates the field. */
interface ImportSet {
  beatmapsetId: number;
  title: string;
  artist: string;
  creator: string;
  cover: string | null;
  // The set's ranked/loved year, off its representative diff.
  year: string | null;
  charts: LiveMapSearchEntry[];
}

function groupBySet(items: LiveMapSearchEntry[]): ImportSet[] {
  return items.map((item) => {
    const diffs = item.diffs?.length ? item.diffs : [item];
    const charts = diffs.some((diff) => diff.beatmapId === item.beatmapId) ? diffs : [item, ...diffs];
    return {
      beatmapsetId: item.beatmapsetId,
      title: item.title,
      artist: item.artist,
      creator: item.creator,
      cover: item.covers?.list ?? item.covers?.card ?? null,
      year: item.rankedDate ? item.rankedDate.slice(0, 4) : null,
      charts: [...charts].sort((a, b) => a.stars - b.stars),
    };
  });
}

function ImportChartRow({ chart, state, locale, onImport }: { chart: LiveMapSearchEntry; state: ImportState | undefined; locale: AppLocale; onImport: () => void }) {
  const unavailable = importIsBusy(state) || importIsCoolingDown(state);
  return (
    <div className="flex items-center gap-2.5 py-1.5 pl-[46px]">
      <span className="shrink-0 text-[11px] font-bold text-osu-yellow">{chart.keyCount}K</span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-osu-l2">{chart.version}</span>
      <span className="shrink-0 text-[11px] tabular-nums text-osu-f1">{chart.stars.toFixed(2)}★</span>
      {state?.kind === "done" ? (
        <span
          className={`shrink-0 text-[11px] tabular-nums font-bold ${state.recent ? "text-osu-green-light" : "text-osu-f1"}`}
          title={state.recent ? "Already imported within the last 7 days" : "Previously imported; available to refresh"}
        >
          imported{state.importedAt ? ` ${formatTimeAgo(state.importedAt, locale)}` : ""} · {state.stored} stored
        </span>
      ) : state?.kind === "failed" ? (
        <span className="shrink-0 text-[11px] text-osu-red-light">{state.message}</span>
      ) : state?.kind === "queued" ? (
        <span className="shrink-0 text-[11px] font-bold text-osu-l2">queued</span>
      ) : state?.kind === "running" ? (
        <span className="shrink-0 text-[11px] font-bold text-osu-yellow">importing</span>
      ) : null}
      <button
        type="button"
        disabled={unavailable}
        onClick={onImport}
        aria-label={importIsCoolingDown(state) ? `${chart.version} was imported within the last 7 days` : `Import the leaderboard of ${chart.version}`}
        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-osu-pink text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-60"
      >
        {state?.kind === "sending" || state?.kind === "queued" || state?.kind === "running"
          ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          : <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
    </div>
  );
}

/* The play that just landed, as the panel the dialog is built around: its own
   cover art behind it, its accuracy at the size the number deserves. */
function ScorePanel({ item, rating, locale }: { item: AcceptedPlay; rating: RecentPlayRatingView | null | undefined; locale: AppLocale }) {
  const { t } = useLingui();
  const noDans = useNoDans();
  const { play, entry, alreadyTracked } = item;
  const cover = entry?.covers?.["cover@2x"]
    ?? entry?.covers?.cover
    ?? (entry?.beatmapsetId ? `https://assets.ppy.sh/beatmaps/${entry.beatmapsetId}/covers/cover@2x.jpg` : null);
  const title = play.title ?? entry?.title ?? t`Unknown chart`;
  const version = play.version ?? entry?.version ?? null;
  const mods = getModDisplayList(play.mods);
  const keyCount = play.keyCount ?? entry?.keyCount ?? null;
  return (
    <motion.a
      // Server-verified URL: the two osu! id spaces overlap, so a link built
      // from a bare id can open a stranger's play.
      href={play.scoreUrl ?? undefined}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative block h-36 overflow-hidden sm:h-40"
      initial={{ opacity: 0, y: -14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -14 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
    >
      {cover ? (
        <img
          src={cover}
          alt=""
          className="absolute inset-0 h-full w-full scale-105 object-cover transition-transform duration-500 group-hover:scale-110"
          onError={(event) => { event.currentTarget.style.display = "none"; }}
        />
      ) : null}
      {/* Everything sits on the bottom edge, so the scrim is vertical: opaque
          under the type, thin enough at the top to leave the art readable. */}
      <div className="absolute inset-0 bg-gradient-to-t from-osu-b5 via-osu-b5/80 to-osu-b5/25" />
      {/* One-shot wash on arrival, so a paste lands somewhere visible. */}
      <motion.span
        className="pointer-events-none absolute inset-0 bg-osu-pink/25"
        aria-hidden="true"
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
      <div className="relative flex h-full items-end justify-between gap-4 px-4 pb-4 pt-10 sm:px-5 sm:pb-5">
        <div className="min-w-0">
          {play.accuracy != null ? (
            <div className="text-[38px] font-black leading-none tabular-nums text-white sm:text-[44px]">
              {formatAccuracy(play.accuracy)}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-osu-l2">
            {/* The mods are part of what the submitter is checking the link
                against, so they sit with the score, not the chart. */}
            {mods.length > 0 ? (
              <span className="flex items-center gap-0.5">
                {mods.map((mod, index) => (
                  <ModBadge key={`${mod.acronym}-${index}`} mod={mod.acronym} rate={mod.rate} size={0.62} />
                ))}
              </span>
            ) : null}
            {play.pp != null ? <span className="font-bold text-osu-pink-light">{formatPP(play.pp, locale)}</span> : null}
            {entry?.keyCount ? <span className="font-bold text-osu-yellow">{entry.keyCount}K</span> : null}
            {play.endedAt ? <span className="text-osu-f1">{formatTimeAgo(play.endedAt, locale)}</span> : null}
            {play.source ? <ServerMark server={play.source} className="h-4 w-4" /> : null}
          </div>
        </div>
        <div className="min-w-0 max-w-[55%] text-right">
          <div className="truncate text-[15px] font-bold text-white">{title}</div>
          {version ? <div className="truncate text-[11px] text-osu-f1">[{version}]</div> : null}
          {/* What the play counts for on the Skills tab. Null when the chart or
              the backend cannot say; the cells explain a missing value. */}
          {rating !== null ? (
            <div className="mt-1.5 flex items-center justify-end gap-2.5">
              <RecentPlayRatingCells rating={rating} keyCount={play.keyCount ?? entry?.keyCount ?? 4} hideDan={noDans} compact />
            </div>
          ) : null}
          {rating?.gain != null && keyCount ? (
            <div className="mt-1 flex justify-end">
              <RatingGain gain={rating.gain} keyCount={keyCount} />
            </div>
          ) : null}
          <div className={`mt-1.5 text-[10px] font-bold uppercase tracking-[0.16em] ${alreadyTracked ? "text-osu-f1" : "text-osu-green-light"}`}>
            {alreadyTracked ? t`already tracked` : t`added`}
          </div>
        </div>
      </div>
    </motion.a>
  );
}

/* What the play adds to the player's keymode rating: the rating with it minus
   the rating without it. Most plays below the player's best add nothing at
   two decimals, and that reads as +0.00 rather than disappearing. */
function RatingGain({ gain, keyCount }: { gain: number; keyCount?: number }) {
  const { t } = useLingui();
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className={`text-xs font-bold tabular-nums ${gain > 0 ? "text-osu-green-light" : "text-osu-f1"}`}>
        +{gain.toFixed(2)}
      </span>
      {keyCount ? <span className="text-[11px] text-osu-f1">{t`to ${keyCount}K rating`}</span> : null}
    </span>
  );
}

/* A play the next paste pushed off the panel. */
function AcceptedRow({ item, rating }: { item: AcceptedPlay; rating: RecentPlayRatingView | null | undefined }) {
  const { t } = useLingui();
  const noDans = useNoDans();
  const { play, entry, alreadyTracked } = item;
  const title = play.title ?? entry?.title ?? t`Unknown chart`;
  const version = play.version ?? entry?.version ?? null;
  const mods = getModDisplayList(play.mods);
  return (
    <motion.a
      href={play.scoreUrl ?? undefined}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-baseline gap-2.5 px-4 py-2.5 transition-colors hover:bg-osu-b4/60 sm:px-5"
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      transition={{ duration: 0.22, ease: "easeOut" }}
    >
      {play.source ? <ServerMark server={play.source} className="h-3.5 w-3.5 self-center" /> : null}
      <span className="truncate text-[12.5px] font-semibold text-osu-l1">{title}</span>
      {version ? <span className="hidden shrink-0 truncate text-[11px] text-osu-f1 sm:inline">[{version}]</span> : null}
      {mods.length > 0 ? (
        <span className="ml-auto flex shrink-0 items-center gap-0.5 self-center">
          {mods.map((mod, index) => (
            <ModBadge key={`${mod.acronym}-${index}`} mod={mod.acronym} rate={mod.rate} size={0.5} />
          ))}
        </span>
      ) : null}
      <span className={`shrink-0 text-[11px] tabular-nums text-osu-f1 ${mods.length > 0 ? "" : "ml-auto"}`}>
        {play.accuracy != null ? formatAccuracy(play.accuracy) : null}
      </span>
      {rating !== null ? (
        <span className="flex shrink-0 items-center gap-2 self-center">
          <RecentPlayRatingCells rating={rating} keyCount={play.keyCount ?? entry?.keyCount ?? 4} hideDan={noDans} compact />
          {rating?.gain != null ? <RatingGain gain={rating.gain} /> : null}
        </span>
      ) : null}
      <span className={`shrink-0 text-[10px] font-bold uppercase tracking-[0.14em] ${alreadyTracked ? "text-osu-f1" : "text-osu-green-light"}`}>
        {alreadyTracked ? t`already tracked` : t`added`}
      </span>
    </motion.a>
  );
}
