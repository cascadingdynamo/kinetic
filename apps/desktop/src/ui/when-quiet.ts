/** When a change that was waiting for a file (an import, an asset placed) may be made. */
import { gestureInProgress, subscribeGesture } from "./history.js";
import { isSwitchingProject, subscribeProjectSwitch } from "./project.js";

/** Once no drag is under way (another change would end it) and no project is being opened or
    closed. */
export function whenQuiet(): Promise<void> {
  return new Promise((resolve) => {
    const offs: (() => void)[] = [];
    const look = () => {
      if (gestureInProgress() || isSwitchingProject()) return;
      for (const off of offs.splice(0)) off();
      resolve();
    };
    offs.push(subscribeGesture(look), subscribeProjectSwitch(look));
    look();
  });
}
