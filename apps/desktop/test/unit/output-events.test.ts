import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCheckSource } from "../../src/ui/checks/registry.js";
import type { KineticApi } from "../../src/ui/extension-api/index.js";
import { watchChecksForOutput, watchMainForOutput } from "../../src/ui/output/events.js";
import { appendOutput, clearOutput, listOutput, unseenErrors } from "../../src/ui/output/log.js";

type P = Parameters<KineticApi["registerCheckSource"]>[0];
type Prob = ReturnType<P["get"]>[number];

function source(id: string) {
  let list: Prob[] = [];
  const subs = new Set<() => void>();
  const off = registerCheckSource({
    id,
    get: () => list,
    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  });
  return {
    set(next: Prob[]) {
      list = next;
      for (const s of subs) s();
    },
    off,
  };
}

const clip = (message: string, frame = 1): Prob => ({
  severity: "error",
  message,
  code: "draw-threw",
  where: `Box, frame ${frame}`,
  group: { id: "c1", title: "Clip c1" },
});

beforeEach(() => clearOutput());

describe("Output events from checks", () => {
  it("a new clip error adds one Output line; the same error staying does not add another", () => {
    const src = source("checks.clips");
    const stop = watchChecksForOutput();
    src.set([clip("boom", 1)]);
    src.set([clip("boom", 2)]); // same error, a later frame
    src.set([clip("boom", 3), { severity: "warning", message: "meh" }]);
    expect(listOutput()).toHaveLength(1);
    expect(listOutput()[0]).toMatchObject({ level: "error", source: "c1", text: "boom" });
    src.set([]); // fixed
    src.set([clip("boom", 1)]); // back again: a new event
    expect(listOutput()).toHaveLength(2);
    stop();
    src.off();
  });

  it("a project error is one line from source Project", () => {
    const src = source("checks.project");
    const stop = watchChecksForOutput();
    src.set([{ severity: "error", message: "project.json is not valid JSON", code: "json" }]);
    src.set([{ severity: "error", message: "project.json is not valid JSON", code: "json" }]);
    expect(listOutput().map((e) => [e.source, e.text])).toEqual([
      ["Project", "project.json is not valid JSON"],
    ]);
    stop();
    src.off();
  });
});

describe("the Output badge counts only what Live Checks doesn't show (I6)", () => {
  it("a project error copied from Live Checks is logged but not counted as unseen", () => {
    const s = source("checks.project");
    const off = watchChecksForOutput();
    s.set([{ severity: "error", message: "project.json is not valid JSON", code: "json" }]);
    expect(listOutput()).toHaveLength(1);
    expect(unseenErrors()).toBe(0);
    appendOutput({ level: "error", source: "Project", text: "Change not saved" });
    expect(unseenErrors()).toBe(1);
    off();
    s.off();
  });

  it("a clip error (gone once the frame moves on) still counts as unseen", () => {
    const s = source("checks.clips");
    const off = watchChecksForOutput();
    s.set([clip("boom")]);
    expect(listOutput()).toHaveLength(1);
    expect(unseenErrors()).toBe(1);
    off();
    s.off();
  });
});

describe("Output lines from main (a snapshot that wasn't taken)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("appends each line main sends; drops anything that isn't one", () => {
    let send: (v: unknown) => void = () => {};
    let off = 0;
    vi.stubGlobal("window", {
      kinetic: {
        output: {
          append: async () => {},
          onLine: (cb: (v: unknown) => void) => {
            send = cb;
            return () => off++;
          },
        },
      },
    });
    const stop = watchMainForOutput();
    send({ level: "warn", source: "Project", text: "Snapshot not taken: the disk is full" });
    send({ level: "loud", source: "Project", text: "x" });
    send("text");
    expect(listOutput().map((e) => [e.level, e.source, e.text])).toEqual([
      ["warn", "Project", "Snapshot not taken: the disk is full"],
    ]);
    stop();
    expect(off).toBe(1);
  });
});
