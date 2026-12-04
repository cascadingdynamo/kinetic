/**
 * The command registry's own door, for integration tests only (main.tsx puts it on
 * `window.__kineticTest` when test hooks are on): a test command with fields the extension API
 * does not name, such as `needsPanel`.
 */
import { registerCommand } from "./registry.js";

export const commandTestDoor = { registerCommand };
