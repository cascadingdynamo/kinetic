/**
 * What the release smoke check reads from the page (main/smoke.ts): the text the window shows for
 * each key it names, in the current language, so it can tell that a language file was read from
 * inside the package. Read only; it changes nothing.
 */
import { type StringKey, t } from "../shared/strings/index.js";

/** Each key's shown text, null for a key that fails (a missing key, a placeholder it can't fill). */
export function shownTexts(keys: readonly string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of keys) {
    try {
      out[key] = t(key as StringKey);
    } catch {
      out[key] = null;
    }
  }
  return out;
}

declare global {
  interface Window {
    __kineticSmokeTexts?: typeof shownTexts;
  }
}

/** Makes `shownTexts` reachable from main (`executeJavaScript`) in every build. */
export function exposeSmokeTexts(win: Window): void {
  win.__kineticSmokeTexts = shownTexts;
}
