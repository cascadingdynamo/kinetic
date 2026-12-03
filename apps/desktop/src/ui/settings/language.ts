/**
 * The interface language, chosen once at start: after `loadSettings` and before the first render
 * (main.tsx), so the first frame is already in it. The language setting applies after a restart,
 * so a later change of the setting never switches the running page.
 */
import type { Notice } from "../../shared/notices.js";
import { LANGUAGE_ID } from "../../shared/settings/core.js";
import { en, type StringEntry, setLocale } from "../../shared/strings/index.js";
import { isLocaleCode, languageName } from "../../shared/strings/languages.js";
import { lintLocale } from "../../shared/strings/lint.js";
import { sendDiag } from "../diagnostics.js";
import { setLanguageOptions, storedValue } from "./registry.js";

/** How long the first render waits for the language (both calls together) before English. */
export const LANGUAGE_WAIT_MS = 3000;

let notice: Notice | null = null;

/** The language notice for the start's toasts, once (null when there is none). */
export function takeLanguageNotice(): Notice | null {
  const n = notice;
  notice = null;
  return n;
}

/** Findings that make a text unusable: the key falls back to English. */
const UNUSABLE = new Set(["unknown-key", "empty", "placeholders"]);

/**
 * `table` without the keys `lintLocale` refuses (English lacks the key, the text is empty, or its
 * placeholders differ from English's), so a damaged or hand-edited file shows English for those
 * keys, never a raw `{name}`. The dropped keys go to the diagnostics log.
 */
function usable(code: string, table: Record<string, string>): Record<string, string> {
  const bad = new Set(
    lintLocale(code, table, en as Record<string, StringEntry>)
      .filter((f) => UNUSABLE.has(f.rule))
      .map((f) => f.key),
  );
  if (bad.size === 0) return table;
  warn(`Language: ${bad.size} text(s) in the ${code} file can't be used; English for those`, [
    ...bad,
  ]);
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(table))
    if (!bad.has(key))
      Object.defineProperty(out, key, {
        value: text,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  return out;
}

function warn(msg: string, error?: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      ...(error === undefined
        ? {}
        : { data: Array.isArray(error) ? { keys: error } : { error: String(error) } }),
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
  // one limit for both calls: a stalled main delays the first render by at most `waitMs` here
  const deadline = Date.now() + waitMs;
  const left = () => Math.max(0, deadline - Date.now());
  try {
    const codes = await within(window.kinetic.strings.locales(), left());
    if (codes === "late") {
      warn(`Language: no answer within ${waitMs} ms; using English`);
      return;
    }
    setLanguageOptions(codes);
    const wanted = storedValue(LANGUAGE_ID);
    if (!isLocaleCode(wanted) || wanted === "en") return;
    const table = codes.includes(wanted)
      ? await within(window.kinetic.strings.load(wanted), left())
      : null;
    if (table === "late") {
      warn(`Language: the ${wanted} file didn't load within ${waitMs} ms in all; using English`);
      return;
    }
    if (table === null) {
      warn(`Language: no usable ${wanted} file; using English`);
      notice = { key: "settings.notice.languageUnavailable", language: languageName(wanted) };
      return;
    }
    setLocale(wanted, usable(wanted, table));
  } catch (e) {
    warn("Language: couldn't load it; using English", e);
    setLocale("en", null);
  }
}
