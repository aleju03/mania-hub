/*
 * The numbers on Etterna's results screen (the Rebirth theme it ships with,
 * MIT), worked out from an Etterna play's judged taps. Sources:
 * Themes/Rebirth/BGAnimations/ScreenEvaluation decorations/mainDisplay.lua,
 * Themes/_fallback/Scripts/10 WifeSundries.lua, Grade.cpp, LifeMeterBar.
 */

/** An Etterna play's tallies so far, for its results screen. */
export interface ReplayEtternaStats {
  judge: number;
  /** Wife3 at the played judge, Etterna's percentage. */
  wife: number;
  /** Wife3 re-scored at J4. */
  wifeJ4: number;
  /** W1 to W5, then misses. */
  counts: [number, number, number, number, number, number];
  holds: { total: number; held: number };
  /** `reached`: mines at or before the play's end (all of them unless it failed). */
  mines: { total: number; hit: number; reached?: number };
  maxCombo: number;
  /** Each judged tap's offset in real milliseconds (null for a miss), with its chart time and column. */
  offsets: Array<{ time: number; column: number; offsetMs: number | null }>;
  /** Everything that moved the life bar or the combo, in order, chart time: taps by judgement (6 a miss), dropped holds, mine hits. */
  timeline: Array<{ time: number; kind: "tap"; judgment: number } | { time: number; kind: "drop" | "mine" }>;
  /** The chart times of the mines hit, with their columns. */
  minesHitAt: Array<{ time: number; column: number }>;
  /** The chart's last note end, chart time. */
  chartEnd: number;
  rate: number;
  keyCount: number;
}

/** J4's windows in ms, W1 to W5; the miss window is 180 at every judge. */
const BASE_WINDOWS = [22.5, 45, 90, 135, 180];
const JUDGE_SCALES = [1.5, 1.33, 1.16, 1, 0.84, 0.66, 0.5, 0.33, 0.2];

export function etternaJudgeScaleOf(judge: number): number {
  return JUDGE_SCALES[Math.min(9, Math.max(1, Math.round(judge))) - 1];
}

/** Etterna's colors (Rebirth's color_config defaults). */
export const ETTERNA_JUDGMENT_COLORS = ["#99ccff", "#f2cb30", "#14cc8f", "#1ab2ff", "#ff1ab3", "#cc2929"] as const;
export const ETTERNA_JUDGMENT_NAMES = ["Marvelous", "Perfect", "Great", "Good", "Bad", "Miss"] as const;

/** Grades without mid grades (Etterna's default), Grade.cpp's GetGradeFromPercent. */
const GRADES: Array<[number, string, string]> = [
  [0.999935, "AAAAA", "#ffffff"],
  [0.99955, "AAAA", "#66ccff"],
  [0.997, "AAA", "#eebb00"],
  [0.93, "AA", "#66cc66"],
  [0.8, "A", "#da5757"],
  [0.7, "B", "#5b78bb"],
  [0.6, "C", "#c97bff"],
];

/** An MSD as Etterna reads it back from its song cache, which keeps the first
 * five characters of std::to_string (NotesWriterSSC::MSDsAtRateToString). */
export function etternaCachedMsd(value: number): number {
  return Number(value.toFixed(6).slice(0, 5));
}

/**
 * The MSD Etterna shows at a rate (Steps::GetMSD over its cached table): whole
 * tenths read the cache, rates between two tenths interpolate the two cached
 * values in float math. `msdAt` rates the chart at a whole tenth; a rate
 * outside 0.7x..2.0x is rated directly.
 */
export async function etternaMsdAtRate(rate: number, msdAt: (rate: number) => Promise<number>): Promise<number> {
  const f = Math.fround;
  const r = f(rate);
  if (r > 2 || r < f(0.7)) return etternaCachedMsd(await msdAt(rate));
  const r10 = f(r * 10);
  const step = Math.trunc(r10);
  const prop = f(r10 % 1);
  const low = etternaCachedMsd(await msdAt(step / 10));
  if (prop === 0) return low;
  const high = etternaCachedMsd(await msdAt((step + 1) / 10));
  return f(f(prop * f(high - low)) + low);
}

/** The chart flipped left to right, as Etterna's Mirror modifier plays it. */
export function mirrorManiaOsuText(text: string, keyCount: number): string {
  let inHitObjects = false;
  return text.split("\n").map((line) => {
    if (line.startsWith("[")) inHitObjects = line.trim() === "[HitObjects]";
    if (!inHitObjects || !line.includes(",")) return line;
    const fields = line.split(",");
    const column = Math.min(keyCount - 1, Math.max(0, Math.floor(Number(fields[0]) * keyCount / 512)));
    fields[0] = String(Math.floor((keyCount - 1 - column + 0.5) * 512 / keyCount));
    return fields.join(",");
  }).join("\n");
}

/** Whether Etterna's modifier string has Mirror on. */
export function etternaHasMirror(modifiers: string | null | undefined): boolean {
  return (modifiers ?? "").split(",").some((part) => part.trim().toLowerCase() === "mirror");
}

export function etternaGrade(percent: number, failed = false): { grade: string; color: string } {
  // A failed play is an F whatever its Wife3.
  if (failed) return { grade: "F", color: "#cdcdcd" };
  const fraction = percent / 100;
  for (const [min, grade, color] of GRADES) if (fraction >= min - 1e-9) return { grade, color };
  return { grade: "D", color: "#8c6239" };
}

const CLEAR_TYPE_COLORS: Record<string, string> = {
  MFC: "#66ccff", WF: "#dddddd", SDP: "#cc8800", PFC: "#eeaa00", BF: "#999999", SDG: "#448844",
  FC: "#66cc66", MF: "#cc6666", SDCB: "#33bbff", Clear: "#33aaff", Failed: "#e61e25",
};

/** The clear type Etterna gives the counts (W1 to W5, then misses). */
export function etternaClearType(counts: readonly number[], failed = false): { label: string; color: string } {
  if (failed) return { label: "Failed", color: CLEAR_TYPE_COLORS.Failed };
  const [, perfects, greats, goods, bads, misses] = counts;
  const breaks = goods + bads + misses;
  let label: string;
  if (breaks === 0) {
    if (greats === 0) label = perfects === 0 ? "MFC" : perfects === 1 ? "WF" : perfects < 10 ? "SDP" : "PFC";
    else label = greats === 1 ? "BF" : greats < 10 ? "SDG" : "FC";
  } else {
    label = breaks === 1 ? "MF" : breaks < 10 ? "SDCB" : "Clear";
  }
  return { label, color: CLEAR_TYPE_COLORS[label] };
}

/** The dot color the offset plot gives an offset, by the windows at `scale`. */
export function etternaOffsetColor(offsetMs: number | null, scale: number): string {
  if (offsetMs == null) return ETTERNA_JUDGMENT_COLORS[5];
  const off = Math.abs(offsetMs);
  for (let i = 0; i < 4; i++) if (off <= BASE_WINDOWS[i] * scale) return ETTERNA_JUDGMENT_COLORS[i];
  return off <= Math.max(BASE_WINDOWS[4] * scale, 180) ? ETTERNA_JUDGMENT_COLORS[4] : ETTERNA_JUDGMENT_COLORS[5];
}

/** Where the offset plot draws its window lines: W2 to W5's lower edges. */
export function etternaPlotLines(scale: number): Array<{ ms: number; color: string }> {
  return [1, 2, 3, 4].map((i) => ({ ms: BASE_WINDOWS[i - 1] * scale, color: ETTERNA_JUDGMENT_COLORS[i] }));
}

export interface EtternaAccuracyStats {
  /** Ridiculous (half a Marvelous) to the other Marvelouses; null is Etterna's INF. */
  ra: number | null;
  ma: number | null;
  pa: number | null;
  longestMfc: number;
  /** Longest PFC, or longest RFC when the whole play is Marvelous. */
  longestSecond: number;
  secondIsRfc: boolean;
}

/** accuracyStats(): RA, MA, PA and the longest runs, from the offsets in play order. */
export function etternaAccuracyStats(offsets: ReadonlyArray<number | null>, scale: number): EtternaAccuracyStats {
  const marv = BASE_WINDOWS[0] * scale;
  const ridic = marv / 2;
  const perf = BASE_WINDOWS[1] * scale;
  const great = BASE_WINDOWS[2] * scale;
  let ridics = 0;
  let marvsAlone = 0;
  let marvs = 0;
  let perfs = 0;
  let greats = 0;
  let rfc = 0;
  let mfc = 0;
  let pfc = 0;
  let longestRfc = 0;
  let longestMfc = 0;
  let longestPfc = 0;
  for (const offset of offsets) {
    const off = offset == null ? 1000 : Math.abs(offset);
    if (off <= ridic) {
      rfc++; mfc++; pfc++; ridics++; marvs++;
    } else if (off <= marv) {
      rfc = 0; mfc++; pfc++; marvs++; marvsAlone++;
    } else if (off <= perf) {
      rfc = 0; mfc = 0; pfc++; perfs++;
    } else if (off <= great) {
      rfc = 0; mfc = 0; pfc = 0; greats++;
    } else {
      mfc = 0; pfc = 0;
    }
    longestMfc = Math.max(longestMfc, mfc);
    longestPfc = Math.max(longestPfc, pfc);
    longestRfc = Math.max(longestRfc, rfc);
  }
  const allMarv = offsets.length > 0 && longestMfc === offsets.length;
  return {
    ra: marvsAlone > 0 ? ridics / marvsAlone : null,
    ma: perfs > 0 ? marvs / perfs : null,
    pa: greats > 0 ? perfs / greats : null,
    longestMfc,
    longestSecond: allMarv ? longestRfc : longestPfc,
    secondIsRfc: allMarv,
  };
}

export interface EtternaCalculatedStats {
  mean: number;
  sd: number;
  largest: number;
  leftCbs: number;
  middleCbs: number | null;
  rightCbs: number;
}

/** calculatedStats(): mean, SD and largest offset (misses left out), and the combo breaks by hand. */
export function etternaCalculatedStats(
  taps: ReadonlyArray<{ column: number; offsetMs: number | null }>,
  keyCount: number,
  scale: number,
): EtternaCalculatedStats {
  const middle = (keyCount - 1) / 2;
  const cbThreshold = 90 * scale;
  let left = 0;
  let mid = 0;
  let right = 0;
  let sum = 0;
  let count = 0;
  let largest = 0;
  for (const tap of taps) {
    const o = tap.offsetMs == null || Math.abs(tap.offsetMs) >= 180 ? 1000 : tap.offsetMs;
    if (Math.abs(o) > cbThreshold) {
      if (tap.column < middle) left++;
      else if (tap.column > middle) right++;
      else mid++;
    }
    if (o === 1000) continue;
    sum += o;
    count++;
    if (Math.abs(o) > Math.abs(largest)) largest = o;
  }
  const mean = count > 0 ? sum / count : 0;
  let sq = 0;
  for (const tap of taps) {
    const o = tap.offsetMs;
    if (o == null || Math.abs(o) >= 180) continue;
    sq += (o - mean) ** 2;
  }
  return {
    mean,
    sd: count > 1 ? Math.sqrt(sq / (count - 1)) : 0,
    largest,
    leftCbs: left,
    middleCbs: keyCount % 2 === 1 ? mid : null,
    rightCbs: right,
  };
}

/** LifeMeterBar's defaults (_fallback metrics): life after each event, starting at half. */
const LIFE_CHANGE = [0.008, 0.008, 0.004, 0, -0.04, -0.08];
const LIFE_MINE = -0.16;
const LIFE_LET_GO = -0.08;

export type EtternaTimelineEvent = { time: number; kind: "tap"; judgment: number } | { time: number; kind: "drop" | "mine" };

export function etternaLifeRecord(timeline: readonly EtternaTimelineEvent[]): Array<{ time: number; life: number }> {
  let life = 0.5;
  const out = [{ time: 0, life }];
  for (const event of timeline) {
    const delta = event.kind === "tap" ? LIFE_CHANGE[event.judgment - 1] ?? 0 : event.kind === "mine" ? LIFE_MINE : LIFE_LET_GO;
    life = Math.min(1, Math.max(0, life + delta));
    out.push({ time: event.time, life });
  }
  return out;
}

/** The combo runs ComboGraph draws: a Great or better keeps one going, anything else ends it. Mines leave it alone. */
export function etternaComboRuns(timeline: readonly EtternaTimelineEvent[]): Array<{ start: number; end: number; combo: number }> {
  const runs: Array<{ start: number; end: number; combo: number }> = [];
  let current: { start: number; end: number; combo: number } | null = null;
  for (const event of timeline) {
    if (event.kind === "mine") continue;
    if (event.kind === "tap" && event.judgment <= 3) {
      if (!current) current = { start: event.time, end: event.time, combo: 0 };
      current.combo++;
      current.end = event.time;
    } else if (current) {
      runs.push(current);
      current = null;
    }
  }
  if (current) runs.push(current);
  return runs;
}

/** getRateString: two decimals, trailing zeros (and a bare point) dropped. */
export function etternaRateString(rate: number): string {
  return `${rate.toFixed(2).replace(/\.?0+$/, "")}x`;
}

/** Etterna's short difficulty names and colors, by the difficulty the converted chart is named after. */
export function etternaDifficulty(version: string): { short: string; color: string } {
  const key = version.trim().toLowerCase();
  if (key === "beginner" || key === "novice") return { short: "BG", color: "#66ccff" };
  if (key === "easy") return { short: "EZ", color: "#099948" };
  if (key === "medium" || key === "normal") return { short: "NM", color: "#ddaa00" };
  if (key === "hard") return { short: "HD", color: "#ff6666" };
  if (key === "challenge" || key === "insane" || key === "expert") return { short: "IN", color: "#c97bff" };
  return { short: "ED", color: "#666666" };
}

/** colorByMSD: HSV(max(95 - x / 40 * 150, -50), 0.9, 0.9). */
export function etternaMsdColor(msd: number | null): string {
  const hue = msd == null ? 0 : Math.max(95 - (msd / 40) * 150, -50);
  return hsvToHex(hue, 0.9, 0.9);
}

function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Etterna's wife display rounds down: notShit.floor(value, decimals). */
export function floorTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.floor(value * factor + 1e-9) / factor;
}

/** "%05.2f": zero padded to five characters. */
export function etternaPercentString(value: number, decimals: number): string {
  const fixed = floorTo(value, decimals).toFixed(decimals);
  const negative = fixed.startsWith("-");
  const body = negative ? fixed.slice(1) : fixed;
  const width = 3 + decimals - (negative ? 1 : 0);
  return `${negative ? "-" : ""}${body.padStart(width, "0")}`;
}

/** "December 2nd, 2026", as the score list writes a date. */
export function etternaScoreDate(date: Date): string {
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const day = date.getDate();
  const suffix = day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th";
  return `${months[date.getMonth()]} ${day}${suffix}, ${date.getFullYear()}`;
}

/**
 * The theme's [OptionNames] entries that rename a modifier (Rebirth's en.ini
 * over _fallback's); a modifier without one is shown as written.
 */
const OPTION_NAMES: Record<string, string> = {
  "Add": "Additive",
  "AllDifficulties": "All Difficulties",
  "AllGroups": "All Groups",
  "Arbitrary Remap Columns": "Arbitrarily Remap",
  "AutosyncMachine": "AutosyncGlobal",
  "BorderlessWindow": "Borderless Window",
  "Connect": "Connect...",
  "CoverDistort": "Cover Distort",
  "CoverPreserve": "Cover Preserve",
  "DifficultCourses": "Difficult",
  "Don'tSave": "Don't Save",
  "EffectPitch": "Pitch",
  "EffectSpeed": "Speed",
  "Event": "Event Mode",
  "ExclusiveFullscreen": "Exclusive",
  "FailImmediateContinue": "ImmediateContinue",
  "FastNoteRendering": "Fast Note Rendering",
  "FitInside": "Fit Inside",
  "FitInsideAvoidLetter": "Avoid Letter",
  "FitInsideAvoidPillar": "Avoid Pillar",
  "Five Key Menu": "Five Key",
  "HIDE": "Hide",
  "HRanShuffle": "H-Ran Shuffle",
  "HoldReleases": "Hold Releases",
  "HoldsToRolls": "Holds To Rolls",
  "ImmediateContinue": "Delayed",
  "LifeTime": "Survival",
  "NPSDisplay": "NPS Display",
  "NPSGraph": "NPS Graph",
  "NewEdit": "-New Edit-",
  "NextEffect": "Effect Options",
  "NextGameplay": "Gameplay",
  "NextMain": "Main Options",
  "NextRow": "&nextrow;",
  "NextTheme": "Theme Options",
  "NoAttacks": "No Attacks",
  "NoFakes": "No Fakes",
  "NoHands": "No Hands",
  "NoHolds": "No Holds",
  "NoJumps": "No Jumps",
  "NoLifts": "No Lifts",
  "NoMines": "No Mines",
  "NoQuads": "No Quads",
  "NoRecover": "No Recover",
  "NoRolls": "No Rolls",
  "NoStretch": "No Stretch",
  "PercentageScoring": "Percentage Scoring",
  "PersonalBest": "Personal Best",
  "PersonalBestReplay": "PB (Replay)",
  "RandomAttacks": "Random Attacks",
  "RandomBG": "Random Backgrounds",
  "RegularCourses": "Regular",
  "RemoveCombinations": "Remove",
  "RemoveFeatures": "Remove",
  "ReverseDownscroll": "Reverse (Downscroll)",
  "Romanization": "Transliterate",
  "SHOW": "Show",
  "SN2": "Supernova 2",
  "SetPercent": "Set Percent",
  "SoftShuffle": "Soft Shuffle",
  "SongAttacks": "Step Attacks",
  "StaticBG": "Static Background",
  "StepAttacks": "Step Attacks",
  "Subtract": "Subtractive",
  "SuddenDeath": "Sudden Death",
  "SuperShuffle": "Cement Mixer",
  "Sync Machine": "Sync Global",
  "Three Key Menu": "Three Key",
};

/** getModifierTranslations: each comma-separated modifier trimmed and renamed by the theme, joined with ", ". */
export function etternaModifierString(raw: string): string {
  return raw
    .split(",")
    .map((mod) => mod.trim())
    .filter((mod) => mod.length > 0)
    .map((mod) => (Object.prototype.hasOwnProperty.call(OPTION_NAMES, mod) ? OPTION_NAMES[mod] : mod))
    .join(", ");
}
