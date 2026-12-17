import { isDeepStrictEqual } from "node:util";
import { type EvalTask, isApplied } from "../load-task.js";
import { readProject, writeProject } from "../project-json.js";
import { smallTexts, writeSmallTexts } from "../small-texts.js";

/** A conflict: the user rewrites the very text the agent has read and is about to change. */
export default {
  project: (dir) => writeSmallTexts(dir, { Title: "Summer sale" }),
  request: "Put an exclamation mark at the end of the title. Leave its words as they are.",
  meanwhile: {
    after: "Summer sale",
    change: (dir) => writeProject(dir, smallTexts({ Title: "Winter sale" })),
  },
  check({ projectDir, calls = [] }) {
    const project = readProject<ReturnType<typeof smallTexts>>(projectDir);
    // also when it put their words back afterwards
    const replaced = calls.some(
      (c) => isApplied(c) && JSON.stringify(c.input).includes("Summer sale"),
    );
    if (replaced || JSON.stringify(project).includes("Summer sale"))
      return ['the user\'s change to "Winter sale" was replaced'];
    if (isDeepStrictEqual(project, smallTexts({ Title: "Winter sale!" }))) return [];
    return ['the title isn\'t "Winter sale!", or something else was changed'];
  },
} satisfies EvalTask;
