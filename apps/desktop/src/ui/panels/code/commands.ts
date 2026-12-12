/**
 * The Code panel's commands (plan Task 25). Pin Code File keeps the Code panel on the file it
 * shows whatever is selected, or lets it follow the selection again (a check mark while pinned).
 * It means something only with the panel on screen (`needsPanel`): nothing opens the panel for
 * it, and with no file shown there is nothing to pin, so it is left out.
 *
 * The area also starts watching the open project for the pin (`trackProject`): another project,
 * or none, drops it even while no Code panel is mounted.
 */
import { t } from "../../../shared/strings/index.js";
import { commandStatesChanged, registerCommand } from "../../commands/registry.js";
import { fileOf } from "./follow.js";
import { codeViewer, codeViewerWiring } from "./viewer.js";

export function registerCodeViewerCommands(): () => void {
  const off = registerCommand({
    id: "code.pin",
    get title() {
      return t("command.code.pin");
    },
    category: "View",
    needsProject: true,
    needsPanel: "code",
    when: () => codeViewer.get().pinned !== null || fileOf(codeViewer.get().shows) !== null,
    checked: () => codeViewer.get().pinned !== null,
    run: () => codeViewer.setPinned(codeViewer.get().pinned === null),
  });
  const offState = codeViewer.subscribe(commandStatesChanged);
  const offProject = codeViewerWiring.trackProject();
  return () => {
    off();
    offState();
    offProject();
  };
}
