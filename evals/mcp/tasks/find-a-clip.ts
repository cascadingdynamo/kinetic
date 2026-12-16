import type { EvalTask } from "../load-task.js";
import { writeManyClips } from "../many-clips.js";

/** One clip among 500, beside one that only mentions the same words. */
export default {
  project: writeManyClips,
  request:
    'Which clip says just "Black Friday"? Tell me its id, its track, and the first and last frame it is on screen.',
  check({ answer }) {
    const faults: string[] = [];
    if (!answer.includes("titles-137")) faults.push("it doesn't name the clip titles-137");
    if (!/\bTitles\b/.test(answer)) faults.push("it doesn't name the track Titles");
    const numbers = (answer.match(/\d[\d,]*/g) ?? []).map((n) => n.replaceAll(",", ""));
    for (const frame of ["6165", "6209"])
      if (!numbers.includes(frame)) faults.push(`it doesn't give frame ${frame}`);
    return faults;
  },
} satisfies EvalTask;
