/**
 * Where the page's history messages read names from (`history-names.ts`' `NameSource`): the
 * document shown, the open project's components and the settings registry's titles. One place,
 * so the History rows, the conflict question and the Redo refusal name things alike.
 */

import { pageComponents } from "./history.js";
import type { NameSource } from "./history-names.js";
import { listSettings } from "./settings/registry.js";
import { keyText } from "./settings/text.js";
import { useStore } from "./store.js";

/** A project setting's title in the current language, or undefined for an id nothing declares. */
function settingTitle(id: string): string | undefined {
  const def = listSettings().find((d) => d.id === id);
  return def ? keyText(def.title) || undefined : undefined;
}

/** The page's names, read from `doc` (default: the document shown), then from `earlier`
    documents for what `doc` lacks (a clip removed since). */
export function pageNames(
  doc: unknown = useStore.getState().project?.load.project,
  earlier: readonly unknown[] = [],
): NameSource {
  return { doc, earlier, components: pageComponents(), settingTitle };
}
