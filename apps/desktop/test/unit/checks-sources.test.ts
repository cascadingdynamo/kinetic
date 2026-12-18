import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type ClipError, say } from "@kinetic/engine";
import { CURRENT_SCHEMA_VERSION, type Problem, validateProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSource, registerBuiltInCheckSources } from "../../src/ui/checks/builtin-sources.js";
import { codeLocation } from "../../src/ui/checks/code-location.js";
import { checkCounts, listChecks } from "../../src/ui/checks/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";
import { acrossIpc } from "../helpers/across-ipc.js";

const initial = useStore.getState();
const schema: Problem = {
  severity: "error",
  code: "schema",
  message: say`bad fps`,
  path: ["settings", "fps"],
};
const font: Problem = {
  severity: "warning",
  code: "missing-asset-file",
  message: say`no font`,
  path: [],
};
const clip: ClipError = {
  clipId: "c1",
  component: "Boom",
  frame: 3,
  message: say`boom`,
  kind: "draw-threw",
};

let off: (() => void) | undefined;
beforeEach(() => {
  useStore.setState(
    { ...initial, problems: [schema], workerProblems: [font], clipErrors: [clip] },
    true,
  );
  off = registerBuiltInCheckSources(createKineticApi("checks"));
});
afterEach(() => {
  off?.();
  useStore.setState(initial, true);
});

describe("built-in check sources", () => {
  it("project checks become ungrouped entries from source checks.project", () => {
    expect(
      listChecks()
        .filter((p) => p.sourceId === "checks.project")
        .map((p) => [p.sourceId, p.severity, p.code]),
    ).toEqual([
      ["checks.project", "error", "schema"],
      ["checks.project", "warning", "missing-asset-file"],
    ]);
  });
  it("a project check with a path but no file can open project.json; one with neither cannot", () => {
    const [a, b] = listChecks();
    expect(a?.open).toBeTypeOf("function");
    expect(a?.where).toBe("settings.fps");
    expect(b?.open).toBeUndefined();
  });
  it("offers project.json for a broken clip id without offering the stand-in as a clip (#276)", () => {
    const { problems } = validateProject(
      {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        settings: { fps: 30, width: 640, height: 360, durationFrames: 20, background: "#000000" },
        assets: [],
        tracks: [
          {
            id: "t",
            kind: "visual",
            name: "Track",
            clips: [{ id: null, from: 0, duration: 30, component: "Box", props: {} }],
          },
        ],
      },
      BUILTIN_COMPONENTS,
      BUILTIN_MODIFIERS,
    );
    useStore.setState({ problems });
    const row = listChecks().find((p) => p.code === "clip-out-of-range");
    expect(row?.open).toBeTypeOf("function");
    expect(row?.where).toBe("tracks.0.clips.0");
    expect(row?.clip).toBeUndefined();
    expect(row?.mute).toBeUndefined();
  });
  it("locates imported JSON even when the check is classified as project data", () => {
    const file = "components/data.json";
    useStore.setState({
      problems: [{ ...schema, path: [], code: "component-build", file, line: 2 }],
    });
    const build = listChecks().find((check) => check.code === "component-build");
    expect(build && codeLocation(build)).toMatchObject({ file, line: 2 });
  });
  it("names the imported helper's source address as well as the clip and frame", () => {
    const location = { file: "components/lib/helper.ts", line: 4, column: 8 };
    useStore.setState({ clipErrors: [{ ...clip, location }] });
    const where = listChecks().find((check) => check.code === "draw-threw")?.where;
    expect(where).toContain("Boom, frame 3");
    expect(where).toContain("components/lib/helper.ts:4:8");
  });
  it("clip errors become entries grouped under their clip id", () =>
    expect(listChecks().find((p) => p.sourceId === "checks.clips")).toMatchObject({
      code: "draw-threw",
      where: "Boom, frame 3",
      group: { id: "c1", title: "Clip “c1”" },
    }));
  it("counts match the old status count: errors = error checks + clip errors", () =>
    expect(checkCounts()).toEqual({ errors: 2, warnings: 1, suggestions: 0 }));
  it("a make-it-a-prop suggestion is a suggestion entry that opens its file and counts on its own", () => {
    const hint: Problem = {
      severity: "suggestion",
      code: "literal-in-draw",
      message: say`Card's draw uses the fixed number 40.`,
      path: [],
      file: "components/Card.ts",
      line: 7,
      column: 3,
    };
    useStore.setState({ problems: [schema, hint] });
    const entry = listChecks().find((p) => p.code === "literal-in-draw");
    expect(entry).toMatchObject({ severity: "suggestion", where: "components/Card.ts:7:3" });
    expect(entry?.open).toBeTypeOf("function");
    expect(checkCounts()).toEqual({ errors: 2, warnings: 1, suggestions: 1 });
  });
  it("names each check's clip and kind (#15): project data, code, a clip that failed to draw", () => {
    const prop: Problem = {
      severity: "warning",
      code: "unknown-prop",
      message: say`Unknown transform key "wobble"`,
      path: ["tracks", 0, "clips", 0, "transform", "wobble"],
      clipId: "c1",
    };
    const build: Problem = {
      severity: "error",
      code: "component-build",
      message: say`Unexpected ;`,
      path: [],
      file: "components/Card.ts",
      line: 1,
    };
    useStore.setState({ problems: [schema, prop, build], workerProblems: [] });
    expect(listChecks().map((p) => [p.code, p.clip, p.kind])).toEqual([
      ["schema", undefined, "project"],
      ["unknown-prop", "c1", "project"],
      ["component-build", undefined, "code"],
      ["draw-threw", "c1", "code"],
    ]);
  });
  it("follows the store", () => {
    useStore.setState({ clipErrors: [] });
    expect(checkCounts()).toEqual({ errors: 1, warnings: 1, suggestions: 0 });
  });
  it("registers through the API, so an id without the owner prefix would throw", () => {
    expect(() => registerBuiltInCheckSources(createKineticApi("other"))).toThrow();
  });
  it("stops everything when unregistered", () => {
    off?.();
    off = undefined;
    expect(listChecks()).toEqual([]);
  });
});

describe("openSource", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });
  const withBridge = (fail: unknown) => {
    const sent: unknown[] = [];
    (globalThis as { window?: unknown }).window = {
      kinetic: {
        project: {
          openInEditor: async () => {
            throw fail;
          },
        },
        diagnostics: { send: (m: unknown) => sent.push(m) },
      },
    };
    return sent;
  };

  beforeEach(() => clearOutput());

  it("a failure main gave no code is an application issue: diagnostics, and the internal-error toast with its folder", async () => {
    const sent = withBridge(acrossIpc(new Error("boom")));
    await openSource("components/A.tsx", 3);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: "log",
      payload: { data: { command: "project.openInEditor" } },
    });
    const toasts = useStore.getState().toasts;
    expect(toasts.map((t) => t.text)).toEqual([
      "Internal error. Choose “Show Diagnostics Folder” for the details.",
    ]);
    expect(toasts[0]?.actions?.map((a) => a.label)).toEqual(["Show Diagnostics Folder"]);
    expect(listOutput()).toEqual([]);
  });
});
