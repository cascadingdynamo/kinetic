/**
 * `import`: brings pictures, sounds and fonts into the project as assets. Reading a file outside the
 * project's folder needs the user's second yes (`also`); what may be looked at, and when, is decided
 * behind `context.can.importing` (powers.ts, import-files.ts).
 */
import { say } from "@kinetic/engine";
import { isRefusal } from "@kinetic/project";
import { z } from "zod";
import { MAX_SOUND_SECONDS } from "../../../shared/readable-sounds.js";
import { STARTER_FONTS } from "../../../shared/starter-fonts.js";
import { MAX_ANSWER, sizeOf } from "../budgets.js";
import { cutSentence } from "../quote.js";
import { systemPath } from "../system-path.js";
import { defineTool, type Imported } from "../tool.js";

const MAX_FILES = 20;

const input = z.strictObject({
  project: z
    .string()
    .optional()
    .describe("The project's folder. May be left out while the server has one project."),
  files: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_FILES, {
      error: `at most ${MAX_FILES} in one import: send the rest as more imports with the same request_id`,
    })
    .optional()
    .describe(
      `The files, each by its path in full, or from the project's folder. At most ${MAX_FILES}.`,
    ),
  starter_fonts: z
    .array(z.enum(STARTER_FONTS.map((f) => f.name)))
    .min(1)
    .optional()
    .describe(
      "Free fonts that come with Kinetic, by name: for a text, without a file of the user's.",
    ),
  request_id: z
    .string()
    .min(1)
    .max(200)
    .describe(
      "A name you choose for what the user asked for: the same one as for your edits for that message. Kinetic's History undoes them as one.",
    ),
  mode: z
    .enum(["direct", "draft"])
    .optional()
    .describe(
      "As edit takes it. Left out: as the user chose in Kinetic, or as this request began.",
    ),
});

const output = z.strictObject({
  // first: an app may show no more than the start
  saved: z.boolean(),
  note: z.string().optional(),
  // the draft's version, when the assets are in one (#401)
  draft: z.string().optional(),
  assets: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      path: z.string(),
      kind: z.enum(["image", "audio", "font"]),
      width: z.int().optional(),
      height: z.int().optional(),
      transparency: z.boolean().optional(),
      seconds: z.number().optional(),
      already_there: z.boolean(),
      from_file: z.string(),
      note: z.string().optional(),
    }),
  ),
  refused: z.array(
    z.strictObject({
      file: z.string(),
      code: z.string(),
      message: z.string(),
      fix: z.string().optional(),
    }),
  ),
  left_out: z.strictObject({ assets: z.int().optional(), refused: z.int().optional() }).optional(),
});

type Asset = z.output<typeof output>["assets"][number];

/** An asset as an answer tells it, `kinetic import --json` too. */
export function assetOf(f: Imported["files"][number]): Asset {
  const facts = (): Partial<Asset> => {
    if (f.kind === "font") return {};
    if (f.kind === "audio")
      return f.seconds > MAX_SOUND_SECONDS
        ? {
            seconds: MAX_SOUND_SECONDS,
            note: `Its file says it lasts more than ${MAX_SOUND_SECONDS} seconds, which may be wrong. Ask the user how long it is before you time a clip by it.`,
          }
        : { seconds: Math.round(f.seconds * 1000) / 1000 };
    const { width, height, transparency, moving } = f;
    const note = "It holds more than one picture: Kinetic shows only the first.";
    return { width, height, transparency, ...(moving ? { note } : {}) };
  };
  return {
    id: f.asset,
    name: f.path.split("/").at(-1) as string,
    path: f.path,
    kind: f.kind,
    ...facts(),
    already_there: f.already,
    from_file: f.file,
  };
}

/** The answer, within the budget: what doesn't fit is counted, the ids last. */
function answerOf({ files, refused, saved, draft }: Imported): z.output<typeof output> {
  const all = {
    assets: files.map(assetOf),
    refused: refused.map(({ file, refusal }) => {
      const { code, message, fix } = refusal;
      // this one ends in the path to give next, which must be whole
      const said = code === "import.otherPlace" ? message : cutSentence(message, 300);
      return { file, code, message: said, ...(fix ? { fix } : {}) };
    }),
  };
  const isNew = files.some((f) => !f.already);
  const note = !isNew
    ? `Nothing was added: ${draft ? "this request's draft" : "the project"} has these files already.`
    : draft
      ? "The files are in the project's folder, but their assets are in this request's draft, not in the project. Call find with this request_id before you edit, and use the read_id it gives. Tell the user it waits for their review in Kinetic: Edit > Review Agent Drafts."
      : undefined;
  const out: z.output<typeof output> = {
    saved,
    ...(note ? { note } : {}),
    ...(draft ? { draft } : {}),
    ...all,
  };
  for (const key of ["refused", "assets"] as const)
    for (let n = all[key].length; n > 0 && sizeOf(out) > MAX_ANSWER.concise; ) {
      n -= 1;
      Object.assign(out, { [key]: all[key].slice(0, n) });
      out.left_out = { ...out.left_out, [key]: all[key].length - n };
    }
  return out;
}

export const importTool = defineTool({
  name: "import",
  owner: "kinetic",
  purpose: "Bring files into it",
  resource: "the project",
  access: "editing",
  power: "importing",
  also: {
    category: "outsideFiles",
    partly: true,
    when: async ({ project, files }, context) => {
      const dir = await context.project(project);
      if (typeof dir !== "string") return false;
      for (const file of files ?? [])
        if (!file.includes("\0") && (await context.isOutside(dir, systemPath(file)))) return true;
      return false;
    },
  },
  description: [
    "Brings pictures, sounds and fonts from the user's computer into the project as assets, which clips can then use. It copies each file into the project's `assets` folder and never changes the original.",
    "- Import only files the user named or asked you to look for.",
    "- `starter_fonts` adds fonts that come with Kinetic, each with its license beside it in the project. Give `files`, `starter_fonts` or both.",
    "- The user decides in Kinetic's settings whether agents reach files outside the project's folder. Kinetic may ask them first, with each path in full, so give all the files of one request in one call.",
    "- Before the user allows it, no answer tells whether a file outside the project is there. A path that leads elsewhere through a link is refused, with the real one to give.",
    "- `assets` has each file that is in the project now: its `id`, which clips name it by, its `path` there, and `width` and `height` as shown, or `seconds`. `transparency` says that the file can hold see-through pixels, not that it does. `seconds` is what the file says.",
    "- `refused` has each file that didn't come in, with the reason. The others came in all the same. If none did, the whole call is refused.",
    "- A file the project has already is not added again: `already_there` is true, and `id` is the asset it has. So the same call can be sent again after a failure.",
    "- `saved` is true when the project was changed. `note` says why it wasn't. `left_out` counts what was too long to list.",
    "- An asset shows or plays nothing until a clip uses it: add one with edit. It needs no new read_id for that, unless the assets went into a draft.",
    "- The user can take the import back with Undo Agent Change. The copied files stay in the folder.",
  ].join("\n"),
  input,
  output,
  hints: { readOnly: false, destructive: true },
  example: { files: ["/Users/sam/Pictures/photo.jpg"], request_id: "add-the-photo" },
  evals: ["import-a-picture"],
  async run({ project, files = [], starter_fonts: fonts, request_id: request, mode }, context) {
    const { importing } = context.can;
    if (!importing) throw new Error("import was given no power to import");
    if (files.length === 0 && !fonts)
      return {
        code: "import.nothing",
        message: say`There is nothing to import: give \`files\`, \`starter_fonts\` or both.`,
        field: "files",
        fix: say`Give the files' paths, the starter fonts' names, or both.`,
      };
    const dir = await context.project(project);
    if (isRefusal(dir)) return dir;
    const r = await importing(dir, files, {
      request,
      ...(fonts ? { fonts } : {}),
      ...(mode === undefined ? {} : { mode }),
      ...(context.progress ? { onProgress: context.progress } : {}),
    });
    return isRefusal(r) ? r : answerOf(r);
  },
});
