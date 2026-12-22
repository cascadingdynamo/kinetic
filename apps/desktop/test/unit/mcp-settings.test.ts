/**
 * `list_settings` and `set_setting` as an agent calls them, through the server's wrapper and over
 * real files. The rules of levels, approvals and files: agent-settings.test.ts. Over a real process:
 * integration/mcp-approval.test.ts.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exampleProject, isRefusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
import { canAskAbout } from "../../src/main/setting-question.js";
import { snapshotName, listSnapshots as snapshotsOf } from "../../src/main/snapshots.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { AGENT_ACCESS_SETTINGS, agentAccess } from "../../src/shared/agent-access.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { agentAccessOf, defineSetting } from "../../src/shared/settings/define.js";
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
      signal = new AbortController().signal,
    }: { form?: boolean; asked?: Answer; choice?: string; signal?: AbortSignal } = {},
  ): Promise<Answer> => {
    const turn = tool === edit || tool === setSetting ? queue.enter() : undefined;
    const reply = asked && {
      state: asked.asks?.state,
      answer: { action: "accept", content: { choice } },
    };
    const answer = await runTool(tool, input, {
      project: (given) => resolveProject(projects, given),
      isOutside: async () => false,
      reads: seen.hear(input, projects),
      settings: settingsReader(profile),
      agent: "agent:Test",
      signal,
      renderer,
      gate: async (categories) => agentAccess(categories, await storedUserSettings(userDataDir)),
      powers: (asking) => powers("agent:Test", asking, turn),
      report: (e) => {
        throw e;
      },
      ...(form ? { form: { approvals, ...(reply ? { reply } : {}) } } : {}),
    }).finally(() => turn?.end());
    const data = answer.structuredContent ?? {};
    return {
      ...answer,
      text: answer.content.map((c) => ("text" in c ? c.text : "")).join("\n"),
      data,
    };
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
const PRESETS = "kinetic.layout.presets";
const preset = (name: string, layout: unknown = { name }) => ({ name, layout });
const presets = (n: number) => Array.from({ length: n }, (_, i) => preset(`Mine ${i}`));
/** As if the project had `n` snapshots. */
const takeSnapshots = (n: number) => {
  for (let i = 1; i <= n; i++)
    mkdirSync(join(project, ".kinetic", "snapshots", snapshotName(i, i * 1000)), {
      recursive: true,
    });
};
const list = (input: object = {}, o = {}) => server.call(listSettings, input, o);
const set = (input: object, o = {}) => server.call(setSetting, input, o);
const entries = (a: Answer) => a.data.settings as Record<string, unknown>[];
const code = (a: Answer) => /^Refused \((\S+)\)/.exec(a.text)?.[1];
/** The read id once the find that a refusal names was made. */
const lookAgain = (a: Answer) =>
  server.look(JSON.parse(/Accepted:\n- (\{.*\})/.exec(a.text)?.[1] ?? "{}"));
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
      ...(s.noValue === "blocked" ? { note: expect.any(String) } : {}),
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
      note: expect.stringContaining("can't read or change this setting"),
    });
    const alone = await list({ setting_id: EDITOR });
    expect(code(alone)).toBe("setting.blocked");
    expect(alone.text).not.toContain("secret-editor");
  });

  it("says the same of Agent Edits whatever the user chose, and only where a setting is blocked", async () => {
    const all = [];
    for (const choice of ["allowed", "ask", "blocked"]) {
      store({ [AGENT_ACCESS_SETTINGS.editing.id]: choice });
      const answer = await list();
      // the notes don't cost a second page
      expect(answer.data).not.toHaveProperty("more");
      for (const s of entries(answer))
        expect("note" in s, String(s.id)).toBe(s.access === "blocked");
      all.push(entries(answer).find((s) => s.id === AGENT_ACCESS_SETTINGS.editing.id));
    }
    expect(all[0]).toHaveProperty("note", expect.stringContaining("what the user chose"));
    expect(all[1]).toEqual(all[0]);
    expect(all[2]).toEqual(all[0]);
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

  it("withholds both the saved and pending value from the list and a single read", async () => {
    store({ [PRESETS]: [preset("private-saved")] });
    writeFileSync(
      `${userFile()}.pending`,
      JSON.stringify({ id: "x", set: { [PRESETS]: [preset("private-pending")] }, removed: [] }),
    );
    const answer = await list();
    expect(entries(answer).find((s) => s.id === PRESETS)).toMatchObject({ no_value: "unreadable" });
    expect(answer.data.problems).toEqual([expect.stringContaining("settings.json")]);
    const alone = await list({ setting_id: PRESETS });
    expect(code(alone)).toBe("setting.busy");
    expect(JSON.stringify([answer, alone])).not.toContain("private-");
  });

  it("gives a damaged project file its own advice, and no path of the user's", async () => {
    mkdirSync(join(project, ".kinetic"));
    writeFileSync(join(project, ".kinetic", "prefs.json"), "{ nope");
    writeFileSync(join(project, "project.json"), "{ nope");
    writeFileSync(userFile(), "{ nope");
    const { problems } = (await list()).data;
    expect(problems).toEqual([
      expect.stringMatching(/^settings\.json can't be read\. Ask the user to start Kinetic/),
      expect.stringMatching(/prefs\.json is damaged .* Ask the user to correct \.kinetic/),
      expect.stringMatching(/^project\.json .* Call check/),
    ]);
    const one = await list({ setting_id: RANGE });
    const user = await set({ setting_id: TIME, value: "frames" });
    for (const text of [JSON.stringify(problems), one.text, user.text])
      expect(text).not.toContain(root);
    expect(one.text).toMatch(/prefs\.json.*\nFix: Ask the user to correct \.kinetic\/prefs\.json/);
    const own = await set({ setting_id: GRAIN.id, value: 5, read_id: "r" });
    expect(own.text).not.toContain("repairs its own files");
    // missing: both kinds of project settings say the same, once
    rmSync(join(project, "project.json"));
    expect((await list()).data.problems).toHaveLength(2);
  });

  it("says that the only project is gone or leads out, not that one must be named", async () => {
    const both = async (wanted: string) => {
      for (const input of [{ setting_id: RANGE }, { setting_id: KEPT }]) {
        expect(code(await list(input))).toBe(wanted);
        const value = input.setting_id === KEPT ? 5 : null;
        expect(code(await set({ ...input, value }))).toBe(wanted);
      }
      // the rest of the list is still there
      const answer = await list();
      expect(entries(answer).find((s) => s.id === TIME)).toMatchObject({ value: "seconds" });
      expect(entries(answer).find((s) => s.id === RANGE)).toMatchObject({ no_value: "unreadable" });
      expect(answer.data.problems).toHaveLength(1);
      // what no project would change comes first
      expect(code(await set({ setting_id: EDITOR, value: "vim" }))).toBe("setting.blocked");
    };
    // a folder link needs no right on Windows as a junction
    mkdirSync(join(root, "outside"));
    symlinkSync(join(root, "outside"), join(project, ".kinetic"), "junction");
    await both("project.linksOut");
    renameSync(project, join(root, "elsewhere"));
    await both("project.gone");
  });

  it("takes a cursor only for the list it came from, and one setting only by itself", async () => {
    settings = Array.from({ length: 200 }, (_, i) => made(`acme.many.s${i}`, "user", "allowed"));
    server = serve([project]);
    const { cursor } = (await list()).data.more as { cursor: string };
    expect(code(await list({ cursor, query: "s1" }))).toBe("setting.cursorGone");
    expect(code(await list({ cursor: cursor.replace(/\d+$/, "200") }))).toBe("setting.cursorGone");
    for (const more of [{ cursor }, { query: "s1" }])
      expect(code(await list({ setting_id: "acme.many.s1", ...more }))).toBe("setting.idAlone");
  });

  it("says that a stored value can't be used", async () => {
    store({ [TIME]: "hours" });
    expect(entries(await list({ setting_id: TIME }))).toMatchObject([
      { value: "seconds", stored: true, stored_is_unusable: true },
    ]);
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
  it("asks nothing about a project that another would read the same as", async () => {
    const folders = ["x'\u2019y", "x\u2019\u2019y"].map((n) => join(root, n));
    for (const folder of folders) {
      mkdirSync(folder);
      writeFileSync(join(folder, "project.json"), JSON.stringify(exampleProject()));
    }
    project = folders[0] as string;
    server = serve(folders);
    const read_id = await server.look();
    const input = { setting_id: LOOK.id, value: 5, project, read_id };
    const answer = await server.call(setSetting, input);
    expect(answer.asks).toBeUndefined();
    expect(code(answer)).toBe("path.unusable");
  });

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
    expect((await set({ setting_id: "kinetic.output.runSizeMb", value: 5 })).data).toMatchObject({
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
    expect(question(asked)).toBe(
      '"Test" wants to set "Snapshots Kept" from 30 to 5 in "Moon Mail".',
    );
    expect(asked.content).toEqual([]);
    const done = await set(input, { asked });
    expect(done.data).toMatchObject({ old_value: 30, new_value: 5, written: true });
    // the same yes again, and for another value
    expect(question(await set(input, { asked }))).toContain("to 5");
    expect(question(await set({ ...input, value: 6 }, { asked }))).toContain("to 6");
    const reset = { setting_id: KEPT, reset: true };
    const again = await set(reset);
    expect(question(again)).toContain(
      'wants to reset "Snapshots Kept" from 5 to its default, 30, in "Moon Mail".',
    );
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
      `"Test" wants to set "Word" from "" to "x' in 'Moon Mail'. Allow it. 'y'" in Kinetic's settings.`,
    );
  });

  it("says how many snapshots go, counted as the window's own question counts them", async () => {
    takeSnapshots(12);
    expect(await snapshotsOf(project)).toHaveLength(12);
    const input = { setting_id: KEPT, value: 1 };
    const asked = await set(input);
    expect(question(asked)).toBe(
      '"Test" wants to set "Snapshots Kept" from 30 to 1 in "Moon Mail". The 12 oldest snapshots of this project are deleted with the next snapshot.',
    );
    expect(question(await set({ ...input, value: 12 }))).toMatch(/from 30 to 12 in "Moon Mail"\.$/);
    expect(question(await set({ ...input, value: 11 }))).toContain("The 2 oldest snapshots");
    // one more than it said would go now: the yes was for something else
    takeSnapshots(13);
    expect(question(await set(input, { asked }))).toContain("The 13 oldest snapshots");
    expect(entries(await list({ setting_id: KEPT }))).toMatchObject([{ value: 30 }]);
  });

  it("says in counts what a list loses, and that Undo doesn't reach it", async () => {
    store({ [PRESETS]: presets(12) });
    const value = [preset("Mine 0"), preset('New" in "Moon Mail')];
    const asked = await set({ setting_id: PRESETS, value });
    const says = (text: string) =>
      `"Test" wants to ${text} Undo in Kinetic doesn't bring the old ones back.`;
    expect(question(asked)).toBe(
      says(
        'set "Layout Presets" from 12 presets to 2 presets in Kinetic\'s settings. This removes 11 and adds 1.',
      ),
    );
    const ask = async (value: unknown) => question(await set({ setting_id: PRESETS, value }));
    expect(await ask([...presets(11), preset("Mine 11", "other")])).toBe(
      says(
        'set "Layout Presets" from 12 presets to 12 presets in Kinetic\'s settings. This changes 1.',
      ),
    );
    // the same name twice hides no loss
    const twice = Array.from({ length: 12 }, () => preset("Mine 0"));
    expect(await ask(twice)).toContain("This removes 11 and adds 11.");
    expect(await ask(presets(12).reverse())).toContain("This changes their order.");
    expect(await ask(presets(13))).toMatch(/from 12 presets to 13 presets .* This adds 1\.$/);
    expect(question(await set({ setting_id: PRESETS, reset: true }))).toBe(
      says(
        'reset "Layout Presets" from 12 presets to its default, no presets, in Kinetic\'s settings. This removes 12.',
      ),
    );
    // another list of the same length since: the yes was for something else
    store({ [PRESETS]: [...presets(11), preset("Newer")] });
    expect(question(await set({ setting_id: PRESETS, value }, { asked }))).toContain("from 12");
    expect(stored().values[PRESETS]).toHaveLength(12);
  });

  it("says each kind of value in plain words; one it can't say whole is never asked about", async () => {
    const kind = (id: string, more: object) =>
      defineSetting({ ...made(id, "user", "ask", "It"), ...more } as AnySettingDef);
    const json = { kind: { type: "json" }, schema: z.unknown(), default: null };
    const option = (value: string) => ({ value, name: `Name of ${value}` });
    settings = [
      kind("acme.a.part", {
        kind: { type: "number", min: 0, max: 2, step: 0.01, unit: "%" },
        default: 1,
      }),
      kind("acme.a.size", { kind: { type: "number", min: 1, max: 9, step: 1, unit: "MB" } }),
      kind("acme.a.box", { kind: { type: "boolean" }, default: false }),
      kind("acme.a.choice", {
        kind: { type: "enum", options: [option("a"), option("b")] },
        default: "a",
      }),
      kind("acme.a.text", { kind: { type: "string", maxLength: 999 }, default: "" }),
      kind("acme.a.json", json),
    ];
    server = serve([project]);
    const ask = (name: string, value: unknown) => set({ setting_id: `acme.a.${name}`, value });
    for (const [name, value, words] of [
      ["part", 1.15, "from 100% to 115%"],
      ["size", 5, "from 3 MB to 5 MB"],
      ["box", true, "from off to on"],
      ["choice", "b", 'from "Name of a" to "Name of b"'],
    ] as const)
      expect(question(await ask(name, value))).toContain(`set "It" ${words} in`);
    for (const [name, value] of [
      ["text", "x".repeat(81)],
      // longer as the question shows it
      ["text", "\uFB2C".repeat(80)],
      ["text", "\\".repeat(80)],
      ["json", { a: 1 }],
    ] as const) {
      const no = await ask(name, value);
      expect(no.asks).toBeUndefined();
      expect(code(no)).toBe("setting.askFirst");
    }
  });

  it("every setting Kinetic may ask about has a question that says its values whole", () => {
    const asked = CORE_SETTINGS.filter(
      (d) =>
        agentAccessOf(d) === "ask" || (d.scope === "project" && agentAccessOf(d) !== "blocked"),
    );
    expect(asked.length).toBeGreaterThan(0);
    const json = { kind: { type: "json" }, schema: z.unknown(), default: null };
    const wordless = { ...made("acme.a.json", "user", "ask"), ...json } as AnySettingDef;
    expect(canAskAbout(wordless)).toBe(false);
    // a new one that fails here needs its own words in main/setting-question.ts
    expect(asked.filter((d) => !canAskAbout(d)).map((d) => d.id)).toEqual([]);
  });

  it("calls sent together land in the order they were sent", async () => {
    const runs = "kinetic.output.runSizeMb";
    for (let round = 0; round < 3; round++) {
      const values = [11, 12, 13, 14, 15, 16].map((n) => n + round * 6);
      const answers = await Promise.all(values.map((value) => set({ setting_id: runs, value })));
      expect(answers.map((a) => a.data.old_value)).toEqual([
        round === 0 ? 2 : 10 + round * 6,
        ...values.slice(0, -1),
      ]);
    }
  });

  it("keeps its answer short, and writes nothing whose old value it couldn't give back", async () => {
    const range = (note: string) => ({ in: 1, out: 5, note });
    const r = await set({ setting_id: RANGE, value: range("x".repeat(20_000)) });
    expect(r.data).toMatchObject({ old_value: null, no_new_value: "long", written: true });
    expect(r.data).not.toHaveProperty("new_value");
    const back = await set({ setting_id: RANGE, reset: true });
    expect(back.text.length).toBeLessThanOrEqual(MAX_ANSWER.detailed);
    expect(back.data).toMatchObject({ old_value: range("x".repeat(20_000)), new_value: null });
    const file = join(project, ".kinetic", "prefs.json");
    const before = readFileSync(file, "utf8");
    // A value can fit on disk and still be too long in the answer's single-line JSON.
    const tooLong = ["x".repeat(300_000), "\u2029".repeat(6000)];
    for (const note of tooLong) {
      const long = await set({ setting_id: RANGE, value: range(note) });
      expect(code(long)).toBe("setting.valueTooLong");
      expect(readFileSync(file, "utf8")).toBe(before);
    }
    for (const note of tooLong) {
      // one the app stored
      const values = { [RANGE]: range(note) };
      writeFileSync(file, JSON.stringify({ version: 2, values }));
      const gone = await set({ setting_id: RANGE, reset: true });
      expect(code(gone)).toBe("setting.oldValueTooLong");
      expect(stored(file).values).toEqual(values);
    }
  });

  it("says in the question when the old value is too long to be given back", async () => {
    store({ [PRESETS]: [preset("Mine", "x".repeat(40_000))] });
    const input = { setting_id: PRESETS, value: [] };
    const asked = await set(input);
    expect(question(asked)).toMatch(/ The old value is too long for the agent to get it back\.$/);
    const done = await set(input, { asked });
    expect(done.text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
    expect(done.data).toMatchObject({ no_old_value: "long", new_value: [], written: true });
    expect(done.data).not.toHaveProperty("old_value");
  });

  it("says that fewer Runs Kept deletes the older runs", async () => {
    const ask = async (value: number) =>
      question(await set({ setting_id: "kinetic.output.runsKept", value }));
    expect(await ask(3)).toBe(
      '"Test" wants to set "Runs Kept" from 10 to 3 in Kinetic\'s settings. The Output logs of older runs are deleted for good when Kinetic next starts.',
    );
    expect(await ask(11)).toMatch(/from 10 to 11 in Kinetic's settings\.$/);
  });

  it("replaces no stored value that can't be used, and asks nothing about it", async () => {
    store({ [PRESETS]: [...presets(20), preset("")] });
    const before = readFileSync(userFile(), "utf8");
    for (const change of [{ value: presets(1) }, { reset: true }]) {
      const no = await set({ setting_id: PRESETS, ...change });
      expect(no.asks).toBeUndefined();
      expect(code(no)).toBe("setting.storedUnusable");
    }
    expect(readFileSync(userFile(), "utf8")).toBe(before);
    mkdirSync(join(project, ".kinetic"));
    const file = join(project, ".kinetic", "prefs.json");
    const bad = JSON.stringify({ version: 2, values: { [RANGE]: { in: 9, out: 3 } } });
    writeFileSync(file, bad);
    const no = await set({ setting_id: RANGE, value: { in: 1, out: 5 } });
    expect(code(no)).toBe("setting.storedUnusable");
    expect(readFileSync(file, "utf8")).toBe(bad);
  });

  /** Resolves once an approval is used: right before its write waits for the lock. */
  const approvalUsed = (): Promise<void> => {
    const used = Promise.withResolvers<void>();
    const read = server.approvals.read.bind(server.approvals);
    vi.spyOn(server.approvals, "read").mockImplementation((...given) => {
      const approval = read(...given);
      const use = approval?.use.bind(approval);
      if (approval && use)
        approval.use = (exact) => {
          used.resolve();
          return use(exact);
        };
      return approval;
    });
    return used.promise;
  };

  it("asks again about what the holder of the lock stored while an approved write waited", async () => {
    store({ [PRESETS]: presets(2) });
    const input = { setting_id: PRESETS, value: presets(3) };
    const asked = await set(input);
    expect(question(asked)).toContain("from 2 presets to 3 presets");
    const used = approvalUsed();
    const { answer } = await withWriteLock(join(root, "profile"), async () => {
      const answer = set(input, { asked });
      await used;
      store({ [PRESETS]: [...presets(2), preset("Newer")] });
      return { answer };
    });
    expect(question(await answer)).toContain("from 3 presets to 3 presets");
    expect(question(await answer)).toContain("This removes 1 and adds 1.");
    expect(stored().values[PRESETS]).toContainEqual(preset("Newer"));
  });

  it("stops an approved write to the app's settings that waits for the lock", async () => {
    store({ [PRESETS]: presets(2) });
    const input = { setting_id: PRESETS, value: presets(3) };
    const asked = await set(input);
    const stop = new AbortController();
    const used = approvalUsed();
    const { answer } = await withWriteLock(join(root, "profile"), async () => {
      const answer = set(input, { asked, signal: stop.signal });
      await used;
      stop.abort();
      return { answer };
    });
    expect(code(await answer)).toBe("call.stopped");
    expect(stored().values[PRESETS]).toEqual(presets(2));
  });

  it("stops a write that waits for the lock once its call is stopped", async () => {
    const stop = new AbortController();
    const started = Promise.withResolvers<void>();
    const { answer } = await withWriteLock(project, async () => {
      const read_id = await server.look();
      const spy = vi.spyOn(SeenProjects.prototype, "of").mockImplementation(function (
        this: SeenProjects,
        ...given
      ) {
        spy.mockRestore();
        started.resolve();
        return this.of(...given);
      });
      const input = { setting_id: GRAIN.id, value: 5, read_id };
      const answer = set(input, { signal: stop.signal });
      await started.promise;
      stop.abort();
      return { answer };
    });
    expect(code(await answer)).toBe("call.stopped");
    expect(prefs()).toBeUndefined();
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
    expect(question(answer)).toContain('set "Grain" from 3 to 5');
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
    const notes = await readAgentNotes(project);
    expect(notes.map((n) => n.by)).toEqual(["agent:Test", "agent:Test", "agent:Test"]);
    const [a, b, c] = notes.map((n) => n.request);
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
      expect(question(asked)).toBe(`"Test" wants to set "${title}" from 3 to 5 in "Moon Mail".`);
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
