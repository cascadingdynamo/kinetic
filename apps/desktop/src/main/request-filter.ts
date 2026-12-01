/**
 * Which requests the render host's session lets through (kept free of Electron for unit tests).
 * Only the app's own scheme (the host page and worker bundles), blob: (component code, made by
 * the page) and data:. Not file:: nothing in the page loads from disk, so a file: request could
 * only be component code reaching for the user's files. The CSP blocks these first; this is the
 * second line.
 */
export const RENDER_HOST_SCHEME = "kinetic-host";

const ALLOWED_SCHEMES = new Set(["blob:", "data:", `${RENDER_HOST_SCHEME}:`]);

export function requestScheme(url: string): { scheme: string; allowed: boolean } {
  let scheme = "invalid:";
  try {
    scheme = new URL(url).protocol;
  } catch {
    // unparsable URL: blocked
  }
  return { scheme, allowed: ALLOWED_SCHEMES.has(scheme) };
}
