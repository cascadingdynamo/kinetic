/**
 * Every tool an agent can use (ADR 0017): the MCP server lists only what is here. A tool file
 * imports `defineTool` from `tool.ts`, never this file, which imports the tools.
 */

import { quoted } from "@kinetic/engine";

import type { Tool } from "./tool.js";
import { lintTool } from "./tool-lint.js";
import { check } from "./tools/check.js";
import { edit } from "./tools/edit.js";
import { exportTool } from "./tools/export.js";
import { find } from "./tools/find.js";
import { importTool } from "./tools/import.js";
import { learn } from "./tools/learn.js";
import { look } from "./tools/look.js";
import { listSettings, setSetting } from "./tools/settings.js";

const tools = new Map<string, Tool>();

/** A client may replace `.` with `_`, so names that differ only there are one name to it. */
const asClientsSee = (name: unknown) => String(name).replaceAll(".", "_");
const words = (text: unknown) => String(text).trim().toLowerCase();

/** Why `tool` can't be offered to agents, one reason per fault: its own, and those beside the
    other registered tools. */
export function toolProblems(tool: Tool): string[] {
  const out = lintTool(tool);
  for (const other of tools.values()) {
    if (other === tool) continue;
    if (asClientsSee(other.name) === asClientsSee(tool.name))
      out.push(
        `Tool ${quoted(tool.name)}: its name is the same as ${quoted(other.name)} to a client that replaces "." with "_": choose another name`,
      );
    if (
      words(other.purpose) === words(tool.purpose) &&
      words(other.resource) === words(tool.resource)
    )
      out.push(
        `Tool ${quoted(tool.name)}: ${quoted(other.name)} has the same purpose and resource: extend that tool, or say in purpose what only this one does`,
      );
  }
  return out;
}

/** Adds a tool, frozen as it was checked. Throws if it breaks a rule (`toolProblems`). */
export function registerTool(tool: Tool): void {
  const problems = toolProblems(tool);
  if (tools.has(tool.name)) problems.push(`Tool ${quoted(tool.name)} is already registered`);
  if (problems.length > 0) throw new Error(problems.join("; "));
  Object.freeze(tool.hints);
  Object.freeze(tool.evals);
  tools.set(tool.name, Object.freeze(tool));
}

/** Every tool, by name: the same order whatever registered first. */
export function listTools(): Tool[] {
  return [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Kinetic's own tools, here from the start. */
const BUILT_IN: readonly Tool[] = [
  find,
  learn,
  edit,
  check,
  look,
  exportTool,
  importTool,
  listSettings,
  setSetting,
];
for (const tool of BUILT_IN) registerTool(tool);
