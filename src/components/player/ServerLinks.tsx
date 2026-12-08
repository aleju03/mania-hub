import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Copy, Link2, Loader2, Plus, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { setMyServerLink, type ServerLink, type ServerLinkResult } from "#/lib/own-profile";
import { detectPrivateServer, privateServer, privateServerLogo, type PrivateServer } from "#/lib/private-servers";
import {
  changeOwnServerLink,
  fetchOwnServerAccounts,
  fetchOwnServerLink,
  setOwnDisplayNameSource,
  type ServerAccountLink,
  type ServerAccountLinkError,
  type ServerDisplayNameError,
} from "#/lib/server-account-links";

/* A player's private server profiles, in the profile's meta row after the
   osu! profile or status pill. Everyone sees the links; the owner gets a + that
   opens a popover: paste a profile link and the server is read from its domain.
   The popover floats in a portal (the header clips its overflow), so opening it
   and saving from it never moves anything on the page.

   Under each of their links the owner can show their name on that server as
   their name here (ServerName). The link is taken on their word; a code on
   the account's userpage is asked for only when another player already holds
   the same account, and always before an Etterna name shows. */

const POPOVER_WIDTH_PX = 320;
const VIEWPORT_MARGIN_PX = 8;

export function ServerLinkPill({ link }: { link: ServerLink }) {
  const server = privateServer(link.server);
  if (!server) return null;
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={link.url}
      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 py-0.5 pl-0.5 pr-2 font-semibold text-white/80 transition-colors duration-150 hover:bg-white/20 hover:text-white"
    >
      <img src={privateServerLogo(server.key)} alt="" className="h-4 w-4 rounded-full object-cover" />
      {server.name}
    </a>
  );
}

/** "osu.gatari.pw/u/1234" for display: the scheme adds nothing. */
function shortLink(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/* Where a server's code goes when not on a userpage: Titanic's API carries
   none, so its profile's interests, and an Etterna profile has a bio. */
const CODE_FIELDS: Readonly<Record<string, "interests" | "bio">> = { titanic: "interests", etterna: "bio" };

/* The line under one of the owner's links: show their name on that server as
   their name here, or go back to their osu! name. When another player already
   holds the account, the line turns into the code that proves whose it is. */
function ServerName({
  server,
  accountName,
  active,
  osuName,
  onAccount,
  onDisplayName,
}: {
  server: PrivateServer;
  /* Their name on the server, once it has been read. */
  accountName: string | null;
  /* Whether this server's name is the one showing. */
  active: boolean;
  osuName: string;
  onAccount: (accountName: string) => void;
  onDisplayName: (displayName: string | null, source: string | null) => void;
}) {
  const { t } = useLingui();
  const name = server.name;
  const codeField = CODE_FIELDS[server.key] ?? "userpage";
  const shownName = accountName ?? "";
  /* The code to prove the account with, while that step is open. */
  const [link, setLink] = useState<ServerAccountLink | null>(null);
  /* Whether the code is asked for because another player holds the account. */
  const [disputed, setDisputed] = useState(false);
  const [sameName, setSameName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const linkError = (code: ServerAccountLinkError): string => {
    switch (code) {
      case "code_missing":
        return codeField === "interests" ? t`The code isn't in your Interests yet.`
          : codeField === "bio" ? t`The code isn't in your bio yet.`
          : t`The code isn't on that userpage yet.`;
      case "no_profile_link":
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
  const nameError = (code: ServerDisplayNameError): string => {
    switch (code) {
      case "account_taken":
        return t`Another player already shows that ${name} account's name.`;
      case "name_taken":
        return t`Another player already goes by that name.`;
      case "invalid_name":
        return t`That name can't be shown here.`;
      case "no_profile_link":
      case "player_not_found":
        return t`Your ${name} profile link doesn't lead to a player.`;
      case "unavailable":
        return t`${name} didn't answer. Try again later.`;
      case "rate_limited":
        return t`Too many tries. Try again in a minute.`;
      default:
        return t`Could not send that. Try again.`;
    }
  };

  /* Shows this server's name (or with null the osu! one). When the account
     has to be proven first, the code step opens instead. */
  const setSource = async (source: string | null) => {
    const result = await setOwnDisplayNameSource({ data: { server: source } });
    if (result.ok) {
      setLink(null);
      if (result.displayName) onAccount(result.displayName);
      onDisplayName(result.displayName, result.source);
      return;
    }
    if (result.error === "same_name") {
      setSameName(true);
      return;
    }
    if ((result.error === "account_taken" || result.error === "not_proven") && result.canProve) {
      const value = await fetchOwnServerLink({ data: { server: server.key } });
      if (value) {
        setDisputed(result.error === "account_taken");
        setLink(value);
        return;
      }
    }
    setError(nameError(result.error));
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch {
      setError(t`Could not send that. Try again.`);
    } finally {
      setBusy(false);
    }
  };

  const verify = () => run(async () => {
    const result = await changeOwnServerLink({ data: { server: server.key, action: "verify" } });
    if (!result.ok) setError(linkError(result.error));
    else await setSource(server.key);
  });

  const action = "cursor-pointer text-[11px] font-bold text-osu-pink-light transition-colors hover:text-white disabled:cursor-default disabled:opacity-50";

  return (
    <div className="pl-7 pt-1 text-[11px]">
      {active ? (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-osu-l2">{t`Showing as ${shownName}`}</span>
          <button type="button" disabled={busy} onClick={() => void run(() => setSource(null))} className={`shrink-0 ${action}`}>
            {t`Show my osu! name`}
          </button>
        </div>
      ) : link ? (
        <div>
          <p className="text-osu-l2">
            {!disputed
              ? codeField === "bio"
                ? t`Put this code in your ${name} bio, then press Verify.`
                : t`Put this code on your ${name} userpage, then press Verify.`
              : codeField === "interests"
              ? t`Another player already shows that ${name} account's name. If it is yours, put this code in your ${name} profile's Interests, then press Verify.`
              : codeField === "bio"
                ? t`Another player already shows that ${name} account's name. If it is yours, put this code in your ${name} bio, then press Verify.`
                : t`Another player already shows that ${name} account's name. If it is yours, put this code on your ${name} userpage, then press Verify.`}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <code className="rounded-md bg-osu-b5 px-2 py-1 font-mono text-[12px] text-white">{link.code}</code>
            <button
              type="button"
              aria-label={t`Copy code`}
              onClick={() => {
                void navigator.clipboard?.writeText(link.code).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }).catch(() => {});
              }}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-osu-f1 transition-colors hover:text-white"
            >
              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void verify()}
              className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-osu-pink/25 px-2.5 py-1 font-semibold text-osu-pink-light transition hover:brightness-110 disabled:cursor-default disabled:opacity-60"
            >
              {busy ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : null}
              {t`Verify`}
            </button>
          </div>
        </div>
      ) : sameName || accountName === osuName ? (
        <span className="text-osu-f1">{t`Same name as on osu!`}</span>
      ) : (
        <button type="button" disabled={busy} onClick={() => void run(() => setSource(server.key))} className={`flex items-center gap-1.5 ${action}`}>
          {busy ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : null}
          {accountName ? t`Show my name as ${accountName}` : t`Show my ${name} name`}
        </button>
      )}
      {error ? <p className="pt-1 text-osu-red-light">{error}</p> : null}
    </div>
  );
}

export function ServerLinksButton({
  links,
  osuName,
  onSaved,
  onDisplayName,
}: {
  links: ServerLink[];
  /* The owner's osu! name, which a server's name is offered in place of. */
  osuName: string;
  onSaved: (links: ServerLink[]) => void;
  /* The owner showed a server's name as theirs, or went back to their osu! name. */
  onDisplayName: (displayName: string | null, source: string | null) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  /* The accounts the owner holds by server, and the server whose name shows.
     Null until read; the lines under the links wait for it. */
  const [accounts, setAccounts] = useState<Record<string, string> | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const sourceRef = useRef<string | null>(null);
  sourceRef.current = source;

  /* Read when the popover opens and after a link changes: a changed or removed
     link drops the account the old one named, and its name. */
  const loadAccounts = useCallback(async () => {
    const own = await fetchOwnServerAccounts().catch(() => null);
    if (!own) return;
    setAccounts(Object.fromEntries(own.accounts.map((account) => [account.server, account.accountName])));
    if (sourceRef.current && !own.source) onDisplayName(null, null);
    setSource(own.source);
    // onDisplayName is the page's setter; only the read matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (open) void loadAccounts();
  }, [open, loadAccounts]);

  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = value.trim();
  const detected = trimmed ? detectPrivateServer(trimmed) : undefined;
  const unknown = trimmed.length > 0 && !detected && /[.]/.test(trimmed);

  // Page coordinates, so the popover scrolls with the header it hangs from.
  // Measured again when the links change, since a new pill moves the +.
  const place = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const maxLeft = window.innerWidth - POPOVER_WIDTH_PX - VIEWPORT_MARGIN_PX;
    setPosition({
      top: rect.bottom + window.scrollY + 8,
      left: Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.left, maxLeft)) + window.scrollX,
    });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [links, open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const describe = (result: Extract<ServerLinkResult, { ok: false }>): string => {
    switch (result.error) {
      case "invalid_url":
      case "unknown_server":
        return t`That isn't a profile link.`;
      case "not_eligible":
        return t`Sign in to link your private server profiles.`;
      default:
        return t`Couldn't save the link right now.`;
    }
  };

  const send = async (server: string, url: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const result = await setMyServerLink({ data: { server, url } });
      if (!result.ok) {
        setError(describe(result));
        return false;
      }
      onSaved(result.links);
      void loadAccounts();
      return true;
    } catch {
      setError(t`Couldn't save the link right now.`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!detected || busy) return;
    if (await send(detected.key, trimmed)) {
      setValue("");
      inputRef.current?.focus();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          setError(null);
          setOpen((current) => !current);
        }}
        title={t`Link a private server profile`}
        aria-label={t`Link a private server profile`}
        aria-expanded={open}
        className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors ${
          open ? "bg-white/20 text-white" : "bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
        }`}
      >
        <Plus size={12} strokeWidth={2.5} />
      </button>
      {open && position ? createPortal(
        <div
          ref={popoverRef}
          style={{ top: position.top, left: position.left, width: POPOVER_WIDTH_PX }}
          className="absolute z-50 rounded-xl bg-osu-b4 p-2 text-[12px] shadow-[0_12px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
        >
          <form
            className="flex items-center gap-2 rounded-lg bg-osu-b5 py-1 pl-1.5 pr-1"
            onSubmit={(event) => { event.preventDefault(); void save(); }}
          >
            {detected ? (
              <img src={privateServerLogo(detected.key)} alt={detected.name} title={detected.name} className="h-5 w-5 shrink-0 rounded-full object-cover" />
            ) : (
              <Link2 size={16} className="mx-0.5 shrink-0 text-osu-f1" />
            )}
            <input
              ref={inputRef}
              autoFocus
              value={value}
              maxLength={300}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
              placeholder={t`Paste a private server profile link`}
              disabled={busy}
              className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-osu-c1 outline-none placeholder:text-osu-f1"
            />
            <button
              type="submit"
              disabled={!detected || busy}
              className="shrink-0 cursor-pointer rounded-md bg-osu-pink/25 px-2.5 py-1 font-semibold text-osu-pink-light transition hover:brightness-110 disabled:cursor-default disabled:opacity-40"
            >
              <Trans>Save</Trans>
            </button>
          </form>
          {error || unknown ? (
            <div className={`px-1.5 pt-1.5 text-[11px] ${error ? "text-osu-red-light" : "text-osu-f1"}`}>
              {error ?? <Trans>Not a server we know yet.</Trans>}
            </div>
          ) : null}
          {links.length > 0 ? (
            <ul className="mt-2 border-t border-white/[0.07] pt-1">
              {links.map((link) => {
                const server = privateServer(link.server);
                if (!server) return null;
                return (
                  <li key={link.server} className="rounded-md px-1.5 py-1.5">
                    <div className="flex items-center gap-2">
                    <img src={privateServerLogo(server.key)} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" />
                    <span className="shrink-0 font-semibold text-osu-c1">{server.name}</span>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="min-w-0 flex-1 truncate text-[11px] text-osu-f1 hover:text-osu-l2"
                    >
                      {shortLink(link.url)}
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void send(link.server, "")}
                      title={t`Remove ${server.name}`}
                      aria-label={t`Remove ${server.name}`}
                      className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-osu-f1 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
                    >
                      <X size={13} />
                    </button>
                    </div>
                    {accounts ? (
                      <ServerName
                        // A changed link is another account: its line starts over.
                        key={link.url}
                        server={server}
                        accountName={accounts[server.key] ?? null}
                        active={source === server.key}
                        osuName={osuName}
                        onAccount={(accountName) => setAccounts((current) => ({ ...current, [server.key]: accountName }))}
                        onDisplayName={(displayName, nextSource) => {
                          setSource(nextSource);
                          onDisplayName(displayName, nextSource);
                        }}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
