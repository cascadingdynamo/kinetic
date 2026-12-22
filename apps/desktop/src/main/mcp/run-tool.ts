/**
 * Runs one tool for the MCP server: checks the input, asks the gate, runs the handler, checks its
 * answer. Nothing here throws: whatever goes wrong is a refusal whose whole text says the code, the
 * cause, the argument and what to do, in words that fit this server and not the command line.
 */
import {
  joined,
  named,
  oneLine,
  pathText,
  type Sentence,
  say,
  shortened,
  zodSays,
} from "@kinetic/engine";
import { isRefusal, type Refusal } from "@kinetic/project";
import type { z } from "zod";
import {
  type AccessAnswer,
  type AccessRefusal,
  AGENT_ACCESS_CATEGORIES,
  type AgentAccessCategory,
} from "../../shared/agent-access.js";
import { type Approvals, type Question, type Reply, refusedAnswer } from "./approval.js";
import { jsonLine, MAX_REFUSAL } from "./budgets.js";
import { quote } from "./quote.js";
import {
  type Action,
  type Asked,
  type Powers,
  SET_SETTING,
  type Tool,
  type ToolContext,
} from "./tool.js";

/** What the server gives each call. */
export interface CallContext extends Omit<ToolContext, "can" | "show"> {
  /** Asks the user's settings (`agentAccess`), read again for each call. */
  gate(categories: readonly AgentAccessCategory[]): Promise<AccessAnswer>;
  /** The powers of one call, which ask `allowed` again before they act. */
  powers(asked: Asked): Powers;
  /** Keeps an error inside Kinetic for the user's diagnostics: the agent isn't told its text. */
  report(error: unknown): void;
  /** Told of each refusal: its code and every argument at fault, as the agent wrote them. */
  onRefusal?(refusal: { code: string; fields: readonly string[] }): void;
  /** Set when the client can show a form: what asks, and what came back when this call is the
      answer to one. */
  form?: { approvals: Approvals; reply?: Reply } | undefined;
}

/** A tool's answer as MCP carries it. */
export interface ToolAnswer {
  content: (
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: "image/png" }
  )[];
  structuredContent?: Record<string, unknown>;
  isError?: true;
  /** No answer yet: the form to show, and the state to send back with its answer. */
  asks?: { question: Question; state: string };
  [key: string]: unknown;
}

const MAX_LISTED = 20;

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

const ASK_IN_SETTINGS =
  "Kinetic's tools don't change it unasked: ask the user to do it in Kinetic's Settings.";
const REPAIR = "Ask the user to start Kinetic, which repairs its own files. Then try again.";
const SEE_PROBLEMS =
  "Call check: it says what is wrong. Correct project.json, or ask the user. Then try again.";
const TRY_LATER = "Nothing was written. Try again in a moment.";
const DISK = "Tell the user: the project folder and its files must be writable. Then try again.";

/**
 * This server's own advice for every refusal it shares with the command line, whose `fix` names
 * commands and options an agent doesn't have here. A test holds it complete: every access,
 * settings and write code in the source is here.
 */
const FIXES: Readonly<Record<string, string>> = {
  "agentAccess.ask":
    "Ask the user: they do it themselves in Kinetic, or set it to Allowed in Settings > Agents. A yes in the chat is not enough.",
  "agentAccess.blocked": "Tell the user. Don't work around it.",
  "agentAccess.unreadable":
    "Try again in a moment. If it stays so, ask the user to open Kinetic and set it again in Settings > Agents.",
  "setting.unknown": "Use one of the ids listed, or call list_settings to see every one.",
  "setting.blocked":
    "Leave it alone: Kinetic's tools neither read nor change it. The user does, in Kinetic.",
  "setting.askFirst": ASK_IN_SETTINGS,
  "setting.badValue": "Give a value that fits what is accepted.",
  "setting.needsProject": "Ask the user which project: this setting is kept per project.",
  "setting.notAProject": "Ask the user: this server's project folder must hold project.json.",
  "setting.storedUnusable": "Tell the user: they change or reset it in Kinetic.",
  "setting.busy": "Nothing was written. Try again in a minute.",
  "setting.fileNotReady": "Ask the user to start Kinetic once. Then try again.",
  "setting.fileUnusable": REPAIR,
  "setting.prefsUnusable":
    "Ask the user to correct .kinetic/prefs.json in the project, or to move it aside to start from the defaults. Then try again.",
  "setting.projectUnusable": SEE_PROBLEMS,
  "setting.writeFailed": "Tell the user what the system reported. Then try again.",
  "import.diskFull": "Nothing was added. Ask the user to free some disk space. Then try again.",
  "import.disk": `Nothing was added. ${DISK}`,
  "import.folderOutside":
    "Nothing was added. Tell the user: Kinetic copies only into the project folder.",
  "import.project": SEE_PROBLEMS,
  "import.changed": "Nothing was added. Wait until the other program has finished, then try again.",
  "import.canceled": "Import again if the user still wants it.",
  "import.notFound": "Give the file's path in full. If you don't know it, ask the user.",
  "import.otherPlace": "Give the path the message names: Kinetic may ask the user about that one.",
  "import.unreadable":
    "Tell the user what the system reported: they must be able to open the file.",
  "project.write.noProject": "Ask the user: this server's project folder must hold project.json.",
  "project.write.unreadable": SEE_PROBLEMS,
  "project.write.hasErrors": SEE_PROBLEMS,
  "project.write.prefsNotObject": SEE_PROBLEMS,
  "project.write.upgradeFailed": SEE_PROBLEMS,
  "project.write.addsError": "Change the edit so that the project stays valid.",
  "project.write.readOnly": DISK,
  "project.write.readOnlyDisk": DISK,
  "project.write.backupFailed": DISK,
  "project.write.diskFull": "Ask the user to free some disk space. Then try again.",
  "project.write.busy":
    "Ask the user to close the program that holds project.json. Then try again.",
  "project.write.locked": TRY_LATER,
  "project.write.legacyLock":
    "Ask the user to quit every Kinetic, then to move .kinetic/write.lock in the project aside.",
  "project.write.gone": "Ask the user: the project folder must be there.",
  "project.write.ioFailed": "Tell the user what the system reported. Then try again.",
  "project.write.failed": "Tell the user what the system reported. Then try again.",
  "project.write.changedOutside":
    "Another program keeps changing project.json. Try again once it has stopped.",
  "project.write.undoImpossible": "Choose another change: this one couldn't be undone.",
  "project.write.refused": "Change the edit as the message says.",
  "project.write.trackLocked": "The user locked this track: ask them before anything else.",
  "project.write.relock": "The user locked this track: ask them before anything else.",
  "project.readOnly.newer":
    "Ask the user to update Kinetic: this project was made with a newer one.",
};

/** The server's advice for the shared refusal `code`, as it fits `tool`; none for a code of the
    tool's own or of an operation. */
export function fixFor(code: string, tool: Pick<Tool, "input">): string | undefined {
  if (code === "setting.needsProject" && Object.hasOwn(tool.input.shape, "project"))
    return "Give `project`: the folder of one of this server's projects.";
  return Object.hasOwn(FIXES, code) ? FIXES[code] : undefined;
}

/** Advice for a person at a command line. */
const COMMAND_LINE = /\bkinetic [a-z]|(^|[\s`])--[a-z]/;
const ANY_FIX = "Correct what the message names, then try again.";

/** What the shared code calls an argument, as the tools name it. */
const fieldIn = (tool: Tool, { code, field }: Refusal): string | undefined => {
  const name = code.startsWith("setting.") && field === "id" ? "setting_id" : field;
  return name !== undefined && Object.hasOwn(tool.input.shape, name.split(".")[0] as string)
    ? name
    : undefined;
};

/** A tool's refusal. `wrong`: what is wrong in the project, which may hold its own words, so it is
    given as data under Kinetic's sentence, never in it. `reasons`: Kinetic's own sentences, one for
    each thing refused. They are shown as they are: as JSON, a Windows path the agent is to give next
    would have each backslash twice, which makes a network path another one. */
type ToolRefusal = Refusal & {
  fix?: Sentence;
  wrong?: readonly Sentence[];
  reasons?: readonly Sentence[];
};

/** A refusal as its whole text. The lists come last and fill what is left of the limit. */
export function refusalText(tool: Tool, refusal: ToolRefusal): string {
  const { code } = refusal;
  // without a stack, should one have got in
  const message = refusal.message.replace(/\n\s+at [\s\S]*/, "");
  const own = refusal.fix !== undefined && !COMMAND_LINE.test(refusal.fix) ? refusal.fix : ANY_FIX;
  const field = fieldIn(tool, refusal);
  // each on one line: text a builder let in unquoted can't start a line of Kinetic's
  let text = [
    `Refused (${oneLine(cut(code, 100))}): ${oneLine(cut(message, 2000))}`,
    ...(field === undefined ? [] : [`Argument: ${oneLine(cut(field, 200))}`]),
    `Fix: ${oneLine(cut(fixFor(code, tool) ?? own, 700))}`,
    ...(code.startsWith("arguments.") ? [`Example: ${jsonLine(tool.example)}`] : []),
  ].join("\n");
  const list = <T>(
    title: string,
    values: readonly T[],
    max = 500,
    line: (v: T) => string = jsonLine,
  ) => {
    const more = (n: number) => `\n- and ${n} more`;
    const lines = values.slice(0, MAX_LISTED).map((v) => `\n- ${cut(line(v), max)}`);
    let added = `\n${title}:`;
    let n = 0;
    const room = MAX_REFUSAL - text.length - more(values.length).length - 1;
    if (added.length > room) return;
    while (n < lines.length && added.length + (lines[n] as string).length <= room)
      added += lines[n++];
    text += n < values.length ? added + more(values.length - n) : added;
  };
  const { accepted, conflicts, wrong, reasons } = refusal;
  if (wrong !== undefined) list("What is wrong", wrong, MAX_REFUSAL);
  // whole: one can hold the path to give next
  if (reasons !== undefined) list("What is wrong", reasons, MAX_REFUSAL, oneLine);
  if (conflicts?.length)
    list(
      code === "read.refresh" ? "Not shown to you as it is now" : "Changed since you read it",
      conflicts,
    );
  if (accepted !== undefined) list("Accepted", Array.isArray(accepted) ? accepted : [accepted]);
  return text;
}

const quoted = (name: string) => quote(name, 100);

/** The value at `path` in what the agent sent. */
const valueAt = (raw: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>(
    (v, key) => (v as Record<PropertyKey, unknown> | null | undefined)?.[key],
    raw,
  );

const TYPES: Readonly<Record<string, Sentence>> = {
  string: say`text`,
  int: say`a whole number`,
  number: say`a number`,
  boolean: say`true or false`,
  array: say`a list`,
  object: say`an object`,
  record: say`an object`,
};
const typeOf = (value: unknown) =>
  value === null
    ? say`null`
    : typeof value === "number" && !Number.isInteger(value)
      ? say`${value}`
      : (TYPES[Array.isArray(value) ? "array" : typeof value] ?? say`${typeof value}`);

/** What the value should have been, in words: "a whole number", "\"start\"". */
function wanted(issue: z.core.$ZodIssue): Sentence {
  if (issue.code === "invalid_type") return TYPES[issue.expected] ?? say`${quoted(issue.expected)}`;
  if (issue.code === "invalid_value")
    return joined(
      issue.values
        .slice(0, MAX_LISTED)
        .map((v) => (typeof v === "string" ? quoted(v) : named(String(v)))),
      ", ",
    );
  return zodSays(issue);
}

/** The same for each way a union could have been met. */
function ways(errors: readonly z.core.$ZodIssue[][]): Sentence {
  const all = errors.flatMap(([issue]) => {
    if (!issue) return [];
    const at = pathText(issue.path);
    return [at ? say`an object in which ${quoted(at)} is ${wanted(issue)}` : wanted(issue)];
  });
  const last = all.pop() ?? say``;
  return all.length > 0 ? say`${joined(all, ", ")}, or ${last}` : last;
}

/** Why the input isn't one the tool takes: every fault in the message, the first one's code. */
function argumentRefusal(tool: Tool, raw: unknown, error: z.ZodError): Refusal {
  const faults = error.issues.map((issue): Refusal => {
    const at = pathText(issue.path);
    if (issue.code === "unrecognized_keys") {
      const key = issue.keys[0] as string;
      return {
        code: "arguments.unknown",
        message: say`There is no argument ${joined(issue.keys.slice(0, MAX_LISTED).map(quoted), ", ")}${at ? say` in ${quoted(at)}` : ""}.`,
        field: at ? `${at}.${key}` : key,
        ...(at ? {} : { accepted: Object.keys(tool.input.shape) }),
      };
    }
    const value = valueAt(raw, issue.path);
    const field = at === "" ? {} : { field: at };
    if (value === undefined)
      return { code: "arguments.missing", message: say`${quoted(at)} is missing.`, ...field };
    if (issue.code === "invalid_type") {
      const message = say`${at ? quoted(at) : "The input"} must be ${wanted(issue)}, not ${typeOf(value)}.`;
      return { code: "arguments.wrongType", message, ...field };
    }
    const union = issue.code === "invalid_union" && issue.errors.length > 0;
    return {
      code: "arguments.badValue",
      message: union
        ? say`${quoted(at)} must be one of these: ${ways(issue.errors)}.`
        : say`${quoted(at)}: ${zodSays(issue)}.`,
      ...field,
      ...(issue.code === "invalid_value" ? { accepted: issue.values } : {}),
    };
  });
  const [first] = faults as [Refusal, ...Refusal[]];
  const shown = faults.slice(0, MAX_LISTED).map((f) => shortened(f.message, 300));
  const more = faults.length - shown.length;
  return {
    ...first,
    message: say`${joined(shown, " ")}${more > 0 ? say` And ${more} more.` : ""}`,
  };
}

const STOPPED: Refusal = { code: "call.stopped", message: say`The call was stopped.` };
/** What a power gets while a question waits. The agent never does: the form goes out instead. */
const WAITING: Refusal = { code: "approval.waiting", message: say`Kinetic has to ask first.` };
/** An action that is never asked about, for a client that could show the question. */
const DRY_RUN: AccessRefusal = {
  code: "approval.dryRun",
  message: say`Under Ask First there is no dry run. Nothing was changed.`,
  fix: say`Leave out \`dry_run\`: Kinetic then asks the user.`,
};
const ARGUMENT_FIX = say`Correct the arguments and call again. The example shows a call that works.`;

/** The category the gate must allow; null for a tool that only reads, and where `set_setting` says
    that none covers its input. Throws for anything else, so it is never taken for "no gate
    needed": another tool's function, or one that gives undefined, a promise or "reads". */
function categoryOf(tool: Tool, input: never): Exclude<AgentAccessCategory, "outsideFiles"> | null {
  const { access } = tool;
  if (access === "reads") return null;
  if (typeof access === "function" && tool.name !== SET_SETTING)
    throw new Error(`${tool.name}: only ${SET_SETTING} may work its access out from the input`);
  const category = typeof access === "function" ? access(input) : access;
  if (category === null && typeof access === "function") return null;
  if (
    category !== null &&
    category !== "outsideFiles" &&
    AGENT_ACCESS_CATEGORIES.includes(category)
  )
    return category;
  throw new Error(`${tool.name}: access gave ${JSON.stringify(category)}, which is no category`);
}

export async function runTool(
  tool: Tool,
  rawInput: unknown,
  context: CallContext,
): Promise<ToolAnswer> {
  const { gate, powers, report, onRefusal, form, ...rest } = context;
  const refused = (
    refusal: ToolRefusal,
    fields: readonly string[] = [fieldIn(tool, refusal) ?? []].flat(),
  ): ToolAnswer => {
    onRefusal?.({ code: refusal.code, fields });
    return { content: [{ type: "text", text: refusalText(tool, refusal) }], isError: true };
  };
  let started = false;
  const changed = () =>
    started && !tool.hints.readOnly
      ? say`Something may have been changed: read the project again before you go on.`
      : say`Nothing was changed.`;
  const stopped = () => refused({ ...STOPPED, fix: changed() });
  // its powers end with the call, whoever still holds them
  const end = new AbortController();
  const signal = AbortSignal.any([context.signal, end.signal]);
  try {
    const raw = rawInput ?? {};
    const input = tool.input.safeParse(raw);
    if (!input.success)
      return refused(
        { ...argumentRefusal(tool, raw, input.error), fix: ARGUMENT_FIX },
        input.error.issues.map((issue) => pathText(issue.path)),
      );
    const category = categoryOf(tool, input.data as Parameters<typeof categoryOf>[1]);
    let can = {};
    let asks: ToolAnswer["asks"];
    const call = [tool.name, rest.agent, input.data];
    const { approvals, reply } = form ?? {};
    const yes = reply && approvals?.read(reply.state, call);
    const no = reply && refusedAnswer(reply.answer);
    if (no?.code === "approval.declined") yes?.end();
    const put = (by: Approvals, { wants, exact }: { wants: string; exact: unknown }) => {
      const text = `${quote(rest.agent.slice("agent:".length))} wants to ${wants}.`;
      asks ??= by.ask(text, call, exact);
    };
    if (category !== null) {
      const { also } = tool;
      const second = also
        ? await also.when(input.data as Parameters<typeof also.when>[0], rest)
        : false;
      // a guess could leave out what the user must allow
      if (typeof second !== "boolean") throw new Error(`${tool.name}: also.when gave no yes or no`);
      let categories = also && second ? [category, also.category] : [category];
      let without: AccessRefusal | undefined;
      if (also?.partly && second) {
        const alone = await gate([also.category]);
        if (alone.access === "blocked" || (alone.access === "ask" && !form)) {
          without = alone.refusal;
          categories = [category];
        }
      }
      const setting = async () => {
        const answer = await gate(categories);
        // last: it may have ended while the settings were read
        return signal.aborted ? ({ access: "blocked", refusal: STOPPED } as const) : answer;
      };
      let approved: Action | undefined;
      let acted: Action | undefined;
      const decide = async (action: Action) => {
        let now = await setting();
        if (now.access === "ask" && action !== approved) {
          // an answer would run the whole call again, and with it what it did. Under the write lock
          // the call has always been allowed once, so it ends here: nothing is worked out or asked
          if (acted || !approvals) return now.refusal;
          if (!action.ask) return DRY_RUN;
          const what = await action.ask();
          if (isRefusal(what)) return what;
          now = await setting();
          // nothing waits from here on: two copies of one yes can't both use it
          if (now.access === "ask") {
            if (acted) return now.refusal;
            if (!asks && yes?.use(what.exact)) approved = action;
            else put(approvals, what);
          }
        }
        if (now.access === "blocked") return now.refusal;
        // the call runs again with the answer: it does nothing before
        if (asks) return WAITING;
        acted ??= action;
        return null;
      };
      const allowed = async (action: Action) => {
        const no = await decide(action);
        if (!no || !acted || acted === action) return no;
        const before = "Kinetic had already let an earlier action of this call through";
        return { ...no, message: say`${no.message} ${before}: check what it did.` };
      };
      const first = await setting();
      if (first.access === "blocked" || (first.access === "ask" && !form))
        return first.refusal === STOPPED ? stopped() : refused(first.refusal);
      if (no) return refused(no);
      // only what was allowed or can be asked about is ever in the handler's hands
      const asked = { categories, allowed, signal, ...(without ? { without } : {}) };
      const power = tool.power ?? category;
      can = { [power]: powers(asked)[power] };
    } else if (tool.name === SET_SETTING) {
      if (no) return refused(no);
      const question = (what: { wants: string; exact: unknown }) => {
        if (!approvals) return null;
        put(approvals, what);
        return WAITING;
      };
      // its setting decides, and what makes the write asks it: no category is let through here
      const allowed = async () => STOPPED;
      const setting = { approval: yes ?? null, question };
      can = { setting: powers({ categories: [], allowed, signal, setting }).setting };
    }
    signal.throwIfAborted();
    started = true;
    const pictures: ToolAnswer["content"] = [];
    const result = await tool.run(input.data as Parameters<typeof tool.run>[0], {
      ...rest,
      signal,
      can: Object.freeze(can),
      show: (png) => {
        if (!tool.picture) throw new Error(`${tool.name}: shows a picture but doesn't declare it`);
        const data = Buffer.from(png).toString("base64");
        pictures.push({ type: "image", data, mimeType: "image/png" });
      },
    });
    if (asks && !signal.aborted) return { content: [], asks };
    if (isRefusal(result)) return result.code === STOPPED.code ? stopped() : refused(result);
    const output = tool.output.safeParse(result);
    if (!output.success) throw output.error;
    return {
      content: [...pictures, { type: "text", text: jsonLine(output.data) }],
      ...(tool.picture ? {} : { structuredContent: output.data }),
    };
  } catch (error) {
    if (context.signal.aborted) return stopped();
    report(error);
    return refused({
      code: "tool.failed",
      message: say`An error inside Kinetic stopped ${quoted(tool.name)}; its details are in Kinetic's diagnostics.`,
      fix: say`${changed()} If the same call fails again, tell the user.`,
    } satisfies AccessRefusal);
  } finally {
    end.abort();
  }
}
