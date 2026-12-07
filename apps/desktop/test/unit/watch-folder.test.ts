/**
 * The real watch adapter (`watchFolder`, project-session.ts; Task 19 fix round 1): fs.watch's
 * names become strings (a Buffer name too), a missing name is null, every kind of event (rename,
 * change: a chmod reports "change") is passed on, `recursive` reaches fs.watch, and close and
 * errors go to the watcher.
 */
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const made: {
  path: string;
  opts: unknown;
  listener: (e: string, n: unknown) => void;
  w: EventEmitter & { close: () => void };
}[] = [];
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    watch: vi.fn((path: string, opts: unknown, listener: (e: string, n: unknown) => void) => {
      const w = Object.assign(new EventEmitter(), { close: vi.fn() });
      made.push({ path, opts, listener, w });
      return w;
    }),
  };
});

const { watchFolder } = await import("../../src/main/project-session.js");

afterEach(() => {
  made.length = 0;
});

describe("watchFolder (fs.watch)", () => {
  it("passes recursive on, every event's name as a string (null when the OS gives none)", () => {
    const names: (string | null)[] = [];
    watchFolder("/p", true, (n) => names.push(n));
    const m = made[0];
    if (!m) throw new Error("fs.watch not called");
    expect(m.path).toBe("/p");
    expect(m.opts).toEqual({ recursive: true });
    m.listener("rename", "project.json");
    m.listener("change", Buffer.from("components/a.tsx"));
    m.listener("change", null);
    expect(names).toEqual(["project.json", "components/a.tsx", null]);
  });

  it("close ends the watch; an error reaches onError", () => {
    const w = watchFolder("/p", false, () => {});
    const m = made[0];
    if (!m) throw new Error("fs.watch not called");
    expect(m.opts).toEqual({ recursive: false });
    const errors: unknown[] = [];
    w.onError((e) => errors.push(e));
    m.w.emit("error", new Error("EMFILE"));
    expect(errors).toHaveLength(1);
    w.close();
    expect(m.w.close).toHaveBeenCalled();
  });
});
