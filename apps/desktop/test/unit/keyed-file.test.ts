import { renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { KeyedFile } from "../../src/main/keyed-file.js";
import { importSettings, restoreSettings } from "../../src/main/settings-transfer.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const prepared = vi.hoisted(() => vi.fn<(tmp: string) => void>());
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const writeFileSync: typeof real.writeFileSync = (path, data, options) => {
    real.writeFileSync(path, data, options);
    if (typeof path === "string" && path.endsWith(".sync.tmp")) prepared(path);
  };
  return { ...real, writeFileSync };
});

let dir: string;
afterEach(() => {
  prepared.mockReset();
  rmSync(dir, { recursive: true, force: true });
});

it.each([
  ["landed", false, 1],
  ["landed", true, 4],
  ["discarded", true, 5],
] as const)(
  "retry before a %s rename settles (outside edit: %s)",
  async (rename, outside, count) => {
    dir = realTempDir("kinetic-early-retry-");
    const path = join(dir, "settings.json");
    const scale = "kinetic.appearance.uiScale";
    const put = (n: number, size: number) =>
      writeFileSync(path, JSON.stringify({ version: 2, values: { count: n, [scale]: size } }));
    put(0, 1.25);
    const dispatched = Promise.withResolvers<string>();
    const release = Promise.withResolvers<void>();
    const { file: user } = await KeyedFile.load(dir, "settings.json", {
      rename: vi.fn(REAL_IO.rename).mockImplementationOnce(async (from, to) => {
        dispatched.resolve(from);
        await release.promise;
        if (rename === "discarded") await REAL_IO.rename(from, to);
      }),
    });
    const before = user.update((v) => ({ patch: { count: Number(v.count) + 1 }, result: v.count }));
    const imported = importSettings(
      { user },
      JSON.stringify({ kind: "kinetic-settings", version: 1, values: { [scale]: 1.5 } }),
    );
    const from = await dispatched.promise;
    prepared.mockImplementationOnce((tmp) => {
      // The dispatched rename can land after the last read but before cleanup.
      if (rename === "landed") renameSync(from, path);
      unlinkSync(tmp); // fail only the final rename
    });
    const first = user.flushSync();
    if (outside) put(4, rename === "landed" ? 1.5 : 1.25);
    // A repeated cleanup must not mistake the first unlink for a successful rename.
    if (rename === "discarded") prepared.mockImplementationOnce(unlinkSync);
    const second = user.flushSync();
    const third = user.flushSync();
    release.resolve();
    const [previous, result] = await Promise.all([before, imported, user.whenWritten()]);
    expect([first, second, third]).toEqual([false, rename === "landed", true]);
    if ("problem" in result) throw new Error(result.problem.key);
    const saved = user.values();
    expect(await restoreSettings(user, result)).toEqual({ left: [] });
    const reopened = await KeyedFile.load(dir, "settings.json");
    expect({ previous, saved, result, restored: reopened.file.values() }).toMatchObject({
      previous: rename === "landed" ? 0 : 4,
      saved: { count, [scale]: 1.5 },
      result: { applied: [scale], previous: [{ id: scale, had: true, value: 1.25 }] },
      restored: { count, [scale]: 1.25 },
    });
  },
);
