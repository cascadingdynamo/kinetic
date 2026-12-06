/**
 * The status bar's restart badge: while a changed setting waits for a restart
 * (`restartPending`), a quiet state badge (the clockwise circular arrow and tone of the Settings
 * rows' restart badge: a pending restart is not a problem). Its words ("Language applies after
 * a restart") are the tooltip and the button's name, and a polite live region says them,
 * except for a change made while Settings is open (the restart question says it). Clicking
 * opens the restart question, which offers Restart Now. With nothing waiting it takes no room: it
 * sits first on the right side (before the sandbox warning), which grows leftward, so its coming
 * and going never moves another item.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { RestartIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { getWindow, subscribeWindows } from "../windows/index.js";
import { pendingWords, showRestartPrompt, useRestartPending } from "./restart.js";

function RestartStatus() {
  const pending = useRestartPending();
  const words = pending.length > 0 ? pendingWords(pending) : "";
  // What the live region says: a change made while Settings is open is not said (the restart
  // question says it when Settings closes); one made with it closed is (a value set back, an
  // agent's change).
  // Settings is its own window (settings/window.ts)
  const settingsOpen = useSyncExternalStore(
    subscribeWindows,
    () => getWindow("settings") !== undefined,
  );
  const known = useRef(words);
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    if (words === known.current) return;
    known.current = words;
    if (!settingsOpen) setSpoken(words);
  }, [words, settingsOpen]);
  return (
    <span data-status="restart" data-count={pending.length > 0 ? pending.length : undefined}>
      {words !== "" && (
        <BadgeGroup
          label={words}
          onClick={() => void showRestartPrompt()}
          slots="icon"
          announce={false}
          badges={[<Badge key="restart" name="restart" tone="dim" icon={<RestartIcon />} />]}
        />
      )}
      <Announce>{spoken}</Announce>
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
