/**
 * Lowering Snapshots Kept below how many snapshots the project has deletes the oldest at the next
 * snapshot, so it asks first (owner's confirm-dangerous rule), naming how many go. Raising it, or a
 * count the snapshots already fit in, asks nothing.
 */
import { SNAPSHOTS_KEPT_ID } from "../../shared/settings/core.js";
import { snapshotsLost } from "../../shared/snapshots-lost.js";
import { t } from "../../shared/strings/index.js";
import { confirm } from "../look/kit/confirm.js";
import { registerSettingGuard } from "./guards.js";

export function registerSnapshotsKeptGuard(): () => void {
  return registerSettingGuard(SNAPSHOTS_KEPT_ID, async (next) => {
    if (typeof next !== "number") return true;
    const gone = snapshotsLost(await window.kinetic.project.snapshotCount(), next);
    if (gone === 0) return true;
    return confirm({
      title: t("settings.project.snapshotsKept.lower.title"),
      body: t("settings.project.snapshotsKept.lower.body", { count: gone }),
      action: t("settings.project.snapshotsKept.lower.action"),
      variant: "danger",
    });
  });
}
