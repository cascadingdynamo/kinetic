/**
 * The kit on one page (shown at `#kit`), for reviewing the look with the owner and for screenshot
 * checks at 1280x800 and 4K. Not a product screen.
 */
import { useCallback, useRef, useState } from "react";
import { AlertIcon, FolderIcon, LoopIcon, PauseIcon, PlayIcon, SettingsIcon } from "./icons.js";
import { Button } from "./kit/Button.js";
import { Dialog } from "./kit/Dialog.js";
import { EmptyState } from "./kit/EmptyState.js";
import { IconButton } from "./kit/IconButton.js";
import { Menu } from "./kit/Menu.js";
import { NumberField } from "./kit/NumberField.js";
import { Select } from "./kit/Select.js";
import { TextField } from "./kit/TextField.js";
import { Toast } from "./kit/Toast.js";
import { Toggle } from "./kit/Toggle.js";

type Safe = "none" | "tiktok" | "shorts" | "reels";

export function KitShowcase({ toast }: { toast: (text: string, tone?: "ok" | "bad") => void }) {
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [name, setName] = useState("hello-short");
  const [fps, setFps] = useState(30);
  const [safe, setSafe] = useState<Safe>("tiktok");
  const [snap, setSnap] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLSpanElement>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const viewItems = [
    { label: "Zoom to fit", shortcut: "Shift+Z", onSelect: () => {} },
    { label: "Actual size", shortcut: "Ctrl+1", onSelect: () => {} },
    { separator: true as const },
    { label: "Full screen", shortcut: "F11", onSelect: () => {} },
    { label: "Reset layout", disabled: true, onSelect: () => {} },
  ];

  return (
    <div className="k-kit">
      <section className="k-kit-panel" aria-label="Transport and buttons">
        <h3 className="k-kit-head">Buttons</h3>
        <div className="k-kit-row">
          <IconButton
            icon={playing ? <PauseIcon /> : <PlayIcon />}
            label={playing ? "Pause" : "Play"}
            shortcut="Space"
            onClick={() => setPlaying(!playing)}
          />
          <IconButton
            icon={<LoopIcon />}
            label="Loop"
            shortcut="Ctrl+L"
            pressed={loop}
            onClick={() => setLoop(!loop)}
          />
          <IconButton icon={<SettingsIcon />} label="Settings" shortcut="Ctrl+," />
          <span className="k-kit-gap" />
          <Button variant="primary" onClick={() => toast("Project opened", "ok")}>
            Open project…
          </Button>
          <Button onClick={() => setDialog(true)}>Settings…</Button>
          <Button variant="ghost">Reset</Button>
          <Button variant="danger" onClick={() => toast("Layout preset deleted", "bad")}>
            Delete preset
          </Button>
          <Button disabled>Export</Button>
          <Button size="sm" icon={<FolderIcon />}>
            Small
          </Button>
        </div>
        <h3 className="k-kit-head">Fields</h3>
        <div className="k-kit-grid">
          <TextField label="Project name" value={name} onChange={setName} hint="Folder name" />
          <NumberField
            label="Frame rate"
            value={fps}
            onChange={setFps}
            min={1}
            max={120}
            unit="fps"
          />
          <Select
            label="Safe area"
            value={safe}
            onChange={setSafe}
            options={[
              { value: "none", label: "None" },
              { value: "tiktok", label: "TikTok" },
              { value: "shorts", label: "YouTube Shorts" },
              { value: "reels", label: "Instagram Reels" },
            ]}
          />
          <TextField
            label="Editor command"
            value="kate --line {line}"
            onChange={() => {}}
            error="Add {file} so the editor knows which file to open"
          />
        </div>
        <div className="k-kit-row">
          <Toggle label="Snap to frames" checked={snap} onChange={setSnap} />
          <Toggle label="Show safe area" checked={false} onChange={() => {}} />
        </div>
      </section>

      <section className="k-kit-panel" aria-label="Menu and toasts">
        <h3 className="k-kit-head">Menu</h3>
        <span ref={menuButton} className="k-kit-menu">
          <Button
            size="sm"
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            onClick={() => {
              const r = menuButton.current?.getBoundingClientRect();
              const gap = Number.parseFloat(
                getComputedStyle(document.documentElement).getPropertyValue("--k-space-1"),
              );
              if (r) setMenuAt({ x: r.left, y: r.bottom + gap });
            }}
          >
            View menu
          </Button>
        </span>
        {menuAt && <Menu at={menuAt} label="View" onClose={closeMenu} items={viewItems} />}
        <div className="k-kit-menu">
          <Menu inline at={{ x: 0, y: 0 }} label="View" onClose={closeMenu} items={viewItems} />
        </div>
        <h3 className="k-kit-head">Toasts</h3>
        <div className="k-kit-col">
          <Toast text="project.json reloaded" tone="ok" onDismiss={() => {}} />
          <Toast text="2 components rebuilt" onDismiss={() => {}} />
          <Toast text="Title.tsx failed to build" tone="bad" onDismiss={() => {}} />
        </div>
      </section>

      <section className="k-kit-panel k-kit-wide" aria-label="Empty state">
        <EmptyState
          icon={<AlertIcon />}
          title="All checks pass"
          body="Validation, build and render errors show up here as you work."
        />
      </section>

      <Dialog
        open={dialog}
        title="Settings"
        onClose={() => setDialog(false)}
        footer={
          <>
            <Button onClick={() => setDialog(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => setDialog(false)}>
              Save
            </Button>
          </>
        }
      >
        <NumberField
          label="Interface size"
          value={100}
          onChange={() => {}}
          min={80}
          max={200}
          unit="%"
        />
        <Toggle label="Reopen the last project" checked onChange={() => {}} />
      </Dialog>
    </div>
  );
}
