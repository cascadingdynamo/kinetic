/**
 * The names and order of the Timeline's keyframe rows (#685): the Inspector's own, for every value
 * a built-in component, the transform or a modifier can animate, read from what the Inspector
 * draws. Clips on one track share a value's row, and one without the value leaves it empty.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import {
  applyOperation,
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { componentTable } from "../../src/shared/component-table.js";
import { pruneSelection } from "../../src/shared/selection.js";
import { inspectorSections } from "../../src/ui/inspector/sections.js";
import { registerBuiltInInspectorSections } from "../../src/ui/panels/inspector/builtin-sections.js";
import { clipValues, shownSections } from "../../src/ui/panels/inspector/clip-values.js";
import { ValueRows } from "../../src/ui/panels/inspector/fields.js";
import { TRANSFORM_FIELDS } from "../../src/ui/panels/inspector/inspector-model.js";
import { ModifiersBody } from "../../src/ui/panels/inspector/modifiers-section.js";
import { litBy, type RowContext } from "../../src/ui/panels/inspector/row-context.js";
import { hitTest } from "../../src/ui/panels/timeline/model/hit-test.js";
import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { alignRows, litRows } from "../../src/ui/panels/timeline/model/value-rows.js";
import { TIMELINE_DIMS, timelineScene } from "../../src/ui/panels/timeline/scene.js";
import { useStore } from "../../src/ui/store.js";

type Clip = Record<string, unknown> & { id: string };
const valuesOf = (c: Readonly<Record<string, unknown>>) => clipValues(c, null);
let made = 0;
const key = (frame = 0, id = `k${made++}`) => ({ keyframes: [{ id, frame, value: 1 }] });
const doc = (...clips: Clip[]) => ({ tracks: [{ id: "t", kind: "visual", clips }] });
const clip = (id: string, from: number, more: object): Clip => ({
  id,
  component: "Rect",
  from,
  duration: 20,
  ...more,
});
const open = (d: unknown, ...ids: string[]) => alignRows(buildTimeline(d), new Set(ids), valuesOf);

const context = (c: Clip, keyframes: string[] = []): RowContext => {
  const clips = [{ clip: c, visual: true }] as unknown as RowContext["clips"];
  return {
    clips,
    frame: 0,
    length: 100,
    problems: [],
    assets: [],
    playhead: () => 0,
    focus: () => {},
    lit: litBy(clips, keyframes),
  };
};
/** The rows with a keyframe control, as the Inspector draws them: the name and whether it is lit. */
const drawn = (html: string) =>
  html
    .split('<div class="k-insp-row')
    .slice(1)
    .filter((row) => row.includes('class="k-insp-key" role="group"'))
    .map((row) => ({
      name: /class="k-(?:inline-num|insp)-name"[^>]*>([^<]*)</.exec(row)?.[1] ?? "?",
      lit: /^[^>]*data-lit/.test(row),
    }));

/** Every value the engine can animate on this clip, keyed, in the reverse of its declared order. */
function everyKey(component: string): Clip {
  const props = (def: { props: object } | undefined) =>
    Object.fromEntries(
      Object.entries((def?.props ?? {}) as Record<string, { animatable: boolean }>)
        .filter(([, p]) => p.animatable)
        .reverse()
        .map(([k]) => [k, key()]),
    );
  return {
    id: "c",
    component,
    from: 0,
    duration: 20,
    transform: Object.fromEntries([...TRANSFORM_FIELDS].reverse().map((f) => [f.key, key()])),
    props: props(BUILTIN_COMPONENTS.get(component)),
    modifiers: [...BUILTIN_MODIFIERS.keys()].map((type, i) => ({
      id: `m${i}`,
      type,
      props: props(BUILTIN_MODIFIERS.get(type)),
    })),
  };
}

/** The Inspector's animatable rows of a clip, top to bottom, each modifier's under its title. */
function inspectorRows(c: Clip, keyframes: string[] = []) {
  const ctx = context(c, keyframes);
  const { content, modifiers } = shownSections(c, null);
  return [
    ...TRANSFORM_FIELDS.map((f) => ({
      name: String(f.title()),
      lit: ctx.lit(["transform", f.key]),
    })),
    ...content.flatMap((s) =>
      s.fields.flatMap((f) =>
        drawn(renderToStaticMarkup(h(ValueRows, { def: f, prop: f.path, ctx }))),
      ),
    ),
    ...renderToStaticMarkup(h(ModifiersBody, { ctx, sections: modifiers }))
      .split('class="k-insp-mod"')
      .slice(1)
      .flatMap((block, i) =>
        drawn(block).map((r) => ({ ...r, name: `${r.name} of ${modifiers[i]?.words.title}` })),
      ),
  ];
}

describe("the names and order of the keyframe rows", () => {
  it.each([...BUILTIN_COMPONENTS.keys()])("are the Inspector's for every value of %s", (type) => {
    const c = everyKey(type);
    const expected = inspectorRows(c).map((r) => r.name);
    expect(expected.length).toBeGreaterThan(TRANSFORM_FIELDS.length);
    expect(open(doc(c), "c").rows.get(0)).toEqual(expected);
  });

  it("two modifiers with a value of one name keep a row each, in the Inspector's order", () => {
    const c = clip("a", 0, {
      modifiers: [
        { id: "m1", type: "Shadow", props: { blur: key() } },
        { id: "m2", type: "Blur", props: { radius: key() } },
        { id: "m3", type: "Shadow", props: { blur: key() } },
      ],
    });
    const { rows, model } = open(doc(c), "a");
    expect(rows.get(0)).toEqual(["Blur of Shadow", "Radius of Blur", "Blur of Shadow"]);
    expect(model.clips.get("a")?.rows.map((p) => p?.[1])).toEqual(["m1", "m2", "m3"]);
  });

  it("a value no component declares comes last, under its code name in words", () => {
    const c = clip("a", 0, { props: { barGrow: key() }, transform: { y: key() } });
    expect(open(doc(c), "a").rows.get(0)).toEqual(["Y", "Bar Grow"]);
  });
});

describe("clips that share a track", () => {
  const a = clip("a", 0, {
    transform: { opacity: key(1, "aO"), x: key(1, "aX") },
    modifiers: [{ id: "m1", type: "Shadow", props: { blur: key(2, "aS") } }],
  });
  const b = clip("b", 30, {
    transform: { scale: key(31, "bScale"), opacity: key(31, "bO") },
    modifiers: [{ id: "other", type: "Shadow", props: { blur: key(32, "bS") } }],
  });

  it("have one row a value; a clip without it leaves the row empty, drawn and pressed alike", () => {
    const { model, rows } = open(doc(a, b), "a", "b");
    expect(rows.get(0)).toEqual(["X", "Scale", "Opacity", "Blur of Shadow"]);
    const layout = layoutLanes(model, TIMELINE_DIMS, new Set(["a", "b"]));
    expect(layout.height).toBe(34 + 4 * 20);
    const view = { scale: 10, offset: { x: 0, y: 0 } };
    const scene = timelineScene({
      before: undefined,
      model,
      layout,
      view,
      width: 600,
      scrollTop: 0,
      viewHeight: 200,
      selected: new Set(),
    });
    expect(scene.clips.map((c) => c.keyRows.map((r) => r?.map((k) => k.id) ?? null))).toEqual([
      [["aX"], null, ["aO"], ["aS"]],
      [null, ["bScale"], ["bO"], ["bS"]],
    ]);
    const hit = (x: number, y: number) =>
      hitTest(model, layout, TIMELINE_DIMS, view, { x, y }, { edgePx: 6, keyPx: 12 });
    expect(hit(10, 44)).toMatchObject({ key: "aX", path: ["transform", "x"] });
    expect(hit(310, 44)).toMatchObject({ kind: "lane" });
    expect(hit(310, 64)).toMatchObject({ key: "bScale" });
    expect(hit(310, 84)).toMatchObject({ key: "bO" });
    expect(hit(320, 104)).toMatchObject({
      key: "bS",
      path: ["modifiers", "other", "props", "blur"],
    });
  });

  it("only open clips make rows, and closed ones are left as they are", () => {
    const base = buildTimeline(doc(a, b));
    const { model, rows } = alignRows(base, new Set(["b"]), valuesOf);
    expect(rows.get(0)).toEqual(["Scale", "Opacity", "Blur of Shadow"]);
    expect(model.clips.get("a")).toBe(base.clips.get("a"));
    expect(alignRows(base, new Set(), valuesOf).model).toBe(base);
  });

  it("visits keys at one frame from the top row down", () => {
    expect(
      open(doc(a), "a")
        .model.clips.get("a")
        ?.keys.map((k) => k.id),
    ).toEqual(["aX", "aO", "aS"]);
  });

  it("another component's values keep their own order after the first clip's", () => {
    const text = { ...clip("b", 30, { props: { color: key(), size: key() } }), component: "Text" };
    const rect = clip("a", 0, { props: { fill: key() } });
    const { rows } = open(doc(rect, text), "a", "b");
    const own = open(doc(text), "b").rows.get(0) ?? [];
    expect(rows.get(0)?.filter((n) => own.includes(n))).toEqual(own);
    expect(rows.get(0)?.[0]).toBe(open(doc(rect), "a").rows.get(0)?.[0]);
  });
});

describe("a chosen key", () => {
  const c = everyKey("Rect");
  const ids = (v: unknown) =>
    Object.values((v ?? {}) as Record<string, { keyframes: { id: string }[] }>).map(
      (x) => x.keyframes[0]?.id as string,
    );
  const all = [
    ...ids(c.transform),
    ...ids(c.props),
    ...(c.modifiers as { props: unknown }[]).flatMap((m) => ids(m.props)),
  ];

  it("lights the same one value in the row names and in the Inspector, for every value", () => {
    const { model, rows } = open(doc(c), "c");
    for (const id of all) {
      const inTimeline = [...(litRows(model, new Set(["c"]), new Set([id])).get(0) ?? [])];
      const lit = inspectorRows(c, [id]).filter((r) => r.lit);
      expect(lit).toHaveLength(1);
      expect(inTimeline.map((i) => rows.get(0)?.[i])).toEqual(lit.map((r) => r.name));
    }
  });

  it("lights nothing when no key is chosen, or only another clip's", () => {
    expect(inspectorRows(c).some((r) => r.lit)).toBe(false);
    expect(inspectorRows(c, ["elsewhere"]).some((r) => r.lit)).toBe(false);
    expect(litRows(open(doc(c), "c").model, new Set(["c"]), new Set()).size).toBe(0);
  });

  it("lights its row in the Inspector's own Transform section", () => {
    const off = registerBuiltInInspectorSections({} as never);
    // a server render reads the store's first state
    const first = useStore.getInitialState();
    const was = { ...first };
    try {
      const [id] = ids({ x: (c.transform as Record<string, unknown>).x });
      const selection = { clips: ["c"], keyframes: [id as string] };
      Object.assign(first, {
        project: { load: { project: doc(c) }, fps: 30, length: 20 },
        selection,
      });
      const Body = inspectorSections().find((s) => s.id === "inspector.transform")?.component;
      if (!Body) throw new Error("no Transform section");
      const rows = drawn(renderToStaticMarkup(h(Body, { api: {} as never, selection })));
      expect(rows).toHaveLength(TRANSFORM_FIELDS.length);
      expect(rows.filter((r) => r.lit).map((r) => r.name)).toEqual(["X"]);
    } finally {
      Object.assign(first, was);
      off();
    }
  });

  it("outside the clip after a trim lights its value's row, not the row it was stored in", () => {
    const trimmed = clip("a", 0, { transform: { opacity: key(90, "late"), x: key(1) } });
    const { model, rows } = open(doc(trimmed), "a");
    expect(rows.get(0)).toEqual(["X", "Opacity"]);
    expect(litRows(model, new Set(["a"]), new Set(["late"])).get(0)).toEqual(new Set([1]));
  });

  it("lights a project component's value, under the title its code gives", () => {
    const table = componentTable({
      Gauge: {
        source: "project",
        props: {
          needle: { kind: "number", default: 0, animatable: true, title: "Needle Angle" },
          barGrow: { kind: "number", default: 0, animatable: true },
        },
      },
    } as never);
    const gauge = {
      ...clip("a", 0, { props: { barGrow: key(1, "g"), needle: key(1, "n") } }),
      component: "Gauge",
    };
    const all = new Set(["a"]);
    const { model, rows } = alignRows(buildTimeline(doc(gauge)), all, (x) => clipValues(x, table));
    expect(rows.get(0)).toEqual(["Needle Angle", "Bar Grow"]);
    expect(litRows(model, all, new Set(["n"])).get(0)).toEqual(new Set([0]));
    const ctx = context(gauge, ["n"]);
    const lit = shownSections(gauge, table).content.flatMap((s) =>
      s.fields.flatMap((f) =>
        drawn(renderToStaticMarkup(h(ValueRows, { def: f, prop: f.path, ctx }))),
      ),
    );
    expect(lit).toEqual([
      { name: "Needle Angle", lit: true },
      { name: "Bar Grow", lit: false },
    ]);
  });
});

describe("a chosen key after an edit", () => {
  const start = {
    schemaVersion: 1,
    name: "p",
    settings: { width: 1920, height: 1080, fps: 30 },
    assets: [],
    tracks: [
      {
        id: "t",
        kind: "visual",
        name: "T",
        clips: [
          clip("a", 0, {
            props: {},
            transform: {
              x: {
                keyframes: [
                  { id: "early", frame: 2, value: 0 },
                  { id: "late", frame: 15, value: 9 },
                ],
              },
            },
          }),
        ],
      },
    ],
  } as unknown as ProjectDoc;
  const run = (d: ProjectDoc, call: OperationCall) => {
    const r = applyOperation(d, call, createOperationContext(null));
    if ("problem" in r) throw new Error(JSON.stringify(r));
    return r;
  };
  /** What is lit once the store has dropped the ids the document lost: [Timeline, Inspector]. */
  const lit = (d: ProjectDoc, chosen: string) => {
    const s = pruneSelection({ clips: ["a"], keyframes: [chosen] }, d);
    const { model, rows } = open(d, "a");
    const names = [...(litRows(model, new Set(["a"]), new Set(s.keyframes)).get(0) ?? [])].map(
      (i) => rows.get(0)?.[i],
    );
    const clips = (d.tracks as { clips: Clip[] }[]).flatMap((t) => t.clips);
    const chosenClips = clips.filter((x) => s.clips.includes(x.id));
    return [
      names,
      chosenClips.flatMap((x) =>
        inspectorRows(x, [...s.keyframes])
          .filter((r) => r.lit)
          .map((r) => r.name),
      ),
    ];
  };

  it("Split: the first half's key stays lit, one that went to the second half lights nothing", () => {
    const { doc: after } = run(start, { type: "splitClip", payload: { clip: "a", at: 10 } });
    expect(lit(after, "early")).toEqual([["X"], ["X"]]);
    expect(lit(after, "late")).toEqual([[], []]);
  });

  it("delete: nothing is lit, and Undo brings the key back unlit until it is chosen again", () => {
    const gone = run(start, {
      type: "removeKeyframe",
      payload: { clip: "a", path: ["transform", "x"], key: "late" },
    });
    const kept = pruneSelection({ clips: ["a"], keyframes: ["late"] }, gone.doc);
    expect(kept.keyframes).toEqual([]);
    expect(lit(gone.doc, "late")).toEqual([[], []]);
    const back = run(gone.doc, gone.inverse).doc;
    expect(pruneSelection(kept, back).keyframes).toEqual([]);
    expect(lit(back, "late")).toEqual([["X"], ["X"]]);
  });
});
