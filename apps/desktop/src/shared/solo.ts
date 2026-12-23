/**
 * Solo (#55): what the Preview shows and plays while tracks are soloed. Solo is this computer's
 * view of one project (the project-local setting `kinetic.timeline.solo`, in
 * `.kinetic/prefs.json`): never in project.json, never an undo entry, never in an export, which
 * reads project.json alone. A frame saved from the app is what the Preview shows, so solo counts
 * there. Each kind solos on its own: while any visual track is soloed, only the soloed visual
 * tracks draw; while any audio track is soloed, only the soloed audio tracks play. A soloed track
 * that is hidden or muted stays hidden or muted: if it is the only soloed track of its kind, the
 * Preview draws (or plays) no track of that kind at all, as Premiere does.
 * The reason is never left unsaid: each silenced track's header names the solo (`silencedBy`),
 * and the status bar's solo badge counts the soloed tracks (`soloedTracks`).
 *
 * Plain functions over the document, shared by the Preview (`soloView`) and the Timeline's
 * headers (`trackShown`), so both read solo the same way.
 */

type TrackLike = {
  id?: unknown;
  name?: unknown;
  kind?: unknown;
  hidden?: unknown;
  muted?: unknown;
};

/** A track's name as the Timeline shows it: its id when it has none. */
const nameOf = (t: TrackLike): string =>
  typeof t.name === "string" && t.name !== "" ? t.name : String(t.id);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Which kinds have a soloed track among `tracks`. */
function soloKinds(tracks: readonly unknown[], solo: ReadonlySet<string>): Set<unknown> {
  const kinds = new Set<unknown>();
  for (const t of tracks)
    if (isObj(t) && typeof t.id === "string" && solo.has(t.id)) kinds.add(t.kind);
  return kinds;
}

/**
 * `doc` as the Preview draws it with `solo` (track ids): each track that solo silences gets
 * `hidden: true` (visual) or `muted: true` (audio), as the engine already skips those. The same
 * object when solo changes nothing; `doc` itself is never changed.
 */
export function soloView(doc: unknown, solo: readonly string[]): unknown {
  if (solo.length === 0 || !isObj(doc) || !Array.isArray(doc.tracks)) return doc;
  const ids = new Set(solo);
  const kinds = soloKinds(doc.tracks, ids);
  if (kinds.size === 0) return doc;
  let changed = false;
  const tracks = doc.tracks.map((t: unknown) => {
    if (!isObj(t) || !kinds.has(t.kind) || (typeof t.id === "string" && ids.has(t.id))) return t;
    const flag = t.kind === "audio" ? "muted" : "hidden";
    if (t[flag] === true) return t;
    changed = true;
    return { ...t, [flag]: true };
  });
  return changed ? { ...doc, tracks } : doc;
}

/**
 * Whether the Preview draws (a visual track) or plays (an audio one) `track` among `tracks` with
 * `solo`: not hidden or muted, and soloed or its kind has no soloed track.
 */
export function trackShown(
  track: TrackLike,
  tracks: readonly TrackLike[],
  solo: readonly string[],
): boolean {
  if (track.hidden === true || track.muted === true) return false;
  if (solo.length === 0) return true;
  const ids = new Set(solo);
  if (typeof track.id === "string" && ids.has(track.id)) return true;
  return !soloKinds(tracks, ids).has(track.kind);
}

/**
 * The soloed tracks among `tracks` (ids in `solo` no track has are left out: they solo nothing),
 * in track order, each with its name as the Timeline shows it. The status bar's badge counts and
 * names these.
 */
export function soloedTracks(
  tracks: readonly TrackLike[],
  solo: readonly string[],
): { id: string; name: string }[] {
  if (solo.length === 0) return [];
  const ids = new Set(solo);
  return tracks
    .filter((t): t is TrackLike & { id: string } => typeof t.id === "string" && ids.has(t.id))
    .map((t) => ({ id: t.id, name: nameOf(t) }));
}

/**
 * The names of the soloed tracks that keep `track` out of the Preview (the soloed tracks of its
 * kind, when it isn't one of them); empty when solo leaves it alone. The header says it, so a
 * track silenced by another's solo is never shown by colour alone.
 */
export function silencedBy(
  track: TrackLike,
  tracks: readonly TrackLike[],
  solo: readonly string[],
): string[] {
  if (solo.length === 0 || (typeof track.id === "string" && solo.includes(track.id))) return [];
  return soloedTracks(
    tracks.filter((t) => t.kind === track.kind),
    solo,
  ).map((t) => t.name);
}
