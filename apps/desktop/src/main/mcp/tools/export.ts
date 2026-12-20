/**
 * `export`: makes the project's video. Which file it may write is decided in export-file.ts, behind
 * `context.can.exporting`; a file outside the project needs the user's second yes (`also`).
 */
import { NO_SOUND_YET, say } from "@kinetic/engine";
import { isRefusal } from "@kinetic/project";
import { z } from "zod";
import { MAX_CELLS } from "../../frame-strip.js";
import { exportFileFits, MAX_ANSWER, sizeOf } from "../budgets.js";
import { cutSentence, quote } from "../quote.js";
import { defineTool } from "../tool.js";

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
  compare_frames: z
    .array(z.int().min(0))
    .min(1)
    .max(MAX_CELLS / 2)
    .optional()
    .describe(
      `Compare 1 to ${MAX_CELLS / 2} different frames in increasing order, starting at frame 0 or later.`,
    ),
});

const output = z.strictObject({
  file: z.string(),
  seconds: z.number(),
  comparison_id: z.string().nullable().optional(),
  note: z.string().optional(),
  warnings: z.array(z.string()),
  problems: z.array(z.string()),
  clip_errors: z.array(
    z.strictObject({ clip: z.string(), at_frame: z.int(), message: z.string() }),
  ),
  left_out: z
    .strictObject({ problems: z.int().optional(), clip_errors: z.int().optional() })
    .optional(),
});

/** `all` within the budget: what doesn't fit is counted. */
function short(all: z.output<typeof output>): z.output<typeof output> {
  const out = { ...all };
  for (const key of ["problems", "clip_errors"] as const)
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
    "Makes an MP4 video of the whole project, as it is saved now. It can take minutes.",
    `- ${NO_SOUND_YET}. \`warnings\` says how many audio clips were left out: tell the user.`,
    "- First see with look that it is right, and call check over all its frames: a video with a mistake costs a second export.",
    "- With `compare_frames`, use the returned `comparison_id` in look to see those frames as drawn and as decoded from this MP4. A null id means the video was saved but the comparison is unavailable.",
    "- Kinetic never replaces a file of the user's, nor one the project uses. If the name is taken, the refusal may suggest another.",
    "- The user decides in Kinetic's settings whether agents export through it, and apart from that whether such a video may lie outside the project's folder.",
    "- The answer: `file` is the video, `seconds` its length. `clip_errors` are clips that couldn't be drawn: the video is there, with a red box in their place, so fix them and export again, or tell the user. `problems` is what else Kinetic found. `left_out` counts what was too long to list.",
  ].join("\n"),
  input,
  output,
  hints: { readOnly: false, destructive: true },
  example: { out_file: "draft.mp4" },
  evals: ["export-a-draft"],
  async run({ project, out_file, overwrite, compare_frames }, context) {
    const { exporting } = context.can;
    if (!exporting) throw new Error("export was given no power to export");
    const dir = await context.project(project);
    if (isRefusal(dir)) return dir;
    const r = await exporting(dir, out_file, {
      ...(overwrite === undefined ? {} : { overwrite }),
      ...(compare_frames ? { compareFrames: compare_frames } : {}),
      ...(context.progress ? { onProgress: context.progress } : {}),
    });
    if (isRefusal(r)) return r;
    return short({
      file: out_file,
      seconds: Math.round(r.seconds * 100) / 100,
      ...(compare_frames
        ? {
            comparison_id: r.comparisonId ?? null,
            note: r.comparisonId
              ? "Call look with comparison_id to see the frame pairs. This server keeps only the latest comparison per project and can drop older pictures for space."
              : r.compareAgain
                ? "The video was saved, but its frame comparison is unavailable. Another export with compare_frames may give one."
                : "The video was saved, but its frame comparison is unavailable. Another export is unlikely to give one.",
          }
        : {}),
      warnings: r.warnings,
      problems: r.problems.map((p) => {
        const muted = p.muted ? say`, muted by the user: ${quote(p.muted.reason, 100)}` : "";
        return say`${p.severity}${muted}: ${cutSentence(p.message, 300)}`;
      }),
      clip_errors: r.clipErrors.map((e) => ({
        clip: e.clipId,
        at_frame: e.frame,
        message: cutSentence(e.message, 300),
      })),
    });
  },
});
