/**
 * "Files Outside the Project" covered saving only, and now covers reading too: an Allowed from
 * before counts as Ask First, once, and every later choice stays. The gate is the CLI's own
 * (`storedUserSettings`), on the files a real start leaves.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storedUserSettings } from "../../src/main/agent-access.js";
import type { FileIo } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { importSettings } from "../../src/main/settings-transfer.js";
import { AGENT_ACCESS_SETTINGS, agentAccess } from "../../src/shared/agent-access.js";
import { noticeText } from "../../src/shared/notices.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const EXPORTING = "kinetic.agents.exporting";
const OUTSIDE = "kinetic.agents.outsideFiles";
/** What Allowed is stored as since it covers reading. */
const ALLOWED = "readAndSave";
const RESET = { key: "settings.notice.outsideFilesReset" };

let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-agents-reset-");
});
afterEach(async () => {
  await whenBackupsWritten();
  rmSync(dir, { recursive: true, force: true });
});

const put = (values: Record<string, unknown>) =>
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 2, values }));
const stored = () => JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).values;
const gate = async () => agentAccess("outsideFiles", await storedUserSettings(dir)).access;
const start = (io: Partial<FileIo> = {}) => SettingsStores.load(dir, io);
const full = () => Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" }));

describe("an Allowed from before reading was covered", () => {
  it("counts as Ask First for an agent before the app ever starts, and writes nothing", async () => {
    put({ [OUTSIDE]: "allowed" });
    expect(await gate()).toBe("ask");
    expect(stored()).toEqual({ [OUTSIDE]: "allowed" });
  });

  it("becomes Ask First at the first start, said once; the other rows stay", async () => {
    put({ [OUTSIDE]: "allowed", [EXPORTING]: "allowed" });
    expect((await start()).notices).toEqual([RESET]);
    expect(stored()).toEqual({ [OUTSIDE]: "ask", [EXPORTING]: "allowed" });
    expect((await start()).notices).toEqual([]);
  });

  it("is reset only once: an Allowed chosen afterwards stays", async () => {
    put({ [OUTSIDE]: "allowed" });
    const service = new SettingsService(await start());
    await service.set("user", OUTSIDE, ALLOWED);
    expect(await gate()).toBe("allowed");
    expect((await start()).notices).toEqual([]);
    expect(stored()).toEqual({ [OUTSIDE]: ALLOWED });
  });

  it.each([[{}], [{ [OUTSIDE]: "ask" }], [{ [OUTSIDE]: "blocked" }], [{ [OUTSIDE]: ALLOWED }]])(
    "leaves %j alone",
    async (values) => {
      put(values);
      expect((await start()).notices).toEqual([]);
      expect(stored()).toEqual(values);
    },
  );

  it("still counts as Ask First when the file can't be written, and is said again", async () => {
    put({ [OUTSIDE]: "allowed" });
    for (let i = 0; i < 2; i++) {
      const stores = await start({ rename: full });
      expect(stores.notices).toEqual([RESET]);
      expect(new SettingsService(stores).value(AGENT_ACCESS_SETTINGS.outsideFiles)).toBe("ask");
      expect(await gate()).toBe("ask");
    }
    expect(stored()).toEqual({ [OUTSIDE]: "allowed" });
  });

  it("never writes over a Blocked that another process stored meanwhile", async () => {
    // after each read of the file in turn, so also between the load's and the write's own
    let between = 0;
    for (let at = 1; ; at++) {
      put({ [OUTSIDE]: "allowed" });
      let reads = 0;
      const { notices } = await start({
        readFile: async (path) => {
          const bytes = readFileSync(path);
          if (path === join(dir, "settings.json") && ++reads === at) put({ [OUTSIDE]: "blocked" });
          return bytes;
        },
      });
      if (reads < at) break;
      if (notices.length > 0 && stored()[OUTSIDE] === "blocked") between++;
      // a write under way when the file changed may win; the gate still never allows
      expect(await gate(), `after read ${at}`).not.toBe("allowed");
    }
    expect(between).toBeGreaterThan(0);
  });

  it("is reset too when an older Kinetic stores one while the app is open", async () => {
    put({});
    const service = new SettingsService(await start());
    const said = vi.fn();
    service.onNotice(said);
    put({ [OUTSIDE]: "allowed" });
    await service.refresh();
    await service.whenWritten();
    expect(said.mock.calls).toEqual([[RESET]]);
    expect(stored()).toEqual({ [OUTSIDE]: "ask" });
  });

  it("isn't taken from an older settings export; one from now is", async () => {
    put({ [OUTSIDE]: "blocked" });
    const stores = await start();
    const file = (value: string) =>
      JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [OUTSIDE]: value } });
    expect(await importSettings(stores, file("allowed"))).toMatchObject({
      applied: [],
      skipped: [
        { id: OUTSIDE, reason: 'its "allowed" meant less in an older Kinetic; choose it again' },
      ],
    });
    expect(stored()).toEqual({ [OUTSIDE]: "blocked" });
    expect(await importSettings(stores, file(ALLOWED))).toMatchObject({ applied: [OUTSIDE] });
    expect(await gate()).toBe("allowed");
  });

  it("has words for the reset", () => {
    expect(noticeText(RESET as Parameters<typeof noticeText>[0])).toContain("outside files");
  });
});
