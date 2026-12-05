/**
 * The built-in overlay ids with empty stand-in components, for a unit test that opens overlays
 * through `setOverlay` without the shell's startup (`registerBuiltInOverlays`): an id no overlay
 * registered is refused (#199). Call at a test file's top level.
 */
import { afterAll, beforeAll } from "vitest";
import { registerOverlay } from "../../src/ui/commands/overlay-registry.js";

export function standInOverlays(): void {
  let offs: (() => void)[] = [];
  beforeAll(() => {
    offs = (["palette", "shortcuts", "settings"] as const).map((id) =>
      registerOverlay({ id, component: () => null }),
    );
  });
  afterAll(() => {
    for (const off of offs) off();
  });
}
