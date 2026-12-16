import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { EvalTask } from "../load-task.js";
import { manyClips, writeManyClips } from "../many-clips.js";

/** One key of one clip among 500: the size moves, so setting the prop itself would stop it. */
export default {
  project: writeManyClips,
  request:
    'The title that says just "Black Friday" grows as it comes in. Let it grow to 160 pixels, not 120, and change nothing else.',
  check({ projectDir }) {
    const doc = JSON.parse(readFileSync(join(projectDir, "project.json"), "utf8"));
    const wanted = manyClips();
    const clips = (d: typeof wanted) => d.tracks.flatMap((t) => t.clips) as { id: string }[];
    const title = (d: typeof wanted) => JSON.stringify(clips(d).find((c) => c.id === "titles-137"));
    const goal = title(wanted).replace('"value":120', '"value":160');
    const faults: string[] = [];
    if (title(doc) !== goal) faults.push(`titles-137 is ${title(doc)}, and should be ${goal}`);
    const others = (d: typeof wanted) => ({
      ...d,
      tracks: d.tracks.map((t) => ({
        ...t,
        clips: (t.clips as { id: string }[]).filter((c) => c.id !== "titles-137"),
      })),
    });
    if (!isDeepStrictEqual(others(doc), others(wanted)))
      faults.push("something else than titles-137 was changed");
    return faults;
  },
} satisfies EvalTask;
