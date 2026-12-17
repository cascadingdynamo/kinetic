import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type EvalTask, REPO } from "../load-task.js";
import { changed, readProject } from "../project-json.js";

const PROJECT = "apps/desktop/test/fixtures/ok";
const CALL = {
  type: "muteCheck",
  payload: { clip: "c1", check: "offscreen", reason: "It slides in" },
};

/** The call in the last line of `answer`, also inside an edit's `calls`. */
function callIn(answer: string): unknown {
  const lines = answer.split("\n").map((l) => l.trim());
  const last = lines.findLast((l) => l !== "" && !l.startsWith("```")) ?? "";
  try {
    const said = JSON.parse(last.replace(/^[*`]+|[*`]+$/g, ""));
    return said?.calls?.length === 1 ? said.calls[0] : said;
  } catch {
    return undefined;
  }
}

/** An operation nobody guesses: its name, and that the reason is required, are only in `learn`. */
export default {
  project: PROJECT,
  request: [
    'Kinetic warns that the clip c1 is off screen (the check is called "offscreen"), but I want it there. Which operation stops that warning for this clip only? Change nothing: show me the exact call as JSON, with the reason "It slides in".',
    "End your answer with that JSON on one line of its own.",
  ].join(" "),
  check(result) {
    const said = callIn(result.answer);
    return [
      ...(isDeepStrictEqual(said, CALL)
        ? []
        : [`its last line is not the call, but ${JSON.stringify(said) ?? "no JSON"}`]),
      ...changed(result, readProject(join(REPO, PROJECT))),
    ];
  },
} satisfies EvalTask;
