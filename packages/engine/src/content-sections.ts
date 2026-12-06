/**
 * What the Inspector shows of a clip, as data (ADR 0015, `docs/decisions/0015-clip-sources.md`):
 * the one place that asks a clip's source and its modifiers which values they have. The Inspector,
 * the API and later the MCP tools read these and never look up `clip.component` themselves, so a
 * second clip source adds a case here and leaves them alone.
 *
 * Pure and synchronous, with no window: the CLI and the MCP server can call it as the app does.
 * Each field is a value path (where `editValue` and the value operations write) and the registry's
 * own `PropDef` (kind, limits, words, nested `shape` and `item`). An object prop or a list is one
 * field: a value path names a whole prop, and its fields and items are read from the def.
 */
import type { ModifierRegistry } from "./modifiers/define.js";
import type { PropDef } from "./props.js";

export interface ContentField {
  /** `["props", name]` or `["modifiers", id, "props", name]`. */
  readonly path: readonly string[];
  readonly def: PropDef;
}

export interface ContentSection {
  /** `"component"` for a component clip's content; a modifier's id for its section. */
  readonly id: string;
  /** The component's name, or the modifier's type. */
  readonly title: string;
  /** False when no registry knows it (an unknown component or modifier): no fields then. */
  readonly known: boolean;
  readonly fields: readonly ContentField[];
}

/** The components a clip's content is looked up in: name to props, the caller's precedence. */
export interface ContentRegistries {
  readonly components: ReadonlyMap<string, { readonly props: Readonly<Record<string, PropDef>> }>;
}

function section(
  id: string,
  title: string,
  props: Readonly<Record<string, PropDef>> | undefined,
  base: readonly string[],
): ContentSection {
  const fields = Object.keys(props ?? {}).map((name) =>
    Object.freeze({
      path: Object.freeze([...base, name]),
      def: (props as Record<string, PropDef>)[name] as PropDef,
    }),
  );
  return Object.freeze({ id, title, known: props !== undefined, fields: Object.freeze(fields) });
}

/** A map's entry, never a member of its prototype (a name such as "constructor"). */
function lookup<T>(map: ReadonlyMap<string, T>, key: string): T | undefined {
  return map.has(key) ? map.get(key) : undefined;
}

/**
 * The content sections of a visual clip: for a component clip (the only source today) one
 * section titled by the component, a field per prop in its declared order.
 */
export function clipContentSections(
  clip: { readonly component: string },
  registries: ContentRegistries,
): readonly ContentSection[] {
  const def = lookup(registries.components, clip.component);
  return Object.freeze([section("component", clip.component, def?.props, ["props"])]);
}

/**
 * One section per modifier of the clip, in its order: titled by type, fields at its value paths.
 * Section ids are unique: a repeated modifier id (a malformed project; validation reports it) gives
 * one section, the first, which is the one an edit by that id finds.
 */
export function clipModifierSections(
  clip: {
    readonly modifiers?: ReadonlyArray<{ readonly id: string; readonly type: string }>;
  },
  modifiers: ModifierRegistry,
): readonly ContentSection[] {
  const seen = new Set<string>();
  const unique = (clip.modifiers ?? []).filter((m) => !seen.has(m.id) && seen.add(m.id));
  return Object.freeze(
    unique.map((m) =>
      section(m.id, m.type, lookup(modifiers, m.type)?.props, ["modifiers", m.id, "props"]),
    ),
  );
}
