import type { AppHarness } from "./app-harness.js";

/** Window pixels after OS scaling, as in the template picker tests. */
export const editingSizes: { size: [number, number]; title: string }[] = [
  { size: [1280, 800], title: "1280×800" },
  { size: [2259, 1271], title: "3840×2160 at 1.7×" },
];

/** Windows CI clamps native windows to its small desktop. In that case use
 * the off-screen renderer at the requested size and verify the page itself. */
export async function verifyEditingSize(a: AppHarness, [width, height]: [number, number]) {
  const zoom = await a.zoom();
  const fits = `Math.abs(innerWidth * ${zoom} - ${width}) <= 1 && Math.abs(innerHeight * ${zoom} - ${height}) <= 1`;
  if (!(await a.ui(fits))) await a.emulateViewport(width, height);
  await a.waitFor(fits, { label: `editor viewport at ${width}×${height}` });
  await a.settle();
}
