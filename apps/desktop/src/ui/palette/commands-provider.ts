/**
 * The commands provider: one palette entry per command that can run now (`isAvailable`), or that
 * means something now but can't run, with the reason (`unavailableReason`: no project open, a
 * panel-bound command whose panel is off screen), except those marked `palette: false` and
 * those another provider claims (it draws them its own way).
 * Entries are built when read, so a claim, a check or a title in a new language is always current.
 *
 * `registerCommandFamily` is how an area draws a family of its commands its own way (the
 * `window.show.*` ones as panels, say): it claims the family's ids and lists each command that
 * can run now as an entry built like the plain one, with the area's kind, id and gutter on top.
 */

import { t } from "../../shared/strings/index.js";
import {
  CATEGORY_ORDER,
  type Command,
  commandName,
  getCommands,
  groupName,
  isShown,
  runCommand,
  subscribeCommands,
  unavailableReason,
  waitsForProject,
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

/** What Enter does on a command without words of its own: it turns an on/off command the other
    way, and runs the rest. */
function defaultDoes(c: Command) {
  const title = commandName(c);
  if (c.checked) {
    if (isOn(c.checked)) return t("palette.does.turnOff", { command: title });
    return t("palette.does.turnOn", { command: title });
  }
  return t("palette.does.run", { command: title });
}

/** A command's entry as the plain list draws it. */
export function commandEntry(c: Command): PaletteEntry {
  const title = commandName(c);
  const unavailable = unavailableReason(c);
  // the extension's name
  const source = c.source;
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
    does: () => c.does ?? defaultDoes(c),
    ...(unavailable !== undefined ? { unavailable } : {}),
    commandId: c.id,
    // the command may have gone since the row was drawn: then nothing runs
    run: (via) => void runCommand(c.id, { via }).catch(() => {}),
  };
}

/**
 * The palette's one availability rule for rows that wait for a project (menus are not affected:
 * they still grey such commands). Owner, 2026-12-05: "Dimmed palette rows on the start screen:
 * Leave them out until a project is open. Helps keep search feeling contextual. Do NOT have any
 * sort of label or note stating a project needs to be open to see more settings. I may reverse
 * this later depending on feedback." (#174.)
 * `true`: a command that only needs a project is left out while none is open. `false` (the
 * reversal, one line): it is listed dimmed with "Open a project first", as in 0.19.0. Other
 * reasons (a panel off screen, a value out of range) always stay dimmed with their reason. A
 * property, not a bare const, so a test can run both settings.
 */
export const paletteProjectRows = { hideWithoutProject: true };

/** Whether the palette lists a command: it can run now, or it is worth showing with its reason
    why not (`isShown`), but not while it waits for a project and `hideWithoutProject` is on. */
const listed = (c: Command): boolean =>
  c.palette !== false &&
  isShown(c) &&
  !(paletteProjectRows.hideWithoutProject && waitsForProject(c));

/** Registers the commands provider; returns a function that removes it. */
export function registerCommandEntries(): () => void {
  return registerPaletteProvider({
    id: ID,
    entries: () =>
      getCommands()
        .filter((c) => listed(c) && !claimedElsewhere(c.id, ID))
        .map(commandEntry),
    subscribe: subscribeCommands,
  });
}

/** What an area puts on top of a family command's plain entry. */
export type FamilyEntry = Partial<PaletteEntry> & Pick<PaletteEntry, "id" | "kind" | "gutter">;

export interface CommandFamily {
  /** The provider's id. */
  id: string;
  /** The family's command ids start with this (`window.show.`). */
  prefix: string;
  /** The entry of a command of the family; `rest` is its id after the prefix. */
  entry(c: Command, rest: string): FamilyEntry;
  /** More to listen to than the commands, when `entry` reads something else (a setting's value). */
  subscribe?(cb: () => void): () => void;
}

/**
 * Registers a provider for a family of commands (see the top): those that can run now, except
 * `palette: false`, as the plain list. Returns a function that removes it.
 */
export function registerCommandFamily(f: CommandFamily): () => void {
  return registerPaletteProvider({
    id: f.id,
    entries: () =>
      getCommands()
        .filter((c) => c.id.startsWith(f.prefix) && listed(c))
        .map((c) => ({ ...commandEntry(c), ...f.entry(c, c.id.slice(f.prefix.length)) })),
    subscribe: (cb) => {
      const offs = [subscribeCommands(cb), ...(f.subscribe ? [f.subscribe(cb)] : [])];
      return () => {
        for (const off of offs) off();
      };
    },
    claims: (commandId) => commandId.startsWith(f.prefix),
  });
}
