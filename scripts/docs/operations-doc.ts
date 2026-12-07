/**
 * docs/generated/operations.md: the single description of every public operation (issue #210),
 * made from the operation registry: each operation's `about` (summary, fields, example), its
 * payload schema, and the reasons its documented refusals really give on the example project
 * (`runAbout`). An operation added to the registry appears here with `npm run docs:gen`.
 */
import {
  exampleProject,
  type FieldSchema,
  getOperation,
  type Operation,
  operationTypes,
  payloadFields,
  publicOperationTypes,
  runAbout,
} from "@kinetic/project";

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

function opSection(op: Operation<unknown>): string[] {
  const about = op.about;
  if (!about) throw new Error(`Operation "${op.type}" has no about`);
  const { properties, required } = payloadFields(op);
  const fields = about.fields as Record<string, string>;
  const run = runAbout(op);
  const lines = [
    `## ${op.type}\n`,
    `${about.summary}\n`,
    `When to use it: ${about.whenToUse}\n`,
    `To check the result (verify \`${about.verify.kind}\`): ${about.verify.why}\n`,
  ];
  const keys = Object.keys(properties);
  if (keys.length > 0)
    lines.push(
      "| Field | Type | Required | Meaning |",
      "|---|---|---|---|",
      ...keys.map(
        (k) =>
          `| \`${k}\` | ${cell(typeText(properties[k] as FieldSchema))} | ${required.includes(k) ? "yes" : "no"} | ${cell(fields[k] ?? "")} |`,
      ),
      "",
    );
  lines.push(
    "Example:\n",
    "```json",
    JSON.stringify({ type: op.type, payload: about.example }),
    "```\n",
    "Refused, for example, when:\n",
    ...run.refusals.map(
      (r) => `- ${r.when}: \`${JSON.stringify(r.payload)}\` gives \`${r.reason}\``,
    ),
    "",
  );
  return lines;
}

/** The body of docs/generated/operations.md (the generator adds its header). */
export function operationsMarkdown(): string {
  const pub = publicOperationTypes();
  const internal = operationTypes().filter((t) => !pub.includes(t));
  return [
    "# Operations\n",
    'Every change to a project\'s project.json is an operation: a call `{ "type": ..., "payload": ... }`. The app\'s own edits are these operations, and `kinetic apply <dir> <batch.json>` runs a list of them from a file (see the [CLI reference](cli.md#apply)). Every operation can be undone: in the app, a change made with `kinetic apply` while the project is open is one entry in its history.\n',
    "## Rules every operation follows\n",
    "- Time is in whole frames (0 or more) at the project's `fps`, never seconds: frame 90 at 30 fps is 3 s. A clip covers `from` to `from + duration - 1`.",
    "- Ids are shared by clips, tracks, assets, modifiers and keys: each is used once in a project. An operation that adds something without an id makes one up.",
    "- A locked track's clips can't change (unlock it first with `setTrackMeta`).",
    '- Asset paths are relative to the project folder, with "/" between folders.',
    "- The result must not have a validation error the project didn't have, and the change must be one Kinetic can undo; otherwise nothing changes and the reason says why.",
    "- A batch is all or nothing: if one call is refused, none is applied, and the reason starts `Change <n> of <total> (<type>):`.",
    `- Internal operations (${internal.map((t) => `\`${t}\``).join(", ")}) are the app's own undo steps and outside edits: they are refused by \`kinetic apply\` and never offered to agents or extensions.\n`,
    "## The example project\n",
    "Every example and refusal below runs on this project (a check proves each example is accepted and each refusal is refused with the reason shown):\n",
    "```json",
    JSON.stringify(exampleProject(), null, 2),
    "```\n",
    ...pub.flatMap((t) => opSection(getOperation(t) as Operation<unknown>)),
  ].join("\n");
}
