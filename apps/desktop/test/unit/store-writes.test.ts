/**
 * The stores' writes fold (issue #113): while one write is in flight, later changes wait as one
 * write of the latest content, not one write each. On a slow disk a burst of changes (thirty
 * layout saves) would otherwise queue thirty full writes and land the newest last. Every caller's
 * promise resolves once a write holding its change has landed; a failed write rejects each.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyedFile } from "../../src/main/keyed-file.js";
import { StateStore } from "../../src/main/state.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeTimeIo, type Gate } from "./helpers/fake-time-io.js";

let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-fold-");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * An io whose writes of `name`'s temp files are counted once they go through, and held at a gate
 * (`hold`) until `release`: the steps before the gate run on the threadpool and take as long as
 * the disk takes, so a test waits for the gate's `reached`, never for a tick or a time.
 */
function gatedIo(name: string) {
  const g = {
    writes: 0,
    fail: false,
    gate: undefined as Gate | undefined,
    hold() {
      g.gate = t.hold("writeFile");
    },
    release() {
      g.gate?.release();
    },
  };
  const t = fakeTimeIo({
    writeFile: async (path, data) => {
      const { writeFile } = await import("node:fs/promises");
      if (path.startsWith(join(dir, `${name}.`)) && path.endsWith(".tmp")) {
        g.writes++;
        if (g.fail) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      await writeFile(path, data);
    },
  });
  return { g, io: t.io, settle: () => t.settle() };
}

/** Waits until the first write of the batch is held at the gate, and only it: none has gone through. */
async function heldWriteStarted(g: { gate?: Gate | undefined; writes: number }) {
  await g.gate?.reached;
  expect(g.gate?.waiting()).toBe(1);
  expect(g.writes).toBe(0);
}

const onDisk = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

describe("StateStore.update", () => {
  it("folds updates made while a write is in flight into one write of the latest state", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    g.hold();
    const first = store.update({ lastProject: "/p/0" });
    await heldWriteStarted(g);
    const later = [1, 2, 3, 4, 5].map((n) => store.update({ lastProject: `/p/${n}` }));
    g.release();
    await Promise.all([first, ...later]);
    expect(g.writes).toBe(2);
    expect(onDisk("state.json").lastProject).toBe("/p/5");
    expect(store.get().lastProject).toBe("/p/5");
  });

  it("counts the writes that failed, reported or not (a restart's ending checks them, #182)", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    expect(store.failedWrites()).toBe(0);
    g.fail = true;
    await expect(store.update({ lastProject: "/p/0" })).rejects.toThrow("disk full");
    expect(store.failedWrites()).toBe(1);
    g.fail = false;
    await store.update({ lastProject: "/p/1" });
    expect(store.failedWrites()).toBe(1);
  });

  it("a failed folded write rejects every caller folded into it", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    g.hold();
    const first = store.update({ lastProject: "/p/0" });
    await heldWriteStarted(g);
    const later = [1, 2, 3].map((n) => store.update({ lastProject: `/p/${n}` }));
    g.fail = true;
    g.release();
    await expect(first).rejects.toThrow("disk full");
    for (const p of later) await expect(p).rejects.toThrow("disk full");
    expect(g.writes).toBe(2);
  });

  it("a bad patch rejects only its own caller; the rest are written", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    g.hold();
    const first = store.update({ lastProject: "/p/0" });
    await heldWriteStarted(g);
    const good = store.update({ lastProject: "/p/1" });
    const bad = store.update({ lastProject: 42 as unknown as string });
    g.release();
    await first;
    await good;
    await expect(bad).rejects.toThrow();
    expect(g.writes).toBe(2);
    expect(onDisk("state.json").lastProject).toBe("/p/1");
  });

  it("a synchronous ending applies pending recent edits in order, including a held write", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    g.hold();
    const first = store.update({ recent: ["/a", "/b", "/c"] });
    await heldWriteStarted(g);
    const removals = ["/a", "/c"].map((dir) =>
      store.update(({ recent }) => ({ recent: recent.filter((path) => path !== dir) })),
    );
    try {
      expect(store.flushSync()).toBe(true);
      expect(onDisk("state.json").recent).toEqual(["/b"]);
    } finally {
      g.release();
      await Promise.all([first, ...removals]);
    }
    expect(onDisk("state.json").recent).toEqual(["/b"]);
  });

  it("whenWritten waits for the write in flight and the folded one", async () => {
    const { g, io, settle } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    g.hold();
    void store.update({ lastProject: "/p/0" });
    await heldWriteStarted(g);
    void store.update({ lastProject: "/p/1" });
    let written = false;
    const waiting = store.whenWritten().then(() => {
      written = true;
    });
    await settle();
    expect(written).toBe(false);
    g.release();
    await waiting;
    expect(onDisk("state.json").lastProject).toBe("/p/1");
  });
});

describe("StateStore.update writes only a change (#165)", () => {
  it("an update that leaves the state as written (a layout or bounds saved again unchanged) writes nothing", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    const layout = { panels: { a: { x: 1 } } };
    await store.update({ lastProject: "/p/0", layout });
    expect(g.writes).toBe(1);
    // the same values again, as new objects: nothing to write, and the caller still hears it
    await store.update({ lastProject: "/p/0", layout: structuredClone(layout) });
    await store.whenWritten();
    expect(g.writes).toBe(1);
    // a real change is written
    await store.update({ lastProject: "/p/1" });
    expect(g.writes).toBe(2);
    expect(onDisk("state.json").lastProject).toBe("/p/1");
  });

  it("the first update of a run is always written (the file may not hold the state yet)", async () => {
    const { g, io } = gatedIo("state.json");
    const { store } = await StateStore.load(dir, io);
    await store.update({ recent: [] });
    expect(g.writes).toBe(1);
    expect(onDisk("state.json").recent).toEqual([]);
  });
});

describe("KeyedFile.update", () => {
  it("folds sets and removes made while a write is in flight into one write", async () => {
    const { g, io } = gatedIo("settings.json");
    const { file } = await KeyedFile.load(dir, "settings.json", io);
    g.hold();
    const first = file.set("a.x", 0);
    await heldWriteStarted(g);
    const later = [file.set("a.x", 1), file.set("a.y", 2), file.remove("a.y"), file.set("a.x", 3)];
    g.release();
    await Promise.all([first, ...later]);
    expect(g.writes).toBe(2);
    expect(onDisk("settings.json").values).toEqual({ "a.x": 3 });
  });

  it("a later change sees the values of the changes folded before it", async () => {
    const { g, io } = gatedIo("settings.json");
    const { file } = await KeyedFile.load(dir, "settings.json", io);
    g.hold();
    const first = file.set("n", 1);
    await heldWriteStarted(g);
    const bump = () =>
      file.update((v) => ({ patch: { n: (v.n as number) + 1 }, result: (v.n as number) + 1 }));
    const results = [bump(), bump(), bump()];
    g.release();
    await first;
    expect(await Promise.all(results)).toEqual([2, 3, 4]);
    expect(g.writes).toBe(2);
    expect(onDisk("settings.json").values).toEqual({ n: 4 });
  });

  it("a failed folded write rejects every folded caller; a throwing plan rejects only its own", async () => {
    const { g, io } = gatedIo("settings.json");
    const { file } = await KeyedFile.load(dir, "settings.json", io);
    g.hold();
    const first = file.set("a", 0);
    await heldWriteStarted(g);
    const threw = file.update(() => {
      throw new Error("bad plan");
    });
    const later = [file.set("a", 1), file.set("b", 2)];
    g.fail = true;
    g.release();
    await expect(first).rejects.toThrow("disk full");
    await expect(threw).rejects.toThrow("bad plan");
    for (const p of later) await expect(p).rejects.toThrow("disk full");
    expect(g.writes).toBe(2);
  });
});
