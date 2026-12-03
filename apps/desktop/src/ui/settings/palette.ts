/**
 * One palette entry (Ctrl+K) per setting that has a row in the Settings dialog: its title, in the
 * Settings group, palette only (`menu: false`); running it opens Settings on that setting with
 * the keyboard in its control. The entries follow the registry: an extension's setting adds its
 * entry when it registers and takes it away when it goes. A setting whose words are gone (no row)
 * or whose section is on the Project tab while no project is open is not offered.
 */
import { openSettings } from "../commands/overlays.js";
import { type Command, type CommandCategory, registerCommand } from "../commands/registry.js";
import { extensionText } from "../extension-api/host.js";
import { listSections, listSettings, subscribeSettings } from "./registry.js";
import { hasRow, keyText } from "./text.js";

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
