/**
 * A project as agents see it: its tracks, clips, assets and components as one list of items, each
 * with a short form and its values. `resolveItem` finds the one an argument names. Kinetic's words and
 * the project's own never share a name: what Kinetic doesn't know is in `other`, at every level.
 * Which of them an agent has seen is read back from the answer (`shown.ts`).
 */
import {
  type AudioClip,
  closest,
  type Project,
  type Refusal,
  type VisualClip,
} from "@kinetic/project";
import type { ComponentInfo } from "../../worker/describe-components.js";

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const ITEM_KINDS = ["track", "clip", "asset", "component"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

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
}

/** The longest an id, name or path is in a list, as JSON.
    shortcut: an item whose id is longer can't be named by it, until an id has a limit of its own. */
const MAX_NAME = 200;

/** `text` as it is, or its start and "…" when its JSON would be longer than `max`. */
export function cut(text: string, max = MAX_NAME): string {
  const long = (s: string) => JSON.stringify(s).length - 2 > max;
  if (!long(text)) return text;
  let start = text.slice(0, max - 1);
  while (long(`${start}…`)) start = start.slice(0, Math.floor(start.length * 0.8));
  return `${start.replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** A frame as minutes and seconds: "0:02", "0:10.8". */
function clock(frame: number, fps: number): string {
  const tenths = Math.round((frame * 10) / fps);
  const seconds = (Math.floor(tenths / 10) % 60).toString().padStart(2, "0");
  return `${Math.floor(tenths / 600)}:${seconds}${tenths % 10 ? `.${tenths % 10}` : ""}`;
}

/** The members of `o` that Kinetic has no word for, apart from its own. */
const unknownOf = (o: Obj) => (Object.keys(o).length > 0 ? { other: o } : {});

/** A value as agents see it: each key with the frame it is at. `stored` in shown.ts turns it round. */
function readable(value: unknown): unknown {
  if (!isObj(value) || !Array.isArray(value.keyframes)) return value;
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
const TOGGLES = ["locked", "hidden", "muted"] as const;

const sourceOf = (c: ComponentInfo) =>
  c.source === "builtin" ? "built-in" : cut(c.file ?? "project");

/** Every item of `project`, in its order. `components`: as the render window describes them. */
export function itemsOf(
  project: Project,
  components: Readonly<Record<string, ComponentInfo>> = {},
): Item[] {
  const { fps } = project.settings;
  const assets = new Map(project.assets.map((a) => [a.id, a.path]));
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
      const isCut = [...(short === name ? [] : ["name"]), ...(cut(source) === source ? [] : [key])];
      clips.push({
        kind: "clip",
        id: clip.id,
        name,
        short: {
          kind: "clip",
          id,
          name: short,
          where: `${cut(name, 60)}, ${clock(clip.from, fps)}–${clock(end, fps)}, ${cut(track.name || track.id, 60)} track`,
          track_id: trackId,
          track_name: trackName,
          from_frame: clip.from,
          to_frame: end - 1,
          ...(asset === undefined
            ? { component: cut(source) }
            : { asset_id: cut(source), asset_name: cut(asset) }),
          ...(clip.enabled === false ? { enabled: false } : {}),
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
          ...(asset === undefined ? [] : [asset]),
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
    ...project.assets.map((asset): Item => {
      const name = cut(asset.path);
      return {
        kind: "asset",
        id: asset.id,
        name: asset.path,
        short: { kind: "asset", id: cut(asset.id), name, type: asset.type },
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
        text: [name, info.file ?? ""],
      }),
    ),
  ];
}

/** Where an item is, for telling two of one name apart. */
const whereOf = ({ kind, short }: Item) =>
  typeof short.where === "string" ? short.where : `${cut(short.name, 60)}, ${kind}`;
const named = (item: Item) => ({ id: item.short.id, where: whereOf(item) });

/**
 * The one of `items` that `text` names, given in the argument `field`: by its id, else by its exact
 * name. A refusal lists those of that name with track and time, or the closest there are.
 */
export function resolveItem(
  items: readonly Item[],
  text: string,
  field: string,
): Item | (Refusal & { fix: string }) {
  const byId = items.filter((i) => i.id === text);
  const found = byId.length > 0 ? byId : items.filter((i) => i.name === text);
  const [only] = found;
  if (only !== undefined && found.length === 1) return only;
  if (only !== undefined)
    return {
      code: "item.ambiguous",
      message: `"${cut(text, 60)}" is ${found.length} items: give the id of the one you mean.`,
      field,
      accepted: found.map(named),
      fix: `Call again with one of these ids in \`${field}\`.`,
    };
  const near = (s: string) => cut(s, 60);
  const keep = closest([...new Set(items.flatMap((i) => [near(i.id), near(i.name)]))], near(text));
  return {
    code: "item.notFound",
    message: `Nothing here has the id or exact name "${cut(text, 60)}".`,
    field,
    accepted: items
      .filter((i) => keep.has(near(i.id)) || keep.has(near(i.name)))
      .slice(0, 8)
      .map(named),
    fix: "Give one of the ids listed, which are the closest, or search with find's `query`.",
  };
}
