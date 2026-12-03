import { registerProjectCommands } from "../commands/project.js";
import { registerPlaybackCommands } from "../panels/preview/commands.js";

/**
 * The areas' command sets that start with the shell, in registration order (menus and the palette
 * list commands in this order). Each area keeps its own `commands.ts` beside its code and adds
 * one line here. Not in the list: the app's own commands (commands/defaults.ts, registered
 * first by main.tsx) and the Dock's layout commands (they register when it mounts).
 */
export const COMMAND_AREAS: readonly (() => () => void)[] = [
  registerProjectCommands,
  registerPlaybackCommands,
];
