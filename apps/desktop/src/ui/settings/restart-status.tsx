/**
 * The status bar's restart badge: while a changed setting waits for a restart
 * (`restartPending`), a state badge (the clockwise circular arrow of the Settings rows' restart
 * badge); its words ("Language applies after Kinetic restarts") are the tooltip and the button's
 * name. Clicking opens the restart prompt, which offers Restart Now. With nothing waiting it
 * takes no room: it sits first on the right side (before the sandbox warning), which grows
 * leftward, so its coming and going never moves another item.
 */
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { RestartIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { pendingWords, showRestartPrompt, useRestartPending } from "./restart.js";

function RestartStatus() {
  const pending = useRestartPending();
  if (pending.length === 0) return null;
  return (
    <span data-status="restart" data-count={pending.length}>
      <BadgeGroup
        label={pendingWords(pending)}
        onClick={showRestartPrompt}
        slots="icon"
        badges={[<Badge key="restart" name="restart" tone="warn" icon={<RestartIcon />} />]}
      />
    </span>
  );
}

/** Registers the badge through `api` (owner "settings"), first on the right side. */
export function registerRestartStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "settings.restart",
    side: "right",
    order: -10,
    component: RestartStatus,
  });
}
