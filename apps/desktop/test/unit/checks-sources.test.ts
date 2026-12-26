import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  quoted,
  say,
} from "@kinetic/engine";
import { CURRENT_SCHEMA_VERSION, type Problem, validateProject } from "@kinetic/project";
import { act, createElement, createRef, type Ref, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSource, registerBuiltInCheckSources } from "../../src/ui/checks/builtin-sources.js";
import { codeLocation } from "../../src/ui/checks/code-location.js";
import { missingFileOf } from "../../src/ui/checks/missing-file.js";
import { checkCounts, listChecks, subscribeChecks } from "../../src/ui/checks/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import { useRefocus } from "../../src/ui/panels/Checks.js";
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
  it("knows which rows are a file that is missing, and whose: main's and the sound's, not one that is there", () => {
    const lost = (asset: string, n: number): Problem => ({
      severity: "error",
      code: "missing-asset-file",
      message: say`${quoted(asset)} isn't there`,
      path: ["assets", n, "path"],
      asset,
    });
    const assets = [
      { id: "pic", type: "image", path: "images/logo.png" },
      { id: "song", type: "audio", path: "song.wav" },
      { id: "broken", type: "image", path: "broken.png" },
    ];
    useStore.setState({
      project: { load: { project: { assets } } } as never,
      problems: [lost("pic", 0), lost("removed", 9)],
      workerProblems: [lost("broken", 2)], // its file is there, and can't be drawn
      soundProblems: [lost("song", 1)],
      clipErrors: [],
    });
    expect(listChecks().map((row) => missingFileOf(row))).toEqual([
      { asset: "pic", type: "image", name: "logo.png" },
      undefined,
      undefined,
      { asset: "song", type: "audio", name: "song.wav" },
    ]);
  });
  it("tells missing files of one name apart by their folders, not two assets of one file", () => {
    const paths = ["intro/logo.png", "outro/logo.png", "a/song.png", "a/song.png"];
    const assets = paths.map((path, n) => ({ id: `a${n}`, type: "image", path }));
    useStore.setState({
      project: { load: { project: { assets } } } as never,
      problems: assets.map(({ id }, n) => ({
        severity: "error",
        code: "missing-asset-file",
        message: say`${quoted(id)} isn't there`,
        path: ["assets", n, "path"],
        asset: id,
      })),
      workerProblems: [],
      soundProblems: [],
      clipErrors: [],
    });
    expect(listChecks().map((row) => missingFileOf(row)?.name)).toEqual([
      "intro/logo.png",
      "outro/logo.png",
      "song.png",
      "song.png",
    ]);
  });
  it("names the imported helper's source address as well as the clip and frame", () => {
    const location = { file: "components/lib/helper.ts", line: 4, column: 8 };
    useStore.setState({ clipErrors: [{ ...clip, location }] });
    const where = listChecks().find((check) => check.code === "draw-threw")?.where;
    expect(where).toContain("Boom, frame 3");
    expect(where).toContain("components/lib/helper.ts:4:8");
  });
  it("names Kinetic's Rect as the Timeline does, and a project's own by its name", () => {
    useStore.setState({ clipErrors: [{ ...clip, component: "Rect" }] });
    const where = () => listChecks().find((check) => check.code === "draw-threw")?.where;
    expect(where()).toBe("Rectangle, frame 3");
    let told = 0;
    const offChecks = subscribeChecks(() => told++);
    setPageComponents(new Map([["Rect", { props: {} }]]));
    expect(told).toBeGreaterThan(0);
    expect(where()).toBe("Rect, frame 3");
    offChecks();
    setPageComponents(null);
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

function FocusProbe(props: {
  panel: { current: HTMLDivElement };
  keys: () => string[];
  actions: Ref<ReturnType<typeof useRefocus>>;
}) {
  const actions = useRefocus(props.panel, props.keys(), null);
  useImperativeHandle(props.actions, () => actions);
  return null;
}

describe("Live Checks focus when a save arrives before layout", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["same save", "filter"],
    ["remaining row", "remaining"],
    ["source removes the row later", "remaining"],
    ["worker gap", "remaining"],
    ["worker gap after layout", "remaining"],
    ["filter during the gap", "filter"],
    ["status during the gap", "status"],
    ["moved away", "status"],
    ["changed", "body"],
    ["reopened", "body"],
    ["other files", "body"],
    ["another reload", "body"],
    ["retry recovery", "filter"],
    ["retry followed by save", "body"],
  ])("%s leaves focus on %s", async (scenario, expected) => {
    // React runs the real hook. Only the panel's focus targets and the empty host are fake.
    const body = { id: "body" };
    const doc = { body, activeElement: body, addEventListener() {} };
    const target = (id: string) => ({
      id,
      ownerDocument: doc,
      contains: () => false,
      focus() {
        doc.activeElement = this;
      },
    });
    const filter = target("filter");
    const remaining = target("remaining");
    const row = {
      dataset: { rowKey: "remaining" },
      querySelector: () => remaining,
      contains: (el: unknown) => el === remaining,
    };
    const gap = scenario.includes("gap");
    const afterLayout = scenario === "worker gap after layout";
    const delayed = scenario === "source removes the row later";
    const neighbour = gap || delayed || scenario === "remaining row";
    let keys = neighbour ? ["remaining", "idle"] : ["idle"];
    const panel = {
      ownerDocument: doc,
      contains: (el: unknown) => el === filter || el === remaining,
      querySelector: () => filter,
      querySelectorAll: () =>
        keys.map((rowKey) => (rowKey === "remaining" ? row : { dataset: { rowKey } })),
    } as unknown as HTMLDivElement;
    const load = (id: number) =>
      useStore.getState().applyPayload({
        dir: "/p",
        name: "project",
        reason: id === 1 || scenario === "reopened" ? "open" : "reload",
        changed: scenario === "other files" ? ["project.json", "component.ts"] : ["project.json"],
        problems: [],
        load: {
          project: {
            settings: { fps: 30, durationFrames: id > 1 && scenario === "changed" ? 2 : 1 },
          },
          componentCode: "",
          assets: [],
          previewId: id,
        },
      });
    load(1);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("window", { document: doc, HTMLIFrameElement: class {} });
    const root = createRoot({
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: doc,
      addEventListener() {},
    } as unknown as HTMLDivElement);
    const actions = createRef<ReturnType<typeof useRefocus>>();
    try {
      await act(async () =>
        root.render(
          createElement(FocusProbe, { panel: { current: panel }, keys: () => keys, actions }),
        ),
      );
      const focus = actions.current;
      if (!focus) throw new Error("No focus actions");
      await act(async () => {
        if (scenario.startsWith("retry")) focus.afterRetry("idle", "c1");
        else {
          focus.refocus("idle", Promise.resolve(true));
          await Promise.resolve(); // Unmute resolved. Its layout effect hasn't run yet.
        }
        if (scenario === "moved away") target("status").focus();
        if (!delayed) keys = neighbour ? ["remaining"] : [];
        if (afterLayout) return;
        if (scenario === "retry recovery") useStore.getState().setRenderState(1, undefined);
        else load(2);
        if (gap) keys = []; // a reload clears the worker findings until its reply
        if (scenario === "another reload") load(3);
      });
      if (afterLayout) {
        expect(doc.activeElement).toBe(remaining);
        await act(async () => {
          load(2);
          keys = [];
          doc.activeElement = body; // React unmounted the focused warning
        });
      }
      if (gap || delayed) {
        expect(doc.activeElement).toBe(body);
        await act(async () => {
          if (scenario === "filter during the gap") filter.focus();
          if (scenario === "status during the gap") target("status").focus();
          keys = ["remaining"];
          useStore.setState({ workerProblems: [font] });
        });
      }
      expect(doc.activeElement.id).toBe(expected);
    } finally {
      await act(async () => root.unmount());
    }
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
