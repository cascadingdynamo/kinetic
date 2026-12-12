import { describe, expect, it } from "vitest";
import { agentConflict, createOperationContext, type ProjectDoc } from "../src/index.js";
import { clip, minimal, registry } from "./fixtures.js";

const scene = (c: ProjectDoc, fps = 30): ProjectDoc => ({
  ...minimal(),
  settings: { fps, background: "#222222" },
  tracks: [{ id: "t", kind: "visual", clips: [clip("c", 0, 30, c)] }],
});

describe("an agent edit based on an earlier read (#248)", () => {
  const size = (size: number) => scene({ props: { size } });
  it("names the field and its value now without suggesting an overwrite", () => {
    const r = agentConflict(size(63), size(80), size(92));
    expect(r).toMatchObject({ code: "conflict.userChanged", field: 'clip "c".props.size' });
    expect(r?.message).toContain("80");
    expect(r).not.toHaveProperty("accepted");
  });
  it("leaves other fields of the same clip alone, even after a move", () => {
    const moved = scene({ from: 25, props: { size: 63, label: "Mine" } });
    const both = scene({ from: 25, props: { size: 92, label: "Mine" } });
    expect(agentConflict(size(63), moved, both)).toBeNull();
    expect(agentConflict(size(63), moved, moved)).toBeNull();
  });
  it("does not move a clip back or remove a clip another author edited", () => {
    const user = scene({ from: 25 });
    expect(agentConflict(scene({}), user, scene({ from: 1 }))).toMatchObject({
      field: 'clip "c".from',
    });
    expect(agentConflict(size(63), size(80), { ...size(80), tracks: [] })).toMatchObject({
      field: 'clip "c".props.size',
    });
  });
  it("compares keyed values by id, not position", () => {
    const keyed = (a: number, b: number) =>
      scene({
        props: {
          size: {
            keyframes: [
              { id: "ka", frame: 2, value: a },
              { id: "kb", frame: 10, value: b },
            ],
          },
        },
      });
    expect(agentConflict(keyed(1, 2), keyed(3, 2), keyed(3, 4))).toBeNull();
    expect(agentConflict(keyed(1, 2), keyed(3, 2), keyed(4, 2))).toMatchObject({
      field: 'clip "c".props.size.keyframes.ka.value',
    });
  });
  it("does not reinterpret frames at a new rate, but allows an independent color", () => {
    const faster = scene({}, 60);
    expect(agentConflict(scene({}), faster, scene({ from: 6 }, 60))).toMatchObject({
      field: "settings.fps",
    });
    expect(
      agentConflict(scene({}), faster, { ...faster, settings: { fps: 60, background: "#333333" } }),
    ).toBeNull();
  });
  it("a component replacement is a dependency of a prop edit", () => {
    const newer = scene({ component: "Other", props: { size: 63 } });
    expect(
      agentConflict(size(63), newer, scene({ component: "Other", props: { size: 92 } })),
    ).toMatchObject({ field: 'clip "c".component' });
  });
  it("reports the current track for a conflicting move", () => {
    const placed = (id: string) => ({
      ...minimal(),
      tracks: ["a", "b", "c"].map((name) => ({
        id: name,
        kind: "visual",
        clips: id === name ? [clip("c", 0, 1)] : [],
      })),
    });
    expect(agentConflict(placed("a"), placed("b"), placed("c"))?.message).toContain('"b"');
  });
  it("reports the order now, including when a reordered list has no item at #order", () => {
    const list = (...ids: string[]) => ({ ...minimal(), assets: ids.map((id) => ({ id })) });
    expect(agentConflict(list("a", "b"), list("b", "a"), list("a", "b"))?.message).toContain(
      '["b","a"]',
    );
  });
  it("cannot assume a clip was unchanged when the first document had no track list", () => {
    expect(agentConflict({ ...size(40), tracks: null }, size(40), size(52))).toMatchObject({
      field: "tracks",
    });
  });
  it("merges independent preferences even when neither existed", () => {
    expect(
      agentConflict(
        size(63),
        { ...size(63), prefs: { one: 1 } },
        { ...size(63), prefs: { one: 1, two: 2 } },
      ),
    ).toBeNull();
  });
  it("checks units before conflicting on a rate change", () => {
    const ctx = createOperationContext(registry);
    const color = (fill: string, fps: number) => scene({ props: { fill } }, fps);
    expect(agentConflict(color("red", 30), color("red", 60), color("blue", 60), ctx)).toBeNull();
    const keyed = (n: number, fps: number) =>
      scene({ props: { size: { keyframes: [{ id: "k", frame: n, value: 1 }] } } }, fps);
    expect(agentConflict(keyed(2, 30), keyed(2, 60), keyed(4, 60), ctx)).toMatchObject({
      field: "settings.fps",
    });
    expect(
      agentConflict(scene({}, 30), scene({}, 60), scene({ props: { unknown: 3 } }, 60), ctx),
    ).toMatchObject({ field: "settings.fps" });
  });
  it("does not add the first key at a stale frame, even to a static color", () => {
    const before = scene({ props: { fill: "#000000" } }, 30);
    const now = scene({ props: { fill: "#000000" } }, 60);
    const after = scene(
      { props: { fill: { keyframes: [{ id: "ka", frame: 10, value: "#000000" }] } } },
      60,
    );
    expect(agentConflict(before, now, after, createOperationContext(registry))).toMatchObject({
      field: "settings.fps",
    });
  });
  it("merges separate transform fields when the first one creates the transform", () => {
    const x = scene({ transform: { x: 4 } });
    const y = scene({ transform: { y: 8 } });
    expect(agentConflict(scene({}), x, scene({ transform: { x: 4, y: 8 } }))).toBeNull();
    expect(agentConflict(x, scene({}), y)).toBeNull();
    expect(agentConflict(x, scene({}), x)).toMatchObject({ field: 'clip "c".transform.x' });
    expect(agentConflict(scene({}), x, scene({ transform: { x: 8 } }))).toMatchObject({
      field: 'clip "c".transform.x',
    });
  });
  it("does not confuse adding two separate modifier ids with editing the same one", () => {
    const mod = (id: string) => ({ id, type: "Blur", props: {} });
    const first = scene({ modifiers: [mod("one")] });
    expect(
      agentConflict(scene({}), first, scene({ modifiers: [mod("one"), mod("two")] })),
    ).toBeNull();
  });
  it("refuses an ambiguous clip in the read even when the duplicate was just removed", () => {
    const read = scene({});
    read.tracks = [
      {
        id: "t",
        kind: "visual",
        clips: [
          clip("c", 0, 30, { props: { size: 5 } }),
          clip("c", 0, 30, { props: { size: 63 } }),
        ],
      },
    ];
    expect(agentConflict(read, size(63), size(90))).toMatchObject({ code: "conflict.userChanged" });
    expect(agentConflict(read, size(63), { ...size(63), prefs: { p: 1 } })).toBeNull();
  });
  it("reports a literal #order value rather than its parent's keys", () => {
    const named = (n: number) => ({ ...minimal(), prefs: { thing: { "#order": n } } });
    expect(agentConflict(named(1), named(2), named(3))?.message).toContain("now 2");
  });
  it("compares literal clip ids, including History's wildcard", () => {
    const both = (a: string, b: string) => ({
      ...minimal(),
      tracks: [
        {
          id: "t",
          kind: "visual",
          clips: [clip("#any", 0, 5, { name: a }), clip("c", 6, 5, { name: b })],
        },
      ],
    });
    expect(agentConflict(both("A", "B"), both("AA", "B"), both("AA", "BB"))).toBeNull();
  });
  it("does not mistake a large number of unrelated fields for a whole-document change", () => {
    const prefs = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [String(i), i]));
    expect(
      agentConflict({ ...size(63), prefs: {} }, { ...size(63), prefs }, { ...size(92), prefs }),
    ).toBeNull();
  });
});
