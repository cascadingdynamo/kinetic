/**
 * Which requests a window's session lets through (kept free of Electron for unit tests).
 * Each session passes only its own app scheme, blob: (made by the page) and data:. Not file::
 * nothing in the page loads from disk, so a file: request could only be code reaching for the
 * user's files. The CSP blocks these first; this is the second line.
 */
export const RENDER_HOST_SCHEME = "kinetic-host";
export const UI_SCHEME = "kinetic-ui";

/** Schemes (without the colon) each window's session allows. */
export const RENDER_HOST_ALLOWED = [RENDER_HOST_SCHEME, "blob", "data"];
export const UI_ALLOWED = [UI_SCHEME, "blob", "data"];

export function requestScheme(
  url: string,
  allowed: readonly string[],
): { scheme: string; allowed: boolean } {
  let scheme = "invalid:";
  try {
    scheme = new URL(url).protocol;
  } catch {
    // unparsable URL: blocked
  }
  return { scheme, allowed: allowed.includes(scheme.slice(0, -1)) };
}
