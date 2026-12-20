/**
 * Newer releases of Kinetic in the page (#27): the status bar's badge while main knows a verified
 * newer release, and the answers to a check the user asked for. Main checks
 * (main/update-checks.ts); nothing here downloads or installs anything.
 */
import { useEffect, useState } from "react";
import {
  type CheckResult,
  checkAnswerText,
  type UpdateNotice,
  updateBadgeText,
} from "../../shared/update-notice.js";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { BellIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { useStore } from "../store.js";
import { carryWindow } from "../window-scope.js";

/** Says a check's answer where it was asked for (none for a check that ended without one). */
async function say(asked: Promise<CheckResult>): Promise<void> {
  const back = carryWindow();
  const result = await asked;
  const words = checkAnswerText(result);
  if (!words) return;
  const tone = result.kind === "verified" ? "ok" : result.kind === "current" ? "info" : "warn";
  back(() => useStore.getState().toast(words, tone));
}

/** Check for Updates: checks now, whatever the setting says, and says what it found. */
export function checkForUpdates(): Promise<void> {
  return say(window.kinetic.updates.check());
}

/** The badge's click: main checks again and opens the release's page only if that verifies it;
    otherwise the answer is said (the badge goes when the release is no longer newer). */
export async function openUpdatePage(): Promise<void> {
  const back = carryWindow();
  const result = await window.kinetic.updates.open();
  if (result.kind !== "verified") await back(() => say(Promise.resolve(result)));
}

/** A quiet state badge while there is a verified newer release; its empty slot otherwise. */
function UpdateStatus() {
  const [notice, setNotice] = useState<UpdateNotice | null>(null);
  useEffect(() => {
    const updates = window.kinetic?.updates;
    if (!updates) return;
    const off = updates.onNotice(setNotice);
    void updates.notice().then(setNotice, () => {});
    return off;
  }, []);
  return (
    <span data-status="update" data-version={notice?.version}>
      <BadgeGroup
        label={notice ? updateBadgeText(notice) : ""}
        onClick={() => void openUpdatePage()}
        slots="icon"
        badges={[notice && <Badge key="update" name="update" tone="ok" icon={<BellIcon />} />]}
      />
    </span>
  );
}

/** A held slot after unsaved (2): the right side grows leftward, so it sits right of every item
    that comes and goes (restart -10, sandbox 0, solo 0.5 when a project opens) and moves none. */
export function registerUpdateStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "updates.notice",
    side: "right",
    order: 3,
    component: UpdateStatus,
  });
}
