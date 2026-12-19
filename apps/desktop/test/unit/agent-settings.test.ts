/**
 * Settings for agents (#104): what `kinetic settings` and the MCP tools may read and write, by each
 * setting's scope and access level, over real files in a temp profile and project.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { say } from "@kinetic/engine";
import { exampleProject, refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type AgentSettingsOptions,
  checkSetting,
  getSetting,
  listSettings,
  type Refused,
  resetSetting,
  setSetting,
} from "../../src/main/agent-settings.js";
import { readAgentNotes } from "../../src/main/agent-write.js";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import { runSettings, valueFromText } from "../../src/main/cli-settings.js";
import { KeyedFile } from "../../src/main/keyed-file.js";
import { Approvals } from "../../src/main/mcp/approval.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { AGENT_ACCESS_SETTINGS } from "../../src/shared/agent-access.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { agentAccessOf, defineSetting } from "../../src/shared/settings/define.js";
import type { AgentAccess, AnySettingDef, Scope } from "../../src/shared/settings/types.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const UI_SCALE = "kinetic.appearance.uiScale";
const EDITOR = "kinetic.editing.editorCommand";
const RANGE = "kinetic.preview.playRange";
const KEPT = "kinetic.project.snapshotsKept";

/** A setting the registry doesn't have: a new one needs no change in the module under test. */
const made = (id: string, scope: Scope, agent: AgentAccess): AnySettingDef =>
  defineSetting({
    id,
    section: "video",
    scope,
    kind: { type: "number", min: 0, max: 10, step: 1 },
    default: 3,
    title: `Title of ${id}`,
    agent,
    since: "0.0.0",
  });
const PROJECT = made("acme.video.grain", "project", "allowed");
/** As the agent access categories (#103) will declare theirs. */
const ACCESS = defineSetting({
  id: "kinetic.agents.edits",
  section: "agents",
  scope: "user",
  kind: { type: "enum", options: ["allow", "ask"].map((value) => ({ value, name: value })) },
  default: "ask",
  title: "Edits by agents",
  agent: "blocked",
  since: "0.0.0",
});

let root: string;
let o: AgentSettingsOptions & { projectDir: string };
const TEXT = `${JSON.stringify(exampleProject(), null, 2)}\n`;
beforeEach(() => {
  root = realTempDir("kinetic-agent-settings-");
  o = {
    userDataDir: join(root, "profile"),
    projectDir: join(root, "project"),
    settings: [...CORE_SETTINGS, PROJECT, ACCESS],
  };
  mkdirSync(o.projectDir);
  writeFileSync(join(o.projectDir, "project.json"), TEXT);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const appFile = (name = "settings.json") => join(o.userDataDir, name);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const keyed = (values: Record<string, unknown>) => JSON.stringify({ version: 2, values });
function store(text: string, name?: string) {
  mkdirSync(o.userDataDir, { recursive: true });
  writeFileSync(appFile(name), text);
}
/** Fail to check a pending file only while it exists. Missing files still report ENOENT. */
const failPending =
  (code: string): FileIo["lstat"] =>
  async (path) => {
    const entry = await REAL_IO.lstat(path);
    if (path.endsWith(".pending")) throw Object.assign(new Error(`private-io ${path}`), { code });
    return entry;
  };
/** The refusal of `r`, which keeps the rules of every refusal (docs/guide/ax.md). */
function refusal(r: { ok: boolean }): Refused["refusal"] {
  if (r.ok) throw new Error("not refused");
  const { refusal } = r as Refused;
  expect(refusalLint(refusal, ["id", "value", "project"]).hard).toEqual([]);
  expect(refusal.message.length).toBeLessThanOrEqual(200);
  expect(refusal.fix).not.toBe("");
  return refusal;
}

describe("each scope", () => {
  it("user: set, get and reset in settings.json, which a set makes", async () => {
    expect(await getSetting(UI_SCALE, o)).toMatchObject({
      ok: true,
      setting: { value: 1, stored: false, default: 1, title: "Interface Size", scope: "user" },
    });
    expect(existsSync(o.userDataDir)).toBe(false); // a read makes nothing
    expect(await setSetting(UI_SCALE, 1.5, o)).toMatchObject({
      ok: true,
      written: true,
      restart: false,
      setting: { value: 1.5, stored: true },
    });
    expect(json(appFile())).toEqual({ version: 2, values: { [UI_SCALE]: 1.5 } });
    expect(await getSetting(UI_SCALE, o)).toMatchObject({ setting: { value: 1.5 } });
    expect(await resetSetting(UI_SCALE, o)).toMatchObject({ written: true, setting: { value: 1 } });
    expect(json(appFile()).values).toEqual({});
    expect(await resetSetting(UI_SCALE, o)).toMatchObject({ ok: true, written: false });
  });

  it("machine: in machine.json", async () => {
    o.settings = [made("kinetic.video.threads", "machine", "allowed")];
    expect(await setSetting("kinetic.video.threads", 4, o)).toMatchObject({ ok: true });
    expect(json(appFile("machine.json")).values).toEqual({ "kinetic.video.threads": 4 });
    expect(existsSync(appFile())).toBe(false);
  });

  it("project-local: in .kinetic/prefs.json, with when an open project shows it", async () => {
    const r = await setSetting(RANGE, { in: 3, out: 9 }, o);
    expect(r).toMatchObject({ ok: true, written: true, note: expect.stringContaining("opened") });
    expect(json(join(o.projectDir, ".kinetic", "prefs.json")).values).toEqual({
      [RANGE]: { in: 3, out: 9 },
    });
    expect(await getSetting(RANGE, o)).toMatchObject({ setting: { value: { in: 3, out: 9 } } });
    expect(await resetSetting(RANGE, o)).toMatchObject({ written: true, setting: { value: null } });
    expect(await resetSetting(RANGE, o)).toMatchObject({ written: false });
    expect(readFileSync(join(o.projectDir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("project: a setProjectPref write, with a snapshot and the agent's name for History", async () => {
    const r = await setSetting(PROJECT.id, 7, { ...o, agent: "claude" });
    expect(r).toMatchObject({ ok: true, written: true, setting: { value: 7, stored: true } });
    const file = join(o.projectDir, "project.json");
    expect(json(file).prefs).toEqual({ [PROJECT.id]: 7 });
    if (!r.ok || !r.change?.snapshot || !("path" in r.change.snapshot)) throw new Error("none");
    const before = join(o.projectDir, r.change.snapshot.path, "project.json");
    expect(readFileSync(before, "utf8")).toBe(TEXT);
    expect(await readAgentNotes(o.projectDir)).toMatchObject([{ by: "agent:claude" }]);
    expect(await setSetting(PROJECT.id, 7, o)).toMatchObject({ ok: true, written: false });
    expect(await resetSetting(PROJECT.id, o)).toMatchObject({ written: true });
    expect(readFileSync(file, "utf8")).toBe(TEXT);
  });

  it("says when a change waits for a restart", async () => {
    expect(await setSetting("kinetic.output.runSizeMb", 5, o)).toMatchObject({
      restart: true,
      note: expect.stringContaining("restart"),
    });
  });
});

describe("each access level", () => {
  it("every setting of the registry: allowed is written, ask only read, blocked neither", async () => {
    // Share the user file so the real writer can fold each round of changes.
    const load = KeyedFile.load;
    let user: ReturnType<typeof load> | undefined;
    const spy = vi.spyOn(KeyedFile, "load").mockImplementation((dir, name, ...args) => {
      if (dir !== o.userDataDir || name !== "settings.json") return load(dir, name, ...args);
      user ??= load(dir, name, ...args);
      return user;
    });
    onTestFinished(() => spy.mockRestore());
    const rows = await Promise.all(
      o.settings.map(async (def) => ({
        def,
        get: await getSetting(def.id, o),
        set: await setSetting(def.id, def.default, o),
      })),
    );
    const allowed = o.settings.filter((d) => d.scope === "user" && agentAccessOf(d) === "allowed");
    expect(json(appFile()).values).toEqual(
      Object.fromEntries(allowed.map((d) => [d.id, d.default])),
    );
    const results = await Promise.all(
      rows.map(async (row) => ({ ...row, reset: await resetSetting(row.def.id, o) })),
    );
    expect(json(appFile()).values).toEqual({});
    for (const { def, get, set, reset } of results) {
      const access = agentAccessOf(def);
      expect([def.id, get.ok, set.ok, reset.ok]).toEqual([
        def.id,
        access !== "blocked",
        access === "allowed",
        access === "allowed",
      ]);
      if (access === "allowed") {
        expect(set).toMatchObject({ written: true });
        expect(reset).toMatchObject({ written: true, before: { stored: true } });
        continue;
      }
      const code = access === "ask" ? "setting.askFirst" : "setting.blocked";
      if (access === "blocked") expect(refusal(get).code).toBe(code);
      expect([refusal(set).code, refusal(reset).code]).toEqual([code, code]);
    }
  });

  it("a setting without a level is ask", async () => {
    const { agent: _, ...bare } = made("acme.video.bare", "user", "allowed");
    o.settings = [bare as AnySettingDef];
    expect(refusal(await setSetting("acme.video.bare", 1, o)).code).toBe("setting.askFirst");
  });

  it("ask: the fix names the row by its title and section; nothing is written", async () => {
    const r = refusal(await setSetting(KEPT, 5, o));
    expect(r.fix).toContain('"Snapshots Kept" in Settings (Project tab, "Snapshots")');
    expect(existsSync(join(o.projectDir, ".kinetic"))).toBe(false);
    expect(refusal(await setSetting("kinetic.layout.presets", [], o)).fix).toContain("no row");
  });

  it("blocked: the value shows nowhere, only title and level", async () => {
    const secret = "secret-editor {file}";
    store(keyed({ [EDITOR]: secret }), "machine.json");
    store(keyed({ [ACCESS.id]: "allow" }));
    const list = await listSettings(o);
    expect(JSON.stringify(list)).not.toContain("secret-editor");
    expect(list.settings.find((s) => s.id === EDITOR)).toEqual({
      id: EDITOR,
      title: expect.any(String),
      section: "Editing",
      scope: "machine",
      access: "blocked",
      noValue: "blocked",
    });
    // an access setting (#103): an agent never sees or changes what it is allowed to do
    expect(list.settings.find((s) => s.id === ACCESS.id)).toMatchObject({ noValue: "blocked" });
    for (const r of [
      await getSetting(ACCESS.id, o),
      await setSetting(ACCESS.id, "allow", o),
      await setSetting(ACCESS.id, "nonsense", o),
      await resetSetting(ACCESS.id, o),
    ])
      expect(refusal(r).code).toBe("setting.blocked");
    expect(json(appFile()).values).toEqual({ [ACCESS.id]: "allow" });
  });
});

describe("one approval (an Allow Once over MCP)", () => {
  const approvals = new Approvals();
  const ASK = made("acme.video.look", "project", "ask");
  const prefs = () => json(join(o.projectDir, "project.json")).prefs;
  const editing = (level: string) => store(keyed({ [AGENT_ACCESS_SETTINGS.editing.id]: level }));
  beforeEach(() => {
    o.settings = [...CORE_SETTINGS, PROJECT, ASK];
  });
  type Change = Parameters<typeof checkSetting>[1];
  /** The yes to what `checkSetting` says a change would ask about. */
  const yesTo = async (id: string, change: Change) => {
    const check = await checkSetting(id, change, o);
    if (!check.ok || !check.asks) throw new Error(`asks nothing: ${JSON.stringify(check)}`);
    const { state } = approvals.ask("?", "call", check.asks.exact);
    const approval = approvals.read(state, "call");
    if (!approval) throw new Error("no approval");
    return approval;
  };

  it("writes a setting whose level is ask, once", async () => {
    const approval = await yesTo(KEPT, { value: 5 });
    expect(await setSetting(KEPT, 5, { ...o, approval })).toMatchObject({
      ok: true,
      written: true,
    });
    expect(refusal(await setSetting(KEPT, 5, { ...o, approval })).code).toBe("setting.askFirst");
    expect(await getSetting(KEPT, o)).toMatchObject({ setting: { value: 5 } });
    const back = await yesTo(KEPT, null);
    expect(await resetSetting(KEPT, { ...o, approval: back })).toMatchObject({ written: true });
  });

  it("covers the setting's own level and Agent Edits together", async () => {
    editing("ask");
    for (const { id } of [ASK, PROJECT]) {
      const approval = await yesTo(id, { value: 5 });
      expect(await setSetting(id, 5, { ...o, approval })).toMatchObject({ written: true });
      expect(prefs()[id]).toBe(5);
    }
  });

  it("covers no other setting, value, project or reset, and isn't used up by them", async () => {
    const approval = await yesTo(KEPT, { value: 5 });
    const elsewhere = join(root, "other");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "project.json"), TEXT);
    for (const r of [
      await setSetting(KEPT, 6, { ...o, approval }),
      await setSetting(KEPT, 5, { ...o, approval, projectDir: elsewhere }),
      await setSetting("kinetic.output.reportIncludeOutput", true, { ...o, approval }),
      await resetSetting(KEPT, { ...o, approval }),
    ])
      expect(refusal(r).code).toBe("setting.askFirst");
    expect(await setSetting(KEPT, 5, { ...o, approval })).toMatchObject({ written: true });
  });

  it("covers one setting of two alike, the value it was asked about, and the words asked", async () => {
    const [one, two] = ["Output", "System"].map((x) => `kinetic.output.reportInclude${x}`) as [
      string,
      string,
    ];
    const refused = async (id: string, value: unknown, more: object) =>
      expect(refusal(await setSetting(id, value, { ...o, ...more })).code).toBe("setting.askFirst");
    const approval = await yesTo(one, { value: true });
    await refused(two, true, { approval });
    await refused(one, true, { approval, says: "something else" });
    expect(await setSetting(one, true, { ...o, approval })).toMatchObject({ written: true });
    const late = await yesTo(one, { value: false });
    store(keyed({}));
    await refused(one, false, { approval: late });
  });

  it.each([
    ["blocked", "agentAccess.blocked"],
    ["nonsense", "agentAccess.unreadable"],
  ])("never turns %s into yes, also when the row changed since", async (level, code) => {
    editing("ask");
    for (const { id } of [ASK, PROJECT]) {
      const approval = await yesTo(id, { value: 5 });
      editing(level);
      expect(refusal(await setSetting(id, 5, { ...o, approval })).code).toBe(code);
      expect(refusal(await checkSetting(id, { value: 5 }, o)).code).toBe(code);
      editing("ask");
    }
    expect(readFileSync(join(o.projectDir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("never opens what is closed to agents: each Agents row, however it is written", async () => {
    editing("ask");
    const { state } = approvals.ask("?", "call", {});
    const approval = approvals.read(state, "call") ?? undefined;
    const given = { ...o, ...(approval ? { approval } : {}) };
    for (const { id } of Object.values(AGENT_ACCESS_SETTINGS)) {
      for (const r of [
        await setSetting(id, "allowed", given),
        await resetSetting(id, given),
        await checkSetting(id, { value: "allowed" }, o),
        await checkSetting(id, null, o),
      ])
        expect(refusal(r).code).toBe("setting.blocked");
      for (const other of [
        id.toUpperCase(),
        ` ${id}`,
        `${id} `,
        `${id}.`,
        id.replace(".", "\u2024"),
      ])
        for (const r of [
          await setSetting(other, "allowed", given),
          await resetSetting(other, given),
          await checkSetting(other, null, o),
        ])
          expect(refusal(r).code).toBe("setting.unknown");
    }
    expect(json(appFile()).values).toEqual({ [AGENT_ACCESS_SETTINGS.editing.id]: "ask" });
  });

  it("the Agents rows in a project's files count for nothing", async () => {
    editing("blocked");
    const rows = { [AGENT_ACCESS_SETTINGS.editing.id]: "allowed" };
    mkdirSync(join(o.projectDir, ".kinetic"));
    writeFileSync(join(o.projectDir, ".kinetic", "prefs.json"), keyed(rows));
    writeFileSync(
      join(o.projectDir, "project.json"),
      JSON.stringify({ ...exampleProject(), prefs: rows }),
    );
    expect(refusal(await setSetting(PROJECT.id, 5, o)).code).toBe("agentAccess.blocked");
  });

  it("covers no value stored while the write waits for the lock: it asks again", async () => {
    const report = "kinetic.output.reportIncludeOutput";
    const localFolder = join(o.projectDir, ".kinetic");
    mkdirSync(localFolder);
    mkdirSync(o.userDataDir);
    const doc = { ...exampleProject(), prefs: { [ASK.id]: 8 } };
    for (const [id, value, folder, file, text] of [
      [report, true, o.userDataDir, appFile(), keyed({ [report]: false })],
      [KEPT, 5, o.projectDir, join(localFolder, "prefs.json"), keyed({ [KEPT]: 20 })],
      [ASK.id, 5, o.projectDir, join(o.projectDir, "project.json"), JSON.stringify(doc)],
    ] as const) {
      const approval = await yesTo(id, { value });
      const used = Promise.withResolvers<void>();
      const use = approval.use.bind(approval);
      approval.use = (exact) => {
        used.resolve();
        return use(exact);
      };
      const { written } = await withWriteLock(folder, async () => {
        const written = setSetting(id, value, { ...o, approval });
        await used.promise;
        writeFileSync(file, text);
        return { written };
      });
      expect(refusal(await written).code, id).toBe("setting.askFirst");
      expect(readFileSync(file, "utf8"), id).toBe(text);
    }
  });

  it("a row set to Blocked while the write waits writes nothing", async () => {
    editing("ask");
    const approval = await yesTo(PROJECT.id, { value: 5 });
    let reached = () => {};
    const waits = new Promise<void>((resolve) => {
      reached = resolve;
    });
    // the snapshot is taken right before the wait for the lock
    const mkdir: FileIo["mkdir"] = async (path, recursive) => {
      await REAL_IO.mkdir(path, recursive);
      reached();
    };
    const { written } = await withWriteLock(o.projectDir, async () => {
      const written = setSetting(PROJECT.id, 5, { ...o, approval, io: { mkdir } });
      await waits;
      editing("blocked");
      return { written };
    });
    expect(refusal(await written).code).toBe("agentAccess.blocked");
    expect(readFileSync(join(o.projectDir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("a no of the caller's own, also one that comes while the write waits, writes nothing", async () => {
    const no = { code: "test.no", message: say`No.`, fix: say`None.` };
    for (const id of [RANGE, PROJECT.id])
      for (const answers of [[no], ...(id === RANGE ? [] : [[null, no]])]) {
        const left = [...answers];
        const allowed = async () => left.shift() ?? null;
        const r = await setSetting(id, id === RANGE ? { in: 1, out: 5 } : 5, { ...o, allowed });
        expect(r).toEqual({ ok: false, refusal: expect.objectContaining(no) });
        expect(left).toEqual([]);
      }
    expect(existsSync(join(o.projectDir, ".kinetic", "prefs.json"))).toBe(false);
    expect(readFileSync(join(o.projectDir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("a call that was stopped writes nothing", async () => {
    const signal = AbortSignal.abort();
    for (const id of [UI_SCALE, RANGE, PROJECT.id]) {
      const value = id === UI_SCALE ? 1.5 : id === RANGE ? null : 5;
      await expect(setSetting(id, value, { ...o, signal })).rejects.toThrow("aborted");
    }
    expect(existsSync(appFile())).toBe(false);
    expect(existsSync(join(o.projectDir, ".kinetic", "prefs.json"))).toBe(false);
    expect(readFileSync(join(o.projectDir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("nothing is asked about what would be refused anyway", async () => {
    const code = async (id: string, change: Change) =>
      refusal(await checkSetting(id, change, o)).code;
    expect(await code(KEPT, { value: 0 })).toBe("setting.badValue");
    expect(await code("kinetic.no.such", { value: 0 })).toBe("setting.unknown");
    expect(await code(EDITOR, { value: "vim" })).toBe("setting.blocked");
    const report = "kinetic.output.reportIncludeOutput";
    store("{}", "settings.json.pending");
    expect(await code(report, { value: true })).toBe("setting.busy");
    store("{ nope");
    expect(await code(report, { value: true })).toBe("setting.fileUnusable");
    rmSync(appFile("settings.json.pending"));
    store(keyed({}));
    writeFileSync(join(o.projectDir, "project.json"), "{ nope");
    expect(await code(ASK.id, { value: 5 })).toBe("setting.projectUnusable");
    const free = await checkSetting(UI_SCALE, { value: 1.5 }, { ...o, userDataDir: root });
    expect(free).toMatchObject({ ok: true, was: { value: 1, stored: false } });
    expect(free).not.toHaveProperty("asks");
  });

  it("an edit of project.json that its write would refuse is refused before it is asked", async () => {
    const doc = { ...exampleProject(), prefs: "none" };
    writeFileSync(join(o.projectDir, "project.json"), JSON.stringify(doc));
    const write = refusal(await setSetting(PROJECT.id, 5, o)).code;
    expect(refusal(await checkSetting(ASK.id, { value: 5 }, o)).code).toBe(write);
  });

  it("only the server's own files have to do with approvals; the command line can't pass one", () => {
    const src = fileURLToPath(new URL("../../src/", import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("main/mcp/"));
    expect(files).toContain("main/cli-settings.ts");
    const told = files.filter((f) => /\bapprovals?\b/i.test(readFileSync(join(src, f), "utf8")));
    expect(told).toEqual(["main/agent-settings.ts"]);
    // it only takes one
    const text = readFileSync(join(src, "main/agent-settings.ts"), "utf8");
    expect(text.match(/^import .*approval.*$/gm)).toEqual([
      'import type { Approval } from "./mcp/approval.js";',
    ]);
  });
});

describe("the value a write replaced", () => {
  it("is what was stored, or the default, marked as not stored", async () => {
    for (const [id, one, two] of [
      [UI_SCALE, 1.2, 1.5],
      [RANGE, { in: 1, out: 5 }, { in: 2, out: 6 }],
      [PROJECT.id, 4, 5],
    ] as const) {
      const fallback = o.settings.find((d) => d.id === id)?.default;
      const none = { before: { value: fallback, stored: false } };
      expect(await setSetting(id, one, o), id).toMatchObject(none);
      expect(await setSetting(id, two, o), id).toMatchObject({
        before: { value: one, stored: true },
      });
      expect(await resetSetting(id, o), id).toMatchObject({ before: { value: two, stored: true } });
      expect(await resetSetting(id, o), id).toMatchObject({ written: false, ...none });
    }
  });

  it("is another process's, written while this one waited", async () => {
    store(keyed({ [UI_SCALE]: 1.1 }));
    await setSetting(RANGE, { in: 1, out: 5 }, o);
    await setSetting(PROJECT.id, 4, o);
    const file = join(o.projectDir, "project.json");
    /** Runs the write once it has read its file, with `other` written by then. */
    const after = async (
      path: string,
      other: () => void,
      run: (io: Partial<FileIo>) => unknown,
    ) => {
      let read = false;
      const readFile: FileIo["readFile"] = async (p) => {
        const bytes = await REAL_IO.readFile(p);
        if (!read && p === path) {
          read = true;
          other();
        }
        return bytes;
      };
      return run({ readFile });
    };
    const user = await after(
      appFile(),
      () => store(keyed({ [UI_SCALE]: 1.3 })),
      (io) => setSetting(UI_SCALE, 1.5, { ...o, io }),
    );
    expect(user).toMatchObject({ written: true, before: { value: 1.3, stored: true } });
    const local = join(o.projectDir, ".kinetic", "prefs.json");
    const range = await after(
      local,
      () => writeFileSync(local, keyed({ [RANGE]: { in: 3, out: 7 } })),
      (io) => setSetting(RANGE, null, { ...o, io }),
    );
    expect(range).toMatchObject({ before: { value: { in: 3, out: 7 }, stored: true } });
    const doc = json(file);
    doc.prefs[PROJECT.id] = 9;
    const pref = await after(
      file,
      () => writeFileSync(file, JSON.stringify(doc)),
      (io) => resetSetting(PROJECT.id, { ...o, io }),
    );
    expect(pref).toMatchObject({ before: { value: 9, stored: true } });
  });

  describe("when nothing was stored and the app stores one while a reset starts", () => {
    const local = () => join(o.projectDir, ".kinetic", "prefs.json");
    /** Stores `values` as the app does, right after the first look found no file. */
    const meanwhile = (values: Record<string, unknown>): Partial<FileIo> => {
      let looked = false;
      return {
        async readFile(path) {
          try {
            return await REAL_IO.readFile(path);
          } finally {
            if (path === local() && !looked) {
              looked = true;
              mkdirSync(join(o.projectDir, ".kinetic"), { recursive: true });
              writeFileSync(path, keyed(values));
            }
          }
        },
      };
    };

    it("the reset removes it and says so (#504)", async () => {
      const range = { in: 3, out: 7 };
      const io = meanwhile({ [RANGE]: range, "acme.a.b": 1 });
      expect(await resetSetting(RANGE, { ...o, io })).toMatchObject({
        written: true,
        before: { value: range, stored: true },
      });
      expect(json(local()).values).toEqual({ "acme.a.b": 1 });
    });

    it("a yes given while nothing was stored doesn't cover it", async () => {
      const approvals = new Approvals();
      const check = await checkSetting(KEPT, null, o);
      if (!check.ok || !check.asks) throw new Error("asks nothing");
      const approval = approvals.read(approvals.ask("?", "call", check.asks.exact).state, "call");
      if (!approval) throw new Error("no approval");
      const io = meanwhile({ [KEPT]: 20 });
      expect(refusal(await resetSetting(KEPT, { ...o, io, approval })).code).toBe(
        "setting.askFirst",
      );
      expect(json(local()).values).toEqual({ [KEPT]: 20 });
    });

    it("a reset with nothing to remove leaves the file as it is", async () => {
      expect(await resetSetting(RANGE, o)).toMatchObject({ written: false });
      expect(existsSync(local())).toBe(false);
      const text = keyed({ "acme.a.b": 1 });
      mkdirSync(join(o.projectDir, ".kinetic"), { recursive: true });
      writeFileSync(local(), text);
      const r = await resetSetting(RANGE, o);
      expect(r).toMatchObject({ written: false });
      expect(r).not.toHaveProperty("note");
      expect(readFileSync(local(), "utf8")).toBe(text);
    });
  });
});

describe("list", () => {
  it("has every setting; project ones have a value only with a project", async () => {
    const { projectDir: _, ...without } = o;
    const bare = await listSettings(without);
    expect(bare.settings.map((s) => s.id)).toEqual(o.settings.map((d) => d.id));
    expect(bare.settings.find((s) => s.id === RANGE)).toMatchObject({ noValue: "needsProject" });
    expect(bare.unreadable).toEqual([]);
    const full = await listSettings(o);
    expect(full.settings.find((s) => s.id === RANGE)).toMatchObject({ value: null });
  });

  it("one file that can't be read costs only its own values, and says why", async () => {
    store("{ nope");
    const r = await listSettings(o);
    expect(r.settings.find((s) => s.id === UI_SCALE)).toMatchObject({ noValue: "unreadable" });
    expect(r.settings.find((s) => s.id === RANGE)).toMatchObject({ value: null });
    expect(r.unreadable.map((x) => x.code)).toEqual(["setting.fileUnusable"]);
  });

  const threads = made("kinetic.video.threads", "machine", "allowed");
  const pending = (id: string, value: number) =>
    JSON.stringify({ id: "x", set: { [id]: value }, removed: [] });
  it.each([
    ["settings.json", UI_SCALE, 1.5, 2],
    ["machine.json", threads.id, 4, 6],
  ] as const)("withholds values while %s has pending changes", async (name, id, old, next) => {
    o.settings = [...o.settings, threads];
    const saved = keyed({ [id]: old });
    const waiting = `${name}.pending`;
    store(saved, name);
    store(pending(id, next), waiting);

    const busy = refusal(await getSetting(id, o));
    expect(busy.code).toBe("setting.busy");
    expect(busy.message).toContain(name);
    const { settings, unreadable } = await listSettings(o);
    expect(unreadable).toEqual([busy]);
    const row = settings.find((s) => s.id === id);
    expect(row).toMatchObject({ noValue: "unreadable" });
    expect(row).not.toHaveProperty("value");
    expect(settings.find((s) => s.id === RANGE)).toMatchObject({ value: null });
    expect(settings.find((s) => s.id === EDITOR)).toMatchObject({ noValue: "blocked" });
    expect(readdirSync(o.userDataDir).sort()).toEqual([name, waiting]);
    expect(readFileSync(appFile(name), "utf8")).toBe(saved);
    expect(readFileSync(appFile(waiting), "utf8")).toBe(pending(id, next));
  });

  it.each([
    ["creates", "ok"],
    ["applies", "ok"],
    ["creates", "EIO"],
    ["applies", "EACCES"],
  ] as const)(
    "withholds the old value if the app %s pending changes during the read (check: %s)",
    async (action, check) => {
      o.settings = [threads];
      const name = "machine.json";
      const waiting = `${name}.pending`;
      store(keyed({ [threads.id]: 4 }), name);
      if (action === "applies") store(pending(threads.id, 6), waiting);
      const readFile: FileIo["readFile"] = async (path, limit) => {
        const bytes = await REAL_IO.readFile(path, limit);
        if (path !== appFile(name)) return bytes;
        if (action === "creates") store(pending(threads.id, 6), waiting);
        else {
          store(keyed({ [threads.id]: 6 }), name);
          rmSync(appFile(waiting));
        }
        return bytes;
      };
      const lstat = check === "ok" ? REAL_IO.lstat : failPending(check);
      const busy = refusal(await getSetting(threads.id, { ...o, io: { readFile, lstat } }));
      expect(busy.code).toBe("setting.busy");
      expect(JSON.stringify(busy)).not.toContain("private-io");
      if (action === "applies")
        expect(await getSetting(threads.id, o)).toMatchObject({ setting: { value: 6 } });
    },
  );

  it("still reports a blocked setting or unusable file before pending changes", async () => {
    store("{}", "settings.json.pending");
    store("{ nope");
    expect(refusal(await getSetting(ACCESS.id, o)).code).toBe("setting.blocked");
    expect(refusal(await getSetting(UI_SCALE, o)).code).toBe("setting.fileUnusable");
    store(JSON.stringify({ version: 1, uiScale: 1.5 }));
    expect(refusal(await getSetting(UI_SCALE, o)).code).toBe("setting.fileNotReady");
  });

  it("a stored value that can't be used: the default, marked bad", async () => {
    store(keyed({ [UI_SCALE]: 99 }));
    expect(await getSetting(UI_SCALE, o)).toMatchObject({
      setting: { value: 1, stored: true, bad: true },
    });
  });
});

describe("refusals", () => {
  it("a stored value that can't be used is neither replaced nor reset", async () => {
    const local = join(o.projectDir, ".kinetic", "prefs.json");
    mkdirSync(join(o.projectDir, ".kinetic"));
    mkdirSync(o.userDataDir);
    const doc = { ...exampleProject(), prefs: { [PROJECT.id]: "lots" } };
    o.settings = [...CORE_SETTINGS, PROJECT];
    for (const [id, value, file, text] of [
      [UI_SCALE, 1.5, appFile(), keyed({ [UI_SCALE]: 99 })],
      [RANGE, { in: 1, out: 5 }, local, keyed({ [RANGE]: { in: 9, out: 3 } })],
      [PROJECT.id, 5, join(o.projectDir, "project.json"), JSON.stringify(doc)],
    ] as const) {
      writeFileSync(file, text);
      for (const r of [
        await checkSetting(id, { value }, o),
        await setSetting(id, value, o),
        await resetSetting(id, o),
      ])
        expect(refusal(r).code, id).toBe("setting.storedUnusable");
      expect(readFileSync(file, "utf8"), id).toBe(text);
    }
  });

  it("an unknown id gives the near ones", async () => {
    for (const id of ["kinetic.appearance.uiscal", "uiScale", "x".repeat(5000)]) {
      const r = refusal(await setSetting(id, 1, o));
      expect(r).toMatchObject({ code: "setting.unknown", field: "id" });
      if (id.length < 100) expect((r.accepted as string[])[0]).toBe(UI_SCALE);
    }
  });

  it("the nearest of them first", async () => {
    const r = refusal(await setSetting("kinetic.project.snapshotKept", 1, o));
    expect((r.accepted as string[])[0]).toBe(KEPT);
  });

  it("a wrong value gives what is accepted, from the setting's schema", async () => {
    expect(refusal(await setSetting(UI_SCALE, 5, o))).toMatchObject({
      code: "setting.badValue",
      field: "value",
      accepted: { type: "number", min: 0.8, max: 2, step: 0.01 },
    });
    expect(refusal(await setSetting("kinetic.editing.timeFormat", "hours", o)).accepted).toEqual({
      type: "enum",
      values: ["seconds", "timecode", "frames"],
    });
    const range = refusal(await setSetting(RANGE, { in: 9, out: 3 }, o));
    expect(JSON.stringify(range.accepted)).toContain('"out"');
    expect(refusal(await setSetting(UI_SCALE, undefined, o)).code).toBe("setting.badValue");
    expect(existsSync(appFile())).toBe(false);
  });

  it("a check's message is in words, never a strings key", async () => {
    const def = defineSetting({
      ...made("acme.video.word", "user", "allowed"),
      kind: { type: "string", maxLength: 9 },
      default: "ok",
      check: (v: string) => (v === "ok" ? undefined : "settings.editing.editorCommand.fileMissing"),
    } as AnySettingDef);
    o.settings = [def];
    expect(refusal(await setSetting(def.id, "no", o)).message).not.toContain("fileMissing");
  });

  it("a project setting without a project, or with a folder that is none", async () => {
    const { projectDir: _, ...without } = o;
    for (const id of [PROJECT.id, RANGE]) {
      expect(refusal(await getSetting(id, without)).code).toBe("setting.needsProject");
      const r = refusal(await getSetting(id, { ...o, projectDir: root }));
      expect(r.code).toBe("setting.notAProject");
    }
    expect(refusal(await setSetting(RANGE, null, { ...o, projectDir: root })).code).toBe(
      "setting.notAProject",
    );
    expect(existsSync(join(root, ".kinetic"))).toBe(false);
  });

  it("a full disk is a refusal with its code, and the old file stays", async () => {
    store(keyed({ [UI_SCALE]: 1.5 }));
    const rename = async () => {
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    };
    const r = refusal(await setSetting(UI_SCALE, 1.2, { ...o, io: { rename } }));
    expect(r).toMatchObject({ code: "setting.writeFailed", errno: "ENOSPC" });
    expect(json(appFile()).values).toEqual({ [UI_SCALE]: 1.5 });
  });
});

describe("files the app has yet to look after are never written", () => {
  const unchanged = async (code: string) => {
    const before = readdirSync(o.userDataDir).map((n) => [n, readFileSync(appFile(n), "utf8")]);
    expect(refusal(await setSetting(UI_SCALE, 1.2, o)).code).toBe(code);
    const after = readdirSync(o.userDataDir).filter((n) => n !== ".kinetic");
    expect(after.map((n) => [n, readFileSync(appFile(n), "utf8")])).toEqual(before);
  };

  it("a v1 file, which the next start migrates", async () => {
    store(JSON.stringify({ version: 1, uiScale: 1.5 }));
    await unchanged("setting.fileNotReady");
    expect(refusal(await getSetting(UI_SCALE, o)).code).toBe("setting.fileNotReady");
  });

  it("a v1 file that appears once the write is under way", async () => {
    store(keyed({}));
    const v1 = JSON.stringify({ version: 1, uiScale: 1.5 });
    const mkdir: FileIo["mkdir"] = async (path, recursive) => {
      store(v1);
      await REAL_IO.mkdir(path, recursive);
    };
    const r = refusal(await setSetting(UI_SCALE, 1.2, { ...o, io: { mkdir } }));
    expect(r.code).toBe("setting.fileNotReady");
    expect(readFileSync(appFile(), "utf8")).toBe(v1);
  });

  it("no file beside one an old build set aside, which the next start puts back", async () => {
    store(keyed({ [UI_SCALE]: 1.5 }), "settings.json.bad");
    await unchanged("setting.fileNotReady");
  });

  it("a damaged file, which the next start repairs from its backup", async () => {
    store("{ nope");
    await unchanged("setting.fileUnusable");
  });

  it("changes the app saved beside a held file, which the next start puts on top", async () => {
    store(keyed({}));
    store(
      JSON.stringify({ version: 1, id: "x", set: { [UI_SCALE]: 2 }, removed: [] }),
      "settings.json.pending",
    );
    await unchanged("setting.busy");
  });

  it("keeps both files and asks nothing when checking for pending changes fails", async () => {
    store(keyed({ [UI_SCALE]: 1.5 }));
    store(
      JSON.stringify({ id: "x", set: { [UI_SCALE]: 2 }, removed: [] }),
      "settings.json.pending",
    );
    o.io = { lstat: failPending("EBUSY") };
    await unchanged("setting.busy");
    const check = await checkSetting("kinetic.output.reportIncludeOutput", { value: true }, o);
    expect(refusal(check).code).toBe("setting.busy");
  });

  it("a damaged prefs.json of a project stays as it is", async () => {
    const prefs = join(o.projectDir, ".kinetic", "prefs.json");
    mkdirSync(join(o.projectDir, ".kinetic"));
    writeFileSync(prefs, "{ nope");
    expect(refusal(await setSetting(RANGE, null, o)).code).toBe("setting.prefsUnusable");
    expect(readFileSync(prefs, "utf8")).toBe("{ nope");
  });
});

describe("beside the open app and other agents", () => {
  it("a newer version's file keeps its version, its unknown ids and its fields", async () => {
    store(JSON.stringify({ version: 9, values: { "kinetic.new.thing": [1] }, extra: 1 }));
    expect(await setSetting(UI_SCALE, 1.2, o)).toMatchObject({ ok: true });
    expect(json(appFile())).toEqual({
      version: 9,
      values: { "kinetic.new.thing": [1], [UI_SCALE]: 1.2 },
      extra: 1,
    });
  });

  it("the app's saves and several agents' at once all land", async () => {
    store(keyed({}));
    const app = (await KeyedFile.load(o.userDataDir, "settings.json")).file;
    await Promise.all([
      setSetting(UI_SCALE, 1.2, o),
      app.set("app.a.one", 1),
      setSetting("kinetic.appearance.paletteRows", 9, o),
      app.set("app.a.two", 2),
      setSetting("kinetic.output.runSizeMb", 5, o),
    ]);
    await app.set("app.a.three", 3);
    expect(json(appFile()).values).toEqual({
      [UI_SCALE]: 1.2,
      "kinetic.appearance.paletteRows": 9,
      "kinetic.output.runSizeMb": 5,
      "app.a.one": 1,
      "app.a.two": 2,
      "app.a.three": 3,
    });
  });
});

describe("the command's text and JSON (cli-settings.ts)", () => {
  it("reports a failed pending check once, without the raw error or any affected value", async () => {
    store(keyed({ [UI_SCALE]: 1.5 }));
    store("{}", "settings.json.pending");
    const list = await runSettings({ action: "list" }, { ...o, io: { lstat: failPending("EIO") } });
    expect(list).toMatchObject({ ok: true, json: { unreadable: [{ code: "setting.busy" }] } });
    expect(list.text).toContain("can't check");
    expect(JSON.stringify(list)).not.toContain("private-io");
    expect(list.ok && list.json.settings).toContainEqual(
      expect.objectContaining({ id: UI_SCALE, noValue: "unreadable" }),
    );
  });

  it("takes choices and text as they are, the rest as JSON", () => {
    const def = (id: string) => CORE_SETTINGS.find((d) => d.id === id);
    expect(valueFromText(def(EDITOR), "true")).toBe("true");
    expect(valueFromText(def("kinetic.appearance.language"), "en")).toBe("en");
    expect(valueFromText(def(UI_SCALE), "1.25")).toBe(1.25);
    expect(valueFromText(def(RANGE), "null")).toBe(null);
    expect(valueFromText(def(UI_SCALE), "big")).toBe("big");
  });

  it("list, get, set, reset and a refusal, in both forms", async () => {
    const list = await runSettings({ action: "list" }, o);
    expect(list.ok && list.json.settings).toHaveLength(o.settings.length);
    expect(list.text).toContain(`${EDITOR} = (closed to agents)`);
    const set = await runSettings({ action: "set", id: UI_SCALE, value: "1.25" }, o);
    expect(set).toMatchObject({
      json: { setting: { value: 1.25 }, written: true, restart: false },
    });
    expect(set.text).toContain(`${UI_SCALE} = 1.25`);
    expect(set).toMatchObject({ json: { before: { value: 1, stored: false } } });
    expect(set.text).toContain("Before: 1 (default)");
    const get = await runSettings({ action: "get", id: UI_SCALE }, o);
    expect(get).toMatchObject({ json: { setting: { value: 1.25, stored: true } } });
    const pref = await runSettings({ action: "set", id: PROJECT.id, value: "4" }, o);
    expect(pref).toMatchObject({
      json: { snapshot: { path: expect.stringContaining(".kinetic/") } },
    });
    const reset = await runSettings({ action: "reset", id: UI_SCALE }, o);
    expect(reset.text).toContain("(default)");
    const no = await runSettings({ action: "set", id: UI_SCALE, value: "big" }, o);
    expect(no).toMatchObject({ ok: false, refusal: { code: "setting.badValue" } });
    expect(no.text).toMatch(/Refused \(setting\.badValue\).*Accepted: .*Fix: /s);
  });
});
