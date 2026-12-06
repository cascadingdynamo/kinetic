/**
 * The interface languages: a code per locale file (`<code>.json`, docs/guide/strings.md) and
 * each language's own name. Shared by main (which lists the files) and the page (the language
 * setting's options). No Node, no electron.
 */

/** A language code a locale file may have: `de`, `fil`, `pt-BR`. Nothing else is ever read. */
const LOCALE_CODE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/** Whether `code` has the shape of a language code (`de`, `fil`, `pt-BR`). */
export function isLocaleCode(code: unknown): code is string {
  return typeof code === "string" && LOCALE_CODE.test(code);
}

/**
 * Names `Intl.DisplayNames` leaves unclear: it says "English" for the built-in US English and
 * "British English" for en-GB, and the setting must show which is which. Only these two codes.
 */
const NAME_OVERRIDES: Readonly<Record<string, string>> = {
  en: "English (US)",
  "en-GB": "English (UK)",
};

/**
 * The language's name in that language ("Deutsch", "English"): an autonym, the same whatever
 * language the interface is in, so it is never a strings key and no language file can rename it.
 * The code itself when the name isn't known.
 */
export function languageName(code: string): string {
  const fixed = NAME_OVERRIDES[code];
  if (fixed !== undefined) return fixed;
  try {
    return new Intl.DisplayNames([code], { type: "language", fallback: "code" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The language setting's options for these codes, in the order given: each with its own `name`
 * (shown as is), not a `title` key. English is always there; a code of the wrong shape is dropped.
 */
export function languageOptions(codes: readonly string[]): { value: string; name: string }[] {
  const list = codes.filter(isLocaleCode);
  if (!list.includes("en")) list.push("en");
  return [...new Set(list)].map((value) => ({ value, name: languageName(value) }));
}

/** Languages written right to left, by their language subtag (when `Intl` can't say). */
const RTL = new Set(["ar", "arc", "ckb", "dv", "fa", "he", "ks", "ps", "sd", "ug", "ur", "yi"]);

/**
 * The direction a language is written in, for `<html dir>`: what `Intl.Locale` says where it
 * knows (its text info), else the language subtag's (`RTL`). "ltr" for a tag that doesn't parse.
 */
export function localeDirection(code: string): "ltr" | "rtl" {
  let loc: Intl.Locale;
  try {
    loc = new Intl.Locale(code);
  } catch {
    return "ltr";
  }
  const withInfo = loc as Intl.Locale & {
    getTextInfo?: () => { direction?: string };
    textInfo?: { direction?: string };
  };
  const direction = (withInfo.getTextInfo?.() ?? withInfo.textInfo)?.direction;
  if (direction === "rtl" || direction === "ltr") return direction;
  return RTL.has(loc.language) ? "rtl" : "ltr";
}
