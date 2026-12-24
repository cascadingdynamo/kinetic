/**
 * Where the page's history messages read names from (`history-names.ts`' `NameSource`): the
 * document shown, the open project's components, the settings registry's titles, the checks'
 * names and a label key's text (Kinetic's or a running extension's, `extensionText`). One place,
 * so the History rows, the conflict question and the Redo refusal name things alike.
 */

import { titleOfCheck } from "./checks/registry.js";
import { extensionText } from "./extension-api/host.js";
import type { NameSource } from "./history-names.js";
import { pageComponents } from "./page-components.js";
import { listSettings } from "./settings/registry.js";
import { keyText, valueText } from "./settings/text.js";
import { currentTimeFormat } from "./settings/time-format.js";
import { useStore } from "./store.js";

/** A project setting's title in the current language, or undefined for an id nothing declares. */
function settingTitle(id: string): string | undefined {
  const def = listSettings().find((d) => d.id === id);
  return def ? keyText(def.title) || undefined : undefined;
}

/** A project setting's value as Settings shows it. */
function settingValue(id: string, value: unknown): string | undefined {
  const def = listSettings().find((d) => d.id === id);
  return def ? valueText(def, value) || undefined : undefined;
}

/** The page's names, read from `doc` (default: the document shown), then from `earlier`
    documents for what `doc` lacks (a clip removed since). */
export function pageNames(
  doc: unknown = useStore.getState().project?.load.project,
  earlier: readonly unknown[] = [],
): NameSource {
  return {
    doc,
    earlier,
    components: pageComponents(),
    settingTitle,
    settingValue,
    checkTitle: titleOfCheck,
    keyText: extensionText,
    timeFormat: currentTimeFormat(),
  };
}
