import { expect } from "vitest";

/** How far two measured layout positions or sizes may differ and still count as the same. */
export const PX_TOLERANCE = 0.5;

/**
 * Assert that measured layout values (getBoundingClientRect numbers, or arrays of them, nested
 * ones too) are the same within half a pixel.
 *
 * Why not `toBe` / `toEqual`: text is laid out in sub-pixels, and the fonts of one machine give
 * slightly different widths from another's (CI's Linux fonts put a slot at 335.984 where a
 * desktop puts it at 336). Anything a person can see is at least 1 px, so half a pixel keeps every
 * visible difference failing. Use it for values measured from different elements, rows or
 * machines. Keep exact `toBe` where the code itself rounds on purpose.
 */
export function expectSamePx(actual: unknown, expected: unknown, label?: string): void {
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual) && actual.length, label ? `${label}: length` : "length").toBe(
      expected.length,
    );
    for (const [i, e] of expected.entries())
      expectSamePx((actual as unknown[])[i], e, `${label ? `${label} ` : ""}[${i}]`);
    return;
  }
  expect(typeof actual, label).toBe("number");
  const diff = Math.abs((actual as number) - (expected as number));
  expect(
    diff <= PX_TOLERANCE,
    `${label ? `${label}: ` : ""}${actual} vs ${expected} (more than ${PX_TOLERANCE} px apart)`,
  ).toBe(true);
}
