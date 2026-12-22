import { t, type UiText, userText } from "./strings/index.js";

/** A value as text, unless it is empty or only spaces. */
export const textOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** An asset by its file's name, the way a folder shows it; its id when it has no path. */
export const assetName = (a: Readonly<Record<string, unknown>>): string =>
  textOf(a.path)?.split("/").at(-1) || String(a.id);

/** A component's name for a person, wherever it shows (the Add menu, a clip, the Inspector):
    Kinetic's own have words, a project's is its author's. */
export function componentName(name: string): UiText<"menu"> | UiText<"data"> {
  switch (name) {
    case "Text":
      return t("timeline.add.text");
    case "Caption":
      return t("timeline.add.caption");
    case "Rect":
      return t("timeline.add.rect");
    case "Gradient":
      return t("timeline.add.gradient");
    default:
      return userText(name);
  }
}

/** The Timeline, History and edit questions show an unnamed clip by its component's name
    or audio asset id. The clip id is the last resort. */
export function clipName(c: Readonly<Record<string, unknown>>): string {
  const component = textOf(c.component);
  return (
    textOf(c.name) ?? (component && componentName(component)) ?? textOf(c.asset) ?? String(c.id)
  );
}
