/**
 * The status bar's solo badge (#55): solo makes the Preview differ from the export on purpose,
 * and lasts across sessions (prefs.json), so while any track is soloed the status bar says so in
 * one place, with the Timeline closed too (a lasting state, as read-only is): headphones and the
 * count of soloed tracks. Its words name the soloed tracks, say the Preview (only) skips the
 * others of their kind, and end with what the click does; they are the tooltip and the button's
 * name. Clicking runs Turn Off Solo at once, and solo has no undo, hence the words name the
 * action. Nothing is announced: the toggle the user pressed already says its state.
 *
 * Its slot is there whenever a project is open, so the badge coming and going moves nothing. It
 * sits right of every item that comes and goes during a run (the restart badge, -10; the sandbox
 * shield, 0, fixed for the run) and left of the held slots (read-only, 1), so nothing appearing
 * beside it moves it either.
 */
import { listText, t, userText } from "../shared/strings/index.js";
import type { KineticApi, Unregister } from "./extension-api/index.js";
import { SoloIcon } from "./look/icons.js";
import { Badge } from "./look/kit/Badge.js";
import { BadgeGroup } from "./look/kit/BadgeGroup.js";
import { useSoloed } from "./solo.js";
import { useStore } from "./store.js";

function SoloStatus({ api }: { api: KineticApi }) {
  const open = useStore((s) => s.project !== null);
  const soloed = useSoloed();
  if (!open) return null;
  const count = soloed.length;
  const words =
    count > 0
      ? t("timeline.solo.status", {
          count,
          names: listText(soloed.map((s) => userText(s.name))),
        })
      : "";
  return (
    <span data-status="solo" data-count={count > 0 ? count : undefined}>
      <BadgeGroup
        label={words}
        announce={false}
        onClick={() => void api.runCommand("timeline.soloOff")}
        badges={[
          count > 0 ? (
            <Badge key="solo" name="solo" tone="warn" icon={<SoloIcon />} count={count} />
          ) : null,
        ]}
      />
    </span>
  );
}

/** Registers the badge through `api` (owner "timeline"): after the sandbox shield, before the
    read-only lock. */
export function registerSoloStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "timeline.solo",
    side: "right",
    order: 0.5,
    component: SoloStatus,
  });
}
