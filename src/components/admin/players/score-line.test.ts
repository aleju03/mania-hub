import { describe, expect, it } from "vitest";

import { accuracyFromCounts, parseScoreLine } from "./score-line";

describe("parseScoreLine", () => {
  it("fills every field", () => {
    expect(parseScoreLine("2026-12-10, 96.22%, 1500, 800, 120, 30, 5, 12, 640x, 812345")).toEqual({
      date: "2026-12-10",
      accuracy: "96.22",
      judgements: { count_geki: "1500", count_300: "800", count_katu: "120", count_100: "30", count_50: "5", count_miss: "12" },
      combo: "640",
      score: "812345",
    });
  });

  it("leaves empty fields out", () => {
    expect(parseScoreLine(",97.17,,,,,,0,,")).toEqual({ accuracy: "97.17", judgements: { count_miss: "0" } });
  });

  it("rejects a wrong count or bad values", () => {
    expect(parseScoreLine("2026-12-10, 96.22")).toMatch(/Expected 10 values/);
    expect(parseScoreLine("10/12/2026,96,1,1,1,1,1,1,1,1")).toMatch(/not a date/);
    expect(parseScoreLine("2026-12-10,101,1,1,1,1,1,1,1,1")).toMatch(/not an accuracy/);
    expect(parseScoreLine("2026-12-10,96,1.5,1,1,1,1,1,1,1")).toMatch(/whole number \(MAX\)/);
  });
});

describe("accuracyFromCounts", () => {
  const judgements = { count_geki: "5006", count_300: "1180", count_katu: "444", count_100: "63", count_50: "15", count_miss: "73" };

  it("gives what each client's results screen shows", () => {
    expect(accuracyFromCounts(judgements, "stable")?.toFixed(2)).toBe("95.94");
    expect(accuracyFromCounts(judgements, "v2")?.toFixed(2)).toBe("95.57");
  });

  it("waits for every count", () => {
    expect(accuracyFromCounts({ ...judgements, count_miss: "" }, "stable")).toBeNull();
  });
});
