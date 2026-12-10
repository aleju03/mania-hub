import {
  AnimationMixer,
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { applyCompanionToon, companionMotion } from "./companion-toon";
import { releaseGlCanvas, takeGlCanvas } from "./gl-pool";
import { queueGpuWork } from "./gpu-queue";

/* A 3D companion (supporter-companions.ts) in its own small canvas. Loaded on
   demand. The model stands on the floor of its box, scaled to fill its
   height, and faces the viewer; dragging sideways turns it left or right, and
   only that way: it never tips forward or back. Let go and it spins on a
   little, then eases back to face front. A model can carry its own motion
   (a fairy's beating wings and hover, companion-toon.ts) or loop the
   animation clips in its file; reduced motion shows its rest pose. Draws only while on screen. The canvas can swap
   models (the /supporter preview, as the pointer moves down the list),
   keeping its context and compiled shaders. */

const FOV = 28;
const DRAG_TURN = 0.012;
const IDLE_SWAY = 0.1;

const loader = new GLTFLoader();
/* The file's bytes, fetched once; every use parses its own copy, so disposing
   one never pulls textures out from under another. */
const files = new Map<string, Promise<ArrayBuffer>>();

function loadModel(url: string): Promise<Object3D> {
  let pending = files.get(url);
  if (!pending) {
    pending = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`companion ${response.status}`);
      return response.arrayBuffer();
    });
    // a failed load is tried again next time
    pending.catch(() => files.delete(url));
    files.set(url, pending);
  }
  return pending
    .then((bytes) => loader.parseAsync(bytes.slice(0), ""))
    .then((gltf) => {
      // models exported with cel-shading settings get their toon look
      applyCompanionToon(gltf.scene);
      gltf.scene.animations = gltf.animations;
      return gltf.scene;
    });
}

/* Every clip the file carries, looping together on the page's clock, so two
   copies of a model play in step. */
function clipMotion(root: Object3D): ((seconds: number) => void) | null {
  const clips = (root.animations as AnimationClip[]).filter((clip) => clip.duration > 0 && clip.tracks.length);
  if (!clips.length) return null;
  const mixer = new AnimationMixer(root);
  for (const clip of clips) mixer.clipAction(clip).play();
  return (seconds) => mixer.setTime(seconds);
}

/* The model's own motion and its file's clips, whichever it has. */
function modelMotion(root: Object3D): ((seconds: number) => void) | null {
  const parts = [companionMotion(root), clipMotion(root)].filter((part) => part !== null);
  if (!parts.length) return null;
  return (seconds) => {
    for (const part of parts) part(seconds);
  };
}

function lights(scene: Scene) {
  scene.add(new HemisphereLight(0xfff4f8, 0x2a2638, 1.7));
  const key = new DirectionalLight(0xffffff, 2.1);
  key.position.set(1.6, 2.6, 3);
  scene.add(key);
  const rim = new DirectionalLight(0xb9c8ff, 1.1);
  rim.position.set(-2.5, 1.5, -2);
  scene.add(rim);
}

/* Stands the model on y = 0, centred, one unit tall; returns its width over height. */
function fit(model: Object3D): number {
  const box = new Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  const scale = 1 / Math.max(size.y, 1e-6);
  model.scale.setScalar(scale);
  const centre = box.getCenter(new Vector3());
  model.position.set(-centre.x * scale, -box.min.y * scale, -centre.z * scale);
  return Math.max(size.x, size.z) / Math.max(size.y, 1e-6);
}

function frame(camera: PerspectiveCamera, aspect: number, spread: number, onFloor = true) {
  camera.aspect = aspect;
  const half = (FOV * Math.PI) / 360;
  // far enough back to fit its height, and its width as it turns
  const byHeight = 0.58 / Math.tan(half);
  const byWidth = (Math.max(spread, 0.4) * 0.62) / (Math.tan(half) * aspect);
  const distance = Math.max(byHeight, byWidth);
  // backing off for a wide one widens the view; aim higher with it, so the
  // floor stays where it is near the bottom and it doesn't float mid-box
  // (list tiles keep it centred)
  const reach = onFloor ? distance / byHeight : 1;
  camera.position.set(0, 0.52 * reach, distance);
  camera.lookAt(0, 0.48 * reach, 0);
  camera.updateProjectionMatrix();
}

/* Takes the shine off: no metal, full roughness, whatever the maps said. */
function makeMatte(root: Object3D) {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    for (const material of ([] as Material[]).concat(node.material ?? [])) {
      const standard = material as Material & { roughness?: number; metalness?: number; roughnessMap?: unknown; metalnessMap?: unknown; needsUpdate?: boolean };
      if (standard.roughness === undefined) continue;
      standard.roughness = 1;
      standard.metalness = 0;
      standard.roughnessMap = null;
      standard.metalnessMap = null;
      standard.needsUpdate = true;
    }
  });
}

function dispose(root: Object3D) {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry?.dispose();
    for (const material of ([] as Material[]).concat(node.material ?? [])) {
      for (const value of Object.values(material)) if (value && typeof value === "object" && "isTexture" in value) (value as unknown as Material).dispose();
      material.dispose();
    }
  });
}

export interface CompanionScene {
  /* Shows another model once it has loaded; the current one stays until then.
     `onShow` runs as it swaps in, before the canvas is measured, so the host
     can take the new model's size in the same frame. */
  setModel(url: string, options?: { facing?: number; matte?: boolean; onShow?: () => void }): void;
  dispose(): void;
}

/* `spin` turns the model on its own, in radians a second, back to after a drag
   like the front it otherwise settles to; reduced motion keeps it still. The
   turn runs on the page's clock, so two models with the same spin turn in step. */
export function mountCompanionScene(host: HTMLElement, url: string, { facing: initialFacing = 0, matte = false, spin = 0, onReady }: { facing?: number; matte?: boolean; spin?: number; onReady?: () => void } = {}): CompanionScene {
  // its canvas comes from the pool, with its context already made (gl-pool.ts)
  const renderer = new WebGLRenderer({ canvas: takeGlCanvas("scene"), alpha: true, antialias: true, powerPreference: "low-power" });
  // Drawn at twice the screen's density (up to 3) and scaled down by the
  // browser, like the list stills: at a companion's size a scan's packed UV
  // islands bleed into each other in the texture's smaller mips, and the
  // larger draw reads a sharper one.
  renderer.setPixelRatio(Math.min((window.devicePixelRatio || 1) * 2, 3));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  // The WebGL canvas stays off the page; each frame is copied onto a plain 2D
  // one that is. A lost WebGL canvas on the page paints as a white box (a
  // reload, a GPU reset), a 2D one just keeps its last frame or nothing.
  const glCanvas = renderer.domElement;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y;cursor:grab;opacity:0;transition:opacity .4s ease";
  host.appendChild(canvas);
  const view = canvas.getContext("2d")!;
  const draw = () => {
    renderer.render(scene, camera);
    if (canvas.width !== glCanvas.width || canvas.height !== glCanvas.height) {
      canvas.width = glCanvas.width;
      canvas.height = glCanvas.height;
    }
    view.clearRect(0, 0, canvas.width, canvas.height);
    view.drawImage(glCanvas, 0, 0);
  };
  // a loss hides it and tells the companion's gl-budget slot (which listens
  // on the page) so it can rebuild
  const onLost = () => {
    canvas.style.transition = "none";
    canvas.style.opacity = "0";
    canvas.dispatchEvent(new Event("webglcontextlost"));
  };
  glCanvas.addEventListener("webglcontextlost", onLost);

  const scene = new Scene();
  lights(scene);
  const turntable = new Group();
  scene.add(turntable);
  const camera = new PerspectiveCamera(FOV, 1, 0.05, 20);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let model: Object3D | null = null;
  let motion: ((seconds: number) => void) | null = null;
  let facing = initialFacing;
  let loading = 0;
  let spread = 0.8;
  let disposed = false;
  let visible = true;
  let raf = 0;
  let yaw = initialFacing;
  let velocity = 0;
  let dragging: { id: number; x: number; at: number } | null = null;
  let releasedAt = -1e9;
  const start = performance.now();
  const spinAt = (now: number) => (still ? 0 : (spin * now) / 1000);

  const resize = () => {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    frame(camera, width / height, spread);
  };

  const tick = (now: number) => {
    raf = 0;
    if (disposed) return;
    if (!dragging) {
      yaw += velocity;
      velocity *= 0.93;
      // after a moment at rest it turns back to face front, swaying a little
      const settle = Math.min(1, Math.max(0, (now - releasedAt - 1400) / 1600));
      const sway = still || spin ? 0 : Math.sin((now - start) / 1700) * IDLE_SWAY;
      const home = facing + sway + spinAt(now);
      // the nearest turn that faces front, so it never unwinds whole spins
      const target = home + Math.round((yaw - home) / (Math.PI * 2)) * Math.PI * 2;
      if (Math.abs(velocity) < 0.002) yaw += (target - yaw) * 0.05 * settle;
    }
    turntable.rotation.y = yaw;
    if (motion && !still) motion((now - start) / 1000);
    draw();
    if (visible && (!still || dragging || Math.abs(velocity) > 0.001)) raf = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (!raf && !disposed && model) raf = requestAnimationFrame(tick);
  };

  const onDown = (event: PointerEvent) => {
    dragging = { id: event.pointerId, x: event.clientX, at: event.timeStamp };
    velocity = 0;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
    wake();
  };
  const onMove = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== dragging.id) return;
    const dx = event.clientX - dragging.x;
    const dt = Math.max(1, event.timeStamp - dragging.at);
    yaw += dx * DRAG_TURN;
    velocity = ((dx * DRAG_TURN) / dt) * 16;
    dragging = { ...dragging, x: event.clientX, at: event.timeStamp };
  };
  const onUp = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== dragging.id) return;
    dragging = null;
    releasedAt = performance.now();
    canvas.style.cursor = "grab";
    wake();
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  const resizer = new ResizeObserver(() => {
    resize();
    if (model) draw();
  });
  resizer.observe(host);
  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  });
  watcher.observe(host);

  const show = (next: string, nextFacing: number, nextMatte: boolean, onShow?: () => void) => {
    const ticket = ++loading;
    // Its first draw compiles its shaders and uploads its textures, and the
    // download can land mid-scroll: that draw waits for a quiet moment.
    void loadModel(next).then((loaded) => queueGpuWork(() => {
      if (disposed || ticket !== loading) {
        dispose(loaded);
        return;
      }
      if (model) {
        turntable.remove(model);
        dispose(model);
      }
      model = loaded;
      if (nextMatte) makeMatte(loaded);
      spread = fit(loaded);
      motion = modelMotion(loaded);
      turntable.add(loaded);
      facing = nextFacing;
      yaw = nextFacing + spinAt(performance.now());
      velocity = 0;
      onShow?.();
      resize();
      draw();
      canvas.style.opacity = "1";
      onReady?.();
      wake();
    })).catch(() => {});
  };
  show(url, initialFacing, matte);

  return {
    setModel(next, options = {}) {
      show(next, options.facing ?? 0, options.matte ?? false, options.onShow);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      resizer.disconnect();
      watcher.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      if (model) dispose(model);
      glCanvas.removeEventListener("webglcontextlost", onLost);
      canvas.remove();
      renderer.dispose();
      // back to the pool for the next piece, rather than lost
      releaseGlCanvas(glCanvas);
    },
  };
}

/* --- Thumbnails ---------------------------------------------------------- */

/* One shared renderer draws every list tile's still, so a grid of models costs
   one WebGL context, not one each. */
let thumbRenderer: WebGLRenderer | null = null;
const thumbs = new Map<string, Promise<string>>();
const THUMB_SIZE = 192;
/* Drawn this many times larger and scaled down: at tile size a scan's UV
   seams pick the texture's tiniest mip and show as lines, which the larger
   draw keeps a fraction of a pixel wide. */
const THUMB_SUPERSAMPLE = 3;

export function companionThumbnail(url: string, facing = 0, matte = false): Promise<string> {
  const key = `${url}#${facing}#${matte}`;
  let pending = thumbs.get(key);
  if (pending) return pending;
  pending = loadModel(url).then((model) => {
    // (each still is copied off in the same task it is drawn in, so the pool's canvas does as well as one that keeps its drawing)
    thumbRenderer ??= new WebGLRenderer({ canvas: takeGlCanvas("scene"), alpha: true, antialias: true, preserveDrawingBuffer: true });
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setSize(THUMB_SIZE * THUMB_SUPERSAMPLE, THUMB_SIZE * THUMB_SUPERSAMPLE, false);
    thumbRenderer.outputColorSpace = SRGBColorSpace;
    thumbRenderer.toneMapping = NeutralToneMapping;
    const scene = new Scene();
    lights(scene);
    if (matte) makeMatte(model);
    const turntable = new Group();
    turntable.add(model);
    turntable.rotation.y = facing;
    scene.add(turntable);
    const camera = new PerspectiveCamera(FOV, 1, 0.05, 20);
    frame(camera, 1, fit(model), false);
    thumbRenderer.render(scene, camera);
    const still = document.createElement("canvas");
    still.width = THUMB_SIZE;
    still.height = THUMB_SIZE;
    const g = still.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(thumbRenderer.domElement, 0, 0, THUMB_SIZE, THUMB_SIZE);
    const data = still.toDataURL("image/png");
    dispose(model);
    return data;
  });
  pending.catch(() => thumbs.delete(key));
  thumbs.set(key, pending);
  return pending;
}
