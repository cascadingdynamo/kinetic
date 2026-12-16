/** The agent tool registry (ADR 0017): guards 1, 2, 4 and 6 of the MCP design, one bad tool each. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { loadEvalTask } from "../../../../evals/mcp/load-task.js";
import { listTools, registerTool, toolProblems } from "../../src/main/mcp/registry.js";
import { defineTool, type Tool } from "../../src/main/mcp/tool.js";

// taken before this file registers its own
const KINETICS_OWN = listTools();

const good = defineTool({
  name: "list_markers",
  owner: "kinetic",
  purpose: "List what is marked",
  resource: "markers",
  access: "reads",
  description: "Lists the project's markers, with the frame each is on.",
  input: z.strictObject({
    query: z.string().optional().describe("Text in the marker's name."),
    from_frame: z.int().min(0).optional().describe("Only markers from here on."),
  }),
  output: z.strictObject({
    items: z.array(z.strictObject({ id: z.string(), name: z.string(), at_frame: z.int() })),
  }),
  hints: { readOnly: true, destructive: false },
  example: { query: "beat" },
  evals: ["markers"],
  run: async ({ from_frame = 0 }) => ({ items: [{ id: "a", name: "Beat", at_frame: from_frame }] }),
});

const all = (change: Partial<Record<keyof Tool, unknown>>) =>
  toolProblems({ ...good, ...change } as Tool).join("\n");
/** Without the example's, which no longer fits when a test changes the input. */
const problems = (change: Partial<Record<keyof Tool, unknown>>) =>
  all(change)
    .replace(/^.*example is not an input.*\n?/m, "")
    .trimEnd();
const input = (shape: z.ZodRawShape) => problems({ input: z.strictObject(shape) });
const output = (shape: z.ZodRawShape) => problems({ output: z.strictObject(shape) });
const WRITES = { access: "editing", hints: { readOnly: false, destructive: true } };
const loose = { payload: z.looseObject({ id: z.string(), from: z.number() }) };
const calls = z.array(z.strictObject(loose)).describe("The calls.");

describe("every tool Kinetic registers", () => {
  it("keeps the rules, and its eval tasks load", async () => {
    for (const tool of KINETICS_OWN) {
      expect(toolProblems(tool)).toEqual([]);
      for (const name of tool.evals) await loadEvalTask(name);
    }
  });
});

describe("a tool that keeps the rules", () => {
  it("has no problems", () => {
    expect(toolProblems(good)).toEqual([]);
  });

  it("may change things, under a category or one worked out from the input", () => {
    expect(problems(WRITES)).toBe("");
    expect(problems({ ...WRITES, access: () => "editing" })).toBe("");
  });

  it("may belong to an extension, under its name", () => {
    expect(problems({ owner: "acme-tools", name: "acme-tools.list_markers" })).toBe("");
  });
});

describe("guard 1: coverage", () => {
  it.each(["purpose", "resource", "description"])("refuses a tool without a %s", (key) => {
    expect(problems({ [key]: " " })).toContain(`${key} is empty`);
    expect(problems({ [key]: undefined })).toContain(`${key} is empty`);
  });

  it("refuses a category Kinetic doesn't have, and names those it has", () => {
    expect(problems({ ...WRITES, access: "publishing" })).toMatch(
      /access "publishing".*reads, editing, exporting/,
    );
    expect(problems({ access: undefined })).toContain("access");
  });

  it("refuses an extension's access that can't be checked before it runs", () => {
    const mine = { owner: "acme", name: "acme.mark", ...WRITES, access: () => null };
    expect(problems(mine)).toContain("only Kinetic's own");
  });

  it("refuses a tool without an eval task", () => {
    expect(problems({ evals: [] })).toContain("no eval task");
    expect(problems({ evals: undefined })).toContain("no eval task");
  });
});

describe("guard 2: the input", () => {
  it("refuses a parameter without a description, at any depth", () => {
    expect(input({ query: z.string() })).toContain('input "query" has no description');
    const crop = z.strictObject({ shape: z.string() });
    expect(input({ crop: crop.describe("The box.") })).toContain('"crop.shape" has no description');
    expect(input({ crops: z.array(crop).describe("The boxes.") })).toContain('"crops[].shape"');
    const either = z.union([z.string(), crop]).describe("A name or a box.");
    expect(input({ crop: either })).toContain('"crop.shape" has no description');
    // zod writes a schema with an id of its own as a reference
    const shared = crop.meta({ id: "McpTestCrop", description: "The box." });
    expect(input({ crop: shared.optional() })).toContain('"crop.shape" has no description');
  });

  it("refuses a number without a unit", () => {
    expect(input({ size: z.number().describe("How big.") })).toContain('"size" has no unit');
    expect(input({ size: z.number().nullable().describe("How big.") })).toContain("no unit");
    expect(input({ sizes: z.array(z.number()).describe("How big.") })).toContain("no unit");
    expect(input({ start_seconds: z.number().describe("When.") })).toContain("no unit");
  });

  it("takes a unit in the name or the description, but frames only in the name", () => {
    expect(input({ x: z.number().describe("The left edge, in pixels of the frame.") })).toBe("");
    expect(input({ frames: z.array(z.int()).describe("Which to draw.") })).toBe("");
    expect(input({ fps: z.int().describe("The rate, in frames per second.") })).toBe("");
    expect(input({ start: z.int().describe("The first frame.") })).toContain('"start_frame"');
  });

  it.each(["id", "user", "from"])("refuses a bare %s, at any depth", (key) => {
    expect(input({ [key]: z.string().describe("Which.") })).toContain(`"${key}" says too little`);
    const clip = z.strictObject({ [key]: z.string().describe("Which.") }).describe("The clip.");
    expect(input({ clip })).toContain(`"clip.${key}" says too little`);
  });

  it("refuses a loose schema, input or output", () => {
    const text = z.string().describe("Text.");
    for (const schema of [z.object({ text }), z.looseObject({ text })]) {
      expect(problems({ input: schema })).toContain("input takes members it doesn't name");
      expect(problems({ output: schema })).toContain("output takes members it doesn't name");
      expect(input({ box: schema.describe("A box.") })).toContain('input "box" takes members');
    }
    const map = z.record(z.string(), z.string()).describe("Any.");
    expect(input({ map })).toContain('input "map" takes members');
  });

  it("refuses a schema that can't be published", () => {
    expect(input({ day: z.date().describe("The day.") })).toContain("can't be published");
    expect(problems({ input: z.union([z.strictObject({})]) })).toContain("must be an object");
    expect(problems({ input: undefined })).toContain("can't be published");
  });

  it("ends on a schema that holds itself", () => {
    const Node = z.strictObject({
      label: z.string(),
      get children() {
        return z.array(Node);
      },
    });
    expect(input({ tree: Node.describe("The tree.") })).toContain(
      '"tree.label" has no description',
    );
  });

  it("leaves the payload of edit's calls to the operations' own check", () => {
    const edit = { ...WRITES, name: "edit", input: z.strictObject({ calls }) };
    expect(problems(edit)).toBe("");
    expect(problems({ ...edit, name: "change" })).toContain('"calls[].payload');
    expect(
      problems({ ...edit, input: z.strictObject({ ...loose, calls }) }),
      "a payload elsewhere",
    ).toContain('"payload');
  });
});

describe("the example", () => {
  it("must be an input the tool takes, short enough for a refusal", () => {
    expect(all({ example: { quary: "beat" } })).toContain("example is not an input it takes");
    expect(all({ example: undefined })).toContain("example is not an input it takes");
    expect(all({ example: { query: "x".repeat(1500) } })).toContain("example is too long");
  });
});

describe("guard 4: names beside ids", () => {
  it("refuses an id in an output with no name beside it", () => {
    const id = z.string();
    expect(output({ id })).toContain('output "id" has no name beside it');
    expect(output({ clip_id: id, name: id })).toContain('"clip_name"');
    expect(output({ clip_ids: z.array(id) })).toContain('"clip_names"');
    expect(output({ clipId: id })).toContain('"clipName"');
    expect(output({ items: z.array(z.strictObject({ id })) })).toContain('"items[].id"');
    expect(output({ byTrack: z.record(id, z.strictObject({ id })) })).toContain('"byTrack.*.id"');
    expect(output({ id, name: id.optional() }), "a name that may be missing").toContain('"id"');
  });

  it("takes an id with its name, and leaves read ids, request ids and cursors alone", () => {
    const id = z.string();
    expect(output({ id, name: id, clip_id: id, clip_name: id })).toBe("");
    expect(output({ read_id: id, request_id: id, cursor: id, next_cursor: id })).toBe("");
    expect(output({ valid: z.boolean(), paid: z.boolean() })).toBe("");
  });
});

describe("guard 6: hints", () => {
  it("refuses a missing hint", () => {
    expect(problems({ hints: { readOnly: true } })).toContain("both hints");
    expect(problems({ hints: undefined })).toContain("both hints");
  });

  it("refuses hints that disagree with the category", () => {
    const reads = { readOnly: true, destructive: false };
    const writes = { readOnly: false, destructive: true };
    expect(problems({ hints: writes })).toContain("readOnly: true, destructive: false");
    expect(problems({ access: "editing", hints: reads })).toContain("readOnly: false");
    expect(problems({ access: () => null, hints: reads })).toContain("readOnly: false");
    expect(problems({ hints: { readOnly: true, destructive: true } })).toContain("hints");
  });
});

describe("names", () => {
  it("refuses an extension's tool without its owner", () => {
    expect(problems({ owner: "acme" })).toContain('"acme.<name>"');
    expect(problems({ owner: "acme", name: "other.mark" })).toContain('"acme.<name>"');
    expect(problems({ name: "acme.mark" }), "Kinetic's own are bare").toContain("bare name");
    expect(problems({ owner: "" })).toContain("owner");
    expect(problems({ owner: undefined })).toContain("owner");
  });

  it("refuses a name no client is sure to take", () => {
    for (const name of ["List Markers", "acme.", "", undefined])
      expect(problems({ name }), String(name)).toContain("name");
  });
});

describe("beside the registered tools", () => {
  const acme = { ...good, owner: "acme", name: "acme.mark_beat", purpose: "Mark a beat" } as Tool;
  beforeAll(() => {
    registerTool(good);
    registerTool(acme);
  });

  it("refuses the same purpose and resource as another", () => {
    const twin = { name: "show_markers", purpose: "list what is marked " };
    expect(problems(twin)).toContain('"list_markers" has the same purpose and resource');
    expect(problems({ ...twin, resource: "beats" })).toBe("");
  });

  it('refuses names that differ only by "." and "_"', () => {
    const clash = { name: "acme_mark_beat", purpose: "Something else" };
    expect(problems(clash)).toContain('the same as "acme.mark_beat"');
  });

  it("still passes a tool that is registered, and refuses to register one twice", () => {
    expect(toolProblems(good)).toEqual([]);
    expect(() => registerTool(good)).toThrow("already registered");
  });

  it("doesn't register a tool with a problem", () => {
    const bad = { ...good, name: "bad", purpose: "" };
    expect(() => registerTool(bad)).toThrow("purpose is empty");
    expect(listTools()).not.toContain(bad);
  });

  it("lists them by name, whatever registered first", () => {
    const first = { ...good, name: "a_first", purpose: "Registered last" };
    registerTool(first);
    const names = listTools().map((t) => t.name);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe("a_first");
  });
});

describe("guard 1: an eval task", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "kinetic-evals-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Writes a task (`members`: the object's source) and loads it. */
  const load = (name: string, members: string) => {
    writeFileSync(join(dir, `${name}.ts`), `export default {${members}};`);
    return loadEvalTask(name, dir);
  };
  const PROJECT = `project: "apps/desktop/test/fixtures/ok"`;
  const REQUEST = `request: "Which marker is first?"`;
  const CHECK = `check: ({ answer }: { answer: string }) => answer.includes("Beat") ? [] : ["no Beat"]`;

  it("loads, and a program can check a result", async () => {
    const task = await load("whole", [PROJECT, REQUEST, CHECK].join());
    expect(await task.check({ projectDir: dir, answer: "Beat" })).toEqual([]);
    expect(await task.check({ projectDir: dir, answer: "None" })).toEqual(["no Beat"]);
  });

  it("is refused when it isn't there or names no project, request or check", async () => {
    await expect(loadEvalTask("missing", dir)).rejects.toThrow("no such file");
    writeFileSync(join(dir, "empty.ts"), "export {};");
    await expect(loadEvalTask("empty", dir)).rejects.toThrow("no default export");
    await expect(
      load("lost", [`project: "apps/desktop/test/fixtures/none"`, REQUEST, CHECK].join()),
    ).rejects.toThrow("is not a project folder");
    await expect(load("silent", [PROJECT, CHECK].join())).rejects.toThrow("request is empty");
    await expect(load("blank", [PROJECT, `request: " "`, CHECK].join())).rejects.toThrow(
      "request is empty",
    );
    await expect(load("unchecked", [PROJECT, REQUEST].join())).rejects.toThrow("check is missing");
  });
});
