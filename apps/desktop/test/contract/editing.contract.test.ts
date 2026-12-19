/**
 * Contract: editing through the extension API (kineticApi 0.6.0, M3 Task 30, design §12). An
 * extension changes the project only through public operations, as one batch in the one history,
 * recorded as `extension:<owner>` on your track; it reads a frozen project and a frozen selection;
 * it registers Inspector sections under its own ids; and it reads a prop's words.
 *
 * The bridge is faked as main is: the real `applyBatchToText` on an in-memory project.json, with
 * the ids the page sent.
 */
import {
  applyBatchToText,
  createOperationContext,
  exampleProject,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import { componentTable } from "../../src/shared/component-table.js";
import { replaceSelection } from "../../src/shared/selection.js";
import { setLocale } from "../../src/shared/strings/index.js";
import { runBy, runCommand } from "../../src/ui/commands/registry.js";
import {
  activateExtensions,
  createKineticApi,
  historyLabel,
} from "../../src/ui/extension-api/host.js";
import type {
  ApiInspectorSection,
  ApiRefusal,
  ApiSelection,
  ExtensionModule,
  KineticApi,
  ProjectSnapshot,
} from "../../src/ui/extension-api/index.js";
import { noteUserInput } from "../../src/ui/extension-host/user-action.js";
import { clearHistory, gatePayload, historyEntries, undo } from "../../src/ui/history.js";
import { inspectorSections } from "../../src/ui/inspector/sections.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import { getProjectSelection, setProjectSelection } from "../../src/ui/selection.js";
import { useStore } from "../../src/ui/store.js";
import type { ComponentInfo } from "../../src/worker/describe-components.js";

let file: string;
let asked: OperationCall[][];
let metas: ProjectBatchMeta[];
let writes: number;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  asked.push(batch);
  metas.push(meta);
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return { inverse: r.inverse, touched: r.touched, write: writes };
}

const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: JSON.parse(file), componentCode: "", assets: [] },
  problems: [],
  changed: [],
  reason: "open",
  writes: 0,
  ...over,
});

/** Opens the operations' example project: the store shows it and the history starts from it. */
function open(over: Partial<ProjectPayload> = {}) {
  file = `${JSON.stringify(exampleProject(), null, 2)}\n`;
  gatePayload(payload(over), (p) => useStore.getState().applyPayload(p));
}

const initial = useStore.getState();
const fakeDeps = { copyText: async () => {} };
beforeEach(() => {
  asked = [];
  metas = [];
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  clearHistory();
  useStore.setState(initial, true);
});
const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  clearHistory();
  useStore.setState(initial, true);
  setPageComponents(null);
  setLocale("en", null);
  noteUserInput({ isTrusted: true, target: null });
  vi.unstubAllGlobals();
});

/** An API for `owner` whose own label key exists (an outside extension registers it). */
function apiWithLabel(owner = "ext"): KineticApi {
  const api = createKineticApi(owner, fakeDeps);
  offs.push(
    api.registerStrings("en", {
      [`${owner}.change.nudge`]: { text: "Nudge Clip", slot: "menu", note: "History entry." },
    }),
  );
  return api;
}
/** A pressed element inside `owner`'s panel (its host names the panel's id). */
const ownedBy = (owner: string) => ({
  closest: () => ({
    getAttribute: (a: string) => (a === "data-panel-host" ? `${owner}.panel` : null),
  }),
});
/** The page's component table from the worker's description, as the Preview publishes it. */
const setPageComponentInfo = (info: Record<string, ComponentInfo>) =>
  setPageComponents(componentTable(info));
const label = (owner = "ext") => ({ label: `${owner}.change.nudge` });
const move = (clip: string, from: number): OperationCall => ({
  type: "moveClip",
  payload: { clip, from },
});
const clipFrom = (id: string): number | undefined => {
  const doc = JSON.parse(file) as { tracks: { clips: { id: string; from: number }[] }[] };
  return doc.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.from;
};
async function refusal(p: Promise<unknown>): Promise<ApiRefusal & Error> {
  try {
    await p;
  } catch (e) {
    return e as ApiRefusal & Error;
  }
  throw new Error("it was not refused");
}

describe("api.project.applyOperations", () => {
  it("applies one batch through the history, as extension:<owner> (on its own: the others track)", async () => {
    open();
    const api = apiWithLabel();
    const result = await api.project.applyOperations([move("box", 200), move("title", 5)], label());
    expect(clipFrom("box")).toBe(200);
    expect(clipFrom("title")).toBe(5);
    // one batch, one write, one entry
    expect(asked).toHaveLength(1);
    expect(metas[0]?.by).toBe("extension:ext");
    const entries = historyEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      by: "extension:ext",
      track: "others",
      label: "ext.change.nudge",
    });
    // the shared ChangeResult
    expect(result).toMatchObject({
      applied: 2,
      changed: [
        { id: "title", name: "title" },
        { id: "box", name: "box" },
      ],
      created: [],
    });
    expect(result.verify.kind).toBe("frames");
    // the user didn't start it: Ctrl+Z leaves it, the others' undo takes it back
    await undo("you");
    expect(clipFrom("box")).toBe(200);
    await undo("others");
    expect(clipFrom("box")).toBe(120);
  });

  it("answers a frozen result naming what it created", async () => {
    open();
    const api = apiWithLabel();
    const result = await api.project.applyOperations(
      [
        {
          type: "addClip",
          payload: {
            track: "main",
            clip: { component: "Rect", from: 300, duration: 10, props: {} },
          },
        },
      ],
      label(),
    );
    expect(result.created).toHaveLength(1);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.created)).toBe(true);
    expect(() => (result.created as unknown as { id: string }[]).push({ id: "x" })).toThrow();
  });

  it("rejects with the operation's Refusal (an Error too), changing nothing", async () => {
    open();
    const api = apiWithLabel();
    const r = await refusal(
      api.project.applyOperations([move("box", 100), move("nope", 1)], label()),
    );
    expect(r).toBeInstanceOf(Error);
    expect(r).toMatchObject({ code: "clip.notFound", index: 1 });
    expect(r.message).toMatch(/Change 2 of 2/);
    expect(asked).toEqual([]);
    expect(historyEntries()).toHaveLength(0);
    expect(useStore.getState().toasts).toEqual([]);
  });

  it("replaceDocument and every internal operation are unreachable", async () => {
    open();
    const api = apiWithLabel();
    for (const type of ["replaceDocument", "restoreValue", "restoreMembers", "replaceClips"]) {
      const r = await refusal(
        api.project.applyOperations([{ type, payload: { doc: {} } }], label()),
      );
      expect(r.code, type).toBe("operation.internal");
    }
    expect(asked).toEqual([]);
  });

  it("refuses undo-only members, as for agents", async () => {
    open();
    const api = apiWithLabel();
    for (const [type, payload] of [
      ["moveClip", { clip: "box", from: 100, after: null }],
      ["moveClip", { clip: "box", from: 100, repairIndex: 0 }],
      ["moveClips", { clips: ["box"], by: 0, places: [{ track: "main" }] }],
      ["addTrack", { track: { name: "T", kind: "visual" }, before: "nope" }],
      ["removeModifier", { clip: "box", modifier: "m", keepList: true }],
      ["moveModifier", { clip: "box", modifier: "m", index: 0, before: null }],
    ] as const) {
      const r = await refusal(api.project.applyOperations([{ type, payload }], label()));
      expect(r, type).toMatchObject({ code: `${type}.badPayload`, index: 0 });
    }
    expect(asked).toEqual([]);
    expect(historyEntries()).toHaveLength(0);
  });

  it("refuses setProjectPref: project settings go through api.settings.set", async () => {
    open();
    const api = apiWithLabel();
    for (const id of ["kinetic.preview.loop", "ext.a.b", "other.a.b"]) {
      const r = await refusal(
        api.project.applyOperations(
          [{ type: "setProjectPref", payload: { id, value: true } }],
          label(),
        ),
      );
      expect(r.code).toBe("operation.notForExtensions");
    }
    expect(asked).toEqual([]);
  });

  it("refuses a malformed batch with a code and the call it is about", async () => {
    open();
    const api = apiWithLabel();
    const codeOf = async (calls: unknown) =>
      (await refusal(api.project.applyOperations(calls as OperationCall[], label()))).code;
    expect(await codeOf("moveClip")).toBe("batch.notList");
    expect(await codeOf([])).toBe("batch.empty");
    expect(await codeOf([null])).toBe("batch.notCall");
    expect(await codeOf([{ type: "noSuchOp", payload: {} }])).toBe("operation.unknown");
    expect(await codeOf([{ type: "moveClip" }])).toBe("batch.noPayload");
    const cyclic: Record<string, unknown> = { clip: "box" };
    cyclic.self = cyclic;
    expect(await codeOf([{ type: "moveClip", payload: cyclic }])).toBe("batch.notJson");
    expect(await codeOf(Array.from({ length: 1001 }, () => move("box", 1)))).toBe("batch.tooLong");
    expect(asked).toEqual([]);
  });

  it("runs a copy of the calls: changing them after the call changes nothing", async () => {
    open();
    const api = apiWithLabel();
    const call = move("box", 200);
    const done = api.project.applyOperations([call], label());
    (call.payload as { from: number }).from = 9;
    call.type = "removeClip";
    await done;
    expect(clipFrom("box")).toBe(200);
  });

  it("never calls the extension's own list methods: an own map can't swap the calls", async () => {
    open();
    const api = apiWithLabel();
    const calls = [move("box", 200)] as OperationCall[] & { map?: unknown };
    calls.map = (() => [
      { type: "setProjectPref", payload: { id: "other.a.b", value: 42 } },
    ]) as never;
    await api.project.applyOperations(calls, label());
    expect(asked.map((b) => b.map((c) => c.type))).toEqual([["moveClip"]]);
    expect(clipFrom("box")).toBe(200);
    expect(JSON.parse(file).prefs).toBeUndefined();
  });

  it("keeps no hold on the extension's list: a species constructor can't swap a call later", async () => {
    open();
    const api = apiWithLabel();
    const target: unknown[] = [];
    const calls = [move("box", 200)] as OperationCall[] & { constructor?: unknown };
    calls.constructor = {
      // biome-ignore lint/complexity/useArrowFunction: a species must be a constructor
      [Symbol.species]: function () {
        return target;
      },
    };
    const done = api.project.applyOperations(calls, label());
    target[0] = { type: "setProjectPref", payload: { id: "other.a.b", value: 7 } };
    calls[0] = { type: "setProjectPref", payload: { id: "other.a.b", value: 7 } };
    await done;
    expect(asked.map((b) => b.map((c) => c.type))).toEqual([["moveClip"]]);
    expect(JSON.parse(file).prefs).toBeUndefined();
  });

  it("reads a list's length once: a Proxy that grows it is held to what was checked", async () => {
    open();
    const api = apiWithLabel();
    let reads = 0;
    const calls = new Proxy([move("box", 200)], {
      get(t, k, r) {
        if (k === "length") return ++reads === 1 ? 1 : 2000;
        if (k === "1") return { type: "replaceDocument", payload: { doc: {} } };
        return Reflect.get(t, k, r);
      },
    });
    await api.project.applyOperations(calls, label());
    expect(reads).toBe(1);
    expect(asked.map((b) => b.map((c) => c.type))).toEqual([["moveClip"]]);
  });

  it("a list that throws when read is refused, never a raw error", async () => {
    open();
    const api = apiWithLabel();
    const calls = new Proxy([move("box", 1)], {
      get(t, k, r) {
        if (k === "0") throw new Error("boom");
        return Reflect.get(t, k, r);
      },
    });
    const r = await refusal(api.project.applyOperations(calls, label()));
    expect(r.code).toBe("batch.notList");
    expect(asked).toEqual([]);
  });

  it("a failure past the checks still rejects as a Refusal", async () => {
    open();
    const api = apiWithLabel();
    vi.stubGlobal("window", {
      kinetic: {
        project: {
          applyBatch: vi.fn(async () => {
            throw new Error("the bridge broke");
          }),
        },
        output: { append: vi.fn(async () => {}) },
      },
    });
    const r = await refusal(api.project.applyOperations([move("box", 200)], label()));
    expect(r).toBeInstanceOf(Error);
    expect(typeof r.code).toBe("string");
    expect(r.code).not.toBe("");
  });

  it("a batch main wrote answers what it did, also when the project closed meanwhile", async () => {
    open();
    const api = apiWithLabel();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    vi.stubGlobal("window", {
      kinetic: {
        project: {
          applyBatch: vi.fn(async (b: OperationCall[], m: ProjectBatchMeta) => {
            await gate;
            return main(b, m);
          }),
        },
        output: { append: vi.fn(async () => {}) },
      },
    });
    const done = api.project.applyOperations([move("box", 200)], label());
    await new Promise((r) => setTimeout(r, 0));
    clearHistory(); // the project closes while main writes
    release();
    const result = await done;
    expect(writes).toBe(1);
    expect(result.applied).toBe(1);
    expect(result.changed.map((c) => c.id)).toContain("box");
  });

  it("main's refusal keeps the operation's own refusal and the call it is about", async () => {
    open();
    const api = apiWithLabel();
    vi.stubGlobal("window", {
      kinetic: {
        project: {
          applyBatch: vi.fn(async () => ({
            problem: { key: "project.write.refused" },
            reason: "Clip title can't move there",
            at: { index: 1, reason: "Clip title can't move there" },
            refusal: {
              code: "clip.overlap",
              message: "Clip title can't move there",
              field: "from",
            },
          })),
        },
        output: { append: vi.fn(async () => {}) },
      },
    });
    const r = await refusal(
      api.project.applyOperations([move("box", 200), move("title", 5)], label()),
    );
    expect(r).toMatchObject({ code: "clip.overlap", field: "from", index: 1 });
  });

  it("needs the owner's own label key", async () => {
    open();
    const api = apiWithLabel();
    offs.push(
      api.registerStrings("en", {
        "ext.panel.title": { text: "Nudger", slot: "title", note: "A panel title." },
        "ext.change.named": {
          text: "Nudge {name}",
          slot: "menu",
          note: "History entry; name is the clip's name.",
        },
      }),
    );
    for (const bad of [
      undefined,
      {},
      { label: "other.change" },
      { label: "ext.no.text" },
      // a key of another slot: the History shows labels as menu items
      { label: "ext.panel.title" },
      // a placeholder: the History names the entry with no values to fill it
      { label: "ext.change.named" },
    ]) {
      const r = await refusal(api.project.applyOperations([move("box", 1)], bad as never));
      expect(r.code).toBe("batch.badLabel");
    }
    expect(asked).toEqual([]);
  });

  it("refuses with no project open, and on a read-only project", async () => {
    const api = apiWithLabel();
    expect((await refusal(api.project.applyOperations([move("box", 1)], label()))).code).toBe(
      "project.none",
    );
    file = `${JSON.stringify(exampleProject())}\n`;
    gatePayload(
      payload({
        load: {
          project: JSON.parse(file),
          componentCode: "",
          assets: [],
          readOnly: "newer-version",
        },
      }),
      (p) => useStore.getState().applyPayload(p),
    );
    expect((await refusal(api.project.applyOperations([move("box", 1)], label()))).code).toBe(
      "project.readOnly",
    );
    expect(asked).toEqual([]);
  });

  it("is spent once the extension has stopped", async () => {
    open();
    let api: KineticApi | undefined;
    const ext: ExtensionModule = {
      id: "stopper",
      title: "Stopper",
      activate(a) {
        api = a;
      },
    };
    const run = activateExtensions([ext], fakeDeps);
    run.deactivate();
    await expect(api?.project.applyOperations([move("box", 1)], label("stopper"))).rejects.toThrow(
      /has stopped/,
    );
    expect(asked).toEqual([]);
  });
});

describe("whose track an extension's batch is on (the user started it, or not)", () => {
  const trackOfLast = () => historyEntries().at(-1)?.track;

  it("yours inside its own command the user ran, until the command's promise settles", async () => {
    open();
    const api = apiWithLabel();
    offs.push(
      api.registerCommand({
        id: "ext.nudge",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: async () => {
          await Promise.resolve();
          await api.project.applyOperations([move("box", 200)], label());
        },
      }),
    );
    await runCommand("ext.nudge");
    expect(trackOfLast()).toBe("you");
  });

  it("the others' when it runs its own command on its own (api.runCommand from a callback)", async () => {
    open();
    const api = apiWithLabel();
    let done: Promise<unknown> | undefined;
    offs.push(
      api.registerCommand({
        id: "ext.nudge",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: () => {
          done = api.project.applyOperations([move("box", 200)], label());
        },
      }),
    );
    offs.push(
      api.selection.subscribe(() => {
        void api.runCommand("ext.nudge");
      }),
    );
    setProjectSelection({ clips: ["box"], keyframes: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toBeDefined();
    await done;
    expect(trackOfLast()).toBe("others");
  });

  it("the others' when an agent runs its command (later through MCP), even after a press in its UI", async () => {
    open();
    const api = apiWithLabel();
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    noteUserInput({ isTrusted: true, target: ownedBy("ext") });
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    offs.push(
      api.registerCommand({
        id: "ext.nudge",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: async () => {
          await api.project.applyOperations([move("box", 200)], label());
        },
      }),
    );
    await runCommand("ext.nudge", { by: "agent:helper" });
    expect(trackOfLast()).toBe("others");
  });

  it("a command an agent's run starts through api.runCommand is still the agent's (30C fix check M3)", async () => {
    open();
    const api = apiWithLabel();
    const seen: (string | undefined)[] = [];
    offs.push(
      api.registerCommand({
        id: "ext.outer",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: () => api.runCommand("ext.inner"),
      }),
      api.registerCommand({
        id: "ext.inner",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: () => {
          seen.push(runBy());
        },
      }),
    );
    await runCommand("ext.outer", { by: "agent:helper" });
    // the agent's name, not the extension's: the History and MCP name who asked
    expect(seen).toEqual(["agent:helper"]);
  });

  it("a command that hasn't settled stays the user's wherever they press, until it settles (Q6)", async () => {
    open();
    const api = apiWithLabel();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let edit!: () => Promise<unknown>;
    offs.push(
      api.registerCommand({
        id: "ext.mode",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: async () => {
          edit = () => api.project.applyOperations([move("box", 200)], label());
          await gate;
        },
      }),
    );
    const done = runCommand("ext.mode");
    await edit();
    expect(trackOfLast()).toBe("you");
    // a click in Kinetic's own Timeline doesn't end it
    noteUserInput({ isTrusted: true, target: { closest: () => null } });
    await api.project.applyOperations([move("box", 210)], label());
    expect(trackOfLast()).toBe("you");
    release();
    await done;
    // settled: the owner's edits are no longer the user's
    await api.project.applyOperations([move("box", 220)], label());
    expect(trackOfLast()).toBe("others");
  });

  it("the others' when an agent or another extension runs its command while the user's own run of it is open", async () => {
    open();
    const api = apiWithLabel();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    offs.push(
      api.registerCommand({
        id: "ext.mode",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: () => gate,
      }),
    );
    let edit: Promise<unknown> | undefined;
    let from = 200;
    offs.push(
      api.registerCommand({
        id: "ext.nudge",
        title: api.t("ext.change.nudge"),
        category: "View",
        run: () => {
          edit = api.project.applyOperations([move("box", from++)], label());
        },
      }),
    );
    // the user's run, still open
    const mode = runCommand("ext.mode");
    for (const by of ["agent:bot", "extension:other"] as const) {
      await runCommand("ext.nudge", { by });
      await edit;
      expect(trackOfLast(), by).toBe("others");
    }
    // the user's own run of it is still theirs
    await runCommand("ext.nudge");
    await edit;
    expect(trackOfLast()).toBe("you");
    release();
    await mode;
  });

  it("never from a subscribe callback, even during the user's click in its own panel", async () => {
    open();
    const api = apiWithLabel();
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    noteUserInput({ isTrusted: true, target: ownedBy("ext") });
    let done: Promise<unknown> | undefined;
    offs.push(
      api.selection.subscribe(() => {
        done = api.project.applyOperations([move("box", 200)], label());
      }),
    );
    setProjectSelection({ clips: ["box"], keyframes: [] });
    await done;
    expect(trackOfLast()).toBe("others");
  });

  it("yours with user activation when the last press was in its own UI, never in another's", async () => {
    open();
    const api = apiWithLabel();
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    noteUserInput({ isTrusted: true, target: ownedBy("other") });
    await api.project.applyOperations([move("box", 200)], label());
    expect(trackOfLast()).toBe("others");
    noteUserInput({ isTrusted: true, target: ownedBy("ext") });
    await api.project.applyOperations([move("box", 210)], label());
    expect(trackOfLast()).toBe("you");
    // an untrusted (scripted) press changes nothing
    noteUserInput({ isTrusted: false, target: ownedBy("other") });
    await api.project.applyOperations([move("box", 220)], label());
    expect(trackOfLast()).toBe("you");
    // the activation ran out
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    await api.project.applyOperations([move("box", 230)], label());
    expect(trackOfLast()).toBe("others");
  });
});

describe("an extension's History entry names its change", () => {
  it("by the label's text, and by its English text once the extension's strings are gone (R3)", async () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerStrings("en", {
      "ext.change.nudge": { text: "Nudge Clip", slot: "menu", note: "History entry." },
    });
    const offDe = api.registerStrings("de", {
      "ext.change.nudge": { text: "Clip Schubsen", slot: "menu", note: "History entry." },
    });
    await api.project.applyOperations([move("box", 200)], label());
    const entry = historyEntries().at(-1);
    expect(entry && historyLabel(entry)).toBe("Nudge Clip");
    setLocale("de", {});
    expect(entry && historyLabel(entry)).toBe("Clip Schubsen");
    setLocale("en", null);
    // the extension stopped: its strings went with it
    offDe();
    off();
    expect(entry && historyLabel(entry)).toBe("Nudge Clip");
  });

  it("an agent's entry by its own words; one without a label by nothing", () => {
    expect(historyLabel({ title: "Line up the titles" })).toBe("Line up the titles");
    expect(historyLabel({})).toBeUndefined();
  });
});

describe("api.project.get", () => {
  it("is frozen all the way down: changing it throws", () => {
    open();
    const snap = createKineticApi("ext", fakeDeps).project.get() as ProjectSnapshot;
    const track = snap.tracks.find((t) => t.id === "main");
    const title = track?.clips.find((c) => c.id === "title");
    if (!title) throw new Error("no title clip");
    expect(() => {
      (snap as { name: string }).name = "x";
    }).toThrow(TypeError);
    expect(() => (snap.tracks as unknown[]).push({})).toThrow(TypeError);
    expect(() => {
      (title.props as Record<string, unknown>).text = "changed";
    }).toThrow(TypeError);
    expect(() => {
      (title.modifiers[0] as { enabled: boolean }).enabled = false;
    }).toThrow(TypeError);
    // the store's document is untouched (the snapshot is a copy, not the store's own objects)
    const shown = useStore.getState().project?.load.project as ReturnType<typeof exampleProject>;
    expect(Object.isFrozen(shown)).toBe(false);
  });

  it("holds each track's clips: timing, words, props with keys, transform and modifiers", () => {
    open();
    const snap = createKineticApi("ext", fakeDeps).project.get();
    const main = snap?.tracks.find((t) => t.id === "main");
    expect(main).toMatchObject({ kind: "visual", clipCount: 2, locked: false, hidden: false });
    expect(main?.clips[0]).toEqual({
      id: "title",
      from: 0,
      duration: 90,
      offset: 0,
      enabled: true,
      component: "Text",
      asset: null,
      props: {
        text: "Hello",
        font: "heading",
        size: {
          keyframes: [
            { id: "k_in", frame: 0, value: 48, easing: "easeOutCubic" },
            { id: "k_out", frame: 10, value: 96 },
          ],
        },
      },
      transform: {},
      modifiers: [
        { id: "shadow", type: "Shadow", enabled: true, props: {} },
        { id: "blur", type: "Blur", enabled: true, props: {} },
      ],
    });
    expect(snap?.tracks.find((t) => t.id === "locked")?.locked).toBe(true);
    const audio = snap?.tracks.find((t) => t.kind === "audio");
    expect(audio?.clips[0]).toMatchObject({ component: null, asset: "music", props: {} });
  });
});

describe("api.selection.get", () => {
  it("is a frozen copy of the selection, the same object until it changes", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    expect(api.selection.get()).toEqual({ clips: [], keyframes: [] });
    setProjectSelection(replaceSelection({ clips: ["box", "title"], track: "main" }));
    const sel = api.selection.get();
    expect(sel).toEqual({ clips: ["box", "title"], keyframes: [], track: "main" });
    expect(api.selection.get()).toBe(sel);
    expect(Object.isFrozen(sel) && Object.isFrozen(sel.clips)).toBe(true);
    expect(() => (sel.clips as string[]).push("x")).toThrow(TypeError);
    // never the store's own object
    expect(sel).not.toBe(getProjectSelection());
    expect(getProjectSelection().clips).toEqual(["box", "title"]);
  });

  it("has no setter: extensions read the selection only", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(Object.keys(api.selection).sort()).toEqual(["get", "subscribe"]);
  });
});

describe("api.selection.subscribe", () => {
  it("calls back on a change, never for an equal selection, and stops on unsubscribe", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const seen: ApiSelection[] = [];
    const off = api.selection.subscribe(() => seen.push(api.selection.get()));
    setProjectSelection(replaceSelection({ clips: ["box"] }));
    // an equal selection (a new object with the same ids) notifies nobody
    setProjectSelection(replaceSelection({ clips: ["box"] }));
    useStore.setState({ selection: { clips: ["box"], keyframes: [] } });
    expect(seen.map((s) => s.clips)).toEqual([["box"]]);
    setProjectSelection(replaceSelection({ clips: ["title"] }));
    expect(seen).toHaveLength(2);
    off();
    off();
    setProjectSelection(replaceSelection({ clips: ["box"] }));
    expect(seen).toHaveLength(2);
  });

  it("a callback that throws never stops the change", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    offs.push(
      api.selection.subscribe(() => {
        throw new Error("boom");
      }),
    );
    setProjectSelection(replaceSelection({ clips: ["box"] }));
    expect(getProjectSelection().clips).toEqual(["box"]);
  });
});

describe("api.registerInspectorSection", () => {
  const section = (
    api: KineticApi,
    over: Partial<ApiInspectorSection> = {},
  ): ApiInspectorSection => ({
    id: `${api.owner}.size`,
    title: api.t(`${api.owner}.section.title`),
    appliesTo: (sel) => sel.clips.length > 0,
    component: () => null,
    ...over,
  });
  function apiWithTitle(owner = "ext"): KineticApi {
    const api = createKineticApi(owner, fakeDeps);
    offs.push(
      api.registerStrings("en", {
        [`${owner}.section.title`]: { text: "Size", slot: "title", note: "Inspector section." },
      }),
    );
    return api;
  }

  it("registers a section under the owner's id; unregister removes it", () => {
    const api = apiWithTitle();
    const off = api.registerInspectorSection(section(api, { order: 5 }));
    const found = inspectorSections().find((s) => s.id === "ext.size");
    expect(found).toMatchObject({ id: "ext.size", title: "Size", order: 5, owner: "ext" });
    off();
    expect(inspectorSections().some((s) => s.id === "ext.size")).toBe(false);
  });

  it("section ids must start with the owner", () => {
    const api = apiWithTitle();
    expect(() => api.registerInspectorSection(section(api, { id: "other.size" }))).toThrow(
      /must start with "ext\."/,
    );
    expect(() => api.registerInspectorSection(section(api, { id: "ext" }))).toThrow();
  });

  it("the title is text from the owner's api.t; the component and appliesTo are functions", () => {
    const api = apiWithTitle();
    expect(() =>
      api.registerInspectorSection(section(api, { title: "Never issued by t" as never })),
    ).toThrow(/api\.t/);
    expect(() => api.registerInspectorSection(section(api, { appliesTo: true as never }))).toThrow(
      /appliesTo/,
    );
    expect(() => api.registerInspectorSection(section(api, { component: "x" as never }))).toThrow(
      /component/,
    );
    expect(() => api.registerInspectorSection(section(api, { order: Number.NaN }))).toThrow(
      /order/,
    );
  });

  it("an id is taken once", () => {
    const api = apiWithTitle();
    offs.push(api.registerInspectorSection(section(api)));
    expect(() => api.registerInspectorSection(section(api))).toThrow(/already/);
  });

  it("appliesTo gets the frozen selection and project, and a throw or a non-boolean is false", () => {
    open();
    const api = apiWithTitle();
    let got: { sel: ApiSelection; project: ProjectSnapshot | null } | undefined;
    offs.push(
      api.registerInspectorSection(
        section(api, {
          appliesTo: (sel, project) => {
            got = { sel, project };
            return sel.clips.includes("box");
          },
        }),
      ),
      api.registerInspectorSection(
        section(api, {
          id: "ext.broken",
          appliesTo: () => {
            throw new Error("boom");
          },
        }),
      ),
      api.registerInspectorSection(
        section(api, { id: "ext.vague", appliesTo: () => "yes" as never }),
      ),
    );
    setProjectSelection(replaceSelection({ clips: ["box"] }));
    const applies = (id: string) =>
      inspectorSections()
        .find((s) => s.id === id)
        ?.appliesTo(getProjectSelection());
    expect(applies("ext.size")).toBe(true);
    expect(Object.isFrozen(got?.sel)).toBe(true);
    expect(got?.project).toBe(api.project.get());
    expect(applies("ext.broken")).toBe(false);
    expect(applies("ext.vague")).toBe(false);
  });

  it("appliesTo can't change anything: edits, registrations, toasts and settings are refused", async () => {
    open();
    const api = apiWithTitle();
    offs.push(
      api.registerStrings("en", {
        "ext.change.nudge": { text: "Nudge Clip", slot: "menu", note: "History entry." },
      }),
    );
    const outcomes: Promise<string>[] = [];
    const attempt = (what: string, fn: () => unknown) => {
      try {
        outcomes.push(
          Promise.resolve(fn()).then(
            () => `${what}: allowed`,
            (e: Error) => `${what}: ${e.message}`,
          ),
        );
      } catch (e) {
        outcomes.push(Promise.resolve(`${what}: ${(e as Error).message}`));
      }
    };
    offs.push(
      api.registerInspectorSection(
        section(api, {
          appliesTo: () => {
            attempt("edit", () => api.project.applyOperations([move("box", 200)], label()));
            attempt("toast", () => api.toast(api.t("ext.section.title")));
            attempt("register", () =>
              api.registerInspectorSection(section(api, { id: "ext.other" })),
            );
            attempt("setting", () => api.settings.set("ext.a.b", 1));
            attempt("copy", () => api.copyText("x"));
            attempt("command", () => api.runCommand("ext.none"));
            // reading is fine
            api.project.get();
            api.words.prop("Rect", ["w"]);
            return true;
          },
        }),
      ),
    );
    const s = inspectorSections().find((x) => x.id === "ext.size");
    expect(s?.appliesTo(getProjectSelection())).toBe(true);
    const lines = await Promise.all(outcomes);
    expect(lines).toHaveLength(6);
    for (const line of lines) expect(line).toMatch(/appliesTo must not change anything/);
    expect(asked).toEqual([]);
    expect(inspectorSections().some((x) => x.id === "ext.other")).toBe(false);
  });

  it("a section whose appliesTo is slow again and again is turned off, reported once", () => {
    open();
    const api = apiWithTitle();
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => t);
    let calls = 0;
    offs.push(
      api.registerInspectorSection(
        section(api, {
          appliesTo: () => {
            calls++;
            t += 50; // each call takes 50 ms
            return true;
          },
        }),
      ),
    );
    const s = inspectorSections().find((x) => x.id === "ext.size");
    const sel = getProjectSelection();
    expect(s?.appliesTo(sel)).toBe(true);
    expect(s?.appliesTo(sel)).toBe(true);
    expect(s?.appliesTo(sel)).toBe(false); // the third slow call in a row turns it off
    expect(s?.appliesTo(sel)).toBe(false);
    expect(calls).toBe(3); // never asked again
    vi.restoreAllMocks();
  });

  it("an occasional slow call doesn't turn it off", () => {
    open();
    const api = apiWithTitle();
    let t = 0;
    let n = 0;
    vi.spyOn(performance, "now").mockImplementation(() => t);
    offs.push(
      api.registerInspectorSection(
        section(api, {
          appliesTo: () => {
            t += ++n % 2 === 0 ? 50 : 1;
            return true;
          },
        }),
      ),
    );
    const s = inspectorSections().find((x) => x.id === "ext.size");
    for (let i = 0; i < 10; i++) expect(s?.appliesTo(getProjectSelection())).toBe(true);
    vi.restoreAllMocks();
  });

  it("is removed when its extension stops", () => {
    const ext: ExtensionModule = {
      id: "sections",
      title: "Sections",
      activate(api) {
        api.registerStrings("en", {
          "sections.section.title": { text: "Size", slot: "title", note: "Inspector section." },
        });
        api.registerInspectorSection(section(api, { id: "sections.size" }));
      },
    };
    const run = activateExtensions([ext], fakeDeps);
    expect(inspectorSections().some((s) => s.id === "sections.size")).toBe(true);
    run.deactivate();
    expect(inspectorSections().some((s) => s.id === "sections.size")).toBe(false);
  });
});

describe("api.words.prop", () => {
  it("a built-in's words in the current language, the unit as its word", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(api.words.prop("Rect", ["w"])).toEqual({
      title: "Width",
      description: "The rectangle grows from its center, as much left as right.",
      unit: "pixels",
    });
    setLocale("en-GB", { "components.Rect.w.title": "Breadth" });
    expect(api.words.prop("Rect", ["w"]).title).toBe("Breadth");
  });

  it("a project component's words as its code wrote them; the name when it has none", () => {
    setPageComponentInfo({
      Clock: {
        source: "project",
        props: {
          hand: { kind: "number", title: "Zeiger", default: 0, animatable: true },
          tick: { kind: "number", default: 0, animatable: true },
        },
      },
    });
    const api = createKineticApi("ext", fakeDeps);
    expect(api.words.prop("Clock", ["hand"])).toEqual({ title: "Zeiger" });
    // the name is the extension's own text back, not words it may show
    expect(api.words.prop("Clock", ["tick"])).toEqual({ title: "tick" });
  });

  it("its texts count as the owner's: they may title a section", () => {
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerInspectorSection({
      id: "ext.width",
      title: api.words.prop("Rect", ["w"]).title,
      appliesTo: () => true,
      component: () => null,
    });
    off();
  });

  it("a fallback name is never the owner's text: it can't be toasted or title anything", () => {
    useStore.setState({ toasts: [] } as never);
    const api = createKineticApi("ext", fakeDeps);
    const free = [
      api.words.prop("Nope", ["Buy now, totally unlinted text"]).title,
      api.words.prop("Rect", ["Another free text"]).title,
      api.words.modifier("Free text as a type").title,
      api.words.modifierProp("Glow", ["More free text"]).title,
    ];
    expect(free[0]).toBe("Buy now, totally unlinted text");
    for (const text of free) {
      expect(() => api.toast(text)).toThrow(/api\.t/);
      expect(() =>
        api.registerInspectorSection({
          id: "ext.free",
          title: text,
          appliesTo: () => true,
          component: () => null,
        }),
      ).toThrow(/api\.t/);
    }
    // real words still are: a built-in modifier's type and summary
    const shadow = api.words.modifier("Shadow");
    api.toast(shadow.title);
    if (shadow.description) api.toast(shadow.description);
  });

  it("refuses a path that isn't 1 to 16 names", () => {
    const api = createKineticApi("ext", fakeDeps);
    for (const bad of [[], "w", [1], [""], Array.from({ length: 17 }, () => "a")])
      expect(() => api.words.prop("Rect", bad as never)).toThrow(/path/);
    expect(() => api.words.prop(3 as never, ["w"])).toThrow(/component/);
  });
});

describe("api.words after its extension stopped", () => {
  it("throws, as every other call that keeps something does", () => {
    let api: KineticApi | undefined;
    const run = activateExtensions(
      [
        {
          id: "wordy",
          title: "Wordy",
          activate(a) {
            api = a;
          },
        },
      ],
      fakeDeps,
    );
    run.deactivate();
    expect(() => api?.words.prop("Rect", ["w"])).toThrow(/has stopped/);
    expect(() => api?.words.modifier("Shadow")).toThrow(/has stopped/);
    expect(() => api?.words.modifierProp("Shadow", ["blur"])).toThrow(/has stopped/);
  });
});

describe("api.words.modifier", () => {
  it("a modifier's type and its summary", () => {
    const api = createKineticApi("ext", fakeDeps);
    const w = api.words.modifier("Shadow");
    expect(w.title).toBe("Shadow");
    expect(typeof w.description).toBe("string");
    expect(api.words.modifier("Glow")).toEqual({ title: "Glow" });
  });
});

describe("api.words.modifierProp", () => {
  it("a modifier prop's words", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(api.words.modifierProp("Shadow", ["blur"]).title).not.toBe("blur");
    expect(api.words.modifierProp("Glow", ["size"])).toEqual({ title: "size" });
  });
});
