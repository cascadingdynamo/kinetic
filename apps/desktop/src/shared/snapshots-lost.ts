/**
 * How many of a project's `count` snapshots go when Snapshots Kept becomes `next`: for the window's
 * question and for the one put to an agent's client. They go when the next snapshot is taken, so it
 * is counted with them (12 kept at 5: the 13th is taken, 8 go). A number the snapshots fit in loses
 * only the oldest at the next one, as it always does: 0.
 */
export function snapshotsLost(count: number, next: number): number {
  const kept = Math.max(1, Math.floor(next));
  return count <= kept ? 0 : count + 1 - kept;
}
