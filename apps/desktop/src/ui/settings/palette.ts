/**
 * One palette entry (Ctrl+K) per setting that has a row in the Settings dialog: its title, in the
 * Settings group, palette only (`menu: false`); running it opens Settings on that setting with
 * the keyboard in its control. The entries follow the registry: an extension's setting adds its
 * entry when it registers and takes it away when it goes. A setting whose words are gone (no row)
 * or whose section is on the Project tab while no project is open is not offered.
 */

import { currentLocale } from "../../shared/strings/index.js";
import { openSettings } from "../commands/overlays.js";
import { type Command, type CommandCategory, registerCommand } from "../commands/registry.js";
import { extensionText } from "../extension-api/host.js";
import { listSections, listSettings, subscribeSettings } from "./registry.js";
import { fromExtension, hasRow, keyText } from "./text.js";

/** The palette entry's command id of a setting. */
export function settingCommandId(settingId: string): string {
  return `settings.open.${settingId}`;
}

/** Whether a setting has a row in a shown section; `projectOpen` for the Project tab's. */
function offered(id: string, projectOpen: () => boolean): boolean {
  const def = listSettings().find((d) => d.id === id);
  if (!def || !hasRow(def)) return false;
  const section = listSections().find((s) => s.id === def.section);
  if (!section || extensionText(section.title) === undefined) return false;
  return section.tab !== "project" || projectOpen();
}

/**
 * How many offered settings have each title. The palette reads every entry's detail in one
 * render, so the count is built once and kept for the rest of that task (dropped in a
 * microtask), or until the settings, the sections, the open project or the language change.
 */
let titleCounts: { key: readonly unknown[]; counts: Map<string, number> } | undefined;
function titleCountsNow(projectOpen: () => boolean): Map<string, number> {
  const key = [listSettings(), listSections(), projectOpen(), currentLocale()];
  if (titleCounts?.key.every((k, i) => k === key[i])) return titleCounts.counts;
  const counts = new Map<string, number>();
  for (const d of listSettings())
    if (offered(d.id, projectOpen)) {
      const title = keyText(d.title);
      counts.set(title, (counts.get(title) ?? 0) + 1);
    }
  if (!titleCounts) queueMicrotask(() => (titleCounts = undefined));
  titleCounts = { key, counts };
  return counts;
}

/** The section's title, when the entry needs it to be told apart (see `entry`). */
function detailOf(id: string, projectOpen: () => boolean): string | undefined {
  const def = listSettings().find((d) => d.id === id);
  if (!def) return undefined;
  const title = keyText(def.title);
  const mine = offered(id, projectOpen) ? 1 : 0;
  const twin = (titleCountsNow(projectOpen).get(title) ?? 0) > mine;
  if (!twin && !fromExtension(def)) return undefined;
  const section = listSections().find((s) => s.id === def.section);
  return section ? keyText(section.title) : undefined;
}

interface Options {
  /** The palette group the entries are in (Settings). */
  category: CommandCategory;
  /** Whether a project is open (the Project tab's settings need one). */
  projectOpen: () => boolean;
}

function entry(id: string, { category, projectOpen }: Options): Command {
  return {
    id: settingCommandId(id),
    // read when shown: the language and the extension's words can change
    get title() {
      const def = listSettings().find((d) => d.id === id);
      return def ? keyText(def.title) : "";
    },
    // its section, when the title alone can't tell it apart: an extension added it, or another
    // offered setting has the same title
    get detail() {
      return detailOf(id, projectOpen);
    },
    category,
    menu: false,
    when: () => offered(id, projectOpen),
    run: () => openSettings({ settingId: id }),
  };
}

/**
 * Registers the entries and keeps them in step with the registry; returns a function that removes
 * them.
 */
export function registerSettingCommands(options: Options): () => void {
  const offs = new Map<string, () => void>();
  const sync = () => {
    const wanted = new Set(
      listSettings()
        .filter(hasControl)
        .map((d) => d.id),
    );
    for (const [id, off] of offs)
      if (!wanted.has(id)) {
        off();
        offs.delete(id);
      }
    for (const id of wanted) if (!offs.has(id)) offs.set(id, registerCommand(entry(id, options)));
  };
  sync();
  const unsubscribe = subscribeSettings(sync);
  return () => {
    unsubscribe();
    for (const off of offs.values()) off();
    offs.clear();
  };
}

/** A setting kind that can have a row (json has none): it gets an entry, shown while `offered`. */
function hasControl(def: { kind: { type: string } }): boolean {
  return def.kind.type !== "json";
}
