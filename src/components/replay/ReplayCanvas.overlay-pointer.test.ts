// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManiaReplayRenderer } from "./ReplayCanvas";
import { DEFAULT_REPLAY_OVERLAY_SETTINGS, restackReplayOverlay, type ReplayOverlayId, type ReplayOverlaySettings } from "../../lib/replay-overlays";

type Box = { id: ReplayOverlayId; x: number; y: number; width: number; height: number };
type PointerRenderer = {
  _isPlaying: boolean;
  overlaySettings: ReplayOverlaySettings;
  lazerLeaderboardFrameTime: number | null;
  isLazerLeaderboardExpanded(): boolean;
  overlayHitboxes: Box[];
  getOverlayAtPoint(x: number, y: number, pointerType?: string): Box | null;
  getOverlayResizeDirection(box: Box, x: number, y: number, pointerType?: string): string | null;
};

const prototype = ManiaReplayRenderer.prototype as unknown as {
  initPixi(): Promise<void>;
  render(): void;
};
const renderers: ManiaReplayRenderer[] = [];
const bar: Box = { id: "healthBar", x: 240, y: 260, width: 2, height: 85 };

beforeEach(() => {
  // Keep the real event listeners and layout/placement code; omit only GPU work.
  vi.spyOn(prototype, "initPixi").mockResolvedValue();
  vi.spyOn(prototype, "render").mockImplementation(() => {});
});

afterEach(() => {
  for (const renderer of renderers.splice(0)) renderer.destroy();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function viewer() {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 360, height: 508 }) as DOMRect;
  const captures = new Set<number>();
  canvas.setPointerCapture = (id) => { captures.add(id); };
  canvas.hasPointerCapture = (id) => captures.has(id);
  canvas.releasePointerCapture = (id) => { captures.delete(id); };
  const save = vi.fn<(settings: ReplayOverlaySettings) => void>();
  const renderer = new ManiaReplayRenderer(canvas, [], 7, [], {
    viewport: { width: 360, height: 508, fullscreen: false, fullHeight: false, coarsePointer: true },
    onOverlaySettingsChange: save,
  });
  renderers.push(renderer);
  const internal = renderer as unknown as PointerRenderer;
  internal.overlayHitboxes = [{ ...bar }];
  return { canvas, renderer, internal, save };
}

function pointer(canvas: HTMLCanvasElement, type: string, x: number, y: number, id = 1) {
  const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, cancelable: true });
  Object.defineProperties(event, { pointerType: { value: "touch" }, pointerId: { value: id } });
  canvas.dispatchEvent(event);
  return event;
}

describe("thin replay overlay gestures", () => {
  it("moves the HP bar with one held finger even when the finger misses its two-pixel line", () => {
    vi.useFakeTimers();
    const { canvas, renderer, save } = viewer();
    expect(pointer(canvas, "pointerdown", 253, 300).defaultPrevented).toBe(true);
    vi.advanceTimersByTime(300);
    pointer(canvas, "pointermove", 313, 280);
    pointer(canvas, "pointerup", 313, 280);

    const placement = renderer.getOverlaySettingsSnapshot().healthBar;
    expect(placement.x * 360).toBeCloseTo(300);
    expect(placement.y * 508).toBeCloseTo(240);
    expect(placement.scale).toBe(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(canvas.hasPointerCapture(1)).toBe(false);
  });

  it("leaves the HP bar in place when a tap or swipe starts on it without a hold", () => {
    vi.useFakeTimers();
    const { canvas, renderer, save } = viewer();
    pointer(canvas, "pointerdown", 253, 300);
    pointer(canvas, "pointermove", 213, 300);
    vi.advanceTimersByTime(300);
    pointer(canvas, "pointermove", 173, 300);
    pointer(canvas, "pointerup", 173, 300);
    pointer(canvas, "pointerdown", 253, 300);
    vi.advanceTimersByTime(100);
    pointer(canvas, "pointerup", 253, 300);
    vi.advanceTimersByTime(300);
    expect(save).not.toHaveBeenCalled();
    expect(renderer.getOverlaySettingsSnapshot().healthBar.x).toBe(DEFAULT_REPLAY_OVERLAY_SETTINGS.healthBar.x);
  });

  it("drags an overlay beside the lanes at once, and one over them only once paused", () => {
    vi.useFakeTimers();
    const drag = (box: Box, playing: boolean) => {
      const { canvas, internal, save } = viewer();
      internal.overlayHitboxes = [box];
      internal._isPlaying = playing;
      pointer(canvas, "pointerdown", box.x + 10, box.y + 10);
      pointer(canvas, "pointermove", box.x + 14, box.y + 10);
      expect(save).not.toHaveBeenCalled();
      pointer(canvas, "pointermove", box.x + 40, box.y + 30);
      pointer(canvas, "pointerup", box.x + 40, box.y + 30);
      return save.mock.calls.length > 0;
    };
    const beside: Box = { id: "misses", x: 0, y: 100, width: 40, height: 40 };
    const over: Box = { id: "misses", x: 160, y: 100, width: 40, height: 40 };
    const stage = { w: 360, h: 508, playfieldX: 80, playfieldWidth: 200 };
    vi.spyOn(ManiaReplayRenderer.prototype as unknown as { getLayout(): object }, "getLayout").mockReturnValue(stage);
    expect(drag({ ...beside }, true)).toBe(true);
    expect(drag({ ...over }, true)).toBe(false);
    expect(drag({ ...over }, false)).toBe(true);
  });

  it("pinches an overlay beside the lanes without a hold", () => {
    const { canvas, renderer, internal } = viewer();
    internal.overlayHitboxes = [{ id: "misses", x: 20, y: 100, width: 60, height: 60 }];
    const before = renderer.getOverlaySettingsSnapshot().misses.scale;
    pointer(canvas, "pointerdown", 30, 130);
    pointer(canvas, "pointerdown", 60, 130, 2);
    pointer(canvas, "pointermove", 75, 130, 2);
    expect(renderer.getOverlaySettingsSnapshot().misses.scale).toBeGreaterThan(before);
  });

  it("uses two fingers to resize instead of turning a one-finger drag into a resize", () => {
    vi.useFakeTimers();
    const { canvas, renderer } = viewer();
    pointer(canvas, "pointerdown", 241, 280);
    vi.advanceTimersByTime(300);
    pointer(canvas, "pointerdown", 241, 320, 2);
    pointer(canvas, "pointermove", 241, 360, 2);
    expect(renderer.getOverlaySettingsSnapshot().healthBar.scale).toBeCloseTo(2);
  });

  it("cancels an iOS long-press selection on an overlay but not on bare playfield", () => {
    const { canvas, renderer } = viewer();
    // jsdom drops the -webkit- properties it does not know.
    expect(canvas.style.getPropertyValue("user-select")).toBe("none");
    const touch = (x: number) => {
      const event = new Event("touchstart", { cancelable: true });
      Object.defineProperty(event, "changedTouches", { value: [{ clientX: x, clientY: 300 }] });
      canvas.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(touch(253)).toBe(true);
    expect(touch(100)).toBe(false);
    renderer.destroy();
    expect(canvas.style.getPropertyValue("user-select")).toBe("");
  });

  it("keeps exact hits ahead of touch padding and otherwise picks the closest bar", () => {
    const { internal } = viewer();
    const nearby: Box = { id: "stageRight", x: 258, y: 260, width: 2, height: 85 };
    internal.overlayHitboxes.push(nearby);
    expect(internal.getOverlayAtPoint(241, 300, "touch")?.id).toBe("healthBar");
    expect(internal.getOverlayAtPoint(247, 300, "touch")?.id).toBe("healthBar");
    expect(internal.getOverlayAtPoint(255, 300, "touch")?.id).toBe("stageRight");
    expect(internal.getOverlayAtPoint(210, 300, "touch")).toBeNull();
    expect(internal.getOverlayAtPoint(247, 300, "mouse")).toBeNull();
  });

  it("leaves the center of a thin bar draggable with a mouse while retaining edge resizing", () => {
    const { internal } = viewer();
    expect(internal.getOverlayResizeDirection(bar, 241, 300)).toBeNull();
    expect(internal.getOverlayResizeDirection(bar, 240, 300)).toBe("w");
    expect(internal.getOverlayResizeDirection(bar, 242, 300)).toBe("e");
    expect(internal.getOverlayResizeDirection(bar, 241, 260)).toBe("n");
    expect(internal.getOverlayResizeDirection(bar, 240, 300, "touch")).toBeNull();
  });
});

describe("compact lazer leaderboard interaction", () => {
  it("expands on mouse hover and pause, and collapses again after leaving or resuming", () => {
    const { canvas, renderer, internal } = viewer();
    internal.overlaySettings.leaderboard.collapseDuringPlay = true;
    internal.overlayHitboxes = [{ id: "leaderboard", x: 10, y: 20, width: 115, height: 300 }];
    const move = (x: number, y: number) => {
      const event = new MouseEvent("pointermove", { clientX: x, clientY: y, buttons: 0 });
      Object.defineProperties(event, { pointerType: { value: "mouse" }, pointerId: { value: 1 } });
      canvas.dispatchEvent(event);
    };
    internal._isPlaying = true;
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
    move(40, 40);
    expect(internal.isLazerLeaderboardExpanded()).toBe(true);
    // Once expanded, hovering the score-details area must keep it open.
    internal.overlayHitboxes[0].width = 277.6;
    move(200, 40);
    expect(internal.isLazerLeaderboardExpanded()).toBe(true);
    canvas.dispatchEvent(new MouseEvent("pointerleave"));
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
    renderer.pause();
    expect(internal.isLazerLeaderboardExpanded()).toBe(true);
    internal._isPlaying = true;
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
    move(40, 40);
    window.dispatchEvent(new Event("blur"));
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
  });

  it("keeps old settings expanded and treats offline export frames as playback", () => {
    const { internal } = viewer();
    internal._isPlaying = true;
    expect(internal.isLazerLeaderboardExpanded()).toBe(true);
    internal.overlaySettings.leaderboard.collapseDuringPlay = true;
    internal._isPlaying = false;
    expect(internal.isLazerLeaderboardExpanded()).toBe(true);
    internal.lazerLeaderboardFrameTime = 0;
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
    internal.lazerLeaderboardFrameTime = 1000;
    expect(internal.isLazerLeaderboardExpanded()).toBe(false);
  });
});

describe("overlay stacking under the pointer", () => {
  it("picks the overlay drawn on top, not the one pushed last", () => {
    const { internal } = viewer();
    const shared = { x: 20, y: 20, width: 100, height: 60 };
    // Hit error draws after the leaderboard, which draws after the art.
    internal.overlayHitboxes = [{ id: "healthBar", ...shared }, { id: "hitError", ...shared }, { id: "leaderboard", ...shared }];
    expect(internal.getOverlayAtPoint(50, 50)?.id).toBe("hitError");
    internal.overlaySettings = { ...internal.overlaySettings, leaderboard: { ...internal.overlaySettings.leaderboard, layer: 1 } };
    expect(internal.getOverlayAtPoint(50, 50)?.id).toBe("leaderboard");
    internal.overlaySettings = { ...internal.overlaySettings, leaderboard: { ...internal.overlaySettings.leaderboard, layer: -1 } };
    internal.overlayHitboxes = [{ id: "healthBar", ...shared }, { id: "leaderboard", ...shared }];
    expect(internal.getOverlayAtPoint(50, 50)?.id).toBe("leaderboard");
  });
});

describe("custom media under another overlay", () => {
  it("leaves the media on top by default and covers it once it is sent back", () => {
    const renderer = new ManiaReplayRenderer(document.createElement("canvas"), [], 4, [], {});
    renderers.push(renderer);
    const internal = renderer as unknown as { isCustomMediaCovered(): boolean };
    const media = { ...DEFAULT_REPLAY_OVERLAY_SETTINGS.media, enabled: true };
    const accuracy = { ...DEFAULT_REPLAY_OVERLAY_SETTINGS.accuracy, enabled: true };
    renderer.setOverlaySettings({ ...DEFAULT_REPLAY_OVERLAY_SETTINGS, media, accuracy });
    expect(internal.isCustomMediaCovered()).toBe(false);
    renderer.setOverlaySettings(restackReplayOverlay({ ...DEFAULT_REPLAY_OVERLAY_SETTINGS, media, accuracy }, "media", false));
    expect(internal.isCustomMediaCovered()).toBe(true);
  });
});
