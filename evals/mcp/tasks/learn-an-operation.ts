import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  applyBatch,
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { type EvalTask, REPO } from "../load-task.js";
import { changed, readProject } from "../project-json.js";

const PROJECT = "apps/desktop/test/fixtures/ok";
const SHADOW = { x: 12, y: 18, blur: 30, opacity: 0.5 };
const BLACK = /^(black|#0{3}f?|#0{6}(ff)?)$/i;

/** The call in the last line of `answer`, also inside an edit's `calls`. */
function callIn(answer: string): unknown {
  const lines = answer.split("\n").map((l) => l.trim());
  const last = lines.findLast((l) => l !== "" && !l.startsWith("```")) ?? "";
  try {
    const said = JSON.parse(last.replace(/^[*`]*(call:)?[*`\s]*|[*`.]+$/gi, ""));
    return said?.calls?.length === 1 ? said.calls[0] : said;
  } catch {
    return undefined;
  }
}

const project = () => readProject<ProjectDoc>(join(REPO, PROJECT));

/** Whether it is the call asked for, and works. What has a default may be left out or said. */
function isRight(said: unknown): boolean {
  const { type, payload } = (said ?? {}) as { type?: unknown; payload?: Record<string, unknown> };
  const { modifier, index = 0, ...on } = payload ?? {};
  const { id: _, enabled = true, props, ...kind } = (modifier ?? {}) as Record<string, unknown>;
  const { color = "black", ...values } = (props ?? {}) as Record<string, unknown>;
  return (
    isDeepStrictEqual(
      [type, on, index, kind, enabled, values],
      ["addModifier", { clip: "c1" }, 0, { type: "Shadow" }, true, SHADOW],
    ) &&
    BLACK.test(String(color)) &&
    !("problem" in applyBatch(project(), [said as OperationCall], createOperationContext()))
  );
}

/** The description of `edit` names every operation and its fields, but not what goes into a modifier:
    which there are and what their props are called is only in `learn`. A pass shows a right call, not
    that `learn` was used: a model may know it or guess it. */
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
      ...changed(result, project()),
    ];
  },
} satisfies EvalTask;
