/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
// First: the test input hooks must see input before any app module's listeners (test hooks only).
import { testInput } from "./test-input.js";
import "./look/index.css";
import { createRoot } from "react-dom/client";
import { setOverlay } from "./commands/overlays.js";
import { installUiDiagnostics } from "./diagnostics.js";
import { activateExtensions, createKineticApi } from "./extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "./extensions/index.js";
import { getPanels, registerPanel } from "./panels/registry.js";
import { PreviewWorker } from "./preview/worker-client.js";
import { App } from "./shell/App.js";
import { lastSessionAnswer } from "./shell/CrashDialog.js";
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
  goTo: () => setOverlay("goto"),
});
// Every toast raised on this page, in order (test hooks only): a notice shown at launch times out
// after TOAST_MS, which can pass before a test that waited for the first frame reads the screen.
const toastsRaised = new Map<number, string>();
if (testInput) {
  useStore.subscribe((s) => {
    for (const t of s.toasts) if (!toastsRaised.has(t.id)) toastsRaised.set(t.id, t.text);
  });
}

exposeForTests("__kineticTest", {
  registerPanel,
  /** Registered panels (id, and the reason when one opts out of the tab-switch scroll test). */
  panels: () =>
    getPanels().map((p) => ({ id: p.id, scrollCheckOptOut: p.scrollCheckOptOut ?? null })),
  api: createKineticApi("test"),
  /** The input barrier's state (see installTestInput). */
  input: testInput,
  /** The text of every toast raised on this page so far, in order. */
  toasts: () => [...toastsRaised.values()],
  /** Main's answer about the last session, once the page has it (see CrashDialog). */
  lastSession: lastSessionAnswer,
  /** Where the page last saw the pointer. */
  get lastPointer() {
    return testInput?.lastPointer ?? null;
  },
});

// Built-in features start before the first render, so their panels exist when the saved layout is restored.
activateExtensions(BUILT_IN_EXTENSIONS);

const root = document.getElementById("root");
if (root) createRoot(root).render(<App menuBar={<MenuBar />} />);
