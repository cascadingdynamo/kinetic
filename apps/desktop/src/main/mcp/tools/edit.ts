/**
 * `edit`: changes the project by a list of operations, all or none. The rules are elsewhere: what the
 * agent must have seen in seen.ts, the order in edit-queue.ts, the calls' own in the operations,
 * all reached through `context.can.editing`.
 */
import { say } from "@kinetic/engine";
import {
  createOperationContext,
  type FrameRange,
  getOperation,
  isRefusal,
  publicOperationTypes,
} from "@kinetic/project";
import { z } from "zod";
import { loadProjectFolder } from "../../project-folder.js";
import { MAX_ANSWER, sizeOf } from "../budgets.js";
import { inputNote, inputsOf } from "../input-evidence.js";
import { defineTool, type Powers, type ToolContext } from "../tool.js";
import { CODE_NOT_IN_DRAFT, WRITE_COMPONENT } from "../topics.js";

const MAX_CALLS = 500;

const input = z.strictObject({
  project: z
    .string()
    .optional()
    .describe("The project's folder. May be left out while the server has one project."),
  // left out, it is refused with the find to call
  read_id: z
    .string()
    .optional()
    .describe("Needed: the newest `read_id` a find gave you. It says what you have seen."),
  request_id: z
    .string()
    .min(1)
    .max(200)
    .describe(
      "A name you choose for what the user asked for. Give the same one with every edit for one message of theirs: Kinetic's History undoes those as one.",
    ),
  label: z
    .string()
    .optional()
    .describe('What History calls the change, in a few words, such as "Make the title bigger".'),
  calls: z
    .array(
      z.strictObject({
        type: z.string().describe("The operation."),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1)
    .max(MAX_CALLS, {
      error: `at most ${MAX_CALLS} in one edit: send the rest as more edits with the same request_id. Each edit is applied on its own, so a refused one leaves those before it in place`,
    })
    .describe(`The operations, run in order: all of them or none. At most ${MAX_CALLS}.`),
  dry_run: z
    .boolean()
    .optional()
    .describe("true: say what the edit would do, or why it would be refused, and write nothing."),
  mode: z
    .enum(["direct", "draft"])
    .optional()
    .describe(
      'Left out: as the user chose in Kinetic, or as this request\'s first edit ran. "draft": the user reviews the change before it reaches the project. "direct" is refused while the user chose Prepare Draft.',
    ),
});

const named = z.array(z.strictObject({ id: z.string(), name: z.string() }));
// named as `look` and `check` take them
const ranges = z.array(z.strictObject({ from_frame: z.int(), to_frame: z.int() }));
const output = z.strictObject({
  // first: an app may show no more than the start
  saved: z.boolean(),
  note: z.string().optional(),
  // the draft's version, when the edit went into one (#401)
  draft: z.string().optional(),
  applied: z.int().optional(),
  would_apply: z.int().optional(),
  // before the ids: a long list of those can't hide them
  warnings: z.array(z.string()),
  changed: named,
  created: named,
  verify: z
    .union([
      z.strictObject({ kind: z.literal("frames"), ranges }),
      z.strictObject({ kind: z.literal("project"), why: z.string(), ranges: ranges.optional() }),
      z.strictObject({ kind: z.enum(["none", "read"]) }),
    ])
    .optional(),
  left_out: z
    .strictObject({
      changed: z.int().optional(),
      created: z.int().optional(),
      warnings: z.int().optional(),
    })
    .optional(),
});

/** An edit made, or worked out in a dry run: in the project, or in the request's draft (#401). */
type Done = Extract<Awaited<ReturnType<Powers["editing"]>>, { ok: true }>;

/** What `note` says of an edit that wrote nothing to the project. */
function noteOf(done: Done, dryRun: boolean): string {
  const { wouldWrite } = done;
  if ("draft" in done) {
    if (!wouldWrite)
      return `Nothing was staged: ${dryRun ? "this was a dry run, and " : ""}the draft already is as these calls ask.`;
    return dryRun
      ? "Nothing was staged: this was a dry run. To add the edit to the draft, send it again without `dry_run`."
      : "The edit is in this request's draft, not in the project. To see the draft, give find, check and look this request_id. Tell the user it waits for their review in Kinetic: Edit > Review Agent Drafts.";
  }
  return wouldWrite
    ? "Nothing was written: this was a dry run. To make the edit, send it again without `dry_run`."
    : `Nothing was written: ${dryRun ? "this was a dry run, and " : ""}the project already is as these calls ask.`;
}

/** Each operation with the members of its payload. */
const operations = () =>
  publicOperationTypes()
    .map((type) => `${type} { ${Object.keys(getOperation(type)?.about?.fields ?? {}).join(", ")} }`)
    .join("\n");

/** What warnings keep when the ids don't fit beside them, as JSON. */
const KEPT_WARNINGS = 2000;

/** The answer, within the budget: what doesn't fit is counted. Warnings are cut first, but not below
    `KEPT_WARNINGS`, and the ids of new things last. */
function answerOf(done: Done, dryRun: boolean): z.output<typeof output> {
  const { result, written } = done;
  const { verify, applied, warnings, ...ids } = result;
  const r = { warnings, ...ids };
  const framesOf = (all: readonly FrameRange[]) => {
    const each = all.map((x) => ({ from_frame: x.from, to_frame: x.to }));
    // one that covers them all; they are in order
    const [first, last] = [each[0], each.at(-1)];
    return each.length > 50 && first && last ? [{ ...first, to_frame: last.to_frame }] : each;
  };
  const out: z.output<typeof output> = {
    saved: written,
    ...(written ? {} : { note: noteOf(done, dryRun) }),
    ...("draft" in done && done.draft ? { draft: done.draft } : {}),
    ...(dryRun ? { would_apply: applied } : written ? { applied } : {}),
    ...r,
  };
  // after a dry run the frames are as they were
  if (!dryRun)
    out.verify =
      verify.kind === "frames"
        ? { kind: "frames", ranges: framesOf(verify.ranges) }
        : verify.kind === "project"
          ? {
              kind: "project",
              why: verify.why,
              ...(verify.ranges ? { ranges: framesOf(verify.ranges) } : {}),
            }
          : verify;
  for (const key of ["warnings", "changed", "created"] as const) {
    const all = r[key];
    const tooLong = () =>
      sizeOf(out) > MAX_ANSWER.concise &&
      (key !== "warnings" || sizeOf(out.warnings) > KEPT_WARNINGS);
    for (let n = all.length; n > 0 && tooLong(); ) {
      n = Math.floor(n * 0.9);
      Object.assign(out, { [key]: all.slice(0, n) });
      out.left_out = { ...out.left_out, [key]: all.length - n };
    }
  }
  return out;
}

/** The components' props, for the operations that need them; null when they don't build. Rejects at
    once when the call is stopped: a component that hangs would hold up the edits behind it. */
function componentTable(dir: string, context: ToolContext) {
  const { signal } = context;
  signal.throwIfAborted();
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  return Promise.race([loadTable(dir, context), stopped]);
}

async function loadTable(dir: string, context: ToolContext) {
  const loaded = await loadProjectFolder(dir, { trackAssets: true });
  const inputs = inputsOf(loaded);
  try {
    const renderer = await context.renderer();
    await renderer.inspect(loaded);
    return { table: renderer.componentTable(dir), inputs };
  } catch {
    // the render window logged why, and an operation that needs them says so
    return { table: null, inputs };
  }
}

export const edit = defineTool({
  name: "edit",
  owner: "kinetic",
  purpose: "Change the project",
  resource: "the project",
  access: "editing",
  description: [
    "Changes the project: clips, tracks, text and other props, motion, timing, assets and settings. All the calls apply as one change, or none does.",
    "- Call find first, and give its newest `read_id`. An edit that would replace something changed since you saw it is refused, with the find to call. An edit gives no new `read_id`, and what you change yourself counts as seen.",
    "- Frames are whole numbers counted from the start of the project, also a key's `frame`.",
    '- Payloads name clips, tracks and assets by id, as find gives them. A prop\'s `path` starts with `props`, such as ["props", "size"]. setKeyframe adds or changes one key; setProp sets a value that doesn\'t move.',
    '- Before you use an operation for the first time, read its topic with learn: {"topic":"operation:moveClip"}.',
    "- A refusal says which call is wrong and shows one that works.",
    "- `request_id` only groups edits for Undo: an edit sent twice runs twice. If you don't know whether one was made, call find.",
    "- The answer says first whether the project was written: `saved`. It is false after a dry run, which has `would_apply` in place of `applied`, no `verify`, and ids in `created` that the real edit won't give, and for calls that change nothing. `note` says which. Never tell the user that an edit was made unless `saved` is true.",
    "- `changed` and `created` name what was touched and made, `verify` which frames to look at (with kind `project` any can differ: its `ranges` first, then the whole video), `warnings` what to fix or tell the user. The project's own settings are never in `changed`. `left_out` counts what was too long to list.",
    "- Afterwards call check with the frames in `verify`: it draws them and names the clips that fail. Then see with look whether they are right.",
    "- The user can take an edit back in Kinetic with Undo Agent Change.",
    '- Leave out `mode` to work as the user chose in Kinetic. Give `"mode": "draft"` when review would help, such as a recut that changes many connected timings: the project stays as it is, and later edits with the same `request_id` add to that draft. find, look and check with that `request_id` read the draft; once it has edits, edit with the read_id of such a find. The answer is as for a direct edit, with `saved` false and `draft`, the draft\'s version, in place of `applied`.',
    `- ${CODE_NOT_IN_DRAFT}`,
    "",
    "The operations, each with the members its payload can have:",
    operations(),
  ].join("\n"),
  input,
  output,
  hints: { readOnly: false, destructive: true },
  example: {
    read_id: "rd_4c1d0e7fa2b39586_91c2d3e4a5b6c7d8",
    request_id: "bigger-title",
    label: "Make the title bigger",
    calls: [{ type: "setProp", payload: { clip: "title", path: ["props", "size"], value: 160 } }],
  },
  evals: ["bigger-title"],
  async run(
    { project, read_id: readId, request_id: request, label, calls, dry_run, mode },
    context,
  ) {
    const { editing } = context.can;
    if (!editing) throw new Error("edit was given no power to edit");
    const dir = await context.project(project);
    if (isRefusal(dir)) return dir;
    const { table, inputs } = await componentTable(dir, context);
    const files = readId && inputNote(context.reads(dir).inputsAt(readId), inputs);
    const r = await editing(dir, calls, createOperationContext(table), {
      readId,
      request,
      ...(label === undefined ? {} : { label }),
      ...(dry_run === undefined ? {} : { dryRun: dry_run }),
      ...(mode === undefined ? {} : { mode }),
    });
    if (r.ok) {
      const warnings = [...r.result.warnings];
      if (warnings.some((w) => w.includes("Unknown component ")))
        warnings.unshift(say`${WRITE_COMPONENT}`);
      if (files) warnings.unshift(say`${files} Use look to see the current frames.`);
      return answerOf({ ...r, result: { ...r.result, warnings } }, dry_run === true);
    }
    const { index, at, field, ...said } = r.refusal;
    const refusal = /doesn't know the component|components didn't compile/.test(said.message)
      ? {
          ...said,
          fix: say`Call check to see what is wrong with the component. ${WRITE_COMPONENT}`,
        }
      : said;
    if (index === null) return { ...refusal, ...(field === undefined ? {} : { field }) };
    // where in this tool's own input
    const inPayload = field === undefined ? "" : `.${field}`;
    const where = at.endsWith(".type") ? ".type" : `.payload${inPayload}`;
    return { ...refusal, field: `calls.${index}${where}` };
  },
});
