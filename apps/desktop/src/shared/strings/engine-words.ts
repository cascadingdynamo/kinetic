/**
 * The keys of the built-in components' and modifiers' words (Task 50, Task 30): the one place such
 * a key is derived. The generator that writes them into `en` (`scripts/docs/engine-words.ts`) and
 * the app that reads them (`ui/prop-words.ts`) both call these, so the two can't disagree.
 *
 * - A prop of a built-in component: `components.<Name>.<path>.title` (a `label`) and
 *   `.description` (a `tooltip`).
 * - A modifier: `modifiers.<Type>.summary` (a `description`); its props
 *   `modifiers.<Type>.<path>.title|description`.
 *
 * `path` is the prop's place in its owner's props, one segment each: `["radius"]`; an object's
 * field `["shadow", "color"]`; the field of a list's item object `["points", "item", "x"]`.
 */

/** Whose prop: a built-in component by name, or a modifier by type. */
export type WordsOwner =
  | { readonly component: string; readonly modifier?: undefined }
  | { readonly modifier: string; readonly component?: undefined };

/** Which word of a prop. */
export type PropWord = "title" | "description";

/** The segment of a list's item object in a prop path. */
export const LIST_ITEM = "item";

const prefixOf = (owner: WordsOwner): string =>
  owner.modifier !== undefined ? `modifiers.${owner.modifier}` : `components.${owner.component}`;

/** The key of one word of a prop of a built-in component or modifier. */
export function propWordKey(owner: WordsOwner, path: readonly string[], word: PropWord): string {
  return `${prefixOf(owner)}.${path.join(".")}.${word}`;
}

/** The key of a modifier's summary. */
export function modifierSummaryKey(type: string): string {
  return `modifiers.${type}.summary`;
}
