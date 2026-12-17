/**
 * docs/generated/operations.md: the single description of every public operation (issue #210),
 * made from the operation registry: each operation's `about` (summary, fields, example), its
 * payload schema, and the reasons its documented refusals really give on the example project
 * (`runAbout`). An operation added to the registry appears here with `npm run docs:gen`.
 */
import {
  getOperation,
  type Operation,
  operationTypes,
  publicOperationTypes,
} from "@kinetic/project";
import {
  exampleProjectLines,
  OPERATION_RULES,
  operationLines,
} from "../../apps/desktop/src/main/mcp/topics.ts";

const opSection = (op: Operation<unknown>): string[] => [
  `## ${op.type}\n`,
  `${op.about?.summary}\n`,
  ...operationLines(op),
];

/** The body of docs/generated/operations.md (the generator adds its header). */
export function operationsMarkdown(): string {
  const pub = publicOperationTypes();
  const internal = operationTypes().filter((t) => !pub.includes(t));
  return [
    "# Operations\n",
    'Every change to a project\'s project.json is an operation: a call `{ "type": ..., "payload": ... }`. The app\'s own edits are these operations, and `kinetic apply <dir> <batch.json>` runs a list of them from a file (see the [CLI reference](cli.md#apply)). Every operation can be undone: in the app, a change made with `kinetic apply` while the project is open is one entry in its history.\n',
    "## Rules every operation follows\n",
    ...OPERATION_RULES,
    `- Internal operations (${internal.map((t) => `\`${t}\``).join(", ")}) are the app's own undo steps and outside edits: they are refused by \`kinetic apply\` and never offered to agents or extensions.\n`,
    "## The example project\n",
    "Every example and refusal below runs on this project (a check proves each example is accepted and each refusal is refused with the reason shown):\n",
    ...exampleProjectLines(),
    ...pub.flatMap((t) => opSection(getOperation(t) as Operation<unknown>)),
  ].join("\n");
}
