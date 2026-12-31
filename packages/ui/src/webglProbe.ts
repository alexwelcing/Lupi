/** Attempt to obtain a WebGL2 context from a throwaway canvas. Cleans up the
 *  context to avoid leaking a GL context (browsers cap live contexts,
 *  typically ~16). */
export function canCreateWebGL2Context(): boolean {
  if (typeof document === 'undefined') return true; // SSR / non-DOM: assume capable
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    // The capability probe never draws. Avoid the default 300 × 150 buffer.
    canvas.width = canvas.height = 1;
    // `failIfMajorPerformanceCaveat` is intentionally NOT set: a software
    // (SwiftShader) context still renders a molecule, just slowly — far better
    // than a blank screen. We only fall back when NO context can be made.
    const attrs: WebGLContextAttributes = { failIfMajorPerformanceCaveat: false };
    const gl = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
    if (!gl) return false;
    // Proactively release the probe context so we don't burn one of the
    // browser's limited live-context slots before the real <Canvas> mounts.
    const lose = gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return true;
  } catch {
    // Some locked-down browsers throw rather than returning null.
    return false;
  } finally {
    canvas = null;
  }
}
