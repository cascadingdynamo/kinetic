/**
 * What Kinetic can explain, from its registries: each public operation, built-in component and
 * modifier, and a few short guides. `learn`, `kinetic learn` and the generated docs
 * (scripts/docs) all take their text from here, so they can't say different things.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  DRAW_TIME_FIELDS,
  EASING_NAMES,
  NO_SOUND_YET,
  type PropDef,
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
  if (!about) throw new Error(`Operation "${op.type}" has no about`);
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
  "- Give a new clip, track, asset or modifier an id that nothing else in the project has. Every one is refused an id that is taken, except that a new clip isn't refused the id of a modifier or a key: don't give it one. A key's id only has to differ from every other key's. An operation that adds something without an id makes one up.",
  "- A locked track's clips can't change until it is unlocked with `setTrackMeta`. The lock is the user's: ask them before you do.",
  `- An easing is a name (${EASING_NAMES.map((n) => `\`${n}\``).join(", ")}) or { "cubicBezier": [x1, y1, x2, y2] }.`,
  `- ${NO_SOUND_YET}: audio clips are kept in the project, but a video is made without them.`,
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
      body: () => propLines(props).join("\n"),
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
