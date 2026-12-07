/**
 * The kit's questions (`ui/look/kit/confirm.tsx`): `confirm` has no "Don't ask again", only
 * `confirmEdit` has, and only for an edit that goes through the undo history. The real dialog is
 * in `test/integration/app-settings.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_SECTIONS, CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { defineAskSetting, isAskSettingId } from "../../src/shared/settings/define.js";
import type { BooleanSetting } from "../../src/shared/settings/types.js";

const applyOp = vi.fn(async (..._args: unknown[]) => true);
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  applyOp: (...a: unknown[]) => applyOp(...a),
}));

import {
  type ConfirmAfterwards,
  confirm,
  confirmEdit,
  type RunResult,
  settledAnswer,
} from "../../src/ui/look/kit/confirm.js";
import {
  listSettings,
  loadSettings,
  registerSetting,
  setValue,
} from "../../src/ui/settings/registry.js";

const files: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
const bridge = {
  all: vi.fn(async () => structuredClone(files)),
  set: vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
    files[scope][id] = structuredClone(value);
  }),
  reset: vi.fn(async () => {}),
  onChanged: vi.fn(() => () => {}),
};
beforeEach(async () => {
  files.user = {};
  applyOp.mockClear();
  vi.stubGlobal("window", { kinetic: { settings: bridge, window: { setZoom: async () => {} } } });
  await loadSettings();
});
afterEach(() => vi.unstubAllGlobals());

const text = (s: string) => s as never;
const EDIT = { type: "setProjectPref", payload: { id: "kinetic.test.x", value: 1 } } as never;
const ASK = defineAskSetting({
  owner: "kinetic",
  section: "editing",
  name: "TestDelete",
  title: "settings.appearance.language.title",
  since: "0.7.0",
});

describe("confirm has no way to say 'don't ask again'", () => {
  it("askSetting is a type error on confirm", () => {
    // a type check only: never run
    const never = () =>
      confirm({
        title: text("Reset All Settings?"),
        action: text("Reset All"),
        // @ts-expect-error confirm takes no askSetting: only confirmEdit does
        askSetting: "kinetic.editing.askBeforeX",
      });
    expect(never).toBeTypeOf("function");
  });
  it("confirmEdit takes the history's own OperationCall, nothing else", () => {
    const never = () =>
      confirmEdit({
        title: text("Delete 3 clips?"),
        action: text("Delete"),
        // @ts-expect-error a plain function is not a history-recorded edit
        edit: () => {},
      });
    expect(never).toBeTypeOf("function");
  });
});

describe("confirmEdit and its askSetting", () => {
  it("defineAskSetting makes a user boolean, default true, named askBefore<Name>", () => {
    expect([ASK.id, ASK.scope, ASK.default]).toEqual([
      "kinetic.editing.askBeforeTestDelete",
      "user",
      true,
    ]);
    expect(isAskSettingId(ASK.id)).toBe(true);
    expect(isAskSettingId("kinetic.editing.editorCommand")).toBe(false);
  });
  it("while the setting is off, the edit is applied through the history and nothing is shown", async () => {
    registerSetting(ASK);
    await setValue(ASK.id, false);
    await expect(
      confirmEdit({
        title: text("Delete 3 clips?"),
        action: text("Delete"),
        edit: EDIT,
        askSetting: ASK,
      }),
    ).resolves.toBeUndefined();
    expect(applyOp).toHaveBeenCalledWith(EDIT, "you");
  });
  it("a question the edit asks is not queued behind confirmEdit's own: no deadlock (review)", async () => {
    await setValue(ASK.id, false);
    const inner = { type: "setProjectPref", payload: { id: "kinetic.test.y", value: 2 } } as never;
    // the edit asks again (as a setting guard would), and waits for that answer
    applyOp.mockImplementationOnce(async () => {
      await confirmEdit({
        title: text("Inner?"),
        action: text("Do"),
        edit: inner,
        askSetting: ASK,
      });
      return true;
    });
    const outer = confirmEdit({
      title: text("Delete 3 clips?"),
      action: text("Delete"),
      edit: EDIT,
      askSetting: ASK,
    });
    let stuck: ReturnType<typeof setTimeout> | undefined;
    const deadlock = new Promise<never>((_, no) => {
      stuck = setTimeout(
        () => no(new Error("deadlock: the inner question waited for the outer")),
        1000,
      );
    });
    await Promise.race([outer, deadlock]).finally(() => clearTimeout(stuck));
    expect(applyOp.mock.calls.map((c) => c[0])).toEqual([EDIT, inner]);
  });

  it("only defineAskSetting makes an askSetting: another setting is a type error", () => {
    const plain: BooleanSetting = ASK;
    const never = () =>
      confirmEdit({
        title: text("Delete?"),
        action: text("Delete"),
        edit: EDIT,
        // @ts-expect-error a plain setting, or an id string, is not an AskSetting
        askSetting: plain,
      });
    const alsoNever = () =>
      confirmEdit({
        title: text("Delete?"),
        action: text("Delete"),
        edit: EDIT,
        // @ts-expect-error an id string is not an AskSetting
        askSetting: ASK.id,
      });
    expect([never, alsoNever]).toHaveLength(2);
  });
  it("confirmEdit answers nothing, so its answer can't gate something else", () => {
    const never = async () => {
      // @ts-expect-error confirmEdit resolves to void: there is no answer to test
      if (await confirmEdit({ title: text("Delete?"), action: text("Delete"), edit: EDIT })) return;
    };
    expect(never).toBeTypeOf("function");
  });
});

describe("the checkbox's follow-up (afterwards)", () => {
  const steps: string[] = [];
  beforeEach(() => {
    steps.length = 0;
  });
  const afterwards: ConfirmAfterwards = {
    label: text("Restart Kinetic Afterwards"),
    busy: text("Saving…"),
    run: async () => {
      steps.push("afterwards");
    },
    declined: () => {
      steps.push("declined");
    },
  };
  const run: () => Promise<RunResult> = async () => {
    steps.push("run");
  };
  const phases: string[] = [];
  const phase = (p: string) => phases.push(p);

  it("ticked: the action runs first, then the follow-up, each under its own busy words", async () => {
    phases.length = 0;
    await settledAnswer({ run, afterwards }, true, phase);
    expect(steps).toEqual(["run", "afterwards"]);
    expect(phases).toEqual(["run", "afterwards"]);
  });
  it("unticked: the action runs, the follow-up doesn't, and its owner hears it was declined", async () => {
    await settledAnswer({ run, afterwards }, false);
    expect(steps).toEqual(["run", "declined"]);
  });
  it("an action that answers false changed nothing: no follow-up, nothing declined", async () => {
    await settledAnswer({ run: async () => false, afterwards }, true);
    expect(steps).toEqual([]);
  });
  it("an action that fails rejects, and the follow-up never runs", async () => {
    const failing = async () => {
      throw new Error("no disk");
    };
    await expect(settledAnswer({ run: failing, afterwards }, true)).rejects.toThrow("no disk");
    expect(steps).toEqual([]);
  });
  it("a follow-up that rejects doesn't undo the answer; the broken contract goes to diagnostics", async () => {
    const send = vi.fn();
    vi.stubGlobal("window", { kinetic: { settings: bridge, diagnostics: { send } } });
    const bad = { ...afterwards, run: async () => Promise.reject(new Error("restart failed")) };
    await expect(settledAnswer({ run, afterwards: bad }, true)).resolves.toEqual([]);
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls[0])).toContain("restart failed");
  });
  /** A work mark (ui/settled.ts) a test reads: what is marked right now. */
  const marks = () => {
    const open = new Set<number>();
    let next = 0;
    return {
      busy: () => open.size,
      begin: (_label: string) => {
        const id = next++;
        open.add(id);
        return () => open.delete(id);
      },
    };
  };

  it("the action and its follow-up are settled work, with no gap between them (a test can't read the end early)", async () => {
    const m = marks();
    const seen: number[] = [];
    await settledAnswer(
      {
        run: async () => {
          seen.push(m.busy());
          // the action's last reply arrives, then the follow-up starts some turns later
          await new Promise((r) => setTimeout(r, 0));
        },
        afterwards: {
          ...afterwards,
          run: async () => {
            seen.push(m.busy());
          },
        },
      },
      true,
      () => {},
      m.begin,
    );
    expect(seen).toEqual([1, 1]);
    expect(m.busy()).toBe(0);
  });

  it("a restart that never answers ends the mark once it is sent (main's own work takes over)", async () => {
    const m = marks();
    const sent: number[] = [];
    void settledAnswer(
      {
        run,
        afterwards: {
          ...afterwards,
          // like the restart: the IPC goes out after a delay, and the step never resolves
          run: (handedOff) =>
            new Promise<never>(() => {
              setTimeout(() => {
                sent.push(m.busy());
                handedOff();
                sent.push(m.busy());
              }, 20);
            }),
        },
      },
      true,
      () => {},
      m.begin,
    );
    await new Promise((r) => setTimeout(r, 0));
    // the restart isn't sent yet: still marked
    expect(m.busy()).toBe(1);
    await vi.waitFor(() => expect(sent).toEqual([1, 0]));
  });

  it("the mark ends when the action fails, and when the follow-up rejects", async () => {
    const m = marks();
    const failing = async () => {
      throw new Error("no disk");
    };
    await expect(
      settledAnswer({ run: failing, afterwards }, true, () => {}, m.begin),
    ).rejects.toThrow();
    expect(m.busy()).toBe(0);
    vi.stubGlobal("window", { kinetic: { settings: bridge, diagnostics: { send: vi.fn() } } });
    const bad = { ...afterwards, run: async () => Promise.reject(new Error("restart failed")) };
    await settledAnswer({ run, afterwards: bad }, true, () => {}, m.begin);
    expect(m.busy()).toBe(0);
    await settledAnswer({ run, afterwards }, false, () => {}, m.begin);
    expect(m.busy()).toBe(0);
  });

  it("what to say waits for the question to close: the action's, then the follow-up's, in order", async () => {
    const said: string[] = [];
    const says = await settledAnswer(
      {
        run: async () => ({ changed: true, say: () => said.push("imported") }),
        afterwards: { ...afterwards, run: async () => () => said.push("restart failed") },
      },
      true,
    );
    // nothing said yet: the kit calls these once the dialog has closed
    expect(said).toEqual([]);
    for (const say of says) say();
    expect(said).toEqual(["imported", "restart failed"]);
  });
  it("an action that changed nothing still has its say, and no follow-up runs", async () => {
    const said: string[] = [];
    const says = await settledAnswer(
      { run: async () => ({ changed: false, say: () => said.push("nothing usable") }), afterwards },
      true,
    );
    for (const say of says) say();
    expect([said, steps]).toEqual([["nothing usable"], []]);
  });
  it("a follow-up needs an action to follow: a type error without run", () => {
    const never = () =>
      // @ts-expect-error afterwards comes only with run (and busy)
      confirm({ title: text("Reset All Settings?"), action: text("Reset All"), afterwards });
    expect(never).toBeTypeOf("function");
  });
});

describe("guards", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "../../src");
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
    });

  /**
   * Every `export const NAME = defineAskSetting({ ..., section: "x" })` in `sources` must be named
   * as `askSetting: NAME` by a file of its own area. An area is a folder or file name of the
   * calling file's path; the check is approximate (the section string is matched to a path
   * segment, case-insensitively), because the code cannot know at run time who calls it.
   * Returns what is wrong, as sentences.
   */
  const askProblems = (sources: { path: string; text: string }[]) => {
    const problems: string[] = [];
    for (const { path, text } of sources) {
      // every call must be an exported const the pattern below reads: a bare, inline or
      // non-exported call (or a description holding "}") would slip past it
      const calls = [...text.matchAll(/defineAskSetting\(/g)].length;
      const read = [
        ...text.matchAll(/export const \w+\s*=\s*defineAskSetting\(\{[^}]*?section:\s*"[^"]+"/gs),
      ].length;
      if (calls !== read && !path.endsWith("define.ts"))
        problems.push(
          `${path}: a defineAskSetting( that is not an exported const this guard reads`,
        );
      for (const m of text.matchAll(
        /export const (\w+)\s*=\s*defineAskSetting\(\{[^}]*?section:\s*"([^"]+)"/gs,
      )) {
        const [, name, section] = m;
        const users = sources.filter((s) => new RegExp(`askSetting:\\s*${name}\\b`).test(s.text));
        if (users.length === 0) problems.push(`${name}: no confirmEdit names it`);
        else if (
          !users.some((u) =>
            u.path
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .includes((section ?? "").toLowerCase()),
          )
        )
          problems.push(
            `${name}: named only outside the "${section}" area (${users.map((u) => u.path).join(", ")})`,
          );
      }
    }
    return problems;
  };
  const readSources = () => walk(src).map((f) => ({ path: f, text: readFileSync(f, "utf8") }));

  it("every defineAskSetting constant is named by a confirmEdit in its own area", () => {
    expect(askProblems(readSources())).toEqual([]);
  });
  it("the guard flags a defineAskSetting( it cannot read", () => {
    const inline = `confirmEdit({ askSetting: defineAskSetting({ owner: "k", section: "a", name: "X" }) })`;
    const hidden = `const ASK_Y = defineAskSetting({ owner: "k", section: "a", name: "Y" });`;
    expect(askProblems([{ path: "a/x.ts", text: inline }])).toHaveLength(1);
    expect(askProblems([{ path: "a/y.ts", text: hidden }])).toHaveLength(1);
  });
  it("the guard catches a setting nothing asks about, and one asked from another area", () => {
    const def = `export const ASK_X = defineAskSetting({ owner: "kinetic", section: "timeline", name: "X" });`;
    expect(askProblems([{ path: "a/timeline/def.ts", text: def }])).toEqual([
      "ASK_X: no confirmEdit names it",
    ]);
    expect(
      askProblems([
        { path: "a/timeline/def.ts", text: def },
        { path: "a/ui/timeline/Clips.tsx", text: "confirmEdit({ askSetting: ASK_X })" },
      ]),
    ).toEqual([]);
    expect(
      askProblems([
        { path: "a/timeline/def.ts", text: def },
        { path: "a/ui/output/Panel.tsx", text: "confirmEdit({ askSetting: ASK_X })" },
      ]),
    ).toHaveLength(1);
  });
  it("no setting, section or command switches every question off at once", () => {
    const ids = [...CORE_SETTINGS.map((d) => d.id), ...CORE_SECTIONS.map((x) => x.id)];
    expect(
      ids.filter((id) => /confirm|askBefore|dontAsk|askAll/i.test(id) && !isAskSettingId(id)),
    ).toEqual([]);
    expect(CORE_SECTIONS.map((x) => x.id)).not.toContain("confirmations");
    const commands = readFileSync(join(src, "ui/commands/defaults.ts"), "utf8");
    expect(commands).not.toMatch(/id: "[^"]*(confirm|askBefore)/i);
  });
});
