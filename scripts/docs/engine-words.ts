/**
 * The strings areas of the built-in components' and modifiers' words (Task 50). The engine holds
 * them as plain English (PropMeta title and description, a modifier's summary) and stays their one
 * source; these areas put them in `en` under keys the Inspector derives, so the copy lint, the
 * en-GB check, the key-usage check and the language files cover them like any key. Written by
 * `npm run docs:gen`; `npm run docs:check` fails when one is stale.
 *
 * Keys: `components.<Name>.<prop>.title` (label) and `.description` (tooltip), object fields by
 * path (`<prop>.<field>`, a list's item object `<prop>.item.<field>`); `modifiers.<Type>.summary`
 * (description) and `modifiers.<Type>.<prop>.title|description`. They are derived only in
 * `apps/desktop/src/shared/strings/engine-words.ts`, which the app reads them with too.
 *
 * A generated area deleted or broken by hand (so the strings, and with them this script's own
 * imports, no longer load): `git checkout` the file to get the last good one back, then run
 * `npm run docs:gen` to write it fresh.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type PropDef } from "@kinetic/engine";
import {
  LIST_ITEM,
  modifierSummaryKey,
  propWordKey,
  type WordsOwner,
} from "../../apps/desktop/src/shared/strings/engine-words.ts";

interface Entry {
  key: string;
  text: string;
  slot: "label" | "tooltip" | "description";
  note: string;
}

function propEntries(of: WordsOwner, owner: string, props: Record<string, PropDef>): Entry[] {
  const out: Entry[] = [];
  const walk = (path: string[], d: PropDef): void => {
    const what = `the ${path.join(".")} prop of the built-in ${owner}`;
    if (d.meta.title)
      out.push({
        key: propWordKey(of, path, "title"),
        text: d.meta.title,
        slot: "label",
        note: `Inspector field label: ${what}.`,
      });
    if (d.meta.description)
      out.push({
        key: propWordKey(of, path, "description"),
        text: d.meta.description,
        slot: "tooltip",
        note: `Inspector tooltip: what ${what} does.`,
      });
    const shape = d.kind === "list" ? d.item?.shape : d.shape;
    const base = d.kind === "list" ? [...path, LIST_ITEM] : path;
    if (shape) for (const [k, sub] of Object.entries(shape)) walk([...base, k], sub);
  };
  for (const [k, d] of Object.entries(props)) walk([k], d);
  return out;
}

function entries(kind: "components" | "modifiers"): Entry[] {
  if (kind === "components")
    return [...BUILTIN_COMPONENTS.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((c) => propEntries({ component: c.name }, `${c.name} component`, c.props));
  return [...BUILTIN_MODIFIERS.values()]
    .sort((a, b) => a.type.localeCompare(b.type))
    .flatMap((m) => [
      {
        key: modifierSummaryKey(m.type),
        text: m.summary,
        slot: "description" as const,
        note: `What the built-in ${m.type} modifier does: its Inspector tooltip.`,
      },
      ...propEntries({ modifier: m.type }, `${m.type} modifier`, m.props),
    ]);
}

const NAMES = { components: "engineComponents", modifiers: "engineModifiers" } as const;

/** The area file's source, as Biome formats it (each entry expanded, so it stays stable). */
export function engineWordsArea(kind: "components" | "modifiers"): string {
  const q = (s: string) => JSON.stringify(s);
  const rows = entries(kind).flatMap((e) => [
    `  ${q(e.key)}: {`,
    `    text: ${q(e.text)},`,
    `    slot: ${q(e.slot)},`,
    `    note: ${q(e.note)},`,
    "  },",
  ]);
  return [
    'import type { StringEntry } from "../types.js";',
    "",
    `/** English strings, area: the built-in ${kind}' words, from the engine (scripts/docs/engine-words.ts). */`,
    `export const ${NAMES[kind]} = {`,
    ...rows,
    "} as const satisfies Record<string, StringEntry>;",
    "",
  ].join("\n");
}
