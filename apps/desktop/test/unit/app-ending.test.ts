/**
 * The page's part of an ending (`ui/shell/app-ending.ts`): it hands over what it holds (the
 * layout's pending autosave, the settings writes not answered yet), then main runs the one ending
 * sequence (`endRun` in main/end-run.ts: agents stopped, last writes, log, clean-exit mark).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Ending = typeof import("../../src/ui/shell/app-ending.js");
let m: Ending;

beforeEach(async () => {
  vi.resetModules();
  m = await import("../../src/ui/shell/app-ending.js");
});

describe("endApp", () => {
  it("runs every save step to its end before the end (main's one ending) starts", async () => {
    const calls: string[] = [];
    let finishSave: () => void = () => {};
    m.onEnding(async () => {
      calls.push("save begins");
      await new Promise<void>((r) => (finishSave = r));
      calls.push("save ends");
    });
    const done = m.endApp(async () => {
      calls.push("end");
    });
    await Promise.resolve();
    expect(calls).toEqual(["save begins"]);
    finishSave();
    await done;
    expect(calls).toEqual(["save begins", "save ends", "end"]);
  });

  it("has no agent phase of its own: stopping agents is main's endRun's first step", () => {
    expect(Object.keys(m).sort()).toEqual(["endApp", "onEnding"]);
  });

  it("a save step that fails stops the ending: no end, the app keeps running", async () => {
    const end = vi.fn(async () => {});
    m.onEnding(async () => {
      throw new Error("disk full");
    });
    await expect(m.endApp(end)).rejects.toThrow("disk full");
    expect(end).not.toHaveBeenCalled();
  });

  it("an end that fails can be asked again", async () => {
    let fail = true;
    const end = vi.fn(async () => {
      if (fail) throw new Error("couldn't save");
    });
    await expect(m.endApp(end)).rejects.toThrow("couldn't save");
    fail = false;
    await m.endApp(end);
    expect(end).toHaveBeenCalledTimes(2);
  });

  it("asked twice while it runs, it is one ending", async () => {
    const end = vi.fn(async () => {});
    await Promise.all([m.endApp(end), m.endApp(end)]);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("a removed step doesn't run", async () => {
    const save = vi.fn(async () => {});
    const off = m.onEnding(save);
    off();
    await m.endApp(async () => {});
    expect(save).not.toHaveBeenCalled();
  });
});
