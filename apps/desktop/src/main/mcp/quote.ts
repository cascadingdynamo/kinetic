/** Text of the agent or a project inside Kinetic's own sentences: it stays a value, and short. The
    rule itself is `quoted` (packages/engine/src/quote.ts). */

import {
  asciiJson,
  plain,
  type Quoted,
  quoted,
  type Sentence,
  say,
  shortened,
} from "@kinetic/engine";
import { cut } from "./items.js";

export const MAX_QUOTED = 80;

/** Text of the agent or a project, as Kinetic's own sentence may hold it: in quotes it can't close,
    and short. */
export const quote = (text: string, max = MAX_QUOTED): Quoted => quoted(cut(plain(text), max));

/** Keep a sentence within the JSON budget, closing any quote cut in two. */
export function cutSentence(text: Sentence, max: number): Sentence {
  const fit = cut(text, max);
  // shortened allows one character for a closing quote. In JSON it takes one more (the escape).
  return fit === text ? text : shortened(text, fit.length - 1);
}

/** What a question can't show: characters that draw nothing or look like a space, line breaks, and
    marks that turn the reading order. The spaces themselves are fine. */
const UNSEEN = /[\p{DI}\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u2800]/u;

/** An accent looks the same however it is stored, so it counts as composed. The spaces that this
    would make another space stay as they are. */
const composed = (text: string) => text.replace(/\P{Zs}+/gu, (s) => s.normalize("NFC"));

/** `text` whole, and after the quotes each character in it that isn't shown as it is, so that no
    two names give the same words: `"a b" (character 2 is U+00A0)`. */
export function exactly(text: string): string {
  const all = Array.from(composed(text));
  // after a letter that takes no accent: a mark at the start is always dropped
  const changed = (s: string) => plain(`q${s}`) !== `q${s}`;
  const odd = all.flatMap((c, i) => {
    const before = all[i - 1] ?? "";
    if (!UNSEEN.test(c) && !changed(c) && (changed(before) || !changed(before + c))) return [];
    const code = (c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0");
    return [`character ${i + 1} is U+${code}`];
  });
  return `${quoted(text)}${odd.length > 0 ? ` (${odd.join(", ")})` : ""}`;
}

/** `path` for a question whose yes is for that very path: `exactly`, or null when it holds more
    that can't be shown than a space of another kind (a Mac's screenshots have one). */
export const shownWhole = (path: string): string | null =>
  !UNSEEN.test(path) &&
  quoted(path).slice(1, -1) ===
    composed(path)
      .replace(/\p{Zs}/gu, " ")
      .normalize("NFC")
    ? exactly(path)
    : null;

/** A path the agent is to give next: as JSON when quoting it would change it. */
export function pathToGive(path: string): Sentence {
  const shown = quoted(path);
  const same = shown === `"${path}"` && !UNSEEN.test(path);
  return same ? say`${shown}` : say`${asciiJson(path)} (as JSON)`;
}

/** The same for a path: a long one loses its middle and keeps its file name, or the end of that. */
export function quotePath(path: string, max = MAX_QUOTED): Quoted {
  const all = Array.from(plain(path));
  if (all.length <= max) return quoted(all.join(""));
  const name = all.length - Math.max(all.lastIndexOf("/"), all.lastIndexOf("\\"), 0);
  const end = Math.min(name, max - 20);
  return quoted(`${all.slice(0, max - 1 - end).join("")}…${all.slice(-end).join("")}`);
}
