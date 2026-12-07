/**
 * Lowering Snapshots Kept below how many snapshots the project has deletes the oldest at the next
 * snapshot, so it asks first (owner's confirm-dangerous rule), naming how many go: counted with
 * that next snapshot (12 kept at 5: the 13th is taken, 8 go). Raising it, or a count the snapshots
 * already fit in, asks nothing.
 */
import { SNAPSHOTS_KEPT_ID } from "../../shared/settings/core.js";
import { t } from "../../shared/strings/index.js";
import { confirm } from "../look/kit/confirm.js";
import { registerSettingGuard } from "./guards.js";

export function registerSnapshotsKeptGuard(): () => void {
  return registerSettingGuard(SNAPSHOTS_KEPT_ID, async (next) => {
    if (typeof next !== "number") return true;
    const count = await window.kinetic.project.snapshotCount();
    const kept = Math.max(1, Math.floor(next));
    // a count the snapshots fit in loses only the oldest at the next one, as it always does
    if (count <= kept) return true;
    // the old ones go when the next snapshot is taken, so they are counted with it
    const gone = count + 1 - kept;
    return confirm({
      title: t("settings.project.snapshotsKept.lower.title"),
      body: t("settings.project.snapshotsKept.lower.body", { count: gone }),
      action: t("settings.project.snapshotsKept.lower.action"),
      variant: "danger",
    });
  });
}
