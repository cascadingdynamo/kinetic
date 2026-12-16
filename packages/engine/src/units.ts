/**
 * The words a number names its unit with: one fixed list, so agents meet the same units
 * everywhere (an operation's payload member, a component's or modifier's prop). Time is whole
 * frames (hard rule 1). `@kinetic/project` re-exports this list; it lives here because props are
 * engine data and the engine may not import the project package.
 */
export const UNIT_WORDS = [
  "frames",
  "pixels",
  "degrees",
  "fraction 0–1",
  "percent",
  "place",
  "frames per second",
  "multiplier",
  "count",
] as const;

export type UnitWord = (typeof UNIT_WORDS)[number];

/** A unit word in running text (singular or plural; "frames per second" is found by "frames"). */
const UNIT =
  /\bframes?\b|\bpixels?\b|\bdegrees?\b|\bfraction 0[–-]1\b|\bpercent\b|\bplace\b|\bmultipliers?\b|\bcounts?\b/i;
/** Seconds as a unit of time ("frames per second" is a rate, "the second half" an ordinal). */
const SECONDS = /\bseconds\b|\bsecs?\b|\b\d+(\.\d+)? ?second\b|\bin second\b/i;
const SECONDS_OK = /\bper second\b/gi;

/** Whether `text` names a unit from `UNIT_WORDS`. */
export function namesUnit(text: string): boolean {
  return UNIT.test(text);
}

/** Whether `text` measures time in seconds (refused: Kinetic's time is whole frames). */
export function measuresTimeInSeconds(text: string): boolean {
  return SECONDS.test(text.replace(SECONDS_OK, ""));
}

export function isUnitWord(v: unknown): v is UnitWord {
  return (UNIT_WORDS as readonly unknown[]).includes(v);
}
