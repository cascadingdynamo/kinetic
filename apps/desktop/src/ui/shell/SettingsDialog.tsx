/**
 * Settings (Ctrl+,): the interface size and the editor command.
 * - Interface size: a slider and a number field for the same value (80 to 200 %). The page
 *   resizes while you drag or type; the value is saved when you let go, press Enter or leave.
 * - Editor: the command that opens a file at a line. It must contain {file}; an empty command
 *   means "find Kate or VS Code for me". Saved when it is valid and you leave the field.
 */
import { useEffect, useId, useRef, useState } from "react";
import { coreSetting } from "../../shared/settings/core.js";
import { resolveValue } from "../../shared/settings/define.js";
import { getSettingsSection, setOverlay } from "../commands/overlays.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Fieldset } from "../look/kit/Fieldset.js";
import { NumberField } from "../look/kit/NumberField.js";
import { Slider } from "../look/kit/Slider.js";
import { TextField } from "../look/kit/TextField.js";
import { useStore } from "../store.js";

export const SIZE_MIN = 80;
export const SIZE_MAX = 200;
const SIZE_STEP = 5;

export const EDITOR_PRESETS = [
  { id: "kate", label: "Kate", command: "kate --line {line} {file}" },
  { id: "vscode", label: "VS Code", command: "code --goto {file}:{line}" },
] as const;

export const FILE_MISSING = "Add {file} so the editor knows which file to open";

/** What is wrong with an editor command, in words to show; undefined when it is fine. */
export function editorCommandError(command: string): string | undefined {
  const c = command.trim();
  return c === "" || c.includes("{file}") ? undefined : FILE_MISSING;
}

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");
const EDITOR = coreSetting("kinetic.editing.editorCommand", "string");

const toPercent = (scale: number) => Math.round(scale * 100);

export function SettingsDialog({ open }: { open: boolean }) {
  const close = () => setOverlay(null);
  return (
    <Dialog
      open={open}
      title="Settings"
      onClose={close}
      footer={
        <Button variant="primary" onClick={close} data-autofocus>
          Done
        </Button>
      }
    >
      <SettingsBody />
    </Dialog>
  );
}

/** Mounted each time the dialog opens, so it always starts from what is saved. */
function SettingsBody() {
  const [loaded, setLoaded] = useState<{ percent: number; command: string } | null>(null);
  useEffect(() => {
    let live = true;
    void window.kinetic.settings.all().then(({ user, machine }) => {
      if (!live) return;
      const scale = resolveValue(UI_SCALE, user[UI_SCALE.id], Object.hasOwn(user, UI_SCALE.id));
      const command = resolveValue(EDITOR, machine[EDITOR.id], Object.hasOwn(machine, EDITOR.id));
      setLoaded({ percent: toPercent(scale.value), command: command.value });
    });
    return () => {
      live = false;
    };
  }, []);
  if (!loaded) return null;
  return (
    <div data-settings className="k-settings">
      <SizeSection initial={loaded.percent} />
      <EditorSection initial={loaded.command} />
    </div>
  );
}

function SizeSection({ initial }: { initial: number }) {
  const toast = useStore((s) => s.toast);
  const headingId = useId();
  const [percent, setPercent] = useState(initial);
  const saved = useRef(initial);
  const latest = useRef(initial);

  /** Resizes the page now (live), without saving. */
  const preview = (p: number) => {
    latest.current = p;
    setPercent(p);
    window.kinetic.window.setZoom(p / 100).catch(() => {});
  };
  const save = () => {
    const p = latest.current;
    if (p === saved.current) return;
    saved.current = p;
    window.kinetic.settings.set("user", UI_SCALE.id, p / 100).catch(() => {
      toast("Couldn't save the interface size. It will reset next time you start Kinetic.", "bad");
    });
  };
  // Closing the dialog (Escape) while the slider has focus still saves the last size.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);

  return (
    <section className="k-settings-section" aria-labelledby={headingId}>
      <h3 id={headingId} className="k-settings-head">
        Interface size
      </h3>
      <Slider
        label="Size"
        name="Interface size"
        hint="Makes text and controls larger or smaller. Changes apply as you go."
        min={SIZE_MIN}
        max={SIZE_MAX}
        step={SIZE_STEP}
        value={percent}
        valueText={(v) => `${v} percent`}
        onChange={preview}
        onCommit={save}
      />
      <div className="k-settings-size">
        <NumberField
          label="Percent"
          unit="%"
          value={percent}
          min={SIZE_MIN}
          max={SIZE_MAX}
          step={SIZE_STEP}
          onChange={(p) => {
            preview(p);
            save();
          }}
        />
        <Button
          onClick={() => {
            preview(100);
            save();
          }}
          disabled={percent === 100}
        >
          Reset to 100%
        </Button>
      </div>
    </section>
  );
}

function EditorSection({ initial }: { initial: string }) {
  const toast = useStore((s) => s.toast);
  const headingId = useId();
  const root = useRef<HTMLElement>(null);
  const [command, setCommand] = useState(initial);
  const saved = useRef(initial);
  const latest = useRef(initial);
  const error = editorCommandError(command);

  const change = (c: string) => {
    latest.current = c;
    setCommand(c);
  };
  const save = () => {
    const c = latest.current.trim();
    if (editorCommandError(c) || c === saved.current) return;
    saved.current = c;
    // An empty command clears the setting: Kinetic looks for Kate, then VS Code.
    (c === ""
      ? window.kinetic.settings.reset("machine", EDITOR.id)
      : window.kinetic.settings.set("machine", EDITOR.id, c)
    ).catch(() => toast("Couldn't save the editor command.", "bad"));
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);

  // "Choose an editor" lands here with focus in the field (after the dialog has opened).
  useEffect(() => {
    if (getSettingsSection() !== "editor") return;
    const t = setTimeout(() => root.current?.querySelector("input")?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <section ref={root} className="k-settings-section" aria-labelledby={headingId} onBlur={save}>
      <h3 id={headingId} className="k-settings-head">
        Editor
      </h3>
      <TextField
        label="Editor command"
        value={command}
        onChange={change}
        placeholder="Leave empty to use Kate or VS Code"
        hint="Use {file} for the file and {line} for the line number."
        error={error}
        onEnter={save}
      />
      <Fieldset legend="Presets">
        {EDITOR_PRESETS.map((p) => (
          <Button
            key={p.id}
            data-preset={p.id}
            onClick={() => {
              change(p.command);
              save();
            }}
          >
            {p.label}
          </Button>
        ))}
      </Fieldset>
    </section>
  );
}
