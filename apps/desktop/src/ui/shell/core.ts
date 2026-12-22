/**
 * Kinetic's own commands, check sources, status items and Inspector sections that must exist before any extension
 * starts (main.tsx calls this first): an extension can then never take their ids or their keys,
 * and one that tries fails to start, not the shell. They live as long as the page. The Dock's
 * layout commands register when it mounts; an extension's key gives way to them
 * (`registerExtensionCommand`).
 */
import { registerBuiltInCheckSources } from "../checks/builtin-sources.js";
import { startChecksGrace } from "../checks/grace.js";
import { registerDraftStatus } from "../drafts/draft-status.js";
import { createKineticApi } from "../extension-api/host.js";
import { registerOutputStatus } from "../output/status.js";
import { registerBuiltInInspectorSections } from "../panels/inspector/builtin-sections.js";
import { registerRestartStatus } from "../settings/restart-status.js";
import { registerSnapshotsKeptGuard } from "../settings/snapshots-kept-guard.js";
import { registerSoloStatus } from "../solo-status.js";
import { registerUpdateStatus } from "../updates/update-status.js";
import { COMMAND_AREAS } from "./command-areas.js";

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
    for (const register of COMMAND_AREAS) offs.push(register());
    offs.push(registerOutputStatus(createKineticApi("output")));
    offs.push(registerRestartStatus(createKineticApi("settings")));
    offs.push(registerUpdateStatus(createKineticApi("updates")));
    offs.push(registerDraftStatus(createKineticApi("drafts")));
    offs.push(registerSoloStatus(createKineticApi("timeline")));
    offs.push(registerBuiltInCheckSources(createKineticApi("checks")));
    offs.push(startChecksGrace());
    offs.push(registerBuiltInInspectorSections(createKineticApi("inspector")));
    offs.push(registerSnapshotsKeptGuard());
  } catch (e) {
    failure = { error: e };
    for (const off of offs.reverse()) off();
    throw e;
  }
  return () => {
    for (const off of offs.reverse()) off();
  };
}
