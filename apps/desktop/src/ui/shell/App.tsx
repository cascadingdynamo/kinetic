/**
 * The shell frame: menu bar (slot), dock area, status bar and toasts. Later tasks fill the slots:
 * the menu bar from the command registry, the dock area from the layout module, the status bar
 * and toasts from the store. `#kit` shows the kit showcase in the dock area (for look reviews).
 */
import { type ReactNode, useEffect, useState } from "react";
import { setOverlay, useOverlay } from "../commands/overlays.js";
import { Palette } from "../commands/Palette.js";
import { ShortcutList } from "../commands/ShortcutList.js";
import { KineticMark } from "../look/icons.js";
import { KitShowcase, KitStatus } from "../look/KitShowcase.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { GoToFrame } from "../panels/preview/GoToFrame.js";
import { useStore } from "../store.js";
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
  const project = useStore((s) => s.project);

  // The setup, with the project connection (the smoke "shell mounted" signal) last.
  useEffect(() => startShell(toast), [toast]);

  return (
    <div className="k-app">
      <header className="k-menubar">
        <span className="k-mark">
          <KineticMark />
          Kinetic
        </span>
        <nav className="k-menubar-slot" aria-label="Menu bar">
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
              <StatusItem>{project ? project.name : "No project"}</StatusItem>
              <VideoSizeStatus />
              <PlaybackStatus />
            </>
          )
        }
        right={<StatusItem>Kinetic {window.kinetic?.app.version}</StatusItem>}
      />
      <Palette open={overlay === "palette"} />
      <ShortcutList open={overlay === "shortcuts"} />
      <SettingsDialog open={overlay === "settings"} />
      <GoToFrame open={overlay === "goto"} onClose={() => setOverlay(null)} />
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
