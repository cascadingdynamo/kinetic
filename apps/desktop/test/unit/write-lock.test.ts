/**
 * The write lock between Kinetic processes (`main/write-lock.ts`, Task 22 review): each write of
 * project.json holds `.kinetic/write.lock` from its read through its rename, so the app and
 * `kinetic apply` (or two windows) can't rename over each other's change. The lock's rules run
 * through its seam (pids, clocks); the last tests hold it from a real second process.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { getEventListeners } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { createOperationContext, exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REAL_IO, slowIo } from "../../src/main/atomic-file.js";
import { KeyedFile } from "../../src/main/keyed-file.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import {
  CONFIRM_MS,
  DENIED_MS,
  HEARTBEAT_MS,
  POLL_MS,
  TURN_MS,
  WAIT_MS,
  WriteLocked,
  WriteLockFailed,
  withWriteLock,
  withWriteLockSync,
} from "../../src/main/write-lock.js";
import { keepsChange, projectWriteParts } from "../../src/shared/project-write.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { PROJECT_WRITE_STEPS } from "../helpers/test-timeouts.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";
import { OTHER_PID } from "./helpers/other-pid.js";

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  return {
    ...real,
    writeFileSync: vi.fn(real.writeFileSync),
    renameSync: vi.fn(real.renameSync),
    unlinkSync: vi.fn(real.unlinkSync),
    rmdirSync: vi.fn(real.rmdirSync),
  };
});

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, open: vi.fn(real.open) };
});

let dir: string;
const lock = () => join(dir, ".kinetic", "write.lock");
const owner = () =>
  statSync(lock()).isDirectory() ? join(lock(), readdirSync(lock())[0] as string) : lock();
const OTHER = { pid: OTHER_PID, token: "abcdef1234567890" };
const putLock = (body: unknown, extension = "json") => {
  mkdirSync(lock(), { recursive: true });
  writeFileSync(
    join(lock(), `${OTHER.token}.${extension}`),
    typeof body === "string" ? body : JSON.stringify(body),
  );
};

/** The bounded reader gets the size from before the other process changed the file. */
async function earlierSize(path: string, size: number) {
  const h = await open(path, "r");
  const st = await h.stat();
  st.size = size;
  vi.spyOn(h, "stat").mockResolvedValueOnce(st);
  vi.mocked(open).mockResolvedValueOnce(h);
}

/**
 * Real wall-clock time (as file times are) plus `offset`, and a fake monotonic clock: each poll
 * moves it on, and `onPoll` runs (another holder's heartbeat, a clock jump).
 */
function lease(onPoll: (mono: number) => void = () => {}) {
  let mono = 0;
  const c = {
    // a poll every 200 fake ms (not POLL_MS): a minute's wait is 300 polls of real file reads,
    // not 2,400, so a loaded machine can't push a test past its time limit
    pollMs: 200,
    offset: 0,
    now: () => Date.now() + c.offset,
    monotonic: () => mono,
    sleep: async (ms: number) => {
      mono += ms;
      onPoll(mono);
    },
  };
  return c;
}
/** Sets the lock's mtime to `ms` (wall clock). */
const touchLock = (ms: number) => utimesSync(owner(), ms / 1000, ms / 1000);

/** No real waiting: each poll moves a fake clock on. */
function clock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

beforeEach(() => {
  dir = realTempDir("kinetic-write-lock-");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("withWriteLock", () => {
  it("leaves room for reload within a ten-second edit on a 400 ms disk", async () => {
    mkdirSync(join(dir, ".kinetic"));
    writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const ft = fakeTimeIo();
    let complete = false;
    const write = applyProjectBatch(
      dir,
      [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
      slowIo(ft.io, 400),
    ).then((result) => {
      complete = true;
      return result;
    });
    try {
      const onTime = await ft.advanceUntil(() => complete, PROJECT_WRITE_STEPS * 400);
      const result = await ft.run(write);
      if ("problem" in result) throw new Error(result.reason);
      expect(existsSync(lock())).toBe(false);
      expect(onTime).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the lock while the write runs (pid, token, boot, start ticks) and removes it after", async () => {
    const seen = await withWriteLock(dir, async () => JSON.parse(readFileSync(owner(), "utf8")), {
      pid: 7,
      bootId: () => "boot-1",
      startOf: (pid) => (pid === 7 ? 555 : undefined),
    });
    expect(seen).toEqual({ pid: 7, token: expect.any(String), boot: "boot-1", ticks: 555 });
    // where neither is known (Windows, macOS): pid and token only
    const bare = await withWriteLock(dir, async () => JSON.parse(readFileSync(owner(), "utf8")), {
      pid: 7,
      bootId: () => undefined,
      startOf: () => undefined,
    });
    expect(bare).toEqual({ pid: 7, token: expect.any(String) });
    expect(existsSync(lock())).toBe(false);
    // and after a write that failed
    await expect(
      withWriteLock(dir, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(existsSync(lock())).toBe(false);
  });

  it("waits for another Kinetic's write, then runs", async () => {
    putLock(OTHER);
    const c = clock();
    let polls = 0;
    const ran = await withWriteLock(dir, async () => "ran", {
      alive: () => true,
      startOf: () => undefined,
      now: c.now,
      sleep: async (ms) => {
        await c.sleep(ms);
        // the other write ends after three looks
        if (++polls === 3) rmSync(lock(), { recursive: true });
      },
    });
    expect([ran, polls]).toEqual(["ran", 3]);
  });

  it("waits when a writer finishes its token between the size check and the read", async () => {
    putLock(OTHER);
    const file = owner();
    const c = lease(() => {
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(OTHER);
      rmSync(lock(), { recursive: true });
    });
    const result = await withWriteLock(dir, async () => "ran", {
      ...c,
      io: {
        readFile: async (path, max) => {
          if (path === file) await earlierSize(path, 0);
          return REAL_IO.readFile(path, max);
        },
      },
    });
    expect([result, c.monotonic()]).toEqual(["ran", c.pollMs]);
  });

  it.each(["a short read", "different bytes", "a busy read"])(
    "restarts confirmation of an unfinished lock after %s on the final check",
    async (change) => {
      const text = change === "a short read" ? "" : '{"pid":1';
      putLock(text, "tmp");
      touchLock(Date.now() - 60_000);
      const file = owner();
      const c = lease();
      let checks = 0;
      const write = withWriteLock(dir, async () => "ran", {
        ...c,
        alive: () => true,
        pollMs: CONFIRM_MS / 2,
        waitMs: 2 * CONFIRM_MS,
        io: {
          readFile: async (path, max) => {
            if (path === file && c.monotonic() === CONFIRM_MS && ++checks === 2) {
              if (change === "different bytes") return Buffer.from('{"pid":2');
              if (change === "a busy read")
                throw Object.assign(new Error("busy"), { code: "EBUSY" });
              await earlierSize(path, statSync(path).size + 1);
            }
            return REAL_IO.readFile(path, max);
          },
        },
      });
      await expect(write).rejects.toBeInstanceOf(WriteLocked);
      expect([checks, c.monotonic()]).toEqual([2, 2 * CONFIRM_MS]);
      expect(readFileSync(file, "utf8")).toBe(text);
    },
  );

  it("reports a token read failure without entering or removing the lock", async () => {
    putLock(OTHER);
    const error = Object.assign(new Error("disk error"), { code: "EIO" });
    const write = withWriteLock(dir, async () => "ran", {
      ...lease(),
      io: { readFile: () => Promise.reject(error) },
    });
    await expect(write).rejects.toBeInstanceOf(WriteLockFailed);
    await expect(write).rejects.toHaveProperty("cause", error);
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("refuses, running nothing, when the other write holds it through the wait", async () => {
    putLock(OTHER);
    const c = clock();
    let ran = false;
    const r = withWriteLock(
      dir,
      async () => {
        ran = true;
      },
      { alive: () => true, startOf: () => undefined, waitMs: 500, ...c },
    );
    await expect(r).rejects.toThrow(WriteLocked);
    await expect(r).rejects.toThrow(
      `another Kinetic (process ${OTHER_PID}) is writing this project`,
    );
    expect(ran).toBe(false);
    // the other's lock is left alone
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("removes a lock whose process is gone (a crash) and runs at once", async () => {
    putLock(OTHER);
    const c = clock();
    let polls = 0;
    await withWriteLock(dir, async () => {}, {
      alive: () => false,
      ...c,
      sleep: async () => {
        polls++;
      },
    });
    expect(polls).toBe(0);
    expect(existsSync(lock())).toBe(false);
  });

  it("a lock of this process's pid that it doesn't hold is left over (the pid came back)", async () => {
    putLock({ ...OTHER, pid: 99 });
    await withWriteLock(dir, async () => {}, { pid: 99, alive: () => true, waitMs: 0 });
    expect(existsSync(lock())).toBe(false);
  });

  it("Linux: a lock from another boot, or whose pid started at other ticks, is left over", async () => {
    const linux = { alive: () => true, bootId: () => "boot-2", waitMs: 0 };
    putLock({ ...OTHER, boot: "boot-1", ticks: 10 });
    await withWriteLock(dir, async () => {}, { ...linux, startOf: () => 10 });
    expect(existsSync(lock())).toBe(false);
    // same boot, the pid now a process that started at other ticks: reused
    putLock({ ...OTHER, boot: "boot-2", ticks: 10 });
    await withWriteLock(dir, async () => {}, { ...linux, startOf: () => 11 });
    expect(existsSync(lock())).toBe(false);
    // same boot, same ticks: the very process, still writing
    putLock({ ...OTHER, boot: "boot-2", ticks: 10 });
    await expect(
      withWriteLock(dir, async () => {}, { ...linux, startOf: () => 10 }),
    ).rejects.toThrow(WriteLocked);
  });

  it("without a start time, both writers respect an untouched lock until its process exits", async () => {
    putLock(OTHER);
    touchLock(Date.now() - 60_000);
    const c = lease();
    const write = vi.fn(() => "saved");
    expect(withWriteLockSync(dir, write, 0)).toBeUndefined();
    await expect(
      withWriteLock(dir, async () => write(), {
        ...c,
        alive: () => true,
        startOf: () => undefined,
        bootId: () => undefined,
      }),
    ).rejects.toMatchObject({ holder: OTHER_PID, legacy: false });
    expect(c.monotonic()).toBe(WAIT_MS);
    expect(write).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
    expect(await withWriteLock(dir, async () => write(), { alive: () => false, waitMs: 0 })).toBe(
      "saved",
    );
    expect(existsSync(lock())).toBe(false);
  });

  it("a timestamp before system startup cannot prove a live pid was reused", async () => {
    const body = { ...OTHER, boot: "same", ticks: 10 };
    putLock(body);
    touchLock(1_000);
    await expect(
      withWriteLock(dir, async () => "ran", {
        ...lease(),
        alive: () => true,
        bootId: () => "same",
        startOf: () => undefined,
      }),
    ).rejects.toThrow(WriteLocked);
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(body);
  });

  it("a live holder that keeps touching its lock is never taken, however old it looked", async () => {
    putLock(OTHER);
    touchLock(Date.now() - 60_000); // looked untouched when the wait began
    let last = 0;
    const c = lease((mono) => {
      if (mono - last >= HEARTBEAT_MS) {
        last = mono;
        touchLock(c.now()); // the holder's heartbeat
      }
    });
    const r = withWriteLock(dir, async () => {}, {
      alive: () => true,
      startOf: () => undefined,
      bootId: () => undefined,
      waitMs: 60_000,
      ...c,
    });
    await expect(r).rejects.toThrow(WriteLocked);
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("a clock jump (an NTP step) never makes a live lock stale", async () => {
    putLock({ ...OTHER, boot: "boot-1", ticks: 10 });
    touchLock(Date.now());
    let last = 0;
    const c = lease((mono) => {
      if (mono === 1_000) c.offset = 3_600_000; // the clock steps an hour on
      if (mono - last >= HEARTBEAT_MS) {
        last = mono;
        touchLock(c.now()); // the holder's heartbeat, on the stepped clock
      }
    });
    const r = withWriteLock(dir, async () => {}, {
      alive: () => true,
      startOf: () => 10,
      bootId: () => "boot-1",
      waitMs: 30_000,
      ...c,
    });
    await expect(r).rejects.toThrow(WriteLocked);
    // and the wait ran on the monotonic clock: the jump did not end it early
    expect(c.monotonic()).toBe(30_000);
    expect(existsSync(lock())).toBe(true);
  });

  it("its own lock is touched while held, and only while it is still its own", async () => {
    // each beat is awaited, never guessed at with timer turns: a busy thread pool (other file
    // work in the process) can hold a beat's read past any number of turns
    let beat: (() => Promise<void>) | undefined;
    let stopped = false;
    const touched: number[] = [];
    await withWriteLock(
      dir,
      async () => {
        await (beat as () => Promise<void>)();
        // another process judged it stale and took the name: no longer touched
        writeFileSync(owner(), JSON.stringify(OTHER));
        await (beat as () => Promise<void>)();
      },
      {
        now: () => 42_000,
        touch: async (_p, ms) => {
          touched.push(ms);
        },
        every: (ms, fn) => {
          expect(ms).toBe(HEARTBEAT_MS);
          beat = fn;
          return () => {
            stopped = true;
          };
        },
      },
    );
    expect([touched, stopped]).toEqual([[42_000], true]);
  });

  it("a beat still running when the write ends finishes before the lock is let go", async () => {
    let beat: (() => Promise<void>) | undefined;
    let finishTouch: (() => void) | undefined;
    let touchStarted: () => void = () => {};
    const started = new Promise<void>((r) => {
      touchStarted = r;
    });
    const order: string[] = [];
    await withWriteLock(
      dir,
      async () => {
        // the timer fires; its touch is slow (a busy disk) and the write ends meanwhile
        void (beat as () => Promise<void>)();
        await started;
        setTimeout(() => (finishTouch as () => void)(), 20);
      },
      {
        touch: () =>
          new Promise<void>((r) => {
            finishTouch = () => {
              order.push(`touched, lock ${existsSync(lock()) ? "held" : "gone"}`);
              r();
            };
            touchStarted();
          }),
        every: (_ms, fn) => {
          beat = fn;
          return () => {};
        },
      },
    );
    order.push(`released, lock ${existsSync(lock()) ? "held" : "gone"}`);
    // never a touch after the release, when the name may be another write's
    expect(order).toEqual(["touched, lock held", "released, lock gone"]);
  });

  it("does not reuse a heartbeat token read started before the write ended", async () => {
    let beat!: () => Promise<void>;
    const captured = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    await withWriteLock(
      dir,
      async () => {
        void beat();
        await captured.promise;
        writeFileSync(owner(), JSON.stringify(OTHER));
      },
      {
        every: (_interval, fn) => {
          beat = fn;
          return stopped.resolve;
        },
        io: {
          async readFile(path, max) {
            const bytes = await REAL_IO.readFile(path, max);
            if (!beat) return bytes;
            captured.resolve();
            await stopped.promise;
            return bytes;
          },
        },
      },
    );
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("checks the token again after a slow final touch", async () => {
    const ft = fakeTimeIo();
    const touching = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let beat!: () => Promise<void>;
    const run = withWriteLock(
      dir,
      async () => {
        void beat();
        await touching.promise;
      },
      {
        io: ft.io,
        every: (_ms, fn) => {
          beat = fn;
          return stopped.resolve;
        },
        touch: async () => {
          touching.resolve();
          await finish.promise;
        },
      },
    );
    await stopped.promise;
    try {
      await ft.settle();
      writeFileSync(owner(), JSON.stringify(OTHER));
    } finally {
      finish.resolve();
      await run;
    }
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("beats never overlap: one still running is the next one", async () => {
    let beat: (() => Promise<void>) | undefined;
    let touches = 0;
    await withWriteLock(
      dir,
      async () => {
        const b = beat as () => Promise<void>;
        await Promise.all([b(), b(), b()]);
      },
      {
        touch: async () => {
          touches++;
          await new Promise((r) => setTimeout(r, 5));
        },
        every: (_ms, fn) => {
          beat = fn;
          return () => {};
        },
      },
    );
    expect(touches).toBe(1);
  });

  it("an abort (Ctrl+C) ends the wait and runs nothing", async () => {
    putLock(OTHER);
    const ctl = new AbortController();
    let polls = 0;
    let ran = false;
    const r = withWriteLock(
      dir,
      async () => {
        ran = true;
      },
      {
        alive: () => true,
        signal: ctl.signal,
        ...clock(),
        sleep: async () => {
          if (++polls === 2) ctl.abort();
        },
      },
    );
    await expect(r).rejects.toMatchObject({ name: "AbortError" });
    expect([ran, polls]).toEqual([false, 2]);
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("a cleaner paused before unlink cannot remove a writer that has since entered", async () => {
    const cleaning = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const c = lease();
    c.offset = 60_000;
    let other: Promise<unknown> | undefined;
    const intruder = vi.fn(async () => {});
    await withWriteLock(
      dir,
      async () => {
        entered.resolve();
        await expect(other).resolves.toBeInstanceOf(WriteLocked);
        expect(intruder).not.toHaveBeenCalled();
        expect(JSON.parse(readFileSync(owner(), "utf8")).pid).toBe(process.pid);
      },
      {
        io: {
          writeNew: async (path, data) => {
            if (path.endsWith(".gitignore")) return REAL_IO.writeNew(path, data);
            const file = await open(path, "wx");
            try {
              other = withWriteLock(dir, intruder, {
                ...c,
                pid: OTHER_PID,
                alive: () => true,
                io: {
                  unlink: async (name) => {
                    cleaning.resolve();
                    await entered.promise;
                    await REAL_IO.unlink(name);
                  },
                },
              }).catch((error) => error);
              await Promise.race([cleaning.promise, other]);
              expect(c.monotonic()).toBe(CONFIRM_MS);
              await file.writeFile(data);
            } finally {
              await file.close();
            }
          },
        },
      },
    );
    expect(existsSync(lock())).toBe(false);
  });

  it("a writer whose temporary file was removed cannot publish or enter", async () => {
    const save = vi.fn(async () => {});
    let lost = false;
    await expect(
      withWriteLock(dir, save, {
        waitMs: 0,
        io: {
          rename: async (from, to) => {
            rmSync(from);
            putLock(OTHER);
            lost = true;
            await REAL_IO.rename(from, to);
          },
        },
      }),
    ).rejects.toThrow(WriteLocked);
    expect(lost).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("a shutdown save cannot enter if cleanup replaced its unfinished lock", async () => {
    const real = await vi.importActual<typeof import("node:fs")>("node:fs");
    const save = vi.fn(() => "saved");
    let unfinished = "";
    const spy = vi.mocked(writeFileSync).mockImplementation((path, data, options) => {
      real.writeFileSync(path, data, options);
      if (String(path).startsWith(lock())) {
        unfinished = String(path);
        spy.mockRestore();
        rmSync(lock(), { recursive: true });
        putLock(OTHER);
      }
    });
    try {
      expect(withWriteLockSync(dir, save, 0)).toBeUndefined();
      expect(unfinished).toMatch(/\.tmp$/);
      expect(save).not.toHaveBeenCalled();
      expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
    } finally {
      spy.mockRestore();
    }
  });

  it.each(["write", "rename"])("preserves a replacement after a failed %s", async (step) => {
    const error = Object.assign(new Error("disk error"), { code: "EIO" });
    const write = vi.fn(async () => {});
    let replaced = "";
    const fail = (path: string) => {
      replaced = path;
      rmSync(path);
      writeFileSync(path, "notes");
      throw error;
    };
    await expect(
      withWriteLock(dir, write, {
        io: {
          writeNew: async (path, data) => {
            await REAL_IO.writeNew(path, data);
            if (path.endsWith(".tmp") && step === "write") fail(path);
          },
          rename: async (path) => fail(path),
        },
      }),
    ).rejects.toHaveProperty("cause", error);
    expect(write).not.toHaveBeenCalled();
    expect(readFileSync(replaced, "utf8")).toBe("notes");
  });

  it.each(["staged", "destination", "published"])(
    "refuses a replaced %s token before running the write",
    async (step) => {
      const write = vi.fn(async () => {});
      let replaced = "";
      const replace = (file: string) => {
        replaced = file;
        writeFileSync(file, "notes");
      };
      await expect(
        withWriteLock(dir, write, {
          waitMs: 0,
          io: {
            writeNew: async (path, data) => {
              await REAL_IO.writeNew(path, data);
              if (!path.endsWith(".tmp")) return;
              if (step === "staged") replace(path);
              if (step === "destination") replace(path.replace(/\.tmp$/, ".json"));
            },
            rename: async (from, to) => {
              await REAL_IO.rename(from, to);
              if (step === "published") replace(to);
            },
          },
        }),
      ).rejects.toBeInstanceOf(WriteLocked);
      expect(write).not.toHaveBeenCalled();
      expect(readFileSync(replaced, "utf8")).toBe("notes");
    },
  );

  it.each(["create", "staged", "destination", "published", "release"])(
    "a shutdown save preserves another file at %s",
    async (step) => {
      const real = await vi.importActual<typeof import("node:fs")>("node:fs");
      let replaced = "";
      const replace = (file: string) => {
        replaced = file;
        real.writeFileSync(file, "notes");
      };
      const save = vi.fn(() => {
        if (step === "release") replace(owner());
        return "saved";
      });
      const create = vi.mocked(writeFileSync).mockImplementation((path, data, options) => {
        const file = String(path);
        if (file.endsWith(".tmp") && step === "create") replace(file);
        real.writeFileSync(path, data, options);
        if (!file.endsWith(".tmp")) return;
        if (step === "staged") replace(file);
        if (step === "destination") replace(file.replace(/\.tmp$/, ".json"));
      });
      const rename = vi.mocked(renameSync).mockImplementation((from, to) => {
        real.renameSync(from, to);
        if (step === "published") replace(String(to));
      });
      try {
        const result = withWriteLockSync(dir, save, 0);
        expect(result).toEqual(step === "release" ? { value: "saved" } : undefined);
        expect(save).toHaveBeenCalledTimes(step === "release" ? 1 : 0);
        expect(readFileSync(replaced, "utf8")).toBe("notes");
      } finally {
        create.mockRestore();
        rename.mockRestore();
      }
    },
  );

  it("leaves an older writer's empty token alone even if it fills after the last check", async () => {
    putLock("");
    await expect(
      withWriteLock(dir, async () => {}, { waitMs: 0, alive: () => true }),
    ).rejects.toThrow("another Kinetic is writing this project");
    touchLock(Date.now() - 60_000);
    const c = lease();
    const file = owner();
    let checks = 0;
    const write = vi.fn(async () => {});
    const result = withWriteLock(dir, write, {
      ...c,
      io: {
        stat: async (path) => {
          const st = await REAL_IO.stat(path);
          if (path === file && c.monotonic() === CONFIRM_MS && ++checks === 2)
            writeFileSync(file, JSON.stringify(OTHER));
          return st;
        },
      },
    });
    await expect(result).rejects.toMatchObject({ legacy: true });
    expect(write).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(OTHER);
  });

  const boot = "30666fe0-8101-479b-955d-735fbe11ed92";
  const staged = JSON.stringify({ ...OTHER, boot, ticks: 12345 });
  it.each([
    "",
    '{"pid":',
    JSON.stringify(OTHER).slice(0, -5),
    JSON.stringify(OTHER),
    JSON.stringify({ ...OTHER, ticks: 0 }),
    JSON.stringify({ ...OTHER, boot }),
    staged.slice(0, staged.indexOf(boot) + 21),
    staged.slice(0, -8),
    staged.slice(0, -3),
    staged,
  ])("recovers an abandoned stage after the grace period (%s)", async (bytes) => {
    putLock(bytes, "tmp");
    const file = owner();
    await expect(withWriteLock(dir, async () => {}, { waitMs: 0 })).rejects.toThrow(WriteLocked);
    utimesSync(file, 1, 1);
    const c = lease();
    await withWriteLock(dir, async () => {}, { ...c, alive: () => true });
    expect(c.monotonic()).toBe(CONFIRM_MS);
    expect(existsSync(lock())).toBe(false);
  });

  it.each([
    '{"pid":1}',
    '{"pid":1,"token":"1234',
    '{"pid":1,"other":true}',
    '{"pid":oops',
    `${JSON.stringify(OTHER).slice(0, -1)}nonsense`,
    JSON.stringify({ ...OTHER, unrelated: true }),
    JSON.stringify({ ...OTHER, pid: -1 }),
    JSON.stringify({ ...OTHER, pid: 0 }),
    JSON.stringify({ ...OTHER, pid: 2 ** 32 }),
    JSON.stringify({ ...OTHER, ticks: -1 }),
    JSON.stringify({ ...OTHER, ticks: Number.MAX_SAFE_INTEGER + 1 }),
    JSON.stringify({ ...OTHER, boot: 1 }),
    JSON.stringify({ ...OTHER, boot: "malformed" }),
    JSON.stringify({ ...OTHER, ticks: 3, boot }),
    `${staged}\n`,
    `${staged.slice(0, -2)}x`,
  ])("leaves an old temporary file that cannot be this writer's token (%s)", async (text) => {
    putLock(text, "tmp");
    touchLock(Date.now() - 60_000);
    const file = owner();
    await expect(
      withWriteLock(dir, async () => {}, { ...lease(), pollMs: CONFIRM_MS }),
    ).rejects.toThrow(WriteLocked);
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it.each(["name", "contents", "age", "read error", "file type", "replacement"])(
    "needs continuous confirmation when the unfinished claim changes (%s)",
    async (step) => {
      putLock('{"pid":', "tmp");
      const file = owner();
      utimesSync(file, 1, 1);
      let changed = false;
      const c = lease((ms) => {
        if (ms === 1000) changed = true;
        if (ms === 4000) changed = false;
      });
      await withWriteLock(dir, async () => {}, {
        ...c,
        pollMs: 1000,
        io: {
          readdir: async (path) => (step === "name" && changed ? ["notes"] : REAL_IO.readdir(path)),
          lstat: async (path) => {
            if (path === file && changed) {
              if (step === "file type") return REAL_IO.lstat(lock());
              if (step === "replacement") {
                const st = await REAL_IO.lstat(path);
                st.ino = st.ino === 1 ? 2 : 1;
                return st;
              }
            }
            return REAL_IO.lstat(path);
          },
          readFile: async (path, max) => {
            if (path === file && changed) {
              if (step === "contents") return Buffer.from("notes");
              if (step === "read error") throw Object.assign(new Error("busy"), { code: "EBUSY" });
            }
            return REAL_IO.readFile(path, max);
          },
          stat: async (path) => {
            const st = await REAL_IO.stat(path);
            if (step === "age" && changed) st.mtimeMs = c.now();
            return st;
          },
        },
      });
      expect(c.monotonic()).toBe(4000 + CONFIRM_MS);
    },
  );

  it("distinguishes an empty lock directory from an empty legacy file during confirmation", async () => {
    mkdirSync(lock(), { recursive: true });
    utimesSync(lock(), 1, 1);
    const original = join(dir, "original");
    const c = lease((ms) => {
      if (ms === 1000) {
        renameSync(lock(), original);
        writeFileSync(lock(), "");
        utimesSync(lock(), 1, 1);
      } else if (ms === 4000) {
        rmSync(lock());
        renameSync(original, lock());
      }
    });
    await withWriteLock(dir, async () => {}, { ...c, pollMs: 1000 });
    expect(c.monotonic()).toBe(4000 + CONFIRM_MS);
  });

  it("a legacy exclusive file create cannot enter while a new owner writes", async () => {
    await withWriteLock(dir, async () => {
      await expect(REAL_IO.writeNew(lock(), JSON.stringify(OTHER))).rejects.toMatchObject({
        code: "EEXIST",
      });
      await expect(REAL_IO.unlink(lock())).rejects.toThrow();
      expect(existsSync(owner())).toBe(true);
    });
  });

  it("keeps a stalled holder when its boot and process start still match", async () => {
    putLock({ ...OTHER, boot: "same", ticks: 3 });
    touchLock(Date.now() - 60_000);
    await expect(
      withWriteLock(dir, async () => {}, {
        alive: () => true,
        bootId: () => "same",
        startOf: () => 3,
        ...lease(),
      }),
    ).rejects.toThrow(WriteLocked);
  });

  it.each(["settings.json", "project.json"] as const)(
    "a pause at the last rename of %s cannot lose another writer's save (#410)",
    async (name) => {
      const file = join(dir, name);
      const project = name === "project.json";
      writeFileSync(file, JSON.stringify(project ? exampleProject() : { version: 2, values: {} }));
      // The second process sees a minute without a heartbeat and cannot check the start time.
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      let attempts = 0;
      let saved = false;
      const rename = async (from: string, to: string) => {
        if (to === file) {
          if (++attempts === 1) throw Object.assign(new Error("busy"), { code: "EBUSY" });
          const c = lease();
          c.offset = 60_000;
          await withWriteLock(
            dir,
            async () => {
              const other = JSON.parse(readFileSync(file, "utf8"));
              other.arrived = true;
              writeFileSync(file, JSON.stringify(other));
              saved = true;
            },
            {
              ...c,
              pid: OTHER_PID,
              alive: () => true,
              bootId: () => undefined,
              startOf: () => undefined,
            },
          ).catch((error) => {
            if (!(error instanceof WriteLocked)) throw error;
          });
        }
        return REAL_IO.rename(from, to);
      };
      try {
        if (project) {
          const result = await applyProjectBatch(
            dir,
            [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
            { rename },
          );
          expect(result).not.toHaveProperty("problem");
        } else {
          const app = await KeyedFile.load(dir, name, { rename });
          await app.file.set("a.b.app", 1);
        }
        expect(attempts).toBe(2);
        const disk = JSON.parse(readFileSync(file, "utf8"));
        expect({ saved, arrived: !!disk.arrived }).toEqual({ saved: false, arrived: false });
        if (project) expect(disk.tracks[1].clips[1].from).toBe(150);
        else expect(disk.values["a.b.app"]).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("recovers an abandoned empty lock after the grace period", async () => {
    mkdirSync(lock(), { recursive: true });
    utimesSync(lock(), 1, 1);
    await withWriteLock(dir, async () => {}, lease());
    expect(existsSync(lock())).toBe(false);
  });

  it.each(["notes.txt", "1234567890abcdef.json", "1234567890abcdef.tmp"])(
    "leaves unexpected contents at %s untouched",
    async (name) => {
      mkdirSync(lock(), { recursive: true });
      const foreign = join(lock(), name);
      writeFileSync(foreign, "notes");
      utimesSync(foreign, 1, 1);
      await expect(withWriteLock(dir, async () => {}, lease())).rejects.toThrow(WriteLocked);
      expect(readFileSync(foreign, "utf8")).toBe("notes");
    },
  );

  it("never follows a substituted lock directory during a beat or release", async () => {
    const elsewhere = join(dir, "elsewhere");
    let beat!: () => Promise<void>;
    let touched = false;
    let original = "";
    await withWriteLock(
      dir,
      async () => {
        original = owner();
        renameSync(lock(), elsewhere);
        symlinkSync(elsewhere, lock(), "junction");
        await beat();
      },
      {
        touch: async () => {
          touched = true;
        },
        every: (_ms, fn) => {
          beat = fn;
          return () => {};
        },
      },
    );
    expect(touched).toBe(false);
    expect(existsSync(original)).toBe(true);
  });

  it.each(["release", "reap"])(
    "a delayed %s cannot unlock a live successor (#266)",
    async (step) => {
      // A is about to unlink a lease. B reaches that same decision and takes over first.
      // Resume A while B holds the lock. C must still find B's lease, with no gap.
      let successor = false;
      let intruded = false;
      let blockedBy: number | null = null;
      const late = async (path: string) => {
        await withWriteLock(
          dir,
          async () => {
            successor = true;
            await REAL_IO.unlink(path).catch(() => {});
            await withWriteLock(
              dir,
              async () => {
                intruded = true;
              },
              {
                pid: 303,
                alive: () => true,
                waitMs: 0,
                startOf: () => undefined,
              },
            ).catch((e) => {
              if (!(e instanceof WriteLocked)) throw e;
              blockedBy = e.holder;
            });
          },
          { pid: 202, alive: () => false },
        );
      };
      if (step === "reap") putLock(OTHER);
      await withWriteLock(dir, async () => {}, {
        pid: 101,
        alive: () => false,
        io: { unlink: (path) => (successor ? REAL_IO.unlink(path) : late(path)) },
      });
      expect(successor).toBe(true);
      expect(intruded).toBe(false);
      expect(blockedBy).toBe(202);
      expect(existsSync(lock())).toBe(false);
    },
  );

  it.each(["abort", "timeout", "zero wait"])(
    "%s ends a queued wait even while the earlier write is stuck (#410)",
    async (stop) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      const ft = fakeTimeIo();
      const ctl = new AbortController();
      const release = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const calls: string[] = [];
      const first = withWriteLock(dir, async () => {
        started.resolve();
        await release.promise;
        throw new Error("save failed");
      }).catch((e) => e.message);
      await started.promise;
      const waiting = withWriteLock(dir, async () => calls.push("cancelled"), {
        waitMs: stop === "zero wait" ? 0 : 100,
        signal: ctl.signal,
      }).catch((e) => e);
      const next = withWriteLock(dir, async () => calls.push("next"));
      const last = withWriteLock(dir, async () => calls.push("last"));
      try {
        if (stop === "abort") ctl.abort(new Error("stopped"));
        if (stop === "timeout") await ft.advance(100);
        else await ft.settle();
        const outcome = await Promise.race([waiting, "still waiting"]);
        if (stop === "abort") expect(outcome).toBe(ctl.signal.reason);
        else expect(outcome).toBeInstanceOf(WriteLocked);
        expect(getEventListeners(ctl.signal, "abort")).toHaveLength(0);
        expect(calls).toEqual([]);
      } finally {
        release.resolve();
        try {
          await ft.run(Promise.all([first, waiting, next, last]));
          expect(vi.getTimerCount()).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      }
      expect(await first).toBe("save failed");
      expect(calls).toEqual(["next", "last"]);
    },
  );

  it("uses one wait budget for the folder queue and another process's lock (#410)", async () => {
    const c = lease();
    const first = withWriteLock(dir, () => c.sleep(4_950), {
      io: {
        rmdir: async (path) => {
          await REAL_IO.rmdir(path);
          if (path === lock()) putLock(OTHER);
        },
      },
    });
    const queued = withWriteLock(dir, async () => "ran", {
      ...c,
      waitMs: 5_000,
      alive: () => true,
      sleep: async (ms) => {
        await c.sleep(ms);
        rmSync(lock(), { recursive: true });
      },
    });
    await first;
    await expect(queued).rejects.toBeInstanceOf(WriteLocked);
    expect(c.monotonic()).toBe(5_000);
  });

  it.each([
    ["abort", "claim"],
    ["timeout", "claim"],
    ["abort", "blocked folder"],
    ["timeout", "blocked folder"],
  ])("a queued write stops on %s during the final %s check (#410)", async (stop, step) => {
    const folder = join(dir, ".kinetic");
    if (step === "blocked folder") writeFileSync(folder, "not a folder");
    const ctl = new AbortController();
    const reason = new Error("cancelled");
    let now = 0;
    const first = withWriteLock(dir, async () => {
      now = WAIT_MS - 1;
    });
    const interrupt = () => {
      if (stop === "abort") ctl.abort(reason);
      else now = WAIT_MS;
    };
    const write = vi.fn(async () => {});
    const queued = withWriteLock(dir, write, {
      signal: ctl.signal,
      monotonic: () => now,
      io: {
        lstat: async (path) => {
          const stat = await REAL_IO.lstat(path);
          if (path === folder && stat.isFile()) interrupt();
          return stat;
        },
        readdir: async (path) => {
          const names = await REAL_IO.readdir(path);
          if (path === lock()) interrupt();
          return names;
        },
      },
    });
    await first;
    if (stop === "abort") await expect(queued).rejects.toBe(reason);
    else await expect(queued).rejects.toBeInstanceOf(WriteLocked);
    expect(write).not.toHaveBeenCalled();
    expect(existsSync(lock())).toBe(false);
    expect(await withWriteLock(dir, async () => "next", { waitMs: 0 })).toBe("next");
  });

  it("shares the pause for another process even if the front writer gives up (#410)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const ft = fakeTimeIo();
    const ctl = new AbortController();
    try {
      await withWriteLock(dir, () => ft.advance(TURN_MS));
      const front = withWriteLock(dir, async () => "ran", { waitMs: POLL_MS }).catch((e) => e);
      const next = withWriteLock(
        dir,
        async () => {
          const started = performance.now();
          expect(getEventListeners(ctl.signal, "abort")).toHaveLength(0);
          ctl.abort();
          return started;
        },
        { waitMs: 2 * POLL_MS + 1, signal: ctl.signal },
      );
      expect(await ft.run(Promise.all([front, next]))).toEqual([
        expect.any(WriteLocked),
        TURN_MS + 2 * POLL_MS,
      ]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after a second of writes without a gap, pauses once with the lock free", async () => {
    let t = 1_000_000;
    const freeAtPause: boolean[] = [];
    vi.spyOn(performance, "now").mockImplementation(() => t);
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 2 * POLL_MS) freeAtPause.push(!existsSync(lock()));
      return setImmediate(fn);
    }) as unknown as typeof setTimeout);
    const write = (took: number) =>
      withWriteLock(dir, async () => {
        t += took;
      });
    try {
      await write(TURN_MS - 1);
      await write(1);
      expect(freeAtPause).toEqual([]);
      await write(1);
      expect(freeAtPause).toEqual([true]);
      await write(TURN_MS); // counted anew from the pause
      expect(freeAtPause).toEqual([true]);
      t += POLL_MS + 1; // a gap another process's poll fits in
      await write(1);
      expect(freeAtPause).toEqual([true]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("a shutdown save shares only this process's active lock", async () => {
    const seen: string[] = [];
    const sync = (step: string) => {
      if (existsSync(lock()) && withWriteLockSync(dir, () => "ran", 0)?.value === "ran")
        seen.push(step);
    };
    await withWriteLock(dir, async () => sync("held"), {
      io: {
        mkdir: async (path, recursive) => {
          await REAL_IO.mkdir(path, recursive);
          sync("made, not named");
        },
        writeNew: async (path, data) => {
          await REAL_IO.writeNew(path, data);
          sync("staged");
        },
        unlink: async (path) => {
          sync("releasing");
          await REAL_IO.unlink(path);
          sync("name gone");
        },
      },
    });
    expect(seen).toEqual(["held"]);
    putLock({ ...OTHER, pid: process.pid });
    expect(withWriteLockSync(dir, () => "ran", 0)).toBeUndefined();
    rmSync(join(lock(), `${OTHER.token}.json`));
    expect(withWriteLockSync(dir, () => "ran", 0)).toBeUndefined(); // another's, not named yet
  });

  it("reserves this process's token before publishing the lock", async () => {
    let checked = false;
    await withWriteLock(dir, async () => {}, {
      io: {
        rename: async (from, to) => {
          await REAL_IO.rename(from, to);
          await expect(withWriteLock(dir, async () => {}, { waitMs: 0 })).rejects.toThrow(
            WriteLocked,
          );
          checked = true;
        },
      },
    });
    expect(checked).toBe(true);
  });

  it("bounds repeated stale takeovers even when every reaping succeeds", async () => {
    let makes = 0;
    let tick = 0;
    const write = withWriteLock(
      dir,
      async () => {
        throw new Error("entered");
      },
      {
        pid: 7,
        alive: () => false,
        waitMs: 1,
        monotonic: () => tick++,
        io: {
          mkdir: async (path, recursive) => {
            if (path !== lock()) return REAL_IO.mkdir(path, recursive);
            // A different abandoned lock wins each race. Fail deterministically before an endless loop.
            if (++makes > 3) throw new Error("attempt limit ignored");
            putLock(OTHER);
            await REAL_IO.mkdir(path, recursive);
          },
        },
      },
    );
    await expect(write).rejects.toThrow(WriteLocked);
    expect(makes).toBeLessThanOrEqual(2);
  });

  it("a delayed claimant cannot enter a replacement directory", async () => {
    let attempted = false;
    let inside = false;
    let ran = false;
    await expect(
      withWriteLock(
        dir,
        async () => {
          ran = true;
        },
        {
          waitMs: 0,
          pid: 7,
          alive: (pid) => pid === OTHER.pid,
          io: {
            writeNew: async (path, data) => {
              if (path.endsWith(".gitignore")) return REAL_IO.writeNew(path, data);
              attempted = true;
              // Recovery took an empty directory before the paused creator wrote its lease.
              await REAL_IO.rmdir(lock());
              await REAL_IO.mkdir(lock(), false);
              await REAL_IO.writeNew(
                join(lock(), "1234567890abcdef.json"),
                JSON.stringify({ ...OTHER, token: "1234567890abcdef" }),
              );
              await REAL_IO.writeNew(path, data);
              inside = true;
            },
          },
        },
      ),
    ).rejects.toThrow(WriteLocked);
    expect([attempted, inside, ran]).toEqual([true, true, false]);
    expect(readdirSync(lock())).toEqual(["1234567890abcdef.json"]);
  });

  it("never removes a lock that isn't its own when it ends", async () => {
    await withWriteLock(dir, async () => {
      // another process judged ours stale and took the name meanwhile
      writeFileSync(owner(), JSON.stringify(OTHER));
    });
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("a matching token alone cannot authorize shutdown or release", async () => {
    const save = vi.fn(() => "saved");
    await withWriteLock(dir, async () => {
      const body = JSON.parse(readFileSync(owner(), "utf8"));
      writeFileSync(owner(), JSON.stringify({ ...body, pid: OTHER_PID }));
      withWriteLockSync(dir, save, 0);
    });
    expect(save).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(owner(), "utf8")).pid).toBe(OTHER_PID);
  });

  it.each(["read", "close"])("releases its owner file if the claim fails at %s", async (step) => {
    const error = Object.assign(new Error("claim failed"), { code: "EIO" });
    await expect(
      withWriteLock(dir, async () => {}, {
        io: {
          writeNew: async (path, bytes) => {
            await REAL_IO.writeNew(path, bytes);
            if (step === "close" && !path.endsWith(".gitignore")) throw error;
          },
          readdir: async () => {
            throw error;
          },
        },
      }),
    ).rejects.toThrow("claim failed");
    expect(existsSync(lock())).toBe(false);
  });

  it.each(["EROFS", "EACCES", "EPERM"])(
    "reports a read-only lock folder without starting a write (%s)",
    async (code) => {
      mkdirSync(join(dir, ".kinetic"));
      const text = JSON.stringify(exampleProject());
      writeFileSync(join(dir, "project.json"), text);
      const r = await applyProjectBatch(
        dir,
        [{ type: "moveClip", payload: { clip: "box", from: 150 } }],
        {
          mkdir: async () => {
            throw Object.assign(new Error(code), { code });
          },
        },
      );
      expect(r).toMatchObject({
        problem: {
          key: code === "EROFS" ? "project.write.readOnlyDisk" : "project.write.readOnly",
        },
        code,
      });
      expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(text);
    },
  );

  describe("on Windows, which denies a folder while it goes away", () => {
    const real = process.platform;
    beforeEach(() => Object.defineProperty(process, "platform", { value: "win32" }));
    afterEach(() => Object.defineProperty(process, "platform", { value: real }));
    it("cleans up after failed publication when the folder is briefly denied", async () => {
      const failure = Object.assign(new Error("cannot publish"), { code: "EIO" });
      let denied = false;
      await expect(
        withWriteLock(dir, async () => {}, {
          io: {
            rename: () => Promise.reject(failure),
            rmdir: async (path) => {
              if (!denied) {
                denied = true;
                throw Object.assign(new Error("denied"), { code: "EPERM" });
              }
              await REAL_IO.rmdir(path);
            },
          },
        }),
      ).rejects.toHaveProperty("cause", failure);
      expect(denied).toBe(true);
      expect(existsSync(lock())).toBe(false);
    });

    it("retries brief denials while releasing a shutdown save", async () => {
      const { unlinkSync, rmdirSync } = await import("node:fs");
      const denied = () => {
        throw Object.assign(new Error("denied"), { code: "EPERM" });
      };
      vi.mocked(unlinkSync).mockImplementationOnce(denied);
      vi.mocked(rmdirSync).mockImplementationOnce(denied);
      expect(withWriteLockSync(dir, () => "saved")).toEqual({ value: "saved" });
      expect(existsSync(lock())).toBe(false);
    });

    it.each(["shutdown", "release", "reap", "stage"])(
      "checks ownership again if %s removal is denied",
      async (step) => {
        let replaced = "";
        const denied = (file: string) => {
          replaced = file;
          writeFileSync(file, "notes");
          throw Object.assign(new Error("denied"), { code: "EPERM" });
        };
        if (step === "shutdown") {
          const { unlinkSync } = await import("node:fs");
          vi.mocked(unlinkSync).mockImplementationOnce((file) => denied(String(file)));
          expect(withWriteLockSync(dir, () => "saved")).toEqual({ value: "saved" });
        } else {
          if (step === "reap") putLock(OTHER);
          const write = withWriteLock(dir, async () => "saved", {
            waitMs: 0,
            alive: () => false,
            io: {
              rename: async (from, to) => {
                if (step === "stage") throw new Error("rename failed");
                await REAL_IO.rename(from, to);
              },
              unlink: async (file) => (replaced ? REAL_IO.unlink(file) : denied(file)),
            },
          });
          if (step === "stage") await expect(write).rejects.toThrow("rename failed");
          else if (step === "reap") await expect(write).rejects.toBeInstanceOf(WriteLocked);
          else await expect(write).resolves.toBe("saved");
        }
        expect(readFileSync(replaced, "utf8")).toBe("notes");
      },
    );
    /** Denies the lock's folder `times` times, on a clock that only a wait moves on. */
    const denying = (code: string, times: number) => {
      let mono = 0;
      let left = times;
      return {
        monotonic: () => mono,
        sleep: async (ms: number) => {
          mono += ms;
        },
        io: {
          mkdir: async (path: string, recursive: boolean) => {
            if (path === lock() && left-- > 0) throw Object.assign(new Error(code), { code });
            await REAL_IO.mkdir(path, recursive);
          },
        },
      };
    };

    it.each(["EPERM", "EACCES"])("waits for it and then writes (%s)", async (code) => {
      expect(await withWriteLock(dir, async () => "ran", denying(code, 3))).toBe("ran");
      expect(existsSync(lock())).toBe(false);
    });

    it("counts each denial from its own start, not from one before another write", async () => {
      const o = denying("EPERM", 1);
      const { mkdir } = o.io;
      let tries = 0;
      o.io.mkdir = async (path, recursive) => {
        // denied, then held by another write for longer than a denial may last, then denied again
        const error = { 2: "EEXIST", 3: "EPERM" }[path === lock() ? ++tries : 0];
        if (error === "EEXIST") putLock({ ...OTHER, pid: process.ppid });
        if (error) throw Object.assign(new Error(error), { code: error });
        await mkdir(path, recursive);
      };
      const { sleep } = o;
      o.sleep = async (ms) => {
        await sleep(tries === 2 ? DENIED_MS : ms);
        rmSync(lock(), { recursive: true, force: true });
      };
      expect(await withWriteLock(dir, async () => "ran", o)).toBe("ran");
      expect(tries).toBe(4);
    });

    it("calls it locked, not denied, when the whole wait ends first", async () => {
      const o = { ...denying("EPERM", Number.POSITIVE_INFINITY), waitMs: DENIED_MS / 2 };
      await expect(withWriteLock(dir, async () => {}, o)).rejects.toThrow(WriteLocked);
    });

    it.each(["EPERM", "ENOTEMPTY"])(
      "leaves no lock when its removal is denied (%s)",
      async (code) => {
        let denied = 0;
        const once = async (file: string) => {
          // as Windows: the token's file goes, but is still there for an instant
          if (denied++ === 0) {
            if (code === "ENOTEMPTY") writeFileSync(file, "");
            throw Object.assign(new Error(code), { code });
          }
          rmSync(file, { force: true });
        };
        let token = "";
        const io = {
          unlink: async (path: string) => {
            token = path;
            await REAL_IO.unlink(path);
          },
          rmdir: async (path: string) => {
            if (path === lock()) await once(token);
            await REAL_IO.rmdir(path);
          },
        };
        expect(await withWriteLock(dir, async () => "ran", { io })).toBe("ran");
        expect(denied).toBe(2);
        expect(existsSync(lock())).toBe(false);
      },
    );

    it("removes its token although the first try is denied, done or not", async () => {
      for (const done of [true, false]) {
        let denied = false;
        const unlink = async (path: string) => {
          if (denied) return REAL_IO.unlink(path);
          denied = true;
          if (done) await REAL_IO.unlink(path);
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        };
        await withWriteLock(dir, async () => {}, { io: { unlink } });
        expect(existsSync(lock())).toBe(false);
      }
    });

    it("leaves no lock when reading its own token is denied once", async () => {
      let denied = false;
      const readFile = async (path: string) => {
        if (denied) return REAL_IO.readFile(path);
        denied = true;
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      };
      await withWriteLock(dir, async () => {}, { io: { readFile } });
      expect(denied).toBe(true);
      expect(existsSync(lock())).toBe(false);
    });

    it("leaves a lock another process took meanwhile", async () => {
      let tries = 0;
      const rmdir = async (path: string) => {
        if (tries++ > 0) return REAL_IO.rmdir(path);
        putLock(OTHER);
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      };
      await withWriteLock(dir, async () => {}, { io: { rmdir } });
      expect(tries).toBe(2);
      expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
    });

    it("removes a dead process's lock although that is denied once", async () => {
      putLock(OTHER);
      let denied = false;
      const rmdir = async (path: string) => {
        if (!denied) {
          denied = true;
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        }
        await REAL_IO.rmdir(path);
      };
      const o = { io: { rmdir }, alive: () => false, waitMs: 1_000 };
      expect(await withWriteLock(dir, async () => "ran", o)).toBe("ran");
    });

    it("says so when it stays denied, and writes nothing", async () => {
      const fn = vi.fn(async () => {});
      const o = denying("EPERM", Number.POSITIVE_INFINITY);
      await expect(withWriteLock(dir, fn, o)).rejects.toThrow(WriteLockFailed);
      expect(fn).not.toHaveBeenCalled();
      expect(o.monotonic()).toBe(DENIED_MS);
    });
  });

  it("a failed ignore-file write never opens an unguarded window for another claimant", async () => {
    mkdirSync(join(dir, ".kinetic"));
    let ran = false;
    await expect(
      withWriteLock(
        dir,
        async () => {
          ran = true;
        },
        {
          io: {
            writeNew: async () => {
              throw Object.assign(new Error("denied"), { code: "EACCES" });
            },
          },
        },
      ),
    ).rejects.toThrow();
    expect(ran).toBe(false);
  });

  it("cannot bypass an existing lock when creating the local ignore file fails", async () => {
    putLock(OTHER);
    let ran = false;
    await expect(
      withWriteLock(
        dir,
        async () => {
          ran = true;
        },
        {
          waitMs: 0,
          io: {
            writeNew: async () => {
              throw new Error("busy");
            },
          },
        },
      ),
    ).rejects.toThrow(WriteLocked);
    expect(ran).toBe(false);
  });

  it("refuses a write when a local setup error also leaves the lock unreadable", async () => {
    putLock(OTHER);
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    await expect(
      withWriteLock(dir, async () => "ran", {
        io: {
          writeNew: async () => {
            throw denied;
          },
          lstat: async (path) => {
            if (path === lock()) throw denied;
            return REAL_IO.lstat(path);
          },
        },
      }),
    ).rejects.toThrow(WriteLocked);
    expect(JSON.parse(readFileSync(owner(), "utf8"))).toEqual(OTHER);
  });

  it("with no .kinetic folder to make (a file in its place), the write runs without a lock", async () => {
    writeFileSync(join(dir, ".kinetic"), "not a folder");
    expect(await withWriteLock(dir, async () => "ran")).toBe("ran");
  });
});

describe("two processes writing one project", () => {
  const TEXT = `${JSON.stringify(exampleProject(), null, 2)}\n`;
  let child: ChildProcess | undefined;
  afterEach(() => {
    child?.kill();
    child = undefined;
  });

  /** A second process that takes the lock as a Kinetic write does and holds it for `ms`. */
  async function holdFromAnotherProcess(ms: number, legacy = false): Promise<void> {
    mkdirSync(join(dir, ".kinetic"), { recursive: true });
    const script = `
      const fs = require("node:fs");
      const lock = ${JSON.stringify(lock())};
      const legacy = ${legacy};
      const token = "abcdef1234567890";
      const body = JSON.stringify({ pid: process.pid, token });
      const path = legacy ? lock : require("node:path").join(lock, token + ".json");
      if (!legacy) fs.mkdirSync(lock);
      fs.writeFileSync(path, body, { flag: "wx" });
      process.stdout.write("held\\n");
      setTimeout(() => { fs.unlinkSync(path); if (!legacy) fs.rmdirSync(lock); process.exit(0); }, ${ms});
    `;
    const c = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    child = c;
    await new Promise<void>((ok, no) => {
      c.stdout?.once("data", () => ok());
      c.once("exit", (code) => no(new Error(`the holder ended first (${code})`)));
    });
  }

  const move = [{ type: "moveClip", payload: { clip: "box", from: 150 } }];
  const boxFrom = () =>
    JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).tracks[1].clips[1].from;

  it.each([false, true])(
    "a write waits while another process writes, then lands (legacy: %s)",
    async (legacy) => {
      writeFileSync(join(dir, "project.json"), TEXT);
      await holdFromAnotherProcess(300, legacy);
      /** Who held the lock each time the write read project.json. */
      const holders: string[] = [];
      const r = await applyProjectBatch(
        dir,
        move,
        {
          readFile: async (path) => {
            if (path.endsWith("project.json"))
              holders.push(JSON.parse(readFileSync(owner(), "utf8")).token);
            return readFileSync(path);
          },
        },
        undefined,
        undefined,
        createOperationContext(),
      );
      expect("problem" in r).toBe(false);
      // never read while the other process held it: only under its own lock
      expect(holders.length).toBeGreaterThan(0);
      expect(holders).not.toContain("abcdef1234567890");
      expect(boxFrom()).toBe(150);
      expect(existsSync(lock())).toBe(false);
    },
  );

  it("a stale legacy file is preserved with recovery advice and a retryable save", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    mkdirSync(join(dir, ".kinetic"));
    const bytes = JSON.stringify(OTHER);
    writeFileSync(lock(), bytes);
    const r = await applyProjectBatch(
      dir,
      move,
      {},
      undefined,
      undefined,
      createOperationContext(),
      undefined,
      { lock: { alive: () => false, waitMs: 0 } },
    );
    if (!("problem" in r)) throw new Error("wrote over a legacy lock");
    expect(r.problem.key).toBe("project.write.legacyLock");
    expect(keepsChange(r.problem)).toBe(true);
    expect(projectWriteParts(r.problem).fix).toContain(".kinetic/write.lock");
    expect(readFileSync(lock(), "utf8")).toBe(bytes);
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("a write refuses as locked when the other process holds on, and writes nothing", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    await holdFromAnotherProcess(10_000);
    const r = await applyProjectBatch(
      dir,
      move,
      {},
      undefined,
      undefined,
      createOperationContext(),
      undefined,
      { lock: { waitMs: 200 } },
    );
    expect(r).toMatchObject({
      problem: { key: "project.write.locked" },
      reason: expect.stringMatching(/^another Kinetic \(process \d+\) is writing this project$/),
    });
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(TEXT);
  });

  it("a holder that was killed leaves a lock the next write removes", async () => {
    writeFileSync(join(dir, "project.json"), TEXT);
    await holdFromAnotherProcess(10_000);
    const c = child as ChildProcess;
    await new Promise<void>((ok) => {
      c.once("exit", () => ok());
      c.kill("SIGKILL");
    });
    expect(existsSync(lock())).toBe(true);
    const r = await applyProjectBatch(
      dir,
      move,
      {},
      undefined,
      undefined,
      createOperationContext(),
    );
    expect("problem" in r).toBe(false);
    expect(boxFrom()).toBe(150);
  });
});
