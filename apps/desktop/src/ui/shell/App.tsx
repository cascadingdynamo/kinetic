/**
 * The shell frame: menu bar (slot), dock area, status bar and toasts. Later tasks fill the slots:
 * the menu bar from the command registry, the dock area from the layout module, the status bar
 * and toasts from the store. `#kit` shows the kit showcase in the dock area (for look reviews).
 */
import { type ReactNode, useEffect, useState } from "react";
import { registerBuiltInCheckSources } from "../checks/builtin-sources.js";
import { installCommandErrorReporter } from "../command-errors.js";
import { registerDefaultCommands } from "../commands/defaults.js";
import { setOverlay, useOverlay } from "../commands/overlays.js";
import { Palette } from "../commands/Palette.js";
import { registerProjectCommands } from "../commands/project.js";
import { installKeyHandler } from "../commands/registry.js";
import { ShortcutList } from "../commands/ShortcutList.js";
import { createKineticApi } from "../extension-api/host.js";
import { CloseIcon, KineticMark } from "../look/icons.js";
import { KitShowcase } from "../look/KitShowcase.js";
import { Badge, BadgeSlot } from "../look/kit/Badge.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { watchChecksForOutput } from "../output/events.js";
import { registerOutputStatus } from "../output/status.js";
import { registerPlaybackCommands } from "../panels/preview/commands.js";
import { GoToFrame } from "../panels/preview/GoToFrame.js";
import { startPlayback } from "../panels/preview/playback.js";
import { connectProject } from "../project.js";
import { useStore } from "../store.js";
import { CrashDialog } from "./CrashDialog.js";
import { Dock } from "./Dock.js";
import { FileDropOverlay } from "./FileDropOverlay.js";
import { PlaybackStatus, VideoSizeStatus } from "./PlaybackStatus.js";
import { SettingsDialog } from "./SettingsDialog.js";
import { StartScreen } from "./StartScreen.js";
import { StatusBar } from "./StatusBar.js";
import { Toasts } from "./Toasts.js";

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

  useEffect(() => {
    const offCommands = registerDefaultCommands();
    const offProject = registerProjectCommands();
    const offPlaybackCommands = registerPlaybackCommands();
    const offPlayback = startPlayback();
    const offErrors = installCommandErrorReporter();
    const offOutputEvents = watchChecksForOutput();
    const offOutputStatus = registerOutputStatus(createKineticApi("output"));
    const offKeys = installKeyHandler(window);
    const offConnect = connectProject();
    const offChecks = registerBuiltInCheckSources(createKineticApi("checks"));
    // A settings file that could not be read was reset at start: say so once.
    void window.kinetic.settings
      .notice()
      .then((n) => n && toast(n, "warn"))
      .catch(() => {});
    const offNotice = window.kinetic.settings.onNotice?.((n) => toast(n, "warn")) ?? (() => {});
    return () => {
      offNotice();
      offChecks();
      offConnect();
      offKeys();
      offErrors();
      offOutputEvents();
      offOutputStatus();
      offPlayback();
      offPlaybackCommands();
      offProject();
      offCommands();
    };
  }, [toast]);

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

function KitStatus() {
  return (
    <>
      <StatusItem>Frame 124</StatusItem>
      <StatusItem>00:04.03</StatusItem>
      <StatusItem>2×</StatusItem>
      <StatusItem tone="warn">Dropping frames</StatusItem>
      <Tooltip title="2 errors">
        <button type="button" className="k-status-item" aria-label="2 errors">
          <BadgeSlot>
            <Badge name="error" tone="bad" icon={<CloseIcon />} count={2} />
          </BadgeSlot>
        </button>
      </Tooltip>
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
