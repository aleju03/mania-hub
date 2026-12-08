// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { I18nProvider } from "@lingui/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getI18n, loadLocaleCatalog } from "../../lib/i18n";
import { changeOwnServerLink, fetchOwnServerAccounts, fetchOwnServerLink, setOwnDisplayNameSource } from "../../lib/server-account-links";
import { ServerLinksButton } from "./ServerLinks";

vi.mock("../../lib/own-profile", () => ({ setMyServerLink: vi.fn() }));
vi.mock("../../lib/server-account-links", () => ({
  fetchOwnServerAccounts: vi.fn(),
  fetchOwnServerLink: vi.fn(),
  changeOwnServerLink: vi.fn(),
  setOwnDisplayNameSource: vi.fn(),
}));

const LINKS = [
  { server: "gatari", url: "https://osu.gatari.pw/u/4500" },
  { server: "titanic", url: "https://osu.titanic.sh/u/4700" },
];

beforeAll(async () => {
  await loadLocaleCatalog("en");
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

async function open(accounts: Array<{ server: string; accountName: string }>, source: string | null, links = LINKS) {
  vi.mocked(fetchOwnServerAccounts).mockResolvedValue({ accounts, source });
  const onDisplayName = vi.fn();
  const onSaved = vi.fn();
  const view = render(
    <I18nProvider i18n={getI18n("en")}>
      <ServerLinksButton links={links} osuName="Player" onSaved={onSaved} onDisplayName={onDisplayName} />
    </I18nProvider>,
  );
  await act(async () => { fireEvent.click(view.getByRole("button", { name: "Link a private server profile" })); });
  return { ...view, onDisplayName, onSaved };
}

describe("ServerLinksButton", () => {
  it("shows the server's name on the player's word and goes back to the osu! name", async () => {
    const view = await open([], null);
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "name_taken" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my Gatari name" })); });
    expect(view.getByText("Another player already goes by that name.")).toBeTruthy();

    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: true, displayName: "Lantern", source: "gatari" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my Gatari name" })); });
    expect(setOwnDisplayNameSource).toHaveBeenLastCalledWith({ data: { server: "gatari" } });
    expect(view.onDisplayName).toHaveBeenCalledWith("Lantern", "gatari");
    expect(view.getByText("Showing as Lantern")).toBeTruthy();
    expect(fetchOwnServerLink).not.toHaveBeenCalled();

    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: true, displayName: null, source: null });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my osu! name" })); });
    expect(setOwnDisplayNameSource).toHaveBeenLastCalledWith({ data: { server: null } });
    expect(view.onDisplayName).toHaveBeenLastCalledWith(null, null);
    expect(view.getByRole("button", { name: "Show my name as Lantern" })).toBeTruthy();
  });

  it("asks for the code only when another player holds the account", async () => {
    const view = await open([], null);
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "account_taken", canProve: true });
    vi.mocked(fetchOwnServerLink).mockResolvedValue({ code: "mt-0123456789", accountName: null, verifiedAt: null });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my Gatari name" })); });
    expect(view.getByText("mt-0123456789")).toBeTruthy();
    expect(view.getByText("Another player already shows that Gatari account's name. If it is yours, put this code on your Gatari userpage, then press Verify.")).toBeTruthy();

    vi.mocked(changeOwnServerLink).mockResolvedValueOnce({ ok: false, error: "code_missing" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Verify" })); });
    expect(view.getByText("The code isn't on that userpage yet.")).toBeTruthy();

    vi.mocked(changeOwnServerLink).mockResolvedValueOnce({ ok: true, link: { code: "mt-0123456789", accountName: "Lantern", verifiedAt: "2026-01-01T00:00:00.000Z" } });
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: true, displayName: "Lantern", source: "gatari" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Verify" })); });
    expect(view.onDisplayName).toHaveBeenCalledWith("Lantern", "gatari");
    expect(view.getByText("Showing as Lantern")).toBeTruthy();
  });

  it("only says so where an account cannot be proven, and for a name that matches the osu! one", async () => {
    const view = await open([{ server: "gatari", accountName: "Player" }], null);
    // A kept name that matches the osu! one may be an old one, so the button still asks.
    expect(view.queryByText("Same name as on osu!")).toBeNull();
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "same_name" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my Gatari name" })); });
    expect(view.getByText("Same name as on osu!")).toBeTruthy();
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "account_taken", canProve: false });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my osu!Titanic name" })); });
    expect(view.getByText("Another player already shows that osu!Titanic account's name.")).toBeTruthy();
    expect(fetchOwnServerLink).not.toHaveBeenCalled();

    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "same_name" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my osu!Titanic name" })); });
    expect(view.getAllByText("Same name as on osu!")).toHaveLength(2);
  });

  it("asks for the code before an Etterna name shows", async () => {
    const view = await open([], null, [{ server: "etterna", url: "https://etternaonline.com/users/Etta" }]);
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: false, error: "not_proven", canProve: true });
    vi.mocked(fetchOwnServerLink).mockResolvedValue({ code: "mt-0123456789", accountName: null, verifiedAt: null });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Show my Etterna name" })); });
    expect(view.getByText("mt-0123456789")).toBeTruthy();
    expect(view.getByText("Put this code in your Etterna bio, then press Verify.")).toBeTruthy();

    vi.mocked(changeOwnServerLink).mockResolvedValueOnce({ ok: false, error: "code_missing" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Verify" })); });
    expect(view.getByText("The code isn't in your bio yet.")).toBeTruthy();

    vi.mocked(changeOwnServerLink).mockResolvedValueOnce({ ok: true, link: { code: "mt-0123456789", accountName: "Etta", verifiedAt: "2026-01-01T00:00:00.000Z" } });
    vi.mocked(setOwnDisplayNameSource).mockResolvedValueOnce({ ok: true, displayName: "Etta", source: "etterna" });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Verify" })); });
    expect(view.onDisplayName).toHaveBeenCalledWith("Etta", "etterna");
    expect(view.getByText("Showing as Etta")).toBeTruthy();
  });
});
