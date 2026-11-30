import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ catalog: vi.fn(), page: vi.fn(), row: vi.fn(), describe: vi.fn(), read: vi.fn() }));
vi.mock("./uploaded-replay-community-server", () => ({ listCatalogUploadsBy: mocks.catalog }));
vi.mock("./uploaded-replay-describe", () => ({ readUploadedReplayDescription: mocks.describe }));
vi.mock("./uploaded-replay-index", () => ({ fetchUploadedReplayIndexPage: mocks.page, fetchUploadedReplayIndexRow: mocks.row }));
vi.mock("./uploaded-replay-store", () => ({ readUploadedReplay: mocks.read }));

import { findDuplicateUpload, withUploadLock } from "./uploaded-replay-duplicate-server";
import type { UploadedReplayParseResult } from "./replay-upload";

const file = Buffer.from("replay bytes");
const parsed = { replay: { header: {
  beatmapHash: "a".repeat(32), playerName: "Player", totalScore: 900, maxCombo: 50,
  countGeki: 6, count300: 5, countKatu: 4, count100: 3, count50: 2, countMiss: 1,
} } } as unknown as UploadedReplayParseResult;
const description = (id: string, extra = {}) => ({
  id, uploadedAt: 1, beatmapHash: "a".repeat(32), playerName: "Player", totalScore: 900, maxCombo: 50,
  judgements: { max: 6, count300: 5, count200: 4, count100: 3, count50: 2, miss: 1 }, ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.catalog.mockResolvedValue([]);
  mocks.page.mockResolvedValue({ uploads: [] });
  mocks.row.mockResolvedValue({ ownerUserId: 7 });
  mocks.read.mockImplementation(async (id: string) => ({ id, buffer: file, storage: "r2" }));
});

describe("findDuplicateUpload", () => {
  it("returns the uploader's oldest copy of the same file", async () => {
    mocks.catalog.mockResolvedValue([description("newer", { uploadedAt: 9 }), description("older", { uploadedAt: 2 })]);
    expect((await findDuplicateUpload(7, file, parsed))?.id).toBe("older");
  });

  it("finds an upload the catalog has not listed yet", async () => {
    mocks.page.mockResolvedValue({ uploads: [{ id: "fresh" }] });
    mocks.describe.mockResolvedValue(description("fresh"));
    expect((await findDuplicateUpload(7, file, parsed))?.id).toBe("fresh");
    expect(mocks.page).toHaveBeenCalledWith(expect.objectContaining({ viewerUserId: 7, asAdmin: false, allOwners: false }));
  });

  it("does not accept the same play from a different file, or read files for other plays", async () => {
    mocks.catalog.mockResolvedValue([description("same-play"), description("other", { totalScore: 1 })]);
    mocks.read.mockResolvedValue({ id: "same-play", buffer: Buffer.from("other bytes"), storage: "r2" });
    expect(await findDuplicateUpload(7, file, parsed)).toBeNull();
    expect(mocks.read.mock.calls).toEqual([["same-play"]]);
  });

  it("never hands back a deleted upload or one that is not theirs", async () => {
    mocks.catalog.mockResolvedValue([description("x")]);
    mocks.row.mockResolvedValue(null);
    expect(await findDuplicateUpload(7, file, parsed)).toBeNull();
    mocks.row.mockResolvedValue({ ownerUserId: 8 });
    expect(await findDuplicateUpload(7, file, parsed)).toBeNull();
  });

  it("stores the file anyway when the lookup fails or hangs", async () => {
    mocks.catalog.mockRejectedValue(new Error("down"));
    expect(await findDuplicateUpload(7, file, parsed)).toBeNull();
    vi.useFakeTimers();
    mocks.catalog.mockReturnValue(new Promise(() => {}));
    const result = findDuplicateUpload(7, file, parsed);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toBeNull();
    vi.useRealTimers();
  });
});

describe("withUploadLock", () => {
  it("runs the same key one at a time, and goes on after a failure", async () => {
    const order: string[] = [];
    const slow = withUploadLock("k", async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push("first");
      throw new Error("failed");
    }).catch(() => {});
    const other = withUploadLock("other", async () => { order.push("other"); });
    const second = withUploadLock("k", async () => { order.push("second"); });
    await Promise.all([slow, other, second]);
    expect(order).toEqual(["other", "first", "second"]);
  });
});
