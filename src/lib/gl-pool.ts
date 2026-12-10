import { allowParallelCompile, hidesParallelCompile, installWebGlHygiene } from "./webgl-hygiene";

/* WebGL canvases made ahead of time and used again.

   The first commands a new WebGL context is sent can hold the GPU process for
   50 to 200 ms (measured on an NVIDIA desktop under Chrome's OpenGL backend:
   every frame on screen stops for that long, scrolling included, whether or
   not the page waits for an answer). It happens to a context made after the
   page has compiled a shader anywhere, which is every context a long page
   makes as its pieces scroll into range. Contexts made in one go before
   anything has compiled cost one such stall between them, and a context that
   already exists compiles and draws with no stall at all.

   So a page that knows what it will show asks for its canvases up front
   (`prewarmGlPool`, while it is still loading), every piece takes its canvas
   from here (`takeGlCanvas`) and hands it back when it is done
   (`releaseGlCanvas`) instead of losing the context, and the next piece
   that needs one of that kind gets it. Every piece here draws off the page
   and shows a 2D copy (gl-mirror.ts), so which canvas it draws on is never
   seen.

   Phones keep the old way, a new context per piece and lost on release:
   their browsers allow half as many contexts, and none was measured. */

export type GlKind = "scene" | "card" | "backdrop" | "fire" | "foil";

const KINDS: Record<GlKind, { type: "webgl" | "webgl2"; attributes: WebGLContextAttributes; /* keeps KHR_parallel_shader_compile (webgl-hygiene.ts) */ parallel?: boolean }> = {
  /* three.js renderers and the name shaders: what three asks for by default. */
  scene: { type: "webgl2", attributes: { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "low-power" } },
  /* A 3D card that sits in a page (ManiaCardRenderer.ts): a scene canvas that
     keeps the background compile, since the card's shaders take close to
     200 ms to compile. */
  card: { type: "webgl2", attributes: { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "low-power" }, parallel: true },
  /* Profile theme backdrops (profile-theme-gl.ts). */
  backdrop: { type: "webgl2", attributes: { alpha: false, antialias: false, depth: true, stencil: false, powerPreference: "low-power" }, parallel: true },
  /* The rank fire (rank-fire.ts). */
  fire: { type: "webgl", attributes: { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "low-power" } },
  /* The one context every foil swatch is drawn by (FoilPreview.tsx). */
  foil: { type: "webgl", attributes: { premultipliedAlpha: false, alpha: true, antialias: false } },
};

/* Desktop Chrome keeps 16 contexts a page and kills the oldest past that; one
   is left for a context made outside this pool (the theme swatches'). */
const MAX_POOLED = 15;

const kinds = new WeakMap<HTMLCanvasElement, GlKind>();
const spares: Record<GlKind, HTMLCanvasElement[]> = { scene: [], card: [], backdrop: [], fire: [], foil: [] };
const alive = new Set<HTMLCanvasElement>();

let pooling: boolean | undefined;
function pools(): boolean {
  if (pooling !== undefined) return pooling;
  if (typeof document === "undefined") return false;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || window.matchMedia?.("(pointer: coarse)").matches;
  pooling = !mobile;
  return pooling;
}

function contextOf(canvas: HTMLCanvasElement): WebGLRenderingContext | WebGL2RenderingContext | null {
  // a canvas only ever hands back the context it already has
  return canvas.getContext("webgl2") ?? (canvas.getContext("webgl") as WebGLRenderingContext | null);
}

function lose(canvas: HTMLCanvasElement) {
  forget(canvas);
  try {
    contextOf(canvas)?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // already gone
  }
}

function forget(canvas: HTMLCanvasElement) {
  alive.delete(canvas);
  for (const list of Object.values(spares)) {
    const at = list.indexOf(canvas);
    if (at >= 0) list.splice(at, 1);
  }
}

function make(kind: GlKind): HTMLCanvasElement {
  installWebGlHygiene();
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const { type, attributes } = KINDS[kind];
  const gl = canvas.getContext(type, attributes) as WebGLRenderingContext | null;
  // without WebGL the piece finds that out itself, the way it always did
  if (!gl) return canvas;
  kinds.set(canvas, kind);
  alive.add(canvas);
  canvas.addEventListener("webglcontextlost", () => forget(canvas));
  // sent now, so the GPU process has it ready before anyone draws with it
  gl.flush();
  if (KINDS[kind].parallel) {
    allowParallelCompile(gl);
    // Where the extension was withheld, its first compile is the one that
    // stalls: a throwaway program takes that now, while the page loads.
    if (hidesParallelCompile()) primeOnceSetUp(gl);
  }
  return canvas;
}

/* Asking for the extension waits on the GPU process, which is busy while the
   canvases just made are set up: a fence says when it is through, checked
   without waiting, and only then is the extension asked for and a throwaway
   program compiled. A second fence says when that stall is over; until then
   `glPoolBusy` holds other GPU work back (gpu-queue.ts), since anything that
   asks the GPU a question meanwhile waits out the stall with the page
   frozen. The program is left in place: deleting one that is still linking
   makes the browser log a warning each time it looks in on it. */
let priming = 0;
const PRIME_GIVE_UP_MS = 3000;

/* True while a canvas made here is still taking its one-time compile stall. */
export function glPoolBusy(): boolean {
  return priming > 0;
}

function primeOnceSetUp(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const gl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? gl : null;
  priming++;
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    priming--;
  };
  /* Calls `then` once the GPU process has gone through everything sent so far. */
  const whenThrough = (then: () => void) => {
    const fence = gl2?.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
    gl.flush();
    const started = performance.now();
    const check = () => {
      if (gl.isContextLost()) return finish();
      if (gl2 && fence && gl2.clientWaitSync(fence, 0, 0) === gl2.TIMEOUT_EXPIRED && performance.now() - started < PRIME_GIVE_UP_MS) {
        setTimeout(check, 30);
        return;
      }
      if (gl2 && fence) gl2.deleteSync(fence);
      then();
    };
    setTimeout(check, 30);
  };
  whenThrough(() => {
    const vertex = gl.getExtension("KHR_parallel_shader_compile") ? gl.createShader(gl.VERTEX_SHADER) : null;
    const fragment = vertex && gl.createShader(gl.FRAGMENT_SHADER);
    const program = fragment && gl.createProgram();
    if (!vertex || !fragment || !program) return finish();
    gl.shaderSource(vertex, "attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }");
    gl.shaderSource(fragment, "precision mediump float; void main(){ gl_FragColor = vec4(0.0); }");
    gl.compileShader(vertex);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    whenThrough(finish);
  });
}

/* Whether canvases are pooled here (desktop) or made and lost one by one (phones). */
export function glPoolOn(): boolean {
  return pools();
}

/* Room for one more: lets an idle canvas of another kind go when the pool is full. */
function makeRoom(kind: GlKind) {
  if (alive.size < MAX_POOLED) return;
  for (const other of Object.keys(spares) as GlKind[]) {
    if (other === kind) continue;
    const idle = spares[other].pop();
    if (idle) {
      lose(idle);
      return;
    }
  }
}

/* A canvas for a piece of this kind to draw on, its context already made where
   the pool is on. Ask it for its context the usual way: a canvas that has one
   hands that one back, whatever attributes are passed. */
export function takeGlCanvas(kind: GlKind): HTMLCanvasElement {
  if (!pools()) return document.createElement("canvas");
  for (let spare = spares[kind].pop(); spare; spare = spares[kind].pop()) {
    if (!contextOf(spare)?.isContextLost()) return spare;
    forget(spare);
  }
  makeRoom(kind);
  return make(kind);
}

/* Hands a canvas back once its piece has deleted what it made on it (programs,
   textures, buffers): it goes back to how a new context starts, for the next
   piece of its kind. A canvas that isn't the pool's, or a pool that is off,
   loses its context as pieces always did. */
export function releaseGlCanvas(canvas: HTMLCanvasElement) {
  const kind = kinds.get(canvas);
  const gl = contextOf(canvas);
  if (!kind || !pools() || !gl || gl.isContextLost() || !alive.has(canvas)) {
    lose(canvas);
    return;
  }
  canvas.remove();
  canvas.removeAttribute("style");
  canvas.removeAttribute("class");
  resetGl(gl);
  canvas.width = 1;
  canvas.height = 1;
  if (!spares[kind].includes(canvas)) spares[kind].push(canvas);
}

/* Loses a canvas's context for good: for one whose piece left things on it that should not be kept. */
export function discardGlCanvas(canvas: HTMLCanvasElement) {
  lose(canvas);
}

/* Makes the canvases a page is about to need, in one go. Call it as early as
   the page can (before its pieces compile anything). */
export function prewarmGlPool(counts: Partial<Record<GlKind, number>>) {
  if (!pools()) return;
  for (const kind of Object.keys(counts) as GlKind[]) {
    const wanted = counts[kind] ?? 0;
    while (spares[kind].length < wanted && alive.size < MAX_POOLED) spares[kind].push(make(kind));
  }
}

/* Lets idle canvases go down to `keep` of each kind, for a page that asked for many on its way out. */
export function trimGlPool(keep = 1) {
  for (const list of Object.values(spares)) {
    while (list.length > keep) lose(list.pop()!);
  }
}

/* Back to the state a new context starts in, with no questions asked of the
   GPU (a query would wait for it). */
function resetGl(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const gl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? gl : null;
  gl.useProgram(null);
  gl2?.bindVertexArray(null);
  for (let index = 0; index < 16; index++) gl.disableVertexAttribArray(index);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  for (let unit = 0; unit < 8; unit++) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    if (gl2) {
      gl2.bindTexture(gl2.TEXTURE_3D, null);
      gl2.bindTexture(gl2.TEXTURE_2D_ARRAY, null);
      gl2.bindSampler(unit, null);
    }
  }
  gl.activeTexture(gl.TEXTURE0);
  for (const cap of [gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.POLYGON_OFFSET_FILL, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE, gl.SCISSOR_TEST, gl.STENCIL_TEST]) gl.disable(cap);
  gl.enable(gl.DITHER);
  if (gl2) {
    gl2.disable(gl2.RASTERIZER_DISCARD);
    gl2.bindBuffer(gl2.UNIFORM_BUFFER, null);
    gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, null);
    gl2.bindBuffer(gl2.PIXEL_UNPACK_BUFFER, null);
    gl2.bindFramebuffer(gl2.READ_FRAMEBUFFER, null);
    gl2.bindFramebuffer(gl2.DRAW_FRAMEBUFFER, null);
    gl2.pixelStorei(gl2.UNPACK_ROW_LENGTH, 0);
    gl2.pixelStorei(gl2.UNPACK_SKIP_ROWS, 0);
    gl2.pixelStorei(gl2.UNPACK_SKIP_PIXELS, 0);
    gl2.pixelStorei(gl2.UNPACK_IMAGE_HEIGHT, 0);
    gl2.pixelStorei(gl2.UNPACK_SKIP_IMAGES, 0);
  }
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFunc(gl.ONE, gl.ZERO);
  gl.blendColor(0, 0, 0, 0);
  gl.colorMask(true, true, true, true);
  gl.depthMask(true);
  gl.depthFunc(gl.LESS);
  gl.depthRange(0, 1);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.clearStencil(0);
  gl.stencilMask(0xffffffff);
  gl.stencilFunc(gl.ALWAYS, 0, 0xffffffff);
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  gl.cullFace(gl.BACK);
  gl.frontFace(gl.CCW);
  gl.polygonOffset(0, 0);
  gl.lineWidth(1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
}
