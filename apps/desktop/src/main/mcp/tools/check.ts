/**
 * `check`: what is wrong with the project, as `kinetic validate` finds it. With a range it also draws
 * those frames and gives the clips that fail. It says whether Kinetic can draw the project, never
 * how smoothly it plays or whether it looks right.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  type Sentence,
  say,
} from "@kinetic/engine";
import {
  hasErrors,
  isRefusal,
  lastFrame,
  type Problem,
  type Project,
  type Refusal,
  stablePath,
  validateProject,
} from "@kinetic/project";
import { z } from "zod";
import type { DrawCost } from "../../../worker/protocol.js";
import { type LoadedProject, loadProjectFolder } from "../../project-folder.js";
import { MAX_ANSWER, sizeOf } from "../budgets.js";
import { cut } from "../items.js";
import { cutSentence } from "../quote.js";
import { defineTool, type ToolContext } from "../tool.js";
import { WRITE_COMPONENT } from "../topics.js";
import { draftText, REQUEST_ID, viewOf } from "./find.js";

/** How long one call takes, loading included: an MCP client gives a call up after 60 s by default. */
export const MAX_CALL_MS = 30_000;
/** After this long no new frame is started, so few are cut off by the limit above. */
export const MAX_DRAW_MS = 25_000;

/** One component file's own code while it loads: a frozen one is named well within the call. */
export const LOAD = { loadTimeoutMs: 10_000 };

/** Fewer timed frames than this say nothing: at 20, two slow ones are needed to be told. */
const MIN_TIMED = 20;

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
  all: z
    .boolean()
    .optional()
    .describe(
      "true: also the warnings and suggestions an earlier check gave, and every place of each suggestion.",
    ),
  more: z
    .boolean()
    .optional()
    .describe(
      "true: the rest of the last check, when its answer had `problems_left`. Give only `project` when several are open, and that check's `request_id`.",
    ),
  request_id: REQUEST_ID,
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
  places: z
    .array(
      z.strictObject({
        what: z.string(),
        line: z.int().optional(),
        column: z.int().optional(),
      }),
    )
    .optional(),
  places_left: z.int().optional(),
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
  slow_drawing: z
    .strictObject({
      frame_budget_ms: z.number(),
      median_ms: z.number(),
      p95_ms: z.number().optional(),
      worst_ms: z.number(),
      clips: z.array(z.strictObject({ id: z.string(), name: z.string(), ms: z.number() })),
      note: z.string(),
    })
    .optional(),
  problems: z.array(problem),
  problems_left: z.int().optional(),
  already_given: z.int().optional(),
  muted: z.array(problem),
});

/** What to do about a clip that fails to draw. */
const FIXES: Readonly<Record<ClipError["kind"], string>> = {
  crashed: "Correct the component's code or ask the user to choose Try Again in Live Checks.",
  "unknown-component": `Use a component that find lists, or correct or write the component's file. ${WRITE_COMPONENT}`,
  "draw-threw": "Correct the component's code, or the props that this clip gives it.",
  "missing-asset":
    'Give the clip one of the project\'s assets, put the missing file back, or give the asset another file with setAssetPath. How to get a font: learn {"topic":"guide:fonts"}.',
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
): Range | null | (Refusal & { fix: Sentence }) {
  if (from_frame === undefined && to_frame === undefined) return null;
  const end = lastFrame(json);
  const [first, last] = [from_frame ?? 0, to_frame ?? end];
  if (first <= last && last <= end) return { first, last };
  const beyond = [first, last].find((f) => f > end);
  return {
    code: "check.badRange",
    message:
      beyond === undefined
        ? say`\`from_frame\` ${first} is after \`to_frame\` ${last}: give the earlier frame first.`
        : say`There is no frame ${beyond}: give frames from 0 to ${end}.`,
    field: first <= end && last > end ? "to_frame" : "from_frame",
    fix: say`Give from_frame and to_frame from 0 to ${end}, or leave both out to check without drawing.`,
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
          message: say`The project didn't finish loading in the ${SECONDS} s a call has, so this doesn't say whether it can be drawn.`,
          fix: say`Check again. If it stops here again, look for slow code outside draw in the components, or large assets.`,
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
  context: Pick<ToolContext, "renderer" | "signal" | "busy">,
  { signal, until }: Limit,
  clip: ReturnType<typeof clipOf>,
): Promise<{ failed: Found[]; next: number; costs: DrawCost[]; unfinished?: Found }> {
  // grouped frame by frame: a long range can have too many errors, of any length, to keep
  const faults: Faults = new Map();
  let failed: Found[] = [];
  const costs: DrawCost[] = [];
  const renderer = await context.renderer();
  let next = first;
  try {
    await renderer.checkFrames(
      loaded,
      { first, last, until },
      (frame, found, cost) => {
        if (cost && !context.busy?.()) costs.push(cost);
        failed = failuresOf(found, clip, faults);
        next = frame + 1;
      },
      signal,
      LOAD,
    );
  } catch (e) {
    context.signal.throwIfAborted();
    if (!signal.aborted) throw e;
    failed = failuresOf(stoppedIn(e, next), clip, faults);
    const unfinished: Found = {
      severity: "error",
      code: "frame-unfinished",
      message: say`Frame ${next} took too long to finish: its other clips weren't drawn, so they may fail too.`,
      at_frame: next,
      fix: say`Correct the clips named here, or go on with from_frame ${next}. If it stops there again, make the components on that frame draw or load faster.`,
    };
    return { failed, next, costs, unfinished };
  }
  return { failed, next, costs };
}

const tenth = (ms: number) => Math.round(ms * 10) / 10;

/** What drawing takes when more than one frame in 20 takes longer than it has; else nothing. With
    too few frames for that, only when drawing them used up the call (`ranOut`). Silence isn't
    "fast": most painting isn't timed, and neither is a busy computer or a short range. */
function slowDrawing(
  all: readonly DrawCost[],
  ranOut: boolean,
  fps: number,
  clip: ReturnType<typeof clipOf>,
): z.output<typeof output>["slow_drawing"] {
  const warm = all.filter((c) => !c.warmUp);
  const few = warm.length < MIN_TIMED;
  // not the loading: half of the call or more went into these few frames, so warming up is no excuse
  const usedUp = ranOut && all.reduce((sum, c) => sum + c.ms, 0) >= MAX_DRAW_MS / 2;
  if (few && !usedUp) return undefined;
  const costs = few ? all : warm;
  const budget = 1000 / fps;
  const sorted = costs.map((c) => c.ms).sort((a, b) => a - b);
  const at = (part: number) => sorted[Math.ceil(sorted.length * part) - 1] as number;
  if (at(few ? 0.5 : 0.95) <= budget) return undefined;
  const slow = costs.filter((c) => c.ms > budget);
  const sums = new Map<string, number>();
  for (const [id, ms] of slow.flatMap((c) => c.clips)) sums.set(id, (sums.get(id) ?? 0) + ms);
  return {
    frame_budget_ms: tenth(budget),
    median_ms: tenth(at(0.5)),
    ...(few ? {} : { p95_ms: tenth(at(0.95)) }),
    worst_ms: tenth(at(1)),
    clips: [...sums]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, sum]) => ({ ...clip(id), ms: tenth(sum / slow.length) })),
    note: [
      ...(few
        ? [`The call's time ran out after ${all.length} frames, too few for a 95th percentile.`]
        : []),
      "Playing may drop frames; an export only takes longer. Most painting, such as blur, isn't counted, so the slowest clip may be missing here. Measured on this computer just now, without a window: a hint, not a benchmark. Check the range again before you act on it.",
    ].join(" "),
  };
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

/** The clips that froze on `frame`, from the error of a job stopped there: the render window won't
    wait for them again. */
export const stoppedIn = (e: unknown, frame: number): ClipError[] =>
  ((e as { stopped?: string[] }).stopped ?? []).map((clipId) => ({
    clipId,
    component: "",
    frame,
    kind: "timed-out",
    message: say`draw() took too long and was stopped`,
  }));

export type Faults = Map<string, Found>;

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
        message: cutSentence(e.message, 500),
        clip: clip(e.clipId),
        at_frame: e.frame,
        failed_frames: 1,
        ...place(e.location ?? {}),
        fix: FIXES[e.kind],
      });
  }
  return [...failed.values()];
}

/** A problem as the answer gives it, without its places. */
const foundOf = (p: Problem, clip: ReturnType<typeof clipOf>): Found => ({
  severity: p.severity,
  code: p.code,
  message: cutSentence(p.message, 500),
  ...(p.clipId === undefined ? {} : { clip: clip(p.clipId) }),
  ...(p.path.length === 0 ? {} : { path: cut(p.path.join(".")) }),
  ...place(p),
  ...(p.code === "unknown-component" ? { fix: FIXES[p.code] } : {}),
  ...(p.code === "crashed"
    ? {
        fix:
          p.clipId === undefined
            ? say`Change the component code or ask the user to choose Try Again in Preview.`
            : FIXES.crashed,
      }
    : {}),
  ...(p.code === "component-build"
    ? { fix: say`Correct the component's file. ${WRITE_COMPONENT}` }
    : {}),
  ...(p.muted ? { reason: cut(p.muted.reason, 300) } : {}),
});

export const span = (first: number, last: number) =>
  first === last ? say`frame ${first}` : say`frames ${first} to ${last}`;

/** How a warning or suggestion is known again in `json`, the project it is about: by where it is,
    with ids for places in a list (`stablePath`), and from its clip on, so one that moved isn't new.
    A file's suggestion by each of its values apart, without the line; a clip's by how many places
    it has, so more of them are new. What has no place, by its words. */
function keysOf(p: Problem, json: unknown): string[] {
  const key = (what: string) => JSON.stringify([p.code, p.file, p.clipId, what, p.muted?.reason]);
  if (p.clipId !== undefined) {
    const track = stablePath(json, p.path.slice(0, 4));
    const at = p.path[0] === "tracks" ? stablePath(json, p.path).slice(track.length) : "";
    return p.places ? p.places.map((_, n) => key(`${at} ${n}`)) : [key(at)];
  }
  if (p.places) return p.places.map(({ what }) => key(what));
  return [key(p.path.length > 0 ? stablePath(json, p.path) : p.message)];
}

/** A problem still to be given, with its keys. `places`: those still to be given, each with the key
    at its index where it has one of its own. */
interface Entry {
  found: Found;
  keys: string[];
  places?: NonNullable<Problem["places"]>;
}
type Answer = z.output<typeof output>;

/** What each project's last check left, by its folder. In memory: a server runs for one client's
    session. */
interface Last {
  /** The keys of what was told and is still there. */
  told: Set<string>;
  /** The answer without its problems, and those that didn't fit, for `more`. */
  head: Answer;
  left: Entry[];
}
const lastOf = new Map<string, Last>();

const size = (v: unknown) => sizeOf(v) + 1;
const MORE = ' Not everything fitted: {"more":true} gives the rest.';

/** The next answer of `last`: as many of the problems left as fit, the places of one in part if
    need be, which stays the first one left. Any other problem is short enough for an answer.
    `first`: what the note starts with. */
function nextAnswer(last: Last, first = ""): Answer {
  const answer: Answer = { ...last.head, note: first + last.head.note, problems: [], muted: [] };
  let room = MAX_ANSWER.concise - size({ ...answer, problems_left: 100_000 }) - size(MORE);
  const give = (found: Found, keys: readonly string[]) => {
    room -= size(found);
    (found.reason === undefined ? answer.problems : answer.muted).push(found);
    for (const key of keys) last.told.add(key);
  };
  for (let entry = last.left[0]; entry; entry = last.left[0]) {
    const { found, keys, places } = entry;
    const whole = places ? { ...found, places } : found;
    if (size(whole) <= room) {
      give(whole, keys);
      last.left.shift();
      continue;
    }
    if (places) {
      let n = 0;
      let rest = room - size({ ...found, places: [], places_left: 100_000 });
      for (const p of places) {
        rest -= size(p);
        if (rest < 0) break;
        n++;
      }
      if (n > 0) {
        const part = { places: places.slice(0, n), places_left: places.length - n };
        give({ ...found, ...part }, keys.slice(0, n));
        last.left[0] = { found, keys: keys.slice(n), places: places.slice(n) };
      }
    }
    answer.problems_left = last.left.length;
    answer.note += MORE;
    break;
  }
  return answer;
}

const ORDER = ["error", "warning", "suggestion"] as const;

/** What a check found, all of it still to be given (`nextAnswer`). */
function resultOf(
  json: unknown,
  project: Project | null,
  { problems, blocked, unfinished }: Awaited<ReturnType<typeof inspected>>,
  range: Range | null,
  drawn: Awaited<ReturnType<typeof draw>> | null,
  /** A range was given, also when nothing could be drawn. */
  asked: boolean,
  /** What earlier checks told of this project, and whether to give that again. */
  { told, all: everything }: { told: ReadonlySet<string>; all: boolean },
): Last {
  const clip = clipOf(project);
  const failed = drawn?.failed ?? [];
  // an error is always given again: an agent that tried to correct it must see that it didn't
  const given = (p: Problem) =>
    !everything && p.severity !== "error" && keysOf(p, json).every((key) => told.has(key));
  const before = problems.filter(given);
  const all: Entry[] = [
    ...[...failed, unfinished, drawn?.unfinished]
      .filter((p) => p !== undefined)
      .map((found) => ({ found, keys: [] })),
    ...problems
      .filter((p) => !given(p))
      .map((p) => ({
        found: foundOf(p, clip),
        keys: keysOf(p, json),
        ...(everything && p.places ? { places: p.places } : {}),
      }))
      .sort((a, b) => ORDER.indexOf(a.found.severity) - ORDER.indexOf(b.found.severity)),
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
    ...(before.length > 0
      ? [
          `Left out: ${before.length} ${before.length === 1 ? "warning or suggestion" : "warnings and suggestions"} that an earlier check gave and that ${before.length === 1 ? "is" : "are"} still there. {"all":true} gives everything.`,
        ]
      : []),
  ].join(" ");
  const slow =
    drawn && project && slowDrawing(drawn.costs, left !== undefined, project.settings.fps, clip);
  const head: Answer = {
    ok: !hasErrors(problems) && failed.length === 0 && !unfinished && !drawn?.unfinished,
    // left out where nothing was to be drawn: true would read as "every frame is fine"
    ...(asked || unfinished ? { complete: drawn !== null && left === undefined } : {}),
    note,
    ...(checked ? { checked: { from_frame: checked.first, to_frame: checked.last } } : {}),
    drawn_frames: frames,
    ...(left === undefined ? {} : { next_from_frame: left }),
    ...(slow ? { slow_drawing: slow } : {}),
    problems: [],
    ...(before.length > 0 ? { already_given: before.length } : {}),
    muted: [],
  };
  return {
    // only what is still there, as one that comes back is new. But a project that can't be drawn
    // doesn't give all of its suggestions, so then nothing is forgotten
    told: new Set(blocked ? told : before.flatMap((p) => keysOf(p, json))),
    head,
    // what isn't muted first: that is what the agent can act on
    left: [...all.filter((e) => !e.found.reason), ...all.filter((e) => e.found.reason)],
  };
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
    "- `slow_drawing` is there only when more than 1 frame in 20 took longer to draw than it has at the project's frame rate, or so slow that the call's time ran out; `clips` has up to three that took the most, with their average share of those slow frames. It isn't an error. Without it, playing can still be slow: most painting, such as blur, isn't timed, and nothing is said for a range under 30 frames or on a busy computer.",
    "- `muted` has what the user chose not to be told about, with the `reason`: leave it alone.",
    '- `problems_left` says how many didn\'t fit, one given in part included (`places_left`). Errors come first: correct those and check again, or get the rest with {"more":true} (and `project`, when several are open) until there is no `problems_left`.',
    "- A suggestion is one entry per file or clip: how many places, and the first few. It is advice: leave what is meant to be as it is.",
    '- A warning or suggestion is given once. Later checks only count it in `already_given` while it is still there; errors are given every time. {"all":true} gives everything, with every place of each suggestion (`places`).',
    "",
    "It says whether Kinetic can draw the project, not how smoothly it plays or whether it looks right: for looks, use look.",
  ].join("\n"),
  input,
  output,
  hints: { readOnly: true, destructive: false },
  example: { from_frame: 0, to_frame: 89 },
  evals: ["check-a-failing-clip"],
  async run(given, context) {
    const dir = await context.project(given.project);
    if (typeof dir !== "string") return dir;
    // a draft's checks are told apart from the project's
    const at = JSON.stringify([dir, given.request_id ?? null]);
    const last = lastOf.get(at);
    if (given.more && last && last.left.length > 0)
      return nextAnswer(last, "The rest of the last check: the project wasn't looked at again. ");
    const over = new AbortController();
    const timer = setTimeout(() => over.abort(), MAX_CALL_MS);
    const limit = {
      signal: AbortSignal.any([context.signal, over.signal]),
      until: Date.now() + MAX_DRAW_MS,
    };
    try {
      const view = await viewOf(dir, given.request_id, context);
      if (isRefusal(view)) return view;
      const { draft } = view;
      const loaded = await loadProjectFolder(dir, draft ? { bytes: draft.bytes } : {});
      const looked = await inspected(loaded, context, limit);
      const range = looked.blocked ? null : rangeOf(given, loaded.json);
      if (range && "code" in range) return range;
      const { project } = validateProject(loaded.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
      const drawn = range && (await draw(loaded, range, context, limit, clipOf(project)));
      const asked = given.from_frame !== undefined || given.to_frame !== undefined;
      const result = resultOf(loaded.json, project, looked, range, drawn, asked, {
        told: last?.told ?? new Set(),
        all: given.all === true,
      });
      if (draft) result.head.note += ` ${draftText(draft)}`;
      lastOf.set(at, result);
      return nextAnswer(
        result,
        given.more ? "Nothing was left of the last check, so this is a new one. " : "",
      );
    } finally {
      clearTimeout(timer);
    }
  },
});
