/**
 * The page's part of the one ending (`ui/shell/app-ending.ts`): when main runs `endRun` (a quit,
 * a closed window, a restart) it asks the page to save what it holds (`savePage` in
 * main/page-ending.ts), and the page runs every registered step and answers whether all saved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Ending = typeof import("../../src/ui/shell/app-ending.js");
let m: Ending;
let send: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  send = vi.fn();
  vi.stubGlobal("window", { kinetic: { diagnostics: { send } } });
  vi.resetModules();
  m = await import("../../src/ui/shell/app-ending.js");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const logged = () => send.mock.calls.map((c) => (c[0] as { payload: { msg: string } }).payload.msg);

describe("saveForEnding", () => {
  it("runs every save step at once and answers true once all have saved", async () => {
    const calls: string[] = [];
    let finish: () => void = () => {};
    m.onEnding(async () => {
      calls.push("layout begins");
      await new Promise<void>((r) => (finish = r));
      calls.push("layout saved");
    });
    m.onEnding(async () => {
      calls.push("settings saved");
    });
    const saved = m.saveForEnding();
    await Promise.resolve();
    expect(calls).toEqual(["layout begins", "settings saved"]);
    finish();
    expect(await saved).toBe(true);
  });

  it("a step that fails answers false (a restart then stops), and is reported; the others still run", async () => {
    const other = vi.fn(async () => {});
    m.onEnding(async () => {
      throw new Error("disk full");
    });
    m.onEnding(other);
    expect(await m.saveForEnding()).toBe(false);
    expect(other).toHaveBeenCalled();
    expect(logged()).toEqual(["Ending: a page save failed"]);
  });

  it("a removed step doesn't run", async () => {
    const save = vi.fn(async () => {});
    const off = m.onEnding(save);
    off();
    expect(await m.saveForEnding()).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("has no ending of its own: main runs it (endRun), the page only answers", () => {
    expect(Object.keys(m).sort()).toEqual(["onEnding", "saveForEnding"]);
  });
});
