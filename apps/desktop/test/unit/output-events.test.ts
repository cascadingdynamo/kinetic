import { beforeEach, describe, expect, it } from "vitest";
import type { KineticApi } from "../../src/ui/extension-api/index.js";
import { watchProblemsForOutput } from "../../src/ui/output/events.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { registerProblemSource } from "../../src/ui/problems/registry.js";

type P = Parameters<KineticApi["registerProblemSource"]>[0];
type Prob = ReturnType<P["get"]>[number];

function source(id: string) {
  let list: Prob[] = [];
  const subs = new Set<() => void>();
  const off = registerProblemSource({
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

describe("Output events from problems", () => {
  it("a new clip error adds one Output line; the same error staying does not add another", () => {
    const src = source("problems.clips");
    const stop = watchProblemsForOutput();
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
    const src = source("problems.project");
    const stop = watchProblemsForOutput();
    src.set([{ severity: "error", message: "project.json is not valid JSON", code: "json" }]);
    src.set([{ severity: "error", message: "project.json is not valid JSON", code: "json" }]);
    expect(listOutput().map((e) => [e.source, e.text])).toEqual([
      ["Project", "project.json is not valid JSON"],
    ]);
    stop();
    src.off();
  });
});
