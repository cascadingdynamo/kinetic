/**
 * The words of a prop and of a modifier as the Inspector shows them (Task 30): the one place that
 * decides them, read by extensions through `api.words` (extension-api/host.ts).
 *
 * - A built-in component's prop, and a modifier's: its strings key (`shared/strings/engine-words.ts`
 *   derives it) in the current language, then the engine's English, then the prop's name.
 * - A project component's prop: the words its code declares, the user's own text, shown as
 *   written (never translated, never a built-in's key, also when it has a built-in's name); then
 *   the prop's name.
 *
 * Which components are built in comes from the page's description of the open project's
 * components (the Preview's worker, `setPageComponentInfo`); before one arrives, a built-in name
 * counts as built in.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type PropDef } from "@kinetic/engine";
import {
  LIST_ITEM,
  modifierSummaryKey,
  type PropWord,
  propWordKey,
  type WordsOwner,
} from "../shared/strings/engine-words.js";
import { en, type StringKey, t } from "../shared/strings/index.js";
import type { ComponentInfo, PropInfo } from "../worker/describe-components.js";

/** A prop's words: `title` always (the name when nothing else), the others when declared. */
export interface Words {
  title: string;
  description?: string;
  /** A unit word (`UNIT_WORDS`), numbers only. */
  unit?: string;
  /**
   * True when `title` is only the name asked about (no declared words, an unknown component,
   * modifier or prop): the caller's own text handed back, never words Kinetic vouches for.
   */
  fallback?: true;
}

/** A title that is only the name asked about. */
const fallbackTitle = (name: string): Words => ({ title: name, fallback: true });

let infos: Readonly<Record<string, ComponentInfo>> | null = null;

/** The open project's components as the Preview's worker described them (null: none, or they
    didn't build). */
export function setPageComponentInfo(info: Readonly<Record<string, ComponentInfo>> | null): void {
  infos = info;
}

const own = <T>(
  o: Readonly<Record<string, T>> | undefined,
  k: string | undefined,
): T | undefined => (o !== undefined && k !== undefined && Object.hasOwn(o, k) ? o[k] : undefined);

/** The node at `path` in a props tree: a list's item by `LIST_ITEM`, an object's field by name. */
function at<N extends { item?: N | undefined; shape?: Readonly<Record<string, N>> | undefined }>(
  props: Readonly<Record<string, N>> | undefined,
  path: readonly string[],
): N | undefined {
  let node = own(props, path[0]);
  for (const seg of path.slice(1)) {
    if (!node) return undefined;
    node = seg === LIST_ITEM && node.item ? node.item : own(node.shape, seg);
  }
  return node;
}

/** The text of a key in the current language when Kinetic has it, else `english`. */
function translated(key: string, english: string | undefined): string | undefined {
  if (english === undefined) return undefined;
  return Object.hasOwn(en, key) ? (t(key as StringKey) as string) : english;
}

/** A name to fall back on: the last segment that names a field. */
const nameOf = (path: readonly string[]): string =>
  [...path].reverse().find((s) => s !== LIST_ITEM) ?? path.at(-1) ?? "";

/** The words of the built-in def at `path`. */
function builtInWords(
  owner: WordsOwner,
  props: Readonly<Record<string, PropDef>> | undefined,
  path: readonly string[],
): Words {
  const d = at(props, path);
  const word = (w: PropWord) => translated(propWordKey(owner, path, w), d?.meta[w]);
  const description = word("description");
  const title = word("title");
  return {
    ...(title !== undefined ? { title } : fallbackTitle(nameOf(path))),
    ...(description !== undefined ? { description } : {}),
    ...(d?.meta.unit !== undefined ? { unit: d.meta.unit } : {}),
  };
}

/** The words of a project component's prop, as its code declares them. */
function projectWords(info: PropInfo | undefined, path: readonly string[]): Words {
  return {
    ...(info?.title !== undefined ? { title: info.title } : fallbackTitle(nameOf(path))),
    ...(info?.description !== undefined ? { description: info.description } : {}),
    ...(info?.unit !== undefined ? { unit: info.unit } : {}),
  };
}

/** The words of a component's prop (`path` within its props). */
export function propWords(component: string, path: readonly string[]): Words {
  const info = own(infos ?? undefined, component);
  const builtIn = info ? info.source === "builtin" : true;
  if (!builtIn) return projectWords(at(info?.props, path), path);
  const def = BUILTIN_COMPONENTS.has(component) ? BUILTIN_COMPONENTS.get(component) : undefined;
  return builtInWords({ component }, def?.props, path);
}

/** A modifier's words: its type as the title, its summary as the description. */
export function modifierWords(type: string): Words {
  const def = BUILTIN_MODIFIERS.has(type) ? BUILTIN_MODIFIERS.get(type) : undefined;
  const description = translated(modifierSummaryKey(type), def?.summary);
  return {
    ...(def ? { title: type } : fallbackTitle(type)),
    ...(description !== undefined ? { description } : {}),
  };
}

/** The words of a modifier's prop (`path` within its props). */
export function modifierPropWords(type: string, path: readonly string[]): Words {
  const def = BUILTIN_MODIFIERS.has(type) ? BUILTIN_MODIFIERS.get(type) : undefined;
  return builtInWords({ modifier: type }, def?.props, path);
}
