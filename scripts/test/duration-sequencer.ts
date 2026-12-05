import { basename } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";
// @ts-expect-error plain .mjs script
import { fileSeconds, readDurations } from "../test-shards.mjs";

/**
 * Orders files heaviest first by the times in scripts/integration-durations.json (a file not in
 * it counts as their average), ties by name. vitest's own order on a fresh checkout (CI has no
 * result cache) is by file size, which put a 4-line wrapper over a big suite last: it started
 * after 7 minutes and its 870 s run ended the shard at 1347 s (issue #179). Heaviest first keeps
 * the long files off the end of a shard.
 */
export function orderByDuration<T>(
  items: T[],
  key: (item: T) => string,
  durations: Record<string, number>,
): T[] {
  const secs = (t: T) => fileSeconds(key(t), durations) as number;
  return [...items].sort((a, b) => secs(b) - secs(a) || (key(a) < key(b) ? -1 : 1));
}

export default class DurationSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    // only a run of the integration files is ordered here; any other keeps vitest's order
    if (!files.every((f) => f.moduleId.split("\\").join("/").includes("/test/integration/"))) {
      return super.sort(files);
    }
    const durations = readDurations() as Record<string, number>;
    const base = (f: TestSpecification) => {
      const m = /integration\/(.+)$/.exec(f.moduleId.split("\\").join("/"));
      return m?.[1] ?? basename(f.moduleId);
    };
    return orderByDuration(files, base, durations);
  }
}
