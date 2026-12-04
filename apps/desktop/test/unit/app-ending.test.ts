/**
 * The phases every ending of the app shares (`ui/shell/app-ending.ts`): stop (agent work), then
 * save (the page's own writes), then the end itself (main).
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const logged = () => send.mock.calls.map((c) => (c[0] as { payload: { msg: string } }).payload.msg);

describe("endApp", () => {
  it("runs every stop step to its end before any save step starts, then the end", async () => {
    const calls: string[] = [];
    let finishStop: () => void = () => {};
    // the test-only registrant: an agent run that takes a moment to stop
    m.onEnding("stop", async () => {
      calls.push("stop begins");
      await new Promise<void>((r) => (finishStop = r));
      calls.push("stop ends");
    });
    m.onEnding("save", async () => {
      calls.push("save");
    });
    const done = m.endApp(async () => {
      calls.push("end");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(["stop begins"]);
    expect(m.agentsRefused()).toBe(true);
    finishStop();
    await done;
    expect(calls).toEqual(["stop begins", "stop ends", "save", "end"]);
  });

  it("a stop that hangs past the bound is reported; the save still happens, agents refused", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    m.onEnding("stop", () => new Promise<void>(() => {}));
    m.onEnding("save", async () => {
      calls.push(`save, agents refused: ${m.agentsRefused()}`);
    });
    const done = m.endApp(
      async () => {
        calls.push("end");
      },
      { stopBoundMs: 100 },
    );
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(calls).toEqual(["save, agents refused: true", "end"]);
    expect(logged()).toEqual(["Ending: work still running after 100 ms; saving without it"]);
  });

  it("a save step that fails stops the ending: no end, the app keeps running, agents may work", async () => {
    const end = vi.fn(async () => {});
    m.onEnding("save", async () => {
      throw new Error("disk full");
    });
    await expect(m.endApp(end)).rejects.toThrow("disk full");
    expect(end).not.toHaveBeenCalled();
    expect(m.agentsRefused()).toBe(false);
  });

  it("an end that fails gives agents back too, and the ending can be asked again", async () => {
    let fail = true;
    const end = vi.fn(async () => {
      if (fail) throw new Error("couldn't save");
    });
    await expect(m.endApp(end)).rejects.toThrow("couldn't save");
    expect(m.agentsRefused()).toBe(false);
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
    const off = m.onEnding("save", save);
    off();
    await m.endApp(async () => {});
    expect(save).not.toHaveBeenCalled();
  });
});
