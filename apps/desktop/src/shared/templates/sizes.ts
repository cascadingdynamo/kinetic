/**
 * Video sizes for a new project: the size row's presets (in this order, then Custom) and the bounds
 * of a Custom size. H.264 needs even sizes, so every size is even.
 */

/** The frame rate of every new project. */
export const NEW_PROJECT_FPS = 30;

/** The smallest width or height, in pixels. */
export const SIZE_MIN = 16;
/** The largest width or height, in pixels (8K wide). */
export const SIZE_MAX = 7680;

/** The size row's presets, in order; Custom follows them. Their words come from the `size.describe` strings (`ui/size-text.ts`). */
export const SIZE_PRESETS: readonly { readonly width: number; readonly height: number }[] =
  Object.freeze([
    Object.freeze({ width: 1920, height: 1080 }),
    Object.freeze({ width: 1080, height: 1920 }),
    Object.freeze({ width: 1080, height: 1080 }),
    Object.freeze({ width: 3840, height: 2160 }),
    Object.freeze({ width: 1280, height: 720 }),
  ]);

/**
 * `n` as a size a project can use: rounded up to a whole even number and clamped to
 * SIZE_MIN–SIZE_MAX (a Custom field's commit). Not a number gives SIZE_MIN.
 */
export function evenSize(n: number): number {
  if (Number.isNaN(n)) return SIZE_MIN;
  const whole = Math.ceil(Math.min(Math.max(n, SIZE_MIN), SIZE_MAX));
  return whole % 2 === 0 ? whole : whole + 1;
}

/** Whether `n` is a width or height a project can use: whole, even, within the bounds. */
export function isValidSize(n: number): boolean {
  return Number.isInteger(n) && n >= SIZE_MIN && n <= SIZE_MAX && n % 2 === 0;
}
