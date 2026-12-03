/**
 * The dock area: mounts the layout module, restores the saved layout (or the Edit preset),
 * autosaves every change to settings 300 ms after it settles, registers the layout commands and
 * the built-in panels, asks for a name when saving a preset, and suggests Compact (never forces
 * it) once when the window is narrow.
 */
import { useEffect, useRef, useState } from "react";
import {
  BUILT_IN_PRESETS,
  layout,
  layoutTestHooks,
  registerLayoutCommands,
  type UserPreset,
} from "../layout/index.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { TextField } from "../look/kit/TextField.js";
import { registerBuiltInPanels } from "../panels/builtins.js";
import { beginWork } from "../settled.js";
import { useStore } from "../store.js";
import { exposeForTests } from "../test-hooks.js";

export const AUTOSAVE_MS = 300;
/** Below this window width the Edit layout gets cramped; Compact is suggested. */
export const COMPACT_BELOW = 1400;
const COMPACT_TEXT = "The Compact layout fits this window better.";

export function Dock() {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useStore((s) => s.toast);
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    registerBuiltInPanels();
    layout.mount(el);
    // A handle for the integration tests and for poking at the layout from devtools.
    exposeForTests("__kineticLayout", { ...layout, ...layoutTestHooks });
    const offCommands = registerLayoutCommands({
      savePreset: () => setNaming(true),
      notify: (t) => toast(t),
    });
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let endSave = () => {};
    let offChange = () => {};
    let offPresets = () => {};
    let offResize = () => {};

    void window.kinetic.settings.get().then((s) => {
      if (!alive) return;
      layout.setUserPresets(s.userPresets as UserPreset[]);
      const { notice } = layout.restoreOrDefault(s.layout);
      if (notice) toast(notice, "warn");
      offChange = layout.onChange(() => {
        clearTimeout(timer);
        endSave();
        // until the save is written (test hooks' whenSettled)
        const end = beginWork("layout autosave");
        endSave = end;
        timer = setTimeout(() => {
          void window.kinetic.settings
            .update({ layout: layout.serialize() })
            .catch(() => {})
            .finally(end);
        }, AUTOSAVE_MS);
      });
      offPresets = layout.onPresetsChange(() => {
        void window.kinetic.settings.update({ userPresets: layout.userPresets() });
      });
      offResize = suggestCompactOnce(s.dismissedCompactHint, toast);
    });

    return () => {
      alive = false;
      clearTimeout(timer);
      endSave();
      offChange();
      offPresets();
      offResize();
      offCommands();
      layout.unmount();
    };
  }, [toast]);

  return (
    <>
      <div ref={ref} className="k-dock-host" data-dock />
      <SavePresetDialog open={naming} onClose={() => setNaming(false)} />
    </>
  );
}

/** Suggests Compact the first time the window is narrower than COMPACT_BELOW (at start or
    after a resize), at most once per run, unless the user said "Don't ask again". */
function suggestCompactOnce(
  dismissed: boolean,
  toast: ReturnType<typeof useStore.getState>["toast"],
): () => void {
  if (dismissed) return () => {};
  let asked = false;
  const check = () => {
    if (asked || window.innerWidth >= COMPACT_BELOW) return;
    asked = true;
    window.removeEventListener("resize", check);
    toast(COMPACT_TEXT, "info", [
      { label: "Use Compact", run: () => layout.applyPreset("Compact") },
      {
        label: "Don't ask again",
        run: () => void window.kinetic.settings.update({ dismissedCompactHint: true }),
      },
    ]);
  };
  window.addEventListener("resize", check);
  check();
  return () => window.removeEventListener("resize", check);
}

function SavePresetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>();
  const toast = useStore((s) => s.toast);

  useEffect(() => {
    if (!open) return;
    setName("");
    setError(undefined);
    // The dialog focuses its first control (Close); the name is what the user wants to type.
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>("[data-save-preset] input")?.focus(),
    );
  }, [open]);

  const save = () => {
    const n = name.trim();
    if (!n) return setError("Type a name for this layout.");
    if ((BUILT_IN_PRESETS as readonly string[]).includes(n)) {
      return setError(`“${n}” is a built-in layout. Pick another name.`);
    }
    const replacing = layout.userPresets().some((p) => p.name === n);
    layout.savePreset(n);
    onClose();
    toast(
      replacing ? `Layout “${n}” updated.` : `Layout “${n}” saved. Find it in the Layout menu.`,
    );
  };

  return (
    <Dialog
      open={open}
      title="Save layout as preset"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div data-save-preset>
        <TextField
          label="Name"
          value={name}
          onChange={(v) => {
            setName(v);
            setError(undefined);
          }}
          placeholder="e.g. Review"
          hint="Saving under an existing name replaces that layout."
          error={error}
          onEnter={save}
        />
      </div>
    </Dialog>
  );
}
