/**
 * A repair of settings.json never lets agents do more (#103): whenever Kinetic stands its backup or
 * the defaults in for a file that could have held what the user chose, agents stay refused until
 * the user chooses again in Settings > Agents. The gate is the CLI's own (`storedUserSettings`),
 * reading the files a real start leaves.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { type FileIo, MAX_SETTINGS_FILE_BYTES, REAL_IO } from "../../src/main/atomic-file.js";
import { KeyedFile, whenBackupsWritten } from "../../src/main/keyed-file.js";
import { PendingLock, whenLockChecksDone } from "../../src/main/pending-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { agentAccess, chooseAgain } from "../../src/shared/agent-access.js";
import { noticeText } from "../../src/shared/notices.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const EDITING = "kinetic.agents.editing";
const EXPORTING = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";
const SCALE = "kinetic.appearance.uiScale";
const CHOOSE = { key: "settings.notice.agentsChoose" };
const noChmod = process.platform === "win32" || process.getuid?.() === 0;

let dir: string;
let locked = false;
const { io, advanceUntil, run, drain } = fakeTimeIo({
  readFile: async (path: string) => {
    if (locked && path === join(dir, "settings.json"))
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return readFileSync(path);
  },
});
beforeEach(() => {
  dir = realTempDir("kinetic-agents-repair-");
  locked = false;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  try {
    await drain(() => Promise.all([whenLockChecksDone(), whenBackupsWritten()]));
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

const put = (name: string, data: unknown) =>
  writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data));
const v2 = (values: Record<string, unknown>) => ({ version: 2, values });
const pending = (set: Record<string, unknown>) => ({ version: 1, id: "p1", set, removed: [] });
const stored = () => JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values;
const start = () => run(SettingsStores.load(dir, io));
/** What an agent gets now for each category: "allowed", or the refusal's code. */
const agents = async () => {
  const s = await storedUserSettings(dir);
  return (["editing", "exporting"] as const).map((c) => {
    const a = agentAccess(c, s);
    return a.access === "allowed" ? "allowed" : a.refusal.code.replace("agentAccess.", "");
  });
};
const REFUSED = ["unreadable", "unreadable"];

it("Files Outside the Project must be chosen again too: its default doesn't stand in", async () => {
  put("settings.json", '{"version":2,"values":{"kinetic.agents.edi');
  await start();
  const a = agentAccess("outsideFiles", await storedUserSettings(dir));
  expect(a).toMatchObject({ refusal: { code: "agentAccess.unreadable" } });
});

describe("agents stay refused after a repair, until the user chooses again", () => {
  it("a damaged file without a backup; a choice, or a reset, clears it for its row", async () => {
    put("settings.json", '{"version":2,"values":{"kinetic.agents.edi');
    expect(await agents()).toEqual(REFUSED); // before the app has seen it
    const r = await start();
    expect(await agents()).toEqual(REFUSED);
    expect(r.notices).toEqual([expect.objectContaining({ key: "settings.notice.reset" }), CHOOSE]);
    expect(noticeText(r.notices[1] as never)).toContain("Settings > Agents");
    // the next start, now from a file that loads, keeps it and says it again
    const again = await start();
    expect(again.notices).toEqual([CHOOSE]);
    expect(await agents()).toEqual(REFUSED);
    const service = new SettingsService(again);
    await run(service.set("user", EDITING, "allowed"));
    expect(await agents()).toEqual(["allowed", "unreadable"]);
    await run(service.reset("user", EXPORTING));
    expect(await agents()).toEqual(["allowed", "allowed"]);
    await run(service.reset("user", OUTSIDE));
    expect((await start()).notices).toEqual([]);
  });

  it("a damaged file with a backup from before the choice: its other values come back", async () => {
    put("settings.json", "{");
    put("settings.json.backup", v2({ [SCALE]: 1.5, [EDITING]: "allowed", [EXPORTING]: "ask" }));
    const r = await start();
    expect(r.user.values()[SCALE]).toBe(1.5);
    expect(await agents()).toEqual(REFUSED);
    expect(r.notices).toEqual([{ key: "settings.notice.backupUsed" }, CHOOSE]);
  });

  it("a choice that is Blocked in the backup stays, and nothing is asked when all are", async () => {
    put("settings.json", "{");
    const all = { [EDITING]: "blocked", [EXPORTING]: "blocked", [OUTSIDE]: "blocked" };
    put("settings.json.backup", v2(all));
    const r = await start();
    expect(await agents()).toEqual(["blocked", "blocked"]);
    expect(stored()).toEqual(all);
    expect(r.notices).toEqual([{ key: "settings.notice.backupUsed" }]);
  });

  it("uses the backup in memory when the repair of an unreadable file would be too large", async () => {
    mkdirSync(join(dir, "settings.json"));
    const saved = JSON.stringify(v2({ [SCALE]: 1.5, [EDITING]: "allowed" }));
    put("settings.json.backup", saved);
    // Shared references push just the repair over the size limit without a large file.
    const block = { text: "x".repeat(MAX_SETTINGS_FILE_BYTES / 1024) };
    const disk = { ...io, writeNew: vi.fn(io.writeNew) };
    const { file, notice } = await run(
      KeyedFile.load(dir, "settings.json", disk, {
        backup: true,
        standIn: (values) => ({ ...chooseAgain(values), extra: Array(1024).fill(block) }),
      }),
    );
    expect(file.isMemoryOnly).toBe(true);
    expect(file.values()[SCALE]).toBe(1.5);
    expect(file.values()[EDITING]).toBe("choose again");
    expect(notice).toEqual({ key: "settings.notice.backupUnsaved" });
    expect(disk.writeNew).not.toHaveBeenCalled();
    expect(readdirSync(dir).sort()).toEqual(["settings.json", "settings.json.backup"]);
    expect(readFileSync(join(dir, "settings.json.backup"), "utf8")).toBe(saved);
    expect(await agents()).toEqual(REFUSED);
  });

  it.skipIf(noChmod)("an unreadable file with an older backup", async () => {
    put("settings.json", v2({ [EDITING]: "blocked" }));
    put("settings.json.backup", v2({}));
    chmodSync(join(dir, "settings.json"), 0);
    expect(await agents()).toEqual(REFUSED);
    await start();
    expect(existsSync(join(dir, "settings.json.unreadable"))).toBe(true);
    expect(await agents()).toEqual(REFUSED);
  });

  it.skipIf(noChmod)(
    "an unreadable file without a backup: the window shows no choice either",
    async () => {
      put("settings.json", v2({ [EDITING]: "blocked" }));
      chmodSync(join(dir, "settings.json"), 0);
      const r = await start();
      expect(r.badIds).toEqual([EDITING, EXPORTING, OUTSIDE]);
      expect(r.notices).toEqual([
        expect.objectContaining({ key: "settings.notice.unreadable" }),
        CHOOSE,
      ]);
      expect(await agents()).toEqual(REFUSED);
    },
  );

  it("a repair that can't be written leaves the damaged file, so agents stay refused", async () => {
    put("settings.json", "{");
    const full = {
      ...io,
      rename: async () => {
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      },
    };
    const r = await run(SettingsStores.load(dir, full));
    expect(r.user.isMemoryOnly).toBe(true);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe("{");
    expect(await agents()).toEqual(REFUSED);
  });

  it("damaged changes of a held file (.pending): a Blocked file stays Blocked", async () => {
    put("settings.json", v2({ [SCALE]: 1.5, [EXPORTING]: "blocked" }));
    put("settings.json.pending", '{"id":"p1","set":{"kinetic.agents.edi');
    expect(await agents()).toEqual(REFUSED);
    const r = await start();
    expect(r.user.values()[SCALE]).toBe(1.5);
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    expect(r.notices).toEqual([CHOOSE]);
    expect(readdirSync(dir).filter((n) => n.includes(".pending"))).toEqual([
      "settings.json.pending.corrupt",
    ]);
  });

  it("a choice made while the file was held counts over the repair", async () => {
    put("settings.json", "{");
    put("settings.json.pending", pending({ [EDITING]: "allowed" }));
    await start();
    expect(await agents()).toEqual(["allowed", "unreadable"]);
  });
});

describe("a file held by another program at the start", () => {
  it("found damaged once free: refused, but a choice made meanwhile counts; said then", async () => {
    put("settings.json", "{");
    put("settings.json.backup", v2({ [EDITING]: "allowed" }));
    locked = true;
    const service = new SettingsService(await start());
    const said: unknown[] = [];
    let reloaded = false;
    service.onNotice((n) => said.push(n));
    service.onChanged((_, id) => {
      if (id === undefined) reloaded = true;
    });
    await run(service.set("user", EDITING, "ask"));
    locked = false;
    expect(await advanceUntil(() => reloaded, 20_000)).toBe(true);
    expect(await agents()).toEqual(["ask", "unreadable"]);
    expect(said).toEqual([CHOOSE]);
    service.stop();
  });

  it("found whole once free: nothing changes", async () => {
    put("settings.json", v2({ [EDITING]: "ask" }));
    locked = true;
    const service = new SettingsService(await start());
    const said: unknown[] = [];
    let reloaded = false;
    service.onNotice((n) => said.push(n));
    service.onChanged(() => {
      reloaded = true;
    });
    locked = false;
    expect(await advanceUntil(() => reloaded, 20_000)).toBe(true);
    expect(stored()).toEqual({ [EDITING]: "ask" });
    expect(said).toEqual([]);
    service.stop();
  });

  it.each([
    ["blocked", "blocked"],
    ["allowed", "ask"],
  ])(
    "Files Outside the Project's old Allowed in the backup, %s in the file: %s",
    async (was, now) => {
      put("settings.json", v2({ [OUTSIDE]: was }));
      put("settings.json.backup", v2({ [OUTSIDE]: "allowed" }));
      locked = true;
      const service = new SettingsService(await start());
      let reloaded = false;
      service.onChanged(() => {
        reloaded = true;
      });
      locked = false;
      await advanceUntil(() => reloaded || stored()[OUTSIDE] === now, 20_000);
      await run(service.whenWritten());
      expect(stored()).toEqual({ [OUTSIDE]: now });
      service.stop();
    },
  );

  it("with damaged .pending changes: refused once free", async () => {
    put("settings.json", v2({ [EDITING]: "allowed", [EXPORTING]: "blocked" }));
    put("settings.json.pending", "{");
    locked = true;
    const service = new SettingsService(await start());
    let reloaded = false;
    service.onChanged(() => {
      reloaded = true;
    });
    locked = false;
    expect(await advanceUntil(() => reloaded, 20_000)).toBe(true);
    expect(stored()).toEqual({
      [EDITING]: "choose again",
      [EXPORTING]: "blocked",
      [OUTSIDE]: "choose again",
    });
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    service.stop();
  });

  it("with damaged .pending changes: still refused after a quit while it was held", async () => {
    put("settings.json", v2({ [EDITING]: "allowed", [EXPORTING]: "blocked" }));
    put("settings.json.pending", "{");
    locked = true;
    const first = await start();
    first.user.stop();
    // the session ended while the file was held: what was lost is still known
    locked = false;
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    const r = await start();
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    expect(r.notices).toEqual([CHOOSE]);
  });
});

// Each test starts the stores again after every possible stop: seconds of work, more on a busy
// machine. One that times out goes on in the folder the next test uses.
describe("a stop in the middle of a repair", { timeout: 60_000 }, () => {
  /** An io that does nothing more after `steps` steps, as a killed process; says if it got there. */
  const dying = (steps: number) => {
    let left = steps;
    const dead = () => left < 0;
    const of = Object.fromEntries(
      Object.entries(io).map(([name, step]) => [
        name,
        async (...args: unknown[]) => {
          if (--left < 0) throw Object.assign(new Error("killed"), { code: "EIO" });
          return (step as (...a: unknown[]) => unknown)(...args);
        },
      ]),
    ) as unknown as FileIo;
    return { io: of, dead };
  };
  const noFile = () => !existsSync(join(dir, "settings.json"));

  it.skipIf(noChmod).each(["a file", "a folder"])(
    "never lets agents do more, at any step: %s that can't be read",
    async (what) => {
      let gaps = 0;
      for (let steps = 0; ; steps++) {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir);
        if (what === "a folder") mkdirSync(join(dir, "settings.json"));
        else {
          put("settings.json", v2({ [EDITING]: "blocked", [EXPORTING]: "ask" }));
          chmodSync(join(dir, "settings.json"), 0);
        }
        put("settings.json.backup", v2({ [SCALE]: 1.5 }));
        const killed = dying(steps);
        await run(SettingsStores.load(dir, killed.io));
        if (noFile()) gaps++;
        expect(await agents(), `after ${steps} steps`).toEqual(REFUSED);
        if (!killed.dead()) break;
        const next = await start();
        expect(await agents(), `the start after ${steps} steps`).toEqual(REFUSED);
        expect(next.notices, `the start after ${steps} steps`).toContainEqual(CHOOSE);
      }
      // the moment the mark is for was among the stops
      expect(gaps).toBeGreaterThan(0);
      expect(readdirSync(dir).filter((n) => n.includes(".pending"))).toEqual([]);
    },
  );

  it.skipIf(noChmod)("keeps the changes already waiting beside the file, at any step", async () => {
    for (let steps = 0; ; steps++) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir);
      put("settings.json", v2({}));
      chmodSync(join(dir, "settings.json"), 0);
      put("settings.json.backup", v2({}));
      put("settings.json.pending", {
        ...pending({ [SCALE]: 1.75, [EDITING]: "blocked" }),
        base: { mtimeMs: 1, size: 1 },
      });
      const killed = dying(steps);
      await run(SettingsStores.load(dir, killed.io));
      if (!killed.dead()) break;
      await start();
      expect(stored(), `the start after ${steps} steps`).toEqual({
        [SCALE]: 1.75,
        [EDITING]: "blocked",
        [EXPORTING]: "choose again",
        [OUTSIDE]: "choose again",
      });
    }
  });

  it.skipIf(noChmod)("a file that can't be moved aside leaves .pending as it was", async () => {
    const stuck = {
      ...io,
      link: async () => {
        throw Object.assign(new Error("no"), { code: "EPERM" });
      },
      rename: async (from: string, to: string) => {
        if (to.includes(".unreadable")) throw Object.assign(new Error("no"), { code: "EIO" });
        return io.rename(from, to);
      },
    };
    put("settings.json", v2({ [EDITING]: "blocked" }));
    chmodSync(join(dir, "settings.json"), 0);
    put("settings.json.backup", v2({}));
    await run(SettingsStores.load(dir, stuck));
    expect(existsSync(join(dir, "settings.json.pending"))).toBe(false);
    const waiting = { ...pending({ [SCALE]: 1.75 }), base: { mtimeMs: 1, size: 1 } };
    put("settings.json.pending", waiting);
    await run(SettingsStores.load(dir, stuck));
    expect(JSON.parse(readFileSync(join(dir, "settings.json.pending"), "utf8"))).toEqual(waiting);
    expect(await agents()).toEqual(REFUSED);
  });
});

describe("changes set aside because settings.json changed elsewhere (.pending.stale)", () => {
  const base = { mtimeMs: 1, size: 1 };
  const stale = (set: Record<string, unknown>, removed: string[] = []) => {
    put("settings.json.pending", { ...pending(set), removed, base });
    utimesSync(join(dir, "settings.json.pending"), 1, 1);
  };
  const aside = () => readdirSync(dir).filter((n) => n.includes(".pending"));

  it("with a choice in them: that row must be chosen again, in the gate and the app", async () => {
    put("settings.json", v2({ [SCALE]: 1.5 }));
    stale({ [EDITING]: "blocked", [SCALE]: 2 });
    expect(await agents()).toEqual(["unreadable", "allowed"]);
    const r = await start();
    expect(stored()).toEqual({ [SCALE]: 1.5, [EDITING]: "choose again" });
    expect(await agents()).toEqual(["unreadable", "allowed"]);
    expect(r.notices).toEqual([
      expect.objectContaining({ key: "settings.notice.pendingStale" }),
      CHOOSE,
    ]);
    expect(aside()).toEqual(["settings.json.pending.stale"]);
  });

  it("a reset counts as a choice; a Blocked file stays; without a choice nothing changes", async () => {
    put("settings.json", v2({ [EDITING]: "ask", [EXPORTING]: "blocked" }));
    stale({ [EXPORTING]: "allowed" }, [EDITING]);
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    await start();
    expect(await agents()).toEqual(["unreadable", "blocked"]);
    rmSync(join(dir, "settings.json.pending.stale"));
    put("settings.json", v2({ [EDITING]: "ask" }));
    const before = readFileSync(join(dir, "settings.json"), "utf8");
    stale({ [SCALE]: 2 });
    expect(await agents()).toEqual(["ask", "allowed"]);
    expect((await start()).notices).toEqual([
      expect.objectContaining({ key: "settings.notice.pendingStale" }),
    ]);
    expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(before);
  });

  it("a mark that can't be saved leaves the changes there, for the next start", async () => {
    put("settings.json", v2({}));
    stale({ [EDITING]: "blocked" });
    const full = {
      ...io,
      rename: async (from: string, to: string) => {
        if (to === join(dir, "settings.json"))
          throw Object.assign(new Error("full"), { code: "ENOSPC" });
        return io.rename(from, to);
      },
    };
    await run(SettingsStores.load(dir, full));
    expect(aside()).toEqual(["settings.json.pending"]);
    expect(await agents()).toEqual(["unreadable", "allowed"]);
    expect((await start()).notices).toContainEqual(CHOOSE);
  });

  it("found once the file is free again: marked then, and said", async () => {
    put("settings.json", v2({ [EDITING]: "allowed" }));
    locked = true;
    const service = new SettingsService(await start());
    const said: unknown[] = [];
    let reloaded = false;
    service.onNotice((n) => said.push(n));
    service.onChanged((_, id) => {
      if (id === undefined) reloaded = true;
    });
    await run(service.set("user", EDITING, "blocked"));
    put("settings.json", v2({ [EDITING]: "allowed", [SCALE]: 1.5 }));
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "settings.json"), later, later);
    locked = false;
    expect(await advanceUntil(() => reloaded, 20_000)).toBe(true);
    expect(stored()).toEqual({ [EDITING]: "choose again", [SCALE]: 1.5 });
    expect(await agents()).toEqual(["unreadable", "allowed"]);
    expect(said).toContainEqual(CHOOSE);
    expect(aside()).toEqual(["settings.json.pending.stale"]);
    service.stop();
  });
});

it("a session that ends during a join that fails keeps the mark of lost changes", async () => {
  put("settings.json", v2({ [EDITING]: "allowed" }));
  const lock = new PendingLock(
    join(dir, "settings.json"),
    io,
    { id: "p1", lost: true, changes: { set: {}, removed: [] } },
    true,
    async () => false,
    () => {},
  );
  const joined = await run(
    lock.join(async () => {
      lock.addSync(dir, "settings.json", [{ patch: { [SCALE]: 2 } }]);
      throw new Error("full");
    }),
  );
  lock.stop();
  expect(joined).toBe(false);
  expect(await agents()).toEqual(REFUSED);
});

describe("the gate reading while the app joins the changes", () => {
  /** Runs `then` once, right after the gate's first read of `name`. */
  const after = (name: string, then: () => void): FileIo => {
    let done = false;
    return {
      ...REAL_IO,
      readFile: async (path) => {
        try {
          return await REAL_IO.readFile(path);
        } finally {
          if (!done && path === join(dir, name)) {
            done = true;
            then();
          }
        }
      },
    };
  };
  const join1 = () => {
    put("settings.json", { ...v2({ [EDITING]: "blocked" }), pendingApplied: "p1" });
    rmSync(join(dir, "settings.json.pending"));
  };

  it.each(["settings.json", "settings.json.pending"])(
    "after its read of %s: the choice counts",
    async (name) => {
      put("settings.json", v2({ [EDITING]: "allowed" }));
      put("settings.json.pending", pending({ [EDITING]: "blocked" }));
      const s = await storedUserSettings(dir, after(name, join1));
      expect(agentAccess("editing", s).access).toBe("blocked");
    },
  );

  it("changes set aside meanwhile are not applied", async () => {
    put("settings.json", v2({}));
    put("settings.json.pending", {
      ...pending({ [EDITING]: "allowed" }),
      base: { mtimeMs: 1, size: 1 },
    });
    utimesSync(join(dir, "settings.json.pending"), 1, 1);
    const s = await storedUserSettings(
      dir,
      after("settings.json.pending", () => {
        put("settings.json", v2({ [EDITING]: "choose again" }));
        rmSync(join(dir, "settings.json.pending"));
      }),
    );
    expect(agentAccess("editing", s).access).toBe("blocked");
  });

  /** A repair's two states: marked with the file moved aside, then its stand-in in place. */
  const moved = () => {
    rmSync(join(dir, "settings.json"), { recursive: true });
    put("settings.json.pending", { ...pending({}), lost: true });
  };
  const repaired = () => {
    put("settings.json", { ...v2({ [EDITING]: "choose again" }), pendingApplied: "p1" });
    rmSync(join(dir, "settings.json.pending"), { force: true });
  };

  it("an unreadable file moved aside between its two reads is no first start", async () => {
    mkdirSync(join(dir, "settings.json"));
    const s = await storedUserSettings(dir, after("settings.json.pending", moved));
    expect(agentAccess("editing", s).access).toBe("blocked");
  });

  it("nor is one whose repair ends right after them", async () => {
    const s = await storedUserSettings(dir, after("settings.json", repaired));
    expect(agentAccess("editing", s).access).toBe("blocked");
  });
});

describe("no repair, no change", () => {
  it("a first start, a deleted file and a v1 migration leave agents allowed", async () => {
    expect((await start()).notices).toEqual([]);
    expect(await agents()).toEqual(["allowed", "allowed"]);
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
    put("settings.json.backup", v2({ [SCALE]: 1.5 }));
    expect((await start()).notices).toEqual([]);
    expect(await agents()).toEqual(["allowed", "allowed"]);
    put("settings.json", { version: 1, uiScale: 1.25 });
    expect((await start()).notices).toEqual([]);
    expect(stored()).toEqual({ [SCALE]: 1.25 });
    expect(await agents()).toEqual(["allowed", "allowed"]);
  });

  it("damage in machine.json or state.json, and good .pending changes, don't touch it", async () => {
    put("settings.json", v2({ [SCALE]: 1.5 }));
    put("settings.json.pending", pending({ [EDITING]: "ask" }));
    put("machine.json", "{");
    put("state.json", "{");
    put("machine.json.pending", "{");
    const r = await start();
    expect(stored()).toEqual({ [SCALE]: 1.5, [EDITING]: "ask" });
    expect(JSON.stringify(r.notices)).not.toContain("agents");
    expect(existsSync(join(dir, "machine.json.pending"))).toBe(false);
    expect(r.machine.values()).toEqual({});
  });
});

it("the refusal says the user must choose again, and why", async () => {
  put("settings.json", "{");
  await start();
  const a = agentAccess("editing", await storedUserSettings(dir));
  if (a.access === "allowed") throw new Error("allowed");
  expect(a.refusal.message).toContain("repaired");
  expect(a.refusal.fix).toContain("Settings > Agents");
  expect(refusalLint(a.refusal, []).hard).toEqual([]);
});

it("a file only held for now: the refusal says to try again, not to choose again", async () => {
  put("settings.json", v2({ [EDITING]: "allowed" }));
  locked = true;
  const s = await run(storedUserSettings(dir, io));
  const a = agentAccess("editing", s);
  if (a.access === "allowed") throw new Error("allowed");
  expect(a.refusal.code).toBe("agentAccess.unreadable");
  expect(a.refusal.message).toContain("another program is using it");
  expect(a.refusal.fix).toContain("Try again");
  expect(`${a.refusal.message} ${a.refusal.fix}`).not.toMatch(/set it again|repairs/);
  expect(refusalLint(a.refusal, []).hard).toEqual([]);
});
