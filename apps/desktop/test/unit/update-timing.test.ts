/** When the stores let Kinetic check for updates by itself: only after a clean read (#27). */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { AUTOMATIC_UPDATES_ID as ID } from "../../src/shared/settings/core.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const keyed = (values: Record<string, unknown>) => JSON.stringify({ version: 2, values });
const saved = { nextAt: 5000, retryAt: 4000 };

let dir: string;
const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
beforeEach(() => {
  dir = realTempDir("kinetic-update-timing-");
});
afterEach(async () => {
  await whenBackupsWritten();
  rmSync(dir, { recursive: true, force: true });
});

it("a first start is due at once, and a saved time comes back", async () => {
  const first = await SettingsStores.load(dir);
  expect(first.updateTiming).toEqual({ nextAt: 0, retryAt: 0 });
  await first.state.update({ updateChecks: saved });
  expect((await SettingsStores.load(dir)).updateTiming).toEqual(saved);
});

it("a damaged settings.json or a bad saved time doesn't stop checks", async () => {
  put("settings.json", "{");
  put("state.json", JSON.stringify({ version: 1, updateChecks: { nextAt: "soon" } }));
  expect((await SettingsStores.load(dir)).updateTiming).toEqual({ nextAt: 0, retryAt: 0 });
});

it.each([
  ["a damaged machine.json", () => put("machine.json", "{")],
  ["a damaged state.json", () => put("state.json", "{")],
  ["a pending machine.json", () => pending("machine.json", { [ID]: "notify" })],
  ["a pending state.json", () => pending("state.json", { recent: [] })],
  ["an unknown choice", () => put("machine.json", keyed({ [ID]: "weekly" }))],
  ["a v0.6 settings.json", () => put("settings.json", JSON.stringify({ version: 1 }))],
])("%s: no automatic checks this session", async (_, spoil) => {
  put("machine.json", keyed({ [ID]: "notify" }));
  put("state.json", JSON.stringify({ version: 1, updateChecks: saved }));
  spoil();
  expect((await SettingsStores.load(dir)).updateTiming).toBeUndefined();
});

function pending(name: string, set: Record<string, unknown>) {
  put(`${name}.pending`, JSON.stringify({ id: "p", set, removed: [] }));
}

it("a machine.json another program holds: no automatic checks, and the Off in it stays", async () => {
  put("machine.json.backup", keyed({ [ID]: "notify" }));
  put("machine.json", keyed({ [ID]: "off" }));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { io, run } = fakeTimeIo({
      async readFile(path: string, limit?: number) {
        if (path === join(dir, "machine.json"))
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        return REAL_IO.readFile(path, limit);
      },
    });
    const stores = await run(SettingsStores.load(dir, io));
    expect(stores.updateTiming).toBeUndefined();
    new SettingsService(stores).stop();
  } finally {
    vi.useRealTimers();
  }
  expect(JSON.parse(readFileSync(join(dir, "machine.json"), "utf8")).values[ID]).toBe("off");
  expect(existsSync(join(dir, "machine.json.pending"))).toBe(false);
});
