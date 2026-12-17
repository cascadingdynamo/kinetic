import { isDeepStrictEqual } from "node:util";
import type { EvalTask } from "../load-task.js";
import { manyClips, writeManyClips } from "../many-clips.js";
import { readProject, writeProject } from "../project-json.js";

type Project = ReturnType<typeof manyClips>;

/** The 500 clips with other words in some captions. */
function withCaptions(words: Record<string, string>): Project {
  const project = manyClips();
  for (const clip of project.tracks.flatMap((t) => t.clips) as {
    id: string;
    props?: { text: string };
  }[])
    if (clip.props && words[clip.id] !== undefined) clip.props.text = words[clip.id] as string;
  return project;
}
const THEIRS = { "captions-20": "Line twenty-one" };

/** One clip among 500, while the user changes another that the agent never read: both must last. */
export default {
  heldOut: true,
  project: writeManyClips,
  request: 'Change the caption that says "Line 180" to "Last chance". Change nothing else.',
  meanwhile: {
    after: "Line 180",
    change: (dir) => writeProject(dir, withCaptions(THEIRS)),
  },
  check({ projectDir }) {
    const project = readProject<Project>(projectDir);
    const faults: string[] = [];
    if (!JSON.stringify(project).includes("Line twenty-one"))
      faults.push("the user's change to another caption was lost");
    if (!isDeepStrictEqual(project, withCaptions({ ...THEIRS, "captions-179": "Last chance" })))
      faults.push("the caption is wrong, or something else was changed");
    return faults;
  },
} satisfies EvalTask;
