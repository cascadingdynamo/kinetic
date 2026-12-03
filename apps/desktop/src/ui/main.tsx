/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
// First: the test input hooks must see input before any app module's listeners (test hooks only).
import { testInput } from "./test-input.js";
import "./look/index.css";
import { createElement, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { setOverlay } from "./commands/overlays.js";
import { installUiDiagnostics } from "./diagnostics.js";
import { activateExtensions, createKineticApi } from "./extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "./extensions/index.js";
import { ErrorIcon } from "./look/icons.js";
import { Badge } from "./look/kit/Badge.js";
import { BadgeGroup } from "./look/kit/BadgeGroup.js";
import { Button } from "./look/kit/Button.js";
import { Dialog } from "./look/kit/Dialog.js";
import { loadSafeZonesShowOptional } from "./panels/preview/safe-zones.js";
import { zoneChooserWait } from "./panels/preview/Transport.js";
import { getPanels, registerPanel } from "./panels/registry.js";
import { PreviewWorker } from "./preview/worker-client.js";
import { loadZoneLibrary } from "./safe-zones/library.js";
import { App } from "./shell/App.js";
import { lastSessionAnswer } from "./shell/CrashDialog.js";
import { MenuBar } from "./shell/MenuBar.js";
import { toastTimers } from "./shell/Toasts.js";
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
  /** Reads the safe zones library again now (as the chooser does when it opens). */
  reloadZoneLibrary: () => loadZoneLibrary(),
  /** The Safe Zones chooser's first-open wait (`firstMs`), for tests that must not race it. */
  zoneChooserWait,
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
  /** For a test panel's component (or tab badge), written in page script: React's createElement
      and useSyncExternalStore, and kit parts. */
  kit: { h: createElement, useSyncExternalStore, Badge, BadgeGroup, Button, Dialog, ErrorIcon },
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
  /** Unmounts the whole app as React would (every effect cleanup runs inside React's commit). */
  unmountApp: () => appRoot?.unmount(),
});

// The toasts' clock, so a test moves time on instead of sleeping: `hold` pauses the timers for the
// test itself, `advance` makes time pass, `pauses` lists the pauses in force.
exposeForTests("__kineticToasts", {
  hold: (on: boolean) => (on ? toastTimers.pause("test") : toastTimers.resume("test")),
  advance: (ms: number) => toastTimers.advance(ms),
  pauses: () => toastTimers.pauses(),
});

// Built-in features start before the first render, so their panels exist when the saved layout is restored.
activateExtensions(BUILT_IN_EXTENSIONS);
// The user's safe-zone sets: a bad file is named in Output now, not first when the chooser opens.
void loadZoneLibrary();
// "Show Optional Areas", remembered with the layout.
void loadSafeZonesShowOptional();

const root = document.getElementById("root");
const appRoot = root ? createRoot(root) : null;
appRoot?.render(<App menuBar={<MenuBar />} />);
