/**
 * What Kinetic can explain, from its registries: each public operation, built-in component and
 * modifier, and a few short guides. `learn`, `kinetic learn` and the generated docs
 * (scripts/docs) all take their text from here, so they can't say different things.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  DRAW_HELPER_WORDS,
  DRAW_TIME_FIELDS,
  defaultTransform,
  EASING_NAMES,
  type PropDef,
  quoted,
  TRANSFORM_FIELDS,
  UNIT_WORDS,
} from "@kinetic/engine";
import {
  exampleProject,
  type FieldSchema,
  getOperation,
  type Operation,
  type OperationCall,
  payloadFields,
  publicOperationTypes,
  runAbout,
  VIDEO_FORMATS,
} from "@kinetic/project";

export interface Topic {
  /** What it is asked for by: `operation:moveClip`. */
  topic: string;
  title: string;
  summary: string;
  /** Markdown, made when it is asked for. */
  body(): string;
  example?: OperationCall;
}

/** What a draft leaves out (#401): said wherever an agent learns of drafts. */
export const CODE_NOT_IN_DRAFT =
  "Component code isn't in a draft: a change to a file in `components/` is live in the project at once, and Discard doesn't take it back.";

/** Where an agent that misses a component, or whose own doesn't work, is sent. */
export const WRITE_COMPONENT = 'How to write a component: learn {"topic":"guide:components"}.';

const SAFE = Number.MAX_SAFE_INTEGER;

/** A payload member's type in words: `whole number ≥ 0`, `"start" or "end"`, `list of text`. */
function typeText(f: FieldSchema): string {
  if (f.anyOf) return f.anyOf.map(typeText).join(" or ");
  if (f.enum) return f.enum.map((v) => `\`${JSON.stringify(v)}\``).join(", ");
  const types = Array.isArray(f.type) ? f.type : f.type ? [f.type] : [];
  if (types.length === 0) return "any JSON";
  return types
    .map((t) => {
      if (t === "integer") {
        // zod writes the safe-integer limits as the bounds of a plain int: those are no bound
        const min = f.minimum !== undefined && f.minimum > -SAFE ? f.minimum : undefined;
        const max = f.maximum !== undefined && f.maximum < SAFE ? f.maximum : undefined;
        if (min !== undefined && max !== undefined) return `whole number ${min} to ${max}`;
        if (min !== undefined) return `whole number ${min} or more`;
        if (max !== undefined) return `whole number ${max} or less`;
        return "whole number";
      }
      if (t === "number") return "number";
      if (t === "string") return "text";
      if (t === "boolean") return "true or false";
      if (t === "null") return "null";
      if (t === "object") return "object";
      if (t === "array") return `list of ${f.items ? typeText(f.items) : "any JSON"}`;
      return t;
    })
    .join(" or ");
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** What an operation's section says under its summary, in lines. */
export function operationLines(op: Operation<unknown>): string[] {
  const about = op.about;
  if (!about) throw new Error(`Operation ${quoted(op.type)} has no about`);
  const { properties, required } = payloadFields(op);
  const fields = about.fields as Record<string, string>;
  const keys = Object.keys(properties);
  return [
    `When to use it: ${about.whenToUse}\n`,
    `To check the result (verify \`${about.verify.kind}\`): ${about.verify.why}\n`,
    ...(keys.length > 0
      ? [
          "| Field | Type | Required | Meaning |",
          "|---|---|---|---|",
          ...keys.map(
            (k) =>
              `| \`${k}\` | ${cell(typeText(properties[k] as FieldSchema))} | ${required.includes(k) ? "yes" : "no"} | ${cell(fields[k] ?? "")} |`,
          ),
          "",
        ]
      : []),
    "Example:\n",
    "```json",
    JSON.stringify({ type: op.type, payload: about.example }),
    "```\n",
    "Refused, for example, when:\n",
    ...runAbout(op).refusals.map(
      (r) => `- ${r.when}: \`${JSON.stringify(r.payload)}\` gives \`${r.reason}\``,
    ),
    "",
  ];
}

/** What every operation keeps to. */
export const OPERATION_RULES: readonly string[] = [
  "- Time is in whole frames (0 or more) at the project's `fps`, never seconds: frame 90 at 30 fps is 3 s. A clip covers `from` to `from + duration - 1`.",
  "- Give a new clip, track, asset, marker or modifier an id that nothing else in the project has. Every one is refused an id that is taken, except that a new clip isn't refused the id of a modifier or a key: don't give it one. A key's id only has to differ from every other key's. An operation that adds something without an id makes one up.",
  "- A locked track's clips can't change until it is unlocked with `setTrackMeta`. The lock is the user's: ask them before you do.",
  `- An easing is a name (${EASING_NAMES.map((n) => `\`${n}\``).join(", ")}) or { "cubicBezier": [x1, y1, x2, y2] }.`,
  "- An exported video has the sound of every audio clip that isn't disabled, muted with its track or at volume 0. Solo is only for the user's Preview.",
  '- Asset paths are relative to the project folder, with "/" between folders.',
  "- The result must not have a validation error the project didn't have, and the change must be one Kinetic can undo; otherwise nothing changes and the reason says why.",
  "- A batch is all or nothing: if one call is refused, none is applied, and the reason starts `Change <n> of <total> (<type>):`.",
];

/** The project the operations' examples and refusals are about, as a code block. */
export const exampleProjectLines = (): string[] => [
  "```json",
  JSON.stringify(exampleProject(), null, 2),
  "```\n",
];

function propRow(name: string, d: PropDef): string {
  const m = d.meta;
  const limits: string[] = [];
  if (m.min !== undefined) limits.push(`min ${m.min}`);
  if (m.max !== undefined) limits.push(`max ${m.max}`);
  if (m.options) limits.push(`options: ${m.options.join(", ")}`);
  if (m.assetKind) limits.push(`${m.assetKind} asset`);
  const def = d.default === "" ? "(none)" : `\`${JSON.stringify(d.default)}\``;
  const c = (v: string | undefined) => (v ? v.replace(/\|/g, "\\|") : "-");
  return `| ${name} | ${c(m.title)} | ${d.kind} | ${c(m.unit)} | ${def} | ${limits.join("; ") || "-"} | ${d.animatable ? "yes" : "no"} | ${c(m.description)} |`;
}

/** The props of a component or modifier, as a table. */
export const propLines = (props: Record<string, PropDef>): string[] => [
  "| Prop | Title | Kind | Unit | Default | Limits | Animatable | Description |",
  "|---|---|---|---|---|---|---|---|",
  ...Object.entries(props).map(([n, d]) => propRow(n, d)),
  "",
];

/** What a component's `draw` gets as `time`, as a table. */
export const drawTimeLines = (): string[] => [
  "| Field | Meaning |",
  "|---|---|",
  ...Object.entries(DRAW_TIME_FIELDS).map(([k, v]) => `| ${k} | ${v} |`),
  "",
];

export const videoFormatLines = (): string[] => [
  "| Name | Size | Aspect | Typical use |",
  "|---|---|---|---|",
  ...VIDEO_FORMATS.map(
    (v) => `| ${v.name} | ${v.width} × ${v.height} | ${v.aspect} | ${v.use || "-"} |`,
  ),
  "",
];

/** What a component's `draw` gets as `h`, as a table. */
const helperLines = (): string[] => [
  "| Helper | What it does |",
  "|---|---|",
  ...Object.values(DRAW_HELPER_WORDS).map(({ call, does }) => `| \`${call}\` | ${does} |`),
  "",
];

const NO_MODIFIERS =
  "A project can't have modifiers of its own: a clip takes Kinetic's (the `modifier:<name>` topics).";

/** How to write a component of a project's own, for someone without Kinetic's source. Its example is
    built and drawn by the tests (mcp-learn.test.ts, mcp-look.test.ts). */
export const componentGuideLines = (): string[] => [
  "A component is one TypeScript file in the project: the props a clip can set, and a `draw` that paints a frame.\n",
  "Make one clip per shot (what the video shows between two cuts), so that each can be retimed and swapped. Shots may share a component: what differs is a prop, with a few keys in each clip. Parts of a shot that pass in front of and behind each other stay in one component; a text on top can be a clip on a higher track.\n",
  "## The file\n",
  "- Kinetic's tools don't write component files: write it yourself with the file access you have. Kinetic neither gives nor limits that access: Agent Edits in its settings covers only its own tools. If you have none, give the user the code and its path.",
  "- A draft doesn't hold it: a change is live at once and stays after Discard.",
  "- Its path is `components/<Name>.ts`: directly in `components`, not `.tsx`. Each has one component, its `export default`.",
  '- A clip names the component by its `name`, not by the file. It starts with a capital letter and has only letters and digits. Take a new one (find with {"kind":"component"} lists them): a built-in name would replace it.\n',
  "## A whole example\n",
  "```ts",
  `import { defineComponent, p } from "kinetic";

const RADIUS = 200;
const INK = "#222222";
const LINE = 12;
// [calm, scared]
const EYES = [16, 40];
const BROWS = [-80, -140];
const MOUTH = [8, 60];
const NOSE = "M0 10 L-15 35 L15 35 Z";

// A face. One number, fear, directs all of it.
export default defineComponent({
  name: "Face",
  props: {
    color: p.color({ default: "#ffcc00", title: "Color", description: "Of the skin." }),
    fear: p.number({ min: 0, max: 1, title: "Fear", description: "0 is calm, 1 is scared." }),
  },
  draw(ctx, props, time, h) {
    const now = ([calm, scared]) => h.lerp(calm, scared, props.fear);
    const oval = (x, y, across, down) => {
      ctx.beginPath();
      ctx.ellipse(x, y, across, down, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.translate(time.width / 2, time.height / 2);
    ctx.fillStyle = props.color;
    oval(0, 0, RADIUS, RADIUS);
    ctx.fillStyle = INK;
    for (const x of [-RADIUS / 2, RADIUS / 2]) {
      oval(x, 0, now(EYES), now(EYES));
      oval(x, now(BROWS), RADIUS * 0.25, LINE);
    }
    oval(0, RADIUS / 2, RADIUS * 0.25, now(MOUTH));
    ctx.fill(new Path2D(NOSE));
  },
});`,
  "```\n",
  "## props\n",
  '- `p.number`, `p.int`: `{ default, min, max, step, unit }`. `p.color`: `{ default: "#rrggbb" }`, or `#rrggbbaa`. `p.text`: `{ default, multiline }`. `p.boolean`: `{ default }`. `p.select`: `{ options: ["a", "b"], default }`.',
  '- `p.asset({ kind: "image" })` or `"font"`: the id of one of the project\'s assets. It has no default, and without its asset the clip fails to draw.',
  "- `p.list(p.number())`, `p.object({ label: p.text(), value: p.number() })`: several values in one.",
  `- All take \`title\` and \`description\` (one sentence) for the user. A number's \`unit\` is one of: ${UNIT_WORDS.join(", ")}. With \`frames\` it keeps its time when the project's fps changes.`,
  "- A clip can put keys on a number, int, color, select or asset. `draw` gets the value at its frame. A `Back` easing can go past `min` and `max`.",
  "- Make every color, text, size and timing that a clip may change a prop (`check` suggests it). One that never changes is a constant at the top of the file.\n",
  "## draw(ctx, props, time, h)\n",
  "`ctx` is the canvas 2D context of the frame, 0, 0 at the top left. The clips of lower tracks (the first is at the bottom) are on it already, so never clear it. Its transform and `globalAlpha` hold the clip's own: add to them (`ctx.translate`, `ctx.globalAlpha *= 0.5`), never set them. Draw around the middle of the frame: the clip's `transform` moves, scales, turns and fades it from there (`guide:transform`). `props` are the clip's values with the defaults filled in, read only. `time` has:\n",
  ...drawTimeLines(),
  '`Path2D`, `ctx.shadowBlur` and `ctx.filter = "blur(30px)"` work too. WebGL is experimental: `guide:limits`.\n',
  'Time everything from `clipFrame`, an exit from `clipDuration - clipFrame`, and nothing from `frame`, as the clip may move: `h.ease("easeOutCubic", time.clipFrame / 20)` goes from 0 to 1 in 20 frames.\n',
  "`h` has:\n",
  ...helperLines(),
  "## The same frame, the same picture\n",
  "Frames are drawn in any order, so `draw` works all out from `props` and `time`, and keeps nothing:\n",
  "- `Math.random`, `Date.now`, `new Date()`, `performance.now`, timers, `fetch` and random `crypto` values fail the clip when `draw` calls them. At the top of a file all but `fetch` work, but don't: the picture would differ each time. For chance, use `time.random(n)`, with another `n` for each value.",
  "- `draw` isn't `async` and returns nothing. All clips of a frame share 1000 / fps milliseconds, or the Preview drops frames.",
  "- Use only the project's fonts (`guide:fonts`).\n",
  "## bounds(props, env)\n",
  "Optional, beside `draw`: `{ x, y, width, height }`, the content's box before the clip's `transform`, for the Preview's handles. `env` has `width`, `height`, `font(id)` and `measureText(text, { font })`.\n",
  "## Imports\n",
  '- `"kinetic"` has `defineComponent`, `p`, `ease` and `EASING_NAMES`.',
  "- Shared code goes in files in `components/lib`, imported by a relative path.",
  "- npm packages come from the project's `node_modules`. Node's own modules aren't there.\n",
  "## Then use it\n",
  "1. Call check: it names what doesn't build.",
  "2. Put it on a visual track with edit, as one of its `calls`. A key's `frame` is a frame of the video, not of the clip, which starts at 100 here:\n",
  "```json",
  '{"type":"addClip","payload":{"track":"<track id>","clip":{"component":"Face","from":100,"duration":90,"props":{"fear":{"keyframes":[{"frame":130,"value":1,"easing":"easeInOutCubic"},{"frame":160,"value":0}]}}}}}',
  "```\n",
  "3. Call check with the clip's frames, then look: only drawing shows errors in `draw`.",
];

const SIZE = { width: 1920, height: 1080 };

/** Every value of a clip's `transform`, and how they work together. */
const transformLines = (): string[] => [
  "Every visual clip can have a `transform`. It moves, scales, turns and fades all that the clip's component draws.\n",
  `| Value | Unit | Default in a ${SIZE.width} × ${SIZE.height} video | Meaning |`,
  "|---|---|---|---|",
  ...Object.entries(defaultTransform(SIZE.width, SIZE.height)).map(([key, value]) => {
    const { unit, does } = TRANSFORM_FIELDS[key as keyof typeof TRANSFORM_FIELDS];
    return `| \`${key}\` | ${unit} | ${value} | ${does} |`;
  }),
  "",
  "- Each is a number and can have keys. One that a clip doesn't have is its default, so set only what you change.",
  "- The clip is first scaled and rotated around the anchor, then moved by `x` and `y`. Those two say how far it moves, not where it is: what a component draws in the middle of the frame comes to 300 pixels from the left with `x` = 300 - width / 2.",
  "- To scale or turn something that isn't in the middle around itself, put the anchor on its middle first. Moving the anchor of a clip that is scaled or rotated already also moves what is seen.",
  "- Keep `opacity` from 0 to 1. A value outside that is ignored, so below 0 the clip is seen in full: give opacity no easing that overshoots (those with `Back` in their name).\n",
  "Set a value that doesn't move with edit, as one of its `calls`:\n",
  "```json",
  '{"type":"setProp","payload":{"clip":"<clip id>","path":["transform","scale"],"value":0.5}}',
  "```\n",
  "To move it, start from its last key: set that value, make it one key with `setAnimated`, then add each earlier key with `setKeyframe`, with the `easing` with which it moves to the next. `setAnimated` gives its key no easing, so the last is the one to make with it. All can be `calls` of one edit. A key's `frame` is a frame of the video, not of the clip. From 600 pixels left of its place to its place, in the first 30 frames of a clip that starts at 100:\n",
  ...[
    '{"type":"setProp","payload":{"clip":"<clip id>","path":["transform","x"],"value":0}}',
    '{"type":"setAnimated","payload":{"clip":"<clip id>","path":["transform","x"],"animated":true,"frame":130}}',
    '{"type":"setKeyframe","payload":{"clip":"<clip id>","path":["transform","x"],"frame":100,"value":-600,"easing":"easeOutCubic"}}',
  ].flatMap((call) => ["```json", call, "```"]),
  "\nA value that has keys already refuses the first two: only add or change keys, or first make it static with `setAnimated` and `animated` false.\n",
  'A new clip can have its keys from the start, in `addClip`, without ids: `"transform":{"x":{"keyframes":[{"frame":100,"value":-600,"easing":"easeOutCubic"},{"frame":130,"value":0}]}}`.',
];

/** From a file on the computer to a clip that shows it. */
const importLines = (): string[] => [
  "The `import` tool brings pictures, sounds and fonts into the project as assets (`kinetic import` on the command line). An asset shows or plays nothing until a clip uses it.\n",
  "1. Call import with the file's path:\n",
  "```json",
  '{"files":["/Users/sam/Pictures/beach.jpg"],"request_id":"beach-photo"}',
  "```\n",
  "Its answer has the asset's `id`, and a picture's `width` and `height` or a sound's `seconds`.\n",
  "2. Call edit with the same `request_id`. For a picture, a track and a clip on it, with the asset's `id` as the prop `asset`. The new track is above the others:\n",
  "```json",
  '{"type":"addTrack","payload":{"track":{"id":"photo","name":"Photo","kind":"visual"}}}',
  "```",
  "```json",
  '{"type":"addClip","payload":{"track":"photo","clip":{"component":"Image","from":0,"duration":90,"props":{"asset":"<asset id>","w":1920,"h":1080}}}}',
  "```\n",
  "`w` and `h` are the box that the picture fills. With `fit` left out it covers the box and is cropped; `contain` shows all of it.\n",
  "For a sound, a track of kind `audio` and a clip with the asset beside its times, not in `props`. Its `duration` is at most `seconds` times the frame rate, rounded down.\n",
  "For a font, `guide:fonts` has the clip, and the license that must go along.\n",
  "3. Call check, then look.\n",
  "To give an asset another file, because its own is missing or should be replaced: import the new file, then call `setAssetPath` with the old asset's id and the `path` that import gave. In the same edit, `removeAsset` takes out the asset that import made, unless it was `already_there`. Every clip that uses the old asset shows or plays the new file.\n",
  'To take an asset out again: `find` with `kind` "asset" says how many clips use each (`used_by`), and `removeAsset` takes one that none uses. The copied file stays in the folder.',
];

/** How a project without a font gets one (until Kinetic ships some, #439). */
const fontLines = (): string[] => [
  "The built-in Text and Caption need a font that is an asset of the project: without one the clip fails to draw. A Blank project has none, and Kinetic doesn't offer the computer's fonts, since another computer may not have them.\n",
  "1. Bring the font's file in with the import tool, which gives the asset's id (`guide:import`). Where to get one:",
  "   - The user has a font they want, and the right to use it. Ask them.",
  "   - Inter Bold comes with Kinetic's Example template, free to use, as `assets/fonts/Inter-Bold.ttf` with its license, `LICENSE.txt`, beside it. Every project made from Example has both, so import it from one, or ask the user to create one. They are also in the installed app: in its resources folder (on a Mac `Contents/Resources` in the app), under `templates/example`. The license must go along, but import takes no text files: copy it to `assets/fonts/Inter-LICENSE.txt` in the project, where Kinetic's Add Text puts it too, or ask the user to.",
  "2. Use its id, with edit:\n",
  "```json",
  '{"type":"addClip","payload":{"track":"<track id>","clip":{"component":"Text","from":0,"duration":90,"props":{"text":"Hello","font":"<asset id>","size":160}}}}',
  "```\n",
  "3. Call check with the clip's frames, then look.\n",
  'A file is one weight and style: for a regular and a bold text, add two files. For your own component, take the font as a prop: `p.asset({ kind: "font" })` (`guide:components`).',
];

/** What isn't there yet. Each line has its guard in mcp-learn.test.ts: one that fails has come true. */
const limitLines = (): string[] => [
  "## Sound\n",
  "- An audio clip has one `volume` for all of its length (`setAudioClip`). It can't have keys, so there are no fades: use a sound file that has the fade in it.",
  "- Kinetic's tools give no waveform and no beats, and a component gets nothing of the sound. To time something to music, ask the user for the moments, or find them with tools of your own, and put keys or clips at those frames.",
  "- Only the user hears the Preview. An exported video has the same sound, and `export` says in `sound` what went into it.\n",
  "## Between clips\n",
  "- There are no transitions: let two clips on two tracks overlap, and put keys on the `opacity` or `x` of the upper one.",
  "- A clip has no mask and no blend mode to set. A component of your own can do both in `draw`: `ctx.clip()` cuts what it draws, and `ctx.globalCompositeOperation` blends it with the clips below. If that clip has a modifier, it blends only with what it drew itself.",
  "- No clip can be the parent of others. A group (`setClipGroup`) is only for the user, whose clicks and drags take all of it. An operation changes only the clips you name: to move several in time, name them all in `moveClips`. To move several things as one on screen, draw them in one component, with `h.drawComponent` for those that are components already, and move that clip.",
  `- ${NO_MODIFIERS}\n`,
  "## WebGL (experimental)\n",
  "- A component can draw with WebGL on an `OffscreenCanvas` of its own and put that on the frame with `ctx.drawImage`. It works today; a later version may change that.",
  "- It needs a usable graphics card. Without one, `getContext` can give `null`: throw an error in `draw` that says so. Throw one too when a shader doesn't compile or `gl.isContextLost()`, or the clip is blank and nothing reports it. A clip that throws fails like any other: a red placeholder, in an exported video too, and no simpler picture in its place.",
  "- Pixels can differ between computers, graphics cards and drivers, and two exports on one computer aren't promised to match. Tell the user so.",
  "- Make the canvas once per component file, not per frame, but get its context and build the shaders in the first `draw`: an error at the top of a file stops every component of the project. Clips that share the component share the canvas, so draw each frame whole, from `props` and `time` alone.\n",
  "## A seamless loop\n",
  "Every motion repeats a whole number of times over the loop's N frames, so that frame N would be the same as frame 0. Frame N isn't in the video: the last one, N - 1, is one step before frame 0, not the same as it. In `draw`, with a clip as long as the loop:\n",
  "```ts",
  `const CYCLES = 3; // a whole number
const turn = (time.clipFrame / time.clipDuration) * CYCLES * Math.PI * 2;
const sway = Math.sin(turn) * props.sway;`,
  "```\n",
  "With keys, give the first value again at frame N, not at N - 1. For a spin that is the first value plus a whole number of times 360. Then call look with the last two frames and the first two together, such as 298, 299, 0 and 1 of 300: each step should look alike.\n",
  "## Drafts\n",
  `- ${CODE_NOT_IN_DRAFT} It changes every clip that uses the component. No other file is in a draft either, such as an image or a font.`,
  "- So for a draft, leave the project's component files as they are: write a new one, under a new `name`, and use it only in the draft. A new file that doesn't build still stops every component of the project, so call check at once.\n",
  "## Undo\n",
  "- Undo Agent Change takes back what your edits changed in `project.json`. It leaves the files you wrote or copied (components, fonts, images) as they are. Keep what you need to put them back.",
  "- Before you delete a component file, take out every clip that uses it. Undo can bring such a clip back but not the file, so keep the file while the user may still undo.",
  "- The user's History has your change to a component file only while that file is open in Kinetic's Code Editor.",
];

const guide = (name: string, summary: string, lines: () => string[]): Topic => ({
  topic: `guide:${name}`,
  title: name,
  summary,
  body: () => lines().join("\n"),
});

/** Every topic of Kinetic's own, guides first. */
export const KINETIC_TOPICS: readonly Topic[] = [
  guide(
    "editing",
    "The rules every operation keeps to, and the project their examples use.",
    () => [
      ...OPERATION_RULES,
      "\nThe examples and refusals of every operation are about this project:\n",
      ...exampleProjectLines(),
    ],
  ),
  guide("components", "How to write a component of the project's own.", componentGuideLines),
  guide(
    "transform",
    "Where a clip is, how big, turned and see-through: every value with its unit and default.",
    transformLines,
  ),
  guide(
    "import",
    "How to bring in a picture, a sound or a font, and show or play it: from a file to a clip.",
    importLines,
  ),
  guide("fonts", "How to get a font into a project, which all text needs.", fontLines),
  guide(
    "limits",
    "What Kinetic can't do yet (sound fades, transitions, masks, parents) and what to do instead, WebGL (experimental), seamless loops, and what a draft and Undo leave out.",
    limitLines,
  ),
  guide("draw-time", "What a component's draw gets as `time`: its frame, progress and size.", () =>
    drawTimeLines(),
  ),
  guide("video-formats", "Frame sizes for the usual places a video goes.", videoFormatLines),
  ...publicOperationTypes().map((type): Topic => {
    const op = getOperation(type) as Operation<unknown>;
    const about = op.about as NonNullable<typeof op.about>;
    return {
      topic: `operation:${type}`,
      title: type,
      summary: about.summary,
      body: () => operationLines(op).join("\n"),
      example: { type, payload: about.example },
    };
  }),
  ...[...BUILTIN_COMPONENTS.values()].map(
    ({ name, props }): Topic => ({
      topic: `component:${name}`,
      title: name,
      summary: `A built-in component. It takes ${Object.keys(props).join(", ")}.`,
      body: () =>
        [
          ...propLines(props),
          ...(Object.values(props).some((d) => d.meta.assetKind === "font")
            ? ["It needs a font of the project: `guide:fonts` says how to get one."]
            : []),
        ].join("\n"),
    }),
  ),
  ...[...BUILTIN_MODIFIERS.values()].map(
    ({ type, summary, props }): Topic => ({
      topic: `modifier:${type}`,
      title: type,
      summary,
      body: () => propLines(props).join("\n"),
    }),
  ),
];
