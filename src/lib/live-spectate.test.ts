import { describe, expect, it } from "vitest";

import { extendTimeline, liveClockBarrier, liveClockPosition, type LiveClockSegment } from "./live-spectate";

/** A map running from 0 at t=0, one reading every half second, each arriving `late(t)` ms after it was taken. */
function play(until: number, late: (t: number) => number, rate = 1) {
  const timeline: LiveClockSegment[] = [];
  let dataTime = 0;
  for (let t = 0; t <= until; t += 500) {
    dataTime = t * rate;
    extendTimeline(timeline, { time: dataTime, at: t + late(t), stopped: false, paused: false }, rate);
  }
  return { timeline, dataTime };
}

/** Where the line puts the map every 50 ms of a stretch. */
function lines(clock: { timeline: LiveClockSegment[]; dataTime: number }, from: number, to: number, rate = 1): number[] {
  const out: number[] = [];
  for (let t = from; t <= to; t += 50) out.push(liveClockPosition(clock, t, rate)!.line);
  return out;
}

describe("live clock", () => {
  it("never steps back when batches come late, however many in a row", () => {
    const late = (t: number) => (t === 10_000 ? 2300 : t === 10_500 ? 1800 : t === 12_500 ? 1700 : t === 14_000 ? 9000 : 40);
    const clock = play(30_000, late);
    const at = lines(clock, 1_000, 30_000);
    for (let i = 1; i < at.length; i += 1) expect(at[i]).toBeGreaterThanOrEqual(at[i - 1] - 60);
    expect(Math.abs(liveClockPosition(clock, 29_000, 1)!.line - 29_000)).toBeLessThan(150);
  });

  it("holds at the end of the data while a batch is late, and knows it is not a stop", () => {
    const clock = play(5_000, () => 40);
    expect(liveClockPosition(clock, 9_000, 1)).toMatchObject({ time: 5_150, held: true });
    expect(liveClockBarrier(clock, 4_000, 1)).toEqual({ time: 5_150, stop: false });
  });

  it("counts a late reading's data although it does not move the line", () => {
    const clock = play(5_000, () => 40);
    const before = clock.timeline.length;
    extendTimeline(clock.timeline, { time: 5_500, at: 7_800, stopped: false, paused: false }, 1);
    clock.dataTime = 5_500;
    expect(clock.timeline).toHaveLength(before);
    expect(liveClockBarrier(clock, 5_000, 1)?.time).toBe(5_650);
  });

  it("moves the line back when every reading stays late", () => {
    const clock = play(30_000, (t) => (t < 10_000 ? 40 : 1_500));
    expect(Math.abs(liveClockPosition(clock, 31_500, 1)!.line - 30_000)).toBeLessThan(150);
  });

  it("stops where a pause stopped, also when it is reported late", () => {
    const clock = play(5_000, () => 40);
    extendTimeline(clock.timeline, { time: 5_400, at: 7_000, stopped: true, paused: true }, 1);
    expect(liveClockBarrier(clock, 5_000, 1)).toEqual({ time: 5_400, stop: true });
    expect(liveClockPosition(clock, 6_000, 1)).toMatchObject({ time: 5_400, segment: { moving: false, paused: true } });
  });

  it("marks the map really going back", () => {
    const clock = play(5_000, () => 40);
    extendTimeline(clock.timeline, { time: 500, at: 5_540, stopped: false, paused: false, wentBack: true }, 1);
    expect(liveClockPosition(clock, 5_600, 1)!.segment.run).toBe(1);
    expect(liveClockPosition(clock, 5_000, 1)!.segment.run ?? 0).toBe(0);
  });

  it("lets a passed play run on past its last reading", () => {
    const clock = { ...play(5_000, () => 40), ended: true };
    expect(liveClockBarrier(clock, 4_000, 1)).toBeNull();
    expect(liveClockPosition(clock, 8_000, 1)!.time).toBeGreaterThan(7_500);
  });

  it("keeps the same timing at another rate", () => {
    const clock = play(20_000, (t) => (t === 8_000 ? 2_000 : 40), 1.5);
    expect(Math.abs(liveClockPosition(clock, 19_000, 1.5)!.line - 28_500)).toBeLessThan(200);
  });
});
