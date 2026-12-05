/**
 * The Templates registry (ADR 0013): the one list of what a new project can start from. The New
 * Project dialog lists whatever it holds and main makes a project from an entry by its source;
 * neither names a template. Shared code, no Node: the page and main read the same list.
 *
 * Built-ins have bare ids and are registered only by `registerBuiltInTemplates`; every other
 * template (later: an extension's, a user-saved or an imported one) has an `<owner>.<name>` id and
 * comes through `registerTemplate`, which returns the function that removes it.
 */
import { BUILTIN_TEMPLATES } from "./builtins.js";
import { isValidSize, SIZE_MAX, SIZE_MIN } from "./sizes.js";
import type { TemplateDef } from "./types.js";

export type { TemplateDef, TemplateSource } from "./types.js";

/** Shows the picker's search field once the registry holds more than this many templates. */
export const SEARCH_AFTER = 6;

/** `<owner>.<name>`: a lower-case owner, then one or more dotted parts. */
const OWNED_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+)+$/;
/** A built-in's bare id. */
const BARE_ID = /^[a-z][a-z0-9-]*$/;

const templates = new Map<string, TemplateDef>();
const listeners = new Set<() => void>();
let listed: readonly TemplateDef[] = [];

/** A listener that threw: reported (the page's error path), never stopping the others. */
function report(error: unknown): void {
  const reportError = (globalThis as { reportError?: (e: unknown) => void }).reportError;
  if (typeof reportError === "function") reportError(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}

function changed(): void {
  listed = Object.freeze([...templates.values()]);
  for (const l of [...listeners]) {
    try {
      l();
    } catch (e) {
      report(e);
    }
  }
}

/** A resource path inside the resource root: relative, `/`-separated, no empty or `..` part. */
function isResourcePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes(":")) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** Throws when `def` can't be a template; returns a frozen copy the caller can't change later. */
function checked(def: TemplateDef): TemplateDef {
  const { id } = def;
  if (templates.has(id)) throw new Error(`template ${id} is already registered`);
  const { width, height } = def.defaultSize;
  if (!isValidSize(width) || !isValidSize(height))
    throw new Error(
      `template ${id}: default size ${width} × ${height} must be whole, even and ${SIZE_MIN}–${SIZE_MAX}`,
    );
  const source = def.source;
  if (source.kind === "resource" && !isResourcePath(source.path))
    throw new Error(
      `template ${id}: resource path "${source.path}" must be relative and /-separated`,
    );
  if (source.kind !== "generated" && source.kind !== "resource")
    throw new Error(`template ${id}: unknown source kind`);
  return Object.freeze({
    ...def,
    defaultSize: Object.freeze({ width, height }),
    source: Object.freeze({ ...source }),
  });
}

function add(def: TemplateDef): () => void {
  const entry = checked(def);
  templates.set(entry.id, entry);
  changed();
  return () => {
    if (templates.get(entry.id) !== entry) return;
    templates.delete(entry.id);
    changed();
  };
}

/**
 * Adds a template with an `<owner>.<name>` id. Throws on an id already registered, a bare id
 * (built-ins only), a size that isn't whole, even and 16–7680, or a resource path outside the
 * resource root. The returned function removes it (an old one never removes a newer entry).
 */
export function registerTemplate(def: TemplateDef): () => void {
  if (!OWNED_ID.test(def.id))
    throw new Error(
      `template "${def.id}": an id is "<owner>.<name>" (bare ids are Kinetic's own templates)`,
    );
  return add(def);
}

/** Registers Kinetic's own templates (bare ids), once; a second call does nothing. */
export function registerBuiltInTemplates(): void {
  for (const def of BUILTIN_TEMPLATES) {
    if (templates.has(def.id)) continue;
    if (!BARE_ID.test(def.id)) throw new Error(`built-in template "${def.id}" needs a bare id`);
    add(def);
  }
}

/** Every template in registration order (built-ins first); the same array until the list changes. */
export function listTemplates(): readonly TemplateDef[] {
  return listed;
}

/** Calls `cb` after each change of the list; returns the function that stops it. */
export function subscribeTemplates(cb: () => void): () => void {
  const own = () => cb();
  listeners.add(own);
  return () => {
    listeners.delete(own);
  };
}

/** The template with this id, or undefined. */
export function getTemplate(id: string): TemplateDef | undefined {
  return templates.get(id);
}
