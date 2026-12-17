/**
 * Whether a component's or modifier's props are fully and rightly described: each has a title and
 * a description, each number a unit, and no word measures time in seconds. Defining one refuses
 * only words of the wrong form (a unit outside the list, an empty title), so a project's own
 * components load without words, or with words about a clock's seconds hand; Kinetic's built-ins
 * are held to these by a guard test (packages/engine/test/metadata.test.ts), as operations are
 * held to `aboutProblems`. The Inspector, the generated docs and agents read the same words.
 */
import type { ComponentDef } from "./component.js";
import type { ModifierDef } from "./modifiers/define.js";
import type { PropDef } from "./props.js";
import { quoted } from "./quote.js";
import { measuresTimeInSeconds, UNIT_WORDS } from "./units.js";

const SECONDS = "measures time in seconds: Kinetic's time is whole frames";

/**
 * One line per gap in `props`' words, each starting with `owner`. An object's fields count too,
 * and so do the fields of a list's item object (the Inspector shows them as rows), named by path.
 */
export function propMetadataProblems(owner: string, props: Record<string, PropDef>): string[] {
  const out: string[] = [];
  const walk = (path: string, d: PropDef): void => {
    const at = `${owner}: prop ${quoted(path)}`;
    if (!d.meta.title) out.push(`${at} has no title`);
    if (!d.meta.description) out.push(`${at} has no description`);
    if ((d.kind === "number" || d.kind === "int") && !d.meta.unit)
      out.push(`${at} has no unit (one of: ${UNIT_WORDS.join(", ")})`);
    for (const k of ["title", "description"] as const) {
      const v = d.meta[k];
      if (v && measuresTimeInSeconds(v)) out.push(`${at}: its ${k} ${SECONDS}`);
    }
    const shape = d.kind === "list" ? d.item?.shape : d.shape;
    const base = d.kind === "list" ? `${path}.item` : path;
    if (shape) for (const [k, sub] of Object.entries(shape)) walk(`${base}.${k}`, sub);
  };
  for (const [k, d] of Object.entries(props)) walk(k, d);
  return out;
}

// biome-ignore lint/suspicious/noExplicitAny: any component, whatever its props
export function componentMetadataProblems(def: ComponentDef<any>): string[] {
  return propMetadataProblems(`Component ${quoted(def.name)}`, def.props);
}

// biome-ignore lint/suspicious/noExplicitAny: any modifier, whatever its props
export function modifierMetadataProblems(def: ModifierDef<any>): string[] {
  const owner = `Modifier ${quoted(def.type)}`;
  const out = measuresTimeInSeconds(def.summary) ? [`${owner}: its summary ${SECONDS}`] : [];
  return [...out, ...propMetadataProblems(owner, def.props)];
}
