/**
 * `check`: what is wrong with the project, as `kinetic validate` finds it. With a range it also draws
 * those frames and gives the clips that fail. It says whether Kinetic can play the project, never
 * whether it looks right.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  projectLength,
} from "@kinetic/engine";
import {
  hasErrors,
  type Problem,
  type Project,
  type Refusal,
  validateProject,
} from "@kinetic/project";
import { z } from "zod";
import { type LoadedProject, loadProjectFolder } from "../../project-folder.js";
import { MAX_ANSWER } from "../budgets.js";
import { cut } from "../items.js";
import { defineTool, type ToolContext } from "../tool.js";
import { WRITE_COMPONENT } from "../topics.js";

/** How long one call takes, loading included: an MCP client gives a call up after 60 s by default. */
export const MAX_CALL_MS = 30_000;
/** After this long no new frame is started, so few are cut off by the limit above. */
export const MAX_DRAW_MS = 25_000;

/** One component file's own code while it loads: a frozen one is named well within the call. */
export const LOAD = { loadTimeoutMs: 10_000 };

const frame = z.int().min(0).optional();
const input = z.strictObject({
  project: z
    .string()
    .optional()
    .describe("The project's folder, in full. Leave it out when there is only one."),
  from_frame: frame.describe(
    "Also draw the frames from this one on. Alone: to the end of the project.",
  ),
  to_frame: frame.describe("The last frame to draw, included. Alone: from the start."),
});

export const problem = z.strictObject({
  severity: z.enum(["error", "warning", "suggestion"]),
  code: z.string(),
  message: z.string(),
  clip: z.strictObject({ id: z.string(), name: z.string() }).optional(),
  at_frame: z.int().optional(),
  failed_frames: z.int().optional(),
  path: z.string().optional(),
  file: z.string().optional(),
  line: z.int().optional(),
  column: z.int().optional(),
  fix: z.string().optional(),
  reason: z.string().optional(),
});
type Found = z.output<typeof problem>;
const output = z.strictObject({
  ok: z.boolean(),
  // right after ok: an app may show no more than the start
  complete: z.boolean().optional(),
  note: z.string(),
  checked: z.strictObject({ from_frame: z.int(), to_frame: z.int() }).optional(),
  drawn_frames: z.int(),
  next_from_frame: z.int().optional(),
  problems: z.array(problem),
  problems_left: z.int().optional(),
  muted: z.array(problem),
});

/** What to do about a clip that fails to draw. */
const FIXES: Readonly<Record<ClipError["kind"], string>> = {
  "unknown-component": `Use a component that find lists, or correct or write the component's file. ${WRITE_COMPONENT}`,
  "draw-threw": "Correct the component's code, or the props that this clip gives it.",
  "missing-asset":
    'Give the clip one of the project\'s assets, or put the missing file back. How to get a font: learn {"topic":"guide:fonts"}.',
  "impure-call":
    "Work everything out from `time` and the props (`time.random(n)` for chance), so each frame always draws the same.",
  "timed-out":
    "Make the component's draw do less work, end a loop that never does, or correct the props that this clip gives it.",
};

/** The time of one call: `signal` stops what is running when it is over, or the call is stopped. */
interface Limit {
  signal: AbortSignal;
  /** `Date.now()` from which no new frame is started. */
  until: number;
}

/** `work`, or a rejection as soon as `signal` stops. */
const within = <T>(signal: AbortSignal, work: Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });

const SECONDS = MAX_CALL_MS / 1000;

interface Range {
  first: number;
  last: number;
}

/** The frames to draw, none without a range, or why it isn't one. */
export function rangeOf(
  { from_frame, to_frame }: { from_frame?: number | undefined; to_frame?: number | undefined },
  json: unknown,
): Range | null | (Refusal & { fix: string }) {
  if (from_frame === undefined && to_frame === undefined) return null;
  // a project of length 0 still has frame 0: its background
  const end = Math.max(projectLength(json), 1) - 1;
  const [first, last] = [from_frame ?? 0, to_frame ?? end];
  if (first <= last && last <= end) return { first, last };
  const field = first > end || (first > last && to_frame !== undefined) ? "from_frame" : "to_frame";
  return {
    code: "check.badRange",
    message: `Frames ${first} to ${last} aren't a range of this project: give frames from 0 to ${end}, the earlier one first.`,
    field,
    fix: `Give from_frame and to_frame from 0 to ${end}, or leave both out to check without drawing.`,
  };
}

/** Everything wrong with the project without drawing, and whether a frame can be drawn.
    `unfinished`: the time was over before that was known. */
async function inspected(
  loaded: LoadedProject,
  context: Pick<ToolContext, "renderer" | "signal">,
  { signal }: Limit,
): Promise<{ problems: Problem[]; blocked: boolean; unfinished?: Found }> {
  if (loaded.json === null || loaded.componentCode === null)
    return { problems: loaded.problems, blocked: true };
  try {
    const renderer = await within(signal, context.renderer());
    const { problems } = await renderer.inspect(loaded, signal, LOAD);
    return { problems, blocked: false };
  } catch (e) {
    context.signal.throwIfAborted();
    if (signal.aborted)
      return {
        problems: loaded.problems,
        blocked: true,
        unfinished: {
          severity: "error",
          code: "load-unfinished",
          message: `The project didn't finish loading in the ${SECONDS} s a call has, so this doesn't say whether it can be drawn.`,
          fix: "Check again. If it stops here again, look for slow code outside draw in the components, or large assets.",
        },
      };
    // by name: this file may not import the render window's
    const { name, problems } = e as { name?: string; problems?: Problem[] };
    if (name !== "RenderBlockedError" || !problems) throw e;
    return { problems, blocked: true };
  }
}

/** Draws the range, as far as the time allows. `next`: the first frame not drawn. `unfinished`:
    the time was over in the middle of that frame. */
async function draw(
  loaded: LoadedProject,
  { first, last }: Range,
  context: Pick<ToolContext, "renderer" | "signal">,
  { signal, until }: Limit,
  clip: ReturnType<typeof clipOf>,
): Promise<{ failed: Found[]; next: number; unfinished?: Found }> {
  // grouped frame by frame: a long range can have too many errors, of any length, to keep
  const faults: Faults = new Map();
  let failed: Found[] = [];
  const renderer = await context.renderer();
  let next = first;
  try {
    await renderer.checkFrames(
      loaded,
      { first, last, until },
      (frame, found) => {
        failed = failuresOf(found, clip, faults);
        next = frame + 1;
      },
      signal,
      LOAD,
    );
  } catch (e) {
    context.signal.throwIfAborted();
    if (!signal.aborted) throw e;
    // the clips that froze in it: the render window won't wait for them again
    const stopped = ((e as { stopped?: string[] }).stopped ?? []).map((clipId) => ({
      clipId,
      component: "",
      frame: next,
      kind: "timed-out" as const,
      message: "draw() took too long and was stopped",
    }));
    failed = failuresOf(stopped, clip, faults);
    const unfinished: Found = {
      severity: "error",
      code: "frame-unfinished",
      message: `Frame ${next} took too long to finish: its other clips weren't drawn, so they may fail too.`,
      at_frame: next,
      fix: `Correct the clips named here, or go on with from_frame ${next}. If it stops there again, make the components on that frame draw or load faster.`,
    };
    return { failed, next, unfinished };
  }
  return { failed, next };
}

const place = (p: { file?: string; line?: number; column?: number }) => ({
  ...(p.file === undefined ? {} : { file: cut(p.file) }),
  ...(p.line === undefined ? {} : { line: p.line }),
  ...(p.column === undefined ? {} : { column: p.column }),
});

/** Names a clip of `project` beside its id. */
export function clipOf(project: Project | null) {
  const names = new Map(project?.tracks.flatMap((t) => t.clips.map((c) => [c.id, c.name])));
  return (id: string) => ({ id: cut(id), name: cut(names.get(id) ?? id) });
}

type Faults = Map<string, Found>;

/** Each clip that failed, once per fault: the first frame and how many. `failed`: those of the
    frames before, which it adds to. */
export function failuresOf(
  errors: readonly ClipError[],
  clip: ReturnType<typeof clipOf>,
  failed: Faults = new Map(),
): Found[] {
  // a message may differ on each frame: one fault is one clip, kind and place
  for (const e of errors) {
    const key = JSON.stringify([e.clipId, e.kind, place(e.location ?? {})]);
    const before = failed.get(key);
    if (before) before.failed_frames = (before.failed_frames ?? 0) + 1;
    else
      failed.set(key, {
        severity: "error",
        code: e.kind,
        message: cut(e.message, 500),
        clip: clip(e.clipId),
        at_frame: e.frame,
        failed_frames: 1,
        ...place(e.location ?? {}),
        fix: FIXES[e.kind],
      });
  }
  return [...failed.values()];
}

const span = (first: number, last: number) =>
  first === last ? `frame ${first}` : `frames ${first} to ${last}`;

const ORDER = ["error", "warning", "suggestion"] as const;

function answerOf(
  project: Project | null,
  { problems, blocked, unfinished }: Awaited<ReturnType<typeof inspected>>,
  range: Range | null,
  drawn: Awaited<ReturnType<typeof draw>> | null,
  /** A range was given, also when nothing could be drawn. */
  asked: boolean,
): z.output<typeof output> {
  const clip = clipOf(project);
  const failed = drawn?.failed ?? [];
  const all: Found[] = [
    ...failed,
    ...[unfinished, drawn?.unfinished].filter((p) => p !== undefined),
    ...problems
      .map((p) => ({
        severity: p.severity,
        code: p.code,
        message: cut(p.message, 500),
        ...(p.clipId === undefined ? {} : { clip: clip(p.clipId) }),
        ...(p.path.length === 0 ? {} : { path: cut(p.path.join(".")) }),
        ...place(p),
        ...(p.code === "unknown-component" ? { fix: FIXES[p.code] } : {}),
        ...(p.code === "component-build"
          ? { fix: `Correct the component's file. ${WRITE_COMPONENT}` }
          : {}),
        ...(p.muted ? { reason: cut(p.muted.reason, 300) } : {}),
      }))
      .sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity)),
  ];

  const frames = range && drawn ? drawn.next - range.first : 0;
  const left = range && drawn && drawn.next <= range.last ? drawn.next : undefined;
  const checked =
    range && frames > 0 ? { first: range.first, last: range.first + frames - 1 } : null;
  const hidden = project?.tracks.some(
    (t) =>
      t.kind === "visual" &&
      t.hidden === true &&
      range !== null &&
      t.clips.some((c) => c.from <= range.last && c.from + c.duration > range.first),
  );
  const onward = `Go on with from_frame ${left} and to_frame ${range?.last}.`;
  const note = [
    unfinished
      ? "No frame was drawn: the project didn't finish loading in time."
      : blocked
        ? "No frame was drawn: the project can't be drawn until its errors are corrected."
        : range === null
          ? "No frame was drawn: this checked project.json, the components' code, the props and the assets. Give from_frame and to_frame to draw as well."
          : checked === null
            ? `No frame was drawn to its end in the ${SECONDS} s a call has. ${onward}`
            : left === undefined
              ? `Drawn: ${span(checked.first, checked.last)}.`
              : `Not complete: \`ok\` doesn't cover ${span(left, range.last)}. Drawn: ${span(checked.first, checked.last)}. ${onward}`,
    ...(hidden ? ["Clips on a hidden track aren't drawn, so they weren't checked."] : []),
  ].join(" ");
  const answer: z.output<typeof output> = {
    ok: !hasErrors(problems) && failed.length === 0 && !unfinished && !drawn?.unfinished,
    // left out where nothing was to be drawn: true would read as "every frame is fine"
    ...(asked || unfinished ? { complete: drawn !== null && left === undefined } : {}),
    note,
    ...(checked ? { checked: { from_frame: checked.first, to_frame: checked.last } } : {}),
    drawn_frames: frames,
    ...(left === undefined ? {} : { next_from_frame: left }),
    problems: [],
    muted: [],
  };
  // what isn't muted first: that is what the agent can act on
  const order = [...all.filter((p) => p.reason === undefined), ...all.filter((p) => p.reason)];
  let room = MAX_ANSWER.concise - JSON.stringify({ ...answer, problems_left: 100_000 }).length;
  for (const [n, p] of order.entries()) {
    room -= JSON.stringify(p).length + 1;
    if (room < 0) {
      answer.problems_left = order.length - n;
      break;
    }
    (p.reason === undefined ? answer.problems : answer.muted).push(p);
  }
  return answer;
}

export const check = defineTool({
  name: "check",
  owner: "kinetic",
  purpose: "Say what is wrong with it",
  resource: "the project",
  access: "reads",
  description: [
    "Says what is wrong with a Kinetic project: project.json, the components' code, props and assets. Use it after a change, and when something doesn't show.",
    "",
    "- Without a range it draws nothing, so a component that fails only while it draws isn't noticed.",
    '- With one it also draws those frames: {"from_frame":0,"to_frame":89}. Each clip that fails is given once per fault, with the first frame (`at_frame`) and how many frames it failed on (`failed_frames`); `message` is from the first of them. Frames are whole numbers from 0, both ends included.',
    "",
    "How to read the answer:",
    "- `ok` is true when no error was found in what was checked. Warnings and suggestions don't change it.",
    "- `complete` is false while frames of your range weren't checked: `ok` doesn't cover those. A long range can take more than one call: go on from `next_from_frame` until `complete` is true, and call the range fine only if `ok` was true each time. Without a range there is no `complete`, unless loading didn't finish.",
    "- `checked` has the first and last frame that were drawn, and `note` says it in words.",
    "- `muted` has what the user chose not to be told about, with the `reason`: leave it alone.",
    "- `problems_left` says how many didn't fit. Errors come first: correct those, then check again.",
    "",
    "It says whether Kinetic can play the project, not whether it looks right: for that, use look.",
  ].join("\n"),
  input,
  output,
  hints: { readOnly: true, destructive: false },
  example: { from_frame: 0, to_frame: 89 },
  evals: ["check-a-failing-clip"],
  async run(given, context) {
    const dir = await context.project(given.project);
    if (typeof dir !== "string") return dir;
    const over = new AbortController();
    const timer = setTimeout(() => over.abort(), MAX_CALL_MS);
    const limit = {
      signal: AbortSignal.any([context.signal, over.signal]),
      until: Date.now() + MAX_DRAW_MS,
    };
    try {
      const loaded = await loadProjectFolder(dir);
      const looked = await inspected(loaded, context, limit);
      const range = looked.blocked ? null : rangeOf(given, loaded.json);
      if (range && "code" in range) return range;
      const { project } = validateProject(loaded.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
      const drawn = range && (await draw(loaded, range, context, limit, clipOf(project)));
      const asked = given.from_frame !== undefined || given.to_frame !== undefined;
      return answerOf(project, looked, range, drawn, asked);
    } finally {
      clearTimeout(timer);
    }
  },
});
