import { z } from "zod";

/**
 * Text of a project or an agent inside Kinetic's own sentences (docs/guide/ax.md, Refusals): a
 * value in quotes it can't close, on one line, so it never reads as Kinetic's own words. A guard
 * test (mcp-project-text.test.ts) fails for a value put between plain quotes in the files that
 * write such sentences.
 */

/** Every character that looks like a double quote: marks, primes, letters and ornaments. */
const DOUBLE_QUOTES =
  /["\u00A8\u00AB\u00BB\u02BA\u02DD\u02EE\u02F5\u02F6\u05F4\u1CD3\u201C-\u201F\u2033\u2034\u2036\u2037\u2057\u275D\u275E\u2E42\u3003\u301D-\u301F\uFF02\u{1F676}-\u{1F678}]/gu;

/** Marks drawn as a double quote over or under the letter before them (one that composes with it,
    as in ő, is gone by then). */
const QUOTE_MARKS = /[\u0308\u030B\u030E\u0348\u1AB2]/gu;

/** Two or more characters that look like an apostrophe (marks, primes, accents, letters), also with
    marks or characters that draw nothing between them: together they look like a double quote. */
const APOSTROPHES =
  /(?:['`\u00B4\u02B9\u02BB-\u02BF\u02C8\u02CA\u02CB\u02F4\u0374\u0384\u055A\u05F3\u07F4\u07F5\u144A\u16CC\u1FBD\u1FBF\u1FFE\u2018-\u201B\u2032\u2035\u2039\u203A\u275B\u275C\u275F\uA78B\uA78C\uFF07\uFF40][\p{M}\p{DI}]*){2,}/gu;

/** On one line, in reading order, with no double quote of any kind and no gap wider than a space
    (the joiners U+200C and U+200D stay: Persian words and emoji need them, and they draw nothing):
    the letters U+115F, U+1160, U+3164 and U+FFA0 and the braille U+2800 look like one. No mark
    reaches the opening quote or goes round a letter, and no more than two are drawn on one. */
export const plain = (text: string): string =>
  text
    .replace(/\p{Me}/gu, "")
    .replace(
      /(?:(?:[[\s\p{Cc}\p{Cf}]--[\u200C\u200D]]|\u115F|\u1160|\u2800|\u3164|\uFFA0)\p{M}*)+/gv,
      " ",
    )
    .replace(DOUBLE_QUOTES, "'")
    .normalize("NFC")
    .replace(QUOTE_MARKS, "'")
    .replace(APOSTROPHES, "'")
    .replace(/^\p{M}+|(?<=\p{M}{2})\p{M}+/gu, "");

declare const SENTENCE: unique symbol;
declare const QUOTED: unique symbol;
/** Text of a project or an agent, made safe to stand in a sentence of Kinetic's: only `quoted`,
    `named` and `pathText` make one. */
export type Quoted = string & { readonly [QUOTED]: true };
/** Kinetic's own words, for an agent or the terminal: only `say` and `joined` make one, so the
    compiler finds any project text put in one unquoted. */
export type Sentence = string & { readonly [SENTENCE]: true };

/** A literal string type: Kinetic's own constant, never `string` or a pattern such as
    `${string}.x`, which could hold anything. */
type Own<T> = T extends string ? ({} extends Record<T, 1> ? never : T) : never;
type Hole<T> = T extends Sentence | Quoted | number ? T : Own<T>;
type Holes<H extends readonly unknown[]> = { [K in keyof H]: Hole<H[K]> };

/** A sentence of Kinetic's: each hole is a `Quoted` value, a number, another `Sentence` or a
    string literal of Kinetic's own. */
export function say<const H extends readonly unknown[]>(
  text: TemplateStringsArray,
  ...holes: H & Holes<H>
): Sentence {
  return text.reduce((all, part, i) => all + String(holes[i - 1]) + part) as Sentence;
}

/** Sentences and values one after the other, with `separator` between them. */
export const joined = <S extends string>(
  parts: readonly (Sentence | Quoted)[],
  separator: Own<S>,
): Sentence => parts.join(separator) as Sentence;

/** The sentences given, one after the other with a space; those left out ("", null, false) skipped. */
export const sentences = (parts: readonly (Sentence | "" | null | undefined | false)[]): Sentence =>
  parts.filter(Boolean).join(" ") as Sentence;

/** Part of a sentence, still Kinetic's words: cut it only where no quoted value is cut in two. */
export const sliced = (text: Sentence, start: number, end?: number): Sentence =>
  text.slice(start, end) as Sentence;

/** The sentence cut to at most `max` characters with `…`; a quoted value cut in two is closed, so
    no word after it reads as quoted or Kinetic's text as the value's. */
export function shortened(text: Sentence, max: number): Sentence {
  if (text.length <= max) return text;
  const start = text.slice(0, max - 2).replace(/[\uD800-\uDBFF]$/, "");
  return `${start}${(start.split('"').length - 1) % 2 ? '"' : ""}…` as Sentence;
}

/** The sentence with its first letter a capital. */
export const capitalized = (text: Sentence): Sentence =>
  (text.charAt(0).toUpperCase() + text.slice(1)) as Sentence;

/** The sentence with its first letter small, to go on from words before it. */
export const uncapitalized = (text: Sentence): Sentence =>
  (text.charAt(0).toLowerCase() + text.slice(1)) as Sentence;

/** A list of Kinetic's own words (a tuple of string literals, `as const`), with `separator`. */
export const listed = <const T extends readonly string[], S extends string>(
  items: T & { [K in keyof T]: Own<T[K]> },
  separator: Own<S>,
): Sentence => items.join(separator) as Sentence;

/** `text` as a value in a sentence of Kinetic's. An ordinary name comes out as `"name"`. */
export const quoted = (text: unknown): Quoted => `"${plain(String(text))}"` as Quoted;

/** Kinetic's own sentence on one line: whatever got into it unquoted can't start a line. */
export const oneLine = <T extends string>(text: T): T =>
  text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ") as T;

/** The sentence with each `` `word` `` that `names` has (Kinetic's own words, `as const`) put in
    its place. */
export const renamed = <const N extends Readonly<Record<string, string>>>(
  text: Sentence,
  names: N & { [K in keyof N]: Own<N[K]> },
): Sentence =>
  text.replace(/`(\w+)`/g, (whole, name: string) =>
    Object.hasOwn(names, name) ? (names as Record<string, string>)[name]! : whole,
  ) as Sentence;

/** An id or key as Kinetic's sentence names it: bare when it is a plain word (letters, digits, `_`,
    `-`, `$`), else `quoted`, so it can't write words of its own. */
export const named = (key: PropertyKey): Quoted =>
  typeof key === "number" || /^[\w$-]+$/.test(String(key))
    ? (String(key) as Quoted)
    : quoted(String(key));

/** An id made of words and dots (`kinetic.agents.editing`, `Math.random`) as Kinetic's sentence
    names it: bare when it is only that, else `quoted`. */
export const dotted = (id: string): Quoted =>
  /^[\w$-]+(\.[\w$-]+)*$/.test(id) ? (id as Quoted) : quoted(id);

/** A file's path as Kinetic's sentence names it: bare when it is only letters, digits and
    `$./@+_-`, else `quoted`. */
export const fileNamed = (path: string): Quoted =>
  /^[\w$./@+-]+$/.test(path) ? (path as Quoted) : quoted(path);

/** A path of keys as Kinetic's sentence names it, `tracks.0.clips`, each key `named`. */
export const pathText = (path: readonly PropertyKey[]): Quoted =>
  path.map(named).join(".") as Quoted;

/** `v` as JSON on one line, a value in a sentence of Kinetic's: each text in it stands between
    quotes it can't close (JSON escapes them), as data. */
export const jsonOf = (v: unknown): Quoted =>
  noHiddenBreaks(JSON.stringify(v) ?? String(v)) as Quoted;

/** `text` as JSON in printable ASCII alone, so that every character of it can be told. */
export const asciiJson = (text: string): Quoted =>
  JSON.stringify(text).replace(
    /[^ -~]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  ) as Quoted;

/** `text` with the line breaks JSON leaves as they are (U+0085, U+2028, U+2029) written as JSON
    escapes, so no reader breaks a line there: for JSON, and for any text that leaves for a reader. */
export const noHiddenBreaks = (text: string): string =>
  text.replace(
    /[\u0085\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** A value from zod's issue (an option of an enum or literal), as a sentence of Kinetic's names it. */
const valueText = (v: unknown): Quoted =>
  typeof v === "string" ? quoted(v) : jsonOf(typeof v === "bigint" ? String(v) : v);

const zodWords = z.locales.en().localeError;

/**
 * What zod says of an issue, as a sentence of Kinetic's. zod's own words for an issue that carries
 * values (options, keys, a prefix or pattern), which may be the project's, are never used: the
 * sentence is Kinetic's, each value quoted. zod's words for the other codes hold only type names
 * and numbers. A schema's own message is Kinetic's and stays; its schemas put input in one only
 * through `quoted` (the guard test in mcp-project-text.test.ts plants marks to check them).
 */
export function zodSays(issue: z.core.$ZodIssue): Sentence {
  const own = (): Sentence | null => {
    const said = zodWords({ ...issue, input: undefined });
    return issue.message === (typeof said === "string" ? said : said?.message)
      ? null
      : (issue.message as Sentence);
  };
  const list = (vs: readonly unknown[]) => joined(vs.map(valueText), " | ");
  switch (issue.code) {
    case "unrecognized_keys":
      return (
        own() ??
        say`Unrecognized ${issue.keys.length === 1 ? "key" : "keys"}: ${joined(issue.keys.map(quoted), ", ")}`
      );
    case "invalid_value":
      return (
        own() ??
        (issue.values.length === 1
          ? say`Expected ${valueText(issue.values[0])}`
          : say`Expected one of ${list(issue.values)}`)
      );
    case "invalid_union": {
      // a discriminated union's options; zod's types leave the member out
      const options = (issue as { options?: readonly unknown[] }).options;
      return options?.length
        ? (own() ?? say`Invalid discriminator value. Expected ${list(options)}`)
        : (issue.message as Sentence);
    }
    case "invalid_format":
      if (issue.format === "starts_with")
        return own() ?? say`Must start with ${quoted((issue as { prefix?: string }).prefix)}`;
      if (issue.format === "ends_with")
        return own() ?? say`Must end with ${quoted((issue as { suffix?: string }).suffix)}`;
      if (issue.format === "includes")
        return own() ?? say`Must include ${quoted((issue as { includes?: string }).includes)}`;
      if (issue.format === "regex")
        return own() ?? say`Must match the pattern ${quoted(issue.pattern)}`;
      return issue.message as Sentence;
    default:
      // invalid_type, too_big, too_small, not_multiple_of, invalid_key, invalid_element and
      // custom: zod's words hold only type names and numbers, or are the schema's own.
      return issue.message as Sentence;
  }
}
