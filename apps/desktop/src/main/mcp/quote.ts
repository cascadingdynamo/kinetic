/** Text of the agent or a project inside Kinetic's own sentences: it stays a value, and short. The
    rule itself is `quoted` (packages/engine/src/quote.ts). */

import { plain, type Quoted, quoted, type Sentence, shortened } from "@kinetic/engine";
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

/** The same for a path: a long one loses its middle and keeps its file name, or the end of that. */
export function quotePath(path: string, max = MAX_QUOTED): Quoted {
  const all = Array.from(plain(path));
  if (all.length <= max) return quoted(all.join(""));
  const name = all.length - Math.max(all.lastIndexOf("/"), all.lastIndexOf("\\"), 0);
  const end = Math.min(name, max - 20);
  return quoted(`${all.slice(0, max - 1 - end).join("")}…${all.slice(-end).join("")}`);
}
