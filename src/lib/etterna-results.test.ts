import { describe, expect, it } from "vitest";
import {
  etternaAccuracyStats,
  etternaCalculatedStats,
  etternaClearType,
  etternaComboRuns,
  etternaGrade,
  etternaLifeRecord,
  etternaModifierString,
  etternaPercentString,
  etternaRateString,
  etternaScoreDate,
} from "./etterna-results";

describe("Etterna results", () => {
  it("grades without mid grades", () => {
    expect(etternaGrade(97.71).grade).toBe("AA");
    expect(etternaGrade(99.7).grade).toBe("AAA");
    expect(etternaGrade(99.955).grade).toBe("AAAA");
    expect(etternaGrade(92.99).grade).toBe("A");
    expect(etternaGrade(10).grade).toBe("D");
  });

  it("names the clear type from the counts", () => {
    expect(etternaClearType([1271, 186, 11, 1, 1, 4]).label).toBe("SDCB");
    expect(etternaClearType([100, 0, 0, 0, 0, 0]).label).toBe("MFC");
    expect(etternaClearType([100, 1, 0, 0, 0, 0]).label).toBe("WF");
    expect(etternaClearType([100, 20, 1, 0, 0, 0]).label).toBe("BF");
    expect(etternaClearType([100, 20, 0, 0, 0, 1]).label).toBe("MF");
    expect(etternaClearType([100, 20, 0, 0, 0, 12]).label).toBe("Clear");
    expect(etternaClearType([100, 20, 0, 0, 0, 0], true).label).toBe("Failed");
    expect(etternaGrade(97.71, true).grade).toBe("F");
  });

  it("writes the rate and the percent as the theme does", () => {
    expect(etternaRateString(1.25)).toBe("1.25x");
    expect(etternaRateString(1)).toBe("1x");
    expect(etternaRateString(1.1)).toBe("1.1x");
    expect(etternaPercentString(97.719, 2)).toBe("97.71");
    expect(etternaPercentString(5.5, 2)).toBe("05.50");
    expect(etternaPercentString(99.12345, 4)).toBe("99.1234");
    expect(etternaScoreDate(new Date(2026, 11, 2))).toBe("December 2nd, 2026");
    expect(etternaScoreDate(new Date(2026, 0, 11))).toBe("January 11th, 2026");
  });

  it("counts RA, MA, PA and the longest runs at J4", () => {
    // ridic, marv, perf, great, ridic
    const stats = etternaAccuracyStats([5, -15, 30, -60, 2], 1);
    expect(stats.ra).toBe(2);
    expect(stats.ma).toBe(3);
    expect(stats.pa).toBe(1);
    expect(stats.longestMfc).toBe(2);
    expect(stats.longestSecond).toBe(3);
    expect(stats.secondIsRfc).toBe(false);
    expect(etternaAccuracyStats([1, 2], 1)).toMatchObject({ ra: null, ma: null, longestMfc: 2, secondIsRfc: true, longestSecond: 2 });
  });

  it("leaves misses out of the mean and counts combo breaks by hand", () => {
    const stats = etternaCalculatedStats([
      { column: 0, offsetMs: 10 },
      { column: 1, offsetMs: -20 },
      { column: 2, offsetMs: null },
      { column: 3, offsetMs: 120 },
    ], 4, 1);
    expect(stats.mean).toBeCloseTo(110 / 3, 6);
    expect(stats.largest).toBe(120);
    expect(stats.leftCbs).toBe(0);
    expect(stats.rightCbs).toBe(2);
    expect(stats.middleCbs).toBeNull();
  });

  it("builds the life record and the combo runs", () => {
    const timeline = [
      { time: 1, kind: "tap" as const, judgment: 1 },
      { time: 2, kind: "tap" as const, judgment: 3 },
      { time: 3, kind: "mine" as const },
      { time: 4, kind: "tap" as const, judgment: 4 },
      { time: 5, kind: "tap" as const, judgment: 2 },
    ];
    expect(etternaComboRuns(timeline)).toEqual([{ start: 1, end: 2, combo: 2 }, { start: 5, end: 5, combo: 1 }]);
    const life = etternaLifeRecord(timeline);
    expect(life[0].life).toBe(0.5);
    expect(life[3].life).toBeCloseTo(0.5 + 0.008 + 0.004 - 0.16, 6);
  });

  it("renames modifiers as the theme does", () => {
    expect(etternaModifierString(" C794, -56% Mini,Reverse, Overhead, NoMines, SuperShuffle, Hashi, 1.25xMusic ")).toBe(
      "C794, -56% Mini, Reverse, Overhead, No Mines, Cement Mixer, Hashi, 1.25xMusic",
    );
  });
});
