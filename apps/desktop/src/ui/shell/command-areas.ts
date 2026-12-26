import { registerCodeEditorCommands } from "../code-editor/commands.js";
import { registerProjectCommands } from "../commands/project.js";
import { registerKeyframeCommands } from "../editing/commands.js";
import { registerAssetsCommands } from "../panels/assets/commands.js";
import { registerCodeViewerCommands } from "../panels/code/commands.js";
import { registerPlaybackCommands } from "../panels/preview/commands.js";
import { registerSoundCommands } from "../panels/sound/commands.js";
import { registerTimelineCommands } from "../panels/timeline/commands.js";

/**
 * The areas' command sets that start with the shell, in registration order (the menus list
 * commands in this order; the palette sorts by section, then title). Each area keeps its own `commands.ts` beside its code and adds
 * one line here. Not in the list: the app's own commands (commands/defaults.ts, registered
 * first by main.tsx) and the Dock's layout commands (they register when it mounts).
 */
export const COMMAND_AREAS: readonly (() => () => void)[] = [
  registerProjectCommands,
  registerPlaybackCommands,
  registerCodeViewerCommands,
  registerCodeEditorCommands,
  registerKeyframeCommands,
  registerTimelineCommands,
  registerAssetsCommands,
  registerSoundCommands,
];
