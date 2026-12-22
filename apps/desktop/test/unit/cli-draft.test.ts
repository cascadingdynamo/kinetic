/** `kinetic apply` and `inspect` in a request's draft (#401): the same view as the MCP server's
    reads and edits. The drafts themselves: draft-view.test.ts. */
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { listDrafts } from "../../src/main/agent-drafts.js";

const at = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => at.dir } }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: {
    start: async () => ({
      inspect: async () => ({ problems: [], components: {} }),
      componentTable: () => null,
      close: async () => {},
    }),
  },
  RenderBlockedError: class extends Error {},
  NothingToExportError: class extends Error {},
}));
const { runCli } = await import("../../src/main/cli.js");

const WIDTH = (exampleProject() as { settings: { width: number } }).settings.width;
let printed = "";
let project = "";
beforeEach(() => {
  at.dir = mkdtempSync(join(tmpdir(), "kinetic-cli-draft-"));
  project = join(at.dir, "project");
  mkdirSync(project);
  writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
  writeFileSync(
    join(at.dir, "batch.json"),
    JSON.stringify([{ type: "updateSettings", payload: { width: 640 } }]),
  );
  printed = "";
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as typeof process.stderr.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(at.dir, { recursive: true, force: true });
});

const diag = {
  log: () => {},
  reportCrash: async () => undefined,
  listReports: async () => [],
} as unknown as Diagnostics;
const run = async (...args: string[]) => {
  printed = "";
  const code = await runCli([...args, "--json"], diag);
  return { code, out: JSON.parse(printed) as Record<string, unknown> };
};
const apply = (...more: string[]) => run("apply", project, join(at.dir, "batch.json"), ...more);
const width = () => JSON.parse(readFileSync(join(project, "project.json"), "utf8")).settings.width;
const prepareDraft = () =>
  writeFileSync(
    join(at.dir, "settings.json"),
    JSON.stringify({ version: 2, values: { "kinetic.agents.workMode": "draft" } }),
  );

describe("apply in a draft", () => {
  it("stages the batch with --draft, and leaves the project alone", async () => {
    const r = await apply("--draft", "--request", "r1");
    expect(r.code).toBe(0);
    expect(r.out).toMatchObject({ ok: true, written: false, draft: expect.any(String) });
    expect(width()).toBe(WIDTH);
    expect(await listDrafts(project)).toMatchObject([{ agent: "kinetic apply" }]);
  });

  it("tells what the batch made and how to check it, and which call is refused", async () => {
    const batch = (calls: object[]) =>
      writeFileSync(join(at.dir, "batch.json"), JSON.stringify(calls));
    const width = { type: "updateSettings", payload: { width: 640 } };
    const track = {
      type: "addTrack",
      payload: { track: { name: "Top", kind: "visual", clips: [] } },
    };
    batch([width, track]);
    const r = await apply("--draft", "--request", "r1");
    expect(r.out).toMatchObject({
      written: false,
      staged: true,
      created: [{ id: expect.any(String) }],
      verify: { kind: "project" },
      warnings: [],
    });
    batch([width, { type: "moveClip", payload: { clip: "gone", from: 3 } }]);
    const refused = await apply("--draft", "--request", "r2");
    expect(refused.out.refused).toMatchObject({ index: 1, type: "moveClip", field: "clip" });
  });

  it("needs a request", async () => {
    expect((await apply("--draft")).code).toBe(2);
    prepareDraft();
    const r = await apply();
    expect(r.code).toBe(1);
    expect(r.out.refused).toMatchObject({ code: "workMode.noRequest", fix: expect.any(String) });
    expect(await listDrafts(project)).toEqual([]);
  });

  it("follows the creator's Prepare Draft default, and a request keeps its draft", async () => {
    prepareDraft();
    expect((await apply("--request", "r1")).out).toMatchObject({ written: false });
    writeFileSync(join(at.dir, "settings.json"), JSON.stringify({ version: 2, values: {} }));
    expect((await apply("--request", "r1")).out).toMatchObject({ written: false });
    expect(width()).toBe(WIDTH);
  });

  it("checks --base against the draft's own version", async () => {
    const first = await apply("--draft", "--request", "r1");
    const old = first.out.draft as string;
    writeFileSync(
      join(at.dir, "batch.json"),
      JSON.stringify([{ type: "updateSettings", payload: { width: 700 } }]),
    );
    const next = await apply("--request", "r1", "--base", old);
    expect(next.out).toMatchObject({ written: false, staged: true });
    const stale = await apply("--request", "r1", "--base", old);
    expect(stale.out.refused).toMatchObject({ code: "read.draftChanged" });
  });
});

it.skipIf(process.platform === "win32")(
  "says what to rename when project.json is a link through a name ending in .asar",
  async () => {
    await apply("--draft", "--request", "r1");
    mkdirSync(join(project, "x.asar"));
    renameSync(join(project, "project.json"), join(project, "x.asar/project.json"));
    symlinkSync("x.asar/project.json", join(project, "project.json"));
    for (const r of [
      await apply("--request", "r1"),
      await apply("--draft", "--request", "r2"),
      await run("inspect", project, "--request", "r1"),
    ]) {
      expect(r.code).toBe(1);
      expect(r.out.error).toContain('Rename "x.asar" without “.asar”.');
    }
  },
);

it("names a second hard link of project.json as the cause, and leaves the project alone", async () => {
  await apply("--draft", "--request", "r1");
  linkSync(join(project, "project.json"), join(at.dir, "copy.json"));
  prepareDraft();
  for (const r of [await apply("--request", "r1"), await apply("--request", "r2")]) {
    expect(r.code).toBe(1);
    expect(r.out.refused).toMatchObject({
      code: "draft.linked",
      message: expect.stringContaining("hard link"),
      fix: expect.stringContaining("in Kinetic"),
    });
  }
  const read = await run("inspect", project, "--request", "r1");
  expect(read.code).toBe(1);
  expect(read.out.error).toContain("hard link");
  expect(width()).toBe(WIDTH);
  expect(await listDrafts(project)).toHaveLength(1);
});

describe("inspect --request", () => {
  it("shows the request's draft with its version, and the project without", async () => {
    const staged = await apply("--draft", "--request", "r1");
    const inDraft = await run("inspect", project, "--request", "r1");
    expect(inDraft.out).toMatchObject({ settings: { width: 640 }, revision: staged.out.draft });
    expect((await run("inspect", project)).out).toMatchObject({ settings: { width: WIDTH } });
    expect((await run("inspect", project, "--request", "r2")).out).toMatchObject({
      settings: { width: WIDTH },
    });
  });

  it("says what the MCP reads of a draft say, and nothing without a draft", async () => {
    await apply("--draft", "--request", "r1");
    const code = /Component code isn't in a draft/;
    const changed = /The project changed since this draft began/;
    const note = async () => (await run("inspect", project, "--request", "r1")).out.note;
    expect(await note()).toMatch(code);
    expect(await note()).not.toMatch(changed);
    await apply();
    expect(await note()).toMatch(changed);
    printed = "";
    await runCli(["inspect", project, "--request", "r1"], diag);
    expect(printed).toMatch(code);
    expect(printed).toMatch(changed);
    expect((await run("inspect", project)).out).not.toHaveProperty("note");
  });

  it("names a missing project.json as the cause", async () => {
    await apply("--draft", "--request", "r1");
    rmSync(join(project, "project.json"));
    const r = await run("inspect", project, "--request", "r1");
    expect(r.code).toBe(1);
    expect(r.out.error).toMatch(/project\.json can't be read as a project/);
  });
});
