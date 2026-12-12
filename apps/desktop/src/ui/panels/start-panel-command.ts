import { setOverlay } from "../commands/overlays.js";
import { getPanel } from "./registry.js";

// Show commands only run in the main window. Resolve the current registration
// when the overlay opens so its title follows the selected language.
let selected: string | undefined;
export function showStartPanel(id: string) {
  selected = id;
  setOverlay("startPanel");
}

export function selectedStartPanel() {
  return selected ? getPanel(selected) : undefined;
}
