/*
 * Etterna's results screen for an Etterna play, laid out as its default
 * Rebirth theme (MIT) lays out ScreenEvaluation: the same 1920x1080 ratios
 * (mainDisplay.lua, scoreBoard.lua, offsetplot.lua, judgmentBars.lua), colors
 * and text, scaled to the stage. Text is Darker Grotesque, the theme's font.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { StableOutroBackdrop, stableOutroContentStyle, useStableOutroPhase } from "./StableResultsScreen";
import {
  type ReplayEtternaStats,
  ETTERNA_JUDGMENT_COLORS,
  ETTERNA_JUDGMENT_NAMES,
  etternaAccuracyStats,
  etternaCalculatedStats,
  etternaClearType,
  etternaComboRuns,
  etternaDifficulty,
  etternaGrade,
  etternaJudgeScaleOf,
  etternaLifeRecord,
  etternaModifierString,
  etternaMsdColor,
  etternaOffsetColor,
  etternaPercentString,
  etternaPlotLines,
  etternaRateString,
  etternaScoreDate,
  floorTo,
} from "../../lib/etterna-results";

export interface EtternaResultsChart {
  title: string;
  artist: string;
  /** The pack the chart is in, when known. */
  pack: string | null;
  /** The converted chart's difficulty name (Beginner ... Challenge, Edit). */
  difficulty: string;
}

const W = 1920;
const H = 1080;
const FONT = "'Darker Grotesque', 'Aller', sans-serif";
/** The theme's bitmap fonts by cap height per unit of zoom: Common Large (48px) and Common Normal (24px). */
const LARGE_CAP = 49.5;
const NORMAL_CAP = 26;
/** Darker Grotesque's cap height over its em. */
const CAP_RATIO = 0.7;

const FRAME = { x: 94, y: 127, w: 1732, h: 885 };
const RIGHT_X = 775;
const RIGHT_W = 936;
const BAR = { x: 18, y: 428, w: 739, h: 44, step: 51 };
const BOTTOM_Y = 744;
const STAT_STEP = 105 / 4;
const PLOT = { x: 775, y: 564, w: 936, h: 304 };
const MAX_OFFSET = 180;

type Align = "left" | "right" | "center";

/**
 * Text placed the way an Etterna actor places it: x at its halign edge, y at
 * its valign edge (0 top, 0.5 middle, 1 bottom), sized by the font's cap height.
 */
/**
 * Etterna lays the screen out by ratios of its width and height but sizes text
 * by the height alone, so on a screen wider or narrower than 16:9 the layout
 * stretches and the text does not. This is the horizontal stretch to undo.
 */
const TextStretch = createContext(1);

function Label({ x, y, cap, align = "left", valign = 0.5, color = "#ffffff", maxWidth, children, style }: {
  x: number;
  y: number;
  cap: number;
  align?: Align;
  valign?: 0 | 0.5 | 1;
  color?: string;
  maxWidth?: number;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const unstretch = useContext(TextStretch);
  // maxwidth squeezes text to fit rather than cutting it.
  const textRef = useRef<HTMLDivElement>(null);
  const [squeeze, setSqueeze] = useState(1);
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || maxWidth == null) return;
    const natural = element.scrollWidth * unstretch;
    setSqueeze(natural > maxWidth ? maxWidth / natural : 1);
  });
  const fontSize = cap / CAP_RATIO;
  const lineHeight = cap * 1.45;
  const tx = align === "left" ? "0" : align === "right" ? "-100%" : "-50%";
  const ty = valign === 0 ? "0" : valign === 1 ? "-100%" : "-50%";
  return (
    <div
      ref={textRef}
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translate(${tx}, ${ty}) scaleX(${unstretch * squeeze})`,
        transformOrigin: `${align === "left" ? "0" : align === "right" ? "100%" : "50%"} 50%`,
        fontSize,
        lineHeight: `${lineHeight}px`,
        color,
        whiteSpace: "nowrap",
        textAlign: align,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Quad({ x, y, w, h, color, alpha = 1, style }: { x: number; y: number; w: number; h: number; color: string; alpha?: number; style?: CSSProperties }) {
  return <div style={{ position: "absolute", left: x, top: y, width: w, height: h, background: color, opacity: alpha, ...style }} />;
}

/** RollingNumbers: counts up to the target over half a second. */
function useRolling(target: number, seconds = 0.5): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / (seconds * 1000));
      setValue(target * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, seconds]);
  return value;
}

function Rolling({ target, format, seconds }: { target: number; format: (value: number) => string; seconds?: number }) {
  return <>{format(useRolling(target, seconds))}</>;
}

export function EtternaResultsScreen({
  stats,
  chart,
  playerName,
  modifiers,
  msd,
  ssr,
  backgroundUrl,
  startBrightness = 1,
  bannerUrl = null,
  failed = false,
  playedAt,
  onBack,
}: {
  stats: ReplayEtternaStats;
  chart: EtternaResultsChart;
  playerName: string | null;
  /** The player's modifier string, when the game sent it. */
  modifiers: string | null;
  /** The chart's overall MSD at the play's rate, and the play's overall SSR. */
  msd: number | null;
  ssr: number | null;
  backgroundUrl: string | null;
  /** The background's brightness during play, where stable's outro starts from. */
  startBrightness?: number;
  /** The song's banner; without one the background stands in, cropped to the banner's shape. */
  bannerUrl?: string | null;
  /** The player failed: Etterna plays on, then grades the play F and calls it Failed. */
  failed?: boolean;
  playedAt: Date;
  onBack: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // The play leaves for the results the way an osu! stable play does.
  const phase = useStableOutroPhase();
  const shown = phase === "shown";
  const [highlight, setHighlight] = useState(0);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => setSize({ w: root.clientWidth, h: root.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const scale = etternaJudgeScaleOf(stats.judge);
  // Column highlights for the offset plot, as Up and Down cycle them: every
  // column, each hand (left, middle, right on odd keymodes), then each column.
  const highlights = useMemo(() => {
    const k = stats.keyCount;
    const all = Array.from({ length: k }, (_, i) => i);
    const sets: number[][] = [all];
    if (k % 2 === 0) {
      sets.push(all.slice(0, k / 2), all.slice(k / 2));
    } else {
      sets.push(all.slice(0, Math.floor(k / 2)), [Math.floor(k / 2)], all.slice(Math.ceil(k / 2)));
    }
    for (const column of all) sets.push([column]);
    return sets;
  }, [stats.keyCount]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onBack();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((index) => (index + step + highlights.length) % highlights.length);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onBack, highlights.length]);

  const totalTaps = stats.counts.reduce((sum, count) => sum + count, 0);
  const percentDecimals = stats.wife > 99 ? 4 : 2;
  const grade = etternaGrade(floorTo(stats.wife, percentDecimals), failed);
  const clear = etternaClearType(stats.counts, failed);
  const difficulty = etternaDifficulty(chart.difficulty);
  const tapOffsets = stats.offsets.map((tap) => tap.offsetMs);
  const accuracy = etternaAccuracyStats(tapOffsets, scale);
  const calculated = etternaCalculatedStats(stats.offsets, stats.keyCount, scale);
  const life = etternaLifeRecord(stats.timeline);
  const comboRuns = etternaComboRuns(stats.timeline);
  const maxRun = comboRuns.reduce<typeof comboRuns[number] | null>((best, run) => (!best || run.combo > best.combo ? run : best), null);
  const chartEnd = Math.max(1, stats.chartEnd);
  const judgeLabel = stats.judge === 9 ? "Justice" : `J${stats.judge}`;
  const rateString = etternaRateString(stats.rate);

  const sx = size ? size.w / W : 0;
  const sy = size ? size.h / H : 0;

  const highlighted = new Set(highlights[highlight] ?? highlights[0]);
  const dotHalf = Math.min(1.2, Math.max(0.7, 1.2 + ((stats.offsets.length - 1000) / 4000) * (0.7 - 1.2)));
  const fitY = (ms: number) => (-ms / MAX_OFFSET) * (PLOT.h / 2) + PLOT.h / 2;
  const fitX = (time: number) => (Math.min(time, chartEnd) / chartEnd) * PLOT.w;

  const lifePath = useMemo(() => {
    const points = life.map((point) => `${((Math.min(point.time, chartEnd) / chartEnd) * BAR.w).toFixed(2)},${((1 - point.life) * 80).toFixed(2)}`);
    const last = life[life.length - 1];
    points.push(`${BAR.w},${((1 - (last?.life ?? 0.5)) * 80).toFixed(2)}`);
    return `M0,80 L${points.join(" L")} L${BAR.w},80 Z`;
  }, [life, chartEnd]);

  const statLine = (index: number) => BOTTOM_Y + STAT_STEP * index;
  const subTypes: Array<[string, number, number]> = [
    ["Holds", stats.holds.held, stats.holds.total],
    ["Mines", Math.max(0, (stats.mines.reached ?? stats.mines.total) - stats.mines.hit), stats.mines.total],
    ["Rolls", 0, 0],
    ["Lifts", 0, 0],
    ["Fakes", 0, 0],
  ];
  const pad3 = (value: number) => String(Math.round(value)).padStart(3, "0");
  const ratio = (label: string, value: number | null) => (value == null ? `${label}: INF` : `${label}: ${value.toFixed(1)}:1`);
  const calculatedLines: Array<[string, string]> = [
    ["Mean", `${calculated.mean.toFixed(2)}ms`],
    ["Sd", `${calculated.sd.toFixed(2)}ms`],
    ["Largest", `${calculated.largest.toFixed(2)}ms`],
    ["Left CBs", String(calculated.leftCbs)],
    ...(calculated.middleCbs != null ? [["Middle CBs", String(calculated.middleCbs)] as [string, string]] : []),
    ["Right CBs", String(calculated.rightCbs)],
  ];
  const calcStep = 105 / (calculatedLines.length - 1);

  // The score list holds this play alone: the theme's "Last Score" row.
  const board = { x: RIGHT_X, y: 254 + 2 };

  return (
    <div
      ref={rootRef}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      style={{ position: "absolute", inset: 0, zIndex: 60, overflow: "hidden", userSelect: "none", fontFamily: FONT, fontWeight: 700, color: "#ffffff" }}
    >
      <StableOutroBackdrop phase={phase} backgroundUrl={backgroundUrl} startBrightness={startBrightness} />
      <div style={{ position: "absolute", inset: 0, ...stableOutroContentStyle(phase) }}>
      {backgroundUrl ? (
        <div
          style={{ position: "absolute", inset: 0, backgroundSize: "cover", backgroundPosition: "center", backgroundImage: `url(${JSON.stringify(backgroundUrl)})`, opacity: 0.3 }}
        />
      ) : null}
      {sx > 0 && sy > 0 ? (
        <TextStretch.Provider value={sy / sx}>
        <div style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: `scale(${sx}, ${sy})`, transformOrigin: "0 0" }}>
          {playerName ? <Label x={FRAME.x} y={60} cap={NORMAL_CAP * 1.1} valign={0.5}>{playerName}</Label> : null}
          <div style={{ position: "absolute", left: FRAME.x, top: FRAME.y, width: FRAME.w, height: FRAME.h }}>
            <Quad x={0} y={0} w={FRAME.w} h={FRAME.h} color="#111111" alpha={0.75} />
            <Quad x={775} y={0} w={957} h={68} color="#111111" />
            <Quad x={18} y={358} w={739} h={2} color="#ffffff" />
            <Quad x={18} y={419} w={739} h={2} color="#ffffff" />
            <Quad x={RIGHT_X} y={254} w={RIGHT_W} h={2} color="#ffffff" />
            <Quad x={RIGHT_X} y={544} w={RIGHT_W} h={2} color="#ffffff" />

            {/* Banner: the song's banner, else its background cropped to the banner's 3.2:1. */}
            <div
              style={{
                position: "absolute", left: 18, top: 18, width: 739, height: 231,
                backgroundColor: "#000000",
                backgroundImage: bannerUrl ?? backgroundUrl ? `url(${JSON.stringify(bannerUrl ?? backgroundUrl)})` : undefined,
                backgroundSize: bannerUrl ? "100% 100%" : "cover", backgroundPosition: "center",
              }}
            />

            {/* Life graph and combo graph. */}
            <div style={{ position: "absolute", left: 18, top: 255, width: 739, height: 80, background: "#555555" }}>
              <svg width={739} height={80} style={{ display: "block" }}>
                <path d={lifePath} fill="#ffffff" fillOpacity={0.5} />
              </svg>
            </div>
            <div style={{ position: "absolute", left: 18, top: 335, width: 739, height: 16 }}>
              <Quad x={0} y={0} w={739} h={16} color="#111111" alpha={0.9} />
              {comboRuns.map((run, index) => {
                const left = (Math.min(run.start, chartEnd) / chartEnd) * 739;
                const right = Math.max(left + 1, (Math.min(run.end, chartEnd) / chartEnd) * 739);
                const isMax = run === maxRun;
                return <Quad key={index} x={left} y={0} w={right - left} h={16} color={isMax ? "#999999" : "#ffffff"} alpha={isMax ? 0.8 : 0.7} />;
              })}
              {maxRun ? (
                <Label
                  x={(((maxRun.start + maxRun.end) / 2) / chartEnd) * 739}
                  y={8}
                  cap={NORMAL_CAP * 0.55}
                  align="center"
                  style={{ textShadow: "0 0 1px rgba(0,0,0,0.47)" }}
                >
                  {maxRun.combo}
                </Label>
              ) : null}
            </div>

            <Label x={18} y={358 + (419 - 358) / 2 + 2} cap={LARGE_CAP * 0.6} maxWidth={739}>
              {modifiers ? etternaModifierString(modifiers) : `${rateString.slice(0, -1)}xMusic`}
            </Label>

            {/* Judgment bars. */}
            {stats.counts.map((count, i) => {
              const percent = totalTaps > 0 ? (count / totalTaps) * 100 : 100;
              const color = ETTERNA_JUDGMENT_COLORS[i];
              const y = BAR.y + BAR.step * i;
              return (
                <div key={i} style={{ position: "absolute", left: BAR.x, top: y, width: BAR.w, height: BAR.h }}>
                  <Quad x={0} y={0} w={BAR.w} h={BAR.h} color={color} alpha={0.5} />
                  <Quad
                    x={0} y={0} w={BAR.w} h={BAR.h} color={color} alpha={0.5}
                    style={{ transformOrigin: "0 0", transform: `scaleX(${shown && totalTaps > 0 ? count / totalTaps : 0})`, transition: "transform 500ms cubic-bezier(0.25, 1, 0.5, 1)" }}
                  />
                  <Label x={25} y={BAR.h / 2} cap={LARGE_CAP * 0.63}>{ETTERNA_JUDGMENT_NAMES[i]}</Label>
                  <Label x={BAR.w - 95 - 1} y={BAR.h / 2} cap={LARGE_CAP * 0.63} align="right">
                    <Rolling target={shown ? count : 0} format={(value) => String(Math.round(value))} />
                  </Label>
                  <Label x={BAR.w - 95 + 1} y={BAR.h / 2} cap={LARGE_CAP * 0.325}>
                    <Rolling target={shown ? percent : 0} format={(value) => `(${value.toFixed(2).padStart(4, "0")}%)`} />
                  </Label>
                </div>
              );
            })}

            {/* Holds, mines and the rest. */}
            {subTypes.map(([name, value, total], i) => (
              <div key={name}>
                <Label x={18} y={statLine(i)} cap={NORMAL_CAP * 0.75} valign={0}>{name}</Label>
                <Label x={18 + 170 - 5} y={statLine(i)} cap={NORMAL_CAP * 0.75} valign={0} align="right">
                  <Rolling target={shown ? value : 0} format={pad3} seconds={1} />
                </Label>
                <Label x={18 + 170} y={statLine(i)} cap={NORMAL_CAP * 0.75} valign={0} align="center">/</Label>
                <Label x={18 + 170 + 5} y={statLine(i)} cap={NORMAL_CAP * 0.75} valign={0}>
                  <Rolling target={shown ? total : 0} format={pad3} seconds={1} />
                </Label>
              </div>
            ))}
            {[
              ratio("RA", accuracy.ra),
              ratio("MA", accuracy.ma),
              ratio("PA", accuracy.pa),
              `Longest MFC: ${accuracy.longestMfc}`,
              `${accuracy.secondIsRfc ? "Longest RFC" : "Longest PFC"}: ${accuracy.longestSecond}`,
            ].map((text, i) => (
              <Label key={i} x={18 + 739 / 2} y={statLine(i)} cap={NORMAL_CAP * 0.75} valign={0} align="center">{text}</Label>
            ))}
            {calculatedLines.map(([name, value], i) => (
              <div key={name}>
                <Label x={18 + 739 - 225} y={BOTTOM_Y + calcStep * i} cap={NORMAL_CAP * 0.75} valign={0}>{name}</Label>
                <Label x={18 + 739} y={BOTTOM_Y + calcStep * i} cap={NORMAL_CAP * 0.75} valign={0} align="right">{value}</Label>
              </div>
            ))}

            {/* Title and song info. */}
            <Label x={RIGHT_X} y={68 / 2} cap={LARGE_CAP * 0.8}>{`${stats.keyCount}K Results`}</Label>
            <Label x={RIGHT_X} y={254 - 146} cap={LARGE_CAP * 0.63} valign={1} maxWidth={(RIGHT_W / 4) * 3}>{chart.title}</Label>
            <Label x={RIGHT_X} y={254 - 104} cap={LARGE_CAP * 0.63} valign={1} maxWidth={RIGHT_W / 2}>{chart.artist}</Label>
            {chart.pack ? <Label x={RIGHT_X} y={254 - 62} cap={LARGE_CAP * 0.63} valign={1} maxWidth={RIGHT_W / 2}>{chart.pack}</Label> : null}
            <Label x={RIGHT_X} y={254 - 15} cap={LARGE_CAP * 0.63} valign={1}>{rateString}</Label>

            {/* Grade, Wife3 and MSD ~ SSR. */}
            <Label x={RIGHT_X + RIGHT_W} y={254 - 141} cap={LARGE_CAP * 0.8} valign={1} align="right" color={grade.color}>{grade.grade}</Label>
            <Label x={RIGHT_X + RIGHT_W} y={254 - 77} cap={LARGE_CAP * 0.8} valign={1} align="right" color={grade.color}>
              {`${etternaPercentString(stats.wife, percentDecimals)}% [W3 ${judgeLabel}]`}
            </Label>
            <Label x={RIGHT_X + RIGHT_W} y={254 - 17} cap={LARGE_CAP * 0.8} valign={1} align="right" style={{ whiteSpace: "pre" }}>
              <span style={{ color: etternaMsdColor(msd) }}>{msd != null ? msd.toFixed(2).padStart(5, " ") : "--.--"}</span>
              {"  ~  "}
              <span style={{ color: etternaMsdColor(ssr) }}>{ssr != null ? ssr.toFixed(2).padStart(5, " ") : "--.--"}</span>
              {" "}
              <span style={{ color: difficulty.color }}>{difficulty.short}</span>
            </Label>

            {/* Score list. */}
            <div style={{ position: "absolute", left: board.x, top: board.y, width: RIGHT_W, height: 298 }}>
              <Quad x={131} y={29} w={2} h={250} color="#ffffff" />
              <Label x={4} y={28} cap={LARGE_CAP * 0.51} valign={0}>Local</Label>
              <Label x={4} y={230} cap={NORMAL_CAP * 0.7} valign={0} maxWidth={128}>Current Rate</Label>
              <Label x={4} y={263} cap={NORMAL_CAP * 0.7} valign={0} maxWidth={128}>All Rates</Label>
              <div
                style={{
                  position: "absolute", left: 158 - 6, top: 26 - 6, width: 778 + 12, height: 43 + 12,
                  boxShadow: "0 0 0 3px rgba(255,255,255,0.85), 0 0 6px 2px rgba(255,255,255,0.35)",
                  borderRadius: 4,
                }}
              />
              <Label x={158 + 109 / 2} y={26 + 11} cap={NORMAL_CAP * 0.62} align="center" color={grade.color}>{grade.grade}</Label>
              <Label x={158 + 109 / 2} y={26 + 32} cap={NORMAL_CAP * 0.62} align="center" color={clear.color}>{clear.label}</Label>
              <Label x={158 + 109} y={26 + 11} cap={NORMAL_CAP * 0.62} style={{ whiteSpace: "pre" }}>
                {`${etternaPercentString(stats.wife, 2)}% | `}
                {stats.counts.map((count, i) => (
                  <span key={i}>
                    <span style={{ color: ETTERNA_JUDGMENT_COLORS[i] }}>{count}</span>
                    {i < 5 ? " - " : ""}
                  </span>
                ))}
              </Label>
              <Label x={158 + 109} y={26 + 32} cap={NORMAL_CAP * 0.62} style={{ whiteSpace: "pre" }}>
                <span style={{ color: etternaMsdColor(ssr) }}>{ssr != null ? ssr.toFixed(2) : "--.--"}</span>
                {` | ${etternaScoreDate(playedAt)}`}
              </Label>
              <Label x={158 + 778 - 4} y={26 + 11} cap={NORMAL_CAP * 0.62} align="right">Last Score</Label>
              <Label x={158 + 778 - 4} y={26 + 32} cap={NORMAL_CAP * 0.62} align="right">{rateString}</Label>
              <Label x={158 + 778 / 2} y={298 - 8} cap={NORMAL_CAP * 0.62} align="center" valign={1}>Showing 1-1 of 1 scores</Label>
            </div>

            {/* Offset plot. */}
            <div style={{ position: "absolute", left: PLOT.x, top: PLOT.y, width: PLOT.w, height: PLOT.h, background: "#000000", overflow: "hidden" }}>
              <svg width={PLOT.w} height={PLOT.h} style={{ position: "absolute", inset: 0 }}>
                <rect x={0} y={PLOT.h / 2 - 1} width={PLOT.w} height={2} fill={ETTERNA_JUDGMENT_COLORS[0]} fillOpacity={0.2} />
                {etternaPlotLines(scale).flatMap((line) => [line.ms, -line.ms].map((ms) => (
                  <rect key={`${line.color}${ms}`} x={0} y={fitY(ms) - 1} width={PLOT.w} height={2} fill={line.color} fillOpacity={0.2} />
                )))}
                {stats.offsets.map((tap, index) => {
                  let y = fitY(tap.offsetMs ?? 1000);
                  if (y < 0 || y > PLOT.h) y = fitY(Math.max(MAX_OFFSET, MAX_OFFSET * scale));
                  return (
                    <rect
                      key={index}
                      x={fitX(tap.time) - dotHalf}
                      y={y - dotHalf}
                      width={dotHalf * 2}
                      height={dotHalf * 2}
                      fill={etternaOffsetColor(tap.offsetMs, scale)}
                      fillOpacity={highlighted.has(tap.column) ? 1 : 0.2}
                    />
                  );
                })}
                {stats.minesHitAt.map((mine, index) => {
                  const x = fitX(mine.time);
                  const y = fitY(-MAX_OFFSET);
                  return (
                    <g key={`mine${index}`} stroke="#ff0000" strokeWidth={1} strokeOpacity={highlighted.has(mine.column) ? 1 : 0.2}>
                      <line x1={x - 3} y1={y - 3} x2={x + 3} y2={y + 3} />
                      <line x1={x + 3} y1={y - 3} x2={x - 3} y2={y + 3} />
                    </g>
                  );
                })}
              </svg>
              <Label x={5} y={5} cap={NORMAL_CAP * 0.65} valign={0}>Late (+180ms)</Label>
              <Label x={5} y={PLOT.h - 5} cap={NORMAL_CAP * 0.65} valign={1}>Early (-180ms)</Label>
              <Label x={PLOT.w / 2} y={PLOT.h - 5} cap={NORMAL_CAP * 0.55} align="center" valign={1}>
                {`Up/Down for column highlights (Now: ${[...highlighted].map((column) => column + 1).join(" ")})`}
              </Label>
            </div>
          </div>
        </div>
        </TextStretch.Provider>
      ) : null}
      </div>
    </div>
  );
}
