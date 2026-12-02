import { en } from "./en.js";
import { formatMessage, MessageError } from "./format.js";
import type { UiText, Values } from "./types.js";

export { en } from "./en.js";
export { formatMessage, MessageError } from "./format.js";
export type { Slot, StringEntry, UiText, Values } from "./types.js";

export type StringKey = keyof typeof en;
export type SlotOf<K extends StringKey> = (typeof en)[K]["slot"];

let locale = "en";
let table: Partial<Record<string, string>> | null = null;

/** Switches the UI language. `table` holds that language's texts by key; null means English. */
export function setLocale(code: string, next: Partial<Record<string, string>> | null): void {
  table = next;
  locale = next === null ? "en" : code;
}

export function currentLocale(): string {
  return locale;
}

/**
 * The text for a key in the current language, with its placeholders filled. A key the language
 * lacks, or whose text does not parse, falls back to English.
 */
export function t<K extends StringKey>(key: K, values: Values = {}): UiText<SlotOf<K>> {
  const local = table?.[key];
  if (typeof local === "string") {
    try {
      return formatMessage(local, values, locale) as UiText<SlotOf<K>>;
    } catch (e) {
      if (!(e instanceof MessageError)) throw e;
    }
  }
  return formatMessage(en[key].text, values, "en") as UiText<SlotOf<K>>;
}

/** The user's own data (file, clip and project names): shown as is, never translated. */
export function userText(s: string): UiText<"data"> {
  return s as UiText<"data">;
}
