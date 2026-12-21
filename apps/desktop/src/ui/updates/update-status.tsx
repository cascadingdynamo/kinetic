/**
 * Newer releases of Kinetic in the page (#27): the status bar's badge while main knows a verified
 * newer release or downloads it, and the answers to a check the user asked for. Main checks
 * (main/update-checks.ts) and downloads (main/update-download.ts); the badge opens Settings, whose
 * row (UpdateRow.tsx) holds the actions.
 */
import { AUTOMATIC_UPDATES_ID } from "../../shared/settings/core.js";
import { type CheckResult, checkAnswerText, updateBadgeText } from "../../shared/update-notice.js";
import { openSettings } from "../commands/overlays.js";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { BellIcon, CheckIcon, ErrorIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { useStore } from "../store.js";
import { carryWindow } from "../window-scope.js";
import { useFailureSeen, useUpdateNotice } from "./use-update-notice.js";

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

/** Release Notes: main checks again and opens the release's page only if that verifies it;
    otherwise the answer is said (the badge goes when the release is no longer newer). */
export async function openUpdatePage(): Promise<void> {
  const back = carryWindow();
  const result = await window.kinetic.updates.open();
  if (result.kind !== "verified") await back(() => say(Promise.resolve(result)));
}

/** Downloads the offered release: main checks again first, and that answer is said when it is why
    nothing is downloaded. How the download goes is in the notice. */
export async function downloadUpdate(): Promise<void> {
  const back = carryWindow();
  const result = await window.kinetic.updates.download();
  if (result) await back(() => say(Promise.resolve(result)));
}

const BADGES = {
  offer: { tone: "ok", icon: <BellIcon /> },
  running: { tone: "dim", icon: <BellIcon /> },
  failed: { tone: "bad", icon: <ErrorIcon /> },
  done: { tone: "ok", icon: <CheckIcon /> },
} as const;

/** A quiet state badge while there is a verified newer release; its empty slot otherwise. A failure
    the user saw in the row is only an offer again here. */
function UpdateStatus() {
  const known = useUpdateNotice();
  const seen = useFailureSeen(known);
  const notice = known && seen ? { version: known.version, bytes: known.bytes } : known;
  const state = notice?.download?.kind ?? "offer";
  return (
    <span
      data-status="update"
      data-version={notice?.version}
      data-state={notice ? state : undefined}
    >
      <BadgeGroup
        label={notice ? updateBadgeText(notice) : ""}
        onClick={() => openSettings({ settingId: AUTOMATIC_UPDATES_ID })}
        slots="icon"
        announce={false}
        badges={[notice && <Badge key="update" name="update" {...BADGES[state]} />]}
      />
      {/* each state once, never the percentages; the row says a failure that is seen there */}
      <Announce>{notice && !seen ? updateBadgeText(notice, false) : ""}</Announce>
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
