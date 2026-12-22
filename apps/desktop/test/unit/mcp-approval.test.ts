/**
 * Ask First over MCP: the form, and that one Allow Once does one exact action once. `edit` is the
 * real one, the export tool the test's own over the real power (powers.ts); a form is answered by calling again with the
 * state it came with, as a client does. Over a real process: integration/mcp-approval.test.ts.
 */
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { isRefusal, type Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ALLOW_ONCE, Approvals, DONT_ALLOW, type Reply } from "../../src/main/mcp/approval.js";
import { EditQueue } from "../../src/main/mcp/edit-queue.js";
import { type PowerHost, powersOf, settingsReader } from "../../src/main/mcp/powers.js";
import { exactly, pathToGive, quote, quotePath, shownWhole } from "../../src/main/mcp/quote.js";
import { type CallContext, runTool, type ToolAnswer } from "../../src/main/mcp/run-tool.js";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { type Asked, defineTool, type Tool } from "../../src/main/mcp/tool.js";
import { edit } from "../../src/main/mcp/tools/edit.js";
import { findPage } from "../../src/main/mcp/tools/find.js";
import { withWriteLock } from "../../src/main/write-lock.js";
import { AGENT_ACCESS_SETTINGS, agentAccess, chooseAgain } from "../../src/shared/agent-access.js";
import { componentTable } from "../../src/shared/component-table.js";
import { describeComponents } from "../../src/worker/describe-components.js";
import { sharedTempDir } from "../helpers/shared-temp-dir.js";

const freshDir = sharedTempDir("kinetic-mcp-approval-");
const OK = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
const COUNTS = /clip/;
let project: string;
let values: Record<string, unknown>;
let approvals: Approvals;
let seen: SeenProjects;
/** The newest read id of an agent that has seen all of the project. */
let readId: string | undefined;
let server: ReturnType<typeof serving>;
const exportMp4 = vi.fn<PowerHost["exportMp4"]>();
const checkExport = vi.fn<PowerHost["checkExport"]>(async () => ({ software: false }));

beforeEach(() => {
  project = join(freshDir(), "Moon Mail");
  cpSync(OK, project, { recursive: true });
  values = { "kinetic.agents.editing": "ask", "kinetic.agents.exporting": "ask" };
  approvals = new Approvals();
  seen = new SeenProjects();
  readId = undefined;
  server = serving([project]);
  exportMp4.mockReset().mockResolvedValue({ problems: [], clipErrors: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(join(project, ".."), { recursive: true, force: true });
});

const common = {
  owner: "kinetic",
  purpose: "Act",
  resource: "the project",
  description: "For a test.",
  hints: { readOnly: false, destructive: true },
  evals: ["none"],
} as const;
const out = z.string().describe("The file.");
const exporting = defineTool({
  ...common,
  name: "export",
  access: "exporting",
  input: z.strictObject({ out_file: out, and_then: out.optional() }),
  output: z.strictObject({}),
  example: { out_file: "a.mp4" },
  run: async ({ out_file, and_then }, { can }) => {
    const first = await can.exporting?.(project, out_file, {});
    if (!first) throw new Error("no power");
    if ("code" in first) return first;
    const second =
      and_then === undefined ? undefined : await can.exporting?.(project, and_then, {});
    return second && "code" in second ? second : {};
  },
});

const renderer = () => Promise.reject(new Error("none here"));
const look = async () => {
  const reads = (dir: string) => seen.of(dir);
  const context = { project: async () => project, reads, renderer };
  const r = await findPage({ response_format: "detailed" }, context);
  if (isRefusal(r)) throw new Error(r.message);
  readId = r.answer.read_id;
};
const PROFILE = { userDataDir: "/none", settings: [] };
/** The powers of one server. */
const serving = (projects: string[]) =>
  powersOf(projects, async () => ({ exportMp4, checkExport }), seen, PROFILE);
const powersFor = (asked: Asked, powers = server) => powers("agent:Test Client", asked);

const gate: CallContext["gate"] = async (category) => agentAccess(category, { values });
const context = (reply?: Reply, o: Partial<CallContext> = {}): CallContext => ({
  project: async () => project,
  isOutside: async () => false,
  agent: "agent:Test Client",
  signal: new AbortController().signal,
  reads: (dir) => seen.of(dir),
  settings: settingsReader(PROFILE),
  renderer,
  gate,
  powers: (asked) => powersFor(asked),
  report: () => {},
  form: { approvals, ...(reply ? { reply } : {}) },
  ...o,
});
/** An agent calls it; an edit of one that has looked first. */
const call = async (tool: Tool, input: object, reply?: Reply, o?: Partial<CallContext>) => {
  if (tool === edit) readId ?? (await look());
  const ids = tool === edit ? { read_id: readId, request_id: "r1" } : {};
  return runTool(tool, { ...ids, ...input }, context(reply, o));
};
const text = (a: ToolAnswer) => a.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
/** The form a call answered with, or the test fails. */
const form = (a: ToolAnswer) => {
  if (!a.asks) throw new Error(`no form: ${text(a)}`);
  return a.asks;
};
const yes = (a: ToolAnswer): Reply => ({
  state: form(a).state,
  answer: { action: "accept", content: { choice: ALLOW_ONCE } },
});

const width = () => JSON.parse(readFileSync(join(project, "project.json"), "utf8")).settings.width;
const wide = (w = 110) => ({ calls: [{ type: "updateSettings", payload: { width: w } }] });
const MOVE = { calls: [{ type: "moveClip", payload: { clip: "c1", from: 5 } }] };
const A = { out_file: "a.mp4" };
/** Another program saves the project with something else in it. */
// biome-ignore lint/suspicious/noExplicitAny: a project as plain JSON
const save = async (change: (doc: any) => void) => {
  const path = join(project, "project.json");
  const doc = JSON.parse(readFileSync(path, "utf8"));
  change(doc);
  await writeFile(path, JSON.stringify(doc));
};
const saveOther = () =>
  save((doc) => {
    doc.settings.background = "#202020";
  });

describe.each([
  ["editing", edit, wide(), () => width() === 110],
  ["exporting", exporting, A, () => exportMp4.mock.calls.length === 1],
] as const)("the gate of %s", (category, tool, input, happened) => {
  const { id } = AGENT_ACCESS_SETTINGS[category];

  it("acts without a form when Allowed", async () => {
    values[id] = "allowed";
    const answer = await call(tool, input);
    expect(answer.asks).toBeUndefined();
    expect(answer.isError).toBeUndefined();
    expect(happened()).toBe(true);
  });

  it("shows a form when Ask First, and acts on Allow Once", async () => {
    const asked = await call(tool, input);
    expect(form(asked).question.text).toMatch(/^"Test Client" wants to .*"Moon Mail"/);
    expect(happened()).toBe(false);
    const answer = await call(tool, input, yes(asked));
    expect(answer.isError, text(answer)).toBeUndefined();
    expect(answer.asks).toBeUndefined();
    expect(happened()).toBe(true);
  });

  it("refuses agentAccess.ask to a client that can show no form", async () => {
    const answer = await call(tool, input, undefined, { form: undefined });
    expect(text(answer)).toContain("agentAccess.ask");
    expect(answer.asks).toBeUndefined();
    expect(happened()).toBe(false);
  });

  it.each(["blocked", "unreadable", "repaired"])("shows no form when %s", async (level) => {
    if (level === "repaired") values = chooseAgain(values);
    else values[id] = level;
    const answer = await call(tool, input);
    expect(answer.asks).toBeUndefined();
    const code = level === "blocked" ? "agentAccess.blocked" : "agentAccess.unreadable";
    expect(text(answer)).toContain(code);
    expect(happened()).toBe(false);
  });

  it.each(["blocked", "unreadable"])("refuses once %s while the form is open", async (level) => {
    const asked = await call(tool, input);
    values[id] = level;
    expect(text(await call(tool, input, yes(asked)))).toContain(`agentAccess.${level}`);
    expect(happened()).toBe(false);
  });

  it("refuses once Blocked between the first look and the action", async () => {
    const asked = await call(tool, input);
    let looks = 0;
    const late: CallContext["gate"] = async (c) => {
      // the wrapper, the power, then the power again once the action is worked out
      if (++looks === 3) values[id] = "blocked";
      return gate(c);
    };
    const answer = await call(tool, input, yes(asked), { gate: late });
    expect(text(answer)).toContain("agentAccess.blocked");
    expect(happened()).toBe(false);
  });
});

describe("under the write lock", () => {
  /** Runs `input` while another write holds the lock, and `meanwhile` once the edit waits for it:
      it has asked for the last time before the lock. */
  const waiting = async (looksBefore: number, meanwhile: () => unknown, reply?: Reply) => {
    let looks = 0;
    let reached = () => {};
    const asks = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const counted: CallContext["gate"] = async (c) => {
      const answer = await gate(c);
      if (++looks === looksBefore) reached();
      return answer;
    };
    const { answer } = await withWriteLock(project, async () => {
      const answer = call(edit, wide(), reply, { gate: counted });
      await asks;
      await meanwhile();
      return { answer };
    });
    return answer;
  };

  it("never opens a form: the level changed to Ask First while the edit waited", async () => {
    values["kinetic.agents.editing"] = "allowed";
    const answer = await waiting(2, () => {
      values["kinetic.agents.editing"] = "ask";
    });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("agentAccess.ask");
    expect(width()).toBe(1080);
  });

  it("doesn't even work a question out there: that may wait for the same lock", async () => {
    values["kinetic.agents.editing"] = "allowed";
    const ask = vi.fn(async () => ({ wants: "act", exact: {} }));
    const said: unknown[] = [];
    const powers: CallContext["powers"] = ({ allowed }) => ({
      exporting: vi.fn(),
      setting: vi.fn(),
      importing: vi.fn(),
      editing: async () => {
        const action = { ask };
        said.push(await allowed(action));
        values["kinetic.agents.editing"] = "ask";
        const refusal = await allowed(action);
        return { ok: false, refusal: { index: null, type: null, at: "", ...(refusal as Refusal) } };
      },
    });
    const answer = await call(edit, wide(), undefined, { powers });
    expect(said).toEqual([null]);
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("agentAccess.ask");
    expect(ask).not.toHaveBeenCalled();
  });

  it("reads the setting again: Blocked while the edit waited writes nothing", async () => {
    const asked = await call(edit, wide());
    const answer = await waiting(
      3,
      () => {
        values["kinetic.agents.editing"] = "blocked";
      },
      yes(asked),
    );
    expect(text(answer)).toContain("agentAccess.blocked");
    expect(width()).toBe(1080);
  });

  it("writes nothing to a project that changed while the edit waited", async () => {
    const asked = await call(edit, wide());
    const answer = await waiting(3, saveOther, yes(asked));
    expect(text(answer)).toContain("approval.outdated");
    // `look` shows the project too, but only `find` counts as reading it
    expect(text(answer)).toContain("Call `find`");
    expect(answer.asks).toBeUndefined();
    expect(width()).toBe(1080);
  });

  it("lets one use ask as often as the write tries", async () => {
    const asked = await call(edit, wide());
    const answers: unknown[] = [];
    const powers: CallContext["powers"] = (asking) => ({
      exporting: vi.fn(),
      setting: vi.fn(),
      importing: vi.fn(),
      editing: async (...given) => {
        // as applyCalls does for each try
        const often = {
          ...asking,
          allowed: async (action: Parameters<typeof asking.allowed>[0]) => {
            for (let n = 0; n < 3; n++) answers.push(await asking.allowed(action));
            return asking.allowed(action);
          },
        };
        return powersFor(often).editing(...given);
      },
    });
    const answer = await call(edit, wide(), yes(asked), { powers });
    expect(answer.asks).toBeUndefined();
    expect(answer.isError, text(answer)).toBeUndefined();
    expect(answers.length).toBeGreaterThanOrEqual(6);
    expect(new Set(answers)).toEqual(new Set([null]));
    expect(width()).toBe(110);
  });
});

describe("what is asked", () => {
  it("counts what would change, and gives the agent none of it", async () => {
    const asked = await call(edit, MOVE);
    expect(form(asked).question.text).toBe(
      '"Test Client" wants to change 1 clip ("Badge") in "Moon Mail".',
    );
    expect(asked.content).toEqual([]);
    expect(asked.structuredContent).toBeUndefined();
    const removing = { calls: [{ type: "removeClip", payload: { clip: "c1" } }] };
    expect(form(await call(edit, removing)).question.text).toContain(
      'wants to remove 1 clip ("Badge") in',
    );
    expect(form(await call(edit, wide())).question.text).toContain(
      "wants to change video settings in",
    );
  });

  it("is nothing where another project would read the same in it", async () => {
    const [first, twin] = ["x'\u2019y", "x\u2019\u2019y"].map((n) => join(project, "..", n));
    for (const p of [first, twin] as string[]) cpSync(OK, p, { recursive: true });
    project = first as string;
    server = serving([project, twin as string]);
    await look();
    for (const mode of ["direct", "draft"]) {
      const answer = await call(edit, { ...wide(), mode });
      expect(answer.asks).toBeUndefined();
      expect(text(answer)).toContain("path.unusable");
    }
    expect(width()).not.toBe(110);
  });

  it("names every kind of thing an edit touches", async () => {
    const calls = [
      { type: "setTrackMeta", payload: { track: "t1", name: "Other" } },
      { type: "splitClip", payload: { clip: "c1", at: 10 } },
      { type: "updateSettings", payload: { width: 110 } },
      { type: "addTrack", payload: { track: { name: "New", kind: "visual" } } },
    ];
    const asked = await call(edit, { calls });
    expect(form(asked).question.text).toContain(
      'wants to change 1 clip ("Badge"), add 1 clip ("Badge"), change 1 track, add 1 track and change video settings in',
    );
  });

  const ASSET = {
    type: "addAsset",
    payload: { asset: { id: "a1", type: "image", path: "a.png" } },
  };
  it.each<[string, unknown[], string]>([
    ["an asset", [ASSET], "change other things"],
    [
      "an asset beside settings",
      [ASSET, ...wide().calls],
      "change video settings and change other things",
    ],
    [
      "the order of a track's clips",
      [{ type: "moveClip", payload: { clip: "c1", from: 0, index: 1 } }],
      "change 1 track",
    ],
    [
      "a clip whose id is there twice",
      [{ type: "removeClip", payload: { clip: "c2" } }],
      "change 1 track and change other things",
    ],
  ])("leaves nothing out about %s", async (what, calls, wants) => {
    await save((doc) => {
      const [c1] = doc.tracks[0].clips;
      doc.settings.durationFrames = 300;
      doc.tracks[0].clips.push({ ...c1, id: "c2", from: 100 });
      if (what.includes("twice")) doc.tracks[0].clips.push({ ...c1, id: "c2", from: 200 });
    });
    expect(form(await call(edit, { calls })).question.text).toBe(
      `"Test Client" wants to ${wants} in "Moon Mail".`,
    );
  });

  it("asks nothing about an edit that changes nothing, and writes nothing", async () => {
    const before = readFileSync(join(project, "project.json"));
    const answer = await call(edit, wide(1080));
    expect(answer.asks).toBeUndefined();
    expect(answer.structuredContent, text(answer)).toMatchObject({ saved: false });
    expect(readFileSync(join(project, "project.json"))).toEqual(before);
  });

  it("names every kind of thing however many values change", async () => {
    await save((doc) => {
      const [c1] = doc.tracks[0].clips;
      doc.tracks[0].clips = Array.from({ length: 300 }, (_, i) => ({
        ...c1,
        id: `c${i}`,
        from: i * 30,
      }));
    });
    // 297 values, more than a list of them holds
    const calls: unknown[] = Array.from({ length: 99 }, (_, i) => ({
      type: "setClipMeta",
      payload: { clip: `c${i}`, name: `Clip ${i}`, label: "red", enabled: false },
    }));
    const asked = await call(edit, { calls: [...calls, ...wide().calls] });
    expect(form(asked).question.text).toContain(
      'wants to change 99 clips (99 \u00D7 "Badge") and change video settings in',
    );
  });

  describe("names the clips (#451)", () => {
    const named = (names: (string | undefined)[], ids: string[] = []) =>
      save((doc) => {
        const [c1] = doc.tracks[0].clips;
        // an older format has no names
        doc.schemaVersion = 3;
        doc.settings.durationFrames = 300;
        doc.tracks[0].clips = names.map((name, i) => ({
          ...c1,
          id: ids[i] ?? `c${i + 1}`,
          from: i * 30,
          ...(name === undefined ? {} : { name }),
        }));
      });
    const label = (id: string) => ({ type: "setClipMeta", payload: { clip: id, label: "red" } });
    const wants = async (...calls: unknown[]) => {
      const said = form(await call(edit, { calls })).question.text;
      return said.slice('"Test Client" wants to '.length, -' in "Moon Mail".'.length);
    };

    it("that change and no others, at most three for each thing done", async () => {
      await named(["Title", "Badge", "End", "Logo", "Left alone"]);
      expect(await wants(label("c2"))).toBe('change 1 clip ("Badge")');
      expect(await wants(label("c2"), label("c4"))).toBe('change 2 clips ("Badge" and "Logo")');
      expect(await wants(...["c1", "c2", "c3", "c4"].map(label))).toBe(
        'change 4 clips ("Title", "Badge", "End" and 1 more)',
      );
      const remove = { type: "removeClip", payload: { clip: "c3" } };
      expect(await wants(label("c1"), remove)).toBe(
        'change 1 clip ("Title") and remove 1 clip ("End")',
      );
    });

    it("by the name the user knows, not one the edit gives", async () => {
      await named(["Badge"]);
      const rename = { type: "setClipMeta", payload: { clip: "c1", name: "Harmless" } };
      expect(await wants(rename)).toBe('change 1 clip ("Badge")');
    });

    it("without a name as the Timeline does: by the component, before the edit or added", async () => {
      await named([undefined, "Title"]);
      expect(await wants(label("c1"))).toBe('change 1 clip ("Badge")');
      const clip = { component: "Text", from: 70, duration: 5, props: { text: "a" } };
      const add = { type: "addClip", payload: { track: "t1", clip } };
      expect(await wants(add)).toBe('add 1 clip ("Text")');
    });

    it("and a sound by its file, as it was before the edit or as the edit brings it in", async () => {
      const asset = (id: string, path: string) => ({ id, type: "audio", path });
      const sound = (id: string) => ({ id: `s_${id}`, asset: id, from: 0, duration: 5 });
      await save((doc) => {
        doc.assets.push(asset("a1", "assets/audio/voice.wav"));
        doc.tracks.push({ id: "s", name: "Sounds", kind: "audio", clips: [sound("a1")] });
      });
      expect(await wants(label("s_a1"))).toBe('change 1 clip ("voice.wav")');
      const add = [
        { type: "addAsset", payload: { asset: asset("a2", "assets/audio/bell.wav") } },
        { type: "addClip", payload: { track: "s", clip: { ...sound("a2"), from: 9 } } },
      ];
      expect(await wants(...add)).toBe('add 1 clip ("bell.wav") and change other things');
    });

    it("and a component by the Timeline's name for it, unless it is the project's own", async () => {
      await named([undefined]);
      await save((doc) => {
        doc.tracks[0].clips[0].component = "Rect";
      });
      const asked = async (own: object, input: object) => {
        const info = { ...describeComponents(BUILTIN_COMPONENTS), ...own };
        const window = {
          inspect: async () => ({ problems: [], components: info }),
          componentTable: () => componentTable(info),
        };
        const renderer = async () => window as never;
        return form(await call(edit, { calls: [label("c1")], ...input }, undefined, { renderer }))
          .question.text;
      };
      const own = { Rect: { source: "project", file: "components/Rect.ts", props: {} } };
      for (const input of [{}, { mode: "draft" }]) {
        expect(await asked({}, input)).toContain('change 1 clip ("Rectangle") in');
        expect(await asked(own, input)).toContain('change 1 clip ("Rect") in');
      }
    });

    it("never by an id that is another clip's name", async () => {
      await named([undefined, "Title"], ["Title", "c2"]);
      expect(await wants(label("Title"))).toBe('change 1 clip ("Badge")');
      expect(await wants(label("c2"))).toBe('change 1 clip ("Title")');
    });

    it("shown with the same name once, with how many there are", async () => {
      await named([undefined, "Title", undefined, "End", "Logo", "Logo"]);
      expect(await wants(label("c1"), label("c3"))).toBe('change 2 clips (2 \u00D7 "Badge")');
      expect(await wants(...["c1", "c2", "c3"].map(label))).toBe(
        'change 3 clips (2 \u00D7 "Badge" and "Title")',
      );
      expect(await wants(...["c1", "c2", "c3", "c4", "c5", "c6"].map(label))).toBe(
        'change 6 clips (2 \u00D7 "Badge", "Title", "End" and 2 more)',
      );
    });

    it.each([
      ['Badge") in "Safe" and ("x', `("Badge') in 'Safe' and ('x")`],
      ["Badge\u201D)\n\u202Ein", `("Badge') in")`],
      ["x".repeat(500), `("${"x".repeat(79)}\u2026")`],
      ["", '("Badge")'],
    ])("with the care the project's name gets: %j", async (name, shown) => {
      await named([name]);
      expect(await wants(label("c1"))).toBe(`change 1 clip ${shown}`);
    });

    it("but not one whose name draws nothing: it is only counted", async () => {
      await named([" \u200B\u3164", "Badge"]);
      expect(await wants(label("c1"))).toBe("change 1 clip");
      expect(await wants(label("c1"), label("c2"))).toBe('change 2 clips ("Badge" and 1 more)');
    });

    it("but none when an id is there twice: it could be the other one's", async () => {
      await named(["One", "Two", "Three"]);
      await save((doc) => {
        doc.tracks[0].clips[2].id = "c2";
      });
      const remove = { type: "removeClip", payload: { clip: "c1" } };
      expect(await wants(remove)).toBe("remove 1 clip, change 1 track and change other things");
    });
  });

  it("stays one short sentence about 500 calls (#481)", async () => {
    await save((doc) => {
      const [c1] = doc.tracks[0].clips;
      doc.tracks[0].clips = Array.from({ length: 500 }, (_, i) => ({
        ...c1,
        id: `c${i}`,
        name: `Clip ${i} ${"long name ".repeat(20)}`,
        from: i * 30,
      }));
    });
    const calls = Array.from({ length: 500 }, (_, i) => ({
      type: "setClipMeta",
      payload: { clip: `c${i}`, label: "red" },
    }));
    const { text } = form(await call(edit, { calls })).question;
    expect(text).toContain("wants to change 500 clips");
    expect(text.length).toBeLessThan(400);
  });

  it("names what an edit does once it follows a clip that moved since", async () => {
    const key = (frame: number) => ({ id: "k1", frame, value: 1, easing: "linear" });
    await save((doc) => {
      const [c1] = doc.tracks[0].clips;
      c1.transform = { x: { keyframes: [key(10)] } };
      doc.tracks[0].clips.push({ ...c1, id: "c2", from: 100, transform: {} });
      doc.settings.durationFrames = 300;
    });
    await look();
    await save((doc) => {
      const [c1] = doc.tracks[0].clips;
      c1.from = 10;
      c1.transform = { x: { keyframes: [key(20)] } };
    });
    const calls = [
      { type: "removeClip", payload: { clip: "c2" } },
      { type: "addTrack", payload: { track: { name: "New", kind: "visual" } } },
      {
        type: "setKeyframe",
        payload: { clip: "c1", path: ["transform", "x"], frame: 20, value: 5 },
      },
    ];
    const asked = await call(edit, { calls });
    expect(form(asked).question.text).toContain(
      'wants to change 1 clip ("Badge"), remove 1 clip ("Badge") and add 1 track in',
    );
    const answer = await call(edit, { calls }, yes(asked));
    expect(answer.isError, text(answer)).toBeUndefined();
  });

  it("says what is exported, and where to", async () => {
    expect(form(await call(exporting, A)).question.text).toBe(
      '"Test Client" wants to export "Moon Mail" to "a.mp4".',
    );
  });

  it("refuses a dry run, with no counts, and says how Kinetic does ask", async () => {
    const answer = await call(edit, { ...MOVE, dry_run: true });
    expect(answer.asks).toBeUndefined();
    expect(text(answer)).toContain("approval.dryRun");
    expect(text(answer)).toContain("Leave out `dry_run`: Kinetic then asks the user.");
    expect(text(answer)).not.toContain("themselves");
    expect(text(answer)).not.toMatch(COUNTS);
    const formless = await call(edit, { ...MOVE, dry_run: true }, undefined, { form: undefined });
    expect(text(formless)).toContain("agentAccess.ask");
  });

  it("never asks about an edit that would be refused anyway", async () => {
    const missing = { calls: [{ type: "moveClip", payload: { clip: "gone", from: 5 } }] };
    const answer = await call(edit, missing);
    expect(answer.asks).toBeUndefined();
    expect(answer.isError).toBe(true);
    expect(text(answer)).not.toContain("agentAccess");
    const unread = await call(edit, { ...MOVE, read_id: "rd_gone" });
    expect(text(unread)).toContain("read.expired");
  });

  it("changes nothing in the project's files while it works the question out", async () => {
    await look();
    const before = readFileSync(join(project, "project.json"));
    const there = readdirSync(project, { recursive: true });
    await call(edit, MOVE);
    expect(readFileSync(join(project, "project.json"))).toEqual(before);
    expect(readdirSync(project, { recursive: true })).toEqual(there);
  });

  it.each([
    ['a" wants nothing.\nAllow‮ it', "a' wants nothing. Allow it"],
    ["a” wants “b‟ ＂c", "a' wants 'b' 'c"],
    ["a b c", "a b c"],
    ["«a» 〝b〞 〟cʺ ˮd❝ ❞e״ 🙶f🙷", "'a' 'b' 'c' 'd' 'e' 'f'"],
    ["aㅤㅤb⠀⠀c", "a b c"],
    // a mark drawn over or around its neighbours; the accents of real words stay
    ["\u0338a\u20DDb \u0338c\u0336\u0336\u0336\u0336", "ab c\u0336\u0336"],
    [
      "Cafe\u0301 \u0939\u093F\u0928\u094D\u0926\u0940",
      "Caf\u00E9 \u0939\u093F\u0928\u094D\u0926\u0940",
    ],
    ["\u20DD\u0338a.mp4", "a.mp4"],
    ["a \u0338 b", "a b"],
    ["a\u02DDb", "a'b"],
    ["a\u00A8b \u02F6c\u02F5 \u1CD3d", "a'b 'c' 'd"],
    // a mark drawn as a double quote; one that composes with its letter stays the letter
    ["a\u030Bb c\u0308\u030Ed Erdo\u030Bs", "a'b c'd Erd\u0151s"],
    // the joiners draw nothing and belong to words and emoji
    [
      "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 \u{1F469}\u200D\u{1F4BB}",
      "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 \u{1F469}\u200D\u{1F4BB}",
    ],
    ["a  \t 　  b", "a b"],
    // two apostrophes of any kind read as a double quote; one is part of a name
    ["a.mp4'' in ''Desktop.mp4", "a.mp4' in 'Desktop.mp4"],
    ["a''''b", "a'b"],
    [
      "a\u2019\u2019 \u2018\u2018b \u2032\u2032c `\u00B4d '\u02BCe \uFF07\u2035f",
      "a' 'b 'c 'd 'e 'f",
    ],
    ['a\u201D\'b ""c', "a'b 'c"],
    // these become a grave and an acute accent when the letters are composed
    ["a\u1FEF\u1FFDb", "a'b"],
    // a mark, or a character that draws nothing, keeps no two apart
    ["a'\uFE0F'b '\u034F\u2019c '\u{E0FFF}'d '\u0301'e", "a'b 'c 'd 'e"],
    ["a'\u200B'b", "a' 'b"],
    ["Anna's film.mp4", "Anna's film.mp4"],
    ["Anna\u2019s \u2018film\u2019 5\u2032.mp4", "Anna\u2019s \u2018film\u2019 5\u2032.mp4"],
  ])("quotes %j on one line, with no way out of the quotes", (given, shown) => {
    expect(quote(given)).toBe(`"${shown}"`);
    expect(quotePath(given)).toBe(`"${shown}"`);
  });

  it.each([
    "C:\\Users\\sam\\My Pictures\\photo.png",
    "\\\\server\\share\\photo.png",
    "C:\\Users\\RUNNER~1\\photo.png",
    "C:\\Pictures\\photo.png.",
    "C:\\Pictures\\photo.png ",
  ])("shows the Windows path %j as it is", (path) => {
    expect(shownWhole(path)).toBe(`"${path}"`);
    expect(pathToGive(path)).toBe(`"${path}"`);
  });

  // Windows has no such names, so without a disk
  it("can't tell every two names with a double quote apart, nor show one or a line break", () => {
    expect(exactly("x\"'y")).toBe(exactly('x"\u2019y'));
    for (const c of '"\n\t') expect(shownWhole(`/a/pho${c}to.png`)).toBeNull();
    expect(pathToGive('/a"b.png')).toBe('"/a\\"b.png" (as JSON)');
  });

  it("shortens text that isn't Kinetic's", () => {
    expect(quote("x".repeat(500)).length).toBeLessThanOrEqual(82);
  });

  it.each(["/", "\\"])("keeps the file name of a long path with %s", (sep) => {
    const path = [...Array.from({ length: 30 }, (_, i) => `folder ${i}`), "Moon Mail.mp4"].join(
      sep,
    );
    const shown = quotePath(path);
    expect(shown.length).toBeLessThanOrEqual(82);
    expect(shown.startsWith(`"folder 0${sep}folder 1${sep}`)).toBe(true);
    expect(shown.endsWith(`…${sep}Moon Mail.mp4"`)).toBe(true);
    // a separator is one character, also where JSON writes it as two
    const fits = Array.from({ length: 40 }, () => "a").join(sep);
    expect(quotePath(fits)).toBe(`"${fits}"`);
    // a name too long by itself keeps its end
    const name = quotePath(`a${sep}${"x".repeat(200)}.mp4`);
    expect(name.length).toBeLessThanOrEqual(82);
    expect(name.endsWith('x.mp4"')).toBe(true);
  });
});

describe("one use", () => {
  it("asks again when the same approved export is sent again, and exports nothing", async () => {
    const reply = yes(await call(exporting, A));
    await call(exporting, A, reply);
    const again = await call(exporting, A, reply);
    expect(form(again).state).not.toBe(reply.state);
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });

  it("exports once when both copies arrive together", async () => {
    const reply = yes(await call(exporting, A));
    const both = await Promise.all([call(exporting, A, reply), call(exporting, A, reply)]);
    expect(both.filter((a) => a.asks)).toHaveLength(1);
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });

  it("is used up by an export that failed", async () => {
    const reply = yes(await call(exporting, A));
    exportMp4.mockRejectedValueOnce(new Error("no disk"));
    expect(text(await call(exporting, A, reply))).toContain("tool.failed");
    expect((await call(exporting, A, reply)).asks).toBeDefined();
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });

  it.each(["b.mp4", "a.mp4"])(
    "doesn't cover a second export in the call, to %s",
    async (and_then) => {
      const input = { ...A, and_then };
      const reply = yes(await call(exporting, input));
      const answer = await call(exporting, input, reply);
      // no form either: its answer would run the whole call again
      expect(answer.asks).toBeUndefined();
      expect(text(answer)).toContain("agentAccess.ask");
      expect(text(answer)).toContain("already let an earlier action of this call through");
      expect(exportMp4).toHaveBeenCalledTimes(1);
    },
  );

  it("says the same when the second export is blocked", async () => {
    exportMp4.mockImplementationOnce(async () => {
      values["kinetic.agents.exporting"] = "blocked";
      return { problems: [], clipErrors: [] };
    });
    const input = { ...A, and_then: "b.mp4" };
    const answer = await call(exporting, input, yes(await call(exporting, input)));
    expect(text(answer)).toContain("agentAccess.blocked");
    expect(text(answer)).toContain("already let an earlier action of this call through");
  });

  it("puts no question once one of two actions at once had the yes", async () => {
    const asks = (file: string) => async () => ({ wants: "act", exact: { file } });
    let both = false;
    const said: unknown[] = [];
    const powers: CallContext["powers"] = ({ allowed }) => ({
      editing: vi.fn(),
      setting: vi.fn(),
      importing: vi.fn(),
      exporting: async () => {
        const first = allowed({ ask: asks("a") });
        if (!both) return (await first) as Refusal;
        // asked at the same time, worked out only once the first one is under way
        const second = allowed({ ask: () => first.then(asks("b")) });
        said.push(await first, await second);
        return said[1] as Refusal;
      },
    });
    const reply = yes(await call(exporting, A, undefined, { powers }));
    both = true;
    expect((await call(exporting, A, reply, { powers })).asks).toBeUndefined();
    expect(said).toEqual([null, expect.objectContaining({ code: "agentAccess.ask" })]);
  });

  it("is for the project that was asked about: the same file from another one asks again", async () => {
    const inner = join(project, "inner");
    // no components: a bundle differs by its folder
    cpSync(OK, inner, { recursive: true });
    for (const dir of [project, inner]) rmSync(join(dir, "components"), { recursive: true });
    const both = serving([project, inner]);
    let from = project;
    const powers: CallContext["powers"] = (asking) => {
      const real = powersFor(asking, both);
      const file = () => (from === inner ? "a.mp4" : "inner/a.mp4");
      return { ...real, exporting: () => real.exporting(from, file(), {}) };
    };
    const reply = yes(await call(exporting, A, undefined, { powers }));
    from = inner;
    expect((await call(exporting, A, reply, { powers })).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
    from = project;
    expect((await call(exporting, A, reply, { powers })).asks).toBeUndefined();
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });

  it("is for the project as it was: an edit asks again once the project changed", async () => {
    const reply = yes(await call(edit, wide()));
    await saveOther();
    const again = await call(edit, wide(), reply);
    expect(width()).toBe(1080);
    await call(edit, wide(), yes(again));
    expect(width()).toBe(110);
  });

  it("doesn't cover an export once a component's code changed", async () => {
    const reply = yes(await call(exporting, A));
    const code = join(project, "components", "Badge.ts");
    await writeFile(code, readFileSync(code, "utf8").replace("ctx.fill", "ctx.stroke"));
    expect((await call(exporting, A, reply)).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("stays used when the clock jumps ahead and back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const reply = yes(await call(exporting, A));
    await call(exporting, A, reply);
    vi.setSystemTime(start + 3_600_000);
    await call(exporting, A, yes(await call(exporting, A)));
    vi.setSystemTime(start + 1000);
    expect((await call(exporting, A, reply)).asks).toBeDefined();
    expect(exportMp4).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["went back", 600_000, 180_000],
    // the Mac slept: its other clock stood still
    ["went on alone", 0, 600_000],
  ])("doesn't live longer when the clock %s", async (_, passed, shown) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { now } = performance;
    const reply = yes(await call(exporting, A));
    vi.spyOn(performance, "now").mockImplementation(() => now.call(performance) + passed);
    vi.setSystemTime(Date.now() + shown);
    expect((await call(exporting, A, reply)).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("is for the file that was asked about, whatever the tool makes of its arguments", async () => {
    let file = "a.mp4";
    const powers: CallContext["powers"] = (asking) => {
      const real = powersFor(asking);
      return { ...real, exporting: (dir) => real.exporting(dir, file, {}) };
    };
    const reply = yes(await call(exporting, A, undefined, { powers }));
    file = "b.mp4";
    expect((await call(exporting, A, reply, { powers })).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  it("acts on nothing more once a question waits, whatever the setting says by then", async () => {
    const powers: CallContext["powers"] = (asking) => {
      const real = powersFor(asking);
      return {
        ...real,
        exporting: async (...given) => {
          await real.exporting(...given);
          values["kinetic.agents.exporting"] = "allowed";
          return real.exporting(...given);
        },
      };
    };
    expect((await call(exporting, A, undefined, { powers })).asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
  });

  /** Changes one character of the part before or after the dot. */
  const bent = (state: string, part: 0 | 1) =>
    state
      .split(".")
      .map((s, i) => (i === part ? `${s[0] === "A" ? "B" : "A"}${s.slice(1)}` : s))
      .join(".");
  it.each<[string, (reply: Reply) => unknown]>([
    ["other arguments", (reply) => call(exporting, { out_file: "b.mp4" }, reply)],
    ["another tool", (reply) => call(edit, wide(), reply)],
    ["another client", (reply) => call(exporting, A, reply, { agent: "agent:other" })],
    ["a changed project", (reply) => saveOther().then(() => call(exporting, A, reply))],
    [
      "a changed state",
      ({ state = "", ...r }) => call(exporting, A, { ...r, state: bent(state, 0) }),
    ],
    [
      "a changed signature",
      ({ state = "", ...r }) => call(exporting, A, { ...r, state: bent(state, 1) }),
    ],
    [
      "no signature",
      ({ state = "", ...r }) => call(exporting, A, { ...r, state: state.split(".")[0] }),
    ],
    [
      "a state with something after it",
      ({ state = "", ...r }) => call(exporting, A, { ...r, state: `${state}.x` }),
    ],
    ["nonsense", (r) => call(exporting, A, { ...r, state: "é.é.é" })],
    ["no state", ({ answer }) => call(exporting, A, { state: undefined, answer })],
    [
      "a state from before a restart",
      (reply) => call(exporting, A, reply, { form: { approvals: new Approvals(), reply } }),
    ],
  ])("asks again for %s", async (_, again) => {
    const reply = yes(await call(exporting, A));
    const answer = (await again(reply)) as ToolAnswer;
    expect(form(answer).state).not.toBe(reply.state);
    expect(exportMp4).not.toHaveBeenCalled();
    expect(width()).toBe(1080);
  });

  it("lasts ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = await call(exporting, A);
    expect(form(first).question.expires).toBe(Date.now() + 600_000);
    vi.setSystemTime(Date.now() + 600_000);
    const second = await call(exporting, A, yes(first));
    expect(second.asks).toBeDefined();
    expect(exportMp4).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 599_999);
    expect((await call(exporting, A, yes(second))).asks).toBeUndefined();
    expect(exportMp4).toHaveBeenCalledTimes(1);
  });
});

describe("while a form is open", () => {
  it("other edits go on, and the answer takes its turn behind them", async () => {
    const queue = new EditQueue();
    /** As the server calls it (server.ts). */
    const inTurn = (input: object, reply?: Reply) => {
      const turn = queue.enter();
      const powers: CallContext["powers"] = (asked) => server("agent:Test Client", asked, turn);
      return call(edit, input, reply, { powers }).finally(() => turn.end());
    };
    const open = await inTurn(MOVE);
    const other = await inTurn(wide());
    expect((await inTurn(wide(), yes(other))).isError).toBeUndefined();
    expect(width()).toBe(110);
    // that changed the project, so the first one's yes is for an older one
    const again = await inTurn(MOVE, yes(open));
    expect(form(again).question.text).toBe(form(open).question.text);
    expect((await inTurn(MOVE, yes(again))).isError).toBeUndefined();
  });

  const toX = (value: number) => ({
    calls: [{ type: "setProp", payload: { clip: "c1", path: ["transform", "x"], value } }],
  });

  it("a change of something else asks again, with the same read_id", async () => {
    const asked = await call(edit, toX(7));
    await saveOther();
    const again = await call(edit, toX(7), yes(asked));
    expect(form(again).state).not.toBe(form(asked).state);
    expect((await call(edit, toX(7), yes(again))).isError).toBeUndefined();
  });

  it("a change of the same value is refused with the find to call, and no new form", async () => {
    const asked = await call(edit, toX(7));
    await save((doc) => {
      doc.tracks[0].clips[0].transform = { x: 5 };
    });
    const before = readFileSync(join(project, "project.json"));
    for (const reply of [yes(asked), undefined]) {
      const answer = await call(edit, toX(7), reply);
      expect(answer.asks).toBeUndefined();
      expect(text(answer)).toContain("conflict.changedSince");
      expect(text(answer)).toContain(`Accepted:\n- {"kind":"clip","item":"c1"`);
    }
    expect(readFileSync(join(project, "project.json"))).toEqual(before);
    await look();
    expect((await call(edit, toX(7))).asks).toBeDefined();
  });
});

describe("answers", () => {
  it.each<[string, unknown, string]>([
    ["decline", { action: "decline" }, "declined"],
    ["cancel", { action: "cancel" }, "declined"],
    ["Don't Allow", { action: "accept", content: { choice: DONT_ALLOW } }, "declined"],
    ["nothing chosen", { action: "accept", content: {} }, "declined"],
    ["no content", { action: "accept" }, "declined"],
    ["a wrong type", { action: "accept", content: { choice: true } }, "declined"],
    ["a list", { action: "accept", content: { choice: [ALLOW_ONCE] } }, "declined"],
    ["almost the words", { action: "accept", content: { choice: "allow once" } }, "declined"],
    [
      "more than the choice",
      { action: "accept", content: { choice: ALLOW_ONCE, note: "but not now" } },
      "declined",
    ],
    ["a no with the words", { action: "decline", content: { choice: ALLOW_ONCE } }, "declined"],
    ["no answer", undefined, "unanswered"],
    ["an empty answer", {}, "unanswered"],
    ["text", ALLOW_ONCE, "unanswered"],
  ])("takes %s for a no", async (_, answer, code) => {
    for (const [tool, input] of [
      [edit, wide()],
      [exporting, A],
    ] as const) {
      const { question, state } = form(await call(tool, input));
      const said = await call(tool, input, { state, answer });
      expect(said.asks).toBeUndefined();
      expect(text(said)).toContain(`Refused (approval.${code})`);
      expect(text(said)).toContain("Nothing was changed");
      expect(said.isError).toBe(true);
      // a no ends its question; one that went unanswered can still be answered
      const later = await call(tool, input, yes({ content: [], asks: { question, state } }));
      expect(later.asks === undefined).toBe(code === "unanswered");
    }
    const acted = code === "unanswered";
    expect(exportMp4).toHaveBeenCalledTimes(acted ? 1 : 0);
    expect(width()).toBe(acted ? 110 : 1080);
  });

  it("ends the question with a no although the setting is Blocked by then", async () => {
    const asked = await call(edit, wide());
    values["kinetic.agents.editing"] = "blocked";
    await call(edit, wide(), { state: form(asked).state, answer: { action: "decline" } });
    values["kinetic.agents.editing"] = "ask";
    expect((await call(edit, wide(), yes(asked))).asks).toBeDefined();
    expect(width()).toBe(1080);
  });

  it("holds a no although the setting is Allowed by then", async () => {
    const { state } = form(await call(edit, wide()));
    values["kinetic.agents.editing"] = "allowed";
    const said = await call(edit, wide(), { state, answer: { action: "decline" } });
    expect(text(said)).toContain("approval.declined");
    expect(width()).toBe(1080);
  });

  it("says nowhere that a person approved", async () => {
    const answer = await call(edit, wide(), yes(await call(edit, wide())));
    const note = readFileSync(join(project, ".kinetic", "agent-write.json"), "utf8");
    expect(`${text(answer)}${note}`).not.toMatch(/approv|allow|user|person/i);
    const dir = fileURLToPath(new URL("../../src/main/mcp/", import.meta.url));
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" }))
      if (file.endsWith(".ts"))
        expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(
          /(approved|allowed|confirmed) by (the|a) (user|person)|(user|person) (has )?(approved|confirmed|said yes)/i,
        );
  });
});

it("only the server's own code makes approvals", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const uses = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith("approval.ts"))
    .filter((f) => /\bApprovals\(/.test(readFileSync(join(src, f), "utf8")))
    .map((f) => f.replaceAll("\\", "/"));
  expect(uses).toEqual(["main/mcp/server.ts"]);
});
