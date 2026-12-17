/** A value as text, unless it is empty or only spaces. */
export const textOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** A clip's shown name, in the Timeline and in a question to the user: its own, else its component
    or (an audio clip) its asset's id, else its id. */
export const clipName = (c: Readonly<Record<string, unknown>>): string =>
  textOf(c.name) ?? textOf(c.component) ?? textOf(c.asset) ?? String(c.id);
