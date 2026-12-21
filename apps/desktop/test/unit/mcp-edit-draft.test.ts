/** `edit` with the creator's choice of how a request runs (#401): a draft or a direct edit, under the
    same gate. Through the server's wrapper, over real files. Replay and storage: draft-view.test.ts. */
import { linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exampleProject, isRefusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { WORK_MODE_ID } from "../../src/main/agent-work-mode.js";
import { discardForCreator } from "../../src/main/draft-review.js";
import { ALLOW_ONCE, Approvals } from "../../src/main/mcp/approval.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { check } from "../../src/main/mcp/tools/check.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { find, findPage } from "../../src/main/mcp/tools/find.js";
import { look as lookTool } from "../../src/main/mcp/tools/look.js";
import { setSetting } from "../../src/main/mcp/tools/settings.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let root: string;
let project: string;
/** The project.json each read drew or inspected. */
let drawn: { settings: { width: number } }[] = [];
const host = {
  inspect: async (loaded: { json: unknown }) => {
    drawn.push(loaded.json as (typeof drawn)[number]);
    return { components: {}, problems: [] };
  },
  renderFrame: async (loaded: { json: unknown }) => {
    drawn.push(loaded.json as (typeof drawn)[number]);
    return { png: new Uint8Array([1]), problems: [], clipErrors: [], bounds: {} };
  },
  checkFrames: async () => {},
  strip: async () => new Uint8Array([1]),
  componentTable: async () => null,
} as never;
let server: ReturnType<typeof serve>;
beforeEach(() => {
  root = realTempDir("kinetic-mcp-draft-");
  project = join(root, "Moon Mail");
  mkdirSync(project);
  mkdirSync(join(root, "profile"));
  writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
  server = serve();
  drawn = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const store = (values: object) =>
  writeFileSync(join(root, "profile", "settings.json"), JSON.stringify({ version: 2, values }));
const projectText = () => readFileSync(join(project, "project.json"), "utf8");
const width = () => JSON.parse(projectText()).settings.width;
const drafts = () => listDrafts(project);

type Answer = ToolAnswer & { text: string; data: Record<string, unknown> };
function serve() {
  const userDataDir = join(root, "profile");
  // Kinetic has no setting kept in project.json yet
  const grain = defineSetting({
    id: "acme.video.grain",
    section: "video",
    scope: "project",
    kind: { type: "number", min: 0, max: 10, step: 1 },
    default: 0,
    title: "Grain",
    agent: "allowed",
    since: "0.0.0",
  });
  const profile = { userDataDir, settings: [...CORE_SETTINGS, grain] };
  const seen = new SeenProjects();
  const queue = new EditQueue();
  const approvals = new Approvals();
  const powers = powersOf([project], () => Promise.reject(new Error("none")), seen, profile);
  const renderer = () => Promise.reject(new Error("none here"));
  const view = (dir: string, request: string | undefined) =>
    powers.view("agent:Test", dir, request);
  const call = async (input: object, asked?: Answer, tool: Tool = edit): Promise<Answer> => {
    const turn = queue.enter();
    const reply = asked && {
      state: asked.asks?.state,
      answer: { action: "accept", content: { choice: ALLOW_ONCE } },
    };
    const answer = await runTool(tool, input, {
      project: (given) => resolveProject([project], given),
      isOutside: async () => false,
      reads: seen.hear(input, [project]),
      settings: settingsReader(profile),
      agent: "agent:Test",
      signal: new AbortController().signal,
      renderer: tool === edit ? renderer : async () => host,
      view,
      gate: async (categories) => agentAccess(categories, await storedUserSettings(userDataDir)),
      powers: (asking) => powers("agent:Test", asking, turn),
      report: (e) => {
        throw e;
      },
      form: { approvals, ...(reply ? { reply } : {}) },
    }).finally(() => turn.end());
    return {
      ...answer,
      text: answer.content.map((c) => ("text" in c ? c.text : "")).join("\n"),
      data: (answer.structuredContent ?? {}) as Record<string, unknown>,
    };
  };
  const look = async (given: object = {}) => {
    const context = {
      project: async () => project,
      reads: (dir: string) => seen.of(dir),
      renderer,
      view,
    };
    const r = await findPage({ response_format: "detailed", ...given }, context);
    if (isRefusal(r)) throw new Error(r.message);
    return r.answer.read_id as string;
  };
  return { call, look };
}

const code = (a: Answer) => /^Refused \((\S+)\)/.exec(a.text)?.[1];
const editOf = async (value: number, more: object = {}) => ({
  read_id: await server.look(),
  request_id: "r1",
  calls: [{ type: "updateSettings", payload: { width: value } }],
  ...more,
});

describe("a request's mode", () => {
  it("edits directly on a new installation", async () => {
    const r = await server.call(await editOf(640));
    expect(r.data).toMatchObject({ saved: true });
    expect(width()).toBe(640);
    expect(await drafts()).toEqual([]);
  });

  it("prepares a draft the agent asks for, and leaves the project alone", async () => {
    const before = projectText();
    const first = await server.call(await editOf(640, { mode: "draft" }));
    expect(first.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(first.data.note).toMatch(/Edit > Review Agent Drafts/);
    expect(first.data.verify).toBeUndefined();
    expect(projectText()).toBe(before);
    expect(await drafts()).toMatchObject([{ agent: "Test", revision: first.data.draft }]);
    // the request stays a draft without naming it again, with a read of its draft
    const next = await server.call(
      await editOf(700, { read_id: await server.look({ request_id: "r1" }) }),
    );
    expect(next.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(next.data.draft).not.toBe(first.data.draft);
    expect(projectText()).toBe(before);
    expect(await drafts()).toHaveLength(1);
  });

  it("follows the creator's Prepare Draft default, and an agent can't edit directly past it", async () => {
    store({ [WORK_MODE_ID]: "draft" });
    const before = projectText();
    const direct = await server.call(await editOf(640, { mode: "direct" }));
    expect(code(direct)).toBe("workMode.creatorOnly");
    expect(await drafts()).toEqual([]);
    const r = await server.call(await editOf(640));
    expect(r.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(projectText()).toBe(before);
    const { request_id: _, ...alone } = await editOf(650);
    expect(code(await server.call(alone))).toBe("arguments.missing");
    expect(projectText()).toBe(before);
  });

  it("keeps the mode its first edit had", async () => {
    await server.call(await editOf(640));
    expect(code(await server.call(await editOf(650, { mode: "draft" })))).toBe("workMode.bound");
    const other = await editOf(660, { request_id: "r2", mode: "draft" });
    expect((await server.call(other)).data).toMatchObject({ saved: false });
    const again = await editOf(670, { request_id: "r2", mode: "direct" });
    expect(code(await server.call(again))).toBe("workMode.bound");
    expect(width()).toBe(640);
  });

  it("stages nothing in a dry run", async () => {
    const r = await server.call(await editOf(640, { mode: "draft", dry_run: true }));
    expect(r.data).toMatchObject({ saved: false });
    expect(r.data.draft).toBeUndefined();
    expect(await drafts()).toEqual([]);
  });

  it("never falls back to a direct edit when the request's draft can't be read", async () => {
    await server.call(await editOf(640, { mode: "draft" }));
    const folder = join(project, ".kinetic", "drafts");
    const [name] = readdirSync(folder);
    writeFileSync(join(folder, name as string), "{");
    const before = projectText();
    expect(code(await server.call(await editOf(650)))).toBe("draft.unreadable");
    expect(code(await server.call({ request_id: "r1" }, undefined, find))).toBe("draft.unreadable");
    expect(projectText()).toBe(before);
  });

  it("finds the request's draft after the server starts again, and never edits directly for it", async () => {
    await server.call(await editOf(640, { mode: "draft" }));
    const before = projectText();
    server = serve();
    // the probe: a project read and no mode, under Edit Directly
    const probe = await server.call(await editOf(650));
    expect(probe.data.saved).not.toBe(true);
    expect(projectText()).toBe(before);
    const ownRead = { read_id: await server.look({ request_id: "r1" }) };
    expect(code(await server.call(await editOf(650, { ...ownRead, mode: "direct" })))).toBe(
      "workMode.bound",
    );
    const r = await server.call(await editOf(650, ownRead));
    expect(r.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(projectText()).toBe(before);
    expect(await drafts()).toHaveLength(1);
  });

  it("names a second hard link of project.json as the cause, until a save in Kinetic parts the two", async () => {
    await server.call(await editOf(640, { mode: "draft" }));
    const ownRead = { read_id: await server.look({ request_id: "r1" }) };
    store({ [WORK_MODE_ID]: "draft" });
    linkSync(join(project, "project.json"), join(root, "copy.json"));
    const before = projectText();
    for (const answer of [
      await server.call(await editOf(650, { request_id: "r2" })),
      await server.call(await editOf(650, ownRead)),
      await server.call({ request_id: "r1" }, undefined, find),
      await server.call({ request_id: "r1", frames: [0] }, undefined, lookTool),
      await server.call({ request_id: "r1" }, undefined, check),
    ]) {
      expect(code(answer)).toBe("draft.linked");
      expect(answer.text).toContain("hard link");
    }
    expect(projectText()).toBe(before);
    expect(await drafts()).toHaveLength(1);
    // the way out the refusal names
    const height = { type: "updateSettings", payload: { height: 700 } };
    expect(await applyProjectBatch(project, [height])).toHaveProperty("inverse");
    expect(readFileSync(join(root, "copy.json"), "utf8")).toBe(before);
    expect((await server.call({ request_id: "r1" }, undefined, find)).isError).toBeUndefined();
  });

  it("tells the agent once the user accepted or discarded the request's draft", async () => {
    const r = await server.call(await editOf(640, { mode: "draft" }));
    const [saved] = await drafts();
    if (!saved || "problem" in saved) throw new Error("no draft");
    await discardForCreator(project, saved, r.data.draft as string);
    const before = projectText();
    expect(code(await server.call(await editOf(650)))).toBe("draft.discarded");
    expect(code(await server.call({ request_id: "r1" }, undefined, find))).toBe("draft.discarded");
    expect(projectText()).toBe(before);
    expect((await server.call(await editOf(650, { request_id: "r2" }))).data).toMatchObject({
      saved: true,
    });
  });

  it("refuses when the saved default can't be used", async () => {
    store({ [WORK_MODE_ID]: "live" });
    const before = projectText();
    expect(code(await server.call(await editOf(640)))).toBe("workMode.unreadable");
    expect(projectText()).toBe(before);
  });
});

const START_WIDTH = (exampleProject() as { settings: { width: number } }).settings.width;

describe("reads in a request's draft", () => {
  const draftOf = async (value: number, request = "r1") =>
    server.call(await editOf(value, { request_id: request, mode: "draft" }));
  const read = (input: object, tool: Tool = find) => server.call(input, undefined, tool);

  it("find shows the draft with request_id, and the project without it", async () => {
    await draftOf(640);
    const inDraft = await read({ request_id: "r1" });
    expect(inDraft.data).toMatchObject({ project: { width: 640 } });
    expect(inDraft.data.note).toMatch(/draft/);
    expect(inDraft.data.read_id).toMatch(/^drd_/);
    const live = await read({});
    expect(live.data).toMatchObject({ project: { width: START_WIDTH } });
    expect(live.data.read_id).toMatch(/^rd_/);
  });

  it("a request without a draft reads the project", async () => {
    const r = await read({ request_id: "r9" });
    expect(r.data).toMatchObject({ project: { width: START_WIDTH } });
    expect(r.data.read_id).toMatch(/^rd_/);
  });

  it("check and look read the draft", async () => {
    await draftOf(640);
    expect((await read({ request_id: "r1" }, check)).isError).toBeUndefined();
    expect(drawn.map((d) => d.settings.width)).toEqual([640]);
    drawn = [];
    expect((await read({ request_id: "r1", frames: [0] }, lookTool)).isError).toBeUndefined();
    expect(drawn.map((d) => d.settings.width)).toEqual([640]);
    drawn = [];
    await read({ frames: [0] }, lookTool);
    expect(drawn.map((d) => d.settings.width)).toEqual([START_WIDTH]);
  });

  it("an edit of a draft with edits needs a read of that draft, as it is now", async () => {
    await draftOf(640);
    // a read of the project
    expect(code(await server.call(await editOf(700)))).toBe("read.draft");
    const seen = (await read({ request_id: "r1" })).data.read_id as string;
    const older = (await read({ request_id: "r1" })).data.read_id as string;
    expect((await server.call(await editOf(700, { read_id: seen }))).data).toMatchObject({
      saved: false,
    });
    // its own edit is seen: the read goes on
    expect((await server.call(await editOf(710, { read_id: seen }))).data).toMatchObject({
      saved: false,
    });
    expect(code(await server.call(await editOf(720, { read_id: older })))).toBe(
      "read.draftChanged",
    );
    await draftOf(500, "r2");
    const other = (await read({ request_id: "r2" })).data.read_id as string;
    expect(code(await server.call(await editOf(730, { read_id: other })))).toBe("read.otherDraft");
  });

  it("a read of a draft counts for nothing in the project", async () => {
    await draftOf(640);
    const inDraft = (await read({ request_id: "r1" })).data.read_id as string;
    const direct = await editOf(650, { request_id: "r5", read_id: inDraft });
    expect(code(await server.call(direct))).toBe("read.draftView");
    expect(code(await read({ read_id: inDraft }))).toBe("read.draftView");
    expect(width()).toBe(START_WIDTH);
  });

  it("a draft's read this server doesn't know is no read of a draft that has edits", async () => {
    await draftOf(640);
    const inDraft = (await read({ request_id: "r1" })).data.read_id as string;
    server = serve();
    const fresh = await editOf(650, { request_id: "r6", mode: "draft", read_id: inDraft });
    expect(code(await server.call(fresh))).toBe("read.draftView");
  });
});

describe("a setting kept in project.json", () => {
  const grain = async (more: object = {}) =>
    server.call(
      { setting_id: "acme.video.grain", value: 4, read_id: await server.look(), ...more },
      undefined,
      setSetting,
    );
  it("can't join a request's draft", async () => {
    await server.call(await editOf(640, { mode: "draft" }));
    expect(code(await grain({ request_id: "r1" }))).toBe("workMode.settingNotInDraft");
    expect(JSON.parse(projectText()).prefs).toBeUndefined();
    expect((await grain({ request_id: "r2" })).data).toMatchObject({ written: true });
  });
  it("is left to the user while they chose Prepare Draft", async () => {
    store({ [WORK_MODE_ID]: "draft" });
    expect(code(await grain({ request_id: "r3" }))).toBe("workMode.settingNotInDraft");
    expect(code(await grain())).toBe("workMode.settingNotInDraft");
    expect(JSON.parse(projectText()).prefs).toBeUndefined();
  });
});

describe("permissions in draft mode", () => {
  it("are the same: Blocked refuses a draft too", async () => {
    store({ "kinetic.agents.editing": "blocked" });
    const r = await server.call(await editOf(640, { mode: "draft" }));
    expect(code(r)).toBe("agentAccess.blocked");
    expect(await drafts()).toEqual([]);
  });

  it("Ask First asks about the draft, and its yes stages it without writing the project", async () => {
    store({ "kinetic.agents.editing": "ask" });
    const before = projectText();
    const input = await editOf(640, { mode: "draft" });
    const asked = await server.call(input);
    expect(asked.asks?.question.text).toMatch(/prepare a draft to change/);
    expect(await drafts()).toEqual([]);
    const r = await server.call(input, asked);
    expect(r.data).toMatchObject({ saved: false, draft: expect.any(String) });
    expect(projectText()).toBe(before);
  });

  it("a yes for a draft is no yes for a direct edit", async () => {
    store({ "kinetic.agents.editing": "ask" });
    const draft = await editOf(640, { mode: "draft" });
    const asked = await server.call(draft);
    const direct = await server.call({ ...draft, request_id: "r2", mode: "direct" }, asked);
    expect(direct.asks?.question.text).not.toMatch(/draft/);
    expect(width()).not.toBe(640);
  });
});
