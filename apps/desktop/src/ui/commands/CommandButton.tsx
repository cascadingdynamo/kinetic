/**
 * A button that runs a command (the Preview's transport, the Timeline's magnet): an IconButton
 * whose name and tooltip shortcut come from the command registry, so a renamed command or a
 * changed key shows here with no second copy. `pressed` makes it a toggle for a command with a
 * state (Loop, the magnet). A command that can't run now is greyed with its reason. A press takes
 * no focus, so Space after a click still plays.
 * `data-command` carries the command's id (tests and a screen's own CSS find it by that).
 */
import type { ReactNode } from "react";
import { userText } from "../../shared/strings/index.js";
import { IconButton } from "../look/kit/IconButton.js";
import type { Text } from "../look/kit/text.js";
import { formatShortcut } from "./keys.js";
import { commandName, getCommands, runCommand, shortcutIn, unavailableReason } from "./registry.js";

/** The command's key, formatted, when it has one in this window. */
const keyOf = (k: string | undefined): { shortcut?: string } =>
  k ? { shortcut: formatShortcut(k) } : {};

const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

export function CommandButton({
  id,
  icon,
  label,
  pressed,
  size,
  onClick,
  ...data
}: {
  id: string;
  icon: ReactNode;
  label?: Text<"button" | "menu">;
  pressed?: boolean;
  size?: "sm" | "md" | "lg" | "row";
  /** For a button that also closes what the command opens (a menu's opener). */
  onClick?: () => void;
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
} & { [k: `data-${string}`]: string | undefined }) {
  const c = getCommands().find((x) => x.id === id);
  // greyed with its reason when it can't run now (Play with no clips: "No clips to play")
  const reason = c ? unavailableReason(c) : undefined;
  return (
    <IconButton
      icon={icon}
      label={label ?? (c ? commandName(c) : userText(id))}
      {...(reason === undefined ? {} : { disabledReason: reason })}
      {...(c ? keyOf(shortcutIn(c).shortcut) : {})}
      {...(pressed === undefined ? {} : { pressed })}
      {...(size === undefined ? {} : { size })}
      {...data}
      data-command={id}
      onMouseDown={keepFocus}
      onClick={onClick ?? (() => void runCommand(id))}
    />
  );
}
