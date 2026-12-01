// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthContext } from "../../lib/auth-context";
import { ANONYMOUS_AUTH_STATE } from "../../lib/auth-shared";
import { AdminRemovePlayButton, type RemovablePlay } from "./AdminRemovePlayButton";

const { removeAdminScores, setRateFlagHeld, removeCompanellaPlay } = vi.hoisted(() => ({
  removeAdminScores: vi.fn(),
  setRateFlagHeld: vi.fn(),
  removeCompanellaPlay: vi.fn(),
}));
vi.mock("../../lib/admin-score-removal", () => ({ removeAdminScores }));
vi.mock("../../lib/companella-rate-flags", () => ({ setRateFlagHeld, removeCompanellaPlay }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const show = (play: RemovablePlay, admin = true) => render(
  <AuthContext.Provider value={{ ...ANONYMOUS_AUTH_STATE, canUseAdminFeatures: admin }}>
    <AdminRemovePlayButton play={play} hidden={false} />
  </AuthContext.Provider>,
);
const confirm = () => fireEvent.click(screen.getAllByRole("button", { name: "Remove" }).at(-1)!);

it("is only there for an admin, on a play that can be named", () => {
  show({ userId: 7, username: "player", scoreId: 1 }, false);
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  show({ userId: 7, username: "player", scoreId: -55 });
  expect(screen.queryByRole("button")).toBeNull();
});

it("removes an osu! play once confirmed, and a reopened card still says so", async () => {
  removeAdminScores.mockResolvedValue({ removed: 1 });
  show({ userId: 7, username: "player", scoreId: 2 });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(removeAdminScores).not.toHaveBeenCalled();
  confirm();
  await waitFor(() => expect(screen.getByRole("button", { name: "Removed" })).toBeTruthy());
  expect(removeAdminScores).toHaveBeenCalledWith({ data: { userId: 7, scoreIds: [2] } });
  cleanup();
  show({ userId: 7, username: "player", scoreId: 2 });
  expect(screen.getByRole("button", { name: "Removed" })).toBeTruthy();
});

it("excludes then removes an import, never by its feed id", async () => {
  show({ userId: 7, username: "player", scoreId: 3, importId: "import-0001" });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  confirm();
  await waitFor(() => expect(removeCompanellaPlay).toHaveBeenCalledWith({ data: { scoreId: "import-0001" } }));
  expect(setRateFlagHeld).toHaveBeenCalledWith({ data: { scoreId: "import-0001", held: true } });
  expect(removeAdminScores).not.toHaveBeenCalled();
});

it("closes only the question on Escape", () => {
  const cardEscape = vi.fn();
  document.addEventListener("keydown", cardEscape);
  show({ userId: 7, username: "player", scoreId: 4 });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(cardEscape).not.toHaveBeenCalled();
  document.removeEventListener("keydown", cardEscape);
});

it("says why a removal failed and can be tried again", async () => {
  removeAdminScores.mockRejectedValue(new Error("Server 500"));
  show({ userId: 7, username: "player", scoreId: 5 });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  confirm();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Server 500"));
  expect((screen.getByRole("button", { name: "Remove" }) as HTMLButtonElement).disabled).toBe(false);
});
