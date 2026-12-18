/**
 * What the render worker makes of a component bundle once it is imported: the components, and a
 * problem for each one it leaves out. Apart from the worker so a test runs real component code
 * through it without a window. Its problems are facts: the words are made where they are read.
 */
import {
  BUILTIN_COMPONENTS,
  type ComponentDef,
  ComponentDefError,
  defineComponent,
  propProblem,
} from "@kinetic/engine";
import type { WorkerProblem } from "./protocol.js";

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The bundle's rejected definitions: only these are markers, not an export shaped like one. */
const invalid = new WeakMap<object, WorkerProblem>();

/**
 * defineComponent for component bundles: a rejected definition (bad name, a prop that is not
 * p.*()) must not stop the whole bundle from loading, so it becomes a marker that `componentsOf`
 * reports as a problem, and only that component is left out. What it says is a text, never words:
 * component code ran before it (`shared/worker-words.ts`).
 */
export function defineComponentInBundle(def: Parameters<typeof defineComponent>[0]): unknown {
  try {
    return defineComponent(def);
  } catch (e) {
    const marker = {};
    invalid.set(
      marker,
      e instanceof ComponentDefError
        ? { form: "definition-refused", reason: messageOf(e) }
        : { form: "definition-failed", thrown: messageOf(e) },
    );
    return marker;
  }
}

/** The problem of a bundle that throws as it loads. */
export const loadFailed = (e: unknown): WorkerProblem => ({
  form: "load-failed",
  thrown: messageOf(e),
});

/** Why `v` is not a usable component (re-checked: the export may not come from defineComponent). */
function componentProblem(v: unknown): WorkerProblem | undefined {
  const o = v as { name?: unknown; draw?: unknown; props?: unknown; bounds?: unknown } | null;
  if (
    typeof o?.name !== "string" ||
    typeof o.draw !== "function" ||
    typeof o.props !== "object" ||
    o.props === null
  ) {
    return { form: "not-a-definition" };
  }
  if (o.bounds !== undefined && typeof o.bounds !== "function") {
    return { form: "bad-bounds", name: o.name };
  }
  for (const [key, pd] of Object.entries(o.props)) {
    const why = propProblem(key, pd);
    if (why) return { form: "bad-prop", name: o.name, reason: String(why) };
  }
  return undefined;
}

/** The components of an imported bundle `mod`, built-ins first; a problem for each left out. */
export function componentsOf(
  mod: { default?: unknown; files?: unknown },
  problems: WorkerProblem[],
) {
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
      problems.push({ ...why, ...file });
      continue;
    }
    const def = exported as ComponentDef<unknown>;
    const previous = sources.get(def.name);
    if (previous || BUILTIN_COMPONENTS.has(def.name)) {
      problems.push(
        previous
          ? { form: "replaces-export", name: def.name, previous, ...file }
          : { form: "replaces-builtin", name: def.name, ...file },
      );
    }
    registry.set(def.name, def);
    if (file.file) sources.set(def.name, file.file);
    else sources.delete(def.name);
  }
  return { components: registry, sources };
}
