/**
 * The shell frame: menu bar (slot), dock area, status bar and toasts. Later tasks fill the slots:
 * the menu bar from the command registry, the dock area from the layout module, the status bar
 * and toasts from the store. `#kit` shows the kit showcase in the dock area (for look reviews).
 */
import { type ReactNode, useEffect, useState } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { useOverlay, usePaletteStage } from "../commands/overlays.js";
import { ShortcutList } from "../commands/ShortcutList.js";
import { layout } from "../layout/api.js";
import { KitShowcase, KitStatus } from "../look/KitShowcase.js";
import { focusTopDialog } from "../look/kit/Dialog.js";
import { setFocusFallback } from "../look/kit/focus-modality.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Palette } from "../palette/Palette.js";
import { useStore } from "../store.js";
import { QuickValue } from "../values/QuickValue.js";
import { CrashDialog } from "./CrashDialog.js";
import { Dock } from "./Dock.js";
import { FileDropOverlay } from "./FileDropOverlay.js";
import { PlaybackStatus, VideoSizeStatus } from "./PlaybackStatus.js";
import { SettingsDialog } from "./SettingsDialog.js";
import { StartScreen } from "./StartScreen.js";
import { StatusBar } from "./StatusBar.js";
import { startShell } from "./start.js";
import { Toasts } from "./Toasts.js";
import "./shell.css";

export interface AppProps {
  menuBar?: ReactNode;
  children?: ReactNode;
}

export function App({ menuBar, children }: AppProps) {
  const toasts = useStore((s) => s.toasts);
  const toast = useStore((s) => s.toast);
  const dismiss = useStore((s) => s.dismissToast);
  const kit = useHash() === "#kit";
  const overlay = useOverlay();
  // the palette's ask stage is drawn by the quick value field for now (QuickValue)
  const stage = usePaletteStage();
  const project = useStore((s) => s.project);

  // The setup, with the project connection (the smoke "shell mounted" signal) last.
  useEffect(() => startShell(toast), [toast]);
  // Where the keyboard goes when focus would otherwise land on the page itself (the opener is
  // gone, or was nothing: a dialog run from the palette, whose field is gone when it closes): the
  // topmost open dialog, the active panel, else the main region.
  useEffect(
    () => setFocusFallback(() => focusTopDialog() || layout.focusActivePanel() || focusMain()),
    [],
  );

  return (
    <div className="k-app">
      <header className="k-menubar">
        <nav className="k-menubar-slot" aria-label={t("app.menuBar")}>
          {menuBar}
        </nav>
      </header>
      <main className="k-dock">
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
        items={!kit}
        left={
          kit ? (
            <KitStatus />
          ) : (
            <>
              <StatusItem>{project ? project.name : t("app.noProject")}</StatusItem>
              <VideoSizeStatus />
              <PlaybackStatus />
            </>
          )
        }
        right={
          <StatusItem>
            {t("app.version", { version: userText(window.kinetic?.app.version ?? "") })}
          </StatusItem>
        }
      />
      <Palette open={overlay === "palette" && stage.stage === "list"} />
      <QuickValue />
      <ShortcutList open={overlay === "shortcuts"} />
      <SettingsDialog open={overlay === "settings"} />
      <CrashDialog />
      <FileDropOverlay />
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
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

/**
 * Puts the keyboard on the main region (the dock area, or the start screen): never the body. It
 * is focusable only while it holds the focus (until the focus moves on in the page): a lasting tabindex would let a click on its empty
 * background take the focus too (and a focused region is not where Space plays from a click).
 */
function focusMain(): boolean {
  const main = document.querySelector<HTMLElement>("main.k-dock");
  if (!main) return false;
  if (!main.hasAttribute("tabindex")) {
    main.tabIndex = -1;
    // gone once the focus moves on inside the page; kept while the window is away (the focus
    // comes back to it when the window does)
    const off = (e: FocusEvent) => {
      if (e.relatedTarget === null) return;
      main.removeAttribute("tabindex");
      main.removeEventListener("focusout", off);
    };
    main.addEventListener("focusout", off);
  }
  main.focus({ preventScroll: true });
  return document.activeElement === main;
}
