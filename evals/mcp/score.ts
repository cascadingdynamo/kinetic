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
  plugins?: { name: string }[];
}

interface Result {
  subtype: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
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
  calls: ToolCall[];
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
  const out: Transcript = { init: undefined, calls: [], result: undefined };
  const open = new Map<string, ToolCall>();
  for (const line of lines) {
    let message: { type?: string; subtype?: string; message?: { content?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message?.type === "system" && message.subtype === "init") out.init = message as Init;
    if (message?.type === "result") out.result = message as Result;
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
  turns: number;
  tokens: { input: number; output: number; cache_read: number; cache_write: number };
  /** The app's own estimate at list prices; null when none came back. */
  cost_usd: number | null;
  /** Every model the app used for it, helpers included. */
  models: string[];
  ended: string;
}

/** `projectDir`: the agent's copy, as it left it. */
export async function scoreOf(
  name: string,
  task: EvalTask,
  { calls, result }: Transcript,
  projectDir: string,
): Promise<Score> {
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
    tokens: {
      input: sum("inputTokens"),
      output: sum("outputTokens"),
      cache_read: sum("cacheReadInputTokens"),
      cache_write: sum("cacheCreationInputTokens"),
    },
    // a session that crashed gives zeros, though it did cost something
    cost_usd: result?.total_cost_usd || null,
    models: Object.keys(result?.modelUsage ?? {}),
    ended,
  };
}
