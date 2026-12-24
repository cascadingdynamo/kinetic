/**
 * What a find says it showed. The rule: two projects that give an agent the same answer differ in
 * nothing that was shown. A random project is read beside a copy with one change.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { everyValue, isRefusal, type Touched, touchedValues, withoutShown } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SeenProjects } from "../../src/main/mcp/seen.js";
import { readerOf, type Told } from "../../src/main/mcp/shown.js";
import { type FoundPage, findPage } from "../../src/main/mcp/tools/find.js";

type Obj = Record<string, unknown>;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-shown-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const context = {
  project: async () => dir,
  reads: (of: string) => new SeenProjects().of(of),
  renderer: async () => ({
    inspect: async () => ({ problems: [], components: {} }),
    renderFrame: () => Promise.reject(new Error("find draws nothing")),
    checkFrames: () => Promise.reject(new Error("find draws nothing")),
    strip: () => Promise.reject(new Error("find draws nothing")),
    componentTable: () => null,
  }),
};

/** Every page of one find; null for a project that can't be read. */
async function pagesOf(text: string, input: object): Promise<FoundPage[] | null> {
  writeFileSync(join(dir, "project.json"), text);
  const out: FoundPage[] = [];
  for (let cursor: string | undefined; ; ) {
    const r = await findPage(cursor === undefined ? input : { cursor }, context);
    if (isRefusal(r)) {
      if (r.code === "project.unreadable") return null;
      throw new Error(`${r.code}: ${r.message}`);
    }
    out.push(r);
    cursor = r.answer.more?.cursor;
    if (cursor === undefined) return out;
  }
}
/** A page as the agent gets it, without the ids made for this find. */
const said = ({ answer }: FoundPage) =>
  JSON.stringify({ ...answer, read_id: "", more: { ...answer.more, cursor: "" } });

/** Whether `shown` claims all of the value `t`, as the record of reads counts it. */
const claims = (shown: readonly Touched[], t: Touched) => withoutShown([t], shown).length === 0;

/** The changed values that were claimed though the agent could not have told them apart. */
function wronglyShown(a: FoundPage[], b: FoundPage[], was: Obj, now: Obj): Touched[] {
  // what the pages up to the first that differs claim: the agent has seen no more than that
  const same = a.findIndex((p, i) => b[i] === undefined || said(p) !== said(b[i] as FoundPage));
  const shown = a.slice(0, same === -1 ? a.length : same).flatMap((p) => p.shown);
  return touchedValues(was, now, Number.POSITIVE_INFINITY).filter((t) => claims(shown, t));
}

/** Numbers from 0 to 1, the same for one seed (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Names that mean something in an answer, in project.json or in JavaScript. */
const NAMES =
  "name id text size other props keys at_frame value easing asset component source rest enabled transform modifiers where track_id editable_props clips keyframes #order __proto__".split(
    " ",
  );

function maker(next: () => number) {
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(of: readonly T[]): T => of[int(of.length)] as T;
  const chance = (p: number) => next() < p;
  const text = () => {
    const r = next();
    const long = r < 0.06 ? 30_000 : r < 0.15 ? 260 : 3;
    return `${pick(["a", "b", "é", '"'])}${"x".repeat(int(long))}${int(50)}`;
  };
  const leaf = () => pick([text, () => int(90), () => chance(0.5), () => null])();
  const keyed = () => ({
    keyframes: Array.from({ length: 1 + int(3) }, (_, i) => ({
      id: `k${i}`,
      frame: i * 10,
      value: leaf(),
      ...(chance(0.4) ? { easing: pick(["linear", "easeOutQuad"]) } : {}),
      ...extra(0.15),
    })),
    ...extra(0.15),
  });
  const value = () =>
    pick([
      leaf,
      leaf,
      keyed,
      () => [int(9), text()],
      () => ({ [pick(NAMES)]: leaf() }),
      // like a value with keys, or like the form that tells them apart
      () => ({ keys: pick([[], [text()], [{ id: "k", at_frame: 0, value: 1 }]]), ...extra(0.3) }),
      () => ({ other: pick([leaf(), { other: leaf() }, { keys: [] }]) }),
    ])();
  const bag = (n: number): Obj => {
    const o: Obj = {};
    for (let i = int(n + 1); i > 0; i--) put(o, pick(NAMES), value());
    return o;
  };
  /** Members that Kinetic doesn't know; never over one that is there. */
  function extra(p: number): Obj {
    const o: Obj = {};
    if (chance(p)) put(o, pick(["note", "name", "at_frame", "keys", "other", "type2"]), leaf());
    return o;
  }
  const modifier = (id: string) => ({
    ...extra(0.3),
    id,
    type: pick(["Blur", "Shadow"]),
    ...(chance(0.3) ? { enabled: false } : {}),
    props: bag(2),
  });
  const clip = (id: string, visual: boolean) => ({
    ...(chance(0.2) ? { [pick(["asset", "component", "source", "where"])]: text() } : {}),
    ...(chance(0.5) ? { name: text() } : {}),
    ...(chance(0.2) ? { enabled: false } : {}),
    ...(chance(0.2) ? { offset: int(9) } : {}),
    id,
    from: int(60),
    duration: 1 + int(60),
    ...(visual
      ? {
          component: "Text",
          props: bag(4),
          ...(chance(0.4) ? { transform: { opacity: pick([leaf, keyed])() } } : {}),
          ...(chance(0.5)
            ? { modifiers: Array.from({ length: 1 + int(3) }, (_, i) => modifier(`m${i}`)) }
            : {}),
        }
      : { asset: pick(["s1", "gone"]), ...(chance(0.3) ? { props: bag(2) } : {}) }),
  });
  const project = (): Obj => ({
    ...extra(0.3),
    ...(chance(0.5) ? { prefs: bag(2) } : {}),
    schemaVersion: 3,
    settings: {
      ...extra(0.3),
      width: 1080,
      height: 1920,
      fps: 30,
      durationFrames: pick(["fit", 200]),
      background: "#101018",
    },
    ...(chance(0.5)
      ? {
          markers: Array.from({ length: int(3) }, (_, i) => ({
            ...extra(0.4),
            id: `mk${i}`,
            ...(chance(0.7) ? { name: text() } : {}),
            frame: int(60),
          })),
        }
      : {}),
    assets: [{ ...extra(0.4), id: "s1", type: "audio", path: `assets/${text()}.mp3` }],
    tracks: Array.from({ length: 1 + int(2) }, (_, t) => {
      const visual = chance(0.7);
      return {
        ...extra(0.2),
        id: `t${t}`,
        name: text(),
        kind: visual ? "visual" : "audio",
        ...(chance(0.2) ? { locked: true } : {}),
        clips: Array.from({ length: 1 + int(3) }, (_, c) => clip(`c${t}${c}`, visual)),
      };
    }),
  });
  /** One change somewhere in `doc`: a value, a member more, a member less, or an order. */
  function change(doc: Obj): void {
    const objects: (Obj | unknown[])[] = [];
    const left: unknown[] = [doc];
    while (left.length > 0) {
      const v = left.pop();
      if (typeof v !== "object" || v === null) continue;
      objects.push(v as Obj);
      left.push(...Object.values(v));
    }
    const at = pick(objects);
    if (Array.isArray(at)) {
      at.reverse();
      return;
    }
    const keys = Object.keys(at).filter((k) => k !== "id" && k !== "schemaVersion");
    if (keys.length === 0 || chance(0.25)) {
      const name = pick(NAMES);
      // an absent one means true
      if (!Object.hasOwn(at, name) && name !== "enabled") put(at, name, value());
      return;
    }
    const key = pick(keys);
    const was = Object.getOwnPropertyDescriptor(at, key)?.value;
    if (chance(0.2) && key !== "enabled") delete at[key];
    else if (typeof was === "boolean") put(at, key, !was);
    else if (typeof was === "number") put(at, key, was + 1);
    else if (typeof was === "string")
      put(at, key, chance(0.5) ? `${was}!` : `${was.slice(0, -1)}?`);
    else put(at, key, value());
  }
  return { project, change };
}
/** Sets an own member, also one called `__proto__`. */
function put(o: Obj, name: string, value: unknown) {
  Object.defineProperty(o, name, { value, enumerable: true, configurable: true, writable: true });
}

/** How many random projects. */
const RUNS = Number(process.env.KINETIC_SHOWN_RUNS ?? 50);

describe("what was shown", () => {
  it("is never a value that another answer wouldn't have told apart", async () => {
    let compared = 0;
    let alike = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const { project, change } = maker(random(seed));
      const was = project();
      const text = JSON.stringify(was);
      const now = JSON.parse(text) as Obj;
      change(now);
      for (const input of [
        { response_format: "detailed" },
        { response_format: "concise" },
        { kind: "project", response_format: "detailed" },
        // all of it, as nothing was seen
        { changed_by_others: true, read_id: "gone" },
      ]) {
        const a = await pagesOf(text, input);
        const b = await pagesOf(JSON.stringify(now), input);
        if (!a || !b) continue;
        compared++;
        if (a.length === b.length && a.every((p, i) => said(p) === said(b[i] as FoundPage)))
          alike++;
        const wrong = wronglyShown(a, b, JSON.parse(text), now);
        // an object's own order says nothing to an agent
        const values = wrong.filter((t) => "path" in t && t.path.at(-1) !== "#order");
        const orders = wrong.filter(
          (t) => "path" in t && /tracks|clips|modifiers/.test(t.path.at(-2) ?? ""),
        );
        expect([...values, ...orders], `seed ${seed}, ${JSON.stringify(input)}`).toEqual([]);
      }
    }
    // it compares something: most changes can be read, and some can't be told
    expect(compared).toBeGreaterThan(2 * RUNS);
    expect(alike).toBeGreaterThan(RUNS / 12);
  }, 600_000);

  it("is all there is once every page was read, so a refusal always has a way on", async () => {
    let read = 0;
    for (let seed = 1; seed <= 2 * RUNS; seed++) {
      const text = JSON.stringify(maker(random(seed)).project());
      const pages = await pagesOf(text, { changed_by_others: true, read_id: "gone" });
      if (!pages) continue;
      read++;
      const left = withoutShown(
        everyValue(JSON.parse(text)),
        pages.flatMap((p) => p.shown),
      );
      expect(left, `seed ${seed}`).toEqual([]);
    }
    expect(read).toBeGreaterThan(RUNS);
  }, 600_000);

  const clip = (o: Obj) => ({ id: "a", component: "Text", from: 0, duration: 9, props: {}, ...o });
  const doc = (c: Obj) =>
    JSON.stringify({
      schemaVersion: 3,
      settings: { width: 9, height: 9, fps: 30, durationFrames: "fit", background: "#101018" },
      assets: [],
      tracks: [{ id: "t", name: "T", kind: "visual", clips: [clip(c)] }],
    });
  const WHOLE = { clip: "a", path: [] };
  const key = (o: Obj) => ({ size: { keyframes: [{ id: "k", frame: 3, value: 4, ...o }] } });
  const big = (id: string) => ({ id, type: "Blur", props: { text: id.repeat(25_000) } });
  it.each([
    ["an asset on a clip that draws", { asset: "x" }, '"asset":"x"'],
    [
      "a modifier's own name",
      { modifiers: [{ id: "m", type: "Blur", name: "N", props: {} }] },
      '"N"',
    ],
    ["a key's own at_frame", { props: key({ at_frame: 77 }) }, "77"],
    ["an animated value's own keys", { props: { size: { ...key({}).size, keys: "K" } } }, '"K"'],
    ["an object's own keys", { props: { map: { keys: ["K"] } } }, '"map":{"other":{"keys":["K"]}}'],
    ["its own empty keys", { props: { map: { keys: [] } } }, '"map":{"other":{"keys":[]}}'],
    [
      "an object that looks like a moving prop",
      { props: { map: { keys: [{ id: "k", at_frame: 0, value: 1 }] } } },
      '"other":{"keys":[{"id":"k","at_frame":0',
    ],
    [
      "an object with only `other`",
      { props: { map: { other: { keys: [] } } } },
      '{"other":{"other":',
    ],
    ["its own member called clips", { clips: ["C"] }, '"clips":["C"]'],
    ["a prop called __proto__", { props: JSON.parse('{"__proto__":"P","size":1}') }, '"P"'],
    ["modifiers too big for one page", { modifiers: [big("m"), big("n")] }, '["m","n"]'],
  ])("is the whole clip, with %s in the answer", async (_, member, text) => {
    const all = (await pagesOf(doc(member), { kind: "clip", response_format: "detailed" })) ?? [];
    expect(all.map((p) => JSON.stringify(p.answer)).join("")).toContain(text);
    expect(all.map((p) => claims(p.shown, WHOLE))).toEqual(all.map((_, i) => i === all.length - 1));
  });

  it("is all a track has of its own only when detailed shows it", async () => {
    const text = JSON.stringify({
      ...JSON.parse(doc({})),
      tracks: [{ id: "t", name: "T", kind: "visual", mood: "M", clips: [clip({})] }],
    });
    const OWN_OF_T = { path: ["tracks", "t", "#own"] };
    for (const response_format of ["concise", "detailed"] as const) {
      const [page] = (await pagesOf(text, { kind: "track", response_format })) ?? [];
      const detailed = response_format === "detailed";
      expect(JSON.stringify(page?.answer).includes('"M"')).toBe(detailed);
      expect(page?.shown.some((t) => JSON.stringify(t) === JSON.stringify(OWN_OF_T))).toBe(
        detailed,
      );
    }
  });

  it("isn't the whole clip while the answer says that more of it follows", async () => {
    const all = await pagesOf(doc({ props: { text: "x".repeat(90_000) } }), {
      kind: "clip",
      response_format: "detailed",
    });
    expect(all?.length).toBeGreaterThan(2);
    for (const p of all ?? []) expect(claims(p.shown, WHOLE)).toBe(!p.answer.more?.rest_follows);
  });
});

describe("reading an answer back", () => {
  const raw = (id: string, o: Obj = {}) => ({
    id,
    name: id.toUpperCase(),
    component: "Text",
    from: 0,
    duration: 9,
    props: { size: 4 },
    modifiers: [
      { id: "m", type: "Blur", props: { blur: 2 } },
      { id: "n", type: "Blur", props: {} },
    ],
    ...o,
  });
  const track = (id: string, clips: Obj[]) => ({ id, name: id, kind: "visual", clips });
  const DOC = {
    settings: { width: 9, height: 9, fps: 30, durationFrames: "fit", background: "#101018" },
    assets: [],
    tracks: [track("t", [raw("a"), raw("b")]), track("u", [raw("twin"), raw("twin")])],
  };
  const PROJECT = {
    width: 9,
    height: 9,
    fps: 30,
    background: "#101018",
    length_frames: 9,
    length_follows_clips: true,
  };
  const m = { id: "m", name: "Blur", enabled: true, props: { blur: 2 } };
  const n = { id: "n", name: "Blur", enabled: true, props: {} };
  const item = (id: string, o: Obj = {}) => ({
    kind: "clip",
    id,
    name: id.toUpperCase(),
    track_id: "t",
    from_frame: 0,
    to_frame: 8,
    component: "Text",
    props: { size: 4 },
    modifiers: [m, n],
    ...o,
  });
  const read = (...pages: Partial<Told>[]) => {
    const reader = readerOf(DOC, true);
    return pages.map((p) =>
      reader({ project: PROJECT, items: [], ...p }).map((t) => JSON.stringify(t)),
    );
  };
  const of = (clip: string, ...path: string[]) => JSON.stringify({ clip, path });
  const at = (...path: string[]) => JSON.stringify({ path });

  it("counts what is there, once", () => {
    const [first, again] = read({ items: [item("a"), item("b")] }, { items: [item("a")] });
    for (const t of [
      of("a"),
      of("a", "#place"),
      of("a", "props", "size"),
      of("a", "modifiers", "m"),
    ])
      expect(first).toContain(t);
    expect(first).toContain(at("tracks", "t", "clips", "#order"));
    expect(first).toContain(at("settings", "durationFrames"));
    expect(again).toEqual([]);
  });

  it.each([
    ["a prop", { props: { size: 5 } }, ["props", "size"]],
    ["a modifier", { modifiers: [{ ...m, props: { blur: 3 } }, n] }, ["modifiers", "m"]],
    ["the track", { track_id: "u" }, ["#place"]],
    ["the length", { to_frame: 9 }, ["duration"]],
    ["the name", { name: "A…" }, ["name"]],
  ])("doesn't count %s that isn't as project.json has it", (what, o, path) => {
    const [shown] = read({ items: [item("a", o)] });
    expect(shown).not.toContain(of("a", ...path));
    // where a clip is belongs to its track
    if (what !== "the track") expect(shown).not.toContain(of("a"));
  });

  it("counts no setting, order or item that isn't told as it is", () => {
    const project = { ...PROJECT, background: "#1010…", length_follows_clips: false };
    const [shown] = read({
      project,
      items: [item("b"), item("a"), item("twin", { track_id: "u" })],
    });
    expect(shown).not.toContain(at("settings", "background"));
    expect(shown).not.toContain(at("settings", "durationFrames"));
    expect(shown).toContain(at("settings", "width"));
    expect(shown?.filter((t) => t.includes("#order") || t.includes("twin"))).toEqual([]);
  });

  it("counts what was removed, and a track's order, only as project.json has it", () => {
    const removed = (was: string, id: string) => ({ kind: "removed", id, name: id, was });
    const t = { kind: "track", id: "t", name: "t", type: "visual", clips: 2 };
    const [gone] = read({ items: [removed("clip", "z"), removed("track", "z")] });
    expect(gone).toEqual(expect.arrayContaining([of("z"), at("tracks", "z")]));
    const [there] = read({ items: [removed("clip", "a"), removed("track", "t")] });
    expect(there).not.toContain(of("a"));
    expect(there).not.toContain(at("tracks", "t"));
    const order = at("tracks", "t", "clips", "#order");
    expect(read({ items: [{ ...t, clip_order: ["a", "b"] }] })[0]).toContain(order);
    expect(read({ items: [{ ...t, clip_order: ["b", "a"] }] })[0]).not.toContain(order);
  });

  it("counts a clip only once all of it has come, the order of its modifiers too", () => {
    const [first, second, third] = read(
      {
        items: [item("a", { modifiers: [n], rest_follows: true })],
        more: { rest_follows: true },
      },
      { rest: [{ id: "a", path: ["modifiers", "m"], value: m }], more: { rest_follows: true } },
      { rest: [{ id: "a", path: ["modifiers", "#order"], value: ["m", "n"] }] },
    );
    expect(first).not.toContain(of("a"));
    expect(second).toContain(of("a", "modifiers", "m"));
    expect(second).not.toContain(of("a"));
    expect(third).toEqual([of("a")]);
    // it looks complete, but the answer says that it isn't
    const all = {
      items: [item("a", { rest_follows: true })],
      more: { rest_follows: true },
    } as const;
    const [early, end] = read(all, {
      rest: [{ id: "a", path: ["modifiers", "#order"], value: ["m", "n"] }],
    });
    expect(early).not.toContain(of("a"));
    expect(end).toEqual([of("a")]);
  });
});
