/**
 * The commands provider: one palette entry per command that can run now (`isAvailable`), except
 * those marked `palette: false` and those another provider claims (it draws them its own way).
 * Entries are built when read, so a claim, a check or a title in a new language is always current.
 */

import { t } from "../../shared/strings/index.js";
import {
  CATEGORY_ORDER,
  type Command,
  commandName,
  getCommands,
  groupName,
  isAvailable,
  runCommand,
  subscribeCommands,
} from "../commands/registry.js";
import { claimedElsewhere, type PaletteEntry, registerPaletteProvider } from "./entries.js";

const ID = "commands";

/** A command's on/off state; a `checked` that throws or answers anything but true is off. */
function isOn(checked: () => boolean): boolean {
  try {
    return checked() === true;
  } catch {
    return false;
  }
}

function entryOf(c: Command): PaletteEntry {
  const title = commandName(c);
  // a setting's section (until settings have their own provider) or the extension's name
  const source = c.source ?? c.detail;
  return {
    id: `command:${c.id}`,
    kind: "command",
    title,
    section: groupName(c.category),
    sectionOrder: CATEGORY_ORDER.indexOf(c.category),
    gutter: c.checked ? { check: isOn(c.checked) } : null,
    ...(source !== undefined ? { source } : {}),
    opens: c.opens === true,
    asks: c.asks !== undefined,
    ...(c.shortcut !== undefined ? { shortcut: c.shortcut } : {}),
    ...(c.altShortcuts !== undefined ? { altShortcuts: c.altShortcuts } : {}),
    does: () => c.does ?? t("palette.does.run", { command: title }),
    commandId: c.id,
    // the command may have gone since the row was drawn: then nothing runs
    run: () => void runCommand(c.id).catch(() => {}),
  };
}

/** Registers the commands provider; returns a function that removes it. */
export function registerCommandEntries(): () => void {
  return registerPaletteProvider({
    id: ID,
    entries: () =>
      getCommands()
        .filter((c) => c.palette !== false && isAvailable(c) && !claimedElsewhere(c.id, ID))
        .map(entryOf),
    subscribe: subscribeCommands,
  });
}
