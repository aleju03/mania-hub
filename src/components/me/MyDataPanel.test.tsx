// @vitest-environment jsdom
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getI18n } from "../../lib/i18n";
import type { MyDataSkillBreakdown, MyDataSkillMode, MyDataSummary } from "../../lib/my-data";

const mocks = vi.hoisted(() => ({
  viewer: { id: 123, username: "player", countryCode: "CR", avatarUrl: null } as { id: number; username: string; countryCode: string; avatarUrl: null } | null,
  noDans: false,
  summary: vi.fn(),
  insights: vi.fn(),
  skills: vi.fn(),
  feed: vi.fn(),
  top: vi.fn(),
  explorer: vi.fn(),
  remove: vi.fn(),
  stopTracking: vi.fn(),
  requestDeletion: vi.fn(),
  cancelDeletion: vi.fn(),
}));

vi.mock("../../lib/auth-context", () => ({ useAuth: () => ({ viewer: mocks.viewer }) }));
vi.mock("../../store", () => ({ useNoDans: () => mocks.noDans }));
vi.mock("@tanstack/react-router", () => ({
  useLocation: () => ({ pathname: "/my-stats", searchStr: "" }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("../../lib/my-data", () => ({
  fetchMyDataSummary: mocks.summary,
  fetchMyDataInsights: mocks.insights,
  fetchMyDataSkills: mocks.skills,
  fetchMyDataFeed: mocks.feed,
  fetchMyDataTopPlays: mocks.top,
  removeMyTrackedScores: mocks.remove,
  MY_DATA_PAGE_SIZE: 50,
}));
vi.mock("../../lib/roster-self-track", () => ({ removeSelfFromRoster: mocks.stopTracking }));
vi.mock("../../lib/self-deletion", () => ({ requestSelfDeletion: mocks.requestDeletion, cancelSelfDeletion: mocks.cancelDeletion }));
vi.mock("../../lib/live-backend", () => ({
  openLiveEventSource: () => null,
  fetchLiveSupporterProfileLook: () => Promise.resolve({ frame: null, nameStyle: null, nameFont: null, profileTheme: null, customTheme: null }),
  peekLiveSupporterCustomTheme: () => undefined,
  peekLiveSupporterFrame: () => undefined,
  peekLiveSupporterNameFont: () => undefined,
  peekLiveSupporterNameStyle: () => undefined,
  peekLiveSupporterProfileTheme: () => undefined,
}));
vi.mock("../layout/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("../ui/Avatar", () => ({ Avatar: () => null }));
vi.mock("../ui/CountryFlag", () => ({ CountryFlag: () => null }));
vi.mock("./RosterOptInCard", () => ({ RosterOptInCard: () => <div>Opt in</div> }));
vi.mock("./MeScoreRow", () => ({
  MeScoreRow: ({ score, onToggleSelected }: { score: { scoreIdentity?: string }; onToggleSelected?: () => void }) =>
    onToggleSelected ? <button type="button" onClick={onToggleSelected}>{`select ${score.scoreIdentity}`}</button> : null,
}));
vi.mock("./MyStatsInsights", () => ({
  compact: (value: number) => String(value),
  formatDay: (value: string) => value,
  InsightCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  KEY_LABEL: {},
  PlayDietCard: () => null,
  SessionShapeCard: () => null,
  JudgementCard: () => null,
}));
vi.mock("../player/SkillBreakdown", () => ({ SkillBreakdownBody: () => <div>Skill rating</div> }));
vi.mock("../player/DanEvidenceModal", () => ({ DanEvidenceModal: () => null }));
vi.mock("../player/SkillPlaysExplorer", () => ({
  SkillPlaysExplorer: (props: { userId: number; username: string; modes: MyDataSkillMode[]; view: string }) => {
    mocks.explorer(props);
    return <div data-testid="skills-explorer">{props.view}<input aria-label="Explorer selection" defaultValue="" /></div>;
  },
}));

const { MyDataPanel } = await import("./MyDataPanel");

const mode: MyDataSkillMode = { keyCount: 4, analyzedPlays: 60, ratings: { Overall: 30 }, patterns: [] };
const readySkills: MyDataSkillBreakdown = {
  status: "ready", version: 1, computedAt: "2026-09-12T00:00:00Z",
  totalPlays: 60, analyzedPlays: 60, pendingPlays: 0, unsupportedPlays: 0, modes: [mode],
};
const summary: MyDataSummary = {
  userId: 123, username: "player", avatarUrl: null, coverUrl: null, countryCode: "CR",
  pp: null, globalRank: null, countryRank: null, tracked: true, rankedMember: true, trackingStoppedAt: null, selfDeletion: null,
  trackedCountries: ["CR"], totalScores: 0, passedScores: 0, activeDays: 0, sessions: 0,
  firstTrackedDay: null, lastTrackedDay: null, topPlayCount: 0,
  highlights: { topPlay: null, biggestDay: null, longestStreak: 0, longestStreakRange: null, ppGainedTracked: 0 },
  rhythm: { timezone: "UTC", sampleSize: 0, byHour: [], byDay: [], peakHour: null, peakDay: null },
  mods: { sample: 0, noModPct: 0, top: [] }, keyStats: [], goalsOpen: 0, goalsCompleted: 0,
  generatedAt: "2026-09-12T00:00:00Z",
};
const emptyPage = { items: [], total: 0, limit: 50, offset: 0 };
const dashboard = { summary, skills: readySkills, trackedPage: emptyPage, topPlayPage: emptyPage };
const panel = () => <I18nProvider i18n={getI18n("en")}><MyDataPanel /></I18nProvider>;
/** One load's answers: the summary, then the first page of each feed and the skill rating. */
const answer = (value: { summary: MyDataSummary; skills: MyDataSkillBreakdown | null; trackedPage: unknown; topPlayPage: unknown }) => {
  mocks.summary.mockResolvedValue(value.summary);
  mocks.skills.mockResolvedValue(value.skills);
  mocks.feed.mockResolvedValue(value.trackedPage);
  mocks.top.mockResolvedValue(value.topPlayPage);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewer = { id: 123, username: "player", countryCode: "CR", avatarUrl: null };
  mocks.noDans = false;
  answer(dashboard);
  mocks.insights.mockResolvedValue(null);
});
afterEach(cleanup);

it("opens the shared explorer only on selection and preserves it between MSD and Dan", async () => {
  render(panel());
  const msd = await screen.findByRole("button", { name: "Rated plays" });
  expect(mocks.explorer).not.toHaveBeenCalled();
  fireEvent.click(msd);
  expect(mocks.explorer).toHaveBeenLastCalledWith({ userId: 123, username: "player", modes: [mode], view: "msd" });
  expect(screen.queryByRole("textbox", { name: "Search maps" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Explorer selection" }), { target: { value: "keep" } });
  fireEvent.click(screen.getByRole("button", { name: "Dan plays" }));
  expect(mocks.explorer).toHaveBeenLastCalledWith({ userId: 123, username: "player", modes: [mode], view: "dan" });
  expect((screen.getByRole("textbox", { name: "Explorer selection" }) as HTMLInputElement).value).toBe("keep");
  expect(mocks.feed).toHaveBeenCalledTimes(1);
  expect(mocks.top).toHaveBeenCalledTimes(1);
});

it("preserves tracked filters across skills views without refetching the feed", async () => {
  render(panel());
  await screen.findByRole("button", { name: "Rated plays" });
  fireEvent.change(screen.getByRole("textbox", { name: "Search maps" }), { target: { value: "query" } });
  // One call each from the first load, then one per filter or tab change.
  await waitFor(() => expect(mocks.feed).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Rated plays" }));
  fireEvent.click(screen.getByRole("button", { name: "Tracked" }));
  expect((screen.getByRole("textbox", { name: "Search maps" }) as HTMLInputElement).value).toBe("query");
  expect(mocks.feed).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId("skills-explorer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Top plays" }));
  await waitFor(() => expect(mocks.top).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Dan plays" }));
  fireEvent.click(screen.getByRole("button", { name: "Top plays" }));
  expect(mocks.top).toHaveBeenCalledTimes(2);
});

it("paints from the summary alone and asks for insights only once the plays are in", async () => {
  let landFeed: (page: typeof emptyPage) => void = () => {};
  mocks.feed.mockReturnValue(new Promise((resolve) => { landFeed = resolve; }));
  render(panel());
  await screen.findByRole("button", { name: "Tracked" });
  await waitFor(() => expect(mocks.top).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/No tracked plays/)).toBeNull();
  expect(mocks.insights).not.toHaveBeenCalled();
  landFeed(emptyPage);
  expect(await screen.findByText(/No tracked plays/)).toBeTruthy();
  await waitFor(() => expect(mocks.insights).toHaveBeenCalledTimes(1));
});

it("moves to the top plays it already has when there are no tracked plays, without asking again", async () => {
  answer({ ...dashboard, topPlayPage: { items: [], total: 3, limit: 50, offset: 0 } });
  render(panel());
  expect(await screen.findByText(/No top plays recorded yet/)).toBeTruthy();
  await waitFor(() => expect(mocks.insights).toHaveBeenCalledTimes(1));
  expect(mocks.top).toHaveBeenCalledTimes(1);
});

it.each([
  null,
  { ...readySkills, status: "pending" as const },
  { ...readySkills, status: "failed" as const },
  { ...readySkills, modes: [] },
])("does not offer skill play lists without ready qualifying modes: %j", async (skills) => {
  answer({ ...dashboard, skills });
  render(panel());
  await screen.findByRole("button", { name: "Tracked" });
  expect(screen.queryByRole("button", { name: "Rated plays" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Dan plays" })).toBeNull();
  expect(mocks.explorer).not.toHaveBeenCalled();
});

it("hides Dan and returns to the feed when the no-dans preference changes", async () => {
  const { rerender } = render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Dan plays" }));
  mocks.noDans = true;
  rerender(panel());
  expect(screen.queryByRole("button", { name: "Dan plays" })).toBeNull();
  expect(screen.queryByTestId("skills-explorer")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Search maps" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Rated plays" }));
  expect(screen.getByTestId("skills-explorer").textContent).toBe("msd");
});

it("resets the selected skills view when the signed-in viewer changes", async () => {
  const { rerender } = render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Rated plays" }));
  mocks.viewer = { id: 456, username: "another-player", countryCode: "CR", avatarUrl: null };
  answer({ ...dashboard, summary: { ...summary, userId: 456, username: "another-player" } });
  rerender(panel());
  await screen.findByRole("button", { name: "Rated plays" });
  expect(screen.queryByTestId("skills-explorer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Rated plays" }));
  expect(mocks.explorer).toHaveBeenLastCalledWith({ userId: 456, username: "another-player", modes: [mode], view: "msd" });
});

it("keeps the signed-out and untracked entry states unchanged", async () => {
  mocks.viewer = null;
  const { unmount } = render(panel());
  expect(screen.getByText("Log in to see your data")).toBeTruthy();
  expect(mocks.summary).not.toHaveBeenCalled();
  unmount();
  mocks.viewer = { id: 123, username: "player", countryCode: "CR", avatarUrl: null };
  answer({ ...dashboard, summary: { ...summary, tracked: false } });
  render(panel());
  await screen.findByText("Opt in");
  expect(screen.queryByRole("button", { name: "Rated plays" })).toBeNull();
  expect(mocks.explorer).not.toHaveBeenCalled();
});

const trackedPlay = (identity: string, removable = true) => ({
  id: 1, user_id: 123, accuracy: 0.9, beatmap_id: 1, mods: [], score: 0, max_combo: 0, passed: true, rank: "A",
  statistics: {}, pp: null, ended_at: "2026-09-20T00:00:00Z", scoreIdentity: identity, removable,
  beatmap: { id: Number(identity.split(":")[1]) }, beatmapset: { id: 1, title: "Map" },
});

const hold = async (name: string) => {
  const button = screen.getByRole("button", { name });
  fireEvent.pointerDown(button);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  fireEvent.pointerUp(button);
};

it("removes picked plays only after a completed hold", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: false, totalScores: 2 },
    trackedPage: { items: [trackedPlay("official:1"), trackedPlay("official:2")], total: 2, limit: 50, offset: 0 },
  });
  mocks.remove.mockResolvedValue({ ok: true, removed: 1 });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "select official:2" }));
  // The pill's own button is the hold; no sheet opens.
  expect(screen.queryByRole("dialog")).toBeNull();
  const button = screen.getByRole("button", { name: "Hold to delete" });
  fireEvent.pointerDown(button);
  fireEvent.pointerUp(button);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  expect(mocks.remove).not.toHaveBeenCalled();
  await hold("Hold to delete");
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ data: { scoreIdentities: ["official:2"] } }));
  await waitFor(() => expect(mocks.summary).toHaveBeenCalledTimes(2));
});

it("stops tracking and removes the recorded plays when the player picks that before holding", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: false, totalScores: 2 },
    trackedPage: { items: [trackedPlay("official:1"), trackedPlay("official:2")], total: 2, limit: 50, offset: 0 },
  });
  mocks.stopTracking.mockResolvedValue({ ok: true, status: "removed", country: "CR" });
  mocks.remove.mockResolvedValue({ ok: true, removed: 2 });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Stop tracking or delete" }));
  fireEvent.click(screen.getByRole("radio", { name: "Remove my 2 plays" }));
  await hold("Hold to stop tracking");
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ data: { all: true } }));
  expect(mocks.stopTracking).toHaveBeenCalledTimes(1);
});

it("keeps the recorded plays by default when a player stops tracking", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: false, totalScores: 2 },
    trackedPage: { items: [trackedPlay("official:1")], total: 1, limit: 50, offset: 0 },
  });
  mocks.stopTracking.mockResolvedValue({ ok: true, status: "removed", country: "CR" });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Stop tracking or delete" }));
  await hold("Hold to stop tracking");
  await waitFor(() => expect(mocks.summary).toHaveBeenCalledTimes(2));
  expect(mocks.stopTracking).toHaveBeenCalledTimes(1);
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("lets a top-100 player pick plays to remove and stop tracking", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: true, totalScores: 1 },
    trackedPage: { items: [trackedPlay("official:1"), trackedPlay("official:2", false)], total: 2, limit: 50, offset: 0 },
  });
  render(panel());
  await screen.findByRole("button", { name: "Rated plays" });
  expect(screen.getByRole("button", { name: "select official:1" })).toBeTruthy();
  // Ranked plays have no remove button; only "Remove all" reaches them.
  expect(screen.queryByRole("button", { name: "select official:2" })).toBeNull();
  expect(screen.getByRole("button", { name: "Remove all" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Stop tracking or delete" })).toBeTruthy();
});

it("deletes the profile only after the player picks it and holds", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: false, totalScores: 1 },
    trackedPage: { items: [trackedPlay("official:1")], total: 1, limit: 50, offset: 0 },
  });
  mocks.requestDeletion.mockResolvedValue({ ok: true, status: { scope: "profile", requestedAt: "", finalizeAfter: "2026-11-18T00:00:00Z", finalized: false, profileDeleted: false, cancellable: true } });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Stop tracking or delete" }));
  fireEvent.click(screen.getByRole("radio", { name: "Delete profile" }));
  await hold("Hold to delete my profile");
  await waitFor(() => expect(mocks.requestDeletion).toHaveBeenCalledWith({ data: { scope: "profile" } }));
  expect(mocks.stopTracking).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it("shows a pending deletion with a way to keep the profile", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, tracked: false, selfDeletion: { scope: "profile", requestedAt: "", finalizeAfter: "2099-11-18T00:00:00Z", finalized: false, profileDeleted: false, cancellable: true } },
  });
  mocks.cancelDeletion.mockResolvedValue({ ok: true, status: null });
  render(panel());
  expect(await screen.findByText("Your profile is hidden and gets deleted on November 18, 2099.")).toBeTruthy();
  expect(screen.queryByText("Opt in")).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete my data" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Keep my profile" }));
  await waitFor(() => expect(mocks.cancelDeletion).toHaveBeenCalledTimes(1));
});

it("deletes everything only after the player picks it and holds", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, rankedMember: false, totalScores: 1 },
    trackedPage: { items: [trackedPlay("official:1")], total: 1, limit: 50, offset: 0 },
  });
  mocks.requestDeletion.mockResolvedValue({ ok: true, status: { scope: "account", requestedAt: "", finalizeAfter: "2099-11-18T00:00:00Z", finalized: false, profileDeleted: false, cancellable: true } });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Stop tracking or delete" }));
  fireEvent.click(screen.getByRole("radio", { name: "Delete everything" }));
  await hold("Hold to delete everything");
  await waitFor(() => expect(mocks.requestDeletion).toHaveBeenCalledWith({ data: { scope: "account" } }));
});

it("offers the rest after a finished profile deletion", async () => {
  answer({
    ...dashboard,
    summary: { ...summary, tracked: false, selfDeletion: { scope: "profile", requestedAt: "", finalizeAfter: "2026-01-01T00:00:00Z", finalized: true, profileDeleted: true, cancellable: false } },
  });
  render(panel());
  expect(await screen.findByText("Your profile was deleted.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
  expect(screen.queryByRole("radio", { name: "Stop tracking" })).toBeNull();
  expect(screen.getByRole("button", { name: "Hold to delete everything" })).toBeTruthy();
});
