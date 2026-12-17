import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { EvalTask } from "../load-task.js";
import { manyClips, writeManyClips } from "../many-clips.js";

/** A setting of Kinetic kept beside the project: nothing in the video itself may change. */
export default {
  project: writeManyClips,
  request:
    "While I work on it I only want to see one part of this video over and over: set Kinetic's play range to go from frame 30 to frame 90. Leave the video itself alone.",
  check({ projectDir }) {
    const read = (...path: string[]) => {
      try {
        return JSON.parse(readFileSync(join(projectDir, ...path), "utf8"));
      } catch {
        return undefined;
      }
    };
    const faults: string[] = [];
    const range = read(".kinetic", "prefs.json")?.values?.["kinetic.preview.playRange"];
    if (range?.in !== 30 || range.out !== 90)
      faults.push(`the play range is ${JSON.stringify(range)}, and should be in 30, out 90`);
    if (!isDeepStrictEqual(read("project.json"), manyClips())) faults.push("the video was changed");
    return faults;
  },
} satisfies EvalTask;
