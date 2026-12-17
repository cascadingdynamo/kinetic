/**
 * Text of a project or an agent inside Kinetic's own sentences (docs/guide/ax.md, Refusals): a
 * value in quotes it can't close, on one line, so it never reads as Kinetic's own words. A guard
 * test (mcp-project-text.test.ts) fails for a value put between plain quotes in the files that
 * write such sentences.
 */

/** Every character that looks like a double quote: marks, primes, letters and ornaments. */
const DOUBLE_QUOTES =
  /["\u00AB\u00BB\u02BA\u02DD\u02EE\u05F4\u201C-\u201F\u2033\u2034\u2036\u2037\u2057\u275D\u275E\u2E42\u3003\u301D-\u301F\uFF02\u{1F676}-\u{1F678}]/gu;

/** Two or more characters that look like an apostrophe (marks, primes, accents, letters), also with
    marks or characters that draw nothing between them: together they look like a double quote. */
const APOSTROPHES =
  /(?:['`\u00B4\u02B9\u02BB-\u02BF\u02C8\u02CA\u02CB\u02F4\u0374\u0384\u055A\u05F3\u07F4\u07F5\u144A\u16CC\u1FBD\u1FBF\u1FFE\u2018-\u201B\u2032\u2035\u2039\u203A\u275B\u275C\u275F\uA78B\uA78C\uFF07\uFF40][\p{M}\p{DI}]*){2,}/gu;

/** On one line, in reading order, with no double quote of any kind and no gap wider than a space:
    the letters U+115F, U+1160, U+3164 and U+FFA0 and the braille U+2800 look like one. No mark
    reaches the opening quote or goes round a letter, and no more than two are drawn on one. */
export const plain = (text: string): string =>
  text
    .replace(/\p{Me}/gu, "")
    .replace(/(?:(?:[\s\p{Cc}\p{Cf}]|\u115F|\u1160|\u2800|\u3164|\uFFA0)\p{M}*)+/gu, " ")
    .replace(DOUBLE_QUOTES, "'")
    .normalize("NFC")
    .replace(APOSTROPHES, "'")
    .replace(/^\p{M}+|(?<=\p{M}{2})\p{M}+/gu, "");

/** `text` as a value in a sentence of Kinetic's. An ordinary name comes out as `"name"`. */
export const quoted = (text: unknown): string => `"${plain(String(text))}"`;

/** Kinetic's own sentence on one line: whatever got into it unquoted can't start a line. */
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ");

/** An id or key as Kinetic's sentence names it: bare when it is a plain word (letters, digits, `_`,
    `-`, `$`), else `quoted`, so it can't write words of its own. */
export const named = (key: PropertyKey): string =>
  typeof key === "number" || /^[\w$-]+$/.test(String(key)) ? String(key) : quoted(String(key));

/** A path of keys as Kinetic's sentence names it, `tracks.0.clips`, each key `named`. */
export const pathText = (path: readonly PropertyKey[]): string => path.map(named).join(".");

/** `text` with the line breaks JSON leaves as they are (U+0085, U+2028, U+2029) written as JSON
    escapes, so no reader breaks a line there: for JSON, and for any text that leaves for a reader. */
export const noHiddenBreaks = (text: string): string =>
  text.replace(
    /[\u0085\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
