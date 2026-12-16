/**
 * Test-only Electron main entry (dist/test-mcp-driver.cjs): the real `kinetic` command with tools of
 * its own in the registry, since `kinetic mcp` serves only what is registered. Never shipped.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createOperationContext } from "@kinetic/project";
import { BrowserWindow } from "electron";
import { z } from "zod";
import { registerTool } from "../../src/main/mcp/registry.js";
import { defineTool, type ToolContext } from "../../src/main/mcp/tool.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import "../../src/main/index.js";

const READS = { access: "reads", hints: { readOnly: true, destructive: false } } as const;
const WRITES = { readOnly: false, destructive: true };
const common = { owner: "kinetic", evals: ["none"], description: "For a test." };
const text = z.string().describe("Any text.");
const empty = z.strictObject({});

/** The only project, loaded. */
async function project(context: ToolContext) {
  const dir = await context.project();
  if (typeof dir !== "string") throw new Error(dir.message);
  return { dir, loaded: await loadProjectFolder(dir) };
}

registerTool(
  defineTool({
    ...common,
    ...READS,
    name: "echo",
    purpose: "Say it back",
    resource: "text",
    input: z.strictObject({ text }),
    output: z.strictObject({ text: z.string(), agent: z.string() }),
    example: { text: "hello" },
    run: async (input, { agent }) => ({ text: input.text, agent }),
  }),
);

registerTool(
  defineTool({
    ...common,
    ...READS,
    name: "draw",
    purpose: "Draw a frame and print a lot",
    resource: "a frame",
    input: z.strictObject({ at_frame: z.int().min(0).describe("Which frame.") }),
    output: z.strictObject({ clip_errors: z.int(), bytes: z.int() }),
    example: { at_frame: 0 },
    run: async ({ at_frame }, context) => {
      console.log("console.log from a tool");
      console.debug("console.debug from a tool");
      process.stdout.write("written to standard output by a tool\n");
      const { loaded } = await project(context);
      const r = await (await context.renderer()).renderFrame(loaded, at_frame);
      return { clip_errors: r.clipErrors.length, bytes: r.png.length };
    },
  }),
);

registerTool(
  defineTool({
    ...common,
    name: "edit",
    purpose: "Change the size",
    resource: "the project",
    access: "editing",
    hints: WRITES,
    input: z.strictObject({
      size: z.int().describe("The new size, in pixels."),
      read_id: z.string().optional().describe("What was seen; left out, the tool looks itself."),
    }),
    output: z.strictObject({ applied: z.int() }),
    example: { size: 100 },
    run: async ({ size, read_id }, context) => {
      const dir = await context.project();
      if (typeof dir !== "string") return dir;
      const reads = context.reads(dir);
      const read = await reads.snapshot(undefined, () => loadProjectFolder(dir));
      if ("code" in read) return read;
      const { loaded, chain } = read;
      if (chain === null || loaded.bytes === null) throw new Error("no project");
      const [readId] = read_id ? [read_id] : await reads.found(chain, loaded.bytes, [[]]);
      const renderer = await context.renderer();
      await renderer.inspect(loaded);
      const calls = [
        { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: size } },
      ];
      const operations = createOperationContext(renderer.componentTable(dir));
      const r = await context.can.editing?.(dir, calls, operations, { readId });
      if (!r) throw new Error("no power to edit");
      return r.ok ? { applied: r.result.applied } : r.refusal;
    },
  }),
);

registerTool(
  defineTool({
    ...common,
    name: "export",
    purpose: "Make a video",
    resource: "a video",
    access: "exporting",
    hints: WRITES,
    input: z.strictObject({ out_file: text }),
    output: empty,
    example: { out_file: "a.mp4" },
    run: async ({ out_file }, context) => {
      const { dir } = await project(context);
      const r = await context.can
        .exporting?.(dir, out_file, (done) => {
          if (done === 1) console.error("export under way");
        })
        .catch((e) => {
          console.error(`export ended: ${e.name}`);
          throw e;
        });
      if (!r) throw new Error("no power to export");
      return "code" in r ? r : {};
    },
  }),
);

registerTool(
  defineTool({
    ...common,
    ...READS,
    name: "end_late",
    purpose: "Finish something after it is stopped",
    resource: "a file",
    input: z.strictObject({ never: z.boolean().describe("Never finish at all.") }),
    output: empty,
    example: { never: false },
    run: async ({ never }, context) => {
      const { dir } = await project(context);
      console.error("call under way");
      await new Promise((resolve) => context.signal.addEventListener("abort", resolve));
      console.error("call stopped");
      if (never) await new Promise(() => {});
      // what a write under way does: it goes on for a while, then ends whole
      for (let step = 0; step < 200; step++) await writeFile(join(dir, "ended"), `step ${step}`);
      await writeFile(join(dir, "ended"), "whole");
      return {};
    },
  }),
);

registerTool(
  defineTool({
    ...common,
    ...READS,
    name: "windows",
    purpose: "Count them",
    resource: "this process's windows",
    input: empty,
    output: z.strictObject({ open: z.int() }),
    example: {},
    run: async () => ({ open: BrowserWindow.getAllWindows().length }),
  }),
);

registerTool(
  defineTool({
    ...common,
    ...READS,
    name: "boom",
    purpose: "Throw",
    resource: "nothing",
    input: empty,
    output: empty,
    example: {},
    run: async () => {
      throw new Error("boom in a tool");
    },
  }),
);
