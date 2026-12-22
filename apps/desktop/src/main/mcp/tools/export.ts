/**
 * `export`: makes the project's video. Which file it may write is decided in export-file.ts, behind
 * `context.can.exporting`; a file outside the project needs the user's second yes (`also`).
 */
import { say } from "@kinetic/engine";
import { isRefusal } from "@kinetic/project";
import { z } from "zod";
import { MAX_CELLS } from "../../frame-strip.js";
import { exportFileFits, MAX_ANSWER, sizeOf } from "../budgets.js";
import { cutSentence, quote } from "../quote.js";
import { defineTool } from "../tool.js";
import { noFullSize } from "./look.js";

const frame = z.int().min(0).optional();
const input = z.strictObject({
  project: z
    .string()
    .optional()
    .describe("The project's folder. May be left out while the server has one project."),
  out_file: z
    .string()
    .describe(
      'The video to make, ending in .mp4: a path from the project\'s folder, such as "draft.mp4", or one in full. Its folder must be there.',
    ),
  overwrite: z
    .boolean()
    .optional()
    .describe("true: replace a video this server made, unless someone changed it since."),
  from_frame: frame.describe(
    "Export only from this frame of the project on. Alone: to the project's end.",
  ),
  to_frame: frame.describe("The last frame to export, included. Alone: from the start."),
  compare_frames: z
    .array(z.int().min(0))
    .min(1)
    .max(MAX_CELLS / 2)
    .optional()
    .describe(
      `Compare 1 to ${MAX_CELLS / 2} different frames of the project in increasing order, all in the range exported.`,
    ),
});

/** The most frames `frames_unlike_drawn` lists, and stretches `unlike_mix`. */
const UNLIKE_LISTED = 20;
const STRETCHES_LISTED = 4;

const output = z.strictObject({
  file: z.string(),
  seconds: z.number(),
  exported: z.strictObject({ from_frame: z.int(), to_frame: z.int() }).optional(),
  video: z
    .strictObject({
      bytes: z.int(),
      width: z.int(),
      height: z.int(),
      fps: z.int(),
      frames: z.int(),
      frames_unlike_drawn: z.array(z.int()).nullable(),
    })
    .optional(),
  sound: z
    .strictObject({
      clips: z.int(),
      cut_samples: z.int(),
      silent: z.boolean().nullable(),
      unlike_mix: z.array(z.strictObject({ from_frame: z.int(), to_frame: z.int() })).nullable(),
    })
    .nullable(),
  comparison_id: z.string().nullable().optional(),
  note: z.string().optional(),
  warnings: z.array(z.string()),
  problems: z.array(z.string()),
  suggestions: z.strictObject({ count: z.int(), how: z.string() }).optional(),
  clip_errors: z.array(
    z.strictObject({ clip: z.string(), at_frame: z.int(), message: z.string() }),
  ),
  left_out: z
    .strictObject({
      problems: z.int().optional(),
      clip_errors: z.int().optional(),
      warnings: z.int().optional(),
      frames_unlike_drawn: z.int().optional(),
      unlike_mix: z.int().optional(),
    })
    .optional(),
});

/** `all` within the budget: what doesn't fit is counted. */
function short(all: z.output<typeof output>): z.output<typeof output> {
  const out = { ...all };
  for (const key of ["problems", "clip_errors", "warnings"] as const)
    for (let n = all[key].length; n > 0 && sizeOf(out) > MAX_ANSWER.concise; ) {
      n = Math.floor(n * 0.9);
      Object.assign(out, { [key]: all[key].slice(0, n) });
      out.left_out = { ...out.left_out, [key]: all[key].length - n };
    }
  return out;
}

export const exportTool = defineTool({
  name: "export",
  owner: "kinetic",
  purpose: "Make a video file of it",
  resource: "the project",
  access: "exporting",
  also: {
    category: "outsideFiles",
    when: async ({ project, out_file }, context) => {
      // badName refuses these before an export can use the path.
      if (out_file.includes("\0") || !exportFileFits(out_file)) return false;
      const dir = await context.project(project);
      return typeof dir === "string" && (await context.isOutside(dir, out_file));
    },
  },
  description: [
    "Makes an MP4 video of the project as it is saved now: all of it, or only `from_frame` to `to_frame`. It can take minutes.",
    "- With a range the file starts at its own frame 0; `exported` says which frames of the project it holds. All other frame numbers here are the project's. Marks the user set in the app don't count: give the range. Drawing starts at `from_frame`, so two things can look different from a full export: a component that keeps something from frame to frame, and a clip that freezes before the range (a full export shows a red box for it from there on).",
    "- The sound is the Preview's mix, without solo. `sound` is null when nothing is heard: the video then has no sound track. The sound track is as long as the video. `clips` and `cut_samples` say what was mixed: the second is how many samples were too loud and cut off at full level. After many, tell the user or lower volumes with setAudioClip and export again. `warnings` names each clip that is silent from some frame on because its file broke there.",
    "- `sound.silent` and `sound.unlike_mix` are read back from the saved file. `silent`: its sound track holds nothing loud enough to hear. `unlike_mix`: the project's frames where the file's sound isn't what was mixed (missing, late, on the wrong side, about half or twice as loud). Empty means that nothing unlike was found, not that all is right: faults in quiet or high sounds (hiss, hi-hats), a lost click or a shift of one frame can go unnoticed. If it lists any, export once more; if it still does, tell the user. Both null: unchecked, so tell the user to listen.",
    "- First see with look that it is right, and call check over all its frames: a video with a mistake costs a second export.",
    "- With `compare_frames`, use the returned `comparison_id` in look to see those frames as drawn and as decoded from this MP4, and with its `crop` a part at full size, where compression damage shows. A null id means the video was saved but the comparison is unavailable.",
    "- Kinetic never replaces a file of the user's, nor one the project uses. If the name is taken, the refusal may suggest another.",
    "- The user decides in Kinetic's settings whether agents export through it, and apart from that whether such a video may lie outside the project's folder.",
    "- `video` is read back from the saved file. `frames_unlike_drawn`: frames whose decoded picture isn't the one drawn for them (missing, doubled or broken), checked at low resolution; null if unchecked.",
    "- The answer: `file` is the video, `seconds` its length. `clip_errors` are clips that couldn't be drawn: the video is there, with a red box in their place, so fix them and export again, or tell the user. `problems` has the other errors and warnings. `suggestions` only counts the advice, which check gives. `left_out` counts what was too long to list.",
  ].join("\n"),
  input,
  output,
  hints: { readOnly: false, destructive: true },
  example: { out_file: "draft.mp4" },
  evals: ["export-a-draft"],
  async run({ project, out_file, overwrite, from_frame, to_frame, compare_frames }, context) {
    const { exporting } = context.can;
    if (!exporting) throw new Error("export was given no power to export");
    const dir = await context.project(project);
    if (isRefusal(dir)) return dir;
    const r = await exporting(dir, out_file, {
      ...(overwrite === undefined ? {} : { overwrite }),
      ...(compare_frames ? { compareFrames: compare_frames } : {}),
      ...(from_frame === undefined && to_frame === undefined
        ? {}
        : { range: { from_frame, to_frame } }),
      ...(context.progress ? { onProgress: context.progress } : {}),
    });
    if (isRefusal(r)) return r;
    const { video: v, unlikeFrames: unlike, range } = r;
    const pictures = (unlike?.length ?? 0) - UNLIKE_LISTED;
    const sounds = (r.sound?.unlike_mix?.length ?? 0) - STRETCHES_LISTED;
    const noFull = r.noFull && noFullSize(r.noFull, range);
    const notes = range ? [`Frame 0 of the file is frame ${range.first} of the project.`] : [];
    if (compare_frames)
      notes.push(
        r.comparisonId
          ? `Call look with comparison_id to see the frame pairs, made smaller to fit. ${noFull ? `They aren't kept at full size, so crop is refused: ${noFull.why}.${noFull.again && ` For crop, ${noFull.again}.`}` : "Add crop to see a part at full size, with any compression damage."} This server keeps only the latest comparison per project and can drop older pictures for space.`
          : r.compareAgain
            ? `The video was saved, but its frame comparison is unavailable. Another export with compare_frames${range ? " and the same range" : ""} may give one.`
            : "The video was saved, but its frame comparison is unavailable. Another export is unlikely to give one.",
      );
    const advice = r.problems.filter((p) => p.severity === "suggestion" && !p.muted).length;
    return short({
      file: out_file,
      seconds: Math.round(r.seconds * 100) / 100,
      ...(range ? { exported: { from_frame: range.first, to_frame: range.last } } : {}),
      ...(v
        ? {
            video: {
              bytes: v.bytes,
              width: v.width,
              height: v.height,
              fps: v.fps,
              frames: v.total,
              frames_unlike_drawn: unlike ? unlike.slice(0, UNLIKE_LISTED) : null,
            },
          }
        : {}),
      ...(pictures > 0 || sounds > 0
        ? {
            left_out: {
              ...(pictures > 0 ? { frames_unlike_drawn: pictures } : {}),
              ...(sounds > 0 ? { unlike_mix: sounds } : {}),
            },
          }
        : {}),
      sound: r.sound && {
        ...r.sound,
        unlike_mix: r.sound.unlike_mix?.slice(0, STRETCHES_LISTED) ?? null,
      },
      ...(compare_frames ? { comparison_id: r.comparisonId ?? null } : {}),
      ...(notes.length ? { note: notes.join(" ") } : {}),
      warnings: r.warnings,
      problems: r.problems
        .filter((p) => p.severity !== "suggestion")
        .map((p) => {
          const muted = p.muted ? say`, muted by the user: ${quote(p.muted.reason, 100)}` : "";
          return say`${p.severity}${muted}: ${cutSentence(p.message, 300)}`;
        }),
      ...(advice > 0
        ? { suggestions: { count: advice, how: 'To read them, call check with {"all":true}.' } }
        : {}),
      clip_errors: r.clipErrors.map((e) => ({
        clip: e.clipId,
        at_frame: e.frame,
        message: cutSentence(e.message, 300),
      })),
    });
  },
});
