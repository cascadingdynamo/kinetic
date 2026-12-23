/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
// First: the test input hooks must see input before any app module's listeners (test hooks only).

import { testInput } from "./test-input.js";
import { MAIN_WINDOW } from "./window-scope.js";
import "./look/index.css";
import { createElement, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { registerBuiltInTemplates, registerTemplate } from "../shared/templates/index.js";
import { loadCodeView } from "./code/load.js";
import { registerCodeEditorWindow } from "./code-editor/window.js";
import { registerDefaultCommands } from "./commands/defaults.js";
import { openSettings, setOverlay } from "./commands/overlays.js";
import { commandTestDoor } from "./commands/test-door.js";
import { installUiDiagnostics, sendDiag } from "./diagnostics.js";
import {
  activateExtensions,
  createKineticApi,
  setSaveFailedReporter,
} from "./extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "./extensions/index.js";
import {
  applyBatch,
  historyEntries,
  onCodeApplied,
  redo,
  saveUnsavedForEnding,
  undo,
  unsavedCount,
} from "./history.js";
import { ErrorIcon } from "./look/icons.js";
import { Badge } from "./look/kit/Badge.js";
import { BadgeGroup } from "./look/kit/BadgeGroup.js";
import { Button } from "./look/kit/Button.js";
import { onHeldChange } from "./look/kit/close-guard.js";
import { confirm, confirmEdit } from "./look/kit/confirm.js";
import { Dialog, focusTopDialog } from "./look/kit/Dialog.js";
import { machineFacts } from "./machine-facts.js";
import { addTemplates } from "./new-project/test-templates.js";
import { appendOutput, listOutput } from "./output/log.js";
import { followPageLanguage } from "./page-language.js";
import { startPage } from "./page-start.js";
import { sound } from "./panels/preview/playback.js";
import { zoneChooserWait } from "./panels/preview/Transport.js";
import { getPanels, registerPanel } from "./panels/registry.js";
import { PreviewWorker, watchdogHold } from "./preview/worker-client.js";
import { loadZoneLibrary } from "./safe-zones/library.js";
import { getProjectSelection, setProjectSelection } from "./selection.js";
import { reportSaveFailed } from "./settings/feedback.js";
import { followInterfaceSize } from "./settings/interface-size.js";
import { loadLanguage } from "./settings/language.js";
import { getValue, loadSettings, registerSetting, setValue } from "./settings/registry.js";
import { registerSettingsWindow } from "./settings/window.js";
import { App } from "./shell/App.js";
import { endingTurnedBack, onEnding, saveForEnding } from "./shell/app-ending.js";
import { registerBuiltInOverlays } from "./shell/builtin-overlays.js";
import { lastSessionAnswer } from "./shell/CrashDialog.js";
import { startCore } from "./shell/core.js";
import { MenuBar } from "./shell/MenuBar.js";
import { systemMenu } from "./shell/system-menu.js";
import { toastTimers } from "./shell/Toasts.js";
import { closeBlocked, holdCloseWhileUnsaved, questionHeld } from "./shell/unsaved-ending.js";
import { exposeSmokeTexts } from "./smoke-texts.js";
import { useStore } from "./store.js";
import { exposeForTests, installWindowsTestHook } from "./test-hooks.js";
import { defineValueKind, defineValueType, requestValue } from "./values/index.js";
import * as windowsDoor from "./windows/index.js";

// The window's own errors go to main (proc "ui"); main writes the report.
installUiDiagnostics(window);
// Main's one ending (a quit, a closed window, a restart) asks the page to save what it holds.
window.kinetic.app.onEnding(saveForEnding);
window.kinetic.app.onRunsOn(endingTurnedBack);
// What the release smoke check reads: the shown text of the keys it names.
exposeSmokeTexts(window);
// The extra windows' test handles (test hooks only): test kinds on the window registry.
installWindowsTestHook(windowsDoor);

// A handle for the integration tests (and devtools): the preview worker, the loaded project and
// the store.
exposeForTests("__kineticPreview", {
  PreviewWorker,
  load: () => useStore.getState().project?.load,
  store: useStore,
  /** The sound's player: `watch` sees each block that goes to the output, `elapsed` its clock. */
  sound: sound.player,
  /** Reads the safe zones library again now (as the chooser does when it opens). */
  reloadZoneLibrary: () => loadZoneLibrary(),
  /** The Safe Zones chooser's first-open wait (`firstMs`), for tests that must not race it. */
  zoneChooserWait,
  /** The preview watchdog's hold (`until`), for tests that must not race its timer. */
  watchdogHold,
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
  /** The shared code view's loader (plan Task 25A), before a panel mounts it. */
  loadCodeView,
  /** The command registry's own door (the API names fewer fields): a panel-bound test command. */
  commands: commandTestDoor,
  /** Registered panels (id, and the reason when one opts out of the tab-switch scroll test). */
  panels: () =>
    getPanels().map((p) => ({ id: p.id, scrollCheckOptOut: p.scrollCheckOptOut ?? null })),
  api: createKineticApi("test", {
    copyText: (text) => window.kinetic.clipboard.writeText(text),
    // page scripts register test panels and commands with plain titles
    anyText: true,
  }),
  /** The history: a change through it, an undo, and what each entry is (who, which track, the
      values it touched), for tests of what lands where. */
  history: {
    applyBatch,
    undo,
    redo,
    unsavedCount,
    /** Every code change written (the Code Editor's saves too): a test counts the writes. */
    onCodeApplied,
    entries: () =>
      historyEntries().map((e) => ({
        by: e.by,
        track: e.track,
        ...(e.title ? { title: e.title } : {}),
        request: e.request,
        touched: e.touched,
        // project.json, or a code file's change (Task 48)
        target: e.target,
        done: e.undoneSeq === undefined,
        // which write made it (or redid it): steps redone in one write share it
        seq: e.seq,
      })),
  },
  /** The selection, for a test that selects clips without the Timeline. */
  selection: { get: getProjectSelection, set: setProjectSelection },
  /** The settings runtime, for a test setting (an extension's door is `api.registerSetting`). */
  settings: { registerSetting, setValue, getValue },
  /** The kit's confirmation, for a test that asks one. */
  confirm,
  /** Adds a step to what the page saves in the ending (shell/app-ending.ts), for a test that acts
      while the ending runs. */
  onEnding,
  confirmEdit,
  /** What the Mac's menu bar should hold now, for a test that waits until it does. */
  systemMenu,
  /** Opens the Settings window on a target, as "Open settings" on the editor warning does. */
  openSettings,
  /** Loads the stored language again, as the page does at start: a test of what follows a
      language change while a window is open (R7). */
  loadLanguage: () => loadLanguage(),
  /** New Project: open it as File → New Project… will, and add a template to this page's
      registry (an `<owner>.<name>` id; main does not know it, so Create refuses it);
      `addTemplates(n)` adds `test.t1`… to the page's and main's registries (Create works). */
  newProject: {
    open: () => setOverlay("newProject", { in: MAIN_WINDOW }),
    registerTemplate,
    addTemplates,
  },
  /** For a test panel's component (or tab badge), written in page script: React's createElement
      and useSyncExternalStore, and kit parts; and the focus fallback's topmost dialog, for a test
      on dialogs built in the page. */
  kit: {
    h: createElement,
    useSyncExternalStore,
    Badge,
    BadgeGroup,
    Button,
    Dialog,
    ErrorIcon,
    focusTopDialog,
  },
  /** The input barrier's state (see installTestInput). */
  input: testInput,
  /** The text of every toast raised on this page so far, in order. */
  toasts: () => [...toastsRaised.values()],
  /** The text of every Output line of this page, in order. */
  output: () => listOutput().map((e) => e.text),
  /** Adds an info line to this page's Output (a log long enough to scroll, for key tests). */
  appendOutput: (text: string) => void appendOutput({ level: "info", source: "Test", text }),
  /** Main's answer about the last session, once the page has it (see CrashDialog). */
  lastSession: lastSessionAnswer,
  /** Where the page last saw the pointer. */
  get lastPointer() {
    return testInput?.lastPointer ?? null;
  },
  /** Value homes: a test type and kind, and asking for one as a command would. */
  values: { defineValueType, defineValueKind, requestValue },
  /** Unmounts the whole app as React would (every effect cleanup runs inside React's commit). */
  unmountApp: () => {
    disposed = true;
    appRoot?.unmount();
  },
});

// The default commands (Undo and Redo among them) come before any extension, so an extension can
// never take their keys; they live as long as the page.
registerDefaultCommands();
// The command overlays (the palette, the shortcut list, New Project), before the shell mounts
// them, Settings' window (Ctrl+, opens it) and the Code Editor's window (Edit in Code Editor).
registerBuiltInOverlays();
registerSettingsWindow();
registerCodeEditorWindow();
// Kinetic's own templates, for New Project (main fills its own copy of the registry).
registerBuiltInTemplates();
// An open question (the kit's `confirm`) holds the window's close too: main cancels the close and
// says so, and the question comes forward (look/kit/close-guard.ts). So do changes a disk error
// kept unsaved: the held close asks before it quits without them (shell/unsaved-ending.ts).
onHeldChange(questionHeld);
holdCloseWhileUnsaved();
window.kinetic?.window.onCloseBlocked((key, forQuestion) => void closeBlocked(key, forQuestion));
// The ending writes those changes once more, or says the page couldn't save (a restart stops).
onEnding(saveUnsavedForEnding);
// The toasts' clock, so a test moves time on instead of sleeping: `hold` pauses the timers for the
// test itself, `advance` makes time pass, `pauses` lists the pauses in force.
exposeForTests("__kineticToasts", {
  hold: (on: boolean) => (on ? toastTimers.pause("test") : toastTimers.resume("test")),
  advance: (ms: number) => toastTimers.advance(ms),
  pauses: () => toastTimers.pauses(),
});

// Interface Size zooms the page whenever its value changes (a reset, an import, its Undo).
followInterfaceSize();
// <html lang> and dir say the strings language (#255); extra windows copy them.
followPageLanguage();
// An extension's write that main couldn't save is said like Kinetic's own, once.
setSaveFailedReporter(reportSaveFailed);
// The user's safe-zone sets: a bad file is named in Output now, not first when the chooser opens.
void loadZoneLibrary();

/** A start step that failed: logged, and the window still renders. */
function startFailed(step: string, error: unknown): void {
  let detail = "unknown";
  try {
    detail = error instanceof Error ? String(error.stack ?? error.message) : String(error);
  } catch {
    // a hostile value: "unknown"
  }
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "error",
      proc: "ui",
      msg: `start: ${step} failed`,
      data: { error: detail.slice(0, 2000) },
    },
  });
}

// The stored settings load first, then the chosen language, so the first render already uses
// both (on a failure the defaults and English are in use). Kinetic's own commands, check sources
// and status items come next, before any extension, so none can take their ids or keys. The
// built-in features start after them and before the first render: their titles (`api.t`) are in
// the chosen language, and their panels exist when the saved layout is restored. Whatever fails
// on the way is logged and the window renders (page-start.ts); after the test hook `unmountApp`
// nothing more starts.
const root = document.getElementById("root");
const appRoot = root ? createRoot(root) : null;
let disposed = false;
void startPage({
  loadSettings,
  loadLanguage,
  startCore,
  startExtensions: () => activateExtensions(BUILT_IN_EXTENSIONS),
  render: () =>
    appRoot?.render(<App menuBar={machineFacts().os === "mac" ? undefined : <MenuBar />} />),
  failed: startFailed,
  disposed: () => disposed,
});
