import { readFileSync } from "node:fs";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  migrate,
  newKeyframeId,
  renamedV1Key,
  V1_COLLIDING_KEYS,
  validateProject,
} from "../src/index.js";
import { clip, minimal, minimalV1, registry } from "./fixtures.js";

type Json = Record<string, unknown>;

/** Ids k_0, k_1, ... in call order. */
function counter(): () => string {
  let n = 0;
  return () => `k_${n++}`;
}

function v1WithKeyframes(): Json {
  const j = minimalV1();
  ((j.tracks as Json[])[0] as Json).clips = [
    clip("c1", 0, 30, {
      props: {
        size: {
          keyframes: [
            { frame: 0, value: 1 },
            { frame: 9, value: 2, easing: "easeInCubic" },
          ],
        },
        label: "not keyframed",
      },
      transform: { x: { keyframes: [{ frame: 0, value: 0 }] }, y: 5 },
    }),
  ];
  return j;
}

describe("migrate", () => {
  it("passes the current version through", () => {
    const j = { schemaVersion: 2, x: 1 };
    expect(CURRENT_SCHEMA_VERSION).toBe(2);
    expect(migrate(j)).toEqual({ json: j, fromVersion: 2, problems: [] });
  });

  it("upgrades v1 in memory: every keyframe gains an id, first, and the version becomes 2", () => {
    const before = v1WithKeyframes();
    const snapshot = structuredClone(before);
    const r = migrate(before, counter());
    if (!("json" in r)) throw new Error("expected json");
    expect(r.fromVersion).toBe(1);
    const c = ((((r.json as Json).tracks as Json[])[0] as Json).clips as Json[])[0] as Json;
    expect(c.props).toEqual({
      size: {
        keyframes: [
          { id: "k_0", frame: 0, value: 1 },
          { id: "k_1", frame: 9, value: 2, easing: "easeInCubic" },
        ],
      },
      label: "not keyframed",
    });
    expect(c.transform).toEqual({ x: { keyframes: [{ id: "k_2", frame: 0, value: 0 }] }, y: 5 });
    const size = (c.props as Json).size as { keyframes: Json[] };
    expect(Object.keys(size.keyframes[1] as Json)).toEqual(["id", "frame", "value", "easing"]);
    expect((r.json as Json).schemaVersion).toBe(2);
    expect(before).toEqual(snapshot); // the input is never changed
  });

  it("upgrades a v1 file into one that validates as v2", () => {
    const r = validateProject(v1WithKeyframes(), registry, BUILTIN_MODIFIERS);
    expect(r.problems).toEqual([]);
    expect(r.project?.schemaVersion).toBe(2);
    expect(validateProject(minimalV1(), registry, BUILTIN_MODIFIERS).project).toEqual(
      validateProject(minimal(), registry, BUILTIN_MODIFIERS).project,
    );
  });

  it("loads the v1 example (still v1 on disk) through the in-memory upgrade", () => {
    const file = new URL("../../../examples/hello-short/project.json", import.meta.url);
    const json: unknown = JSON.parse(readFileSync(file, "utf8"));
    expect((json as Json).schemaVersion).toBe(1);
    const r = validateProject(json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    expect(r.project?.schemaVersion).toBe(2);
    // The example's own components are built by the app; here only they may be unknown.
    const others = r.problems.filter((x) => x.code !== "unknown-component");
    expect(others).toEqual([]);
    const ids = JSON.stringify(r.project).match(/"id":"k_[0-9a-z]{8}"/g) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never hands out the same id twice in one upgrade", () => {
    const ids = ["k_a", "k_a", "k_b", "k_a", "k_c"];
    const r = migrate(v1WithKeyframes(), () => ids.shift() as string);
    if (!("json" in r)) throw new Error("expected json");
    expect(JSON.stringify(r.json).match(/k_[a-z]/g)).toEqual(["k_a", "k_b", "k_c"]);
  });

  it("leaves odd shapes for validation to report", () => {
    const j = minimalV1();
    j.tracks = [
      5,
      { clips: "x" },
      { clips: [null, { props: 3, transform: { x: { keyframes: [1] } } }] },
    ];
    const r = migrate(j, counter());
    if (!("json" in r)) throw new Error("expected json");
    expect((r.json as Json).tracks).toEqual(j.tracks);
  });

  it("makes keyframe ids of k_ and 8 base-36 characters", () => {
    const ids = new Set(Array.from({ length: 200 }, newKeyframeId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^k_[0-9a-z]{8}$/);
  });

  it("refuses a newer version as newer-version", () => {
    const r = migrate({ schemaVersion: 3 });
    expect("problem" in r && r.problem).toMatchObject({
      code: "newer-version",
      severity: "error",
      path: ["schemaVersion"],
    });
  });

  it("refuses a version below 1 as unsupported-version", () => {
    for (const v of [0, -1]) {
      const r = migrate({ schemaVersion: v });
      expect("problem" in r && r.problem.code).toBe("unsupported-version");
    }
  });

  it("rejects missing or non-object input as schema", () => {
    for (const bad of [null, [], { a: 1 }, { schemaVersion: "1" }]) {
      const r = migrate(bad);
      expect("problem" in r && r.problem.code).toBe("schema");
    }
  });
});

describe("v1 keys that v2 gives a meaning", () => {
  it("lists them by level", () => {
    expect(V1_COLLIDING_KEYS).toEqual({
      project: ["checks"],
      track: ["locked", "hidden", "muted"],
      clip: ["name", "label", "enabled", "group", "modifiers"],
    });
  });

  it("names the new key v1_<key>, then v1_<key>_2, _3, ... when taken", () => {
    expect(renamedV1Key("label", new Set())).toBe("v1_label");
    expect(renamedV1Key("label", new Set(["v1_label"]))).toBe("v1_label_2");
    expect(renamedV1Key("label", new Set(["v1_label", "v1_label_2"]))).toBe("v1_label_3");
  });

  // Values that would mean something (or fail) under v2.
  const odd: Record<string, unknown> = {
    checks: "all good",
    locked: true,
    hidden: true,
    muted: true,
    name: 7,
    label: "important",
    enabled: false,
    group: "g1",
    modifiers: "none",
  };

  const cases: [string, string, (j: Json) => Json, (string | number)[]][] = [
    ["project", "checks", (j) => j, []],
    ...V1_COLLIDING_KEYS.track.map(
      (k): [string, string, (j: Json) => Json, (string | number)[]] => [
        "track",
        k,
        (j) => (j.tracks as Json[])[0] as Json,
        ["tracks", 0],
      ],
    ),
    ...V1_COLLIDING_KEYS.clip.map((k): [string, string, (j: Json) => Json, (string | number)[]] => [
      "clip",
      k,
      (j) => (((j.tracks as Json[])[0] as Json).clips as Json[])[0] as Json,
      ["tracks", 0, "clips", 0],
    ]),
  ];

  for (const [level, key, at, path] of cases) {
    it(`moves a v1 ${level} key "${key}" aside, keeps its value and warns`, () => {
      const j = minimalV1();
      const holder = at(j);
      const before = Object.keys(holder);
      holder[key] = odd[key];
      holder.after = 1;
      const r = validateProject(j, registry, BUILTIN_MODIFIERS);
      expect(r.project).not.toBeNull();
      expect(r.problems.filter((x) => x.severity === "error")).toEqual([]);
      const got = at(r.project as unknown as Json);
      expect(got[key]).toBeUndefined(); // no v2 meaning: stays enabled, visible, ungrouped...
      expect(got[`v1_${key}`]).toEqual(odd[key]);
      expect(Object.keys(got)).toEqual([...before, `v1_${key}`, "after"]); // same place
      expect(r.problems).toEqual([
        expect.objectContaining({
          code: "renamed-v1-key",
          severity: "warning",
          path: [...path, key],
        }),
      ]);
      const w = r.problems[0]?.message ?? "";
      expect(w).toContain(`"${key}"`);
      expect(w).toContain(`"v1_${key}"`);
      expect(holder[key]).toEqual(odd[key]); // the input is not changed
    });
  }

  it("skips a v1_ name that is taken", () => {
    const j = minimalV1();
    const c = (((j.tracks as Json[])[0] as Json).clips as Json[])[0] as Json;
    Object.assign(c, { v1_enabled: "mine", enabled: false, v1_enabled_2: 0 });
    const r = migrate(j);
    if (!("json" in r)) throw new Error("expected json");
    const got = (((r.json as Json).tracks as Json[])[0] as Json).clips as Json[];
    expect(got[0]).toMatchObject({ v1_enabled: "mine", v1_enabled_2: 0, v1_enabled_3: false });
    expect(got[0]?.enabled).toBeUndefined();
    expect(r.problems.map((x) => x.message.includes("v1_enabled_3"))).toEqual([true]);
  });

  it("keeps an own __proto__ key while renaming", () => {
    const text = JSON.stringify(minimalV1()).replace(/^\{/, '{"__proto__":{"a":1},"checks":1,');
    const r = migrate(JSON.parse(text));
    if (!("json" in r)) throw new Error("expected json");
    expect(Object.keys(r.json as Json).slice(0, 2)).toEqual(["__proto__", "v1_checks"]);
  });

  it("never renames in a v2 file", () => {
    const j = { ...minimal(), checks: { muted: [] } };
    expect(migrate(j)).toEqual({ json: j, fromVersion: 2, problems: [] });
  });
});
