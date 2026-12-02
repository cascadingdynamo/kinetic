/**
 * The interface language, chosen once at start: after `loadSettings` and before the first render
 * (main.tsx), so the first frame is already in it. The language setting applies after a restart,
 * so a later change of the setting never switches the running page.
 */
import type { Notice } from "../../shared/notices.js";
import { LANGUAGE_ID } from "../../shared/settings/core.js";
import { setLocale } from "../../shared/strings/index.js";
import { isLocaleCode, languageName } from "../../shared/strings/languages.js";
import { sendDiag } from "../diagnostics.js";
import { setLanguageOptions, storedValue } from "./registry.js";

/** How long the first render waits for the language file before it renders in English. */
export const LANGUAGE_WAIT_MS = 3000;

let notice: Notice | null = null;

/** The language notice for the start's toasts, once (null when there is none). */
export function takeLanguageNotice(): Notice | null {
  const n = notice;
  notice = null;
  return n;
}

function warn(msg: string, error?: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      ...(error !== undefined ? { data: { error: String(error) } } : {}),
    },
  });
}

/** `p`, or "late" if it hasn't settled within `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ms);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fills the language setting's options from this build's language files, then switches the
 * strings to the stored language. English when none is stored, when the stored value is no
 * language code (main reports that as a bad value), or when main doesn't answer within `waitMs`
 * (logged). A language code whose file is gone or can't be used also gives English, plus one
 * notice; the setting keeps the code. Never rejects.
 */
export async function loadLanguage(waitMs = LANGUAGE_WAIT_MS): Promise<void> {
  setLocale("en", null);
  try {
    const codes = await within(window.kinetic.strings.locales(), waitMs);
    if (codes === "late") {
      warn(`Language: no answer within ${waitMs} ms; using English`);
      return;
    }
    setLanguageOptions(codes);
    const wanted = storedValue(LANGUAGE_ID);
    if (!isLocaleCode(wanted) || wanted === "en") return;
    const table = codes.includes(wanted)
      ? await within(window.kinetic.strings.load(wanted), waitMs)
      : null;
    if (table === "late") {
      warn(`Language: the ${wanted} file didn't load within ${waitMs} ms; using English`);
      return;
    }
    if (table === null) {
      warn(`Language: no usable ${wanted} file; using English`);
      notice = { key: "settings.notice.languageUnavailable", language: languageName(wanted) };
      return;
    }
    setLocale(wanted, table);
  } catch (e) {
    warn("Language: couldn't load it; using English", e);
    setLocale("en", null);
  }
}
