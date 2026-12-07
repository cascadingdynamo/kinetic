/**
 * What the release smoke check reads from the page (main/smoke.ts): the text the window shows for
 * each key it names, in the current language, so it can tell that a language file was read from
 * inside the package (read only; it changes nothing), and whether Settings opens in its own
 * window (#120: a second window works in the package).
 */
import { en, type StringKey, t } from "../shared/strings/index.js";
import { openSettings } from "./commands/overlays.js";
import { SETTINGS_WINDOW } from "./settings/window-key.js";
import { getWindow } from "./windows/index.js";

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

/**
 * What the smoke check reads: `texts` as the window shows them, and `english` as the built-in
 * English has them, so the check can tell a language file that was read from English that matches it.
 */
export function smokeReading(keys: readonly string[]): {
  texts: Record<string, string | null>;
  english: Record<string, string | null>;
} {
  return {
    texts: shownTexts(keys),
    english: Object.fromEntries(
      keys.map((k) => [k, Object.hasOwn(en, k) ? en[k as StringKey].text : null]),
    ),
  };
}

/** How long the smoke check gives Settings' window to open and draw. */
export const SMOKE_SETTINGS_MS = 20_000;
/** How often it looks. */
const SMOKE_SETTINGS_POLL_MS = 50;

/**
 * Opens Settings as Ctrl+, does and answers `"opened"` once its window has drawn it, or what went
 * wrong (`"not drawn within 20 s"`, `"not opened: …"`). Never throws.
 */
export async function smokeSettings(o: {
  open(): void;
  drawn(): boolean;
  boundMs: number;
  wait(ms: number): Promise<void>;
  now?: () => number;
}): Promise<string> {
  const now = o.now ?? Date.now;
  try {
    o.open();
  } catch (e) {
    return `not opened: ${e instanceof Error ? e.message : String(e)}`;
  }
  const until = now() + o.boundMs;
  for (;;) {
    if (o.drawn()) return "opened";
    if (now() >= until) return `not drawn within ${o.boundMs / 1000} s`;
    await o.wait(SMOKE_SETTINGS_POLL_MS);
  }
}

/** The smoke check's Settings: the real opener, and Settings drawn in its own window's document. */
const smokeSettingsNow = () =>
  smokeSettings({
    open: () => openSettings({}),
    drawn: () => getWindow(SETTINGS_WINDOW)?.win.document.querySelector("[data-settings]") != null,
    boundMs: SMOKE_SETTINGS_MS,
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  });

declare global {
  interface Window {
    kineticSmokeTexts?: typeof smokeReading;
    kineticSmokeSettings?: typeof smokeSettingsNow;
  }
}

/** Makes `shownTexts` and the Settings check reachable from main (`executeJavaScript`) in every
    build. */
export function exposeSmokeTexts(win: Window): void {
  win.kineticSmokeTexts = smokeReading;
  win.kineticSmokeSettings = smokeSettingsNow;
}
