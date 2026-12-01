/**
 * The shell frame: menu bar (slot), dock area, status bar and toasts. Later tasks fill the slots:
 * the menu bar from the command registry, the dock area from the layout module, the status bar
 * and toasts from the store. `#kit` shows the kit showcase in the dock area (for look reviews).
 */
import { type ReactNode, useEffect, useState } from "react";
import { registerDefaultCommands } from "../commands/defaults.js";
import { useOverlay } from "../commands/overlays.js";
import { Palette } from "../commands/Palette.js";
import { installKeyHandler, runCommand } from "../commands/registry.js";
import { ShortcutList } from "../commands/ShortcutList.js";
import { FolderIcon, KineticMark } from "../look/icons.js";
import { KitShowcase } from "../look/KitShowcase.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { useStore } from "../store.js";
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

  useEffect(() => {
    const offCommands = registerDefaultCommands({ notify: (text) => toast(text) });
    const offKeys = installKeyHandler(window);
    return () => {
      offKeys();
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
          (children ?? (
            <EmptyState
              icon={<FolderIcon />}
              title="No project open"
              body="Open a project folder to preview it here. Kinetic reloads it whenever you save a file."
              actions={
                <Button
                  variant="primary"
                  tooltip="Open project"
                  shortcut="Ctrl+O"
                  onClick={() => void runCommand("file.open")}
                >
                  Open project…
                </Button>
              }
            />
          ))
        )}
      </main>
      <StatusBar
        left={kit ? <KitStatus /> : <StatusItem>No project</StatusItem>}
        right={<StatusItem>Kinetic {window.kinetic?.app.version}</StatusItem>}
      />
      <Palette open={overlay === "palette"} />
      <ShortcutList open={overlay === "shortcuts"} />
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
      <StatusItem tone="bad" onClick={() => {}} tooltip="Show problems">
        2 problems
      </StatusItem>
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
