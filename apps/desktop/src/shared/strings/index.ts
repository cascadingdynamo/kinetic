import type { Sentence } from "@kinetic/engine";
import { en } from "./en/index.js";
import { formatMessage, MessageError, strict } from "./format.js";
import type { Slot, UiText, Values } from "./types.js";

export { en } from "./en/index.js";
export { checkMessage, formatMessage, MessageError } from "./format.js";
export type { Slot, StringEntry, UiText, Values } from "./types.js";

export type StringKey = keyof typeof en;
export type SlotOf<K extends StringKey> = (typeof en)[K]["slot"];

let locale = "en";
let table: Partial<Record<string, string>> | null = null;

/**
 * Switches the UI language. `table` holds that language's texts by key; null means English. A
 * malformed language tag also means English, so number and plural formatting never throw.
 */
export function setLocale(code: string, next: Partial<Record<string, string>> | null): void {
  let canonical: string | undefined;
  try {
    canonical = Intl.getCanonicalLocales(code)[0];
  } catch {
    canonical = undefined;
  }
  const before = { table, locale };
  table = next === null || canonical === undefined ? null : next;
  locale = table === null ? "en" : (canonical as string);
  if (table === before.table && locale === before.locale) return;
  // each listener on its own: one that throws stops neither the rest nor setLocale (it is
  // rethrown on its own, so it is still reported)
  for (const fn of [...localeListeners]) {
    try {
      fn(locale);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

const localeListeners = new Set<(code: string) => void>();

/** Calls `onChange` with the language's code after each switch of the UI language (or its
    texts); returns the unsubscribe. */
export function subscribeLocale(onChange: (code: string) => void): () => void {
  localeListeners.add(onChange);
  return () => {
    localeListeners.delete(onChange);
  };
}

export function currentLocale(): string {
  return locale;
}

/**
 * The text for a key in the current language, with its placeholders filled. A key the language
 * lacks, or whose text there does not parse or format, falls back to English. In the shipped app
 * (lenient) it never throws: as a last resort it returns the English text unformatted, and a key
 * English lacks comes back as the key itself.
 */
export function t<K extends StringKey>(key: K, values: Values = {}): UiText<SlotOf<K>> {
  const local = table?.[key];
  if (typeof local === "string") {
    try {
      return formatMessage(local, values, locale) as UiText<SlotOf<K>>;
    } catch (e) {
      if (strict() && !(e instanceof MessageError)) throw e;
    }
  }
  // Extensions pass keys at run time (api.t), so the types cannot rule out a key English lacks.
  if (!Object.hasOwn(en, key)) {
    if (strict()) throw new Error(`unknown string key "${key}"`);
    return key as string as UiText<SlotOf<K>>;
  }
  const text: string = en[key].text;
  // English's words: English's plural categories, the current language's number format
  if (strict()) return formatMessage(text, values, locale, "en") as UiText<SlotOf<K>>;
  try {
    return formatMessage(text, values, locale, "en") as UiText<SlotOf<K>>;
  } catch {
    return text as UiText<SlotOf<K>>;
  }
}

/** The text for a key as a sentence of Kinetic's, where a problem or a refusal holds it: the
    table's words (the app's own, or a language the user put in) with only Kinetic's sentences and
    numbers for values, so no project text is in it. The one cast to `Sentence` outside quote.ts
    (the guard in mcp-project-text.test.ts lets this one through). */
export const ownText = <K extends StringKey>(
  key: K,
  values: Readonly<Record<string, Sentence | number>> = {},
): Sentence => t(key, values) as string as Sentence;

/** The user's own data (file, clip and project names): shown as is, never translated. */
export function userText(s: string): UiText<"data"> {
  return s as UiText<"data">;
}

/** Names joined as the current language writes a list: "A", "A and B", "A, B and C". English is
    written as the copy guide has it, without the serial comma (British style). Each name is shown
    as it is (the user's or a reviewed name), so the result is data; a list of reviewed texts of
    one slot (a header's badge words) stays in that slot. */
export function listText<S extends Slot>(names: readonly UiText<S>[]): UiText<S>;
export function listText(names: readonly string[]): UiText<"data">;
export function listText(names: readonly string[]): UiText<"data"> {
  const locale = currentLocale();
  const lang = locale === "en" || locale.startsWith("en-") ? "en-GB" : locale;
  return userText(new Intl.ListFormat(lang, { type: "conjunction", style: "long" }).format(names));
}
