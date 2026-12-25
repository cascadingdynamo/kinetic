/**
 * Where agents stumble over Kinetic's tools (#74): what `kinetic mcp --dev` writes down and
 * `kinetic friction` prints. Nothing is written without `--dev`, and nothing leaves the computer.
 * A call's line holds only what this file lists or a registered tool declares, never what an agent
 * or a project says: a word that isn't known is left out. The one free text is an agent's own note.
 */
import { constants } from "node:fs";
import { lstat, mkdir, open, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { quoted } from "@kinetic/engine";
import { operationTypes } from "@kinetic/project";
import { z } from "zod";
import { readPlainFile } from "../bounded-file.js";
import type { ToolAnswer } from "./run-tool.js";
import { fixFor } from "./run-tool.js";
import { defineTool, type Tool } from "./tool.js";

/** The most the log takes on the disk, in bytes: two files, and the older one goes first. */
export const MAX_LOG = 1_000_000;
const MAX_NOTE = 500;

const KINDS = ["confusing", "missing", "wrong-result", "slow", "workaround"] as const;

/** The refusals the server doesn't share with the command line (`fixFor` knows those). A test holds
    it complete. */
const CODES = new Set(
  `approval.declined approval.dryRun approval.notAsAsked approval.nothing approval.outdated
  approval.unanswered approval.waiting arguments.badValue arguments.missing arguments.unknown
  arguments.wrongType asset.badPath asset.notFound asset.path batch.badLabel batch.empty
  batch.noPayload batch.notCall batch.notJson batch.notList call.stopped check.badRange
  clip.notFound clip.overlap conflict.baseUnknown conflict.changedSince export.badFrames export.badName
  export.badRange export.badSounds export.blocked export.cannotWrite export.cantShow export.exists
  export.inUse export.noEncoder export.noFolder export.noSoundEncoder export.noSpace export.notMp4
  export.notYours export.nothing find.badRange find.clipsOnly find.cursorElse
  find.cursorGone find.leftOut find.nearAlone find.nearWhat find.whichClip
  import.asar import.badPath import.canceled import.cantShow import.changed import.damaged
  import.disk import.diskFull import.empty import.folder import.folderOutside
  import.fontCollection import.heic import.heicFailed import.none import.notFile import.notFound
  import.nothing import.otherKind import.otherPlace
  import.project import.raw import.svg import.tooLarge import.unreadable import.unreadableSound
  import.unsupported import.video item.ambiguous item.notFound key.notFound learn.cursorGone
  learn.topicOrQuery learn.unknownTopic learn.unreadable look.badCrop look.badFrame look.badRange
  look.beforeGone look.cantDraw look.cantFollow look.comparisonAlone look.comparisonGone
  look.cropTooLarge look.noFullSize
  look.motionBefore look.noChanges look.noClip look.noMotion look.notAlike
  look.notThere look.oneCrop look.oneList look.oneWay look.stalled look.tooMany look.zoneNotForSize
  marker.notFound modifier.notFound modifier.unknownType moveClips.beforeZero moveClips.indexes moveClips.noTrack
  moveClips.repeated moveClips.unreadableTrack operation.internal operation.unknown path.outside
  path.unusable project.gone project.linksOut project.needed project.notJson project.notObject
  project.notReachable project.tooDeep project.unreadable project.writeFailed read.expired
  read.draft read.draftChanged read.draftView read.otherDraft read.otherProject read.refresh setting.cursorGone setting.idAlone setting.oldValueTooLong
  setting.valueOrReset setting.valueTooLong tool.failed track.locked track.notFound
  updateSettings.clipTooShort updateSettings.keysCollide updateSettings.propBelowMin
  updateSettings.propPastMax values.badFrame values.none workMode.bound workMode.creatorOnly
  workMode.unreadable workMode.settingNotInDraft draft.invalid draft.unreadable draft.oversize
  draft.missing draft.changed draft.denied draft.full draft.linked draft.interrupted
  draft.badProject draft.accepted draft.discarded draft.applied draft.maybeApplied
  draft.notStorable`.split(/\s+/),
);
/** What every operation can be refused with, after its name and a dot. */
const OF_OPERATIONS = ["badPayload", "tooDeep", "failed", "undoImpossible", "refused"];

/** `code` when it is one of Kinetic's own, else "other": an extension's could say anything. */
export function knownCode(code: string, tool: Tool): string {
  const [type, what, ...more] = code.split(".") as [string, ...string[]];
  const ofOperation =
    more.length === 0 && OF_OPERATIONS.includes(what ?? "") && operationTypes().includes(type);
  return ofOperation || CODES.has(code) || fixFor(code, tool) !== undefined ? code : "other";
}

interface Node {
  properties?: Record<string, Node>;
  items?: Node;
}
/** As much of `path` as `tool` declares, without the numbers in lists: an argument an agent made up
    and a value's own keys are never in it. */
export function knownField(path: string, tool: Tool): string {
  let node = z.toJSONSchema(tool.input, { io: "input" }) as Node | undefined;
  const out: string[] = [];
  for (const part of path.split(".")) {
    if (/^\d+$/.test(part) && node?.items) node = node.items;
    else if (node?.properties && Object.hasOwn(node.properties, part)) {
      node = node.properties[part];
      out.push(part);
    } else break;
  }
  return out.join(".");
}

const version = z.string().regex(/^[\w.+-]{1,50}$/);
const word = z.string().regex(/^[\w.-]{1,200}$/);
const CALL = z.strictObject({
  version,
  tool: word,
  /** How long it took. */
  ms: z.int().min(0),
  refused: word.optional(),
  /** The arguments that were refused. */
  fields: z.array(word).optional(),
  /** The call of this tool before it was refused. */
  retry: z.literal(true).optional(),
  /** On the first call of a tool that works, in each run of the server: how many it took. */
  first: z.int().min(1).optional(),
});
const NOTE = z.strictObject({
  version,
  tool: word.optional(),
  kind: z.enum(KINDS),
  note: z
    .string()
    .max(MAX_NOTE)
    // on one line and in reading order: it is printed in a terminal
    .transform((text) => text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()),
});
const LINE = z.union([CALL, NOTE]);
type Line = z.output<typeof LINE>;

/** The log's two files, the older first. */
const filesIn = (dir: string) =>
  ["mcp-friction.old.jsonl", "mcp-friction.jsonl"].map((name) => join(dir, name)) as [
    string,
    string,
  ];

/** Adds to a file, never through a link and without waiting on a pipe (neither flag is there on
    Windows). */
const ADD =
  constants.O_WRONLY |
  constants.O_APPEND |
  constants.O_CREAT |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

/** A refusal as `runTool` tells it: every argument at fault, as the agent wrote them. */
export interface ToldRefusal {
  code: string;
  fields: readonly string[];
}

/** The log of one running server. */
export class Friction {
  readonly #runs = new Map<string, { calls: number; worked: boolean; refused: boolean }>();
  #last: Promise<unknown> = Promise.resolve();

  /** `dir`: the user's profile. */
  constructor(
    private readonly dir: string,
    private readonly version: string,
  ) {}

  /** Runs one call of `tool` at once and notes how it went. One that ends in a question isn't done:
      the call with the answer is noted. */
  watch(
    tool: Tool,
    run: (onRefusal: (refusal: ToldRefusal) => void) => Promise<ToolAnswer>,
  ): Promise<ToolAnswer> {
    const of = this.#runs.get(tool.name) ?? { calls: 0, worked: false, refused: false };
    this.#runs.set(tool.name, of);
    const retry = of.refused;
    const start = performance.now();
    let refusal: ToldRefusal | undefined;
    const call = run((told) => {
      refusal = told;
    });
    const noted = call.then((answer) => {
      if (answer.asks) return;
      of.calls++;
      of.refused = refusal !== undefined;
      const fields = new Set(refusal?.fields.map((f) => knownField(f, tool)).filter(Boolean));
      const line: Line = {
        version: this.version,
        tool: tool.name,
        ms: Math.round(performance.now() - start),
        ...(refusal ? { refused: knownCode(refusal.code, tool) } : {}),
        ...(fields.size > 0 ? { fields: [...fields] } : {}),
        ...(retry ? { retry } : {}),
        ...(refusal || of.worked ? {} : { first: of.calls }),
      };
      of.worked ||= !refusal;
      return this.#write(line);
    });
    // the call goes on whatever becomes of its line
    this.#last = Promise.allSettled([this.#last, noted]);
    return call;
  }

  /** The tool an agent says it with. `names`: every other tool it can name. Not in the registry,
      which holds what every server offers. */
  tool(names: readonly string[]): Tool {
    return defineTool({
      name: "report_friction",
      owner: "kinetic",
      purpose: "Say what got in your way",
      resource: "Kinetic's tools",
      access: "reads",
      description: [
        "Tells the people who make Kinetic's tools what got in your way: a description that misled you, an answer that surprised you, something missing. This server runs in development mode, so they asked for it.",
        "- Call it when it happens, then go on with the user's task. It changes nothing in the project, and nobody answers.",
        "- The note is kept on this computer as you write it. Speak of the tool only: no names, text or values from the project, no paths, nothing about the user.",
      ].join("\n"),
      input: z.strictObject({
        tool: z
          .enum(names as [string, ...string[]])
          .optional()
          .describe("The tool it is about. Leave it out when there is none for what you need."),
        kind: z.enum(KINDS).describe("What it was."),
        note: z
          .string()
          .trim()
          .min(1)
          .max(MAX_NOTE)
          .describe(`What happened and what you expected, in at most ${MAX_NOTE} characters.`),
      }),
      output: z.strictObject({ kept: z.boolean() }),
      hints: { readOnly: true, destructive: false },
      example: {
        tool: "find",
        kind: "confusing",
        note: "I took to_frame for the first frame after the range; it is the last one in it.",
      },
      // no task: the evals run the server without development mode
      evals: [],
      run: async ({ tool, kind, note }) => {
        const line = { version: this.version, ...(tool ? { tool } : {}), kind, note };
        return { kept: await this.#write(line as Line) };
      },
    });
  }

  /** Once every line so far is written. */
  async settled(): Promise<void> {
    await this.#last;
  }

  #turn: Promise<unknown> = Promise.resolve();
  /** Adds a line, one after the other, and says whether it is there: a full disk stops no call. */
  #write(line: Line): Promise<boolean> {
    const add = async () => {
      // a line break before it too: the last line may have been cut off
      const text = `\n${JSON.stringify(LINE.parse(line))}\n`;
      const [old, file] = filesIn(this.dir);
      await mkdir(dirname(file), { recursive: true });
      const there = await lstat(file).catch(() => null);
      // asked first for Windows, which has no flag against a link
      if (there && !there.isFile()) throw new Error("not a plain file");
      // shortcut: two servers that fill it in the same moment lose the older half; a lock would
      // be needed for that
      if ((there?.size ?? 0) + Buffer.byteLength(text) > MAX_LOG / 2) await rename(file, old);
      const handle = await open(file, ADD, 0o600);
      try {
        if (!(await handle.stat()).isFile()) throw new Error("not a plain file");
        await handle.appendFile(text);
      } finally {
        await handle.close();
      }
    };
    const done = this.#turn.then(add).then(
      () => true,
      () => false,
    );
    this.#turn = done;
    return done;
  }
}

/** What is known of one tool in one version. */
export interface ToolFriction {
  /** null: notes about no tool. */
  tool: string | null;
  calls: number;
  refused: number;
  retries: number;
  /** The middle one of all calls; null without any. */
  median_ms: number | null;
  /** The middle one of all runs of the server in which a call worked. */
  median_calls_to_success: number | null;
  refusals: { code: string; count: number; fields: string[] }[];
  notes: { kind: string; note: string }[];
}
export interface FrictionReport {
  version: string;
  tools: ToolFriction[];
}

const median = (values: number[]): number | null =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? null;

/** Newest first; a release comes before its own previews (`~` sorts after `-`). */
const byVersion = ([a]: [string, unknown], [b]: [string, unknown]) => {
  const key = (v: string) => (v.includes("-") ? v : `${v}~`);
  return key(b).localeCompare(key(a), "en", { numeric: true });
};

/** The log in the profile `dir`, by version (the newest first) and tool (the most refused first).
    A line that isn't one of this file's is left out. Throws when the log can't be read. */
export async function frictionReport(dir: string): Promise<FrictionReport[]> {
  const versions = new Map<string, Line[]>();
  for (const file of filesIn(dir)) {
    const text = await readPlainFile(file, MAX_LOG).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return "";
      throw e;
    });
    for (const row of text.toString().split("\n")) {
      const line = LINE.safeParse(parsed(row)).data;
      if (line) versions.set(line.version, [...(versions.get(line.version) ?? []), line]);
    }
  }
  return [...versions].sort(byVersion).map(([version, lines]) => ({
    version,
    tools: [...new Set(lines.map((l) => l.tool))]
      .map((tool) =>
        toolFriction(
          tool ?? null,
          lines.filter((l) => l.tool === tool),
        ),
      )
      .sort(
        (a, b) =>
          Number(a.tool === null) - Number(b.tool === null) ||
          b.refused - a.refused ||
          ((a.tool ?? "") < (b.tool ?? "") ? -1 : 1),
      ),
  }));
}

function parsed(row: string): unknown {
  try {
    return JSON.parse(row) as unknown;
  } catch {
    return undefined;
  }
}

function toolFriction(tool: string | null, lines: readonly Line[]): ToolFriction {
  const notes = lines.flatMap((l) => ("note" in l ? [{ kind: l.kind, note: l.note }] : []));
  const calls = lines.flatMap((l) => ("ms" in l ? [l] : []));
  const refusals = new Map<string, { code: string; count: number; fields: string[] }>();
  for (const { refused: code, fields = [] } of calls) {
    if (code === undefined) continue;
    const of = refusals.get(code) ?? { code, count: 0, fields: [] };
    of.count++;
    of.fields = [...new Set([...of.fields, ...fields])];
    refusals.set(code, of);
  }
  return {
    tool,
    calls: calls.length,
    refused: calls.filter((c) => c.refused !== undefined).length,
    retries: calls.filter((c) => c.retry).length,
    median_ms: median(calls.map((c) => c.ms)),
    median_calls_to_success: median(calls.flatMap((c) => c.first ?? [])),
    refusals: [...refusals.values()].sort((a, b) => b.count - a.count),
    notes,
  };
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** The report as text, to copy. */
export function frictionText(report: readonly FrictionReport[]): string {
  if (report.length === 0)
    return "Nothing is recorded. Kinetic records where agents stumble only while its server runs as `kinetic mcp --dev`.";
  const lines = [
    "Where agents stumbled over Kinetic's tools. The text in quotes is the agents' own: read it before you share this.",
  ];
  for (const { version, tools } of report) {
    lines.push("", `Kinetic ${version}`);
    for (const t of tools) {
      const facts = [
        count(t.calls, "call"),
        `${t.refused} refused${t.calls > 0 ? ` (${Math.round((100 * t.refused) / t.calls)}%)` : ""}`,
        t.retries === 1 ? "1 retry" : `${t.retries} retries`,
        ...(t.median_calls_to_success === null
          ? // without: the line with its first success may have left a full log
            t.calls > 0 && t.refused === t.calls
            ? ["never worked"]
            : []
          : [`worked at call ${t.median_calls_to_success}`]),
        ...(t.median_ms === null ? [] : [`${t.median_ms} ms`]),
      ];
      lines.push(`  ${t.tool ?? "no tool"}${t.calls > 0 ? `: ${facts.join(", ")}` : ""}`);
      for (const r of t.refusals)
        lines.push(
          `    ${r.count} x ${r.code}${r.fields.length > 0 ? ` (${r.fields.join(", ")})` : ""}`,
        );
      for (const n of t.notes) lines.push(`    ${n.kind}: ${quoted(n.note)}`);
    }
  }
  return lines.join("\n");
}
