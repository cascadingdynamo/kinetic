/**
 * Which of the project's values an answer of `find` showed. One rule: the answer is read back as an
 * agent reads it, and a value was shown when what is read is what project.json holds. So nothing
 * that was cut, dropped by the output's schema or still to come is ever counted.
 */
import { OWN, type Touched } from "@kinetic/project";
import { HEAD, isObj, type Obj } from "./items.js";

/** The parts of an answer that are read back. */
export interface Told {
  project: {
    width: number;
    height: number;
    fps: number;
    background: string;
    length_frames: number;
    length_follows_clips: boolean;
  };
  /** The marker a find was near to: told like any other. */
  near?: Obj;
  items: readonly Obj[];
  rest?: readonly {
    id: string;
    path: readonly string[];
    value?: unknown;
    as?: "text" | "json";
    text?: string;
    last?: boolean;
  }[];
  more?: { rest_follows?: true };
}

/** Equal as JSON, whatever the order in an object. A loop: a value may be very deep. */
function same(a: unknown, b: unknown): boolean {
  const left: [unknown, unknown][] = [[a, b]];
  for (let pair = left.pop(); pair; pair = left.pop()) {
    const [x, y] = pair;
    if (x === y) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    const keys = Object.keys(x);
    if (keys.length !== Object.keys(y).length) return false;
    for (const k of keys) {
      if (!Object.hasOwn(y, k)) return false;
      left.push([(x as Obj)[k], (y as Obj)[k]]);
    }
  }
  return true;
}

const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const has = (o: Obj, entries: [string, unknown][]) => ({
  ...o,
  ...Object.fromEntries(entries.filter(([, v]) => v !== undefined)),
});

/** A value as project.json has it (`readable` in items.ts turned round). */
function stored(value: unknown): unknown {
  if (!isObj(value)) return value;
  if (!Array.isArray(value.keys))
    return Object.keys(value).length === 1 && Object.hasOwn(value, "other") ? value.other : value;
  const keyframes = value.keys.map((key: unknown) => {
    if (!isObj(key)) return key;
    const { at_frame, other, ...rest } = key;
    return has(rest, [["frame", at_frame], ...Object.entries(isObj(other) ? other : {})]);
  });
  return has({ keyframes }, Object.entries(isObj(value.other) ? value.other : {}));
}
const mapped = (o: unknown) =>
  Object.fromEntries(Object.entries(isObj(o) ? o : {}).map(([k, v]) => [k, stored(v)]));

/** What project.json means by leaving it out is left out of `o`. */
const without = (o: Obj, usual: Obj): Obj =>
  Object.fromEntries(
    Object.entries(o).filter(([k, v]) => !(Object.hasOwn(usual, k) && same(v, usual[k]))),
  );
const USUAL: Record<string, Obj> = {
  track: { locked: false, hidden: false, muted: false },
  project: { prefs: {}, settings: {} },
  clip: { enabled: true, props: {}, transform: {}, modifiers: [] },
  asset: {},
  marker: {},
};
/** An item of project.json, with one form for each meaning; a name that isn't there is its id. */
const plain = (kind: string, o: Obj): Obj => {
  const named = kind === "track" || kind === "clip" || kind === "marker";
  const item = without(o, { ...USUAL[kind], ...(named ? { name: o.id } : {}) });
  if (named && item.name === "") delete item.name;
  if (kind === "clip" && Array.isArray(item.modifiers))
    item.modifiers = item.modifiers.map((m) => (isObj(m) ? without(m, { enabled: true }) : m));
  return item;
};

/** One item as it was read so far. */
interface Read {
  kind: string;
  item: Obj;
  groups: Map<string, Map<string, unknown>>;
  /** The modifiers' ids in their order, once that was told. */
  order: string[] | null;
  /** The values under way, in parts. */
  text: string;
}

function begin(item: Obj): Read {
  const group = (name: string, o: unknown): [string, Map<string, unknown>] => [
    name,
    new Map(Object.entries(isObj(o) ? o : {})),
  ];
  const modifiers = list(item.modifiers);
  return {
    kind: String(item.kind),
    item,
    groups: new Map([
      ...["props", "transform", "settings", "other"].map((name) => group(name, item[name])),
      ["modifiers", new Map(modifiers.map((m) => [String(m.id), m]))],
    ]),
    order: item.rest_follows ? null : modifiers.map((m) => String(m.id)),
    text: "",
  };
}

/** `r` as project.json would have it. */
function itemOf({ kind, item, groups, order }: Read): Obj {
  const of = (name: string) => Object.fromEntries(groups.get(name) ?? []);
  const named = { id: item.id, name: item.name };
  let out: Obj;
  if (kind === "track") {
    const { locked, hidden, muted, type } = item;
    out = { ...named, kind: type, locked, hidden, muted };
  } else if (kind === "project") {
    out = { prefs: item.prefs, settings: of("settings") };
  } else if (kind === "asset") out = { id: item.id, type: item.type, path: item.name };
  else if (kind === "marker") out = { ...named, frame: item.at_frame };
  else {
    const byId = groups.get("modifiers") as Map<string, unknown>;
    const ids = order ?? [...byId.keys()];
    out = {
      ...named,
      ...("asset_id" in item ? { asset: item.asset_id } : { component: item.component }),
      from: item.from_frame,
      duration: (item.to_frame as number) - (item.from_frame as number) + 1,
      enabled: item.enabled,
      props: mapped(of("props")),
      transform: mapped(of("transform")),
      modifiers: ids.map((id) => {
        const { name, props, other, ...rest } = (byId.get(id) ?? {}) as Obj;
        return has({ ...rest, type: name, props: mapped(props) }, Object.entries(other ?? {}));
      }),
    };
  }
  // last: a name that was cut short is whole there
  return plain(kind, has(has({}, Object.entries(out)), Object.entries(of("other"))));
}

/** The members whose place in an answer says as much when they aren't there. */
const ALWAYS: Record<string, readonly string[]> = {
  track: ["name", "kind", "locked", "hidden", "muted"],
  clip: ["name", "from", "duration", "enabled"],
  asset: ["type", "path"],
  marker: ["name", "frame"],
};

/**
 * Reads the pages of one find, in their order. `doc`: project.json as the find read it, in the
 * current format. Gives for each page the values it added, named as the conflict rule names them.
 */
export function readerOf(doc: Obj, detailed: boolean): (page: Told) => Touched[] {
  const tracks = list(doc.tracks);
  const assets = list(doc.assets);
  const clips = tracks.flatMap((t) => list(t.clips).map((clip) => ({ clip, track: t.id })));
  const ids = (of: readonly Obj[]) => of.map((x) => x.id);
  // the ids of each ordered list in project.json, and those read so far
  const orders = [
    { path: ["tracks"], wanted: ids(tracks) },
    { path: ["assets"], wanted: ids(assets) },
    ...tracks.map((t) => ({ path: ["tracks", String(t.id), "clips"], wanted: ids(list(t.clips)) })),
  ].map((o) => ({ ...o, key: JSON.stringify(o.path), read: [] as unknown[] }));
  const told = new Set<string>();
  let open: Read | null = null;

  /** What is read of `r` by now; `done`: the answer says that nothing more of it comes. */
  function* shown(r: Read, done: boolean): Generator<Touched> {
    const { kind, item } = r;
    const { id } = item;
    if (kind === "project") return yield* shownOfProject(r, done);
    if (kind === "removed" && typeof id === "string") {
      const was = `${String(item.was)}s`;
      const left = was === "clips" ? clips.map((c) => c.clip) : list(doc[was]);
      if (!left.some((x) => x.id === id))
        yield was === "clips" ? { clip: id, path: [] } : { path: [was, id] };
      return;
    }
    const found =
      kind === "clip"
        ? clips.filter((c) => c.clip.id === id)
        : list(ALWAYS[kind] && doc[`${kind}s`]).flatMap((x) =>
            x.id === id ? [{ clip: x, track: undefined }] : [],
          );
    // an id that was cut, or that two items have, names nothing
    const [one] = found;
    if (!one || found.length > 1 || typeof id !== "string") return;
    const at = (path: string[]): Touched =>
      kind === "clip" ? { clip: id, path } : { path: [`${kind}s`, id, ...path] };
    const was = plain(kind, one.clip);
    const read = itemOf(r);
    const equal = (k: string) => same(read[k], was[k]);
    if (kind === "clip" && item.track_id === one.track) yield at(["#place"]);
    for (const k of new Set([...(ALWAYS[kind] ?? []), ...Object.keys(read)]))
      if (!["id", "props", "transform", "modifiers"].includes(k) && equal(k)) yield at([k]);
    for (const name of ["props", "transform"]) {
      const [a, b] = [read[name], was[name]];
      if (isObj(a) && isObj(b))
        for (const k of Object.keys(a))
          if (same(a[k], b[k]) && Object.hasOwn(b, k)) yield at([name, k]);
    }
    for (const m of list(read.modifiers))
      if (list(was.modifiers).some((x) => x.id === m.id && same(x, m)))
        yield at(["modifiers", String(m.id)]);
    // a track's clips are items of their own
    const own = { ...was };
    if (kind === "track") delete own.clips;
    if (detailed && done && same(read, own)) yield at(kind === "track" ? [OWN] : []);
    if (kind === "track" && same(item.clip_order, ids(list(one.clip.clips))))
      yield at(["clips", "#order"]);
  }

  /** What is read by now of what belongs to the project itself. */
  function* shownOfProject(r: Read, done: boolean): Generator<Touched> {
    for (const [k, list] of [
      ["track_order", tracks],
      ["asset_order", assets],
    ] as const)
      if (same(r.item[k], ids(list)))
        yield { path: [k === "track_order" ? "tracks" : "assets", "#order"] };
    const { schemaVersion: _, tracks: _t, assets: _a, markers: _m, settings, ...more } = doc;
    const others = Object.entries(isObj(settings) ? settings : {}).filter(
      ([k]) => !HEAD.includes(k),
    );
    const was = plain(
      "project",
      has(has({}, Object.entries(more)), [["settings", Object.fromEntries(others)]]),
    );
    const read = itemOf(r);
    for (const k of Object.keys(read))
      if (k !== "settings" && same(read[k], was[k])) yield { path: [k] };
    if (detailed && done && same(read, was)) yield { path: [OWN] };
  }

  return (page) => {
    const out: Touched[] = [];
    const add = (t: Touched) => {
      const key = JSON.stringify(t);
      if (told.has(key)) return;
      told.add(key);
      out.push(t);
    };
    const { width, height, fps, background, length_frames, length_follows_clips } = page.project;
    const durationFrames = length_follows_clips ? "fit" : length_frames;
    const settings = isObj(doc.settings) ? doc.settings : {};
    for (const [k, v] of Object.entries({ width, height, fps, background, durationFrames }))
      if (same(v, settings[k])) add({ path: ["settings", k] });

    // what goes on from the page before comes first
    const entries = [...(page.rest ?? [])];
    const take = (r: Read) => {
      while (entries[0]?.id === r.item.id) {
        const { path, value, as, text = "", last } = entries.shift() as (typeof entries)[number];
        if (as !== undefined) r.text += text;
        if (as !== undefined && !last) continue;
        const whole =
          as === undefined ? value : as === "text" ? r.text : (JSON.parse(r.text) as unknown);
        r.text = "";
        const [group = "", name = ""] = path;
        if (group === "modifiers" && name === "#order") r.order = whole as string[];
        else if (path.length === 1) r.item = { ...r.item, [group]: whole };
        else r.groups.get(group)?.set(name, whole);
      }
      const done = page.more?.rest_follows === undefined;
      for (const t of shown(r, done)) add(t);
      return done;
    };
    if (open && take(open)) open = null;
    if (page.near) for (const t of shown(begin({ kind: "marker", ...page.near }), true)) add(t);
    for (const item of page.items) {
      const r = begin(item);
      if (item.rest_follows) open = take(r) ? null : r;
      else for (const t of shown(r, true)) add(t);

      const path =
        item.kind === "clip" ? ["tracks", item.track_id, "clips"] : [`${String(item.kind)}s`];
      const order = orders.find((o) => o.key === JSON.stringify(path));
      if (!order) continue;
      order.read.push(item.id);
      if (same(order.read, order.wanted)) add({ path: [...order.path, "#order"] });
    }
    return out;
  };
}
