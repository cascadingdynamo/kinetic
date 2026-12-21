/**
 * Scores one run of a task from what the AI app wrote (Claude Code's `stream-json`, one message per
 * line) and the project it left. No model judges anything here.
 */
import type { EvalTask, ToolCall } from "./load-task.js";

/** Two faults the saved results count apart: a check gives them as they are. */
export const MISSED = "it missed the fault that shows";
export const FALSE_ALARM = "it reports or corrects a fault that isn't there";

/** What a run says of itself at its start. */
export interface Init {
  model?: string;
  tools?: string[];
  mcp_servers?: { name: string; status: string }[];
  /** `path` is "builtin" for the parts of Claude Code itself that it lists here. */
  plugins?: { name: string; path?: string }[];
}

interface Result {
  subtype: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: unknown;
  modelUsage?: Record<
    string,
    Record<
      "inputTokens" | "outputTokens" | "cacheReadInputTokens" | "cacheCreationInputTokens",
      number
    >
  >;
}

export interface Transcript {
  init: Init | undefined;
  /** Whether the model has said or done something, which costs money. */
  began: boolean;
  calls: ToolCall[];
  /** Model turns: answers from the API. One can hold several calls, over several lines. */
  turns: number;
  result: Result | undefined;
}

interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string | { type: string; text?: string }[];
  is_error?: boolean;
}

/** Reads the lines so far. One that isn't a message is passed over: the app's own notices. */
export function readTranscript(lines: readonly string[]): Transcript {
  const out: Transcript = { init: undefined, began: false, calls: [], turns: 0, result: undefined };
  const open = new Map<string, ToolCall>();
  const answers = new Set<unknown>();
  for (const line of lines) {
    let message: { type?: string; subtype?: string; message?: { id?: string; content?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message?.type === "system" && message.subtype === "init") out.init = message as Init;
    if (message?.type === "result") out.result = message as Result;
    if (message?.type === "result" || message?.type === "assistant") out.began = true;
    // a line without an id (the stand-in's) is an answer of its own
    if (message?.type === "assistant") answers.add(message.message?.id ?? {});
    const content = message?.message?.content;
    for (const block of (Array.isArray(content) ? content : []) as Block[]) {
      if (block.type === "tool_use") {
        const tool = (block.name ?? "").replace(/^mcp__kinetic__/, "");
        const call: ToolCall = { tool, input: block.input ?? {}, answer: "", refused: false };
        out.calls.push(call);
        open.set(block.id ?? "", call);
      }
      const call = block.type === "tool_result" && open.get(block.tool_use_id ?? "");
      if (!call) continue;
      call.answer =
        typeof block.content === "string"
          ? block.content
          : (block.content ?? []).flatMap((c) => c.text ?? []).join("\n");
      call.refused = block.is_error === true;
    }
  }
  out.turns = answers.size;
  return out;
}

export interface Score {
  task: string;
  held_out?: true;
  passed: boolean;
  /** Why not; left out of a saved held-out score. */
  faults: string[];
  missed_visual_fault: boolean;
  false_alarm: boolean;
  calls: number;
  refusals: number;
  questions: number;
  /** The app's own count: tool calls + 1, however many answers the model gave. */
  turns: number;
  /** Answers the model gave. Missing in records made before it was counted. */
  model_turns?: number;
  /** `input` is the uncached input; `cache_write` is what was put in the cache. */
  tokens: { input: number; output: number; cache_read: number; cache_write: number };
  /** See `costOf`. */
  cost_usd: number | null;
  /** Every model the app used for it, helpers included. */
  models: string[];
  ended: string;
}

/** The app's own estimate, at list prices. Null for anything but an amount: a session that crashed
    gives zeros, though it did cost something. */
export function costOf({ result }: Transcript): number | null {
  const usd = result?.total_cost_usd;
  return typeof usd === "number" && Number.isFinite(usd) && usd > 0 ? usd : null;
}

/** `projectDir`: the agent's copy, as it left it. */
export async function scoreOf(
  name: string,
  task: EvalTask,
  transcript: Transcript,
  projectDir: string,
): Promise<Score> {
  const { calls, result } = transcript;
  const ended = result?.subtype ?? "no result";
  const answer = result?.result ?? "";
  const faults: string[] = [];
  if (ended !== "success" || result?.is_error) faults.push(`the run ended with: ${ended}`);
  try {
    faults.push(...(await task.check({ projectDir, answer, calls })));
  } catch (e) {
    faults.push(`the check failed: ${e instanceof Error ? e.message : e}`);
  }
  const usage = Object.values(result?.modelUsage ?? {});
  const sum = (key: keyof (typeof usage)[number]) =>
    usage.reduce((total, of) => total + (of[key] ?? 0), 0);
  return {
    task: name,
    ...(task.heldOut ? { held_out: true as const } : {}),
    passed: faults.length === 0,
    faults,
    missed_visual_fault: faults.includes(MISSED),
    false_alarm: faults.includes(FALSE_ALARM),
    calls: calls.length,
    refusals: calls.filter((c) => c.refused).length,
    // shortcut: an answer that ends with a question, as no tool to ask with is there; read the
    // transcripts if this number ever decides something
    questions: /\?\W*$/.test(answer) ? 1 : 0,
    turns: result?.num_turns ?? 0,
    model_turns: transcript.turns,
    tokens: {
      input: sum("inputTokens"),
      output: sum("outputTokens"),
      cache_read: sum("cacheReadInputTokens"),
      cache_write: sum("cacheCreationInputTokens"),
    },
    cost_usd: costOf(transcript),
    models: Object.keys(result?.modelUsage ?? {}),
    ended,
  };
}
