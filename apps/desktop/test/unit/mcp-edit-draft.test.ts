/** `edit` with the creator's choice of how a request runs (#401): a draft or a direct edit, under the
    same gate. Through the server's wrapper, over real files. Replay and storage: draft-view.test.ts. */
import {
  cpSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import {
  createOperationContext,
  exampleProject,
  isRefusal,
  type OperationCall,
  stageDraft,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { listDrafts, saveDraft } from "../../src/main/agent-drafts.js";
import { WORK_MODE_ID } from "../../src/main/agent-work-mode.js";
import { discardForCreator } from "../../src/main/draft-review.js";
import { ALLOW_ONCE, Approvals } from "../../src/main/mcp/approval.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { check } from "../../src/main/mcp/tools/check.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { find, findPage } from "../../src/main/mcp/tools/find.js";
import { learn } from "../../src/main/mcp/tools/learn.js";
import { look as lookTool } from "../../src/main/mcp/tools/look.js";
import { setSetting } from "../../src/main/mcp/tools/settings.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { type ComponentTable, tableAfterLoad } from "../../src/shared/component-table.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import { describeComponents } from "../../src/worker/describe-components.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let root: string;
let project: string;
/** The project.json each read drew or inspected. */
let drawn: { settings: { width: number } }[] = [];
/** What an edit knows of the components; null: none could be read. */
let table: ComponentTable | null = null;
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
  table = null;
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
  const renderer = async () => {
    if (!table) throw new Error("none here");
    return { ...(host as object), componentTable: () => table } as never;
  };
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
    expect(first.data).toMatchObject({ verify: { kind: "project" } });
    expect(first.data).not.toHaveProperty("applied");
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

describe("a draft edit beside the same edit made directly", () => {
  /** The same calls on two copies of the project: directly, and as a draft. */
  const both = async (calls: OperationCall[], more: object = {}) => {
    table = tableAfterLoad([], describeComponents(BUILTIN_COMPONENTS));
    const start = projectText();
    const run = async (mode: string) => {
      rmSync(join(project, ".kinetic"), { recursive: true, force: true });
      writeFileSync(join(project, "project.json"), start);
      server = serve();
      const read_id = await server.look();
      return server.call({ read_id, request_id: "r1", mode, calls, ...more });
    };
    const direct = await run("direct");
    const draft = await run("draft");
    expect(projectText()).toBe(start);
    return { direct, draft };
  };
  const call = (type: string, payload: object): OperationCall => ({ type, payload });
  const track = (clip: object) => ({ name: "Overlay", kind: "visual", clips: [clip] });
  const rect = { component: "Rect", from: 0, duration: 10, props: {} };

  it.each<[string, OperationCall[]]>([
    ["a nested clip without an id", [call("addTrack", { track: track(rect) })]],
    [
      "the second of three calls",
      [
        call("updateSettings", { width: 640 }),
        call("moveClip", { clip: "gone", from: 3 }),
        call("updateSettings", { height: 640 }),
      ],
    ],
    ["one wrong call", [call("moveClip", { clip: "gone", from: 3 })]],
    ["a frame rate that isn't one", [call("updateSettings", { fps: -1 })]],
  ])("refuses %s in the same words, and stores nothing", async (_, calls) => {
    for (const dry_run of [false, true]) {
      const { direct, draft } = await both(calls, { dry_run });
      expect(direct.isError, direct.text).toBe(true);
      expect(draft.text).toBe(direct.text);
      expect(await drafts()).toEqual([]);
    }
  });

  it.each<[string, OperationCall[]]>([
    [
      "a new track and a new asset",
      [
        call("addTrack", { track: { name: "Overlay", kind: "visual", clips: [] } }),
        call("addAsset", { asset: { id: "pic", type: "image", path: "pic.png" } }),
      ],
    ],
    ["a track's name", [call("setTrackMeta", { track: "main", name: "Front" })]],
    ["the video's size", [call("updateSettings", { width: 640 })]],
    ["a clip's name", [call("setClipMeta", { clip: "title", name: "Headline" })]],
    [
      "a prop that doesn't exist",
      [
        call("addClip", {
          track: "main",
          clip: { ...rect, id: "extra", from: 900, props: { zzz: 1 } },
        }),
      ],
    ],
    ["nothing", [call("setProp", { clip: "title", path: ["props", "text"], value: "Hello" })]],
  ])("answers for %s as a direct edit does", async (_, calls) => {
    // ids Kinetic makes differ from run to run
    const told = ({ data, text, isError }: Answer) => {
      expect(isError, text).toBeUndefined();
      const { saved: _, note: __, draft: ___, applied: ____, ...rest } = data;
      return JSON.parse(JSON.stringify(rest).replace(/"([a-z]+_)[\w-]{6,}"/g, '"$1"'));
    };
    for (const dry_run of [false, true]) {
      const { direct, draft } = await both(calls, { dry_run });
      expect(told(draft)).toEqual(told(direct));
      expect(draft.data.saved).toBe(false);
    }
  });

  it("stays in the budget, and says what it left out", async () => {
    // long ids fill the answer: the time grows faster than the number of calls
    const calls = Array.from({ length: 60 }, (_, i) =>
      call("addAsset", {
        asset: { id: `${i}-${"long-id-".repeat(20)}`, type: "image", path: `${i}.png` },
      }),
    );
    const read_id = await server.look();
    const draft = await server.call({ read_id, request_id: "r1", mode: "draft", calls });
    expect(draft.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    const { created, left_out } = draft.data as {
      created: object[];
      left_out: { created: number };
    };
    expect(created.length).toBeGreaterThan(20);
    expect(created.length + left_out.created).toBe(60);
  });
});

describe("whose fault it is", () => {
  const broken = {
    type: "addTrack",
    payload: {
      track: {
        name: "Top",
        kind: "visual",
        clips: [{ component: "Rect", from: 0, duration: 9, props: {} }],
      },
    },
  };

  it("a stored draft that isn't valid is named, not project.json", async () => {
    // as an older Kinetic stored it
    const first = await server.call(await editOf(640, { mode: "draft" }));
    const [saved] = await drafts();
    if (!saved || "problem" in saved) throw new Error("no draft");
    const base = exampleProject();
    const staged = stageDraft(base, [broken], createOperationContext());
    if ("problem" in staged) throw new Error(staged.problem);
    const draft = { base, steps: staged.steps, observed: [] };
    await saveDraft(project, saved, draft, first.data.draft as string);
    for (const answer of [
      await server.call({ request_id: "r1" }, undefined, find),
      await server.call({ request_id: "r1" }, undefined, check),
      await server.call({ request_id: "r1", frames: [0] }, undefined, lookTool),
    ]) {
      expect(code(answer)).toBe("draft.invalid");
      expect(answer.text).toMatch(/draft/);
      expect(answer.text).not.toMatch(/project\.json|discard/i);
    }
    // the project itself can still be read
    expect((await server.call({}, undefined, find)).isError).toBeUndefined();
  });

  it("a new edit a draft can't store is named, not the stored draft, which stays", async () => {
    let deep: unknown = 1;
    for (let i = 0; i < 993; i++) deep = [deep];
    const clip = { component: "Rect", from: 90, duration: 9, props: { deep } };
    const calls = [{ type: "addClip", payload: { track: "main", clip } }];
    const refused = async (more: object) => {
      const r = await server.call(await editOf(0, { mode: "draft", calls, ...more }));
      expect(code(r), r.text).toBe("draft.notStorable");
      expect(r.text).toMatch(/less deeply/);
      expect(r.text).not.toMatch(/discard/i);
    };
    for (const dry_run of [true, false]) await refused({ dry_run });
    expect(await drafts()).toEqual([]);
    await server.call(await editOf(640, { mode: "draft" }));
    const before = await drafts();
    const { read_id } = (await server.call({ request_id: "r1" }, undefined, find)).data;
    for (const dry_run of [true, false]) await refused({ read_id, dry_run });
    expect(await drafts()).toEqual(before);
    expect((await server.call({ request_id: "r1" }, undefined, find)).isError).toBeUndefined();
  });

  it.each<[string, (file: string) => void]>([
    ["isn't JSON", (file) => writeFileSync(file, "{")],
    ["is missing", (file) => rmSync(file)],
  ])("a project.json that %s is named, not the draft", async (_, spoil) => {
    await server.call(await editOf(640, { mode: "draft" }));
    spoil(join(project, "project.json"));
    const r = await server.call({ request_id: "r1" }, undefined, find);
    expect(code(r), r.text).toBe("draft.badProject");
    expect(r.text).toMatch(/project\.json/);
  });
});

describe("what a read of a draft tells", () => {
  const component = () => {
    const from = join(import.meta.dirname, "..", "fixtures", "ok", "components");
    cpSync(from, join(project, "components"), { recursive: true });
    return join(project, "components", "Badge.ts");
  };
  const read = async (tool: Tool, more: object = {}) => {
    const r = await server.call({ request_id: "r1", ...more }, undefined, tool);
    expect(r.isError, r.text).toBeUndefined();
    return r;
  };
  const resize = (width: number) =>
    applyProjectBatch(project, [{ type: "updateSettings", payload: { width } }]);

  it("that component code isn't in it", async () => {
    await server.call(await editOf(640, { mode: "draft" }));
    for (const r of [await read(find), await read(check), await read(lookTool, { frames: [0] })])
      expect(r.text).toMatch(/Component code isn't in a draft.*Discard doesn't take it back/);
  });

  it("that the project changed since the draft began", async () => {
    const said = /The project changed since this draft began/;
    await server.call(await editOf(640, { mode: "draft" }));
    const all = async () => [
      (await read(find)).text,
      (await read(check)).text,
      (await read(lookTool, { frames: [0] })).text,
    ];
    for (const text of await all()) expect(text).not.toMatch(said);
    await resize(800);
    for (const text of await all()) expect(text).toMatch(said);
  });

  it("that component code changed since the find it goes on from, in find and in edit", async () => {
    const file = component();
    const said = /Component code changed since that find/;
    await server.call(await editOf(640, { mode: "draft" }));
    const first = (await read(find)).data.read_id as string;
    const same = await read(find, { read_id: first });
    expect(same.text).not.toMatch(said);
    writeFileSync(file, readFileSync(file, "utf8").replace("0.5 + 0.5", "0.4 + 0.6"));
    expect((await read(find, { read_id: first })).text).toMatch(said);
    for (const value of [650, 660]) {
      const r = await server.call(await editOf(value, { read_id: first }));
      expect(r.data).toMatchObject({ warnings: [expect.stringMatching(said)] });
    }
  });

  it("which side is the draft, when look compares it with the project", async () => {
    const seen = await server.look();
    const name = { type: "setClipMeta", payload: { clip: "title", name: "Headline" } };
    await server.call({ read_id: seen, request_id: "r1", mode: "draft", calls: [name] });
    const { text } = await read(lookTool, { frames: [0], before: seen });
    expect(text).toMatch(/After is your request's draft/);
    expect(text).not.toMatch(/as it is now, with every change since/);
    const live = await server.call({ frames: [0], before: seen }, undefined, lookTool);
    expect(live.text).toMatch(/After as it is now, with every change since/);
    const inDraft = (await read(find)).data.read_id as string;
    // an earlier version of a draft isn't kept
    for (const more of [{ request_id: "r1" }, {}]) {
      const r = await server.call({ frames: [0], before: inDraft, ...more }, undefined, lookTool);
      expect(code(r)).toBe("read.draftView");
      expect(r.text).toMatch(/Argument: before/);
      expect(r.text).not.toMatch(/Give the request_id/);
      expect(r.text).toMatch(/find without request_id/);
    }
  });

  it("which size is the draft's, when look can't compare them", async () => {
    await server.call(await editOf(1000, { mode: "draft" }));
    await resize(800);
    const now = await server.look();
    const r = await server.call(
      { request_id: "r1", frames: [0], before: now },
      undefined,
      lookTool,
    );
    expect(code(r)).toBe("look.notAlike");
    expect(r.text).toMatch(
      /800 by \d+ .* in the project .* 1000 by \d+ .* in your request's draft/,
    );
  });
});

it("says in every place an agent learns of drafts that component code isn't in one", async () => {
  const live = /component[^.]*\. .*Discard|component[^.]*Discard/is;
  expect(edit.description).toMatch(live);
  const listed = await server.call({ query: "draft" }, undefined, learn);
  expect(listed.text).toContain("guide:limits");
  for (const topic of ["guide:limits", "guide:components"])
    expect((await server.call({ topic }, undefined, learn)).text).toMatch(/draft[\s\S]*Discard/i);
});
