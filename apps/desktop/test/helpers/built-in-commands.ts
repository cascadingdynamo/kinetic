/**
 * Every built-in command set, as the shell registers them, on a machine of `profile`: the app's
 * own, the areas', the Dock's layout commands and one panel's. Stubs `window` (the caller's
 * `afterEach` runs `vi.unstubAllGlobals()`) and pushes each unregister to `offs`. Shared by the
 * command availability table and the code view's key conflict table.
 */
import { vi } from "vitest";
import { FACT_PROFILES, type FactProfile } from "../../src/shared/machine-facts.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { type Command, getCommands } from "../../src/ui/commands/registry.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { setPageComponents } from "../../src/ui/page-components.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { refreshRecent } from "../../src/ui/project.js";
import { loadZoneLibrary, resetZoneLibrary } from "../../src/ui/safe-zones/library.js";
import { COMMAND_AREAS } from "../../src/ui/shell/command-areas.js";

export async function registerBuiltIns(
  profile: FactProfile,
  offs: (() => void)[],
): Promise<Command[]> {
  vi.stubGlobal("window", {
    kinetic: {
      app: { facts: FACT_PROFILES[profile] },
      window: { isFullScreen: async () => false },
      state: { get: async () => ({ recent: ["/home/u/Videos/Launch Teaser"] }) },
    },
  });
  // the families that follow data: a recent project, and a user safe-zone set with two viewers
  await refreshRecent();
  const kit = (viewer: string) => ({
    kineticSafeZones: 1,
    name: "Agency Kit",
    app: "kit",
    viewer,
    fit: "height",
    basis: "estimate",
    summary: "A test set.",
    screens: ["iphone-17"],
    regions: [
      {
        id: "bar",
        label: "Bar",
        h: null,
        v: { edge: "bottom", near: 0, far: 80 },
        src: "estimate",
      },
    ],
  });
  await loadZoneLibrary(async () => [
    { file: "kit-a.json", json: kit("Stories") },
    { file: "kit-b.json", json: kit("Ads") },
  ]);
  offs.push(resetZoneLibrary);
  // and a component of the project's own
  setPageComponents(new Map([["BarChart", { props: {} }]]));
  offs.push(() => setPageComponents(null));
  offs.push(registerDefaultCommands());
  for (const area of COMMAND_AREAS) offs.push(area());
  offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
  offs.push(
    registerPanel({ id: "t.p", title: "P", component: () => null, defaultPlacement: "right" }),
  );
  return getCommands();
}
