/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
// First: the test input hooks must see input before any app module's listeners (test hooks only).
import { testInput } from "./test-input.js";
import "./look/index.css";
import { createRoot } from "react-dom/client";
import { registerDefaultCommands } from "./commands/defaults.js";
import { installUiDiagnostics } from "./diagnostics.js";
import { activateExtensions, createKineticApi } from "./extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "./extensions/index.js";
import { getPanels, registerPanel } from "./panels/registry.js";
import { PreviewWorker } from "./preview/worker-client.js";
import { loadLanguage } from "./settings/language.js";
import { getValue, loadSettings, registerSetting, setValue } from "./settings/registry.js";
import { App } from "./shell/App.js";
import { MenuBar } from "./shell/MenuBar.js";
import { useStore } from "./store.js";
import { exposeForTests } from "./test-hooks.js";

// The window's own errors go to main (proc "ui"); main writes the report.
installUiDiagnostics(window);

// A handle for the integration tests (and devtools): the preview worker, the loaded project and
// the store.
exposeForTests("__kineticPreview", {
  PreviewWorker,
  load: () => useStore.getState().project?.load,
  store: useStore,
});
exposeForTests("__kineticTest", {
  registerPanel,
  /** Registered panels (id, and the reason when one opts out of the tab-switch scroll test). */
  panels: () =>
    getPanels().map((p) => ({ id: p.id, scrollCheckOptOut: p.scrollCheckOptOut ?? null })),
  api: createKineticApi("test"),
  /** The settings runtime, for a test setting (the extension door arrives with kineticApi 0.4.0). */
  settings: { registerSetting, setValue, getValue },
  /** The input barrier's state (see installTestInput). */
  input: testInput,
  /** Where the page last saw the pointer. */
  get lastPointer() {
    return testInput?.lastPointer ?? null;
  },
});

// The default commands (Undo and Redo among them) come before any extension, so an extension can
// never take their keys; they live as long as the page.
registerDefaultCommands();

// Built-in features start before the first render, so their panels exist when the saved layout is restored.
activateExtensions(BUILT_IN_EXTENSIONS);

// The stored settings load first, then the chosen language, so the first render already uses
// both (neither rejects: on a failure the defaults and English are in use).
const root = document.getElementById("root");
if (root)
  void loadSettings()
    .then(() => loadLanguage())
    .then(() => createRoot(root).render(<App menuBar={<MenuBar />} />));
