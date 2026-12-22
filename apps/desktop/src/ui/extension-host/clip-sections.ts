/**
 * `api.project.clipSections` (M3 Task 30B): what the Inspector shows of a clip, as the extension
 * API's frozen plain data. The sections come from the engine (`clipContentSections`,
 * `clipModifierSections`, ADR 0015), over the components the operations know (`registryOf` over
 * the page's table from the Preview's worker: a project component named like a built-in wins), so
 * a field is exactly what an edit accepts. Every field's words come from the one words helper
 * (`ui/prop-words.ts`), the same as `api.words`.
 */
import {
  BUILTIN_MODIFIERS,
  type ContentSection,
  clipContentSections,
  clipModifierSections,
  type PropDef,
} from "@kinetic/engine";
import { createOperationContext, registryOf } from "@kinetic/project";
import { componentName } from "../../shared/clip-name.js";
import { LIST_ITEM } from "../../shared/strings/engine-words.js";
import type {
  ApiClipSections,
  ApiField,
  ApiJson,
  ApiPropDef,
  ApiPropKind,
  ApiSection,
  ApiWords,
} from "../extension-api/index.js";
import {
  keyTitle,
  modifierPropWords,
  modifierWords,
  propWords,
  type Words,
} from "../prop-words.js";

/** A prop with no title of its own shows its code name in Title Case (review M6). */
const shownTitle = (w: Words): Words => (w.fallback ? { ...w, title: keyTitle(w.title) } : w);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A default as plain JSON (a project component's comes from its code). */
function json(v: unknown): ApiJson {
  try {
    const s = JSON.stringify(v);
    return s === undefined ? null : (JSON.parse(s) as ApiJson);
  } catch {
    return null;
  }
}

/** A prop's words at `path` within its owner's props. */
type WordsAt = (path: readonly string[]) => Words;

function propDefOf(
  d: PropDef,
  path: readonly string[],
  wordsAt: WordsAt,
  own: (w: Words) => ApiWords,
): ApiPropDef {
  const m = d.meta;
  const shape = d.kind === "object" && d.shape ? d.shape : undefined;
  return {
    kind: d.kind as ApiPropKind,
    animatable: d.animatable,
    default: json(d.default),
    words: own(shownTitle(wordsAt(path))),
    ...(typeof m.min === "number" ? { min: m.min } : {}),
    ...(typeof m.max === "number" ? { max: m.max } : {}),
    ...(typeof m.step === "number" ? { step: m.step } : {}),
    ...(Array.isArray(m.options) ? { options: [...m.options] } : {}),
    ...(typeof m.multiline === "boolean" ? { multiline: m.multiline } : {}),
    ...(m.assetKind !== undefined ? { assetKind: m.assetKind } : {}),
    ...(d.kind === "list" && d.item
      ? { item: propDefOf(d.item, [...path, LIST_ITEM], wordsAt, own) }
      : {}),
    ...(shape
      ? {
          shape: Object.fromEntries(
            Object.keys(shape).map((k) => [
              k,
              propDefOf(shape[k] as PropDef, [...path, k], wordsAt, own),
            ]),
          ),
        }
      : {}),
  };
}

/** `base`: how many path segments come before the prop's name (`props`; `modifiers, id, props`):
    a field's words are asked by its place in its owner's props. */
function sectionOf(
  s: ContentSection,
  base: number,
  title: Words,
  wordsAt: WordsAt,
  own: (w: Words) => ApiWords,
): ApiSection {
  const fields: ApiField[] = s.fields.map((f) => ({
    path: [...f.path],
    ...propDefOf(f.def, f.path.slice(base), wordsAt, own),
  }));
  return { id: s.id, words: own(title), known: s.known, fields };
}

/** The visual clip `clipId` of the store's (unvalidated) project.json, or undefined. */
export function findVisualClip(
  project: unknown,
  clipId: unknown,
): Record<string, unknown> | undefined {
  if (typeof clipId !== "string" || !isObj(project) || !Array.isArray(project.tracks))
    return undefined;
  for (const t of project.tracks) {
    if (!isObj(t) || !Array.isArray(t.clips)) continue;
    for (const c of t.clips) {
      if (isObj(c) && c.id === clipId) return t.kind === "visual" ? c : undefined;
    }
  }
  return undefined;
}

/**
 * The sections of `clip` (a visual clip of project.json) as the API gives them, not yet frozen.
 * `own` turns words into the owner's (remembering real ones, `ownWords`).
 */
export function clipSectionsOf(
  clip: Record<string, unknown>,
  table: Parameters<typeof createOperationContext>[0],
  own: (w: Words) => ApiWords,
): ApiClipSections {
  const component = typeof clip.component === "string" ? clip.component : "";
  const components = registryOf(createOperationContext(table));
  const content = clipContentSections({ component }, { components }).map((s) =>
    sectionOf(
      s,
      1,
      // a component's name is words Kinetic vouches for only when it knows the component
      s.known ? { title: componentName(s.title, table) } : { title: s.title, fallback: true },
      (path) => propWords(component, path, components),
      own,
    ),
  );
  const mods = (Array.isArray(clip.modifiers) ? clip.modifiers : []).flatMap((m) =>
    isObj(m) && typeof m.id === "string" && typeof m.type === "string"
      ? [{ id: m.id, type: m.type }]
      : [],
  );
  const modifiers = clipModifierSections({ modifiers: mods }, BUILTIN_MODIFIERS).map((s) =>
    sectionOf(s, 3, modifierWords(s.title), (path) => modifierPropWords(s.title, path), own),
  );
  return { content, modifiers };
}
