/**
 * `list_settings` and `set_setting` as an agent calls them, through the server's wrapper and over
 * real files. The rules of levels, approvals and files: agent-settings.test.ts. Over a real process:
 * integration/mcp-approval.test.ts.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exampleProject, isRefusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { readAgentNotes } from "../../src/main/agent-write.js";
import { runSettings } from "../../src/main/cli-settings.js";
import { ALLOW_ONCE, Approvals, DONT_ALLOW } from "../../src/main/mcp/approval.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import type { Tool } from "../../src/main/mcp/tool.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { findPage } from "../../src/main/mcp/tools/find.js";
import { listSettings, setSetting } from "../../src/main/mcp/tools/settings.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { AGENT_ACCESS_SETTINGS, agentAccess } from "../../src/shared/agent-access.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import type { AgentAccess, AnySettingDef, Scope } from "../../src/shared/settings/types.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const TIME = "kinetic.editing.timeFormat";
const KEPT = "kinetic.project.snapshotsKept";
const RANGE = "kinetic.preview.playRange";
const EDITOR = "kinetic.editing.editorCommand";
const made = (id: string, scope: Scope, agent: AgentAccess, title = `Title of ${id}`) =>
  defineSetting({
    id,
    section: "video",
    scope,
    kind: { type: "number", min: 0, max: 10, step: 1 },
    default: 3,
    title,
    agent,
    since: "0.0.0",
  }) as AnySettingDef;
/** No real setting is kept in project.json yet. */
const GRAIN = made("acme.video.grain", "project", "allowed", "Grain");
const LOOK = made("acme.video.look", "project", "ask", "Look");

let root: string;
let project: string;
let settings: AnySettingDef[];
let server: ReturnType<typeof serve>;
beforeEach(() => {
  root = realTempDir("kinetic-mcp-settings-");
  project = join(root, "Moon Mail");
  mkdirSync(project);
  mkdirSync(join(root, "profile"));
  writeFileSync(join(project, "project.json"), JSON.stringify(exampleProject()));
  settings = [...CORE_SETTINGS, GRAIN, LOOK];
  server = serve([project]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const userFile = () => join(root, "profile", "settings.json");
const store = (values: object) => writeFileSync(userFile(), JSON.stringify({ version: 2, values }));
const stored = (path = userFile()) => JSON.parse(readFileSync(path, "utf8"));
const prefs = () => stored(join(project, "project.json")).prefs;

type Answer = ToolAnswer & { text: string; data: Record<string, unknown> };
/** One server, as far as a call goes through it (server.ts). */
function serve(projects: string[]) {
  const userDataDir = join(root, "profile");
  const profile = { userDataDir, settings };
  const seen = new SeenProjects(projects.length > 1);
  const queue = new EditQueue();
  const approvals = new Approvals();
  const powers = powersOf(projects, () => Promise.reject(new Error("none")), seen, profile);
  const renderer = () => Promise.reject(new Error("none here"));
  const call = async (
    tool: Tool,
    input: object,
    {
      form = true,
      asked,
      choice = ALLOW_ONCE,
    }: { form?: boolean; asked?: Answer; choice?: string } = {},
  ): Promise<Answer> => {
    const turn = tool === edit || tool === setSetting ? queue.enter() : undefined;
    const reply = asked && {
      state: asked.asks?.state,
      answer: { action: "accept", content: { choice } },
    };
    const answer = await runTool(tool, input, {
      project: (given) => resolveProject(projects, given),
      reads: seen.hear(input, projects),
      settings: settingsReader(profile),
      agent: "agent:Test",
      signal: new AbortController().signal,
      renderer,
      gate: async (category) => agentAccess(category, await storedUserSettings(userDataDir)),
      powers: (asking) => powers("agent:Test", asking, turn),
      report: (e) => {
        throw e;
      },
      ...(form ? { form: { approvals, ...(reply ? { reply } : {}) } } : {}),
    }).finally(() => turn?.end());
    const data = answer.structuredContent ?? {};
    return { ...answer, text: answer.content.map((c) => c.text).join("\n"), data };
  };
  /** A look at all of the project, or what `input` asks for. */
  const look = async (input: object = { response_format: "detailed" }) => {
    const reads = (dir: string) => seen.of(dir);
    const context = { project: async () => project, reads, renderer };
    const r = await findPage(input, context);
    if (isRefusal(r)) throw new Error(r.message);
    return r.answer.read_id as string;
  };
  return { call, look, approvals };
}
const list = (input: object = {}, o = {}) => server.call(listSettings, input, o);
const set = (input: object, o = {}) => server.call(setSetting, input, o);
const entries = (a: Answer) => a.data.settings as Record<string, unknown>[];
const code = (a: Answer) => /^Refused \((\S+)\)/.exec(a.text)?.[1];
/** The read id once the find that a refusal names was made. */
const lookAgain = (a: Answer) =>
  server.look(JSON.parse(/Call find with (\{.*?\})/.exec(a.text)?.[1] ?? "{}"));
const question = (a: Answer) => a.asks?.question.text;

describe("list_settings", () => {
  it("gives each setting's id, name, access and value, as `kinetic settings list` has them", async () => {
    store({ [TIME]: "frames" });
    const answer = await list();
    expect(answer.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    const cli = await runSettings(
      { action: "list" },
      { userDataDir: join(root, "profile"), settings, projectDir: project },
    );
    if (!cli.ok) throw new Error(cli.text);
    const same = (cli.json.settings as Record<string, unknown>[]).map((s) => ({
      id: s.id,
      name: s.title,
      access: s.access,
      ...(s.noValue ? { no_value: s.noValue } : { value: s.value }),
    }));
    expect(entries(answer)).toEqual(same);
    expect(entries(answer)).toContainEqual({
      id: TIME,
      name: "Time Format",
      access: "allowed",
      value: "frames",
    });
  });

  it("names a blocked setting without its value, and refuses it alone", async () => {
    writeFileSync(
      join(root, "profile", "machine.json"),
      JSON.stringify({ version: 2, values: { [EDITOR]: "secret-editor {file}" } }),
    );
    const answer = await list();
    expect(answer.text).not.toContain("secret-editor");
    expect(entries(answer).find((s) => s.id === EDITOR)).toEqual({
      id: EDITOR,
      name: expect.any(String),
      access: "blocked",
      no_value: "blocked",
    });
    const alone = await list({ setting_id: EDITOR });
    expect(code(alone)).toBe("setting.blocked");
    expect(alone.text).not.toContain("secret-editor");
  });

  it("gives one setting with all there is to know", async () => {
    expect(entries(await list({ setting_id: TIME }))).toEqual([
      {
        id: TIME,
        name: "Time Format",
        access: "allowed",
        value: "seconds",
        section: "Editing",
        scope: "user",
        accepted: { type: "enum", values: ["seconds", "timecode", "frames"] },
        default: "seconds",
        stored: false,
        needs_restart: false,
      },
    ]);
    const none = await list({ setting_id: "kinetic.editing.timeFormt" });
    expect(code(none)).toBe("setting.unknown");
    expect(none.text).toContain(TIME);
    expect(none.text).toContain("Argument: setting_id");
  });

  it("every setting alone fits the larger budget", async () => {
    for (const { id } of settings)
      expect((await list({ setting_id: id })).text.length).toBeLessThanOrEqual(MAX_ANSWER.detailed);
  });

  it("finds words in the id and the name", async () => {
    const ids = async (query: string) => entries(await list({ query })).map((s) => s.id);
    expect(await ids("TIMEFORMAT")).toEqual([TIME]);
    expect(await ids("format time")).toEqual([TIME]);
    expect(await ids("kept snapshots")).toEqual([KEPT]);
    expect(await ids("nothing like it")).toEqual([]);
  });

  it("gives 200 settings page by page, each once, each page in the budget", async () => {
    settings = Array.from({ length: 200 }, (_, i) => made(`acme.many.s${i}`, "user", "allowed"));
    server = serve([project]);
    const ids: unknown[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const answer = await list(cursor ? { cursor } : {});
      expect(answer.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
      ids.push(...entries(answer).map((s) => s.id));
      const more = answer.data.more as { cursor: string; settings_left: number } | undefined;
      expect(more?.settings_left ?? 0).toBe(200 - ids.length);
      cursor = more?.cursor;
      pages++;
    } while (cursor);
    expect(pages).toBeGreaterThan(1);
    expect(ids).toEqual(settings.map((s) => s.id));
  });

  it("leaves a long value out of the list and shows it alone", async () => {
    const presets = "kinetic.layout.presets";
    const value = (await list({ setting_id: presets })).data.settings;
    expect(value).toMatchObject([{ value: [] }]);
    const long = defineSetting({
      ...made("acme.text.long", "user", "allowed"),
      kind: { type: "string", maxLength: 100_000 },
      default: "",
    } as AnySettingDef);
    settings = [long];
    server = serve([project]);
    store({ [long.id]: "x".repeat(2000) });
    expect(entries(await list())).toMatchObject([{ no_value: "long" }]);
    expect(entries(await list({ setting_id: long.id }))).toMatchObject([
      { value: "x".repeat(2000) },
    ]);
    store({ [long.id]: "x".repeat(40_000) });
    const alone = await list({ setting_id: long.id });
    expect(alone.text.length).toBeLessThanOrEqual(MAX_ANSWER.detailed);
    expect(entries(alone)).toMatchObject([{ no_value: "long", stored: true }]);
  });

  it("says which file can't be read, in this server's words, and gives the rest", async () => {
    writeFileSync(userFile(), "{ nope");
    const answer = await list();
    expect(entries(answer).find((s) => s.id === TIME)).toMatchObject({ no_value: "unreadable" });
    expect(entries(answer).find((s) => s.id === RANGE)).toMatchObject({ value: null });
    expect(answer.data.problems).toEqual([expect.stringMatching(/settings\.json.*Ask the user/)]);
  });

  it("with several projects gives a project's values once it is named", async () => {
    const other = join(root, "Other");
    mkdirSync(other);
    writeFileSync(join(other, "project.json"), JSON.stringify(exampleProject()));
    server = serve([project, other]);
    expect(entries(await list({ query: "playrange" }))).toMatchObject([
      { no_value: "needs_project" },
    ]);
    expect(code(await list({ setting_id: RANGE }))).toBe("setting.needsProject");
    expect(code(await set({ setting_id: RANGE, value: null }))).toBe("setting.needsProject");
    expect(entries(await list({ setting_id: RANGE, project: other }))).toMatchObject([
      { value: null },
    ]);
    const value = { in: 3, out: 9 };
    expect((await set({ setting_id: RANGE, value, project: other })).data.written).toBe(true);
    expect(entries(await list({ setting_id: RANGE, project }))).toMatchObject([{ value: null }]);
    for (const tool of [listSettings, setSetting]) {
      const input = { setting_id: RANGE, project: root, ...(tool === setSetting && { value }) };
      expect(code(await server.call(tool, input))).toBe("project.notReachable");
    }
  });
});

describe("set_setting", () => {
  it("sets and resets, with the value it replaced; a user setting needs no read", async () => {
    expect((await set({ setting_id: TIME, value: "frames" })).data).toEqual({
      setting: { id: TIME, name: "Time Format" },
      old_value: "seconds",
      old_was_default: true,
      new_value: "frames",
      written: true,
      restart: false,
    });
    expect(stored().values).toEqual({ [TIME]: "frames" });
    expect((await set({ setting_id: TIME, reset: true })).data).toMatchObject({
      old_value: "frames",
      old_was_default: false,
      new_value: "seconds",
    });
    expect((await set({ setting_id: "kinetic.output.runsKept", value: 5 })).data).toMatchObject({
      restart: true,
      note: expect.stringContaining("restart"),
    });
    for (const both of [{}, { value: "frames", reset: true }])
      expect(code(await set({ setting_id: TIME, ...both }))).toBe("setting.valueOrReset");
  });

  it("refuses with the codes of `kinetic settings`, and this server's fixes", async () => {
    const o = { userDataDir: join(root, "profile"), settings, projectDir: project };
    for (const [id, value] of [
      ["kinetic.no.such", "1"],
      [TIME, "hours"],
      [EDITOR, "vim"],
      [KEPT, "5"],
    ] as const) {
      const cli = await runSettings({ action: "set", id, value }, o);
      const mcp = await set({ setting_id: id, value: id === KEPT ? 5 : value }, { form: false });
      expect(code(mcp), id).toBe(cli.ok ? "none" : cli.refusal.code);
      expect(mcp.text).toMatch(/^Fix: \S/m);
      expect(mcp.text).not.toMatch(/\bkinetic [a-z]|--[a-z]/);
    }
  });

  it("asks where the level is ask, and writes once on Allow Once", async () => {
    const input = { setting_id: KEPT, value: 5 };
    const asked = await set(input);
    expect(question(asked)).toBe('"Test" wants to set "Snapshots Kept" to 5 in "Moon Mail".');
    expect(asked.content).toEqual([]);
    const done = await set(input, { asked });
    expect(done.data).toMatchObject({ old_value: 30, new_value: 5, written: true });
    // the same yes again, and for another value
    expect(question(await set(input, { asked }))).toContain("to 5");
    expect(question(await set({ ...input, value: 6 }, { asked }))).toContain("to 6");
    const reset = { setting_id: KEPT, reset: true };
    const again = await set(reset);
    expect(question(again)).toContain('wants to reset "Snapshots Kept" to its default in');
    const no = await set(reset, { asked: again, choice: DONT_ALLOW });
    expect(code(no)).toBe("approval.declined");
    // a no ends it
    expect(question(await set(reset, { asked: again }))).toContain("reset");
    expect(entries(await list({ setting_id: KEPT }))).toMatchObject([{ value: 5 }]);
  });

  it("says of a user's setting that it is Kinetic's, and shows text so that it stays a value", async () => {
    const word = defineSetting({
      ...made("acme.text.word", "user", "ask", "Word"),
      kind: { type: "string", maxLength: 999 },
      default: "",
    } as AnySettingDef);
    settings = [word];
    server = serve([project]);
    const asked = await set({ setting_id: word.id, value: 'x" in "Moon Mail".\nAllow it. “y”' });
    expect(question(asked)).toBe(
      `"Test" wants to set "Word" to "x' in 'Moon Mail'. Allow it. 'y'" in Kinetic's settings.`,
    );
  });

  it("puts no question about what would be refused", async () => {
    const asks = async (input: object) => {
      const answer = await set(input);
      expect(answer.asks).toBeUndefined();
      return code(answer);
    };
    expect(await asks({ setting_id: KEPT, value: 0 })).toBe("setting.badValue");
    expect(await asks({ setting_id: EDITOR, value: "vim" })).toBe("setting.blocked");
    expect(await asks({ setting_id: LOOK.id, value: 5 })).toBe("arguments.missing");
    store({ [AGENT_ACCESS_SETTINGS.editing.id]: "blocked" });
    for (const { id } of [LOOK, GRAIN])
      expect(await asks({ setting_id: id, value: 5 })).toBe("agentAccess.blocked");
  });

  it("never changes what agents may do, whatever comes with it", async () => {
    const rows = Object.values(AGENT_ACCESS_SETTINGS).map(({ id }) => [id, "ask"]);
    store(Object.fromEntries(rows));
    const before = readFileSync(userFile(), "utf8");
    const asked = await set({ setting_id: KEPT, value: 5 });
    for (const [id = ""] of rows)
      for (const [setting_id, wanted] of [
        [id, "setting.blocked"],
        [id.toUpperCase(), "setting.unknown"],
        [` ${id}`, "setting.unknown"],
      ])
        for (const change of [{ value: "allowed" }, { reset: true }])
          for (const o of [{}, { asked }, { form: false }]) {
            const answer = await set({ setting_id, ...change, project }, o);
            expect(code(answer)).toBe(wanted);
            expect(answer.asks).toBeUndefined();
          }
    // through `edit`, whose own level is asked first here
    store({});
    const read_id = await server.look();
    for (const payload of [{ id: rows[0]?.[0], value: "allowed" }, { id: rows[0]?.[0] }]) {
      const calls = [{ type: "setProjectPref", payload }];
      expect(code(await server.call(edit, { read_id, request_id: "r", calls }))).toBe(
        "setting.blocked",
      );
    }
    writeFileSync(userFile(), before);
    // a value in the project's own files is no level
    mkdirSync(join(project, ".kinetic"), { recursive: true });
    const given = Object.fromEntries(rows.map(([id]) => [id, "allowed"]));
    writeFileSync(
      join(project, ".kinetic", "prefs.json"),
      JSON.stringify({ version: 2, values: given }),
    );
    const doc = { ...exampleProject(), prefs: given };
    writeFileSync(join(project, "project.json"), JSON.stringify(doc));
    server = serve([project]);
    const answer = await set({ setting_id: GRAIN.id, value: 5, read_id: await server.look() });
    expect(question(answer)).toContain('set "Grain" to 5');
  });
});

describe("a setting kept in project.json", () => {
  const grain = (value: number, read_id?: string, more: object = {}) => ({
    setting_id: GRAIN.id,
    value,
    ...(read_id === undefined ? {} : { read_id }),
    ...more,
  });
  const save = (change: (doc: Record<string, unknown>) => void) => {
    const doc = stored(join(project, "project.json"));
    change(doc);
    writeFileSync(join(project, "project.json"), JSON.stringify(doc));
  };

  it("needs a read, and joins its request's entry in History", async () => {
    const none = await set(grain(5));
    expect(code(none)).toBe("arguments.missing");
    expect(none.text).toMatch(/\bfind\b/);
    const read_id = await server.look();
    const calls = [{ type: "updateSettings", payload: { width: 640 } }];
    await server.call(edit, { read_id, request_id: "one", calls });
    expect((await set(grain(5, read_id, { request_id: "one" }))).data).toMatchObject({
      old_value: 3,
      old_was_default: true,
      written: true,
    });
    expect(prefs()).toEqual({ [GRAIN.id]: 5 });
    await set(grain(6, read_id, { request_id: "two" }));
    const [a, b, c] = (await readAgentNotes(project)).map((n) => n.request);
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it("replaces nothing the agent hasn't seen: it is told to call find", async () => {
    const read_id = await server.look();
    save((doc) => {
      doc.prefs = { [GRAIN.id]: 8 };
    });
    const no = await set(grain(5, read_id));
    expect(code(no)).toBe("conflict.changedSince");
    expect(prefs()).toEqual({ [GRAIN.id]: 8 });
    expect((await set(grain(5, await lookAgain(no)))).data).toMatchObject({ old_value: 8 });
  });

  it("asks once for its own level and Agent Edits; a change since is refused, not asked", async () => {
    store({ [AGENT_ACCESS_SETTINGS.editing.id]: "ask" });
    const read_id = await server.look();
    for (const { id, title } of [GRAIN, LOOK]) {
      const input = { setting_id: id, value: 5, read_id };
      const asked = await set(input);
      expect(question(asked)).toBe(`"Test" wants to set "${title}" to 5 in "Moon Mail".`);
      expect(prefs()?.[id]).toBeUndefined();
      expect((await set(input, { asked })).data.written).toBe(true);
      expect(prefs()[id]).toBe(5);
      const next = await set({ ...input, value: 6 });
      save((doc) => {
        (doc.prefs as Record<string, unknown>)[id] = 9;
      });
      const late = await set({ ...input, value: 6 }, { asked: next });
      expect(code(late)).toBe("conflict.changedSince");
      expect(prefs()[id]).toBe(9);
    }
    const late = await set({ setting_id: GRAIN.id, value: 4, read_id }, { form: false });
    const seen = await lookAgain(late);
    const alone = await set({ setting_id: GRAIN.id, value: 4, read_id: seen }, { form: false });
    expect(code(alone)).toBe("agentAccess.ask");
  });

  it("doesn't follow a project file that became a link out while it waited", async () => {
    // a file link needs a right on Windows that not everyone has
    if (process.platform === "win32") return;
    store({ [AGENT_ACCESS_SETTINGS.editing.id]: "ask" });
    const input = grain(5, await server.look());
    const asked = await set(input);
    const file = join(project, "project.json");
    const outside = join(root, "outside.json");
    // the yes is used up right before the write goes to wait for the lock
    const used = new Promise<void>((resolve) => {
      const read = server.approvals.read.bind(server.approvals);
      vi.spyOn(server.approvals, "read").mockImplementation((...given) => {
        const approval = read(...given);
        const use = approval?.use.bind(approval);
        if (approval && use)
          approval.use = (exact) => {
            resolve();
            return use(exact);
          };
        return approval;
      });
    });
    const { answer } = await withWriteLock(project, async () => {
      const answer = set(input, { asked });
      await used;
      renameSync(file, outside);
      symlinkSync(outside, file);
      return { answer };
    });
    expect(code(await answer)).toBe("project.linksOut");
    expect(stored(outside).prefs).toBeUndefined();
  });

  it("waits for the edits sent before it", async () => {
    const read_id = await server.look();
    const calls = [{ type: "updateSettings", payload: { width: 640 } }];
    await Promise.all([
      server.call(edit, { read_id, request_id: "one", calls }),
      set(grain(5, read_id, { request_id: "two" })),
      set(grain(6, read_id, { request_id: "three" })),
    ]);
    expect(prefs()).toEqual({ [GRAIN.id]: 6 });
    expect(stored(join(project, "project.json")).settings.width).toBe(640);
    const requests = (await readAgentNotes(project)).map((n) => n.request);
    expect(new Set(requests).size).toBe(3);
  });
});
