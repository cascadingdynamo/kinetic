/**
 * The shell frame: menu bar (slot), dock area, status bar and toasts. Later tasks fill the slots:
 * the menu bar from the command registry, the dock area from the layout module, the status bar
 * and toasts from the store. `#kit` shows the kit showcase in the dock area (for look reviews).
 */
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { historyBusy, subscribeHistory } from "../history.js";
import { layout } from "../layout/api.js";
import { KitShowcase, KitStatus } from "../look/KitShowcase.js";
import { focusTopDialog } from "../look/kit/Dialog.js";
import { keepFocusAcross, setFocusFallback } from "../look/kit/focus-modality.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { subscribeOnScreen } from "../panels/on-screen.js";
import { ClipAdded } from "../panels/timeline/ClipAdded.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { BlockedScrim, useBlockedContent } from "./BlockedScrim.js";
import { CrashDialog } from "./CrashDialog.js";
import { Dock } from "./Dock.js";
import { FileDropOverlay } from "./FileDropOverlay.js";
import { focusMain } from "./focus-main.js";
import { JobStatus } from "./JobStatus.js";
import { Overlays } from "./Overlays.js";
import { PlaybackStatus, VideoSizeStatus } from "./PlaybackStatus.js";
import { StartScreen } from "./StartScreen.js";
import { StatusBar } from "./StatusBar.js";
import { startShell } from "./start.js";
import { Toasts } from "./Toasts.js";
import "./shell.css";

export interface AppProps {
  /** The menu row; none on a Mac, whose menus are in the system's menu bar. */
  menuBar?: ReactNode;
  children?: ReactNode;
}

export function App({ menuBar, children }: AppProps) {
  const toasts = useStore((s) => s.toasts);
  const toast = useStore((s) => s.toast);
  const dismiss = useStore((s) => s.dismissToast);
  const kit = useHash() === "#kit";
  const project = useStore((s) => s.project);
  // The covering panel lives in a portal. Only the chrome and dock behind it become inert:
  // dialogs and command overlays keep their own focus.
  const covering = useSyncExternalStore(subscribeOnScreen, layout.coveringPanel);
  const covered = project !== null && covering !== null;
  // an undo still working out what to take back after 200 ms: the progress cursor (#282)
  const busy = useSyncExternalStore(subscribeHistory, historyBusy);

  // The setup, with the project connection (the smoke "shell mounted" signal) last.
  useEffect(() => startShell(toast), [toast]);
  // Where the keyboard goes when focus would otherwise land on the page itself (the opener is
  // gone, or was nothing: a dialog run from the palette, whose field is gone when it closes): the
  // topmost open dialog, the active panel, else the main region.
  useEffect(
    () =>
      setFocusFallback(
        () => focusTopDialog() || layout.focusActivePanel() || focusMain(),
        undefined,
        () => {
          const { project, opens } = useStore.getState();
          return project ? opens : null;
        },
      ),
    [],
  );
  // Opening another project redraws its panels after this store update: follow focus from here.
  useEffect(
    () =>
      useStore.subscribe((s, before) => {
        if (before.project && s.opens !== before.opens) keepFocusAcross(() => {});
      }),
    [],
  );

  const content = useRef<HTMLDivElement>(null);
  useBlockedContent(MAIN_WINDOW, content);

  return (
    <>
      <div
        className={menuBar ? "k-app" : "k-app k-app--no-menubar"}
        ref={content}
        aria-busy={busy || undefined}
      >
        {menuBar && (
          <header className="k-menubar" inert={covered}>
            <nav className="k-menubar-slot" aria-label={t("app.menuBar")}>
              {menuBar}
            </nav>
          </header>
        )}
        <main className="k-dock" inert={covered}>
          {kit ? (
            <KitShowcase toast={toast} />
          ) : (
            <>
              {/* The dock stays mounted behind the start screen so its commands and saved layout are ready. */}
              <div className="k-dock-layer" inert={project === null}>
                {children ?? <Dock />}
              </div>
              {project === null && <StartScreen />}
            </>
          )}
        </main>
        <StatusBar
          inert={covered}
          items={!kit}
          left={
            kit ? (
              <KitStatus />
            ) : (
              <>
                <StatusItem cutTip={project ? userText(project.name) : t("app.noProject")}>
                  {project ? project.name : t("app.noProject")}
                </StatusItem>
                <VideoSizeStatus />
                <PlaybackStatus />
              </>
            )
          }
          right={
            <JobStatus>
              <StatusItem>
                {t("app.version", { version: userText(window.kinetic?.app.version ?? "") })}
              </StatusItem>
            </JobStatus>
          }
        />
        {/* the command overlays: every one registered (commands/overlay-registry.ts) */}
        <Overlays windowKey={MAIN_WINDOW} />
        <CrashDialog />
        <FileDropOverlay />
        <ClipAdded />
        <Toasts toasts={toasts} onDismiss={dismiss} windowKey={MAIN_WINDOW} />
      </div>
      <BlockedScrim windowKey={MAIN_WINDOW} />
    </>
  );
}

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}
