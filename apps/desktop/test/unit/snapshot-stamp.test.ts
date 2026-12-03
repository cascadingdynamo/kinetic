/**
 * `npm run kit:snapshots -- --update` stamps machine.txt (the baselines come from this machine)
 * only when every shot was written and no test failed: a run that stopped part way must not
 * vouch for baselines it did not make.
 */
import { describe, expect, it } from "vitest";
import { type ShotResult, stampAfterUpdate } from "../integration/snapshot-report.js";

const r = (name: string, status: ShotResult["status"]): ShotResult => ({
  name,
  status,
  differing: 0,
});
const SHOTS = ["kit-rest", "kit-focus"];

describe("stampAfterUpdate", () => {
  it("stamps when every shot was written or matched and nothing failed", () => {
    const all = [r("kit-rest", "updated"), r("kit-rest", "match"), r("kit-focus", "new")];
    expect(stampAfterUpdate(all, SHOTS, false)).toBe(true);
  });
  it("does not stamp when a shot never ran (a test failed before it)", () => {
    expect(stampAfterUpdate([r("kit-rest", "updated")], SHOTS, false)).toBe(false);
    expect(stampAfterUpdate([], SHOTS, false)).toBe(false);
  });
  it("does not stamp when any test failed, even after every shot was written", () => {
    const all = [r("kit-rest", "updated"), r("kit-focus", "updated")];
    expect(stampAfterUpdate(all, SHOTS, true)).toBe(false);
  });
  it("does not stamp when a shot was skipped or differs", () => {
    expect(
      stampAfterUpdate([r("kit-rest", "updated"), r("kit-focus", "skipped")], SHOTS, false),
    ).toBe(false);
    expect(
      stampAfterUpdate([r("kit-rest", "changed"), r("kit-focus", "updated")], SHOTS, false),
    ).toBe(false);
  });
});
