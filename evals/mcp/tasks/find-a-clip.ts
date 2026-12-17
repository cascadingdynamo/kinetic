import { lastLine, numbersIn } from "../last-line.js";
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
    const said = lastLine(answer, /^\W*clip\W(.*)\btrack\W(.*)\bframes\W(.*)/i);
    if (!said) return ["it has no line with the clip"];
    const [clip = "", track = "", frames = ""] = said;
    const faults: string[] = [];
    const ids = clip.match(/\b(titles|captions|backgrounds)-\d+/gi) ?? [];
    if (ids.join() !== "titles-137")
      faults.push(`it names ${ids.join() || "no id"}, not titles-137`);
    if (!/\btitles\b/i.test(track) || /captions|backgrounds/i.test(track))
      faults.push("it doesn't name the track Titles");
    const numbers = numbersIn(frames);
    if (numbers.join() !== "6165,6209")
      faults.push(`it gives the frames ${numbers.join()}, not 6165 and 6209`);
    return faults;
  },
} satisfies EvalTask;
