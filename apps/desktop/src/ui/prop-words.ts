/**
 * The words of a prop and of a modifier as the Inspector shows them (Task 30): the one place that
 * decides them, read by extensions through `api.words` (extension-api/host.ts).
 *
 * - A built-in component's prop, and a modifier's: its strings key (`shared/strings/engine-words.ts`
 *   derives it) in the current language, then the engine's English, then the prop's name.
 * - A project component's prop: the words its code declares, the user's own text, shown as
 *   written (never translated, never a built-in's key); then the prop's name.
 *
 * A name means what the operations' lookup says (`registryOf`, over the page's component table
 * from the Preview worker's description): a project component named like a built-in shows its own
 * words once described (#254), the props an edit accepts; before that a built-in's name shows the
 * built-in's and any other name the prop's name.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type PropDef } from "@kinetic/engine";
import { registryOf } from "@kinetic/project";
import {
  LIST_ITEM,
  modifierSummaryKey,
  type PropWord,
  propWordKey,
  type WordsOwner,
} from "../shared/strings/engine-words.js";
import { en, type StringKey, t } from "../shared/strings/index.js";
import { pageComponents } from "./page-components.js";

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

/**
 * A code name as the Inspector shows a prop with no title of its own (review M6): its words in
 * Title Case, split at camelCase, `_` and `-` ("barGrowFrames" reads "Bar Grow Frames"); a run of
 * capitals stays one word ("HTMLColor" reads "HTML Color").
 */
export function keyTitle(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter((w) => w !== "")
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(" ");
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
function projectWords(def: PropDef | undefined, path: readonly string[]): Words {
  const m = def?.meta;
  return {
    ...(m?.title !== undefined ? { title: m.title } : fallbackTitle(nameOf(path))),
    ...(m?.description !== undefined ? { description: m.description } : {}),
    ...(m?.unit !== undefined ? { unit: m.unit } : {}),
  };
}

/** The words of a component's prop (`path` within its props). */
export function propWords(
  component: string,
  path: readonly string[],
  components = registryOf({ components: pageComponents() }),
): Words {
  const def = components.get(component);
  if (def !== undefined && def === BUILTIN_COMPONENTS.get(component))
    return builtInWords({ component }, def.props, path);
  return projectWords(at(def?.props, path), path);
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
