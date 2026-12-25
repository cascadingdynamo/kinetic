/** A selected clip of project.json (unvalidated: its members are read with care). */
export interface SelectedClip {
  clip: Readonly<Record<string, unknown>> & { id: string };
  /** On a visual track: it draws (a transform, a component, modifiers). */
  visual: boolean;
  /** An explicitly locked track refuses edits. */
  locked?: true;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The clips `ids` names, in the selection's order; ids not in the document are left out. */
export function selectedClips(doc: unknown, ids: readonly string[]): SelectedClip[] {
  if (!isRecord(doc) || !Array.isArray(doc.tracks)) return [];
  const wanted = new Set(ids);
  const found = new Map<string, SelectedClip>();
  for (const t of doc.tracks) {
    if (!isRecord(t) || !Array.isArray(t.clips)) continue;
    for (const c of t.clips)
      if (isRecord(c) && typeof c.id === "string" && wanted.delete(c.id))
        found.set(c.id, {
          clip: c as SelectedClip["clip"],
          visual: t.kind === "visual",
          ...(t.locked === true ? { locked: true as const } : {}),
        });
  }
  return ids.flatMap((id) => {
    const c = found.get(id);
    return c ? [c] : [];
  });
}
