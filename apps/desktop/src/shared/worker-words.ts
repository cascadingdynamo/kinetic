/**
 * Kinetic's words for what a render worker sends (`WorkerProblem`, `WorkerClipError`), made where
 * they are read: the host page and the UI window, never the worker, whose component code can
 * change any function there. Only facts cross; each text of theirs goes into a sentence `quoted`.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  clipErrorText,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import { type Problem, validateProject } from "@kinetic/project";
import type { ComponentInfo } from "../worker/describe-components.js";
import type { WorkerClipError, WorkerProblem } from "../worker/protocol.js";
import { componentTable } from "./component-table.js";

export const WORKER_ERROR_KINDS = [
  "unknown-component",
  "draw-threw",
  "missing-asset",
  "impure-call",
  "timed-out",
] as const satisfies readonly ClipError["kind"][];

const text = (v: unknown): string => (typeof v === "string" ? v : String(v));
const leftOut = (why: Sentence) =>
  say`${why}; the component was left out, its clips draw placeholders`;

/** The clip errors in Kinetic's words; `disabled`: what a clip the watchdog stopped earlier is told. */
export function clipErrorsOf(wire: readonly WorkerClipError[], disabled: Sentence): ClipError[] {
  return wire.map((w) => {
    const kind = WORKER_ERROR_KINDS.find((k) => k === w.kind) ?? "draw-threw";
    const said = w.said;
    const out: ClipError = {
      clipId: text(w.clipId),
      component: text(w.component),
      frame: Number(w.frame),
      kind,
      message: said?.form === "disabled" ? disabled : clipErrorText(said),
    };
    const l = w.location;
    if (l) {
      out.location = { file: text(l.file), line: Number(l.line), column: Number(l.column) };
      if (l.lineHash !== undefined) out.location.lineHash = Number(l.lineHash);
    }
    return out;
  });
}

function problemOf(w: WorkerProblem): Problem {
  const error = (message: Sentence): Problem => ({
    severity: "error",
    code: w.form === "asset-failed" ? "missing-asset-file" : "component-build",
    message,
    path: [],
    ...(typeof w.file === "string" ? { file: w.file } : {}),
  });
  switch (w.form) {
    case "load-failed":
      return error(say`Component code failed to load: ${quoted(w.thrown)}`);
    case "definition-failed":
      return error(leftOut(say`A component's definition failed: ${quoted(w.thrown)}`));
    case "definition-refused":
      return error(leftOut(say`A component's definition was refused: ${quoted(w.reason)}`));
    case "not-a-definition":
      return error(
        leftOut(say`A component file's default export is not a defineComponent(...) result`),
      );
    case "bad-bounds":
      return error(leftOut(say`Component ${quoted(w.name)}: bounds must be a function`));
    case "bad-prop":
      return error(
        leftOut(say`Component ${quoted(w.name)}: a prop was refused: ${quoted(w.reason)}`),
      );
    case "replaces-export":
      return {
        ...error(
          say`Component ${quoted(w.name)} replaces the export from ${quoted(w.previous)}. Rename one component to use both.`,
        ),
        severity: "warning",
      };
    case "replaces-builtin":
      return {
        ...error(
          say`Project component ${quoted(w.name)} hides the built-in component of the same name: this project's clips draw, edit and check with the project's. Rename it to use the built-in.`,
        ),
        code: "shadows-builtin",
        severity: "warning",
      };
    case "validation-failed":
      return error(
        say`The project could not be validated against its components: ${quoted(w.thrown)}`,
      );
    case "asset-failed":
      return {
        ...error(
          say`Asset ${quoted(w.id)} could not be loaded as ${w.as === "a font" ? "a font" : "an image"}: ${quoted(w.thrown)}`,
        ),
        path: ["assets", Number(w.index), "path"],
        asset: text(w.id),
      };
    case "describe-failed":
      return error(say`A component's props could not be described: ${quoted(w.thrown)}`);
    default:
      return error(say`The render worker sent a problem Kinetic doesn't know`);
  }
}

/**
 * A load's problems in Kinetic's words: the components' own, then `project` (as the worker got it)
 * checked against the components the worker described, then the assets'. The worker checks it as
 * well, to draw, but its words never leave it.
 */
export function checkLoad(
  wire: readonly WorkerProblem[],
  project: unknown,
  components: Record<string, ComponentInfo>,
) {
  const late = (w: WorkerProblem) => w.form === "asset-failed" || w.form === "describe-failed";
  const described = !wire.some((w) => w.form === "describe-failed");
  let checked: Problem[];
  let projectLoaded = false;
  try {
    const table = new Map([...BUILTIN_COMPONENTS, ...componentTable(components)]);
    const result = validateProject(project, table, BUILTIN_MODIFIERS);
    projectLoaded = result.project !== null;
    checked = result.problems.filter(
      // without a description every project component looks unknown; that one problem says why
      (x) => described || x.code !== "unknown-component",
    );
  } catch (e) {
    checked = [problemOf({ form: "validation-failed", thrown: text((e as Error)?.message ?? e) })];
  }
  return {
    projectLoaded,
    problems: [
      ...wire.filter((w) => !late(w)).map(problemOf),
      ...checked,
      ...wire.filter(late).map(problemOf),
    ],
  };
}

export function problemsOf(...args: Parameters<typeof checkLoad>): Problem[] {
  return checkLoad(...args).problems;
}
