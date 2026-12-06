/**
 * Whether a component's or modifier's props are fully described: each has a title and a
 * description, and each number a unit. Defining one only refuses words that are wrong (a unit
 * outside the list, seconds for time), so a project's own components load without them; Kinetic's
 * built-ins are held to these by a guard test (packages/engine/test/metadata.test.ts), as
 * operations are held to `aboutProblems`. The Inspector, the generated docs and agents read the
 * same words.
 */
import type { ComponentDef } from "./component.js";
import type { ModifierDef } from "./modifiers/define.js";
import type { PropDef } from "./props.js";
import { UNIT_WORDS } from "./units.js";

/** One line per gap in `props`' words, each starting with `owner`. An object's fields count too, named by their path. */
export function propMetadataProblems(owner: string, props: Record<string, PropDef>): string[] {
  const out: string[] = [];
  const walk = (path: string, d: PropDef): void => {
    const at = `${owner}: prop "${path}"`;
    if (!d.meta.title) out.push(`${at} has no title`);
    if (!d.meta.description) out.push(`${at} has no description`);
    if ((d.kind === "number" || d.kind === "int") && !d.meta.unit)
      out.push(`${at} has no unit (one of: ${UNIT_WORDS.join(", ")})`);
    if (d.kind === "object" && d.shape)
      for (const [k, sub] of Object.entries(d.shape)) walk(`${path}.${k}`, sub);
  };
  for (const [k, d] of Object.entries(props)) walk(k, d);
  return out;
}

// biome-ignore lint/suspicious/noExplicitAny: any component, whatever its props
export function componentMetadataProblems(def: ComponentDef<any>): string[] {
  return propMetadataProblems(`Component "${def.name}"`, def.props);
}

// biome-ignore lint/suspicious/noExplicitAny: any modifier, whatever its props
export function modifierMetadataProblems(def: ModifierDef<any>): string[] {
  return propMetadataProblems(`Modifier "${def.type}"`, def.props);
}
