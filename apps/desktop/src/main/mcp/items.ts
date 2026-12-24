/**
 * A project as agents see it: its tracks, clips, markers, assets and components as one list of
 * items, each with a short form and its values. `resolveItem` finds the one an argument names.
 * Kinetic's words and the project's own never share a name: what Kinetic doesn't know is in `other`,
 * at every level. Which of them an agent has seen is read back from the answer (`shown.ts`).
 */

import {
  joined,
  named as keyName,
  projectLength,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import {
  type AudioClip,
  closest,
  type Project,
  type Refusal,
  type Touched,
  type VisualClip,
} from "@kinetic/project";
import { componentName } from "../../shared/clip-name.js";
import { componentTable } from "../../shared/component-table.js";
import type { ComponentInfo } from "../../worker/describe-components.js";
import { sizeOf } from "./budgets.js";

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const ITEM_KINDS = ["track", "clip", "marker", "asset", "component"] as const;
/** `project`: what belongs to no item, like its settings. `removed`: what isn't there any more.
    `values`: a clip's at frames (values.ts). The last three: what is near a marker (`itemsNear`). */
export type ItemKind =
  | (typeof ITEM_KINDS)[number]
  | "project"
  | "removed"
  | "values"
  | "clip_start"
  | "clip_end"
  | "key";

/** One value of an item, at its place in the answer: `["props", "size"]`, `["other", "label"]`. */
export interface ItemValue {
  path: string[];
  value: unknown;
}

export interface Item {
  kind: ItemKind;
  id: string;
  name: string;
  /** The item in a list: names and ids cut short where they are very long. */
  short: Obj & { id: string; name: string };
  /** Everything else it has. */
  values: ItemValue[];
  /** The text a search looks in. */
  text: string[];
  /** A clip's own: its track's id, and its first and last frame. */
  clip?: { track: string; first: number; last: number };
  /** A marker's own. */
  frame?: number;
}

/** The longest an id, name or path is in a list, as JSON.
    shortcut: an item whose id is longer can't be named by it, until an id has a limit of its own. */
const MAX_NAME = 200;

/** `text` as it is, or its start and "…" when its JSON would be longer than `max`. */
export function cut(text: string, max = MAX_NAME): string {
  const long = (s: string) => sizeOf(s) - 2 > max;
  if (!long(text)) return text;
  let start = text.slice(0, max - 1);
  while (long(`${start}…`)) start = start.slice(0, Math.floor(start.length * 0.8));
  return `${start.replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** A frame as minutes and seconds: "0:02", "0:10.8". */
export function clock(frame: number, fps: number): string {
  const tenths = Math.round((frame * 10) / fps);
  const seconds = (Math.floor(tenths / 10) % 60).toString().padStart(2, "0");
  return `${Math.floor(tenths / 600)}:${seconds}${tenths % 10 ? `.${tenths % 10}` : ""}`;
}

/** The members of `o` that Kinetic has no word for, apart from its own. */
const unknownOf = (o: Obj) => (Object.keys(o).length > 0 ? { other: o } : {});

/** A value as agents see it: each key with the frame it is at. An object of the project's own that
    would look like that, or like this wrapping, is in `other`. `stored` in shown.ts turns it round. */
function readable(value: unknown): unknown {
  if (!isObj(value)) return value;
  if (!Array.isArray(value.keyframes)) {
    const alone = Object.keys(value).length === 1 && Object.hasOwn(value, "other");
    return Array.isArray(value.keys) || alone ? { other: value } : value;
  }
  const { keyframes, ...more } = value;
  const keys = keyframes.map((key: unknown) => {
    if (!isObj(key)) return key;
    const { id, frame, value: v, easing, ...rest } = key;
    return { id, at_frame: frame, value: v, easing, ...unknownOf(rest) };
  });
  return { keys, ...unknownOf(more) };
}

/** Every text in a prop's value; of keys only what they hold, not their ids and easings. */
function textsIn(value: unknown): string[] {
  const out: string[] = [];
  const left = [value];
  while (left.length > 0) {
    const v = left.pop();
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) for (const x of v) left.push(x);
    else if (isObj(v) && Array.isArray(v.keyframes))
      for (const k of v.keyframes) left.push(isObj(k) ? k.value : k);
    else if (isObj(v)) for (const x of Object.values(v)) left.push(x);
  }
  return out;
}

const valuesOf = (group: string, o: unknown): ItemValue[] =>
  Object.entries(isObj(o) ? o : {}).map(([k, v]) => ({ path: [group, k], value: readable(v) }));
const member = (path: string[], value: unknown): ItemValue => ({ path, value });
/** The members of `o` that aren't in `known`. */
const othersOf = (o: object, known: readonly string[]): ItemValue[] =>
  Object.entries(o)
    .filter(([k]) => !known.includes(k))
    .map(([k, value]) => member(["other", k], value));

/** What an item's short form and groups show of it; everything else is in `other`. */
const CLIP = "id name from duration enabled".split(" ");
const DRAWN = "component props transform modifiers".split(" ");
const TRACK = "id name kind clips locked hidden muted".split(" ");
const MARKER = ["id", "name", "frame"];
const TOGGLES = ["locked", "hidden", "muted"] as const;

/** Why a clip isn't seen at its frames, or not heard. */
export const NOT_ON_SCREEN = [
  "disabled",
  "track_hidden",
  "sound_only",
  "track_muted",
  "after_the_end",
] as const;

const sourceOf = (c: ComponentInfo) =>
  c.source === "builtin" ? "built-in" : cut(c.file ?? "project");

/** The most clips an asset names as its users; `used_by` counts them all. */
const MAX_USERS = 5;

/** Every item of `project`, in its order, the markers by their frame. `components`: as the render
    window describes them. */
export function itemsOf(
  project: Project,
  components: Readonly<Record<string, ComponentInfo>> = {},
  /** The clips that use each asset (`clipsByAsset`). */
  users: ReadonlyMap<string, readonly string[]> = new Map(),
): Item[] {
  const { fps } = project.settings;
  const table = componentTable(components);
  const assets = new Map(project.assets.map((a) => [a.id, a.path]));
  const length = projectLength(project);
  const tracks: Item[] = [];
  const clips: Item[] = [];
  for (const track of project.tracks) {
    const name = track.name || track.id;
    const trackName = cut(name);
    const trackId = cut(track.id);
    const toggles = track as { [K in (typeof TOGGLES)[number]]?: boolean };
    tracks.push({
      kind: "track",
      id: track.id,
      name,
      short: {
        kind: "track",
        id: trackId,
        name: trackName,
        type: track.kind,
        clips: track.clips.length,
        ...Object.fromEntries(TOGGLES.filter((k) => toggles[k]).map((k) => [k, true])),
      },
      values: [
        ...(trackName === name ? [] : [member(["other", "name"], name)]),
        ...othersOf(track, TRACK),
      ],
      text: [track.id, name],
    });
    for (const clip of track.clips) {
      const name = clip.name || clip.id;
      const [id, short] = [cut(clip.id), cut(name)];
      // by its track: a clip may have members that mean nothing for its kind
      const drawn = track.kind === "visual" ? (clip as VisualClip) : undefined;
      const source = drawn?.component ?? (clip as AudioClip).asset;
      const asset = drawn ? undefined : (assets.get(source) ?? source);
      const key = asset === undefined ? "component" : "asset";
      const info = drawn && components[source];
      const end = clip.from + clip.duration;
      const modifiers = drawn?.modifiers ?? [];
      const unseen = {
        disabled: clip.enabled === false,
        track_hidden: toggles.hidden === true,
        sound_only: !drawn,
        track_muted: toggles.muted === true,
        after_the_end: clip.from >= length,
      };
      const why = NOT_ON_SCREEN.filter((k) => unseen[k]);
      const isCut = [...(short === name ? [] : ["name"]), ...(cut(source) === source ? [] : [key])];
      clips.push({
        kind: "clip",
        id: clip.id,
        name,
        short: {
          kind: "clip",
          id,
          name: short,
          where: `${quoted(cut(name, 60))}, ${clock(clip.from, fps)}–${clock(end, fps)}, ${quoted(cut(track.name || track.id, 60))} track`,
          track_id: trackId,
          track_name: trackName,
          from_frame: clip.from,
          to_frame: end - 1,
          ...(asset === undefined
            ? { component: cut(source) }
            : { asset_id: cut(source), asset_name: cut(asset) }),
          ...(clip.enabled === false ? { enabled: false } : {}),
          ...(why.length > 0 ? { not_on_screen: why } : {}),
        },
        values: [
          ...isCut.map((k) => member(["other", k], k === "name" ? name : source)),
          ...othersOf(clip, [...CLIP, ...(drawn ? DRAWN : ["asset"])]),
          ...(info
            ? [
                member(["source"], sourceOf(info)),
                member(["editable_props"], Object.keys(info.props)),
              ]
            : []),
          ...valuesOf("props", drawn?.props),
          ...valuesOf("transform", drawn?.transform),
          ...modifiers.map(({ id, type, enabled, props, ...rest }) =>
            member(["modifiers", id], {
              id,
              name: type,
              enabled: enabled !== false,
              props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, readable(v)])),
              ...unknownOf(rest),
            }),
          ),
        ],
        text: [
          clip.id,
          name,
          source,
          asset ?? componentName(source, table),
          ...textsIn(drawn?.props),
          ...modifiers.flatMap((m) => [m.type, ...textsIn(m.props)]),
        ],
        clip: { track: track.id, first: clip.from, last: end - 1 },
      });
    }
  }
  return [
    ...tracks,
    ...clips,
    ...(project.markers ?? [])
      .toSorted((a, b) => a.frame - b.frame)
      .map((marker): Item => {
        const { id, frame } = marker;
        const name = marker.name || id;
        const short = cut(name);
        return {
          kind: "marker",
          id,
          name,
          short: { kind: "marker", id: cut(id), name: short, at_frame: frame },
          values: [
            ...(short === name ? [] : [member(["other", "name"], name)]),
            ...othersOf(marker, MARKER),
          ],
          text: [id, name],
          frame,
        };
      }),
    ...project.assets.map((asset): Item => {
      const name = cut(asset.path);
      const clips = users.get(asset.id) ?? [];
      return {
        kind: "asset",
        id: asset.id,
        name: asset.path,
        short: {
          kind: "asset",
          id: cut(asset.id),
          name,
          type: asset.type,
          used_by: clips.length,
          ...(clips.length > 0
            ? { used_by_clips: clips.slice(0, MAX_USERS).map((c) => cut(c)) }
            : {}),
        },
        values: [
          ...(name === asset.path ? [] : [member(["other", "path"], asset.path)]),
          ...othersOf(asset, ["id", "type", "path"]),
        ],
        text: [asset.id, asset.path],
      };
    }),
    ...Object.entries(components).map(
      ([name, info]): Item => ({
        kind: "component",
        id: name,
        name,
        short: { kind: "component", id: cut(name), name: cut(name), source: sourceOf(info) },
        values: Object.entries(info.props).map(([prop, value]) => ({
          path: ["props", prop],
          value,
        })),
        text: [name, componentName(name, table), info.file ?? ""],
      }),
    ),
  ];
}

/** What starts, ends, has a key or is marked at most `within` frames from `marker`, in time. Each says
    how far: below 0 is before it. A clip's end is the frame trimClip takes for it, in a member that
    says so: `to_frame` is the last frame, one before. */
export function itemsNear(all: readonly Item[], marker: Item, within: number): Item[] {
  const found: { item: Item; distance: number }[] = [];
  const add = (item: Item, frame: number, short: Obj = {}, at = "at_frame") => {
    const distance = frame - (marker.frame as number);
    if (Math.abs(distance) > within) return;
    const { kind } = item;
    const { id, name } = item.short;
    const place = { kind, id, name, ...short, [at]: frame, distance_frames: distance };
    found.push({ item: { ...item, short: place }, distance });
  };
  for (const item of all) {
    if (item.frame !== undefined && item !== marker) add(item, item.frame);
    if (!item.clip) continue;
    const { first, last } = item.clip;
    const { id, name, track_id, track_name, not_on_screen } = item.short;
    const track = { track_id, track_name };
    const unseen = not_on_screen ? { not_on_screen } : {};
    const event = (kind: ItemKind): Item => ({ ...item, kind, values: [] });
    add(event("clip_start"), first, { ...track, ...unseen });
    add(event("clip_end"), last + 1, { ...track, ...unseen }, "first_frame_after");
    for (const { path, key } of keysOf(item)) {
      const [keyId, prop] = [String(key.id), path.at(-1) as string];
      const frame = key.at_frame as number;
      add({ ...event("key"), short: { id: cut(keyId), name: cut(prop) } }, frame, {
        clip_id: id,
        clip_name: name,
        path: path.map((p) => cut(p)),
        ...(frame < first || frame > last ? { outside_clip: true } : {}),
        ...unseen,
      });
    }
  }
  return found.toSorted((a, b) => a.distance - b.distance).map((f) => f.item);
}

/** The keys a clip's item shows, each with the path edit takes for its value. */
const keysOf = ({ values }: Item): { path: string[]; key: Obj }[] =>
  values
    .flatMap(({ path, value }): ItemValue[] => {
      if (path[0] === "props" || path[0] === "transform") return [{ path, value }];
      return path[0] === "modifiers" && isObj(value) && isObj(value.props)
        ? Object.entries(value.props).map(([k, v]) => member([...path, "props", k], v))
        : [];
    })
    .flatMap(({ path, value }) =>
      isObj(value) && Array.isArray(value.keys)
        ? value.keys.filter(isObj).map((key) => ({ path, key }))
        : [],
    );

/** The project's settings every find shows beside the items. */
export const HEAD = ["width", "height", "fps", "background", "durationFrames"];
const idsOf = (list: readonly { id: string }[]) => list.map((x) => x.id);

/** What `project` has beside its items and the settings every find shows. */
export function projectItem(project: Project): Item {
  const { schemaVersion: _, settings, tracks, assets, markers: _m, prefs = {}, ...more } = project;
  const own = { prefs, track_order: idsOf(tracks), asset_order: idsOf(assets) };
  return {
    kind: "project",
    id: "project",
    name: "project",
    short: { kind: "project", id: "project", name: "project" },
    values: [
      ...Object.entries(own).map(([k, v]) => member([k], v)),
      ...othersOf(settings, HEAD).map((v) => ({ ...v, path: ["settings", ...v.path.slice(1)] })),
      ...othersOf(more, []),
    ],
    text: ["project", ...Object.keys(isObj(prefs) ? prefs : {})],
  };
}

/** The items among `all` that have something in `unseen`, with the project's own and what was
    removed: in full, they show all of it. */
export function unseenItems(
  all: readonly Item[],
  project: Project,
  unseen: readonly Touched[],
): Item[] {
  const ids = {
    clip: new Set<string>(),
    track: new Set<string>(),
    asset: new Set<string>(),
    marker: new Set<string>(),
  };
  const orders = new Set<string>();
  let own = false;
  for (const t of unseen) {
    if ("file" in t) continue;
    const [top, id = "", list, clip] = t.path;
    if (t.clip !== undefined) ids.clip.add(t.clip);
    else if (top === "settings" && HEAD.includes(id)) continue;
    else if (top === "markers" && id !== "") ids.marker.add(id);
    else if ((top !== "tracks" && top !== "assets") || id === "#order" || id === "") own = true;
    else if (top === "assets") ids.asset.add(id);
    else if (list !== "clips") {
      ids.track.add(id);
      // all of a new track: its order too
      if (list === undefined) orders.add(id);
    } else if (clip === undefined || clip === "#order") orders.add(id);
    else ids.clip.add(clip);
  }
  const gone = {
    clip: new Set(ids.clip),
    track: new Set(ids.track),
    asset: new Set(ids.asset),
    marker: new Set(ids.marker),
  };
  const items = all.filter((i) => {
    if (i.kind !== "clip" && i.kind !== "track" && i.kind !== "asset" && i.kind !== "marker")
      return false;
    gone[i.kind].delete(i.id);
    return ids[i.kind].has(i.id) || (i.kind === "track" && orders.has(i.id));
  });
  const clipsOf = new Map(project.tracks.map((t) => [t.id, idsOf(t.clips)]));
  return [
    ...(own ? [projectItem(project)] : []),
    ...items.map((i) =>
      i.kind === "track" && orders.has(i.id)
        ? { ...i, values: [...i.values, member(["clip_order"], clipsOf.get(i.id))] }
        : i,
    ),
    ...(["clip", "track", "asset", "marker"] as const).flatMap((was) =>
      [...gone[was]].map(
        (id): Item => ({
          kind: "removed",
          id,
          name: id,
          short: { kind: "removed", id: cut(id), name: cut(id), was },
          values: [],
          text: [id],
        }),
      ),
    ),
  ];
}

/** Where an item is, for telling two of one name apart. */
const whereOf = ({ kind, short, frame }: Item) =>
  typeof short.where === "string"
    ? short.where
    : `${quoted(cut(short.name, 60))}, ${kind}${frame === undefined ? "" : ` at frame ${frame}`}`;
export const named = (item: Item) => ({
  kind: item.kind,
  id: item.short.id,
  where: whereOf(item),
});

/** The items `text` names: by id, else by exact name. A component's name is all it has, so it never
    wins over another item of that name. */
export function matching(items: readonly Item[], text: string): Item[] {
  const byId = items.filter((i) => i.id === text);
  if (byId.some((i) => i.kind !== "component")) return byId;
  return items.filter((i) => i.id === text || i.name === text);
}

/** How to say which of `found` is meant. `narrow`: the tool's arguments that leave items out. */
function apart(found: readonly Item[], text: string, field: string, narrow: readonly string[]) {
  // only clips have a track and frames
  const differ = (of: (i: Item) => unknown) =>
    new Set(found.map(of).filter((v) => v !== undefined)).size > 1;
  const ways = joined(
    [
      ...(differ((i) => i.kind) ? (["kind"] as const) : []),
      ...(differ((i) => i.clip?.track) ? (["track"] as const) : []),
      ...(differ((i) => i.clip?.first) ? (["from_frame", "to_frame"] as const) : []),
    ]
      .filter((way) => narrow.includes(way))
      .map((way) => say`\`${way}\``),
    ", ",
  );
  const ids = new Set(found.map((i) => i.id));
  const byId = ids.size === found.length && !ids.has(text);
  if (byId)
    return say`Call again with one of these ids in \`${keyName(field)}\`${ways ? say`, or narrow with ${ways}` : ""}.`;
  if (ways) return say`An id alone doesn't say which: call again with ${ways} too.`;
  return say`In project.json, give each of these its own id: nothing else tells them apart.`;
}

/**
 * The one of `items` that `text` names, given in the argument `field`: by its id, else by its exact
 * name. A refusal lists those of that name with track and time, or the closest there are.
 */
export function resolveItem(
  items: readonly Item[],
  text: string,
  field: string,
  narrow: readonly string[] = [],
): Item | (Refusal & { fix: Sentence }) {
  const found = matching(items, text);
  const [only] = found;
  if (only !== undefined && found.length === 1) return only;
  if (only !== undefined)
    return {
      code: "item.ambiguous",
      message: say`${quoted(cut(text, 60))} is ${found.length} items: give the one you mean.`,
      field,
      accepted: found.map(named),
      fix: apart(found, text, field, narrow),
    };
  const near = (s: string) => cut(s, 60);
  const keep = closest([...new Set(items.flatMap((i) => [near(i.id), near(i.name)]))], near(text));
  const close = items.filter((i) => keep.has(near(i.id)) || keep.has(near(i.name))).slice(0, 8);
  return {
    code: "item.notFound",
    message: say`Nothing here has the id or exact name ${quoted(cut(text, 60))}. Use one that find lists.`,
    field,
    ...(close.length > 0 ? { accepted: close.map(named) } : {}),
    fix: say`${close.length > 0 ? "Give one of the ids listed, which are the closest, or search" : "Search"} with find's \`query\`.`,
  };
}
