import { type ComponentTable, isProjectComponent } from "./component-table.js";
import { isObj } from "./names-before.js";
import { t, type UiText, userText } from "./strings/index.js";

/** A value as text, unless it is empty or only spaces. */
export const textOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

/** An asset by its file's name, the way a folder shows it; its id when it has no path. */
export const assetName = (a: Readonly<Record<string, unknown>>): string =>
  textOf(a.path)?.split("/").at(-1) || String(a.id);

/** A component's name for a person, wherever it shows (the Add menu, a clip, the Inspector):
    Kinetic's own have words, a project's is its author's, also when it is named like one of
    Kinetic's (`components`: the open project's table, null while it isn't known). */
export function componentName(
  name: string,
  components: ComponentTable | null = null,
): UiText<"menu"> | UiText<"data"> {
  if (isProjectComponent(components, name)) return userText(name);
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

/** A sound by its file in `assets`, else its id. */
function soundName(id: string, assets: unknown): string {
  const asset = Array.isArray(assets) ? assets.find((a) => isObj(a) && a.id === id) : undefined;
  return asset ? assetName(asset) : id;
}

/** The Timeline, History, drafts and edit questions show an unnamed clip by its component's name
    or its sound's file (`assets`: the document's). The asset's id, then the clip's, is the last
    resort. */
export function clipName(
  c: Readonly<Record<string, unknown>>,
  components: ComponentTable | null | undefined,
  assets: unknown,
): string {
  const component = textOf(c.component);
  const asset = textOf(c.asset);
  return (
    textOf(c.name) ??
    (component && componentName(component, components)) ??
    (asset && soundName(asset, assets)) ??
    String(c.id)
  );
}
