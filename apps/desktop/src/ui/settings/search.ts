/**
 * Settings search (the dialog's search field). A query is words and filters, any order:
 * - a word matches a setting when it is part of its words: its title, description and option
 *   titles, in the current language and in English, its keywords, or its id; case-insensitive.
 *   Every word must match.
 * - `@changed`: only settings that differ from their default. `@restart`: only those that apply
 *   after a restart. `@ext:<owner>`: only that extension's settings; `@ext` alone, any
 *   extension's. Filters combine with each other and with words. Any other `@word` is a word.
 * Pure but for reading texts (`extensionText`, `englishText`), which a caller can replace.
 */
import { ownerOf } from "../../shared/settings/define.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { englishText, extensionText } from "../extension-api/host.js";

export interface Query {
  /** The words, as typed; each must match (case-insensitive). */
  words: string[];
  changed: boolean;
  restart: boolean;
  /** `@ext:<owner>` owners, as typed; "" stands for `@ext` alone (any extension). */
  owners: string[];
}

export function parseQuery(query: string): Query {
  const q: Query = { words: [], changed: false, restart: false, owners: [] };
  for (const token of query.trim().split(/\s+/)) {
    if (token === "") continue;
    if (/^@changed$/i.test(token)) q.changed = true;
    else if (/^@restart$/i.test(token)) q.restart = true;
    else if (/^@ext$/i.test(token)) q.owners.push("");
    else if (/^@ext:./i.test(token)) q.owners.push(token.slice(5));
    else q.words.push(token);
  }
  return q;
}

/** True when the query has no words and no filters (the dialog is not searching). */
export function isEmptyQuery(query: string): boolean {
  return query.trim() === "";
}

/** The texts a key shows: the current language's and English. */
export function textsOf(key: string): string[] {
  return [extensionText(key), englishText(key)].filter((x): x is string => x !== undefined);
}

/**
 * A test for `word` anywhere in a text, case-insensitive (no case is changed: copy rules). The
 * word is plain text, never a pattern. Case-insensitive is the regex `iu` flags' simple case
 * folding: "ß" does not find "SS", and a dotted or dotless i is its own letter.
 */
function finder(word: string): RegExp {
  return new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
}

/** True when `a` and `b` are the same word but for case. */
function sameWord(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

/** Every text a setting can be found by. */
function haystack(def: AnySettingDef, texts: (key: string) => readonly string[]): string[] {
  const keys = [def.title, ...(def.description ? [def.description] : [])];
  const names: string[] = [];
  if (def.kind.type === "enum")
    for (const o of def.kind.options) {
      if (o.title !== undefined) keys.push(o.title);
      else names.push(o.name);
    }
  return [...keys.flatMap((k) => texts(k)), ...names, ...(def.keywords ?? []), def.id];
}

/** True when every word of `words` is in one of `texts` (case-insensitive). */
export function matchesWords(words: readonly string[], texts: readonly string[]): boolean {
  return matchesFinders(words.map(finder), texts);
}

/** Whether `query` finds a row that is no setting (a video fact, an action) by its words. No
    filter finds one: it is never "changed", applied after a restart or an extension's. */
export function findsText(query: string, texts: readonly string[]): boolean {
  const q = parseQuery(query);
  if (q.changed || q.restart || q.owners.length > 0) return false;
  return matchesWords(q.words, texts);
}

/** True when every finder finds something in one of `texts`. */
function matchesFinders(finders: readonly RegExp[], texts: readonly string[]): boolean {
  return finders.every((re) => texts.some((x) => re.test(x)));
}

/**
 * The settings of `defs` the query finds, in their order, and how many in each section.
 * `state.texts` replaces how a key's texts are read (tests).
 */
export function searchSettings(
  query: string,
  defs: readonly AnySettingDef[],
  state: { isChanged(id: string): boolean; texts?: (key: string) => readonly string[] },
): { ids: string[]; perSection: Record<string, number> } {
  const q = parseQuery(query);
  const texts = state.texts ?? textsOf;
  // each word's finder, made once per query
  const finders = q.words.map(finder);
  const ids: string[] = [];
  const perSection: Record<string, number> = {};
  for (const def of defs) {
    if (q.changed && !state.isChanged(def.id)) continue;
    if (q.restart && def.applies !== "restart") continue;
    if (q.owners.length > 0) {
      const owner = ownerOf(def.id);
      if (owner === "kinetic" || !q.owners.every((o) => o === "" || sameWord(o, owner))) continue;
    }
    if (finders.length > 0 && !matchesFinders(finders, haystack(def, texts))) continue;
    ids.push(def.id);
    perSection[def.section] = (perSection[def.section] ?? 0) + 1;
  }
  return { ids, perSection };
}
