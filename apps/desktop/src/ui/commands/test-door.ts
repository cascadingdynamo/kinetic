/**
 * The command registry's own door, for integration tests only (main.tsx puts it on
 * `window.__kineticTest` when test hooks are on): a test command with fields the extension API
 * does not name, such as `needsPanel`; and `commandStatesChanged` heard as it is said, so a test
 * can read the state each notice carries.
 */
import { registerCommand, subscribeCommandStates } from "./registry.js";

export const commandTestDoor = { registerCommand, subscribeCommandStates };
