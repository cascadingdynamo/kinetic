import { t } from "../../../shared/strings/index.js";
import { registerCommand, runCommand } from "../../commands/registry.js";
import { cancelMeasurement, measureSound } from "../../sound-job.js";
import { useStore } from "../../store.js";
import { isOnScreen } from "../on-screen.js";

const running = () => useStore.getState().sound?.status === "running";

export function registerSoundCommands(): () => void {
  const offMeasure = registerCommand({
    id: "sound.measure",
    get title() {
      return t("command.sound.measure");
    },
    get does() {
      return t("command.sound.measure.does");
    },
    category: "Playback",
    needsProject: true,
    windows: "main",
    opens: true,
    when: () => !running(),
    run() {
      if (!isOnScreen("sound")) void runCommand("window.show.sound");
      return measureSound();
    },
  });
  const offCancel = registerCommand({
    id: "sound.cancel",
    get title() {
      return t("command.sound.cancel");
    },
    get does() {
      return t("command.sound.cancel.does");
    },
    category: "Playback",
    needsProject: true,
    windows: "main",
    when: running,
    run: cancelMeasurement,
  });
  return () => {
    offCancel();
    offMeasure();
  };
}
