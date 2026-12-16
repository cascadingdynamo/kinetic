/**
 * What an agent tool declares (ADR 0017). The wrapper checks the input and asks the gate before
 * `run`, so a handler has no input or access check of its own.
 */
import type { Refusal } from "@kinetic/project";
import type { z } from "zod";
import type { AgentAccessCategory } from "../../shared/agent-access.js";

export interface ToolDeclaration<I extends z.ZodObject, O extends z.ZodObject> {
  /** Kinetic's own: bare (`find`). An extension's: `<owner>.<name>`. */
  name: string;
  /** `kinetic`, or the extension's id. */
  owner: string;
  /** What it is for, and what it works on: no two tools have both the same. */
  purpose: string;
  resource: string;
  /**
   * The category that must allow it, or that it only reads. A function only for `set_setting`,
   * where the setting decides: null means that no category covers this input and the code the
   * handler calls asks instead.
   */
  access: AgentAccessCategory | "reads" | ((input: z.output<I>) => AgentAccessCategory | null);
  /** What the agent reads to choose it. */
  description: string;
  /** Strict (`z.strictObject`), every member described. */
  input: I;
  output: O;
  /** MCP's hints to the client. Not the gate. */
  hints: { readOnly: boolean; destructive: boolean };
  /** Its eval tasks, by name (`evals/mcp/load-task.ts`). */
  evals: readonly string[];
  run(input: z.output<I>): Promise<z.output<O> | Refusal>;
}

export type Tool = ToolDeclaration<z.ZodObject, z.ZodObject>;

/** Types `run` and `access` by the tool's own schemas. The rules are checked by `registerTool`. */
export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  tool: ToolDeclaration<I, O>,
): Tool {
  return tool as unknown as Tool;
}
