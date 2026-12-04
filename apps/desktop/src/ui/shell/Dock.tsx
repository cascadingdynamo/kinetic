/**
 * The dock area: mounts the layout module, restores the saved layout (or the Edit preset),
 * autosaves every change to state 300 ms after it settles (at once when the app ends: shell/app-ending.ts), registers the layout commands and
 * the built-in panels, asks for a name when saving a preset, and suggests Compact (never forces
 * it) once when the window is narrow.
 */
import { useEffect, useRef, useState } from "react";
import { coreSetting } from "../../shared/settings/core.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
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
import { getValue, setValue } from "../settings/registry.js";
import { beginWork } from "../settled.js";
import { useStore } from "../store.js";
import { exposeForTests } from "../test-hooks.js";
import { onEnding } from "./app-ending.js";

export const AUTOSAVE_MS = 300;
/** Below this window width the Edit layout gets cramped; Compact is suggested. */
export const COMPACT_BELOW = 1400;
/** Saved layout presets: a setting (user scope); the layout itself is state. */
const PRESETS = coreSetting("kinetic.layout.presets", "json");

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
    let offRestart = () => {};

    // the presets through the settings runtime (loaded before the first render)
    void window.kinetic.state.get().then((s) => {
      if (!alive) return;
      layout.setUserPresets(getValue(PRESETS.id) as UserPreset[]);
      const { notice } = layout.restoreOrDefault(s.layout);
      if (notice) toast(notice, "warn");
      offChange = layout.onChange(() => {
        clearTimeout(timer);
        endSave();
        // until the save is written (test hooks' whenSettled)
        const end = beginWork("layout autosave");
        endSave = end;
        timer = setTimeout(() => {
          void window.kinetic.state
            .update({ layout: layout.serialize() })
            .catch(() => {})
            .finally(end);
        }, AUTOSAVE_MS);
      });
      offPresets = layout.onPresetsChange(() => {
        // its own toast is the only one: main's notice is for writes nobody asked for
        setValue(PRESETS.id, layout.userPresets()).catch(() =>
          toast(t("settings.layout.presets.saveFailed"), "warn"),
        );
      });
      offResize = suggestCompactOnce(s.dismissedCompactHint, toast);
      // every ending (a quit, a closed window, Restart Now) writes the layout now, not 300 ms
      // later (the next run reopens it); a failed write stops a restart, so nothing is lost
      offRestart = onEnding(async () => {
        clearTimeout(timer);
        try {
          await window.kinetic.state.update({ layout: layout.serialize() });
        } finally {
          endSave();
        }
      });
    });

    return () => {
      alive = false;
      clearTimeout(timer);
      endSave();
      offChange();
      offPresets();
      offResize();
      offRestart();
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
    toast(t("layout.compact.suggest"), "info", [
      { label: t("layout.compact.use"), run: () => layout.applyPreset("Compact") },
      {
        label: t("layout.compact.dismiss"),
        run: () => void window.kinetic.state.update({ dismissedCompactHint: true }),
      },
    ]);
  };
  window.addEventListener("resize", check);
  check();
  return () => window.removeEventListener("resize", check);
}

/** The name typed in Save Layout Preset, trimmed, and whether saving replaces a saved preset (E24). */
export function presetName(typed: string, saved: readonly { name: string }[]) {
  const name = typed.trim();
  return { name, replacing: name !== "" && saved.some((p) => p.name === name) };
}

function SavePresetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<UiText<"errorFix"> | undefined>();
  const toast = useStore((s) => s.toast);
  const typed = presetName(name, open ? layout.userPresets() : []);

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
    const { name: n, replacing } = presetName(name, layout.userPresets());
    if (!n) return setError(t("layout.save.noName"));
    if ((BUILT_IN_PRESETS as readonly string[]).includes(n)) {
      return setError(t("layout.save.builtIn", { name: userText(n) }));
    }
    layout.savePreset(n);
    onClose();
    const shown = userText(n);
    toast(
      replacing
        ? t("layout.save.replaced", { name: shown })
        : t("layout.save.saved", { name: shown }),
    );
  };

  return (
    <Dialog
      open={open}
      title={t("layout.save.title")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("layout.save.cancel")}</Button>
          <Button variant="primary" onClick={save} data-save-button>
            {/* Both words hold the button's room, so Save turning into Replace moves nothing;
                the hidden one is not read. */}
            <span className="k-swap">
              <span className={typed.replacing ? "k-swap-word k-swap-word--off" : "k-swap-word"}>
                {t("layout.save.save")}
              </span>
              <span className={typed.replacing ? "k-swap-word" : "k-swap-word k-swap-word--off"}>
                {t("layout.save.replace")}
              </span>
            </span>
          </Button>
        </>
      }
    >
      <div data-save-preset>
        <TextField
          label={t("layout.save.name")}
          value={name}
          onChange={(v) => {
            setName(v);
            setError(undefined);
          }}
          // the hint's line is always there: an error, the Replace hint, or empty (E24)
          reserveError
          {...(typed.replacing
            ? { hint: t("layout.save.replaces", { name: userText(typed.name) }) }
            : {})}
          error={error}
          onEnter={save}
        />
      </div>
    </Dialog>
  );
}
