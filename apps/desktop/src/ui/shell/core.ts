/**
 * Kinetic's own commands, check sources and status items that must exist before any extension
 * starts (main.tsx calls this first): an extension can then never take their ids or their keys,
 * and one that tries fails to start, not the shell. They live as long as the page. The Dock's
 * layout commands register when it mounts; an extension's key gives way to them
 * (`registerExtensionCommand`).
 */
import { registerBuiltInCheckSources } from "../checks/builtin-sources.js";
import { registerProjectCommands } from "../commands/project.js";
import { createKineticApi } from "../extension-api/host.js";
import { registerOutputStatus } from "../output/status.js";
import { registerPlaybackCommands } from "../panels/preview/commands.js";

let failure: { error: unknown } | undefined;

/**
 * Why the last startCore failed, or undefined when it didn't. startShell throws on it, so the
 * release smoke check (see start.ts) still fails when Kinetic's own registrations break.
 */
export function coreFailure(): { error: unknown } | undefined {
  return failure;
}

/** Registers them; returns the function that removes them again. */
export function startCore(): () => void {
  const offs: (() => void)[] = [];
  failure = undefined;
  try {
    offs.push(registerProjectCommands());
    offs.push(registerPlaybackCommands());
    offs.push(registerOutputStatus(createKineticApi("output")));
    offs.push(registerBuiltInCheckSources(createKineticApi("checks")));
  } catch (e) {
    failure = { error: e };
    for (const off of offs.reverse()) off();
    throw e;
  }
  return () => {
    for (const off of offs.reverse()) off();
  };
}
