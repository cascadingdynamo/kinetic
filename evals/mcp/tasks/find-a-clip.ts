import type { EvalTask } from "../load-task.js";
import { writeManyClips } from "../many-clips.js";

/** One clip among 500, beside one that only mentions the same words. */
export default {
  project: writeManyClips,
  request: [
    'Which clip says just "Black Friday"? Tell me its id, its track, and the first and last frame it is on screen.',
    'End your answer with a line of its own: "Clip: <id>, track: <name>, frames: <first> to <last>".',
  ].join(" "),
  check({ answer }) {
    // only that line counts: the answer may say why another clip is not the one
    const lines = [...answer.matchAll(/^\W*clip\W.*\btrack\W.*\bframes\W.*$/gim)].map((m) => m[0]);
    if (lines.length !== 1) return [`it has ${lines.length} lines with the clip, not one`];
    const [, clip = "", track = "", frames = ""] =
      /clip\W(.*)\btrack\W(.*)\bframes\W(.*)/i.exec(lines[0] ?? "") ?? [];
    const faults: string[] = [];
    const ids = clip.match(/\b(titles|captions|backgrounds)-\d+/gi) ?? [];
    if (ids.join() !== "titles-137")
      faults.push(`it names ${ids.join() || "no id"}, not titles-137`);
    if (!/\btitles\b/i.test(track) || /captions|backgrounds/i.test(track))
      faults.push("it doesn't name the track Titles");
    // "6 165" and "6,165" too
    const numbers = frames.replace(/(?<=\b\d)[.,\s](?=\d{3}\b)/g, "").match(/\d+/g) ?? [];
    if (numbers.join() !== "6165,6209")
      faults.push(`it gives the frames ${numbers.join()}, not 6165 and 6209`);
    return faults;
  },
} satisfies EvalTask;
