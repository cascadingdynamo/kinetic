/** What a change is named by, kept from the document before it: for the page's names (History, an
    agent's draft) and for main, which keeps them for a draft's changes. */
import type { OperationCall, Touched } from "@kinetic/project";

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
/** The clip a call is about, if it names one. */
export const clipIdOf = (c: OperationCall): string | undefined =>
  isObj(c.payload) ? str(c.payload.clip) : undefined;

/** The keyframe a call names (`clip`, `path`, `key`), as `doc` has it. */
export function keyBefore(doc: unknown, payload: unknown): Obj | undefined {
  if (!isObj(doc) || !isObj(payload) || !Array.isArray(payload.path)) return undefined;
  const step = (v: unknown, name: unknown): unknown =>
    Array.isArray(v)
      ? v.find((x) => isObj(x) && x.id === name)
      : isObj(v) && Object.hasOwn(v, String(name))
        ? v[String(name)]
        : undefined;
  const clips = (Array.isArray(doc.tracks) ? doc.tracks : []).flatMap((track) =>
    isObj(track) && Array.isArray(track.clips) ? track.clips : [],
  );
  const key = [payload.clip, ...payload.path, "keyframes", payload.key].reduce(step, clips);
  return isObj(key) && payload.key !== undefined ? key : undefined;
}

/** How many clips the track a call names has in `doc`. */
export function clipsBefore(doc: unknown, payload: unknown): number | undefined {
  if (!isObj(doc) || !isObj(payload) || !Array.isArray(doc.tracks)) return undefined;
  const track = doc.tracks.find((x) => isObj(x) && x.id === payload.track);
  return isObj(track) && Array.isArray(track.clips) ? track.clips.length : undefined;
}

/** Keep only own strings so an unrelated project field cannot carry an object into History. */
const pick = (o: Obj, keys: readonly string[]): Obj =>
  Object.fromEntries(
    keys.filter((k) => Object.hasOwn(o, k) && typeof o[k] === "string").map((k) => [k, o[k]]),
  );

/**
 * What an entry keeps to name itself (re-review S1): from `doc`, the document before the change,
 * only the clips, tracks, assets and markers `calls` and `touched` refer to, each with only what a name is
 * read from (a clip's name, component, asset and modifiers' id, type and name; a track's name; a marker's
 * name and frame, with the frame rate; an asset's path, also of a kept clip's sound). Document-shaped, so the lookups here read it as they
 * read a document; its size follows the entry's, never the project's, and it shares nothing with
 * the document. Every entry keeps it the same way: a change made in Kinetic, a kept change, a save
 * from another process. Undefined when there is no document.
 */
export function namesBefore(
  doc: unknown,
  calls: readonly OperationCall[],
  touched: readonly Touched[],
): unknown {
  if (!isObj(doc)) return undefined;
  const clips = new Set<string>();
  const tracks = new Set<string>();
  const assets = new Set<string>();
  const markers = new Set<string>();
  for (const c of calls) {
    const clip = clipIdOf(c);
    if (clip !== undefined) clips.add(clip);
    const track = isObj(c.payload) ? str(c.payload.track) : undefined;
    if (track !== undefined) tracks.add(track);
  }
  for (const v of touched) {
    if ("file" in v) continue;
    if (v.clip !== undefined) clips.add(v.clip);
    const [first, second] = v.path;
    if (first === "tracks" && typeof second === "string") tracks.add(second);
    if (first === "markers" && typeof second === "string") markers.add(second);
    if (first === "assets" && typeof second === "string") assets.add(second);
  }
  const keptTracks = (Array.isArray(doc.tracks) ? doc.tracks : [])
    .filter(isObj)
    .flatMap((track) => {
      const kept = (Array.isArray(track.clips) ? track.clips : [])
        .filter((c): c is Obj => isObj(c) && clips.has(str(c.id) ?? ""))
        .map((c) => ({
          ...pick(c, ["id", "name", "component", "asset"]),
          modifiers: (Array.isArray(c.modifiers) ? c.modifiers : [])
            .filter(isObj)
            .map((m) => pick(m, ["id", "type", "name"])),
        }));
      return kept.length > 0 || tracks.has(str(track.id) ?? "")
        ? [{ ...pick(track, ["id", "name"]), clips: kept }]
        : [];
    });
  // a sound's file names its clip
  for (const c of keptTracks.flatMap((track) => track.clips))
    if ("asset" in c) assets.add(String(c.asset));
  const keptAssets = (Array.isArray(doc.assets) ? doc.assets : [])
    .filter((a): a is Obj => isObj(a) && assets.has(str(a.id) ?? ""))
    .map((a) => pick(a, ["id", "path"]));
  const keptMarkers = (Array.isArray(doc.markers) ? doc.markers : [])
    .filter((m): m is Obj => isObj(m) && markers.has(str(m.id) ?? ""))
    .map((m) => ({
      ...pick(m, ["id", "name"]),
      ...(typeof m.frame === "number" ? { frame: m.frame } : {}),
    }));
  // one without a name is told by its time
  const fps = isObj(doc.settings) ? doc.settings.fps : undefined;
  return {
    tracks: keptTracks,
    assets: keptAssets,
    ...(keptMarkers.length > 0
      ? { markers: keptMarkers, ...(typeof fps === "number" ? { settings: { fps } } : {}) }
      : {}),
  };
}
