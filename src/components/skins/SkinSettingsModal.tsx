import { AnimatePresence, motion } from "framer-motion";
import { ImageIcon, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { useAuth } from "../../lib/auth-context";
import {
  deleteMySkin,
  formatSkinFileSize,
  keymodeLabel,
  markSkinsListStale,
  moderateSkin,
  normalizeSkinResolution,
  removeSkinScreenshot,
  setMySkinVisibility,
  setSkinClient,
  setSkinHiddenKeymodes,
  setSkinSpecialKeymodes,
  SKIN_DESCRIPTION_MAX_LENGTH,
  SKIN_NAME_MAX_LENGTH,
  SKIN_RESOLUTION_PRESETS,
  skinScreenshotLabel,
  updateSkinDetails,
  type SkinsClient,
  type SkinSummary,
  type SkinVisibility,
} from "../../lib/skins";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";

const VISIBILITY_LABELS: Record<SkinVisibility, ReturnType<typeof msg>> = {
  public: msg`public`,
  private: msg`private`,
};

const CLIENT_LABELS: Record<SkinsClient, ReturnType<typeof msg>> = {
  stable: msg`stable`,
  lazer: msg`lazer`,
};

// Every owner-side control on one surface: name and description, keymode labels, visibility,
// the file/preview edit entry points, and delete. The skin page used to line
// these up as six standalone buttons, which read as clutter; the sidebar now
// carries a single "Skin settings" button and this modal does the rest.
// The file and preview flows stay their own modals (they are multi-step
// uploads); their rows here just hand off via onUpdateFile/onEditPreviews.

export function SkinSettingsModal({
  skin,
  open,
  onClose,
  onSaved,
  onDeleted,
  onUpdateFile,
  onEditPreviews,
}: {
  skin: SkinSummary;
  open: boolean;
  onClose: () => void;
  onSaved: (skin: SkinSummary) => void;
  onDeleted: () => void;
  onUpdateFile: () => void;
  onEditPreviews: () => void;
}) {
  const auth = useAuth();
  const { t, i18n } = useLingui();
  const isOwner = auth.viewer?.id === skin.ownerUserId;
  // A keymode moderator (neither owner nor admin) reaches this modal to fix
  // mislabelled keymodes and to drop screenshots that have nothing to do with
  // the skin; every other row stays off their screen. The server fns enforce
  // the same boundary; this is just the honest UI for it.
  const keymodesOnly = !isOwner && !auth.isAdmin;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState(skin.name);
  const [descriptionDraft, setDescriptionDraft] = useState(skin.description ?? "");
  const [resolutionDraft, setResolutionDraft] = useState(skin.resolution ?? "");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Which screenshot's remove button is waiting on its inline confirm, by
  // position. Removal deletes the stored image for good, so one click is not
  // enough.
  const [confirmingShotRemove, setConfirmingShotRemove] = useState<number | null>(null);
  const [bodyLockActive, setBodyLockActive] = useState(false);

  // Each open is a fresh session over the skin as it now stands.
  useEffect(() => {
    if (!open) return;
    setNameDraft(skin.name);
    setDescriptionDraft(skin.description ?? "");
    setResolutionDraft(skin.resolution ?? "");
    setError(null);
    setConfirmingDelete(false);
    setConfirmingShotRemove(null);
    // skin.name and skin.description are deliberately not deps: an edit saved
    // from this very modal must not clobber a draft the user kept typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleDismiss = useCallback(() => {
    if (busy) return;
    onClose();
  }, [busy, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleDismiss]);

  // The scrollbar-compensated body lock the other skin modals use, so opening
  // this one never reflows the page underneath. Ref-counted, because this modal
  // hands off to the preview editor and the file updater in one tick.
  useLayoutEffect(() => {
    if (open) setBodyLockActive(true);
  }, [open]);

  useBodyScrollLock(bodyLockActive);

  // One shared runner: every row action disables the whole modal while its
  // server fn is out, surfaces one error line, and hands the updated skin up.
  const run = useCallback(async (action: () => Promise<{ ok: boolean; skin?: SkinSummary }>, failMessage: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await action().catch(() => ({ ok: false as const, skin: undefined }));
    setBusy(false);
    if (!result.ok || !result.skin) {
      setError(failMessage);
      return;
    }
    // The browse grid caches its cards; every field on this modal shows there.
    markSkinsListStale();
    onSaved(result.skin);
  }, [busy, onSaved]);

  const submitDetails = () => {
    const name = nameDraft.trim();
    if (!name || !detailsDirty) return;
    void run(
      () => updateSkinDetails({ data: { id: skin.id, name, description: descriptionDraft, resolution: resolutionDraft } }),
      t`Saving the name and description failed. Try again.`,
    );
  };

  const toggleSpecialKeymode = (keys: number) => {
    const current = skin.specialKeymodes ?? [];
    const next = current.includes(keys)
      ? current.filter((entry) => entry !== keys)
      : [...current, keys].sort((a, b) => a - b);
    void run(
      () => setSkinSpecialKeymodes({ data: { id: skin.id, specialKeymodes: next } }),
      t`Changing the keymode label failed. Try again.`,
    );
  };

  const toggleHiddenKeymode = (keys: number) => {
    const current = skin.hiddenKeymodes ?? [];
    const next = current.includes(keys)
      ? current.filter((entry) => entry !== keys)
      : [...current, keys].sort((a, b) => a - b);
    void run(
      () => setSkinHiddenKeymodes({ data: { id: skin.id, hiddenKeymodes: next } }),
      t`Changing the shown keymodes failed. Try again.`,
    );
  };

  // Which client the skin is drawn for. Detection only knows lazer's own
  // editor files, so a lazer edition zipped by hand needs this.
  const client: SkinsClient = skin.lazer ? "lazer" : "stable";
  const setClient = (next: SkinsClient) => {
    if (next === client) return;
    void run(
      () => setSkinClient({ data: { id: skin.id, client: next } }),
      t`Changing the client failed. Try again.`,
    );
  };

  const setVisibility = (visibility: SkinVisibility) => {
    if (visibility === skin.visibility) return;
    void run(
      () => setMySkinVisibility({ data: { id: skin.id, visibility } }),
      t`Changing who can see this skin failed. Try again.`,
    );
  };

  const removeSkin = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = isOwner && !auth.isAdmin
      ? await deleteMySkin({ data: { id: skin.id } })
      : await moderateSkin({ data: { id: skin.id, action: "delete" } }).catch(() => ({ ok: false }));
    setBusy(false);
    if (result.ok) {
      markSkinsListStale();
      onDeleted();
    } else {
      setError(t`The delete failed. Try again.`);
      setConfirmingDelete(false);
    }
  };

  const removeScreenshot = (index: number) => {
    setConfirmingShotRemove(null);
    void run(
      () => removeSkinScreenshot({ data: { id: skin.id, screenshot: index } }),
      t`Removing the screenshot failed. Try again.`,
    );
  };

  const relabelable = skin.keymodes.filter((keys) => keys >= 2);
  const shippedKeymodes = [...skin.keymodes, ...(skin.hiddenKeymodes ?? [])].sort((a, b) => a - b);
  const detailsDirty = nameDraft.trim().length > 0
    && (nameDraft.trim() !== skin.name
      || descriptionDraft.trim() !== (skin.description ?? "")
      || (normalizeSkinResolution(resolutionDraft) ?? "") !== (skin.resolution ?? ""));

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence onExitComplete={() => setBodyLockActive(false)}>
      {open && (
        <motion.div
          key="skin-settings"
          className="fixed inset-0 z-[120] flex items-center justify-center py-3 pl-3 sm:py-6 sm:pl-6 pr-[calc(0.75rem+var(--modal-scrollbar-compensation,0px))] sm:pr-[calc(1.5rem+var(--modal-scrollbar-compensation,0px))]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <div className="absolute inset-0 bg-black/85" onClick={handleDismiss} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t`Settings for ${skin.name}`}
            className="modal-card-mobile-safe relative isolate z-10 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl bg-osu-b5 ring-1 ring-white/10 shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: "easeOut" }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-osu-b3/30 px-4 py-3 sm:px-5">
              <span className="min-w-0 truncate text-[10px] font-extrabold uppercase tracking-[0.18em] text-osu-pink-light">
                {keymodesOnly || (auth.isAdmin && !isOwner) ? <Trans>moderation</Trans> : <Trans>skin settings</Trans>}
              </span>
              <button
                type="button"
                onClick={handleDismiss}
                aria-label={t`Close`}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-osu-f1 transition-colors cursor-pointer hover:bg-osu-b3/50 hover:text-white"
              >
                <X className="h-4 w-4" strokeWidth={2.4} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-5">
              {!keymodesOnly && (
                <SettingsRow label={t`Name and description`}>
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitDetails();
                    }}
                  >
                    <input
                      type="text"
                      value={nameDraft}
                      maxLength={SKIN_NAME_MAX_LENGTH}
                      disabled={busy}
                      onChange={(event) => setNameDraft(event.target.value)}
                      aria-label={t`Skin name`}
                      className="min-w-0 rounded-lg border border-osu-b3/30 bg-osu-b4 px-3 py-2 text-[13px] text-osu-l1 transition-colors focus:border-osu-pink/50 focus:outline-none"
                    />
                    <textarea
                      value={descriptionDraft}
                      maxLength={SKIN_DESCRIPTION_MAX_LENGTH}
                      rows={3}
                      disabled={busy}
                      onChange={(event) => setDescriptionDraft(event.target.value)}
                      aria-label={t`Skin description`}
                      placeholder={t`A line about the skin`}
                      className="min-w-0 resize-y rounded-lg border border-osu-b3/30 bg-osu-b4 px-3 py-2 text-[13px] leading-relaxed text-osu-l1 transition-colors placeholder:text-osu-f1/45 focus:border-osu-pink/50 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={resolutionDraft}
                      maxLength={12}
                      disabled={busy}
                      list="skin-settings-resolution-presets"
                      onChange={(event) => setResolutionDraft(event.target.value)}
                      aria-label={t`Made for resolution`}
                      placeholder={t`Made for, e.g. 1920x1080`}
                      className={`min-w-0 rounded-lg border bg-osu-b4 px-3 py-2 text-[13px] text-osu-l1 transition-colors placeholder:text-osu-f1/45 focus:outline-none ${
                        resolutionDraft.trim() && !normalizeSkinResolution(resolutionDraft)
                          ? "border-osu-red-light/60 focus:border-osu-red-light/60"
                          : "border-osu-b3/30 focus:border-osu-pink/50"
                      }`}
                    />
                    <datalist id="skin-settings-resolution-presets">
                      {SKIN_RESOLUTION_PRESETS.map((preset) => (
                        <option key={preset} value={preset} />
                      ))}
                    </datalist>
                    {detailsDirty && (
                      <button
                        type="submit"
                        disabled={busy}
                        className="self-start rounded-full bg-osu-pink px-4 py-1.5 text-[12px] font-bold text-white transition cursor-pointer hover:brightness-110 disabled:opacity-50"
                      >
                        <Trans>Save</Trans>
                      </button>
                    )}
                  </form>
                  <p className="mt-1.5 text-[11px] text-osu-f1/70"><Trans>The link and the .osk filename stay as published.</Trans></p>
                </SettingsRow>
              )}

              {/* Skins often ship keymodes they were never made for, which
                  render as default-skin fallbacks. Hiding one takes it off
                  the tags, the render strip and the keymode filter; the last
                  shown keymode cannot be hidden. */}
              {shippedKeymodes.length > 1 && (
                <SettingsRow label={t`Shown keymodes`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {shippedKeymodes.map((keys) => {
                      const hidden = skin.hiddenKeymodes?.includes(keys) ?? false;
                      const lastShown = !hidden && skin.keymodes.length <= 1;
                      return (
                        <button
                          key={keys}
                          type="button"
                          onClick={() => toggleHiddenKeymode(keys)}
                          disabled={busy || lastShown}
                          aria-pressed={!hidden}
                          title={hidden ? t`Show ${keys}K` : t`Hide ${keys}K`}
                          className={`rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50 ${
                            hidden
                              ? "border border-osu-b3/40 text-osu-f1 line-through hover:border-osu-b3/70 hover:text-osu-l2"
                              : "bg-osu-b3/60 text-white hover:brightness-110"
                          }`}
                        >
                          {keymodeLabel(keys, skin.specialKeymodes)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[11px] text-osu-f1/70">
                    <Trans>Tap a keymode to hide or show it.</Trans>
                  </p>
                </SettingsRow>
              )}

              {relabelable.length > 0 && (
                <SettingsRow label={t`Keymodes`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {relabelable.map((keys) => {
                      const special = skin.specialKeymodes?.includes(keys) ?? false;
                      return (
                        <button
                          key={keys}
                          type="button"
                          onClick={() => toggleSpecialKeymode(keys)}
                          disabled={busy}
                          aria-pressed={special}
                          title={special ? t`Label as a plain ${keys}K layout` : t`Label as ${keys - 1}K+1`}
                          className={`rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums transition-colors cursor-pointer disabled:opacity-50 ${
                            special
                              ? "bg-osu-pink/25 text-osu-pink-light hover:bg-osu-pink/35"
                              : "border border-osu-b3/50 text-osu-l2 hover:border-osu-pink/45 hover:text-white"
                          }`}
                        >
                          {keymodeLabel(keys, skin.specialKeymodes)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-[11px] text-osu-f1/70">
                    <Trans>Tap a keymode to toggle its label.</Trans>
                  </p>
                </SettingsRow>
              )}

              {/* The moderator's prune: a screenshot that has nothing to do
                  with the skin comes off the page here. Owners and admins do
                  the same from the preview editor, so this row only shows on
                  the moderator-scoped modal. Removal is immediate after the
                  inline confirm, and the stored image is deleted for good. */}
              {keymodesOnly && skin.screenshots.length > 0 && (
                <SettingsRow label={t`Screenshots`}>
                  <div className="flex flex-col gap-1.5">
                    {skin.screenshots.map((shot, index) => (
                      <div key={shot.url} className="flex items-center gap-2">
                        <img
                          src={shot.url}
                          alt={t`Screenshot ${index + 1}`}
                          loading="lazy"
                          className="h-11 w-[74px] shrink-0 rounded-md border border-osu-b3/40 object-cover"
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] text-osu-l1">
                          {skinScreenshotLabel(shot, index)}
                        </span>
                        {confirmingShotRemove === index ? (
                          <span className="flex shrink-0 items-center gap-2 text-[12px]">
                            <button
                              type="button"
                              onClick={() => removeScreenshot(index)}
                              disabled={busy}
                              className="rounded-full bg-osu-red/25 px-3 py-1 font-bold text-osu-red-light transition-colors cursor-pointer hover:bg-osu-red/40 disabled:opacity-50"
                            >
                              <Trans>Remove</Trans>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingShotRemove(null)}
                              disabled={busy}
                              className="font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-l1"
                            >
                              <Trans>Keep</Trans>
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmingShotRemove(index)}
                            aria-label={t`Remove screenshot ${index + 1}`}
                            title={t`Remove this screenshot`}
                            className="shrink-0 rounded p-1 text-osu-f1 transition-colors cursor-pointer hover:text-white disabled:cursor-default disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-osu-f1/70">
                    <Trans>For screenshots that have nothing to do with the skin.</Trans>
                  </p>
                </SettingsRow>
              )}

              {!keymodesOnly && (
                <>
                  <SettingsRow label={t`Client`}>
                    <div className="inline-flex items-center gap-1 rounded-lg bg-osu-b4/70 p-1">
                      {(["stable", "lazer"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setClient(option)}
                          disabled={busy}
                          aria-pressed={client === option}
                          className={`rounded-md px-4 py-1.5 text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                            client === option ? "bg-osu-pink/25 text-osu-pink-light" : "text-osu-f1 hover:text-osu-l2"
                          }`}
                        >
                          {i18n._(CLIENT_LABELS[option])}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-osu-f1/70">
                      <Trans>After changing this, re-render the previews in Edit previews.</Trans>
                    </p>
                  </SettingsRow>

                  <SettingsRow label={t`Visibility`}>
                    <div className="inline-flex items-center gap-1 rounded-lg bg-osu-b4/70 p-1">
                      {(["public", "private"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setVisibility(option)}
                          disabled={busy}
                          aria-pressed={skin.visibility === option}
                          title={option === "public"
                            ? t`On /skins for anyone to download`
                            : t`Off /skins; only you see this page. Your replays keep playing in it`}
                          className={`rounded-md px-4 py-1.5 text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                            skin.visibility === option ? "bg-osu-pink/25 text-osu-pink-light" : "text-osu-f1 hover:text-osu-l2"
                          }`}
                        >
                          {i18n._(VISIBILITY_LABELS[option])}
                        </button>
                      ))}
                    </div>
                  </SettingsRow>

                  <SettingsRow label={t`File and previews`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={onUpdateFile}
                        disabled={busy}
                        title={t`Replace the .osk with a newer build of this skin`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-osu-b3/50 px-3 py-1.5 text-[12px] font-semibold text-osu-l2 transition-colors cursor-pointer hover:border-osu-pink/45 hover:text-white disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <Trans>Update file</Trans>
                        {skin.oskSizeBytes ? (
                          <span className="font-medium text-osu-f1 tabular-nums">{formatSkinFileSize(skin.oskSizeBytes)}</span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={onEditPreviews}
                        disabled={busy}
                        title={t`Re-render the playfield previews, name the screenshots, or change the card cover`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-osu-b3/50 px-3 py-1.5 text-[12px] font-semibold text-osu-l2 transition-colors cursor-pointer hover:border-osu-pink/45 hover:text-white disabled:opacity-50"
                      >
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        <Trans>Edit previews</Trans>
                      </button>
                    </div>
                  </SettingsRow>

                  <SettingsRow label={t`Danger`}>
                    {confirmingDelete ? (
                      <span className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="text-osu-f1"><Trans>Delete for good?</Trans></span>
                        <button
                          type="button"
                          onClick={() => void removeSkin()}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-full bg-osu-red/25 px-3 py-1.5 font-bold text-osu-red-light transition-colors cursor-pointer hover:bg-osu-red/40 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <Trans>Delete</Trans>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingDelete(false)}
                          disabled={busy}
                          className="font-semibold text-osu-f1 transition-colors cursor-pointer hover:text-osu-l1"
                        >
                          <Trans>Keep it</Trans>
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingDelete(true)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-full border border-osu-red/35 px-3 py-1.5 text-[12px] font-semibold text-osu-red-light transition-colors cursor-pointer hover:bg-osu-red/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <Trans>Delete skin</Trans>
                      </button>
                    )}
                  </SettingsRow>
                </>
              )}

              {error && <p className="pb-3 text-[12px] font-semibold text-osu-red-light">{error}</p>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function SettingsRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-osu-b3/25 py-3.5 last:border-b-0">
      <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{label}</div>
      {children}
    </div>
  );
}
