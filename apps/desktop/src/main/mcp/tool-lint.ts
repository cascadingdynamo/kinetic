/**
 * The rules one tool keeps on its own (ADR 0017, guards 1, 2, 4 and 6); `toolProblems` in
 * registry.ts adds those that compare it with the others. Each problem says what to change, for an
 * author who has read nothing else.
 */
import { measuresTimeInSeconds, namesUnit, quoted, UNIT_WORDS } from "@kinetic/engine";

import { z } from "zod";
import { AGENT_ACCESS_CATEGORIES } from "../../shared/agent-access.js";
import { MAX_DESCRIPTION, MAX_EXAMPLE } from "./budgets.js";
import { SET_SETTING, type Tool } from "./tool.js";

const KINETIC = "kinetic";
const OWNER = /^[a-z][a-z0-9-]*$/;
const BARE_NAME = /^[a-z][a-z0-9_]*$/;
/** Parameter names that don't say whose or which: `clip_id`, `from_frame` do. */
const TOO_BARE = ["id", "user", "from"];
/** Ids of a read or a request: nothing in the project has them, so they have no name. */
const NAMELESS_IDS = ["read_id", "request_id", "cursor_id"];
/** An eval task's name: its file in evals/mcp/tasks/, without ".ts". */
const EVAL_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** A JSON schema node as zod writes it (only what the rules read). */
interface Node {
  $ref?: string;
  $defs?: Record<string, Node>;
  type?: string | string[];
  description?: string;
  properties?: Record<string, Node>;
  required?: string[];
  propertyNames?: Node;
  additionalProperties?: Node | boolean;
  items?: Node | boolean;
  prefixItems?: Node[];
  anyOf?: Node[];
  oneOf?: Node[];
  allOf?: Node[];
  enum?: unknown[];
  const?: unknown;
}

/** What says which values a node takes; one with none of them takes anything. */
const TYPED = ["type", "anyOf", "oneOf", "allOf", "enum", "const", "$ref"] as const;

const isNode = (n: Node | boolean | undefined): n is Node => typeof n === "object";
const hasType = (n: Node, ...types: string[]) =>
  [n.type ?? []].flat().some((t) => types.includes(t));
const blank = (v: unknown) => typeof v !== "string" || v.trim() === "";

/** `node` with what it refers to (a zod schema with an id of its own, or one that holds itself). */
function resolved(root: Node, node: Node): Node {
  if (node.$ref === undefined) return node;
  const target = node.$ref === "#" ? root : root.$defs?.[node.$ref.slice("#/$defs/".length)];
  // `$ref` only when the target is itself a reference
  const { $ref: _, ...own } = node;
  return { ...target, ...own };
}

/** Whether a value there can be a number, itself or as an item of a list. */
function holdsNumber(root: Node, node: Node, refs: readonly string[] = []): boolean {
  if (node.$ref !== undefined && refs.includes(node.$ref)) return false;
  const seen = node.$ref === undefined ? refs : [...refs, node.$ref];
  const n = resolved(root, node);
  if (hasType(n, "number", "integer")) return true;
  const inside = [n.anyOf, n.oneOf, n.allOf, n.prefixItems, n.items].flat();
  return inside.some((i) => isNode(i) && holdsNumber(root, i, seen));
}

/** Calls `onNode` for every node in `root`, with where it is ("" for the root, "calls[]"). */
function eachNode(
  root: Node,
  onNode: (node: Node, at: string) => void,
  skip: (path: string) => boolean = () => false,
): void {
  const visit = (node: Node, at: string, refs: readonly string[]): void => {
    if (skip(at) || (node.$ref !== undefined && refs.includes(node.$ref))) return;
    const seen = node.$ref === undefined ? refs : [...refs, node.$ref];
    const n = resolved(root, node);
    onNode(n, at);
    for (const part of [n.anyOf, n.oneOf, n.allOf].flat()) if (part) visit(part, at, seen);
    for (const item of [n.prefixItems, n.items].flat())
      if (isNode(item)) visit(item, `${at}[]`, seen);
    if (isNode(n.additionalProperties)) visit(n.additionalProperties, join(at, "*"), seen);
    for (const [key, child] of Object.entries(n.properties ?? {}))
      visit(child, join(at, key), seen);
  };
  visit(root, "", ["#"]);
}
const join = (at: string, key: string) => (at === "" ? key : `${at}.${key}`);

/** A schema as JSON schema, or why there is none. The client gets a tool's input as "input" and its
    output as "output". Only "input" shows a plain `z.object` as loose: it drops a misspelled member
    without a word. */
function published(schema: z.ZodType, io: "input" | "output"): Node | string {
  try {
    const node = z.toJSONSchema(schema, { io }) as Node;
    return hasType(node, "object") ? node : "must be an object: use z.strictObject";
  } catch (e) {
    return `can't be published as JSON schema (${(e as Error).message}): use z.strictObject, with types JSON has`;
  }
}

const looseProblem = (what: string) =>
  `${what} takes members it doesn't name: use z.strictObject, so a misspelled one is refused`;

/** Why a number parameter doesn't say what it counts, or null. Frames go in the name, which an
    agent sees in every call; any other unit in the name or the description. */
function unitProblem(key: string, description: string): string | null {
  const name = key.replaceAll("_", " ");
  if (measuresTimeInSeconds(name) || measuresTimeInSeconds(description)) {
    const stem = key.replace(/_?(sec(ond)?s?|frames?)$/i, "") || "at";
    return `counts seconds, and time is whole frames: name it "${stem}_frame" and say it takes frames`;
  }
  if (namesUnit(name)) return null;
  // a rate, or a unit that isn't frames (a count of frames is)
  if (/\bframes per second\b/i.test(description)) return null;
  const other = /\bframes?\b/i.test(description) ? /\b(frames?|counts?)\b/gi : "";
  if (namesUnit(description.replace(other, ""))) return null;
  return namesUnit(description)
    ? `counts frames, which its name must say: name it "${key}_frame"`
    : `has no unit: for a time, name it "${key}_frame" and take whole frames; else say its unit in the description (${UNIT_WORDS.join(", ")})`;
}

/** `unchecked`: left out altogether. `anyType`: described, but of any type and unit. */
function inputProblems(
  root: Node,
  unchecked: (path: string) => boolean,
  anyType: (path: string) => boolean,
): string[] {
  const out: string[] = [];
  eachNode(
    root,
    (object, at) => {
      if (TYPED.every((key) => object[key] === undefined))
        out.push(`input ${quoted(at)} may be anything: give it a type, such as z.string()`);
      if (!hasType(object, "object")) return;
      if (object.additionalProperties !== false)
        out.push(looseProblem(at ? `input ${quoted(at)}` : "input"));
      for (const [key, child] of Object.entries(object.properties ?? {})) {
        const path = join(at, key);
        if (unchecked(path)) continue;
        const description = resolved(root, child).description ?? "";
        if (TOO_BARE.includes(key))
          out.push(
            `input ${quoted(path)} says too little: name what it is of, such as "clip_id" or "from_frame"`,
          );
        if (blank(description))
          out.push(
            `input ${quoted(path)} has no description: add .describe("…"), one sentence on what to give`,
          );
        const unit =
          !anyType(path) && holdsNumber(root, child) ? unitProblem(key, description) : null;
        if (unit) out.push(`input ${quoted(path)} ${unit}`);
      }
    },
    (path) => unchecked(path) || anyType(path),
  );
  return out;
}

/** The member that names what the id `key` is of (`clip_id`: `clip_name`), or null if it's no id. */
function nameFor(key: string): string | null {
  if (NAMELESS_IDS.includes(key)) return null;
  const name = key
    .replace(/(^|_)(?:id|Id|ID)(s?)$/, "$1name$2")
    .replace(/([a-z0-9])(?:Id|ID)(s?)$/, "$1Name$2");
  return name === key ? null : name;
}

/** `taken`: the schema as what the handler gives is checked; `told`: as the client gets it. */
function outputProblems(taken: Node, told: Node): string[] {
  const out: string[] = [];
  eachNode(taken, (object, at) => {
    // a map by name (a clip's props) is fine in an answer: nobody can misspell it
    if (
      hasType(object, "object") &&
      object.additionalProperties !== false &&
      object.propertyNames === undefined
    )
      out.push(looseProblem(at ? `output ${quoted(at)}` : "output"));
  });
  eachNode(told, (object, at) => {
    const required = object.required ?? [];
    for (const key of Object.keys(object.properties ?? {})) {
      const name = nameFor(key);
      if (name === null) continue;
      const there = object.properties?.[name] !== undefined;
      if (!there || (required.includes(key) && !required.includes(name)))
        out.push(
          `output ${quoted(join(at, key))} has no name beside it: add ${quoted(name)} to the same object, always given, so the agent can say which one it means`,
        );
    }
  });
  return out;
}

function nameProblems({ owner, name }: Tool): string[] {
  if (blank(owner) || !OWNER.test(owner))
    return [
      `owner must be the extension's id, in lower case such as "acme" (got ${quoted(owner)})`,
    ];
  const prefix = owner === KINETIC ? "" : `${owner}.`;
  if (!blank(name) && name.startsWith(prefix) && BARE_NAME.test(name.slice(prefix.length)))
    return [];
  return [
    owner === KINETIC
      ? `Kinetic's own tools have a bare name in lower case, such as "list_settings"; an extension sets its own owner`
      : `name must be "${prefix}<name>", the last part in lower case, such as "${prefix}list_markers"`,
  ];
}

function accessProblems({ name, access, also, hints }: Tool): string[] {
  // a file outside the project is always there for something else that a category allows
  const first = AGENT_ACCESS_CATEGORIES.filter((c) => c !== "outsideFiles");
  const known = ["reads", ...first];
  if (typeof access === "function" && name !== SET_SETTING)
    return [
      `access must be one of ${known.join(", ")}: only ${SET_SETTING} works it out from the input`,
    ];
  if (typeof access !== "function" && !known.includes(access))
    return [
      `access ${quoted(access)} is not one of ${known.join(", ")}: use the one that covers what it does`,
    ];
  if (
    also !== undefined &&
    (access === "reads" ||
      typeof access === "function" ||
      also.category === access ||
      !AGENT_ACCESS_CATEGORIES.includes(also.category) ||
      typeof also.when !== "function")
  )
    return ["also adds another category to the one in access, with `when` it applies"];
  if (typeof hints?.readOnly !== "boolean" || typeof hints.destructive !== "boolean")
    return ["hints needs both hints, readOnly and destructive, as true or false"];
  // every category covers changes that can replace something
  const reads = access === "reads";
  if (hints.readOnly === reads && hints.destructive === !reads) return [];
  return [
    `hints disagree with access: a tool that ${reads ? "only reads" : "changes things"} has { readOnly: ${reads}, destructive: ${!reads} }`,
  ];
}

/** Why `tool` breaks a rule of its own, one reason per fault. */
export function lintTool(tool: Tool): string[] {
  const out = nameProblems(tool);
  if (blank(tool.purpose)) out.push("purpose is empty: say in a few words what it is for");
  if (blank(tool.resource)) out.push('resource is empty: name what it works on, such as "clips"');
  if (blank(tool.description))
    out.push(
      "description is empty: say what it does and when to use it, for an agent that must choose",
    );
  else if (tool.description.length > MAX_DESCRIPTION)
    out.push(
      `description is too long: at most ${MAX_DESCRIPTION} characters, since every conversation carries it`,
    );
  out.push(...accessProblems(tool));
  if (!Array.isArray(tool.evals) || tool.evals.length === 0)
    out.push("it has no eval task: write one (evals/mcp/load-task.ts) and name it in evals");
  else if (tool.evals.some(blank)) out.push("evals has an eval task without a name");
  else
    for (const name of tool.evals)
      if (!EVAL_NAME.test(name))
        out.push(`eval task ${quoted(name)} is not a file name in evals/mcp/tasks/, without ".ts"`);
  if (typeof tool.run !== "function") out.push("run is missing: give the function that does it");
  // the payloads of edit's calls: every operation's `about` is checked when it registers
  const unchecked = (path: string) => tool.name === "edit" && path === "calls[].payload";
  // the setting says which type and unit its value has
  const anyType = (path: string) => tool.name === SET_SETTING && path === "value";
  const input = published(tool.input, "input");
  out.push(
    ...(typeof input === "string" ? [`input ${input}`] : inputProblems(input, unchecked, anyType)),
  );
  if (typeof input !== "string" && !tool.input.safeParse(tool.example).success)
    out.push("example is not an input it takes: give one that its own input schema accepts");
  else if ((JSON.stringify(tool.example) ?? "").length > MAX_EXAMPLE)
    out.push(`example is too long: at most ${MAX_EXAMPLE} characters as JSON`);
  const taken = published(tool.output, "input");
  const told = published(tool.output, "output");
  if (typeof taken === "string") out.push(`output ${taken}`);
  else out.push(...(typeof told === "string" ? [`output ${told}`] : outputProblems(taken, told)));
  return out.map((problem) => `Tool ${quoted(tool.name)}: ${problem}`);
}
