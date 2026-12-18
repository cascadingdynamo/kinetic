/**
 * What the render worker makes of a component bundle once it is imported: the components, and a
 * problem for each one it leaves out. Apart from the worker so a test runs real component code
 * through it without a window. Whatever component code says or names is a value in these
 * sentences (`quoted`), never a sentence of its own.
 */
import {
  BUILTIN_COMPONENTS,
  type ComponentDef,
  ComponentDefError,
  defineComponent,
  propProblem,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import type { Problem } from "@kinetic/project";

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The bundle's rejected definitions: only these are markers, not an export shaped like one. */
const invalid = new WeakMap<object, Sentence>();

/**
 * defineComponent for component bundles: a rejected definition (bad name, a prop that is not
 * p.*()) must not stop the whole bundle from loading, so it becomes a marker that `componentsOf`
 * reports as a problem, and only that component is left out. Only Kinetic's own check writes the
 * sentence; anything else the definition throws (a getter, say) is component code's, quoted.
 */
export function defineComponentInBundle(def: Parameters<typeof defineComponent>[0]): unknown {
  try {
    return defineComponent(def);
  } catch (e) {
    const marker = {};
    invalid.set(
      marker,
      e instanceof ComponentDefError
        ? e.said
        : say`A component's definition failed: ${quoted(messageOf(e))}`,
    );
    return marker;
  }
}

/** The problem of a bundle that throws as it loads. */
export const loadFailed = (e: unknown): Problem => ({
  severity: "error",
  code: "component-build",
  message: say`Component code failed to load: ${quoted(messageOf(e))}`,
  path: [],
});

/** Why `v` is not a usable component (re-checked: the export may not come from defineComponent). */
function componentProblem(v: unknown): Sentence | undefined {
  const o = v as { name?: unknown; draw?: unknown; props?: unknown; bounds?: unknown } | null;
  if (
    typeof o?.name !== "string" ||
    typeof o.draw !== "function" ||
    typeof o.props !== "object" ||
    o.props === null
  ) {
    return say`A component file's default export is not a defineComponent(...) result`;
  }
  if (o.bounds !== undefined && typeof o.bounds !== "function") {
    return say`Component ${quoted(o.name)}: bounds must be a function`;
  }
  for (const [key, pd] of Object.entries(o.props)) {
    const why = propProblem(key, pd);
    if (why) return say`Component ${quoted(o.name)}: ${why}`;
  }
  return undefined;
}

/** The components of an imported bundle `mod`, built-ins first; a problem for each left out. */
export function componentsOf(mod: { default?: unknown; files?: unknown }, problems: Problem[]) {
  // biome-ignore lint/suspicious/noExplicitAny: registry holds components of heterogeneous prop types
  const registry = new Map<string, ComponentDef<any>>(BUILTIN_COMPONENTS);
  const sources = new Map<string, string>();
  const defs = Array.isArray(mod.default) ? (mod.default as unknown[]) : [];
  const files = Array.isArray(mod.files) ? (mod.files as unknown[]) : [];
  for (const [i, exported] of defs.entries()) {
    const file = typeof files[i] === "string" ? { file: files[i] as string } : {};
    const why =
      (typeof exported === "object" && exported !== null ? invalid.get(exported) : undefined) ??
      componentProblem(exported);
    if (why !== undefined) {
      problems.push({
        severity: "error",
        code: "component-build",
        message: say`${why}; the component was left out, its clips draw placeholders`,
        path: [],
        ...file,
      });
      continue;
    }
    const def = exported as ComponentDef<unknown>;
    const previous = sources.get(def.name);
    if (previous || BUILTIN_COMPONENTS.has(def.name)) {
      problems.push({
        severity: "warning",
        code: "component-build",
        message: previous
          ? say`Component ${quoted(def.name)} replaces the export from ${quoted(previous)}. Rename one component to use both.`
          : say`Project component ${quoted(def.name)} replaces the built-in component of the same name`,
        ...file,
        path: [],
      });
    }
    registry.set(def.name, def);
    if (file.file) sources.set(def.name, file.file);
    else sources.delete(def.name);
  }
  return { components: registry, sources };
}
