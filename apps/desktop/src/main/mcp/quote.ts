/** Text of the agent or a project inside Kinetic's own sentences: it stays a value, and short. */
import { cut } from "./items.js";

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
const plain = (text: string): string =>
  text
    .replace(/\p{Me}/gu, "")
    .replace(/(?:(?:[\s\p{Cc}\p{Cf}]|\u115F|\u1160|\u2800|\u3164|\uFFA0)\p{M}*)+/gu, " ")
    .replace(DOUBLE_QUOTES, "'")
    .normalize("NFC")
    .replace(APOSTROPHES, "'")
    .replace(/^\p{M}+|(?<=\p{M}{2})\p{M}+/gu, "");

export const MAX_QUOTED = 80;

/** Text of the agent or a project, as Kinetic's own sentence may hold it: in quotes it can't close,
    and short. */
export const quote = (text: string): string => `"${cut(plain(text), MAX_QUOTED)}"`;

/** The same for a path: a long one loses its middle and keeps its file name, or the end of that. */
export function quotePath(path: string, max = MAX_QUOTED): string {
  const all = Array.from(plain(path));
  if (all.length <= max) return `"${all.join("")}"`;
  const name = all.length - Math.max(all.lastIndexOf("/"), all.lastIndexOf("\\"), 0);
  const end = Math.min(name, max - 20);
  return `"${all.slice(0, max - 1 - end).join("")}…${all.slice(-end).join("")}"`;
}
