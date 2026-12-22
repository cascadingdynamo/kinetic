/**
 * Contract: `api.project.clipSections(clipId)` (kineticApi 0.6.0, M3 Task 30B): what the Inspector
 * shows of a clip, from the engine's `clipContentSections` and `clipModifierSections` (ADR 0015),
 * as frozen plain data with each field's words resolved through the one words helper
 * (`ui/prop-words.ts`). The Inspector never reads `clip.component` itself.
 */
import { exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { componentTable } from "../../src/shared/component-table.js";
import { setLocale } from "../../src/shared/strings/index.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiPropDef, ApiSection } from "../../src/ui/extension-api/index.js";
import { clearHistory, gatePayload } from "../../src/ui/history.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import { useStore } from "../../src/ui/store.js";
import type { ComponentInfo } from "../../src/worker/describe-components.js";

const fakeDeps = { copyText: async () => {} };
const initial = useStore.getState();

/** The part of project.json these tests change. */
type Doc = { tracks: { clips: { component?: string }[] }[] };
function open(edit: (doc: Doc) => void = () => {}) {
  const doc = exampleProject();
  edit(doc as unknown as Doc);
  const payload = {
    dir: "/p",
    name: "p",
    load: { project: doc, componentCode: "", assets: [] },
    problems: [],
    changed: [],
    reason: "open",
    writes: 0,
  } as unknown as ProjectPayload;
  gatePayload(payload, (p) => useStore.getState().applyPayload(p));
}

/** A project component every prop kind, as the Preview's worker describes it. */
const EVERY: ComponentInfo = {
  source: "project",
  props: {
    size: { kind: "number", title: "Size", unit: "pixels", min: 0, default: 1, animatable: true },
    count: { kind: "int", default: 0, animatable: true, step: 1 },
    fill: { kind: "color", default: "#ffffff", animatable: true },
    align: { kind: "select", options: ["left", "right"], default: "left", animatable: true },
    label: { kind: "text", multiline: true, default: "", animatable: false },
    on: { kind: "boolean", default: false, animatable: false },
    picture: { kind: "asset", assetKind: "image", default: "", animatable: true },
    box: {
      kind: "object",
      default: { w: 1 },
      animatable: false,
      shape: { w: { kind: "number", title: "Box Width", default: 1, animatable: true } },
    },
    points: {
      kind: "list",
      default: [],
      animatable: false,
      item: {
        kind: "object",
        default: {},
        animatable: false,
        shape: { x: { kind: "number", title: "X", default: 0, animatable: true } },
      },
    },
  },
};

beforeEach(() => {
  vi.stubGlobal("window", {
    kinetic: { project: { applyBatch: vi.fn() }, output: { append: vi.fn(async () => {}) } },
  });
  clearHistory();
  useStore.setState(initial, true);
});
afterEach(() => {
  clearHistory();
  setPageComponents(null);
  setLocale("en", null);
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
});

const fieldOf = (s: ApiSection | undefined, name: string) =>
  s?.fields.find((f) => f.path[f.path.length - 1] === name);

describe("api.project.clipSections", () => {
  it("a built-in component clip: one content section, a field per prop with its words", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const s = api.project.clipSections("box");
    const [content, ...more] = s?.content ?? [];
    expect(more).toEqual([]);
    expect(content?.id).toBe("component");
    expect(content?.known).toBe(true);
    expect(content?.words.title).toBe("Rectangle");
    const w = fieldOf(content, "w");
    expect(w?.path).toEqual(["props", "w"]);
    expect(w).toMatchObject({
      kind: "number",
      animatable: true,
      words: {
        title: "Width",
        description: "The rectangle grows from its center, as much left as right.",
        unit: "pixels",
      },
    });
    expect(fieldOf(content, "fill")?.kind).toBe("color");
    // words follow the language
    setLocale("en-GB", { "components.Rect.w.title": "Breadth" });
    expect(fieldOf(api.project.clipSections("box")?.content[0], "w")?.words.title).toBe("Breadth");
  });

  it("every prop kind of a project component, from the worker's description", () => {
    open((doc) => {
      const box = doc.tracks[1]?.clips[1];
      if (box) box.component = "Every";
    });
    setPageComponents(componentTable({ Every: EVERY }));
    const api = createKineticApi("ext", fakeDeps);
    const [content] = api.project.clipSections("box")?.content ?? [];
    expect(content?.known).toBe(true);
    expect(content?.fields.map((f) => [f.path[1], f.kind])).toEqual([
      ["size", "number"],
      ["count", "int"],
      ["fill", "color"],
      ["align", "select"],
      ["label", "text"],
      ["on", "boolean"],
      ["picture", "asset"],
      ["box", "object"],
      ["points", "list"],
    ]);
    expect(fieldOf(content, "size")).toMatchObject({
      min: 0,
      default: 1,
      words: { title: "Size", unit: "pixels" },
    });
    expect(fieldOf(content, "count")?.step).toBe(1);
    expect(fieldOf(content, "align")?.options).toEqual(["left", "right"]);
    expect(fieldOf(content, "label")?.multiline).toBe(true);
    expect(fieldOf(content, "picture")?.assetKind).toBe("image");
    // an object's fields and a list's item, with their own words
    const box = fieldOf(content, "box") as ApiPropDef;
    expect(box.shape?.w).toMatchObject({ kind: "number", words: { title: "Box Width" } });
    expect(box.default).toEqual({ w: 1 });
    const points = fieldOf(content, "points") as ApiPropDef;
    expect(points.item?.kind).toBe("object");
    expect(points.item?.shape?.x?.words.title).toBe("X");
  });

  it("a project component before the worker described it: known false, no fields", () => {
    open((doc) => {
      const box = doc.tracks[1]?.clips[1];
      if (box) box.component = "Every";
    });
    const api = createKineticApi("ext", fakeDeps);
    expect(api.project.clipSections("box")?.content).toEqual([
      { id: "component", words: { title: "Every" }, known: false, fields: [] },
    ]);
  });

  it("a project component named like a built-in: the project's fields, as edits are checked (#254)", () => {
    open();
    setPageComponents(
      componentTable({
        Rect: { source: "project", props: { radius2: EVERY.props.size as never } },
      }),
    );
    const api = createKineticApi("ext", fakeDeps);
    const [content] = api.project.clipSections("box")?.content ?? [];
    expect(fieldOf(content, "w")).toBeUndefined();
    expect(fieldOf(content, "radius2")).toBeDefined();
    expect(content?.words.title).toBe("Rect");
  });

  it("a section per modifier, in order, fields at their value paths", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const mods = api.project.clipSections("title")?.modifiers ?? [];
    expect(mods.map((m) => [m.id, m.words.title, m.known])).toEqual([
      ["shadow", "Shadow", true],
      ["blur", "Blur", true],
    ]);
    expect(typeof mods[0]?.words.description).toBe("string");
    const blur = mods[1]?.fields[0];
    expect(blur?.path.slice(0, 3)).toEqual(["modifiers", "blur", "props"]);
    expect(blur?.words.title).not.toBe(blur?.path[3]);
  });

  it("null for no project, an unknown clip and an audio clip", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(api.project.clipSections("box")).toBeNull();
    open();
    expect(api.project.clipSections("nope")).toBeNull();
    expect(api.project.clipSections("song")).toBeNull();
    expect(api.project.clipSections(3 as never)).toBeNull();
  });

  it("is frozen all the way down, and the same object until something it reads changes", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const s = api.project.clipSections("title");
    const isDeepFrozen = (v: unknown): boolean =>
      typeof v !== "object" ||
      v === null ||
      (Object.isFrozen(v) && Object.values(v).every(isDeepFrozen));
    expect(s).not.toBeNull();
    expect(isDeepFrozen(s)).toBe(true);
    expect(() => {
      (s?.content as unknown as unknown[] | undefined)?.push(1);
    }).toThrow(TypeError);
    expect(api.project.clipSections("title")).toBe(s);
    setLocale("en-GB", {});
    expect(api.project.clipSections("title")).not.toBe(s);
  });

  it("an extension can't change what another sees", () => {
    open();
    const a = createKineticApi("ext", fakeDeps);
    const b = createKineticApi("other", fakeDeps);
    const field = a.project.clipSections("box")?.content[0]?.fields[0];
    expect(() => {
      (field as { kind: string }).kind = "text";
    }).toThrow(TypeError);
    expect(b.project.clipSections("box")?.content[0]?.fields[0]?.kind).toBe(field?.kind);
  });

  it("a section's real words may title the extension's own section; a fallback may not", () => {
    open((doc) => {
      const box = doc.tracks[1]?.clips[1];
      if (box) box.component = "Free text here";
    });
    const api = createKineticApi("ext", fakeDeps);
    const title = api.project.clipSections("title")?.content[0]?.words.title;
    const free = api.project.clipSections("box")?.content[0]?.words.title;
    const register = (t: unknown, id: string) =>
      api.registerInspectorSection({
        id,
        title: t as never,
        appliesTo: () => true,
        component: () => null,
      });
    register(title, "ext.a")();
    expect(() => register(free, "ext.b")).toThrow(/api\.t/);
  });

  it("a cached answer's words stay the owner's, however many texts it showed since", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerStrings("en", {
      "ext.count": { text: "Count {n}", slot: "menu", note: "A count." },
    });
    const title = api.project.clipSections("title")?.modifiers[0]?.words.title;
    // more texts than the owner's memory holds push the first ones out
    for (let n = 0; n < 5001; n++) api.t("ext.count", { n });
    // asked again: the cached answer, and its words are the owner's again
    expect(api.project.clipSections("title")?.modifiers[0]?.words.title).toBe(title);
    const register = () =>
      api.registerInspectorSection({
        id: "ext.a",
        title: title as never,
        appliesTo: () => true,
        component: () => null,
      });
    register()();
    off();
  });

  it("project.subscribe tells when the language changes (clipSections' words change)", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const seen = vi.fn();
    const off = api.project.subscribe(seen);
    setLocale("en-GB", {});
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    setLocale("en", null);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("project.subscribe tells when the project's components are described", () => {
    open();
    const api = createKineticApi("ext", fakeDeps);
    const seen = vi.fn();
    const off = api.project.subscribe(seen);
    setPageComponents(componentTable({ Every: EVERY }));
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});
