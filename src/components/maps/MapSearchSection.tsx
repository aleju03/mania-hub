import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";
import { motion } from "framer-motion";
import {
  fetchLiveMapSearch,
  type LiveMapSearchEntry,
  type LiveMapSearchResult,
} from "../../lib/live-backend";
import { formatDuration, formatNumber } from "../../lib/format";
import { Pagination } from "../ui/Pagination";
import { MapDetailModal } from "./MapDetailModal";
import { loadMapSet, useMapSetLoad } from "../../lib/map-set-loader";
import { MapSetBusyError } from "../../lib/live-backend";
import { AddMapPrompt } from "./AddMapPrompt";
import { MapPreviewPlayerBar, useMapPreviewAudio } from "./MapPreviewAudio";
import { SkillPicker, validPatternIds, validSkillIds } from "./PatternPicker";
import { playPatternHit } from "./patternSfx";
import { RangePill, type RangePillSkin } from "./RangePill";
import { danScaleImage, danScaleLabel, type DanScaleContext } from "../../lib/dan-images";
import { SearchCardGrid, SearchCardGridSkeleton, toPreviewTrack } from "./SearchCard";
import { savedSearchSortToRestore } from "./searchSortPreference";
import { savedSearchVibroToRestore } from "./searchVibroPreference";
import { StarRangePill } from "./StarRangePill";
import { ModBadge } from "../ui/ModBadge";
import {
  ACCENT_CHIP_TEXT,
  accentChipRing,
  ChipGroup,
  DirButton,
  SortSelect,
  STATUS_COLOR,
  TriStatePill,
} from "./FilterChips";
import type { TriStateMode } from "../../lib/maps-random-filter";
import { useBodyScrollLock } from "../../lib/use-body-scroll-lock";
import { useNoDans } from "../../store";
import { activeMsdKeys, isPrismKeyFacet, isPrismOnlyMsdKey, MSD_FILTER_MAX, MSD_FILTER_SKILLSET, msdRangesForFacet, serializeMsdRanges, type MsdRanges, msdFilterKeysFor } from "../../lib/map-search-msd";
import { MSD_SKILLSET_META, msdSkillsetMeta, OVERALL_AXIS_META, PATTERN_RATING_META, type SkillAxisMeta } from "../../lib/skill-axes";
import { scaledPx } from "#/lib/ui-scale-values";

const SEARCH_PAGE_SIZE = 24;
const SEARCH_INITIAL_SKELETON_COUNT = 12;
// Long enough that typing at phone speed sends the finished word, not each
// half of it (every send queued on the backend's one search thread).
const SEARCH_DEBOUNCE_MS = 500;
// Safety valve on the held first fetch: if the saved-sort restore somehow
// never lands, fetch with the default rather than strand the page on skeletons.
const SAVED_SORT_RESTORE_TIMEOUT_MS = 1500;

// 4K and 7K get their own chips; the Other chip opens a picker over "other"
// (every keymode but those two) and each remaining keymode on its own. The
// list matches the backend's MAP_SEARCH_KEYMODES.
const OTHER_KEYMODES = ["1k", "2k", "3k", "5k", "6k", "8k", "9k", "10k", "12k", "14k", "16k", "18k"];
export const SEARCH_KEY_VALUES = ["4k", "7k", "other", ...OTHER_KEYMODES];
const isOtherKeySlot = (id: string) => id !== "4k" && id !== "7k";

const STATUS_OPTIONS = [
  { id: "ranked", label: msg`Ranked` },
  { id: "qualified", label: msg`Qualified` },
  { id: "loved", label: msg`Loved` },
  { id: "graveyard", label: msg`Graveyard` },
  { id: "other", label: msg`Pending` },
];

const SORT_OPTIONS = [
  { id: "playcount", label: msg`Most played` },
  { id: "stars", label: msg`Difficulty` },
  { id: "msd", label: msg`Rating` },
  { id: "bpm", label: msg`BPM` },
  { id: "length", label: msg`Length` },
  { id: "date", label: msg`Newest` },
];

export interface MapSearchUiState {
  q: string;
  keys: string[];
  keysExclude: string[];
  statuses: string[];
  statusesExclude: string[];
  patterns: string[];
  patternsExclude: string[];
  // Rice dan tiles (speed, stamina, tech, jack, stream).
  skills: string[];
  skillsExclude: string[];
  // Vibro chip: "only" includes just vibro charts, "hide" excludes them.
  vibro: "only" | "hide" | "";
  // Speed mod the stars are read at: the Difficulty filter and sort and the
  // card stars follow it. Empty is nomod.
  rate: "ht" | "dt" | "";
  // "sunny" reads the Difficulty filter, sort and card stars on Sunny's Star
  // Rating Rebirth instead of osu!'s, at `rate` when set.
  starScale: "sunny" | "";
  // Per-skillset MSD bounds, 0 for an open side (lib/map-search-msd.ts).
  msd: MsdRanges;
  starMin: number;
  starMax: number;
  bpmMin: number;
  bpmMax: number;
  // Overall difficulty, 0-10; 0/0 means any.
  odMin: number;
  odMax: number;
  lenMin: number;
  lenMax: number;
  // Hold share of the chart's objects, in percent; 0/0 means any.
  lnMin: number;
  lnMax: number;
  danMin: number | null;
  danMax: number | null;
  // Step on each dan bound, -2..2 for "--" through "++"; null is the whole dan.
  danMinStep: number | null;
  danMaxStep: number | null;
  // The keymode whose ladder the dan bounds are read on (4, 6 or 7); null on
  // links from before it, where the Keys facet scoped the dan instead.
  danKeys: number | null;
  // Whether the dan bounds are read on the LN ladders; null follows the
  // pattern facet (LN-flavoured patterns pick the LN ladders).
  danLn: boolean | null;
  sort: string;
  dir: string;
  page: number;
}

interface Props {
  state: MapSearchUiState;
  onChange: (patch: Partial<MapSearchUiState>) => void;
  liveBackendEnabled: boolean;
}

function facetMode(includes: string[], excludes: string[], value: string): TriStateMode | undefined {
  if (includes.includes(value)) return "include";
  if (excludes.includes(value)) return "exclude";
  return undefined;
}

function cycleFacet(
  includes: string[],
  excludes: string[],
  value: string,
  reverse = false,
): { includes: string[]; excludes: string[] } {
  const mode = facetMode(includes, excludes, value);
  const withoutValue = (list: string[]) => list.filter((item) => item !== value);
  if (reverse) {
    if (mode === "include") return { includes: withoutValue(includes), excludes };
    if (mode === "exclude") return { includes: [...withoutValue(includes), value], excludes: withoutValue(excludes) };
    return { includes, excludes: [...excludes, value] };
  }
  if (mode === "include") return { includes: withoutValue(includes), excludes: [...withoutValue(excludes), value] };
  if (mode === "exclude") return { includes, excludes: withoutValue(excludes) };
  return { includes: [...includes, value], excludes };
}

// Order-independent identity of a filter set, so we can tell our own URL echo
// (ignore) from a real back/forward navigation (adopt).
function stateKey(s: MapSearchUiState): string {
  return JSON.stringify([
    s.q,
    [...s.keys].sort(),
    [...s.keysExclude].sort(),
    [...s.statuses].sort(),
    [...s.statusesExclude].sort(),
    [...s.patterns].sort(),
    [...s.patternsExclude].sort(),
    [...s.skills].sort(),
    [...s.skillsExclude].sort(),
    s.vibro,
    s.rate,
    s.starScale,
    serializeMsdRanges(s.msd),
    s.starMin, s.starMax, s.bpmMin, s.bpmMax, s.odMin, s.odMax, s.lenMin, s.lenMax, s.lnMin, s.lnMax, s.danMin, s.danMax, s.danMinStep, s.danMaxStep, s.danKeys, s.danLn,
    s.sort, s.dir, s.page,
  ]);
}

// The Keys/Status chip groups and range sliders, shared between the desktop
// inline row and the mobile filter sheet.
type ApplyFn = (patch: Partial<MapSearchUiState>) => void;

function pruneForKeys(ui: MapSearchUiState, keys: string[]): Partial<MapSearchUiState> {
  const patterns = validPatternIds(keys);
  const skills = validSkillIds(keys);
  return {
    patterns: ui.patterns.filter((pattern) => patterns.has(pattern)),
    patternsExclude: ui.patternsExclude.filter((pattern) => patterns.has(pattern)),
    skills: ui.skills.filter((skill) => skills.has(skill)),
    skillsExclude: ui.skillsExclude.filter((skill) => skills.has(skill)),
    msd: msdRangesForFacet(ui.msd, keys),
    // A dan read on a keymode the new Keys pick leaves out would match nothing.
    ...(ui.danKeys != null && keys.length > 0 && !keys.includes(`${ui.danKeys}k`) && !(ui.danKeys === 6 && keys.includes("other"))
      ? { danMin: null, danMax: null, danMinStep: null, danMaxStep: null, danKeys: null }
      : {}),
  };
}

function KeysChips({ ui, apply, inline = false }: { ui: MapSearchUiState; apply: ApplyFn; inline?: boolean }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(open && !inline, rootRef, () => setOpen(false));
  // A keymode switch changes the skill and pattern vocabulary; drop picks the
  // new keymode can't express so no filter survives without a visible chip.
  const applyKeys = (next: { includes: string[]; excludes: string[] }) => {
    apply({ keys: next.includes, keysExclude: next.excludes, ...pruneForKeys(ui, next.includes), page: 0 });
  };
  const hasAnyActive = ui.keys.length + ui.keysExclude.length > 0;
  // The Other chip holds one value at a time: "other" or a single keymode.
  const slot = ui.keys.find(isOtherKeySlot) ?? ui.keysExclude.find(isOtherKeySlot) ?? null;
  const cycleSlot = (id: string, reverse: boolean) => {
    const keep = (list: string[]) => list.filter((item) => !isOtherKeySlot(item) || item === id);
    applyKeys(cycleFacet(keep(ui.keys), keep(ui.keysExclude), id, reverse));
  };
  const slotLabel = (id: string | null) => (id == null || id === "other" ? t`Other` : id.toUpperCase());
  const picker = (
    <div className="grid grid-cols-5 gap-1.5">
      {["other", ...OTHER_KEYMODES].map((id) => (
        <TriStatePill
          key={id}
          mode={facetMode(ui.keys, ui.keysExclude, id)}
          hasAnyActive={slot != null}
          onClick={() => cycleSlot(id, false)}
          onContextMenu={() => cycleSlot(id, true)}
        >
          {id === "other" ? t`Any` : id.toUpperCase()}
        </TriStatePill>
      ))}
    </div>
  );
  return (
    <ChipGroup label={t`Keys`}>
      {(["4k", "7k"] as const).map((id) => (
        <TriStatePill
          key={id}
          mode={facetMode(ui.keys, ui.keysExclude, id)}
          hasAnyActive={hasAnyActive}
          onClick={() => applyKeys(cycleFacet(ui.keys, ui.keysExclude, id))}
          onContextMenu={() => applyKeys(cycleFacet(ui.keys, ui.keysExclude, id, true))}
        >
          {id.toUpperCase()}
        </TriStatePill>
      ))}
      <div ref={rootRef} className={inline ? "contents" : "relative"}>
        <TriStatePill
          mode={slot ? facetMode(ui.keys, ui.keysExclude, slot) : undefined}
          hasAnyActive={hasAnyActive}
          onClick={() => setOpen((value) => !value)}
          onContextMenu={() => cycleSlot(slot ?? "other", true)}
        >
          <span className="inline-flex items-center gap-1">
            {slotLabel(slot)}
            <svg
              viewBox="0 0 20 20"
              fill="currentColor"
              className={`h-3 w-3 shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            >
              <path d="M5.25 7.5 10 12.25 14.75 7.5H5.25Z" />
            </svg>
          </span>
        </TriStatePill>
        {open && (inline ? (
          <div className="basis-full">{picker}</div>
        ) : (
          <div className="absolute left-0 top-[calc(100%+6px)] z-30 w-max rounded-lg bg-osu-b4 p-3 ring-1 ring-white/10 shadow-xl">
            {picker}
          </div>
        ))}
      </div>
    </ChipGroup>
  );
}

// Same amber as the Vibro tag on search cards.
const VIBRO_COLOR = "#ffcf70";

// Status pills, then the Vibro pill: include keeps only vibro charts, exclude
// hides them.
function StatusChips({ ui, apply }: { ui: MapSearchUiState; apply: ApplyFn }) {
  const { t, i18n } = useLingui();
  const cycleVibro = (reverse: boolean) => {
    const next = cycleFacet(ui.vibro === "only" ? ["vibro"] : [], ui.vibro === "hide" ? ["vibro"] : [], "vibro", reverse);
    apply({ vibro: next.includes.length > 0 ? "only" : next.excludes.length > 0 ? "hide" : "", page: 0 });
  };
  return (
    <ChipGroup label={t`Status`}>
      {STATUS_OPTIONS.map((option) => (
        <TriStatePill
          key={option.id}
          color={STATUS_COLOR[option.id]}
          pill
          mode={facetMode(ui.statuses, ui.statusesExclude, option.id)}
          hasAnyActive={ui.statuses.length + ui.statusesExclude.length > 0}
          onClick={() => {
            const next = cycleFacet(ui.statuses, ui.statusesExclude, option.id);
            apply({ statuses: next.includes, statusesExclude: next.excludes, page: 0 });
          }}
          onContextMenu={() => {
            const next = cycleFacet(ui.statuses, ui.statusesExclude, option.id, true);
            apply({ statuses: next.includes, statusesExclude: next.excludes, page: 0 });
          }}
        >
          {i18n._(option.label)}
        </TriStatePill>
      ))}
      <TriStatePill
        color={VIBRO_COLOR}
        pill
        mode={ui.vibro === "only" ? "include" : ui.vibro === "hide" ? "exclude" : undefined}
        hasAnyActive={false}
        onClick={() => cycleVibro(false)}
        onContextMenu={() => cycleVibro(true)}
      >
        {t`Vibro`}
      </TriStatePill>
    </ChipGroup>
  );
}

// The star filter. Its heading picks the star rating it reads, osu!'s or
// Sunny's Star Rating Rebirth, and the HT and DT badges beside it read that
// rating at that speed: the filter, the Difficulty sort and the card stars.
function StarSlider({ ui, apply }: { ui: MapSearchUiState; apply: ApplyFn }) {
  const { t } = useLingui();
  const rateToggle = (mod: "HT" | "DT", rate: "ht" | "dt") => (
    <button
      type="button"
      aria-pressed={ui.rate === rate}
      aria-label={mod === "HT" ? t`Half Time stars` : t`Double Time stars`}
      title={mod === "HT" ? t`Half Time stars` : t`Double Time stars`}
      onClick={() => apply({ rate: ui.rate === rate ? "" : rate, page: 0 })}
      className={`-my-0.5 inline-flex cursor-pointer transition-opacity hover:brightness-110 ${ui.rate === rate ? "" : "opacity-40 grayscale"}`}
    >
      <ModBadge mod={mod} size={0.8} plain />
    </button>
  );
  const scaleOption = (scale: "" | "sunny", label: string, title: string) => (
    <button
      type="button"
      aria-pressed={ui.starScale === scale}
      title={title}
      onClick={() => apply({ starScale: scale, page: 0 })}
      className={`cursor-pointer text-[10px] font-bold uppercase tracking-[0.08em] transition-colors ${ui.starScale === scale ? "text-osu-f1" : "text-osu-f1/40 hover:text-osu-f1/70"}`}
    >
      {label}
    </button>
  );
  return (
    <StarRangePill
      lo={0}
      hi={15}
      min={ui.starMin}
      max={ui.starMax}
      step={0.1}
      ariaLabel={ui.starScale === "sunny" ? t`Sunny star rating` : t`Star rating`}
      heading={(
        <span className="inline-flex items-center gap-1.5">
          {scaleOption("", "osu!", t`osu! star rating`)}
          <span aria-hidden className="h-2.5 w-px bg-white/15" />
          {scaleOption("sunny", "Sunny", t`Sunny's Star Rating Rebirth`)}
          <span className="ml-1 inline-flex items-center gap-1">
            {rateToggle("HT", "ht")}
            {rateToggle("DT", "dt")}
          </span>
        </span>
      )}
      onChange={(min, max) => apply({ starMin: min, starMax: max, page: 0 })}
    />
  );
}

// A range pill's heading, in the ChipGroup label style.
function FilterHeading({ children }: { children: ReactNode }) {
  return <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55">{children}</span>;
}

// BPM, length and OD share one skin in their own hue: faint at the low end,
// full at the top.
function plainSkin(hi: number, color: string, overrides: Pick<RangePillSkin, "format" | "valueText" | "bucket" | "decorations" | "placeholder" | "typeHint"> & Partial<RangePillSkin>): RangePillSkin {
  const share = (value: number) => Math.round(25 + (Math.max(0, Math.min(hi, value)) / hi) * 60);
  return {
    gradient: (from, to) =>
      `linear-gradient(90deg, color-mix(in srgb, ${color} ${share(from)}%, #2a2233), color-mix(in srgb, ${color} ${share(to)}%, #2a2233))`,
    textColor: (center) => (share(center) >= 55 ? "hsl(0, 0%, 8%)" : "hsl(0, 0%, 94%)"),
    labelColor: () => color,
    ...overrides,
  };
}

const BPM_MAX = 400;
const BPM_COLOR = "#ff8f6b";
const LENGTH_COLOR = "#6cc4ff";
const OD_COLOR = "#c49bff";
const LENGTH_MAX = 600;

// "2:30" is minutes and seconds, a bare number is minutes.
function parseLength(text: string): number | null {
  const clock = /^(\d+):([0-5]?\d)$/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return /^\d*\.?\d+$/.test(text) ? Math.round(Number(text) * 60) : null;
}

function BpmSlider({ ui, apply, heading }: { ui: MapSearchUiState; apply: ApplyFn; heading?: ReactNode }) {
  const { t } = useLingui();
  const skin = plainSkin(BPM_MAX, BPM_COLOR, {
    format: (v) => String(Math.round(v)),
    valueText: (v) => `${Math.round(v)} BPM`,
    bucket: 10,
    decorations: /bpm/gi,
    placeholder: "170-200",
    typeHint: t`Type a range: 170-200, 220+, <150`,
  });
  return (
    <RangePill lo={0} hi={BPM_MAX} min={ui.bpmMin} max={ui.bpmMax} step={5} ariaLabel={t`BPM`} skin={skin} heading={heading} onChange={(min, max) => apply({ bpmMin: min, bpmMax: max, page: 0 })} />
  );
}

function OdSlider({ ui, apply, heading }: { ui: MapSearchUiState; apply: ApplyFn; heading?: ReactNode }) {
  const { t } = useLingui();
  const skin = plainSkin(10, OD_COLOR, {
    format: (v) => String(Math.round(v * 10) / 10),
    valueText: (v) => `OD ${Math.round(v * 10) / 10}`,
    bucket: 1,
    decorations: /od/gi,
    placeholder: "8-9",
    typeHint: t`Type a range: 8-9, 8.5+, <7`,
  });
  return (
    <RangePill lo={0} hi={10} min={ui.odMin} max={ui.odMax} step={0.1} ariaLabel={t`OD`} skin={skin} heading={heading} onChange={(min, max) => apply({ odMin: min, odMax: max, page: 0 })} />
  );
}

function LengthSlider({ ui, apply, heading }: { ui: MapSearchUiState; apply: ApplyFn; heading?: ReactNode }) {
  const { t } = useLingui();
  const skin = plainSkin(LENGTH_MAX, LENGTH_COLOR, {
    format: formatDuration,
    valueText: formatDuration,
    bucket: 60,
    decorations: /min|m/gi,
    placeholder: "2:00-4:00",
    typeHint: t`Type a range: 2:00-4:00, 5+, <1:30`,
    parseNumber: parseLength,
  });
  return (
    <RangePill lo={0} hi={LENGTH_MAX} min={ui.lenMin} max={ui.lenMax} step={5} ariaLabel={t`Length`} skin={skin} heading={heading} onChange={(min, max) => apply({ lenMin: min, lenMax: max, page: 0 })} />
  );
}

// One ladder the picker can offer: a keymode plus the scale context that names
// its badges. rawDan is a per-keymode axis (4K reform/LN vs 7K courses), so a
// pick from a ladder only means what its badge says when the search is scoped
// to that ladder's keymode.
interface DanLadderGroup {
  id: string;
  keysId: "4k" | "6k" | "7k";
  ln: boolean;
  label: string;
  context: DanScaleContext;
}

// Which ladders the picker offers: the rice and LN ladders of the keymodes the
// key facet picks among 4K, 6K and 7K, or of all three (the courses share
// numbers but not difficulty). Rice ladders come first, then the LN ones.
const DAN_LADDERS: DanLadderGroup[] = [
  { id: "4k", keysId: "4k", ln: false, label: "4K", context: "reform" },
  { id: "6k", keysId: "6k", ln: false, label: "6K", context: "6k" },
  { id: "7k", keysId: "7k", ln: false, label: "7K", context: "7k" },
  { id: "4k-ln", keysId: "4k", ln: true, label: "4K LN", context: "ln" },
  { id: "6k-ln", keysId: "6k", ln: true, label: "6K LN", context: "6k-ln" },
  { id: "7k-ln", keysId: "7k", ln: true, label: "7K LN", context: "7k-ln" },
];

function danLadderGroups(ui: MapSearchUiState): DanLadderGroup[] {
  const picked = DAN_LADDERS.filter((group) => ui.keys.includes(group.keysId));
  return picked.length > 0 ? picked : DAN_LADDERS;
}

// Whether the dan is read on an LN ladder; links from before danLn follow an
// LN-flavoured pattern facet.
function danLnOn(ui: MapSearchUiState): boolean {
  return ui.danLn ?? ui.patterns.some((pattern) => pattern === "ln" || pattern.startsWith("ln"));
}

// The ladder the committed dan is read on: its own keymode, or the only one
// on offer. Null for a bare rawDan range from an old link with the tabs shown.
function danSelectionGroup(ui: MapSearchUiState): DanLadderGroup | null {
  const groups = danLadderGroups(ui);
  const ln = danLnOn(ui);
  const onFamily = groups.filter((group) => group.ln === ln);
  if (ui.danKeys != null) return onFamily.find((group) => group.keysId === `${ui.danKeys}k`) ?? null;
  return onFamily.length === 1 ? onFamily[0] : null;
}

// The context that annotates the collapsed trigger chip; a bare rawDan range
// shows with the 4K badges.
function danSliderContext(ui: MapSearchUiState): DanScaleContext {
  return (danSelectionGroup(ui) ?? danLadderGroups(ui)[0]).context;
}

// The ladder's badge rows: numeric courses on top, boss/greek courses below.
// Values are integer dan levels on the classifier's rawDan axis.
function danLadderRows(context: DanScaleContext): number[][] {
  const seq = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (context === "7k" || context === "7k-ln") return [seq(0, 10), seq(11, 14)];
  if (context === "6k" || context === "6k-ln") return [seq(0, 9), seq(10, 14)];
  // LN runs 1-17 (16 Yokaze, 17 Yeehee are the extra-level courses), split into
  // a row of nine and a row of eight.
  if (context === "ln") return [seq(1, 9), seq(10, 17)];
  return [seq(1, 10), seq(11, 20)];
}

// The ordinal ("5th") is built here and handed to the message as a placeholder,
// the same shape SkillBreakdown uses for its dan chips.
function danReadout(value: number, context: DanScaleContext, i18n: I18n): string {
  const label = danScaleLabel(value, context);
  if (!/^\d+$/.test(label)) return label;
  const n = Number(label);
  const suffix = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
  const ordinal = `${n}${suffix}`;
  return i18n._(msg`${ordinal} dan`);
}

function danRangeReadout(lo: number, hi: number, context: DanScaleContext, i18n: I18n): string {
  const from = danReadout(lo, context, i18n);
  const to = danReadout(hi, context, i18n);
  return i18n._(msg`${from} to ${to}`);
}

// Steps run -2..2 and print as the suffix map cards carry ("Gamma--", "10+").
const DAN_STEP_SUFFIX: Record<number, string> = { [-2]: "--", [-1]: "-", 0: "", 1: "+", 2: "++" };

function danStepLabel(level: number, step: number, context: DanScaleContext): string {
  return `${danScaleLabel(level, context)}${DAN_STEP_SUFFIX[step]}`;
}

// The committed selection's name. With no step set it reads as whole dans,
// as before; with a step on either bound both ends use the card label form.
function danSelectionReadout(
  selection: { lo: number; hi: number; loStep: number | null; hiStep: number | null },
  context: DanScaleContext,
  i18n: I18n,
): string {
  const { lo, hi, loStep, hiStep } = selection;
  if (loStep == null && hiStep == null) {
    return lo === hi ? danReadout(lo, context, i18n) : danRangeReadout(lo, hi, context, i18n);
  }
  const from = danStepLabel(lo, loStep ?? -2, context);
  const to = danStepLabel(hi, hiStep ?? 2, context);
  return lo === hi && (loStep ?? -2) === (hiStep ?? 2) ? from : i18n._(msg`${from} to ${to}`);
}

// The badge wall: tap a badge to filter to exactly that dan, tap it again to
// clear, or drag across badges to paint a range (shift-click extends from the
// current selection). Unselected badges sit dimmed and desaturated; the
// selection pops to full color. A fixed-height readout under the wall names
// whatever is hovered or selected, so the layout never moves. Only charts with
// a stored chart analysis match while set.
//
// The wall shows one ladder at a time under 4K / 6K / 7K and LN tabs, and a
// pick carries its ladder's keymode as danKeys and its side as danLn: without
// the scope a "4K 5th dan" pick would match 7K 5th-dan or LN charts at the
// same rawDan.
// Clearing the dan never touches the keys facet.
// The tab is held by DanPicker, which outlives the popover, so closing and
// reopening it stays on the ladder last looked at.
function DanBadgeWall({
  ui,
  apply,
  tabId,
  setTabId,
}: {
  ui: MapSearchUiState;
  apply: ApplyFn;
  tabId: string;
  setTabId: (id: string) => void;
}) {
  const { t, i18n } = useLingui();
  const groups = danLadderGroups(ui);
  const activeGroup = groups.find((group) => group.id === tabId) ?? groups[0];
  const selection = ui.danMin != null && ui.danMax != null ? { lo: ui.danMin, hi: ui.danMax } : null;
  const selectedGroup = danSelectionGroup(ui);
  const [hoveredStep, setHoveredStep] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ group: DanLadderGroup; anchor: number; current: number } | null>(null);
  const [hovered, setHovered] = useState<{ group: DanLadderGroup; level: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  const commit = (lo: number | null, hi: number | null, group: DanLadderGroup) => {
    playPatternHit(lo != null);
    const danKeys = lo == null ? null : Number.parseInt(group.keysId, 10);
    apply({ danMin: lo, danMax: hi, danMinStep: null, danMaxStep: null, danKeys, danLn: lo == null ? null : group.ln, page: 0 });
  };
  const toggleSingle = (level: number, group: DanLadderGroup) => {
    // Re-click toggles off only on the ladder the dan was picked on.
    const same = selection && selection.lo === level && selection.hi === level && selectedGroup?.id === group.id;
    if (same) commit(null, null, group);
    else commit(level, level, group);
  };

  const dragging = drag != null;
  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const badge = target instanceof Element ? target.closest("[data-dan-level]") : null;
      if (!badge) return;
      const level = Number(badge.getAttribute("data-dan-level"));
      const groupId = badge.getAttribute("data-dan-group");
      setDrag((state) =>
        state && state.group.id === groupId && state.current !== level ? { ...state, current: level } : state,
      );
    };
    const onUp = () => {
      const state = dragRef.current;
      setDrag(null);
      if (!state) return;
      if (state.anchor === state.current) toggleSingle(state.anchor, state.group);
      else commit(Math.min(state.anchor, state.current), Math.max(state.anchor, state.current), state.group);
    };
    // A vertical touch pan cancels the pointer: abort without applying.
    const onCancel = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  // Live paint while dragging (only on the ladder the drag started in); the
  // committed selection otherwise, on its own ladder. A bare rawDan range
  // from an old link highlights on each.
  const paintFor = (group: DanLadderGroup) => {
    if (drag) {
      if (drag.group.id !== group.id) return null;
      return { lo: Math.min(drag.anchor, drag.current), hi: Math.max(drag.anchor, drag.current) };
    }
    return selectedGroup == null || selectedGroup.id === group.id ? selection : null;
  };
  const describe = (group: DanLadderGroup, lo: number, hi?: number) => {
    const name = hi == null || hi === lo
      ? danReadout(lo, group.context, i18n)
      : danRangeReadout(lo, hi, group.context, i18n);
    // The prefix is the keymode itself ("4K", "7K"), so it stays as written.
    return `${group.label} ${name}`;
  };
  return (
    <div className="flex flex-col gap-2 select-none" style={{ touchAction: "pan-y" }} onPointerLeave={() => setHovered(null)}>
      <div className="flex items-center gap-3" role="tablist">
        {groups.map((group) => (
          <button
            key={group.id}
            type="button"
            role="tab"
            aria-selected={group.id === activeGroup.id}
            onClick={() => setTabId(group.id)}
            className={`cursor-pointer text-[12px] font-bold uppercase tracking-wide transition-colors ${
              group.id === activeGroup.id ? "text-osu-pink-light" : "text-osu-f1/55 hover:text-osu-l1"
            }`}
          >
            {group.label}
          </button>
        ))}
      </div>
      {[activeGroup].map((group) => (
        // Sized to the widest ladder (7K's eleven) so switching tabs never
        // resizes the popover.
        <div key={group.id} className="flex flex-col gap-1.5 sm:min-w-[412px]">
          {danLadderRows(group.context).map((row, rowIndex) => {
            const groupPaint = paintFor(group);
            return (
              <div key={rowIndex} className="flex items-center gap-1 sm:gap-1.5">
                {row.map((level) => {
                  const active = groupPaint != null && level >= groupPaint.lo && level <= groupPaint.hi;
                  const isHovered = hovered != null && hovered.group.id === group.id && hovered.level === level;
                  const src = danScaleImage(level, group.context);
                  const label = danScaleLabel(level, group.context);
                  return (
                    <motion.button
                      key={`${group.context}:${level}`}
                      type="button"
                      data-dan-level={level}
                      data-dan-group={group.id}
                      title={describe(group, level)}
                      aria-pressed={active}
                      onPointerDown={(event) => {
                        if (event.button !== 0 && event.pointerType === "mouse") return;
                        if (event.shiftKey && selection) {
                          // Extend: anchor at the selection edge farthest from the tap.
                          const anchor = Math.abs(level - selection.lo) >= Math.abs(level - selection.hi) ? selection.lo : selection.hi;
                          setDrag({ group, anchor, current: level });
                          return;
                        }
                        setDrag({ group, anchor: level, current: level });
                      }}
                      onClick={(event) => {
                        // Pointer commits handle mouse/touch; this is the keyboard path.
                        if (event.detail === 0) toggleSingle(level, group);
                      }}
                      onPointerEnter={(event) => {
                        if (event.pointerType === "mouse") setHovered({ group, level });
                      }}
                      onPointerLeave={() => setHovered((value) => (
                        value && value.group.id === group.id && value.level === level ? null : value
                      ))}
                      animate={{ scale: active ? 1.12 : 1 }}
                      transition={{ type: "spring", stiffness: 560, damping: 24 }}
                      // Opacity only: CSS filters on these badges inside the sheet's
                      // transformed scroll container left them unpainted on iOS WebKit.
                      className={`grid h-7 w-7 sm:h-8 sm:w-8 shrink-0 cursor-pointer place-items-center transition-opacity duration-150 ${
                        active ? "opacity-100" : isHovered ? "opacity-80" : "opacity-40"
                      }`}
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={label}
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <span className="grid h-6 w-6 place-items-center rounded-full bg-osu-b3 ring-1 ring-white/20 text-[11px] font-black text-osu-l1">
                          {label}
                        </span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            );
          })}
        </div>
      ))}
      {selection != null && drag == null && (
        <DanStepGauges ui={ui} apply={apply} lo={selection.lo} hi={selection.hi} context={(selectedGroup ?? activeGroup).context} onHover={setHoveredStep} />
      )}
      <div className="flex h-4 items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-osu-f1/70">
        <span>
          {hovered != null
            ? describe(hovered.group, hovered.level)
            : drag
              ? describe(drag.group, Math.min(drag.anchor, drag.current), Math.max(drag.anchor, drag.current))
              : hoveredStep != null
                ? hoveredStep
                : selection
                  ? danSelectionReadout({ ...selection, loStep: ui.danMinStep, hiStep: ui.danMaxStep }, (selectedGroup ?? activeGroup).context, i18n)
                  : t`any`}
        </span>
        {selection != null && drag == null && (
          <button
            type="button"
            onClick={() => commit(null, null, activeGroup)}
            className="lowercase text-osu-f1/50 hover:text-osu-pink-light transition-colors cursor-pointer"
          >
            <Trans>clear</Trans>
          </button>
        )}
        <span className="ml-auto font-normal lowercase text-osu-f1/40"><Trans>rough estimate, may be off</Trans></span>
      </div>
    </div>
  );
}

// The step gauges under the wall. A single dan gets one gauge: its badge sits
// in the bowl of a five-notch arc running "--" on the left to "++" on the
// right. Tap a notch to filter to that step (the needle swings to it), drag
// along the arc for a run of steps, tap the lit notch or the badge for the
// whole dan again. A range gets a gauge per end: the first dan's needle sets
// where the range starts, the last dan's where it ends. A whole dan shows the
// bare arc with no needle, so nothing reads as picked until it is.
function DanStepGauges({
  ui,
  apply,
  lo,
  hi,
  context,
  onHover,
}: {
  ui: MapSearchUiState;
  apply: ApplyFn;
  lo: number;
  hi: number;
  context: DanScaleContext;
  onHover: (label: string | null) => void;
}) {
  // A tap shows on the gauge first and reaches the filter a frame later: the
  // results grid re-renders in one long task, and sharing that render held
  // the needle still until it finished.
  const [pending, setPending] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => setPending(null), [ui.danMinStep, ui.danMaxStep, lo, hi]);
  // Notch indexes 0..4 run "--".."++".
  const start = pending?.start ?? (ui.danMinStep ?? -2) + 2;
  const end = pending?.end ?? (ui.danMaxStep ?? 2) + 2;
  // A commit can unmount the hovered gauge before its pointerleave fires.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => onHover(null), [lo, hi]);

  const commit = (minLevel: number, a: number, maxLevel: number, b: number) => {
    playPatternHit(true);
    setPending({ start: a, end: b });
    const patch = {
      danMin: minLevel,
      danMax: maxLevel,
      danMinStep: a === 0 ? null : a - 2,
      danMaxStep: b === 4 ? null : b - 2,
      page: 0,
    };
    // Two frames: the first starts the needle's transition, the second has
    // handed it to the compositor before the long render begins.
    requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(() => startTransition(() => apply(patch)), 0)));
  };

  if (lo === hi) {
    const whole = start === 0 && end === 4;
    return (
      <div className="flex justify-center">
        <DanStepGauge
          level={lo}
          context={context}
          size={208}
          lit={whole ? null : [start, end]}
          needle={!whole && start === end ? start : null}
          onHover={onHover}
          onCommit={(a, b) => {
            if (a === b && start === a && end === a) commit(lo, 0, lo, 4);
            else commit(lo, a, lo, b);
          }}
          onReset={() => commit(lo, 0, lo, 4)}
        />
      </div>
    );
  }
  return (
    <div className="flex items-end justify-center gap-1">
      <DanStepGauge
        level={lo}
        context={context}
        size={156}
        lit={start === 0 ? null : [start, 4]}
        needle={start === 0 ? null : start}
        single
        onHover={onHover}
        onCommit={(a) => commit(lo, a === start ? 0 : a, hi, end)}
        onReset={() => commit(lo, 0, hi, end)}
      />
      <span className="mb-3 text-[13px] font-black text-osu-f1/40">{hi - lo > 1 ? "…" : ""}</span>
      <DanStepGauge
        level={hi}
        context={context}
        size={156}
        lit={end === 4 ? null : [0, end]}
        needle={end === 4 ? null : end}
        single
        onHover={onHover}
        onCommit={(b) => commit(lo, start, hi, b === end ? 4 : b)}
        onReset={() => commit(lo, start, hi, 4)}
      />
    </div>
  );
}

const GAUGE_W = 200;
const GAUGE_CX = 100;
const GAUGE_CY = 104;
const GAUGE_R_IN = 66;
const GAUGE_R_OUT = 92;
const GAUGE_GAP_DEG = 2.5;

function gaugePoint(radius: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [GAUGE_CX + radius * Math.cos(rad), GAUGE_CY - radius * Math.sin(rad)];
}

// Notch i spans 36 degrees, left to right: 180..144 for "--" down to 36..0.
function gaugeNotchPath(index: number): string {
  const from = 180 - index * 36 - GAUGE_GAP_DEG / 2;
  const to = 180 - (index + 1) * 36 + GAUGE_GAP_DEG / 2;
  const [x1, y1] = gaugePoint(GAUGE_R_OUT, from);
  const [x2, y2] = gaugePoint(GAUGE_R_OUT, to);
  const [x3, y3] = gaugePoint(GAUGE_R_IN, to);
  const [x4, y4] = gaugePoint(GAUGE_R_IN, from);
  return `M${x1} ${y1} A${GAUGE_R_OUT} ${GAUGE_R_OUT} 0 0 1 ${x2} ${y2} L${x3} ${y3} A${GAUGE_R_IN} ${GAUGE_R_IN} 0 0 0 ${x4} ${y4} Z`;
}

function DanStepGauge({
  level,
  context,
  size,
  lit,
  needle,
  single = false,
  onHover,
  onCommit,
  onReset,
}: {
  level: number;
  context: DanScaleContext;
  size: number;
  lit: [number, number] | null;
  needle: number | null;
  // Ends of a range set one notch each; a lone dan can paint a run.
  single?: boolean;
  onHover: (label: string | null) => void;
  onCommit: (a: number, b: number) => void;
  onReset: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ anchor: number; current: number } | null>(null);
  const src = danScaleImage(level, context);
  const badgeLabel = danScaleLabel(level, context);

  // Which notch a pointer is over, by angle around the hub; null on the badge.
  const notchAt = (clientX: number, clientY: number): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const scale = GAUGE_W / rect.width;
    const x = (clientX - rect.left) * scale - GAUGE_CX;
    const y = GAUGE_CY - (clientY - rect.top) * scale;
    if (Math.hypot(x, y) < GAUGE_R_IN - 12) return null;
    const deg = Math.max(0, Math.min(180, (Math.atan2(Math.max(y, 0), x) * 180) / Math.PI));
    return Math.min(4, Math.floor((180 - deg) / 36));
  };

  const shownLit: [number, number] | null = drag
    ? single
      ? [drag.current, drag.current]
      : [Math.min(drag.anchor, drag.current), Math.max(drag.anchor, drag.current)]
    : lit;
  const shownNeedle = drag ? (single || drag.anchor === drag.current ? drag.current : null) : needle;
  const needleDeg = shownNeedle == null ? null : 180 - shownNeedle * 36 - 18;
  const stepLabel = (index: number) => danStepLabel(level, index - 2, context);

  const scale = size / GAUGE_W;
  return (
    <div className="relative" style={{ width: scaledPx(size) }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${GAUGE_W} ${GAUGE_CY + 8}`}
        width={size}
        className="cursor-pointer select-none overflow-visible"
        style={{ touchAction: "none" }}
        role="group"
        aria-label={badgeLabel}
        onPointerDown={(event) => {
          if (event.button !== 0 && event.pointerType === "mouse") return;
          const index = notchAt(event.clientX, event.clientY);
          if (index == null) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ anchor: index, current: index });
          onHover(stepLabel(index));
        }}
        onPointerMove={(event) => {
          const index = notchAt(event.clientX, event.clientY);
          if (drag) {
            if (index != null && index !== drag.current) setDrag({ ...drag, current: index });
            if (index != null) onHover(stepLabel(index));
            return;
          }
          if (event.pointerType === "mouse") onHover(index == null ? null : stepLabel(index));
        }}
        onPointerUp={() => {
          if (!drag) return;
          setDrag(null);
          if (single) onCommit(drag.current, drag.current);
          else onCommit(Math.min(drag.anchor, drag.current), Math.max(drag.anchor, drag.current));
        }}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => {
          if (!drag) onHover(null);
        }}
      >
        {[0, 1, 2, 3, 4].map((index) => {
          const on = shownLit != null && index >= shownLit[0] && index <= shownLit[1];
          const [tx, ty] = gaugePoint((GAUGE_R_IN + GAUGE_R_OUT) / 2, 180 - index * 36 - 18);
          const label = stepLabel(index);
          return (
            <g key={index}>
              <path
                d={gaugeNotchPath(index)}
                style={{ fill: on ? "color-mix(in srgb, var(--color-osu-pink) 55%, transparent)" : "rgb(255 255 255 / 0.06)" }}
              />
              {index === 2 ? (
                <circle cx={tx} cy={ty} r={2.6} className={on ? "fill-osu-l1" : "fill-osu-f1/60"} />
              ) : (
                <text
                  x={tx}
                  y={ty}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`pointer-events-none text-[13px] font-black ${on ? "fill-osu-l1" : "fill-osu-f1/60"}`}
                >
                  {DAN_STEP_SUFFIX[index - 2]}
                </text>
              )}
              {/* Keyboard path: each notch is a focusable button-like target. */}
              <path
                d={gaugeNotchPath(index)}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={label}
                aria-pressed={on}
                className="outline-none focus-visible:stroke-osu-pink-light"
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  onCommit(index, index);
                }}
              />
            </g>
          );
        })}
        {/* The badge is the hub; tapping it returns to the whole dan. */}
        <g
          role="button"
          tabIndex={0}
          aria-label={badgeLabel}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onReset}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            onReset();
          }}
          className="outline-none"
        >
          {src ? (
            <image href={src} x={GAUGE_CX - 22} y={GAUGE_CY - 40} width={44} height={44} preserveAspectRatio="xMidYMid meet" />
          ) : (
            <text x={GAUGE_CX} y={GAUGE_CY - 18} textAnchor="middle" dominantBaseline="central" className="fill-osu-l1 text-[18px] font-black">
              {badgeLabel}
            </text>
          )}
        </g>
      </svg>
      {/* The needle is HTML over the arc, not SVG: a transform on an HTML
          layer animates on the compositor and keeps swinging through
          main-thread work, where an SVG transform stalls. It pivots on the
          hub and runs from the badge out to the arc; it fades out on a
          whole dan. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-0 w-0"
        style={{
          left: GAUGE_CX * scale,
          top: GAUGE_CY * scale,
          transform: `rotate(${90 - (needleDeg ?? 90)}deg)`,
          opacity: needleDeg == null ? 0 : 1,
          transition: "transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 180ms",
          willChange: "transform",
        }}
      >
        <div
          className="absolute rounded-full bg-osu-pink-light"
          style={{
            left: -2,
            width: 4,
            top: -(GAUGE_R_IN - 3) * scale,
            height: (GAUGE_R_IN - 3 - 42) * scale,
          }}
        />
      </div>
    </div>
  );
}

// A step's mark beside a badge: the suffix, or a dot for the plain step.
function DanStepMark({ step }: { step: number }) {
  return step === 0
    ? <span className="-ml-0.5 h-1 w-1 rounded-full bg-current" />
    : <span className="-ml-1 text-[12px] font-black">{DAN_STEP_SUFFIX[step]}</span>;
}

// The greek badge webps run up to ~130KB each; fetching and decoding them the
// moment the sheet first slides in is a visible stutter on phones. Warm the
// whole ladder off the critical path instead (idle time, once per src).
const warmedDanArt = new Set<string>();
function warmDanBadgeArt(context: DanScaleContext) {
  for (const row of danLadderRows(context)) {
    for (const level of row) {
      const src = danScaleImage(level, context);
      if (!src || warmedDanArt.has(src)) continue;
      warmedDanArt.add(src);
      const img = new Image();
      img.src = src;
      img.decode?.().catch(() => {});
    }
  }
}

// A selected dan at chip scale for the collapsed trigger.
function DanMini({ level, context }: { level: number; context: DanScaleContext }) {
  const src = danScaleImage(level, context);
  const label = danScaleLabel(level, context);
  return src ? (
    <img src={src} alt={label} className="h-5 w-5 shrink-0 object-contain" loading="lazy" />
  ) : (
    <span className="text-[11px] font-black leading-none text-osu-l1">{label}</span>
  );
}

// Closes an open panel on a press outside its root or on Escape.
function usePopoverDismiss(open: boolean, rootRef: React.RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, rootRef]);
}

// A filter chip that opens a floating panel anchored under it, overlay-style
// so the filter row never grows. Shared by the dan and MSD pickers.
function FilterPopover({ active, trigger, children }: { active: boolean; trigger: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // The trigger sits late in the filter row, so on a narrow desktop (1272px
  // was the reported one) a left-anchored panel runs off the right edge and
  // its far controls become unclickable. Measure once per open and slide the
  // panel back inside, never past the left edge.
  const [shift, setShift] = useState(0);

  useLayoutEffect(() => {
    if (!open) {
      setShift(0);
      return;
    }
    const measure = () => {
      const anchor = rootRef.current;
      const panel = popRef.current;
      if (!anchor || !panel) return;
      const anchorLeft = anchor.getBoundingClientRect().left;
      const margin = 8;
      // offsetWidth ignores the translate we apply, so this stays stable.
      const overhang = window.innerWidth - margin - panel.offsetWidth - anchorLeft;
      setShift(Math.round(Math.max(margin - anchorLeft, Math.min(0, overhang))));
    };
    measure();
    window.addEventListener("resize", measure);
    // Picking a value inside widens the trigger ("Any" -> "Overall 26.5+"),
    // which can wrap the row and move the trigger without any window resize;
    // a shift kept from before pushed the panel off the left edge.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const element of [rootRef.current, popRef.current, document.body]) if (element) observer?.observe(element);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [open]);

  usePopoverDismiss(open, rootRef, () => setOpen(false));

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex min-w-[84px] items-center justify-between gap-2 rounded-md px-3 py-1.5 text-[12.5px] font-bold cursor-pointer transition-colors duration-150"
        style={{
          background: open ? "color-mix(in srgb, var(--color-osu-pink) 12%, transparent)" : "transparent",
          color: ACCENT_CHIP_TEXT,
          boxShadow: accentChipRing(open ? 90 : active ? 65 : 35),
        }}
      >
        {trigger}
        <svg
          viewBox="0 0 20 20"
          fill="currentColor"
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <path d="M5.25 7.5 10 12.25 14.75 7.5H5.25Z" />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          className="absolute left-0 top-[calc(100%+6px)] z-30 w-max max-w-[min(440px,92vw)] rounded-lg bg-osu-b4 p-3 ring-1 ring-white/10 shadow-xl"
          style={shift ? { transform: `translateX(${shift}px)` } : undefined}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// Estimated-dan filter. Collapsed it is a plain chip showing the selection
// (badge art, or "Any"); clicking opens the badge wall as a floating panel.
// The mobile sheet renders the wall inline instead (inline prop): it is a
// vertical surface where the wall fits naturally and a flyout would clip its
// scroll.
function DanPicker({ ui, apply, inline = false }: { ui: MapSearchUiState; apply: ApplyFn; inline?: boolean }) {
  const context = danSliderContext(ui);
  const selection = ui.danMin != null && ui.danMax != null ? { lo: ui.danMin, hi: ui.danMax } : null;
  const [tabId, setTabId] = useState(() => (danSelectionGroup(ui) ?? danLadderGroups(ui).find((group) => group.ln === danLnOn(ui)) ?? danLadderGroups(ui)[0]).id);
  if (inline) return <DanBadgeWall ui={ui} apply={apply} tabId={tabId} setTabId={setTabId} />;
  // Whole dans keep the bare badges; once a bound has a step both ends show
  // theirs, so "Gamma--" alone reads as one badge with its mark.
  const stepped = ui.danMinStep != null || ui.danMaxStep != null;
  const loStep = stepped ? ui.danMinStep ?? -2 : 0;
  const hiStep = stepped ? ui.danMaxStep ?? 2 : 0;
  return (
    <FilterPopover
      active={selection != null}
      trigger={selection ? (
        <span className="inline-flex items-center gap-1.5">
          <DanMini level={selection.lo} context={context} />
          {stepped && <DanStepMark step={loStep} />}
          {(selection.hi !== selection.lo || loStep !== hiStep) && (
            <>
              <span className="text-[10px] opacity-70"><Trans>to</Trans></span>
              <DanMini level={selection.hi} context={context} />
              {stepped && <DanStepMark step={hiStep} />}
            </>
          )}
        </span>
      ) : (
        <span><Trans>Any</Trans></span>
      )}
    >
      <DanBadgeWall ui={ui} apply={apply} tabId={tabId} setTabId={setTabId} />
    </FilterPopover>
  );
}

const LN_AXIS_META = PATTERN_RATING_META.find((meta) => meta.key === "ln");
function msdFilterMeta(skillsets: typeof MSD_SKILLSET_META) {
  const meta = Object.fromEntries([OVERALL_AXIS_META, ...skillsets].map((entry) => [entry.key, entry]));
  if (LN_AXIS_META) meta.LN = LN_AXIS_META;
  return meta;
}
const MSD_FILTER_META = msdFilterMeta(MSD_SKILLSET_META);
// Prism's names (Chordstream, Bracket, Jack, Delay) for a 6K-8K key facet.
const PRISM_MSD_FILTER_META = msdFilterMeta(msdSkillsetMeta(7));
// A key's chip: Prism's name and colour for the Prism keys and on a 6K-8K
// facet, MinaCalc's otherwise.
const msdFilterMetaFor = (keys: readonly string[]) => (key: string): SkillAxisMeta | undefined =>
  (isPrismKeyFacet(keys) || isPrismOnlyMsdKey(key) ? PRISM_MSD_FILTER_META : MSD_FILTER_META)[MSD_FILTER_SKILLSET[key]];

function formatMsd(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

// The skillset a picked Skill tile reads most directly, so opening the MSD
// panel with Jack on lands on Jackspeed rather than Overall.
const SKILL_MSD_FOCUS: Record<string, string> = {
  speed: "stream",
  stamina: "stamina",
  tech: "technical",
  jack: "jackspeed",
  stream: "stream",
};
// The same on a 6K-8K key facet, where Prism folds Stream and JackSpeed into
// Chordstream and Jack and rates Delay instead of Stamina.
const PRISM_SKILL_MSD_FOCUS: Record<string, string> = {
  speed: "speed",
  tech: "technical",
  jack: "jack",
  stream: "chordstream",
};

function msdRangeText(range: { min: number; max: number }): string {
  const { min, max } = range;
  if (min > 0 && max > 0) return `${formatMsd(min)}–${formatMsd(max)}`;
  return min > 0 ? `${formatMsd(min)}+` : `≤ ${formatMsd(max)}`;
}

function msdSkin(color: string, typeHint: string): RangePillSkin {
  const share = (value: number) => Math.round(30 + (Math.max(0, Math.min(MSD_FILTER_MAX, value)) / MSD_FILTER_MAX) * 70);
  return {
    // Faint at the easy end, the skillset's full colour at the top.
    gradient: (from, to) =>
      `linear-gradient(90deg, color-mix(in srgb, ${color} ${share(from)}%, #2a2233), color-mix(in srgb, ${color} ${share(to)}%, #2a2233))`,
    format: formatMsd,
    valueText: formatMsd,
    textColor: (center) => (center >= 22 ? "hsl(0, 0%, 8%)" : "hsl(0, 0%, 94%)"),
    labelColor: () => color,
    bucket: 1,
    decorations: /msd/gi,
    placeholder: "24-28",
    typeHint,
  };
}

// Pick a skillset, then set its range on one wide pill. Skillsets that
// already carry a range say so on their chip; every set range must hold.
function MsdPanel({ ui, apply }: { ui: MapSearchUiState; apply: ApplyFn }) {
  const { t, i18n } = useLingui();
  const active = activeMsdKeys(ui.msd);
  const keys = msdFilterKeysFor(ui.keys);
  const metaFor = msdFilterMetaFor(ui.keys);
  const [focus, setFocus] = useState<string>(() => {
    if (active.length > 0) return active[0];
    const focusMap = isPrismKeyFacet(ui.keys) ? PRISM_SKILL_MSD_FOCUS : SKILL_MSD_FOCUS;
    const skill = ui.skills.find((id) => focusMap[id]);
    if (skill) return focusMap[skill];
    return ui.patterns.includes("ln") ? "ln" : "overall";
  });
  const labelFor = (key: string) => {
    const meta = metaFor(key);
    return meta ? i18n._(meta.labelMsg) : key;
  };
  const focusColor = metaFor(focus)?.color ?? "#c9cfdd";
  const range = ui.msd[focus] ?? { min: 0, max: 0 };
  const setRange = (key: string, min: number, max: number) => {
    const next = { ...ui.msd };
    if (min > 0 || max > 0) next[key] = { min, max };
    else delete next[key];
    apply({ msd: next, page: 0 });
  };
  return (
    <div className="flex w-full flex-col gap-3 sm:w-[400px]">
      <div className="flex flex-wrap gap-1.5">
        {keys.map((key) => {
          const color = metaFor(key)?.color ?? "#c9cfdd";
          const set = ui.msd[key] && (ui.msd[key].min > 0 || ui.msd[key].max > 0);
          const focused = key === focus;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFocus(key)}
              aria-pressed={focused}
              className="rounded-md px-2.5 py-1 text-[12px] font-bold tabular-nums cursor-pointer transition-colors duration-100 hover:brightness-110"
              style={
                set
                  ? { background: color, color: "#11111a", boxShadow: focused ? "0 0 0 2px rgba(255,255,255,0.7)" : undefined }
                  : { color, boxShadow: `inset 0 0 0 1.5px ${color}${focused ? "" : "59"}`, background: focused ? `${color}1f` : "transparent" }
              }
            >
              {labelFor(key)}
              {set ? ` ${msdRangeText(ui.msd[key])}` : ""}
            </button>
          );
        })}
      </div>
      <div className="border-t border-white/[0.07] pt-3">
        <RangePill
          key={focus}
          lo={0}
          hi={MSD_FILTER_MAX}
          min={range.min}
          max={range.max}
          step={0.5}
          ariaLabel={labelFor(focus)}
          skin={msdSkin(focusColor, t`Type a range: 24-28, 30+, <20`)}
          onChange={(min, max) => setRange(focus, min, max)}
          heading={<span className="text-[15px] font-bold" style={{ color: focusColor }}>{labelFor(focus)}</span>}
          valueClassName="text-[15px]"
        />
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-osu-f1" aria-hidden="true">
          {[0, 10, 20, 30, 40].map((tick) => <span key={tick}>{tick}</span>)}
        </div>
      </div>
    </div>
  );
}

function MsdPicker({ ui, apply }: { ui: MapSearchUiState; apply: ApplyFn }) {
  const { i18n } = useLingui();
  const active = activeMsdKeys(ui.msd);
  let summary: ReactNode = <Trans>Any</Trans>;
  if (active.length === 1) {
    const key = active[0];
    const meta = msdFilterMetaFor(ui.keys)(key);
    summary = `${meta ? i18n._(meta.labelMsg) : key} ${msdRangeText(ui.msd[key])}`;
  } else if (active.length > 1) {
    const count = active.length;
    summary = <Trans>{count} skillsets</Trans>;
  }
  return (
    <FilterPopover active={active.length > 0} trigger={<span className="tabular-nums">{summary}</span>}>
      <MsdPanel ui={ui} apply={apply} />
    </FilterPopover>
  );
}

// The mobile toolbar's Filters trigger plus its bottom sheet. The open state
// lives here, not in MapSearchSection, so toggling the sheet re-renders only
// this control and not the card grid behind it (the other half of the phone
// open/close jank).
function MobileFilters({
  ui,
  apply,
  onClear,
  hasActiveFilters,
  collapsedFilterCount,
  resultsLabel,
  showDan,
}: {
  ui: MapSearchUiState;
  apply: ApplyFn;
  onClear: () => void;
  hasActiveFilters: boolean;
  collapsedFilterCount: number;
  resultsLabel: string;
  showDan: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-[12.5px] font-semibold cursor-pointer transition-colors bg-osu-b4 text-osu-l2 hover:bg-osu-b3 hover:text-osu-l1"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
          <path d="M3 6h18M7 12h10M10 18h4" />
        </svg>
        <Trans>Filters</Trans>
        {collapsedFilterCount > 0 && (
          <span className="rounded-full bg-osu-pink px-1.5 text-[10px] font-bold leading-4 text-white tabular-nums">
            {collapsedFilterCount}
          </span>
        )}
      </button>
      <MobileFilterSheet
        open={open}
        onClose={() => setOpen(false)}
        ui={ui}
        apply={apply}
        onClear={onClear}
        hasActiveFilters={hasActiveFilters}
        resultsLabel={resultsLabel}
        showDan={showDan}
      />
    </>
  );
}

// Bottom sheet holding the secondary filters on phones. Filters apply live (the
// dimmed grid updates behind the scrim); the pink button just closes the sheet.
// The sheet stays mounted across open/close (translated offscreen, inert) so a
// toggle only moves an existing compositor layer instead of mounting the badge
// wall and sliders mid-animation, which dropped frames on phones.
function MobileFilterSheet({
  open,
  onClose,
  ui,
  apply,
  onClear,
  hasActiveFilters,
  resultsLabel,
  showDan,
}: {
  open: boolean;
  onClose: () => void;
  ui: MapSearchUiState;
  apply: ApplyFn;
  onClear: () => void;
  hasActiveFilters: boolean;
  resultsLabel: string;
  showDan: boolean;
}) {
  const { t } = useLingui();
  // The sheet is always mounted (see above) and portals into document.body,
  // which the app hydrates as part of the whole document (hydrateRoot(document)
  // in client.tsx). A `typeof document` guard alone would render nothing on the
  // server but a real <div> on the very first client render, so React would find
  // an element the server HTML never had and throw out the SSR tree (#418, the
  // top error on /maps). Gating on mount keeps the first client render matching
  // the server; the portal then appears a tick later, still long before any open.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Swipe-to-dismiss, mirroring the random-tab filter sheet in maps.tsx: the
  // open/close slide is a CSS transition (compositor thread, buttery on phones),
  // and the transition only switches off while a finger is actively dragging.
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const dragStartYRef = useRef(0);
  const handleDragStart = (e: React.TouchEvent) => {
    dragStartYRef.current = e.touches[0].clientY;
    setIsDragging(true);
    setDragOffset(0);
  };
  const handleDragMove = (e: React.TouchEvent) => {
    setDragOffset(Math.max(0, e.touches[0].clientY - dragStartYRef.current));
  };
  const handleDragEnd = () => {
    setIsDragging(false);
    if (dragOffset > 100) onClose();
    setDragOffset(0);
  };
  useEffect(() => {
    if (open) setDragOffset(0);
  }, [open]);

  // Pre-fetch/decode the badge art for the ladders the sheet would show, so
  // the first open animates over already-decoded images. The contexts join to
  // a string so the effect keys on the value, not the array identity.
  const danContexts = showDan ? danLadderGroups(ui).map((group) => group.context).join(" ") : "";
  useEffect(() => {
    if (!danContexts) return;
    const warm = () => {
      for (const context of danContexts.split(" ")) warmDanBadgeArt(context as DanScaleContext);
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(warm, 300);
    return () => window.clearTimeout(timer);
  }, [danContexts]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useBodyScrollLock(open);

  if (!mounted) return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[120] sm:hidden ${open ? "" : "pointer-events-none"}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className="absolute inset-0 bg-black/70 transition-opacity duration-200"
        style={{ opacity: open ? Math.max(0, 1 - dragOffset / 260) : 0 }}
        onClick={onClose}
      />
      <div
        className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-2xl bg-osu-b5 ring-1 ring-white/10"
        style={{
          transform: open ? `translateY(${dragOffset}px)` : "translateY(100%)",
          // Hidden outright once closed so the mobile URL-bar collapse can't
          // reveal its top edge mid-scroll (translateY(100%) alone leaves the
          // edge flush with the viewport bottom); the hide waits out the
          // slide-down so the close still animates.
          visibility: open ? "visible" : "hidden",
          transition: isDragging
            ? "none"
            : open
              ? "transform 0.3s cubic-bezier(0.32, 0.72, 0, 1)"
              : "transform 0.3s cubic-bezier(0.32, 0.72, 0, 1), visibility 0s linear 0.3s",
          willChange: "transform",
        }}
      >
        <div
          className="shrink-0 cursor-grab touch-none pt-2 active:cursor-grabbing"
          onTouchStart={handleDragStart}
          onTouchMove={handleDragMove}
          onTouchEnd={handleDragEnd}
          onTouchCancel={handleDragEnd}
        >
          <div className="mx-auto h-1 w-9 rounded-full bg-osu-b3" aria-hidden="true" />
          <span className="block px-4 pt-2 text-[13px] font-bold text-osu-l1"><Trans>Filters</Trans></span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3.5">
          <KeysChips ui={ui} apply={apply} inline />
          <StatusChips ui={ui} apply={apply} />
          <StarSlider ui={ui} apply={apply} />
          {showDan ? (
            <ChipGroup label={t`Dan (est.)`}>
              <DanPicker ui={ui} apply={apply} inline />
            </ChipGroup>
          ) : null}
          <ChipGroup label={t`Rating`}>
            <MsdPanel ui={ui} apply={apply} />
          </ChipGroup>
          <BpmSlider ui={ui} apply={apply} heading={<FilterHeading>{t`BPM`}</FilterHeading>} />
          <LengthSlider ui={ui} apply={apply} heading={<FilterHeading>{t`Length`}</FilterHeading>} />
          <OdSlider ui={ui} apply={apply} heading={<FilterHeading>{t`OD`}</FilterHeading>} />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-osu-b3/20 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClear}
            disabled={!hasActiveFilters}
            className={`text-[12px] transition-colors ${
              hasActiveFilters ? "text-osu-f1 hover:text-osu-pink-light cursor-pointer" : "text-osu-f1/40 cursor-default"
            }`}
          >
            <Trans>Clear all</Trans>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-osu-pink px-4 py-2 text-[12.5px] font-bold text-white hover:bg-osu-pink-light transition-colors cursor-pointer"
          >
            {resultsLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function MapSearchSection({ state, onChange, liveBackendEnabled }: Props) {
  const { t, i18n } = useLingui();
  const noDans = useNoDans();
  // Local source of truth so a tap updates the grid on the same frame; the URL
  // still syncs underneath (shareable links, back/forward) without gating the fetch.
  const [ui, setUi] = useState<MapSearchUiState>(state);
  const [searchInput, setSearchInput] = useState(state.q);
  const [result, setResult] = useState<LiveMapSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveMapSearchEntry | null>(null);
  // "Add map" on an id or link the catalog lacks: the set read from osu!,
  // shown in place of the empty result for that query while its diffs fill in.
  const [addState, setAddState] = useState<{ q: string; status: "adding" | "missing" | "error" | "busy" } | null>(null);
  const [added, setAdded] = useState<{ q: string; setId: number } | null>(null);
  const addedLoad = useMapSetLoad(added?.setId);
  // Shared audio for the per-card preview buttons; one card playing at a time.
  const preview = useMapPreviewAudio();
  const { stop: stopPreview } = preview;
  const lastResultRef = useRef<LiveMapSearchResult | null>(null);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  // Keys we've pushed to the URL but not yet seen echo back, so a stale echo from
  // a rapid tap sequence can't revert a newer local state.
  const pendingKeys = useRef<Set<string>>(new Set());

  // Adopt genuine external navigations (back/forward, clear, the post-hydration
  // sort restore); skip our own echoes. This runs during render (the adjust-
  // state-on-prop-change pattern) rather than in an effect: an effect adopts a
  // commit late, and anything keyed on `ui` in that gap (the fetch below)
  // fires with filters that are about to be superseded.
  const [adoptedState, setAdoptedState] = useState(state);
  if (state !== adoptedState) {
    setAdoptedState(state);
    const key = stateKey(state);
    if (!pendingKeys.current.has(key) && key !== stateKey(ui)) {
      setUi(state);
      setSearchInput(state.q);
    }
  }
  // Echo bookkeeping waits for the render that observed the prop change (a
  // render-phase mutation would misbehave under StrictMode's double render):
  // our own pushes retire as they echo back, and a genuine external navigation
  // moots whatever else was still pending.
  useEffect(() => {
    if (!pendingKeys.current.delete(stateKey(state))) pendingKeys.current.clear();
  }, [state]);

  // Filter changes apply instantly to local state, then sync to the URL.
  const apply = (patch: Partial<MapSearchUiState>) => {
    const next = { ...uiRef.current, ...patch };
    uiRef.current = next;
    pendingKeys.current.add(stateKey(next));
    setUi(next);
    onChange(patch);
  };

  useEffect(() => {
    if (!noDans || (uiRef.current.danMin == null && uiRef.current.danMax == null)) return;
    apply({ danMin: null, danMax: null, danMinStep: null, danMaxStep: null, danKeys: null, page: 0 });
    // `apply` intentionally follows the latest local UI through uiRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noDans]);

  // Free text is debounced so we don't refetch per keystroke.
  useEffect(() => {
    if (searchInput === ui.q) return;
    const timer = window.setTimeout(() => apply({ q: searchInput, page: 0 }), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput, ui.q]);

  const requestKey = useMemo(
    () => JSON.stringify([ui, noDans]),
    [ui, noDans],
  );

  // On a cold load the first client render must keep the SSR default sort; a
  // saved preference only lands afterwards (the post-hydration restore in
  // maps.tsx). If one is about to, a fetch now would be superseded the moment
  // the restore lands, so the first fetch waits for the restored sort (and Vibro chip) to reach
  // `ui`. Reading localStorage in the initializer is hydration-safe: the flag
  // only gates the fetch effect and never changes rendered output.
  const [awaitingSavedSort, setAwaitingSavedSort] = useState(() => savedSearchSortToRestore(state) || savedSearchVibroToRestore(state.vibro));
  useEffect(() => {
    if (!awaitingSavedSort) return;
    if (!savedSearchSortToRestore(ui) && !savedSearchVibroToRestore(ui.vibro)) {
      setAwaitingSavedSort(false);
      return;
    }
    const timer = window.setTimeout(() => setAwaitingSavedSort(false), SAVED_SORT_RESTORE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingSavedSort, requestKey]);

  // A filter/page change swaps the grid out from under the playing card.
  useEffect(() => {
    stopPreview();
  }, [requestKey, stopPreview]);

  useEffect(() => {
    if (!liveBackendEnabled) {
      setLoading(false);
      setError(t`Search is unavailable right now. Try again in a bit.`);
      return;
    }
    if (awaitingSavedSort) return;
    let cancelled = false;
    // A superseded search is cancelled, not just ignored: the backend drops
    // a search nobody is waiting on instead of running it ahead of this one.
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchLiveMapSearch({
      q: ui.q,
      keys: ui.keys,
      keysExclude: ui.keysExclude,
      statuses: ui.statuses,
      statusesExclude: ui.statusesExclude,
      patterns: ui.patterns,
      patternsExclude: ui.patternsExclude,
      skills: ui.skills,
      skillsExclude: ui.skillsExclude,
      vibro: ui.vibro,
      rate: ui.rate,
      starScale: ui.starScale,
      msd: serializeMsdRanges(ui.msd),
      starMin: ui.starMin > 0 ? ui.starMin : null,
      starMax: ui.starMax > 0 ? ui.starMax : null,
      bpmMin: ui.bpmMin > 0 ? ui.bpmMin : null,
      bpmMax: ui.bpmMax > 0 ? ui.bpmMax : null,
      odMin: ui.odMin > 0 ? ui.odMin : null,
      odMax: ui.odMax > 0 ? ui.odMax : null,
      lenMin: ui.lenMin > 0 ? ui.lenMin : null,
      lenMax: ui.lenMax > 0 ? ui.lenMax : null,
      lnMin: ui.lnMin > 0 ? ui.lnMin : null,
      lnMax: ui.lnMax > 0 ? ui.lnMax : null,
      danMin: noDans ? null : ui.danMin,
      danMax: noDans ? null : ui.danMax,
      danMinStep: noDans ? null : ui.danMinStep,
      danMaxStep: noDans ? null : ui.danMaxStep,
      danKeys: noDans ? null : ui.danKeys,
      danLn: noDans ? null : danLnOn(ui),
      country: null,
      sort: ui.sort,
      dir: ui.dir,
      page: ui.page,
      pageSize: SEARCH_PAGE_SIZE,
    }, controller.signal)
      .then((data) => {
        if (cancelled) return;
        setResult(data);
        lastResultRef.current = data;
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(t`Couldn't load search results. Try again.`);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, liveBackendEnabled, awaitingSavedSort]);

  const fetchedItems = result?.items ?? lastResultRef.current?.items ?? [];
  // The search answer is cached for a short while server-side, so a set just
  // added is shown from the add itself rather than by searching again.
  const addedEntry = added && added.q === ui.q && (addedLoad?.status === "filling" || addedLoad?.status === "done") ? addedLoad.entry : null;
  const items = useMemo(
    () => (fetchedItems.length === 0 && addedEntry ? [addedEntry] : fetchedItems),
    [fetchedItems, addedEntry],
  );
  // Skip order for the preview player: the grid as shown.
  const previewTracks = useMemo(() => items.map(toPreviewTrack), [items]);
  const total = fetchedItems.length === 0 && addedEntry ? 1 : result?.total ?? lastResultRef.current?.total ?? 0;
  // The backend stops counting at its cap; render the honest "5,000+".
  const totalCapped = (result ?? lastResultRef.current)?.totalCapped === true;
  const totalLabel = `${formatNumber(total)}${totalCapped ? "+" : ""}`;
  const totalPages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const effectiveError = liveBackendEnabled ? error : t`Search is unavailable right now. Try again in a bit.`;
  const hasLoadedResult = result !== null || lastResultRef.current !== null;
  const showLoadingSkeleton = !effectiveError && liveBackendEnabled && (loading || !hasLoadedResult) && items.length === 0;
  // No "updating" suffix while refreshing: the label sits next to a flex-1
  // input, so any width change resizes the search bar. It dims instead.
  const countLabel = showLoadingSkeleton ? t`Loading maps...` : t`${totalLabel} maps`;
  const countRefreshing = loading && hasLoadedResult;

  // A stale ?page= past the last page (a shrunken result set, an old link)
  // renders an empty board: snap back to the last real page once results are
  // in. Mirrors the browse tabs' overflow correction in maps.tsx.
  useEffect(() => {
    if (loading || !hasLoadedResult || items.length > 0) return;
    if (ui.page >= totalPages && ui.page > 0) apply({ page: totalPages - 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, hasLoadedResult, items.length, ui.page, totalPages]);

  const hasNonTextFilters =
    ui.keys.length > 0 ||
    ui.keysExclude.length > 0 ||
    ui.statuses.length > 0 ||
    ui.statusesExclude.length > 0 ||
    ui.patterns.length > 0 ||
    ui.patternsExclude.length > 0 ||
    ui.skills.length > 0 ||
    ui.skillsExclude.length > 0 ||
    activeMsdKeys(ui.msd).length > 0 ||
    ui.rate !== "" || ui.starScale !== "" || ui.starMin > 0 || ui.starMax > 0 ||
    ui.bpmMin > 0 || ui.bpmMax > 0 ||
    ui.odMin > 0 || ui.odMax > 0 ||
    ui.lenMin > 0 || ui.lenMax > 0 ||
    ui.lnMin > 0 || ui.lnMax > 0 ||
    (!noDans && (ui.danMin != null || ui.danMax != null));
  const hasActiveFilters = ui.q.trim() !== "" || hasNonTextFilters;

  // A lone link or id with nothing else set, which names a map to fetch.
  const addQuery = ui.q.trim();
  const canAddMap = !hasNonTextFilters && (
    /^\d{4,10}$/.test(addQuery)
    || /^(id|set)=\d+$/i.test(addQuery)
    || /ppy\.sh\/(beatmapsets|beatmaps|b|s)\/\d+/i.test(addQuery)
  );
  const addStatus = addState && addState.q === ui.q ? addState.status : null;
  const addMap = () => {
    const q = ui.q;
    setAddState({ q, status: "adding" });
    loadMapSet(q.trim())
      .then((entry) => {
        if (!entry) {
          setAddState({ q, status: "missing" });
          return;
        }
        setAddState(null);
        setAdded({ q, setId: entry.beatmapsetId });
        stopPreview();
        setDetail(entry);
      })
      .catch((error: unknown) => setAddState({ q, status: error instanceof MapSetBusyError ? "busy" : "error" }));
  };

  // How many collapsed filters are active, for the mobile toggle's badge.
  // Skills and patterns stay visible above the toggle, so they don't count.
  const collapsedFilterCount =
    ui.keys.length + ui.keysExclude.length +
    ui.statuses.length + ui.statusesExclude.length +
    (ui.rate !== "" || ui.starScale !== "" || ui.starMin > 0 || ui.starMax > 0 ? 1 : 0) +
    (ui.bpmMin > 0 || ui.bpmMax > 0 ? 1 : 0) +
    (ui.odMin > 0 || ui.odMax > 0 ? 1 : 0) +
    (ui.lenMin > 0 || ui.lenMax > 0 ? 1 : 0) +
    (!noDans && (ui.danMin != null || ui.danMax != null) ? 1 : 0) +
    activeMsdKeys(ui.msd).length;

  // The sort table is module-scope descriptors; resolve it once per locale.
  const sortOptions = useMemo(
    () => SORT_OPTIONS.map((option) => ({ id: option.id, label: i18n._(option.label) })),
    [i18n],
  );

  const clearFilters = () => {
    setSearchInput("");
    apply({
      q: "", keys: [], keysExclude: [], statuses: [], statusesExclude: [], patterns: [], patternsExclude: [],
      skills: [], skillsExclude: [], msd: {},
      rate: "", starScale: "", starMin: 0, starMax: 0, bpmMin: 0, bpmMax: 0, odMin: 0, odMax: 0, lenMin: 0, lenMax: 0, lnMin: 0, lnMax: 0,
      danMin: null, danMax: null, danMinStep: null, danMaxStep: null, danKeys: null, danLn: null,
      page: 0,
    });
  };

  return (
    <div className="bg-osu-b5 min-h-[60vh]">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-5 py-4 flex flex-col gap-4">
        {/* Search bar */}
        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-osu-f1/50">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t`Search title, artist, mapper, or filter: keys=7 stars>5 status=ranked`}
              aria-label={t`Search maps`}
              className={`w-full bg-osu-b4 border border-osu-b3/30 rounded-lg pl-10 py-2.5 text-[14px] text-osu-l1 placeholder:text-osu-f1/55 focus:outline-none focus:border-osu-pink/50 transition-colors ${searchInput ? "pr-10" : "pr-3"}`}
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                aria-label={t`Clear search`}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-md text-osu-f1/55 hover:text-osu-l1 hover:bg-osu-b3 transition-colors cursor-pointer"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
          <span
            className={`shrink-0 text-[12px] text-osu-f1 tabular-nums transition-opacity duration-150 ${countRefreshing ? "opacity-45" : ""}`}
            role="status"
            aria-live="polite"
          >
            {countLabel}
          </span>
        </div>

        {/* One grid from 1140px: the first column fits the skillset and status
            chips, the other three split the rest between keymode, dan and MSD,
            with the four sliders below them. The keymode column never drops
            under its three chips, or a wider skill column (the Patterns count
            badge) pushes Other onto a second line. Narrower, the cells wrap. */}
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4 min-[1140px]:grid min-[1140px]:grid-cols-[auto_minmax(12rem,1fr)_repeat(2,minmax(0,1fr))]">
          {/* Skill: the headline filter, the dan tiles plus LN and the finer patterns */}
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55"><Trans>Skill</Trans></span>
            </div>
            <SkillPicker
              skills={ui.skills}
              skillsExcluded={ui.skillsExclude}
              onToggleSkill={(skill, reverse) => {
                const next = cycleFacet(ui.skills, ui.skillsExclude, skill, reverse);
                apply({ skills: next.includes, skillsExclude: next.excludes, page: 0 });
              }}
              patterns={ui.patterns}
              patternsExcluded={ui.patternsExclude}
              keys={ui.keys}
              onTogglePattern={(pattern, reverse) => {
                const next = cycleFacet(ui.patterns, ui.patternsExclude, pattern, reverse);
                apply({ patterns: next.includes, patternsExclude: next.excludes, page: 0 });
              }}
              lnShare={{ min: ui.lnMin, max: ui.lnMax }}
              onLnShareChange={(min, max) => apply({ lnMin: min, lnMax: max, page: 0 })}
            />
          </div>
          <div className="hidden sm:block">
            <KeysChips ui={ui} apply={apply} />
          </div>
          {/* Dan and MSD stay together while the row wraps; on the grid
              each takes its own column. */}
          <div className="hidden gap-x-8 sm:max-[1139px]:flex min-[1140px]:contents">
            {!noDans ? (
              <div>
                <ChipGroup label={t`Dan (est.)`}>
                  <DanPicker ui={ui} apply={apply} />
                </ChipGroup>
              </div>
            ) : null}
            <div className={noDans ? "min-[1140px]:col-start-4" : ""}>
              <ChipGroup label={t`Rating`}>
                <MsdPicker ui={ui} apply={apply} />
              </ChipGroup>
            </div>
          </div>

          {/* Mobile toolbar: secondary filters collapse behind a toggle, sort is a dropdown */}
          <div className="flex basis-full items-center gap-2 sm:hidden">
            <MobileFilters
              ui={ui}
              apply={apply}
              onClear={clearFilters}
              hasActiveFilters={hasActiveFilters}
              collapsedFilterCount={collapsedFilterCount}
              resultsLabel={t`Show ${totalLabel} maps`}
              showDan={!noDans}
            />
            <div className="ml-auto">
              <SortSelect options={sortOptions} value={ui.sort} onChange={(id) => apply({ sort: id, page: 0 })} />
            </div>
            <DirButton dir={ui.dir} onToggle={() => apply({ sort: ui.sort, dir: ui.dir === "asc" ? "desc" : "asc", page: 0 })} />
          </div>

          {/* Secondary filters: inline on sm+, in the bottom sheet on phones */}
          <div className="hidden sm:block">
            <StatusChips ui={ui} apply={apply} />
          </div>
          {/* On the grid the four sliders share the three columns right of
              status, so they stay on one row. Difficulty gets a wider share
              for the osu!/Sunny and HT/DT switches in its heading. */}
          <div className="hidden basis-full gap-x-8 sm:max-[1139px]:flex min-[1140px]:col-span-3 min-[1140px]:grid min-[1140px]:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]">
            <div className="min-w-0 flex-[1.5]">
              <StarSlider ui={ui} apply={apply} />
            </div>
            <div className="min-w-0 flex-1">
              <BpmSlider ui={ui} apply={apply} heading={<FilterHeading>{t`BPM`}</FilterHeading>} />
            </div>
            <div className="min-w-0 flex-1">
              <LengthSlider ui={ui} apply={apply} heading={<FilterHeading>{t`Length`}</FilterHeading>} />
            </div>
            <div className="min-w-0 flex-1">
              <OdSlider ui={ui} apply={apply} heading={<FilterHeading>{t`OD`}</FilterHeading>} />
            </div>
          </div>
        </div>

        {/* Sort + actions (desktop; phones sort from the toolbar above). Plain
            text links like osu-web's listing: the active sort is white with a
            direction caret, and clicking it again flips the direction. */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-3 border-t border-osu-b3/15 pt-3.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-osu-f1/55"><Trans>Sort by</Trans></span>
            {sortOptions.map((option) => {
              const isActive = ui.sort === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() =>
                    isActive
                      ? apply({ sort: option.id, dir: ui.dir === "asc" ? "desc" : "asc", page: 0 })
                      : apply({ sort: option.id, page: 0 })
                  }
                  aria-pressed={isActive}
                  title={isActive ? t`Flip direction` : undefined}
                  className={`inline-flex items-center gap-1 text-[12.5px] font-semibold transition-colors cursor-pointer ${
                    isActive ? "text-white" : "text-osu-f1 hover:text-osu-pink-light"
                  }`}
                >
                  {option.label}
                  {isActive && (
                    <svg
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className={`h-3 w-3 text-osu-pink-light transition-transform duration-150 ${ui.dir === "asc" ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    >
                      <path d="M5.25 7.5 10 12.25 14.75 7.5H5.25Z" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
          {hasActiveFilters && (
            <button type="button" onClick={clearFilters} className="text-[12px] text-osu-f1 hover:text-osu-pink-light transition-colors cursor-pointer">
              <Trans>Clear all</Trans>
            </button>
          )}
        </div>

        {/* Results */}
        {effectiveError ? (
          <div className="py-16 text-center text-[13px] text-osu-f1">{effectiveError}</div>
        ) : showLoadingSkeleton ? (
          <div className="transition-opacity" aria-busy="true">
            <SearchCardGridSkeleton count={SEARCH_INITIAL_SKELETON_COUNT} />
          </div>
        ) : items.length === 0 && !loading && canAddMap ? (
          <AddMapPrompt status={addStatus} onAdd={addMap} />
        ) : items.length === 0 && !loading ? (
          <div className="py-16 text-center text-[13px] text-osu-f1"><Trans>No maps match these filters.</Trans></div>
        ) : (
          <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={loading}>
            <SearchCardGrid
              items={items}
              preview={preview}
              rate={ui.rate}
              starScale={ui.starScale}
              onOpen={(opened) => {
                // The detail modal has its own audio; don't play over it.
                stopPreview();
                setDetail(opened);
              }}
            />
            {totalPages > 1 && (
              <div
                className="sticky bottom-0 z-10 -mx-4 sm:-mx-5 mt-6 px-4 sm:px-5 py-2 bg-osu-b5/90 backdrop-blur-sm border-t border-osu-b3/30 [&>div]:!mt-0 relative after:absolute after:left-0 after:right-0 after:top-full after:h-4 after:bg-osu-b5/90 after:backdrop-blur-sm after:content-['']"
                style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom, 0px))" }}
              >
                <Pagination page={ui.page} totalPages={totalPages} onPageChange={(p) => apply({ page: p })} />
              </div>
            )}
          </div>
        )}
      </div>
      <MapDetailModal
        entry={detail}
        onClose={() => setDetail(null)}
        starScale={ui.starScale}
        initialRate={ui.rate === "ht" ? 0.75 : ui.rate === "dt" ? 1.5 : 1}
      />
      <MapPreviewPlayerBar preview={preview} tracks={previewTracks} clearsStickyBar={totalPages > 1} />
    </div>
  );
}
