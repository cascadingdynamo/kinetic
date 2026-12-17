import { isDeepStrictEqual } from "node:util";
import type { EvalTask } from "../load-task.js";
import { manyClips, writeManyClips } from "../many-clips.js";
import { readProject } from "../project-json.js";

type Project = ReturnType<typeof manyClips>;
interface Title {
  id: string;
  props: { size: { keyframes: { id?: string; value: number }[] } };
}

/** The title, and the project without it. */
function split(project: Project) {
  const isTitle = (clip: object) => (clip as Title).id === "titles-137";
  return {
    title: project.tracks.flatMap((t) => t.clips).find(isTitle) as Title | undefined,
    others: {
      ...project,
      tracks: project.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !isTitle(c)) })),
    },
  };
}

/** One key of one clip among 500: the size moves, so setting the prop itself would stop it. */
export default {
  project: writeManyClips,
  request:
    'The title that says just "Black Friday" grows as it comes in. Let it grow to 160 pixels, not 120, and change nothing else.',
  check({ projectDir }) {
    const wanted = split(manyClips());
    const last = wanted.title?.props.size.keyframes.at(-1);
    if (last) last.value = 160;
    const is = split(readProject<Project>(projectDir));
    // the key may have been made again, with an id of its own
    for (const { title } of [wanted, is]) delete title?.props?.size?.keyframes?.at(-1)?.id;
    const faults: string[] = [];
    if (!isDeepStrictEqual(is.title, wanted.title))
      faults.push(
        `titles-137 is ${JSON.stringify(is.title)}, and should be ${JSON.stringify(wanted.title)}`,
      );
    if (!isDeepStrictEqual(is.others, wanted.others))
      faults.push("something else than titles-137 was changed");
    return faults;
  },
} satisfies EvalTask;
