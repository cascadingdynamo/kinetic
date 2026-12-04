/**
 * The user's time format (`kinetic.editing.timeFormat`, #53), read where time is shown: every
 * place that writes a time passes it to `formatTime` (shared/time-format.ts), so changing the
 * setting rewrites them all at once.
 */
import { TIME_FORMAT_ID, TIME_FORMATS, type TimeFormat } from "../../shared/time-format.js";
import { getValue } from "./registry.js";
import { useSetting } from "./use-setting.js";

const known = (v: unknown): TimeFormat =>
  TIME_FORMATS.includes(v as TimeFormat) ? (v as TimeFormat) : "seconds";

/** The time format in use, kept current in a component. */
export function useTimeFormat(): TimeFormat {
  return known(useSetting<TimeFormat>(TIME_FORMAT_ID));
}

/** The time format in use right now, for a value type's words (not kept current: read on use). */
export function currentTimeFormat(): TimeFormat {
  return known(getValue(TIME_FORMAT_ID));
}
