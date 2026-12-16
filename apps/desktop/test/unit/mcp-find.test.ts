/** `find`: what an agent sees of a project, page by page, and what each page showed in full. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { isRefusal, type Refusal, type Touched } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { manyClips, writeManyClips } from "../../../../evals/mcp/many-clips.js";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { type FoundPage, find, findPage } from "../../src/main/mcp/tools/find.js";
import { revisionOf } from "../../src/main/revisions.js";
import { describeComponents } from "../../src/worker/describe-components.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-find-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const COMPONENTS = {
  ...describeComponents(BUILTIN_COMPONENTS),
  Badge: {
    source: "project" as const,
    file: "components/Badge.ts",
    props: { size: { kind: "number", default: 10, animatable: true, unit: "pixels" } },
  },
};
const renderer = vi.fn(async () => ({
  inspect: async () => ({ problems: [], components: COMPONENTS }),
  renderFrame: () => Promise.reject(new Error("find draws nothing")),
  componentTable: () => null,
}));
beforeEach(() => renderer.mockClear());

const write = (doc: unknown) => writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
const ask = (input: object = {}) => findPage(input, { project: async () => dir, renderer });
async function page(input: object = {}): Promise<FoundPage> {
  const r = await ask(input);
  if (isRefusal(r)) throw new Error(`${r.code}: ${r.message}`);
  return r;
}
async function refused(input: object): Promise<Refusal & { fix?: string }> {
  const r = await ask(input);
  if (!isRefusal(r)) throw new Error("it answered");
  return r;
}
/** Every page of one find, following its cursors. */
async function pages(input: object = {}): Promise<FoundPage[]> {
  const out = [await page(input)];
  for (let more = out[0]?.answer.more; more; more = out.at(-1)?.answer.more)
    out.push(await page({ cursor: more.cursor }));
  return out;
}
const items = (all: FoundPage[]) => all.flatMap((p) => p.answer.items);
const names = (p: FoundPage) => p.answer.items.map((i) => i.id);
const sizeOf = (p: FoundPage) => JSON.stringify(p.answer).length;
const shows = (shown: readonly Touched[], t: Touched) =>
  shown.some((s) => JSON.stringify(s) === JSON.stringify(t));

const SETTINGS = { width: 1080, height: 1920, fps: 30, durationFrames: 300, background: "#101018" };
const clip = (id: string, from: number, o: object = {}) => ({
  id,
  component: "Text",
  from,
  duration: 90,
  props: {},
  ...o,
});
const visual = (id: string, name: string, clips: object[], o: object = {}) => ({
  id,
  name,
  kind: "visual",
  clips,
  ...o,
});
const doc = (tracks: object[], o: object = {}) => ({
  schemaVersion: 3,
  settings: SETTINGS,
  assets: [],
  tracks,
  ...o,
});

describe("the overview", () => {
  it("gives the video, the counts, the tracks and the first clips", async () => {
    write(
      doc(
        [
          visual("t1", "Words", [clip("title", 60, { name: "Title", enabled: false })], {
            locked: true,
          }),
        ],
        { assets: [{ id: "inter", type: "font", path: "assets/Inter.ttf" }] },
      ),
    );
    const { answer } = await page();
    expect(answer.project).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      background: "#101018",
      length_frames: 300,
      length_follows_clips: false,
      seconds: 10,
    });
    expect(answer.counts).toEqual({ tracks: 1, clips: 1, assets: 1, components: 6 });
    expect(answer.items.slice(0, 3)).toEqual([
      { kind: "track", id: "t1", name: "Words", type: "visual", clips: 1, locked: true },
      {
        kind: "clip",
        id: "title",
        name: "Title",
        where: "Title, 0:02–0:05, Words track",
        track_id: "t1",
        track_name: "Words",
        from_frame: 60,
        to_frame: 149,
        component: "Text",
        enabled: false,
      },
      { kind: "asset", id: "inter", name: "assets/Inter.ttf", type: "font" },
    ]);
    expect(answer.items).toContainEqual({
      kind: "component",
      id: "Badge",
      name: "Badge",
      source: "components/Badge.ts",
    });
    expect(answer.items).toContainEqual({
      kind: "component",
      id: "Text",
      name: "Text",
      source: "built-in",
    });
    expect(answer.more).toBeUndefined();
  });

  it("says that a length follows the clips, and names the asset of an audio clip", async () => {
    write(
      doc(
        [
          {
            id: "a1",
            name: "Sound",
            kind: "audio",
            clips: [{ id: "song", asset: "s", from: 0, duration: 60 }],
          },
        ],
        {
          settings: { ...SETTINGS, durationFrames: "fit" },
          assets: [{ id: "s", type: "audio", path: "a/s.wav" }],
        },
      ),
    );
    const { answer } = await page();
    expect(answer.project).toMatchObject({ length_frames: 60, length_follows_clips: true });
    expect(answer.items[1]).toMatchObject({ id: "song", asset_id: "s", asset_name: "a/s.wav" });
  });

  it("goes on without the components when they don't load, and says so", async () => {
    write(doc([visual("t1", "Words", [clip("a", 0)])]));
    renderer.mockImplementationOnce(() => Promise.reject(new Error("no window")));
    const { answer } = await page();
    expect(answer.items).toHaveLength(2);
    expect(answer.counts).not.toHaveProperty("components");
    expect(answer.note).toContain("components");
  });
});

describe("pages", () => {
  it("give every item of 500 clips once, each within the budget, and say how many are left", async () => {
    writeManyClips(dir);
    const all = await pages();
    const doc = manyClips();
    const ids = doc.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]);
    expect(new Set(items(all).map((i) => i.id))).toEqual(
      new Set([...ids, ...Object.keys(COMPONENTS)]),
    );
    expect(items(all)).toHaveLength(ids.length + Object.keys(COMPONENTS).length);
    let left = items(all).length;
    for (const p of all) {
      expect(sizeOf(p)).toBeLessThanOrEqual(MAX_ANSWER.concise);
      left -= p.answer.items.length;
      expect(p.answer.more?.items_left ?? 0).toBe(left);
    }
    // full pages, not a few items each
    expect(all.length).toBeLessThan(25);
    expect(all[0]?.answer.more?.how).toMatch(/cursor.*query.*kind.*track.*from_frame/);
  });

  it("have an id each, which continues the last page's", async () => {
    writeManyClips(dir);
    const all = await pages({ kind: "clip", read_id: "rd_old" });
    const ids = all.map((p) => p.answer.read_id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^rd_[0-9a-f]{16}_[0-9a-f]+$/);
    expect(all.map((p) => p.continues)).toEqual(["rd_old", ...ids.slice(0, -1)]);
    expect((await page({ read_id: "" })).continues).toBeNull();
    // asked for again (an answer that got lost): the same page
    const cursor = all[0]?.answer.more?.cursor;
    expect(await page({ cursor })).toEqual(all[1]);
  });

  it("are of one state of the project, also when it changes between them", async () => {
    writeManyClips(dir);
    const first = await page({ kind: "clip" });
    const was = first.bytes;
    write(doc([visual("t1", "New", [clip("only", 0)])]));
    const seen = [first];
    for (let m = first.answer.more; m; m = seen.at(-1)?.answer.more)
      seen.push(await page({ cursor: m.cursor }));
    expect(items(seen)).toHaveLength(500);
    for (const p of seen) {
      expect(p.bytes).toEqual(was);
      expect(p.answer.read_id).toContain(revisionOf(was));
    }
    expect(names(await page({ kind: "clip" }))).toEqual(["only"]);
  });

  it("are reached only one after another: no cursor tells another page's", async () => {
    writeManyClips(dir);
    const cursors = (await pages({ kind: "clip" })).flatMap((p) => p.answer.more?.cursor ?? []);
    expect(cursors.length).toBeGreaterThan(2);
    expect(new Set(cursors).size).toBe(cursors.length);
    for (const cursor of cursors) {
      expect(cursor).toMatch(/^cur_[0-9a-f]{32}$/);
      const other = cursor.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
      expect(await refused({ cursor: other })).toMatchObject({ code: "find.cursorGone" });
    }
  });

  it("refuse a cursor that isn't kept, and other arguments beside one", async () => {
    writeManyClips(dir);
    const { answer } = await page({ kind: "clip" });
    const cursor = answer.more?.cursor;
    expect(await refused({ cursor: "cur_nope" })).toMatchObject({ code: "find.cursorGone" });
    expect(await refused({ cursor, kind: "track" })).toMatchObject({
      code: "find.cursorElse",
      field: "kind",
    });
    // repeating the arguments is fine
    expect(names(await page({ cursor, kind: "clip" }))).toEqual(names(await page({ cursor })));
    const gone = { code: "project.gone", message: "It is gone." };
    expect(await findPage({ cursor }, { project: async () => gone, renderer })).toBe(gone);
    // the newest finds are kept, not all of them
    for (let i = 0; i < 20; i++) await page({ kind: "clip" });
    expect(await refused({ cursor })).toMatchObject({ code: "find.cursorGone" });
  });
});

describe("narrowing", () => {
  beforeEach(() =>
    write(
      doc(
        [
          visual("t1", "Main", [
            clip("intro", 0, { name: "Intro", props: { text: "Hello There" } }),
            clip("badge", 90, { component: "Badge" }),
          ]),
          visual("t2", "Captions", [
            clip("c1", 30, {
              props: { text: { keyframes: [{ id: "k", frame: 30, value: "Deep words" }] } },
            }),
          ]),
        ],
        { assets: [{ id: "logo", type: "image", path: "assets/intro.png" }] },
      ),
    ),
  );

  it.each([
    [{ query: "INTRO" }, ["intro", "logo"]],
    [{ query: "hello th" }, ["intro"]],
    [{ query: "deep" }, ["c1"]],
    [{ query: "badge" }, ["badge", "Badge"]],
    [{ query: "intro", kind: "asset" }, ["logo"]],
    [{ kind: "track" }, ["t1", "t2"]],
    [{ track: "Captions" }, ["c1"]],
    [{ track: "t1" }, ["intro", "badge"]],
    // both ends count: "intro" is on frames 0 to 89
    [{ from_frame: 89, to_frame: 89 }, ["intro", "c1"]],
    [{ from_frame: 120 }, ["badge"]],
    [{ to_frame: 29 }, ["intro"]],
    [{ to_frame: 30 }, ["intro", "c1"]],
    [{ item: "Intro" }, ["intro"]],
  ])("%j gives %j", async (input, ids) => {
    expect(names(await page(input))).toEqual(ids);
  });

  it("says in its arguments how to ask for one frame", () => {
    expect(find.input.shape.to_frame?.description).toContain("same frame in both");
  });

  it("says so when nothing matches", async () => {
    const { answer } = await page({ query: "nothing like it" });
    expect(answer.items).toEqual([]);
    expect(answer.note).toContain("Nothing matches");
  });

  it("starts the render window only for what needs the components", async () => {
    await page({ kind: "clip" });
    await page({ track: "t1" });
    expect(renderer).not.toHaveBeenCalled();
    await page({ item: "intro", kind: "clip", response_format: "detailed" });
    expect(renderer).toHaveBeenCalledTimes(1);
  });

  it("refuses what can't be meant", async () => {
    expect(await refused({ from_frame: 9, to_frame: 3 })).toMatchObject({ code: "find.badRange" });
    for (const input of [
      { kind: "asset", track: "t1" },
      { kind: "track", from_frame: 3 },
    ])
      expect(await refused(input)).toMatchObject({ code: "find.clipsOnly", field: "kind" });
    expect(await refused({ track: "Titles" })).toMatchObject({
      code: "item.notFound",
      field: "track",
    });
  });
});

describe("naming one item", () => {
  const TWO = [
    visual("t1", "Main", [clip("a", 0, { name: "Title" })]),
    visual("t2", "Extra", [clip("b", 324, { name: "Title" }), clip("Title 2", 600)]),
  ];

  it("lists two clips of one name with track and time", async () => {
    write(doc(TWO));
    expect(await refused({ item: "Title" })).toMatchObject({
      code: "item.ambiguous",
      field: "item",
      accepted: [
        { id: "a", where: "Title, 0:00–0:03, Main track" },
        { id: "b", where: "Title, 0:10.8–0:13.8, Extra track" },
      ],
    });
    expect(names(await page({ item: "Title", track: "Extra" }))).toEqual(["b"]);
    expect(names(await page({ item: "b" }))).toEqual(["b"]);
  });

  it("takes an id before a name", async () => {
    write(doc([visual("t1", "Main", [clip("a", 0, { name: "b" }), clip("b", 90)])]));
    expect(names(await page({ item: "b" }))).toEqual(["b"]);
  });

  it("offers what is close to a name that isn't there, also a very long one", async () => {
    writeManyClips(dir);
    const r = await refused({ item: "Title 13x" });
    expect(r.code).toBe("item.notFound");
    expect(JSON.stringify(r.accepted)).toContain("Title 13");
    expect((r.accepted as unknown[]).length).toBeLessThanOrEqual(8);
    const long = await refused({ item: "x".repeat(100_000) });
    expect(long.message.length).toBeLessThanOrEqual(200);
  });
});

describe("detailed", () => {
  const FULL = clip("title", 30, {
    name: "Title",
    label: "red",
    offset: 4,
    props: {
      text: "Hello",
      size: {
        keyframes: [
          { id: "k1", frame: 30, value: 80, easing: "easeOutQuad" },
          { id: "k2", frame: 42, value: 120 },
          { id: "k3", frame: 50, value: 90 },
        ],
      },
    },
    transform: { opacity: 0.5 },
    modifiers: [{ id: "m1", type: "Shadow", props: { blur: 4 } }],
  });

  it("gives every value, each key with how it goes on, the source and what can be set", async () => {
    write(doc([visual("t1", "Main", [FULL])]));
    const { answer, shown } = await page({ item: "title", response_format: "detailed" });
    expect(answer.items).toEqual([
      expect.objectContaining({
        id: "title",
        source: "built-in",
        props: {
          text: "Hello",
          size: {
            keys: [
              { id: "k1", at_frame: 30, value: 80, easing: "easeOutQuad" },
              { id: "k2", at_frame: 42, value: 120 },
              { id: "k3", at_frame: 50, value: 90 },
            ],
          },
        },
        transform: { opacity: 0.5 },
        modifiers: [{ id: "m1", name: "Shadow", enabled: true, props: { blur: 4 } }],
        other: { label: "red", offset: 4 },
      }),
    ]);
    const [title] = answer.items;
    expect(title).toHaveProperty("editable_props", expect.arrayContaining(["text", "maxWidth"]));
    expect(shows(shown, { clip: "title", path: [] })).toBe(true);
  });

  it("describes a component's props", async () => {
    write(doc([]));
    const { answer } = await page({ item: "Badge", response_format: "detailed" });
    expect(answer.items[0]).toMatchObject({
      source: "components/Badge.ts",
      props: { size: { kind: "number", unit: "pixels", animatable: true } },
    });
  });

  const rest = (all: FoundPage[]) => all.flatMap((p) => p.answer.rest ?? []);
  const whole = (all: FoundPage[], key: string) =>
    rest(all)
      .filter((r) => r.path.at(-1) === key)
      .map((r) => r.text)
      .join("");

  it.each([
    ["words", "word ".repeat(20_000)],
    ["signs that take two units", "😀é".repeat(20_000)],
    ["signs JSON writes long", "\u0001".repeat(20_000)],
  ])("pages a text too long for one answer: %s", async (_, text) => {
    write(doc([visual("t1", "Main", [clip("a", 0, { props: { text, size: 5 } }), clip("b", 90)])]));
    const all = await pages({ item: "a", response_format: "detailed" });
    expect(all.length).toBeGreaterThan(1);
    for (const p of all) expect(sizeOf(p)).toBeLessThanOrEqual(MAX_ANSWER.detailed);
    expect(whole(all, "text")).toBe(text);
    expect(rest(all).every((r) => r.as === "text")).toBe(true);
    // the item itself comes once, with what did fit
    expect(items(all)).toEqual([
      expect.objectContaining({ id: "a", props: { size: 5 }, rest_follows: true }),
    ]);
    // an agent isn't left to think that no item left means nothing left
    all.slice(0, -1).forEach((p, i) => {
      expect(p.answer.more).toMatchObject({ items_left: 0, pages_left: all.length - i - 1 });
      expect(p.answer.more?.rest_follows).toBe(true);
    });
    const value = { clip: "a", path: ["props", "text"] };
    const last = all.findIndex((p) => p.answer.rest?.some((r) => r.last));
    all.forEach((p, i) => {
      expect(shows(p.shown, value), `page ${i}`).toBe(i === last);
      expect(shows(p.shown, { clip: "a", path: [] }), `page ${i}`).toBe(i === all.length - 1);
    });
    expect(shows(all[0]?.shown ?? [], { clip: "a", path: ["props", "size"] })).toBe(true);
  });

  it("never cuts a sign in half, wherever a part ends", async () => {
    for (const start of ["", "a", "ab", "abc"]) {
      const text = start + "😀".repeat(30_000);
      write(doc([visual("t1", "Main", [clip("a", 0, { props: { text } })])]));
      const all = await pages({ item: "a", response_format: "detailed" });
      for (const r of rest(all)) expect(r.text?.isWellFormed(), start).toBe(true);
      expect(whole(all, "text")).toBe(text);
    }
  });

  it("pages a value that isn't text as JSON, and many small values one after another", async () => {
    const keyframes = Array.from({ length: 3000 }, (_, i) => ({ id: `k${i}`, frame: i, value: i }));
    const props = Object.fromEntries(
      Array.from({ length: 900 }, (_, i) => [`p${i}`, "v".repeat(100)]),
    );
    write(
      doc([visual("t1", "Main", [clip("a", 0, { props: { size: { keyframes }, ...props } })])]),
    );
    const all = await pages({ response_format: "detailed", kind: "clip" });
    for (const p of all) expect(sizeOf(p)).toBeLessThanOrEqual(MAX_ANSWER.detailed);
    const size = JSON.parse(whole(all, "size"));
    expect(size.keys).toHaveLength(3000);
    expect(size.keys[7]).toEqual({ id: "k7", at_frame: 7, value: 7 });
    const [first] = items(all) as { props: object }[];
    const later = rest(all).filter((r) => "value" in r);
    expect(Object.keys(first?.props ?? {}).length + later.length).toBe(900);
  });

  it("keeps the budget and every item when one of many is long", async () => {
    const long = clip("long", 90, { props: { text: "x".repeat(70_000) } });
    write(doc([visual("t1", "Main", [clip("a", 0), long, clip("z", 180)])]));
    const all = await pages({ response_format: "detailed", kind: "clip" });
    expect(items(all).map((i) => i.id)).toEqual(["a", "long", "z"]);
    expect(whole(all, "text")).toHaveLength(70_000);
  });
});

describe("what was shown", () => {
  it("concise: name, place, timing and component, but no prop", async () => {
    write(doc([visual("t1", "Main", [clip("a", 0, { props: { size: 5 } })])]));
    const { shown } = await page();
    for (const path of [["name"], ["from"], ["duration"], ["component"], ["enabled"], ["#place"]])
      expect(shows(shown, { clip: "a", path }), path[0]).toBe(true);
    expect(shown.filter((s) => "clip" in s && s.clip && s.path[0] === "props")).toEqual([]);
    expect(shows(shown, { clip: "a", path: [] })).toBe(false);
    for (const name of ["width", "height", "fps", "durationFrames", "background"])
      expect(shows(shown, { path: ["settings", name] }), name).toBe(true);
    expect(shows(shown, { path: ["tracks", "t1", "name"] })).toBe(true);
    // never the track whole, which would hold its clips too
    const full = await page({ response_format: "detailed" });
    for (const p of [shown, full.shown]) expect(shows(p, { path: ["tracks", "t1"] })).toBe(false);
  });

  it("a prop whose own name had to be cut isn't, nor its clip", async () => {
    const props = { ["p".repeat(300)]: "x".repeat(40_000) };
    write(doc([visual("t1", "Main", [clip("a", 0, { props })])]));
    const all = await pages({ kind: "clip", response_format: "detailed" });
    const paths = all
      .flatMap((p) => p.shown)
      .flatMap((s) => ("clip" in s && s.clip ? [s.path] : []));
    expect(paths.filter((p) => p.length === 0 || p[0] === "props")).toEqual([]);
  });

  it("a name cut short isn't; detailed gives it whole", async () => {
    const name = "Long ".repeat(400);
    write(doc([visual("t1", "Main", [clip("a", 0, { name })])]));
    const concise = await page({ kind: "clip" });
    expect(concise.answer.items[0]?.name).toMatch(/…$/);
    expect(shows(concise.shown, { clip: "a", path: ["name"] })).toBe(false);
    const full = await page({ kind: "clip", response_format: "detailed" });
    expect(full.answer.items[0]).toMatchObject({ other: { name } });
    expect(shows(full.shown, { clip: "a", path: [] })).toBe(true);
  });

  it("an order, once the pages of one find listed the whole of it", async () => {
    writeManyClips(dir);
    const order = { path: ["tracks", "titles", "clips", "#order"] };
    const all = await pages({ track: "titles" });
    expect(all.length).toBeGreaterThan(1);
    expect(all.map((p) => shows(p.shown, order))).toEqual(all.map((_, i) => i === all.length - 1));
    const some = await pages({ track: "titles", from_frame: 45 });
    expect(some.some((p) => shows(p.shown, order))).toBe(false);
    const overview = await page();
    expect(shows(overview.shown, { path: ["tracks", "#order"] })).toBe(true);
  });
});

describe("a project that can't be read", () => {
  it.each([
    ["no JSON", "{"],
    ["no project", JSON.stringify({ schemaVersion: 3, settings: SETTINGS, tracks: 5 })],
  ])("is refused with what is wrong: %s", async (_, text) => {
    writeFileSync(join(dir, "project.json"), text);
    expect(await refused({})).toMatchObject({ code: "project.unreadable" });
  });
});
