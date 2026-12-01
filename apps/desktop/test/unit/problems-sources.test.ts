import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { registerBuiltInProblemSources } from "../../src/ui/problems/builtin-sources.js";
import { listProblems, problemCounts } from "../../src/ui/problems/registry.js";
import { useStore } from "../../src/ui/store.js";

const initial = useStore.getState();
const schema: Problem = {
  severity: "error",
  code: "schema",
  message: "bad fps",
  path: ["settings", "fps"],
};
const font: Problem = {
  severity: "warning",
  code: "missing-asset-file",
  message: "no font",
  path: [],
};
const clip: ClipError = {
  clipId: "c1",
  component: "Boom",
  frame: 3,
  message: "boom",
  kind: "draw-threw",
};

let off: (() => void) | undefined;
beforeEach(() => {
  useStore.setState(
    { ...initial, problems: [schema], workerProblems: [font], clipErrors: [clip] },
    true,
  );
  off = registerBuiltInProblemSources(createKineticApi("problems"));
});
afterEach(() => {
  off?.();
  useStore.setState(initial, true);
});

describe("built-in problem sources", () => {
  it("project problems become ungrouped entries from source problems.project", () => {
    expect(
      listProblems()
        .filter((p) => p.sourceId === "problems.project")
        .map((p) => [p.sourceId, p.severity, p.code]),
    ).toEqual([
      ["problems.project", "error", "schema"],
      ["problems.project", "warning", "missing-asset-file"],
    ]);
  });
  it("a project problem with a path but no file can open project.json; one with neither cannot", () => {
    const [a, b] = listProblems();
    expect(a?.open).toBeTypeOf("function");
    expect(a?.where).toBe("settings.fps");
    expect(b?.open).toBeUndefined();
  });
  it("clip errors become entries grouped under their clip id", () =>
    expect(listProblems().find((p) => p.sourceId === "problems.clips")).toMatchObject({
      code: "draw-threw",
      where: "Boom, frame 3",
      group: { id: "c1", title: "Clip c1" },
    }));
  it("counts match the old status count: errors = error problems + clip errors", () =>
    expect(problemCounts()).toEqual({ errors: 2, warnings: 1 }));
  it("follows the store", () => {
    useStore.setState({ clipErrors: [] });
    expect(problemCounts()).toEqual({ errors: 1, warnings: 1 });
  });
  it("registers through the API, so an id without the owner prefix would throw", () => {
    expect(() => registerBuiltInProblemSources(createKineticApi("other"))).toThrow();
  });
  it("stops everything when unregistered", () => {
    off?.();
    off = undefined;
    expect(listProblems()).toEqual([]);
  });
});
