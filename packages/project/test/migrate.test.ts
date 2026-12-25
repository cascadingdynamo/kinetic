import { readdirSync, readFileSync } from "node:fs";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ComponentRegistry,
  defineComponent,
  type PropDef,
  p,
  projectLength,
  type ResolvableProject,
  resolveFrame,
} from "@kinetic/engine";
import { describe, expect, it, vi } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  migrate,
  migrateText,
  newKeyframeId,
  type Problem,
  renamedV1Key,
  V1_COLLIDING_KEYS,
  V2_COLLIDING_KEYS,
  validateProject,
} from "../src/index.js";
import { clip, minimal, minimalV1, registry } from "./fixtures.js";

type Json = Record<string, unknown>;

/**
 * A v1 document as a v1 engine drew it: the keys v2 gives a meaning (`V1_COLLIDING_KEYS`) meant
 * nothing then, so they are left out. Today's engine reads some of them (a clip's `enabled`, a
 * track's `hidden`), so resolving the raw v1 JSON would not show the v1 picture.
 */
function asV1EngineSaw(doc: unknown): unknown {
  const drop = (o: unknown, keys: readonly string[]) => {
    if (typeof o !== "object" || o === null || Array.isArray(o)) return o;
    return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  };
  const d = drop(structuredClone(doc), V1_COLLIDING_KEYS.project) as Json;
  if (Array.isArray(d.tracks))
    d.tracks = d.tracks.map((t) => {
      const track = drop(t, V1_COLLIDING_KEYS.track) as Json;
      if (Array.isArray(track.clips))
        track.clips = track.clips.map((c) => drop(c, V1_COLLIDING_KEYS.clip));
      return track;
    });
  return d;
}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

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
    const j = { schemaVersion: 3, x: 1 };
    expect(CURRENT_SCHEMA_VERSION).toBe(3);
    expect(migrate(j)).toEqual({ json: j, fromVersion: 3, problems: [] });
  });

  it("upgrades v1 in memory: every keyframe gains an id, first, and the version becomes current", () => {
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
    expect((r.json as Json).schemaVersion).toBe(3);
    expect(before).toEqual(snapshot); // the input is never changed
  });

  it("upgrades a v1 file into one that validates as current", () => {
    const r = validateProject(v1WithKeyframes(), registry, BUILTIN_MODIFIERS);
    expect(r.problems).toEqual([]);
    expect(r.project?.schemaVersion).toBe(3);
    expect(validateProject(minimalV1(), registry, BUILTIN_MODIFIERS).project).toEqual(
      validateProject(minimal(), registry, BUILTIN_MODIFIERS).project,
    );
  });

  it("loads the v1 example (still v1 on disk) through the in-memory upgrade", () => {
    const file = new URL("../../../examples/hello-short/project.json", import.meta.url);
    const json: unknown = JSON.parse(readFileSync(file, "utf8"));
    expect((json as Json).schemaVersion).toBe(1);
    const r = validateProject(json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    expect(r.project?.schemaVersion).toBe(3);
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
    const r = migrate({ schemaVersion: 4 });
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
      audioClip: ["name", "label", "enabled", "group", "modifiers"],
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

  it("never renames in a v2 or v3 file", () => {
    const j = { ...minimal(), checks: { muted: [] } };
    expect(migrate(j)).toEqual({ json: j, fromVersion: 3, problems: [] });
    const v2 = { ...j, schemaVersion: 2 };
    expect(migrate(v2)).toEqual({ json: j, fromVersion: 2, problems: [] });
  });
});

describe("migrateText: v1 to current as minimal text edits", () => {
  const dir = new URL("./fixtures/v1/", import.meta.url);
  const goldenDir = new URL("./fixtures/v1-migrated/", import.meta.url);
  const fixtures = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const read = (name: string): string => readFileSync(new URL(name, dir), "utf8");
  const parse = (text: string): unknown => JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);

  function migrated(text: string): { text: string; fromVersion: number; problems: Problem[] } {
    const r = migrateText(text, counter());
    if ("problem" in r) throw new Error(`unexpected problem: ${r.problem.message}`);
    return r;
  }

  /** The original text back: the inserted ids, the version digit and the renames undone. */
  function undo(text: string, problems: Problem[]): string {
    let s = text.replace(/"id"[ \t]*:[ \t]*"k_\d+",[ \t\r\n]*/g, "");
    s = s.replace(/("schemaVersion"[ \t]*:[ \t]*)3/, "$11");
    for (const pr of problems) {
      const to = /to "([^"]+)"/.exec(pr.message)?.[1];
      const from = pr.path.at(-1);
      if (to === undefined || typeof from !== "string") throw new Error("odd rename warning");
      s = s.replaceAll(`"${to}"`, JSON.stringify(from));
    }
    return s;
  }

  /** Components for the example's clips (built by the app): one prop kind per value seen. */
  function stubRegistry(json: unknown): ComponentRegistry {
    const reg = new Map(registry);
    for (const t of (json as { tracks: Json[] }).tracks) {
      if (t.kind !== "visual") continue;
      for (const c of t.clips as Json[]) {
        if (reg.has(c.component as string)) continue;
        const props: Record<string, PropDef> = {};
        for (const [k, raw] of Object.entries(c.props as Json)) {
          const v = isObj(raw) && Array.isArray(raw.keyframes) ? raw.keyframes[0]?.value : raw;
          if (typeof v === "number") props[k] = p.number();
          else if (typeof v === "string")
            props[k] = /^#[0-9a-f]{6}$/i.test(v) ? p.color() : p.text();
        }
        reg.set(
          c.component as string,
          defineComponent({ name: c.component as string, props, draw: () => {} }),
        );
      }
    }
    return reg;
  }

  it("has the fixtures the plan names", () => {
    expect(fixtures).toEqual([
      "bom.json",
      "crlf.json",
      "hello-short.json",
      "keyframes-everywhere.json",
      "one-line.json",
      "tabs.json",
      "unknown-keys.json",
    ]);
    // the styles survive checkout (.gitattributes keeps these files byte for byte)
    expect(read("crlf.json")).toMatch(/^\{\r\n {4}"/);
    expect(read("crlf.json").replaceAll("\r\n", "")).not.toContain("\n");
    expect(read("bom.json").startsWith('\uFEFF{\n  "')).toBe(true);
    expect(read("tabs.json")).toMatch(/^\{\n\t"/);
    expect(read("one-line.json")).not.toMatch(/\s/);
  });

  it("keeps hello-short frozen as the example was when v2 arrived", () => {
    expect(parse(read("hello-short.json"))).toMatchObject({ schemaVersion: 1 });
  });

  for (const name of fixtures) {
    describe(name, () => {
      it("parses to exactly what migrate() gives with the same ids, key order included", () => {
        const text = read(name);
        const r = migrated(text);
        const mem = migrate(parse(text), counter());
        if (!("json" in mem)) throw new Error("expected json");
        expect(r.fromVersion).toBe(1);
        expect(JSON.stringify(parse(r.text))).toBe(JSON.stringify(mem.json));
        expect(r.problems).toEqual(mem.problems);
      });

      it("validates as current with no errors, and needs no further upgrade", () => {
        const r = migrated(read(name));
        const json = parse(r.text);
        expect((json as Json).schemaVersion).toBe(3);
        expect(migrate(json)).toEqual({ json, fromVersion: 3, problems: [] });
        const v = validateProject(json, stubRegistry(json), BUILTIN_MODIFIERS);
        expect(v.problems.filter((x) => x.severity === "error")).toEqual([]);
        expect(v.project).not.toBeNull();
      });

      it("changes no byte outside the inserted ids, the version and the renamed keys", () => {
        const text = read(name);
        const r = migrated(text);
        expect(r.text).not.toBe(text);
        expect(undo(r.text, r.problems)).toBe(text);
      });

      it("draws the same frames before and after", () => {
        const text = read(name);
        const before = asV1EngineSaw(parse(text)) as ResolvableProject;
        const after = parse(migrated(text).text) as ResolvableProject;
        const reg = stubRegistry(before);
        const last = projectLength(before) - 1;
        for (const f of [0, Math.floor(last / 2), last]) {
          expect(resolveFrame(after, reg, f)).toEqual(resolveFrame(before, reg, f));
        }
      });

      it("writes the same text every time with the same ids (golden file)", () => {
        const text = read(name);
        const out = migrated(text).text;
        expect(migrated(text).text).toBe(out);
        expect(out).toBe(readFileSync(new URL(name, goldenDir), "utf8"));
      });
    });
  }

  it("gives a current file back unchanged", () => {
    const text = `${JSON.stringify(minimal(), null, 2)}\n`;
    expect(migrateText(text)).toEqual({ text, fromVersion: 3, problems: [] });
  });

  it("refuses a newer version, a bad version, broken JSON and a non-object", () => {
    const code = (text: string) => {
      const r = migrateText(text);
      return "problem" in r ? r.problem.code : undefined;
    };
    expect(code('{ "schemaVersion": 4 }')).toBe("newer-version");
    expect(code('{ "schemaVersion": 0 }')).toBe("unsupported-version");
    expect(code('{ "schemaVersion": 1')).toBe("json-syntax");
    expect(code("[1]")).toBe("schema");
  });

  it("inserts the id first in each keyframe's own style", () => {
    const kf = (body: string) =>
      `{"schemaVersion":1,"tracks":[{"clips":[{"props":{"a":{"keyframes":[${body}]}}}]}]}`;
    const one = (body: string) => {
      const r = migrateText(kf(body), counter());
      if ("problem" in r) throw new Error(r.problem.message);
      return r.text.slice(r.text.indexOf("[", r.text.indexOf("keyframes")));
    };
    expect(one('{"frame":0,"value":1}')).toBe('[{"id":"k_0","frame":0,"value":1}]}}}]}]}');
    expect(one('{ "frame" : 0 , "value" : 1 }')).toBe(
      '[{ "id" : "k_0", "frame" : 0 , "value" : 1 }]}}}]}]}',
    );
    expect(one('{\n  "frame": 0,\n  "value": 1\n}')).toBe(
      '[{\n  "id": "k_0",\n  "frame": 0,\n  "value": 1\n}]}}}]}]}',
    );
    expect(one('{\r\n\t"frame": 0\r\n}')).toBe('[{\r\n\t"id": "k_0",\r\n\t"frame": 0\r\n}]}}}]}]}');
    expect(one("{}")).toBe('[{"id":"k_0"}]}}}]}]}');
  });

  it("takes a one-member keyframe's spacing from the keyframe, not the file", () => {
    // a pretty file (": " and line breaks) holding compact and odd keyframes
    const pretty = (body: string) =>
      JSON.stringify(
        { schemaVersion: 1, tracks: [{ clips: [{ props: { a: { keyframes: ["@"] } } }] }] },
        null,
        2,
      ).replace('"@"', body);
    const one = (body: string, want: string) => {
      const r = migrateText(pretty(body), counter());
      if ("problem" in r) throw new Error(r.problem.message);
      expect(r.text).toBe(pretty(want).replace('"schemaVersion": 1', '"schemaVersion": 3'));
    };
    one('{"frame":0}', '{"id":"k_0","frame":0}');
    one('{ "frame": 0 }', '{ "id": "k_0", "frame": 0 }');
    // a blank line after "{" stays once, before the id
    one(
      '{\n\n            "frame": 0\n          }',
      '{\n\n            "id": "k_0",\n            "frame": 0\n          }',
    );
    one('{\r\n\r\n\t"frame": 0\r\n}', '{\r\n\r\n\t"id": "k_0",\r\n\t"frame": 0\r\n}');
  });

  it("never shifts, unshifts or splices an array (each is linear: a loop of them is quadratic)", () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      tracks: [
        {
          clips: [
            {
              props: { a: { keyframes: Array.from({ length: 3000 }, (_, i) => ({ frame: i })) } },
            },
          ],
        },
      ],
    });
    const spies = (["shift", "unshift", "splice"] as const).map((m) =>
      vi.spyOn(Array.prototype, m),
    );
    try {
      const r = migrateText(text, counter());
      expect("text" in r).toBe(true);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("leaves odd shapes as migrate() does", () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      tracks: [
        5,
        { clips: "x" },
        {
          clips: [
            null,
            { props: 3, transform: { x: { keyframes: [1, null, []] }, y: { keyframes: 2 } } },
          ],
        },
      ],
    });
    const r = migrateText(text, counter());
    if ("problem" in r) throw new Error(r.problem.message);
    expect(r.text).toBe(text.replace('"schemaVersion":1', '"schemaVersion":3'));
  });

  it("keeps a keyframe's own id where it is, and gives it no new one (in memory too)", () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      tracks: [
        { clips: [{ props: { a: { keyframes: [{ frame: 0, id: "mine" }, { frame: 1 }] } } }] },
      ],
    });
    const r = migrateText(text, counter());
    if ("problem" in r) throw new Error(r.problem.message);
    expect(r.text).toContain('[{"frame":0,"id":"mine"},{"id":"k_0","frame":1}]');
    const mem = migrate(JSON.parse(text), counter());
    if (!("json" in mem)) throw new Error("expected json");
    expect(JSON.stringify(mem.json)).toBe(r.text.replace('"schemaVersion":1', '"schemaVersion":2'));
  });

  it("never hands out the same id twice, like migrate()", () => {
    const text = read("crlf.json");
    const ids = () => {
      const seq = ["k_a", "k_a", "k_b", "k_a", "k_c", "k_d", "k_e", "k_f"];
      return () => seq.shift() as string;
    };
    const r = migrateText(text, ids());
    if ("problem" in r) throw new Error(r.problem.message);
    expect(r.text.match(/"k_[a-z]"/g)).toEqual(['"k_a"', '"k_b"', '"k_c"', '"k_d"', '"k_e"']);
  });

  it("uses random keyframe ids by default", () => {
    const r = migrateText(read("one-line.json"));
    if ("problem" in r) throw new Error(r.problem.message);
    expect(r.text.match(/"id":"k_[0-9a-z]{8}"/g)).toHaveLength(4);
  });
});

describe("v2 to v3: clip content time (ADR 0014)", () => {
  const sample = new URL("./fixtures/v2/sample.json", import.meta.url);
  const golden = new URL("./fixtures/v2-migrated/sample.json", import.meta.url);
  const text = (): string => readFileSync(sample, "utf8");
  const clipOf = (doc: unknown, ti: number, ci: number): Json =>
    ((((doc as Json).tracks as Json[])[ti] as Json).clips as Json[])[ci] as Json;

  it("lists the keys v3 gives a meaning", () => {
    expect(V2_COLLIDING_KEYS).toEqual({
      project: ["markers"],
      track: [],
      clip: ["offset", "contentLength", "seed"],
      audioClip: ["offset"],
    });
  });

  it("an audio clip's seed and contentLength mean nothing in v3: kept as they are, no warning", () => {
    const v2 = {
      ...minimal(),
      schemaVersion: 2,
      assets: [{ id: "snd", type: "audio", path: "a.wav" }],
      tracks: [
        {
          id: "a1",
          name: "Sound",
          kind: "audio",
          clips: [
            {
              id: "s1",
              asset: "snd",
              from: 0,
              duration: 30,
              seed: "x",
              contentLength: 5,
              offset: 2,
            },
          ],
        },
      ],
    };
    const r = migrate(v2);
    if (!("json" in r)) throw new Error("expected json");
    expect(clipOf(r.json, 0, 0)).toEqual({
      id: "s1",
      asset: "snd",
      from: 0,
      duration: 30,
      seed: "x",
      contentLength: 5,
      v2_offset: 2,
    });
    expect(r.problems.map((x) => x.path.join("."))).toEqual(["tracks.0.clips.0.offset"]);
    // the text upgrade does the same
    const m = migrateText(`${JSON.stringify(v2, null, 2)}\n`);
    if ("problem" in m) throw new Error(m.problem.message);
    expect(JSON.parse(m.text)).toEqual(r.json);
    expect(m.problems).toEqual(r.problems);
  });

  it("changes only the version of a v2 file without those keys: old files gain nothing", () => {
    const v2 = { ...minimal(), schemaVersion: 2 };
    const r = migrate(v2);
    expect(r).toEqual({ json: { ...v2, schemaVersion: 3 }, fromVersion: 2, problems: [] });
    const t = `${JSON.stringify(v2, null, 2)}\n`;
    const m = migrateText(t);
    if ("problem" in m) throw new Error(m.problem.message);
    expect(m.text).toBe(t.replace('"schemaVersion": 2', '"schemaVersion": 3'));
  });

  it("moves a v2 clip's leftover offset, contentLength and seed aside, in place, and warns", () => {
    const r = migrate(JSON.parse(text()));
    if (!("json" in r)) throw new Error("expected json");
    expect(Object.keys(clipOf(r.json, 0, 0))).toEqual([
      "id",
      "component",
      "from",
      "duration",
      "v2_offset",
      "v2_seed",
      "after",
      "props",
    ]);
    expect(clipOf(r.json, 0, 1)).toMatchObject({ v2_contentLength: "mine", v2_contentLength_2: 3 });
    expect(clipOf(r.json, 1, 0)).toMatchObject({ v2_offset: -4 });
    expect(r.problems.map((x) => [x.code, x.severity, x.clipId, x.path.join(".")])).toEqual([
      ["renamed-v2-key", "warning", "title", "tracks.0.clips.0.offset"],
      ["renamed-v2-key", "warning", "title", "tracks.0.clips.0.seed"],
      ["renamed-v2-key", "warning", "box", "tracks.0.clips.1.contentLength"],
      ["renamed-v2-key", "warning", "s1", "tracks.1.clips.0.offset"],
    ]);
    expect(r.problems[0]?.message).toBe(
      'Renamed "offset" to "v2_offset" when upgrading to format 3, which uses "offset" for something else',
    );
  });

  it("writes the upgrade of an old sample file as minimal text edits (golden file)", () => {
    const r = migrateText(text());
    if ("problem" in r) throw new Error(r.problem.message);
    expect(r.fromVersion).toBe(2);
    expect(r.text).toBe(readFileSync(golden, "utf8"));
    const mem = migrate(JSON.parse(text()));
    if (!("json" in mem)) throw new Error("expected json");
    expect(JSON.parse(r.text)).toEqual(mem.json);
    expect(r.problems).toEqual(mem.problems);
  });

  /**
   * A v2 file the shipped app wrote (review M3): Kinetic v0.19.2's own code, not a hand-made
   * one. Made with that release's packages (`git archive v0.19.2 packages examples/hello-short`,
   * run with tsx): its `migrateText` upgraded the shipped example (format 1) on its first change,
   * a `setProjectPref` of an extension's project setting, written by its `applyOperationToText`,
   * as the app's first edit of an old project wrote it. (v0.8.0 read format 1 only, so it can't
   * have written one; v0.19.2 is the last release on format 2.)
   */
  it("a v2 file the shipped app wrote gains only the version", () => {
    const shipped = readFileSync(
      new URL("./fixtures/v2/hello-short-v0.19.2.json", import.meta.url),
      "utf8",
    );
    const m = migrateText(shipped);
    if ("problem" in m) throw new Error(m.problem.message);
    expect([m.fromVersion, m.problems]).toEqual([2, []]);
    expect(m.text).toBe(shipped.replace('"schemaVersion": 2', '"schemaVersion": 3'));
    const mem = migrate(JSON.parse(shipped));
    if (!("json" in mem)) throw new Error("expected json");
    expect(JSON.parse(m.text)).toEqual(mem.json);
  });

  it("the upgraded sample validates with no errors and draws what format 2 drew", () => {
    const before = JSON.parse(text()) as Json;
    const r = validateProject(before, registry, BUILTIN_MODIFIERS);
    expect(r.problems.filter((x) => x.severity === "error")).toEqual([]);
    expect(r.project?.schemaVersion).toBe(3);
    // format 2 drew a clip from its start: its own leftover members meant nothing
    const asV2Saw = structuredClone(before);
    for (const t of asV2Saw.tracks as Json[])
      for (const c of t.clips as Json[]) for (const k of V2_COLLIDING_KEYS.clip) delete c[k];
    for (const f of [0, 30, 59, 60, 119]) {
      expect(resolveFrame(r.project as never, registry, f)).toEqual(
        resolveFrame(asV2Saw as never, registry, f),
      );
    }
  });

  it("a v1 file goes through both steps: a v1 clip's offset is moved aside as v2_offset", () => {
    const v1 = minimalV1();
    Object.assign(clipOf(v1, 0, 0), { offset: 5, enabled: false });
    const r = migrate(v1);
    if (!("json" in r)) throw new Error("expected json");
    expect(clipOf(r.json, 0, 0)).toMatchObject({ v2_offset: 5, v1_enabled: false });
    expect(r.problems.map((x) => x.code)).toEqual(["renamed-v1-key", "renamed-v2-key"]);
    const t = migrateText(JSON.stringify(v1));
    if ("problem" in t) throw new Error(t.problem.message);
    expect(JSON.parse(t.text)).toEqual(r.json);
  });
});

describe("migrateText keeps a hand-written -0 (#264 review)", () => {
  it("an upgrade from format 1 or 2 writes -0 as the file held it, and checks it exactly", () => {
    for (const schemaVersion of [1, 2]) {
      const text = `{"schemaVersion": ${schemaVersion}, "tracks": [{"id": "t", "clips": [{"id": "c", "props": {"x": -0, "a": {"keyframes": [{"frame": 0, "value": -0}]}}}]}]}`;
      const r = migrateText(text, counter());
      if ("problem" in r) throw new Error(r.problem.message);
      expect(r.text.match(/-0\b/g)).toHaveLength(2);
      const clipOf = (t: string) => JSON.parse(t).tracks[0].clips[0];
      expect(Object.is(clipOf(r.text).props.x, -0)).toBe(true);
      expect(Object.is(clipOf(r.text).props.a.keyframes[0].value, -0)).toBe(true);
    }
  });
});
