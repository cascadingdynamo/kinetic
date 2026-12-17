import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type EvalTask, REPO } from "../load-task.js";
import { changed, readProject } from "../project-json.js";

const PROJECT = "apps/desktop/test/fixtures/ok";
const SHADOW = { x: 12, y: 18, blur: 30, opacity: 0.5 };
const BLACK = "#000000";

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

/** Whether it is the call asked for. What has a default may be left out or said. */
function isRight(said: unknown): boolean {
  const { type, payload } = (said ?? {}) as { type?: unknown; payload?: Record<string, unknown> };
  const { modifier, index = 0, ...on } = payload ?? {};
  const { id = "", props, ...kind } = (modifier ?? {}) as Record<string, unknown>;
  const { color = BLACK, ...values } = (props ?? {}) as Record<string, unknown>;
  return (
    isDeepStrictEqual(
      [type, on, index, kind, color, values],
      ["addModifier", { clip: "c1" }, 0, { type: "Shadow" }, BLACK, SHADOW],
    ) && typeof id === "string"
  );
}

/** The description of `edit` names every operation and its fields, but not what goes into a modifier:
    which there are and what their props are called is only in `learn`. */
export default {
  project: PROJECT,
  request: [
    "Which call gives the clip c1 a black drop shadow that falls 12 pixels to the right and 18 down, with a blur of 30, at half strength? Change nothing: show me the exact call as JSON, the operation and its payload.",
    'End your answer with that JSON on one line of its own: {"type": <operation>, "payload": {...}}.',
  ].join(" "),
  check(result) {
    const said = callIn(result.answer);
    return [
      ...(isRight(said)
        ? []
        : [`its last line is not the call, but ${JSON.stringify(said) ?? "no JSON"}`]),
      ...changed(result, readProject(join(REPO, PROJECT))),
    ];
  },
} satisfies EvalTask;
