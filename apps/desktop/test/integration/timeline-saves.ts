import type { AppHarness } from "./app-harness.js";

/**
 * Arm before nudging one clip. The page moves immediately, but History records each changed
 * start only after main answers the write. Merging nudges advances the entry's sequence and
 * keeps every "from" touch, even when reversing direction drops the entry's shift markers.
 */
export async function expectNudgeSaves(
  a: Pick<AppHarness, "ui" | "waitFor">,
  clip: string,
  expected: number,
) {
  const saved = `window.__kineticTest.history.entries()
    .filter(e => e.done && e.by === "you" && e.target === "project")
    .flatMap(e => e.touched
      .filter(t => t.clip === ${JSON.stringify(clip)} && t.path.length === 1 && t.path[0] === "from")
      .map(() => e.seq))`;
  const read = async () => {
    const writes = (await a.ui(saved)) as number[];
    return { seq: Math.max(0, ...writes), count: writes.length };
  };
  const before = await read();
  return async () => {
    let last = before;
    let observations = 0;
    while (last.count - before.count < expected) {
      // The harness's default bound covers one write, including its slow-disk steps.
      await a.waitFor(`${saved}.some(seq => seq > ${last.seq})`, {
        label: `saved nudge of ${clip} after write ${last.seq}, ${last.count - before.count}/${expected} saved`,
      });
      const next = await read();
      if (next.seq <= last.seq || next.count <= last.count)
        throw new Error("Saved nudge disappeared from History");
      last = next;
      observations++;
    }
    return observations;
  };
}
