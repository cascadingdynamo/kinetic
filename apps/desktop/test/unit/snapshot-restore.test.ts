/** One restore changes the document and code files under the same write lock. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CURRENT_SCHEMA_VERSION, migrateText } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { restoreSnapshot, snapshotDigest } from "../../src/main/snapshot-restore.js";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import { WRITE_LOCK } from "../../src/main/write-lock.js";
import { copyExample } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
let snapshots: ProjectSnapshots;
const json = "project.json";
const code = "components/TitleSlam.ts";
const added = "components/New.ts";
const removed = "components/BarChart.ts";
const current = () => true;
const path = (file: string) => join(dir, file);
const restore = (target: string | Map<string, Buffer>) => ({ dir, snapshots, target, current });

beforeEach(() => {
  dir = realTempDir("kinetic-restore-");
  copyExample(dir);
  const doc = migrateText(readFileSync(path(json), "utf8"));
  if ("problem" in doc) throw new Error(doc.problem.message);
  writeFileSync(path(json), `\ufeff${doc.text.replaceAll("\n", "\r\n")}`);
  writeFileSync(path(code), "\ufeff// keep me\r\n");
  snapshots = new ProjectSnapshots(dir, { kept: () => 1 });
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

async function mixed() {
  const target = await snapshots.current();
  target.set(json, Buffer.from(target.get(json)?.toString().replace("#0b0820", "#012345") ?? ""));
  target.set(added, Buffer.from("new\r\n"));
  target.set(code, Buffer.from("changed"));
  target.delete(removed);
  return target;
}

describe("snapshot restore", () => {
  it("takes a mandatory backup, restores, undoes and redoes mixed changes byte for byte", async () => {
    const before = await snapshots.current();
    const target = await mixed();
    const wrote = vi.fn(() => 17);
    const r = await restoreSnapshot({
      ...restore(target),
      watch: { read: async () => null, wrote },
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.write).toBe(17);
    expect(r.doc).toMatchObject({ settings: { background: "#012345" } });
    expect(wrote).toHaveBeenCalledWith(target.get(json));
    expect(r.touched).toContainEqual({ file: code });
    expect(r.changes).toHaveLength(3);
    expect(await snapshots.current()).toEqual(target);
    const [backup] = await snapshots.list();
    expect(await snapshots.read(backup?.name ?? "")).toEqual(before);
    const undo = await restoreSnapshot({ ...restore(r.before), expected: r.digest });
    if (!undo.ok) throw new Error(undo.reason);
    expect(await snapshots.current()).toEqual(before);
    const redo = await restoreSnapshot({ ...restore(undo.before), expected: undo.digest });
    expect(redo).toMatchObject({ ok: true, changed: true });
    expect(await snapshots.current()).toEqual(target);
  });
  it("reads the selection before its own backup prunes it, even for code alone", async () => {
    const snap = await snapshots.take("open");
    if (!snap.ok) throw new Error(snap.reason);
    writeFileSync(path(code), "later");
    const r = await restoreSnapshot(restore(snap.name));
    expect(r).toMatchObject({ ok: true, changed: true, touched: [{ file: code }] });
    expect(readFileSync(path(code), "utf8")).toBe("\ufeff// keep me\r\n");
    expect((await snapshots.list())[0]?.name).not.toBe(snap.name);
  });
  it("refuses failed backup before changing even a single code file", async () => {
    const target = await snapshots.current();
    target.set(code, Buffer.from("new"));
    vi.spyOn(snapshots, "take").mockResolvedValue({ ok: false, reason: "full" });
    expect(await restoreSnapshot(restore(target))).toMatchObject({ ok: false, code: "backup" });
    expect(readFileSync(path(code), "utf8")).toContain("keep me");
  });
  it("does not create a history change for identical bytes", async () => {
    const target = await snapshots.current();
    expect(await restoreSnapshot(restore(target))).toMatchObject({
      ok: true,
      changed: false,
      touched: [],
    });
    expect(await snapshots.list()).toEqual([]);
  });
  it("writes formatting-only changes too", async () => {
    const target = await snapshots.current();
    const bytes = Buffer.concat([target.get(json) ?? Buffer.alloc(0), Buffer.from("  ")]);
    target.set(json, bytes);
    expect(await restoreSnapshot(restore(target))).toMatchObject({ ok: true, changed: true });
    expect(readFileSync(path(json))).toEqual(bytes);
  });
  it("never undoes over an intervening save or a different open", async () => {
    const target = await mixed();
    const before = await snapshots.current();
    const expected = snapshotDigest(before);
    writeFileSync(path(code), "elsewhere");
    expect(await restoreSnapshot({ ...restore(target), expected })).toMatchObject({
      ok: false,
      code: "changed",
    });
    expect(await restoreSnapshot({ ...restore(target), current: () => false })).toMatchObject({
      ok: false,
      code: "changed",
    });
    expect(readFileSync(path(code), "utf8")).toBe("elsewhere");
  });
  it("preflights all changes including whether a deleted file can be recreated", async () => {
    writeFileSync(path("components/manual.xyz"), "other");
    const target = await mixed();
    target.delete("components/manual.xyz");
    const before = await snapshots.current();
    expect(await restoreSnapshot(restore(target))).toMatchObject({ ok: false, code: "invalid" });
    expect(await snapshots.current()).toEqual(before);
    expect(await snapshots.list()).toEqual([]);
  });
  it.each([json, code])(
    "compensates earlier file changes when %s cannot be replaced",
    async (file) => {
      const before = await snapshots.current();
      const target = await mixed();
      const r = await restoreSnapshot({
        ...restore(target),
        io: {
          rename: async (from, to) => {
            if (to === path(file)) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
            await REAL_IO.rename(from, to);
          },
        },
      });
      expect(r).toMatchObject({ ok: false, code: "write" });
      expect(await snapshots.current()).toEqual(before);
    },
  );
  it("does not overwrite a conflicting save during compensation", async () => {
    const r = await restoreSnapshot({
      ...restore(await mixed()),
      io: {
        rename: async (from, to) => {
          if (to === path(json)) {
            writeFileSync(path(code), "outside");
            throw new Error("disk full");
          }
          await REAL_IO.rename(from, to);
        },
      },
    });
    expect(r).toMatchObject({ ok: false, code: "rollback" });
    expect(readFileSync(path(code), "utf8")).toBe("outside");
    expect(existsSync(path(added))).toBe(false);
  });
  it("requires explicit recovery for malformed project.json and backs up its exact bytes", async () => {
    const target = await mixed();
    writeFileSync(path(json), "{");
    expect(await restoreSnapshot(restore(target))).toMatchObject({ ok: false, code: "invalid" });
    const r = await restoreSnapshot({ ...restore(target), recovery: true });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(await snapshots.current()).toEqual(target);
    const [copy] = await snapshots.list();
    expect((await snapshots.read(copy?.name ?? "")).get(json)?.toString()).toBe("{");
  });
  it("keeps the only good snapshot if crash recovery fails at the document write", async () => {
    const chosen = await snapshots.take("open");
    if (!chosen.ok) throw new Error(chosen.reason);
    const original = await snapshots.read(chosen.name);
    writeFileSync(path(json), "{");
    writeFileSync(path(code), "after the crash");
    const result = await restoreSnapshot({
      ...restore(chosen.name),
      recovery: true,
      io: {
        rename: async (from, to) => {
          if (to === path(json)) throw new Error("disk full");
          await REAL_IO.rename(from, to);
        },
      },
    });
    expect(result).toMatchObject({ ok: false, code: "write" });
    expect(readFileSync(path(code), "utf8")).toBe("after the crash");
    expect(await snapshots.read(chosen.name)).toEqual(original);
    // The backup is a duplicate on retry. It must still prune after success.
    expect(await restoreSnapshot({ ...restore(chosen.name), recovery: true })).toMatchObject({
      ok: true,
    });
    expect(await snapshots.list()).toHaveLength(1);
  });
  it("serializes a second restore, so only one may consume the same starting state", async () => {
    const target = await mixed();
    const expected = snapshotDigest(await snapshots.current());
    const first = restoreSnapshot({ ...restore(target), expected });
    const next = restoreSnapshot({ ...restore(target), expected });
    expect(await first).toMatchObject({ ok: true });
    expect(await next).toMatchObject({ ok: false, code: "changed" });
  });
  it("holds the project lock during component writes and compensates a project switch", async () => {
    let open = true;
    const before = await snapshots.current();
    const held: boolean[] = [];
    const result = await restoreSnapshot({
      ...restore(await mixed()),
      current: () => open,
      io: {
        rename: async (from, to) => {
          if (to === path(code)) {
            held.push(existsSync(path(join(".kinetic", WRITE_LOCK))));
            open = false;
          }
          await REAL_IO.rename(from, to);
        },
      },
    });
    expect(held).toEqual([true, true]);
    expect(result).toMatchObject({ ok: false, code: "changed" });
    expect(await snapshots.current()).toEqual(before);
  });
  it("keeps outside document bytes when an editor saves during the last write", async () => {
    const before = await snapshots.current();
    const outside = Buffer.from("{ }");
    const result = await restoreSnapshot({
      ...restore(await mixed()),
      io: {
        writeFile: async (file, data) => {
          if (Buffer.from(data).toString().includes("#012345")) writeFileSync(path(json), outside);
          await REAL_IO.writeFile(file, data);
        },
      },
    });
    expect(result).toMatchObject({ ok: false, code: "changed" });
    expect(await snapshots.current()).toEqual(before.set(json, outside));
  });
  it("rejects a broken snapshot and never overwrites a newer-version project, even in recovery", async () => {
    const target = await mixed();
    const before = await snapshots.current();
    expect(
      await restoreSnapshot({
        ...restore(new Map(target).set(json, Buffer.from("{"))),
        recovery: true,
      }),
    ).toMatchObject({ ok: false, code: "invalid" });
    expect(await snapshots.current()).toEqual(before);
    const newer = Buffer.from(JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 }));
    writeFileSync(path(json), newer);
    expect(await restoreSnapshot({ ...restore(target), recovery: true })).toMatchObject({
      ok: false,
      code: "invalid",
    });
    expect(await snapshots.current()).toEqual(before.set(json, newer));
    expect(await snapshots.list()).toEqual([]);
  });
  it.each([
    ["title.ts", "title.ts/nested.ts"],
    ["title.ts/nested.ts", "title.ts"],
    ["title.ts", "Title.ts/nested.ts"],
    ["Title.ts/nested.ts", "title.ts"],
  ])("refuses a file/folder collision %s → %s before changing any component", async (from, to) => {
    const original = `components/${from}`;
    const target = await mixed();
    mkdirSync(join(path(original), ".."), { recursive: true });
    writeFileSync(path(original), "original");
    target.set(`components/${to}`, Buffer.from("restored"));
    const before = await snapshots.current();
    const take = vi.spyOn(snapshots, "take");
    const result = await restoreSnapshot(restore(target));
    expect(result).toMatchObject({ ok: false, code: "invalid" });
    expect(take).not.toHaveBeenCalled();
    expect(await snapshots.current()).toEqual(before);
  });
  it("refuses to create a file over an empty directory before any change", async () => {
    const target = await mixed();
    mkdirSync(path(added));
    expect(await restoreSnapshot(restore(target))).toMatchObject({ ok: false, code: "invalid" });
    expect(await snapshots.list()).toEqual([]);
  });
  it.each(["restore", "rollback"])(
    "a busy delete during %s preserves a new outside save",
    async (stage) => {
      const file = stage === "restore" ? removed : added;
      let tries = 0;
      const result = await restoreSnapshot({
        ...restore(await mixed()),
        io: {
          rename: async (from, to) => {
            if (stage === "rollback" && to === path(json)) throw new Error("disk full");
            await REAL_IO.rename(from, to);
          },
          unlink: async (p) => {
            if (p === path(file) && ++tries === 1) {
              writeFileSync(p, "outside");
              throw Object.assign(new Error("busy"), { code: "EBUSY" });
            }
            await REAL_IO.unlink(p);
          },
        },
      });
      expect(result).toMatchObject({
        ok: false,
        code: stage === "restore" ? "changed" : "rollback",
      });
      expect(tries).toBe(1);
      expect(readFileSync(path(file), "utf8")).toBe("outside");
      expect(readFileSync(path(code), "utf8")).toContain("keep me");
    },
  );
});
