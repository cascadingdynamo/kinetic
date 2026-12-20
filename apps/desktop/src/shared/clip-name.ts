/** A value as text, unless it is empty or only spaces. */
export const textOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** The Timeline, History and edit questions show an unnamed clip by its component
    or audio asset id. The clip id is the last resort. */
export const clipName = (c: Readonly<Record<string, unknown>>): string =>
  textOf(c.name) ?? textOf(c.component) ?? textOf(c.asset) ?? String(c.id);
