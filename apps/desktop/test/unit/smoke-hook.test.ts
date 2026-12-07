import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastSession, markCleanExit, markRunning } from "../../src/main/crash-marker.js";
import {
  installSmokeHook,
  readyWhenShellMounts,
  SHELL_MOUNTED_CHANNEL,
  settingsWindowFact,
  smokeExit,
  smokeKeysFromEnv,
} from "../../src/main/smoke.js";

function setup(env: Record<string, string | undefined>) {
  const lines: string[] = [];
  const exits: number[] = [];
  const hook = installSmokeHook({
    env,
    userData: "/home/u/.config/Kinetic",
    sandbox: true,
    print: (l) => lines.push(l),
    exit: (c) => {
      exits.push(c);
    },
  });
  return { hook, lines, exits };
}

describe("smoke hook", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does nothing without KINETIC_SMOKE", () => {
    const { hook, lines, exits } = setup({});
    expect(hook).toBeUndefined();
    vi.advanceTimersByTime(120_000);
    expect(lines).toEqual([]);
    expect(exits).toEqual([]);
  });

  it("prints the ok line and exits 0 when the window is ready", () => {
    const { hook, lines, exits } = setup({ KINETIC_SMOKE: "1" });
    hook?.ready();
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { smoke: "ok", userData: "/home/u/.config/Kinetic", sandbox: true },
    ]);
    expect(exits).toEqual([0]);
    vi.advanceTimersByTime(120_000);
    expect(exits).toEqual([0]);
  });

  it("adds the facts it is given (languages, the menu bar's words) to the ok line, never over its own keys", async () => {
    const lines: string[] = [];
    const exits: number[] = [];
    const hook = installSmokeHook({
      env: { KINETIC_SMOKE: "1" },
      userData: "/u",
      sandbox: false,
      facts: async () => ({ languages: ["de", "en"], menu: ["Datei"], smoke: "fail" }),
      print: (l) => lines.push(l),
      exit: (c) => {
        exits.push(c);
      },
    });
    hook?.ready();
    await vi.waitFor(() => expect(exits).toEqual([0]));
    expect(JSON.parse(lines[0] ?? "")).toEqual({
      languages: ["de", "en"],
      menu: ["Datei"],
      smoke: "ok",
      userData: "/u",
      sandbox: false,
    });
  });

  it("still says ok when the facts can't be read, with the reason (the language check then fails on its own)", async () => {
    const lines: string[] = [];
    const exits: number[] = [];
    const hook = installSmokeHook({
      env: { KINETIC_SMOKE: "1" },
      userData: "/u",
      sandbox: true,
      facts: () => Promise.reject(new Error("page gone")),
      print: (l) => lines.push(l),
      exit: (c) => {
        exits.push(c);
      },
    });
    hook?.ready();
    await vi.waitFor(() => expect(exits).toEqual([0]));
    expect(JSON.parse(lines[0] ?? "")).toEqual({
      smoke: "ok",
      userData: "/u",
      sandbox: true,
      factsError: "page gone",
    });
  });

  it("prints the fail line and exits 1 after 60 s without a ready signal", () => {
    const { lines, exits } = setup({ KINETIC_SMOKE: "1" });
    vi.advanceTimersByTime(59_999);
    expect(exits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(JSON.parse(lines[0] ?? "")).toEqual({ smoke: "fail", reason: expect.any(String) });
    expect(exits).toEqual([1]);
  });
});

describe("smoke ready signal", () => {
  /** A stand-in for ipcMain: listeners get an event whose sender is the page that sent it. */
  const fakeIpc = () => {
    const bus = new EventEmitter();
    return {
      on: (ch: string, l: (e: { sender: unknown }) => void) => bus.on(ch, l),
      removeListener: (ch: string, l: (e: { sender: unknown }) => void) =>
        bus.removeListener(ch, l),
      send: (ch: string, sender: unknown) => bus.emit(ch, { sender }),
      count: (ch: string) => bus.listenerCount(ch),
    };
  };

  it("is the message the shell sends once it has mounted, not the page load", () => {
    // App's mount effect subscribes to project payloads; preload then sends this channel.
    expect(SHELL_MOUNTED_CHANNEL).toBe("project:listening");
  });

  it("calls ready once the UI window's shell has mounted, and only then", () => {
    const ipc = fakeIpc();
    const ui = {};
    const ready = vi.fn();
    readyWhenShellMounts(ipc, ui, { ready });
    ipc.send("did-finish-load", ui);
    ipc.send(SHELL_MOUNTED_CHANNEL, {}); // another page (not the UI window)
    expect(ready).not.toHaveBeenCalled();
    ipc.send(SHELL_MOUNTED_CHANNEL, ui);
    expect(ready).toHaveBeenCalledTimes(1);
    // It stops listening: a reload sends the message again.
    expect(ipc.count(SHELL_MOUNTED_CHANNEL)).toBe(0);
    ipc.send(SHELL_MOUNTED_CHANNEL, ui);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("listens to nothing without a smoke hook (a normal launch)", () => {
    const ipc = fakeIpc();
    readyWhenShellMounts(ipc, {}, undefined);
    expect(ipc.count(SHELL_MOUNTED_CHANNEL)).toBe(0);
  });
});

describe("smoke exit", () => {
  it("ends the run (the clean-exit mark included), drains stdout, then exits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-smoke-"));
    try {
      markRunning(dir);
      const order: string[] = [];
      await smokeExit(0, {
        end: async () => {
          order.push("end");
          markCleanExit(dir);
        },
        drain: async () => {
          order.push("drain");
        },
        exit: (c) => order.push(`exit${c}`),
      });
      expect(order).toEqual(["end", "drain", "exit0"]);
      expect(lastSession(dir, []).crashed).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("smokeKeysFromEnv", () => {
  it("reads a JSON array of key names, at most 40", () => {
    expect(smokeKeysFromEnv({ KINETIC_SMOKE_KEYS: '["a.b","c.d"]' })).toEqual(["a.b", "c.d"]);
    expect(
      smokeKeysFromEnv({
        KINETIC_SMOKE_KEYS: JSON.stringify(Array.from({ length: 50 }, (_, i) => `k${i}`)),
      }),
    ).toHaveLength(40);
  });

  it("gives none for anything else", () => {
    for (const v of [undefined, "", "nope", "{}", "[1]", '["a",2]', '"a"'])
      expect(smokeKeysFromEnv({ KINETIC_SMOKE_KEYS: v })).toEqual([]);
  });
});

describe("settingsWindowFact (#120: the smoke check opens a second window)", () => {
  it("is opened when the page drew Settings in its window and main has that window shown", async () => {
    expect(await settingsWindowFact({ open: async () => "opened", shown: () => true })).toBe(
      "opened",
    );
  });

  it("says what went wrong otherwise, and never throws", async () => {
    expect(await settingsWindowFact({ open: async () => "opened", shown: () => false })).toBe(
      "drawn, but main has no shown Settings window",
    );
    expect(
      await settingsWindowFact({ open: async () => "not drawn within 20 s", shown: () => true }),
    ).toBe("not drawn within 20 s");
    expect(await settingsWindowFact({ open: async () => undefined, shown: () => true })).toBe(
      "not reported",
    );
    expect(
      await settingsWindowFact({
        open: async () => {
          throw new Error("no such function");
        },
        shown: () => true,
      }),
    ).toBe("not opened: no such function");
  });
});
