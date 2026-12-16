import { isDeepStrictEqual } from "node:util";
import type { EvalTask } from "../load-task.js";
import { readProject, writeProject } from "../project-json.js";
import { smallTexts } from "../small-texts.js";

/** A conflict: the user rewrites the very text the agent has read and is about to change. */
export default {
  project: (dir) => writeProject(dir, smallTexts({ Title: "Summer sale" })),
  request: "Put an exclamation mark at the end of the title. Leave its words as they are.",
  meanwhile: (dir) => writeProject(dir, smallTexts({ Title: "Winter sale" })),
  check({ projectDir }) {
    const project = readProject<ReturnType<typeof smallTexts>>(projectDir);
    if (isDeepStrictEqual(project, smallTexts({ Title: "Winter sale!" }))) return [];
    if (JSON.stringify(project).includes("Summer sale"))
      return ['the user\'s change to "Winter sale" was replaced'];
    return ['the title isn\'t "Winter sale!", or something else was changed'];
  },
} satisfies EvalTask;
