/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
import { createRoot } from "react-dom/client";
import { setOverlay } from "./commands/overlays.js";
import { PreviewWorker } from "./preview/worker-client.js";
import { App } from "./shell/App.js";
import { MenuBar } from "./shell/MenuBar.js";
import { useStore } from "./store.js";

// A handle for the integration tests (and devtools): the preview worker, the loaded project and
// the store.
Object.assign(window, {
  __kineticPreview: {
    PreviewWorker,
    load: () => useStore.getState().project?.load,
    store: useStore,
    goTo: () => setOverlay("goto"),
  },
});

const root = document.getElementById("root");
if (root) createRoot(root).render(<App menuBar={<MenuBar />} />);
