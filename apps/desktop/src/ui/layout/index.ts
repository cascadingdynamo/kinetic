/**
 * The layout module's public API: the only file other UI code imports from layout/. Everything
 * Dockview-specific stays behind it, so the docking library can be swapped by rewriting the
 * inside and keeping these functions.
 */
export {
  BUILT_IN_PRESETS,
  type DropHover,
  type DropTarget,
  type Layout,
  layout,
  layoutTestHooks,
  type Plan,
  RESTORE_NOTICE,
  type SerializedLayout,
  type UserPreset,
  validateLayout,
} from "./api.js";
export { type LayoutCommandDeps, registerLayoutCommands } from "./commands.js";
