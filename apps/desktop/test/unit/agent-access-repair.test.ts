/**
 * A repair of settings.json never lets agents do more (#103): whenever Kinetic stands its backup or
 * the defaults in for a file that could have held what the user chose, agents stay refused until
 * the user chooses again in Settings > Agents. The gate is the CLI's own (`storedUserSettings`),
 * reading the files a real start leaves.
 */
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refusalLint } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { whenLockChecksDone } from "../../src/main/pending-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { agentAccess } from "../../src/shared/agent-access.js";
import { noticeText } from "../../src/shared/notices.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const EDITING = "kinetic.agents.editing";
const EXPORTING = "kinetic.agents.exporting";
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
    put("settings.json.backup", v2({ [EDITING]: "blocked", [EXPORTING]: "blocked" }));
    const r = await start();
    expect(await agents()).toEqual(["blocked", "blocked"]);
    expect(stored()).toEqual({ [EDITING]: "blocked", [EXPORTING]: "blocked" });
    expect(r.notices).toEqual([{ key: "settings.notice.backupUsed" }]);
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
      expect(r.badIds).toEqual([EDITING, EXPORTING]);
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
    expect(stored()).toEqual({ [EDITING]: "choose again", [EXPORTING]: "blocked" });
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
