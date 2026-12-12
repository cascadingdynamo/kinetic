/** Per-value interpolation for the Inspector and Timeline. A custom component
    may become known after the document has already loaded. */
import { getModifier, PROP_KIND_TRAITS, type PropKind } from "@kinetic/engine";
import { createOperationContext, registryOf } from "@kinetic/project";
import { type ValueInterp, valueIn } from "./keyframes.js";

export function interpolationOf(kind: PropKind): ValueInterp {
  const interp = PROP_KIND_TRAITS[kind].interp;
  return interp === "none" ? "discrete" : interp;
}

/** Bind one component table to a draw or command. Unknown props still have visitable keys. */
export function keySchema(table: Parameters<typeof createOperationContext>[0]) {
  const components = registryOf(createOperationContext(table));
  return (
    clip: Readonly<Record<string, unknown>>,
    path: readonly string[],
  ): ValueInterp | undefined => {
    if (path[0] === "transform") return "number";
    const modifier = path[0] === "modifiers";
    const type =
      modifier && path[1] !== undefined
        ? valueIn(clip, ["modifiers", path[1], "type"])
        : clip.component;
    if (typeof type !== "string") return undefined;
    const props = modifier ? getModifier(type)?.props : components.get(type)?.props;
    const name = path[modifier ? 3 : 1];
    const def = props && name !== undefined && Object.hasOwn(props, name) ? props[name] : undefined;
    return def ? interpolationOf(def.kind) : undefined;
  };
}
