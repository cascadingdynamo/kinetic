/**
 * One command per setting that has a row in the Settings dialog (`settings.open.<id>`): its title,
 * in the Settings group, palette only (`menu: false`); running it opens Settings on that setting
 * with the keyboard in its control. The commands follow the registry: an extension's setting adds
 * its command when it registers and takes it away when it goes. A setting whose words are gone (no
 * row) or whose section is on the Project tab while no project is open is not offered.
 *
 * The palette draws them through the settings provider (`registerSettingEntries`, which claims
 * them): a setting entry shows the setting's current value (not a text's: long text values and
 * paths are not shown) and, when the title alone can't tell it apart, its section. Never a restart
 * mark or restart words: "Nothing in the palette ever shows a restart badge or restart wording."
 */

import { currentLocale, t } from "../../shared/strings/index.js";
import { openSettings } from "../commands/overlays.js";
import { type Command, type CommandCategory, registerCommand } from "../commands/registry.js";
import { extensionText } from "../extension-api/host.js";
import { registerCommandFamily } from "../palette/commands-provider.js";
import { getValue, listSections, listSettings, subscribeSettings } from "./registry.js";
import { fromExtension, hasRow, keyText, valueText } from "./text.js";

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
 * How many offered settings have each title. The palette reads every entry's source in one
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

/**
 * The section's title, when the entry needs it to be told apart: an extension added the setting,
 * or another offered setting has the same title.
 */
function sourceOf(id: string, projectOpen: () => boolean): string | undefined {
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

/** A setting kind whose value its entry shows: a text (a path, a command line) never shows. */
const SHOWN_VALUES: readonly string[] = ["boolean", "number", "enum"];

/**
 * Registers the settings provider: one entry per offered setting, drawn from its command (which
 * it claims), with the setting's value and section. Returns a function that removes it.
 */
export function registerSettingEntries({
  projectOpen,
}: {
  projectOpen: () => boolean;
}): () => void {
  return registerCommandFamily({
    id: "settings",
    prefix: settingCommandId(""),
    entry: (c, id) => {
      const def = listSettings().find((d) => d.id === id);
      const value =
        def && SHOWN_VALUES.includes(def.kind.type) ? valueText(def, getValue(id)) : undefined;
      const source = sourceOf(id, projectOpen);
      const section = def && listSections().find((s) => s.id === def.section);
      return {
        id: `setting:${id}`,
        kind: "setting",
        gutter: { icon: "setting" },
        opens: true,
        ...(value ? { value } : {}),
        ...(source !== undefined ? { source } : {}),
        // the row shows its section already when it has a source: no tooltip saying it again
        ...(section && source === undefined
          ? { where: t("palette.tip.section", { section: keyText(section.title) }) }
          : {}),
        does: () =>
          section
            ? t("palette.does.setting", { section: keyText(section.title) })
            : t("command.app.settings.does"),
      };
    },
    // a value, a section or the language changes the words
    subscribe: subscribeSettings,
  });
}
