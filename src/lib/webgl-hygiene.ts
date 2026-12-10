/* Three habits for every WebGL canvas on the site, installed once from the root
   (and by gl-pool.ts before it makes its first canvas).

   A reload doesn't run React's cleanups, so the old page's contexts stay
   alive while the new page makes its own. A few reloads in a row run the
   browser past its context limit: it kills contexts (each then paints as a
   white box) and, pushed far enough, the GPU process stalls and the tab
   freezes. So every context is let go on `pagehide`, before the next page
   starts.

   And a canvas whose context is killed anyway is hidden until it's restored,
   so a lost one never shows as a white rectangle. Components that rebuild on
   loss (gl-budget.ts) make a fresh canvas, which starts visible.

   And on desktop Linux no context is given KHR_parallel_shader_compile. There
   Chrome draws through OpenGL, and a context that has asked for the extension
   stops the whole GPU process for 100 to 200 ms the first time it compiles a
   shader (measured on an NVIDIA card: every frame on screen freezes, whether
   the page waits for the compile or polls for it), where the same compile
   without the extension takes a few milliseconds. Every piece that uses the
   extension (three.js, the name shaders, the rank fire, the foils) already
   compiles the plain way when it is missing. Windows and macOS keep it: there
   it is what keeps a slow compile off the page. A context that compiles many
   heavy programs over its life (the theme backdrops: a theme's shader takes
   100 to 400 ms to compile, and they change every few seconds) asks for it
   back with `allowParallelCompile` and pays that one stall once. */

const PARALLEL_COMPILE = "KHR_parallel_shader_compile";

/* Whether contexts here go without the extension unless they ask for it. */
export function hidesParallelCompile(): boolean {
  return typeof navigator !== "undefined" && /Linux|X11|CrOS/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
}

const hidden = new WeakMap<object, (name: string) => unknown>();

/* Gives a context the extension back where it was withheld. */
export function allowParallelCompile(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const original = hidden.get(gl);
  if (!original) return;
  hidden.delete(gl);
  (gl as { getExtension: unknown }).getExtension = original;
}

let installed = false;

export function installWebGlHygiene(): void {
  if (installed || typeof window === "undefined" || typeof HTMLCanvasElement === "undefined") return;
  installed = true;
  /* Weakly held, and dropped once lost (a dispose's loseContext() included):
     a page that makes and drops contexts for hours must not keep every one. */
  const live = new Set<WeakRef<WebGLRenderingContext | WebGL2RenderingContext>>();
  const seen = new WeakSet<object>();
  const original = HTMLCanvasElement.prototype.getContext;
  const noParallelCompile = hidesParallelCompile();
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    const context = (original as (...args: unknown[]) => RenderingContext | null).call(this, type, ...rest);
    if (context && (type === "webgl" || type === "webgl2" || type === "experimental-webgl") && !seen.has(context)) {
      seen.add(context);
      if (noParallelCompile) {
        const gl = context as WebGLRenderingContext;
        const getExtension = gl.getExtension;
        hidden.set(gl, getExtension as (name: string) => unknown);
        gl.getExtension = function (this: WebGLRenderingContext, name: string) {
          return name === PARALLEL_COMPILE ? null : getExtension.call(this, name);
        } as typeof gl.getExtension;
      }
      const ref = new WeakRef(context as WebGLRenderingContext);
      live.add(ref);
      const canvas = this;
      canvas.addEventListener("webglcontextlost", () => {
        canvas.style.visibility = "hidden";
        live.delete(ref);
      });
      canvas.addEventListener("webglcontextrestored", () => {
        canvas.style.visibility = "";
        live.add(ref);
      });
    }
    return context;
  } as typeof HTMLCanvasElement.prototype.getContext;

  window.addEventListener("pagehide", (event) => {
    // a page kept in the back/forward cache comes back as it was: keep its contexts
    if (event.persisted) return;
    // hidden first, in the same frame: a lost context paints white, and the
    // old page can stay on screen a moment before the next one replaces it
    const contexts = [...live].map((ref) => ref.deref()).filter((context) => context !== undefined);
    for (const context of contexts) {
      if (context.canvas instanceof HTMLCanvasElement) context.canvas.style.visibility = "hidden";
    }
    for (const context of contexts) {
      try {
        context.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // already gone
      }
    }
    live.clear();
  });
}
