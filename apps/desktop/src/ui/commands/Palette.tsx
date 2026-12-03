/**
 * The command palette (Ctrl+K): type to filter every available command by title, Up/Down to
 * choose, Enter to run, Esc to close. Focus stays in the text field; the highlighted result is
 * announced through aria-activedescendant.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { CheckIcon, IconSizeProvider } from "../look/icons.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Kbd } from "../look/kit/Kbd.js";
import { TextField } from "../look/kit/TextField.js";
import "./commands.css";
import { formatShortcut } from "./keys.js";
import { setOverlay } from "./overlays.js";
import {
  getCommandsVersion,
  groupName,
  runCommand,
  searchCommands,
  subscribeCommands,
} from "./registry.js";

/** A command's on/off state; a `checked` that throws or answers anything but true is off. */
function isOn(checked: () => boolean): boolean {
  try {
    return checked() === true;
  } catch {
    return false;
  }
}

export function Palette({ open }: { open: boolean }) {
  const close = () => setOverlay(null);
  // The dialog focuses its close button when it opens (its effect runs first); the field wants it.
  useEffect(() => {
    if (open) document.querySelector<HTMLInputElement>("[data-palette] input")?.focus();
  }, [open]);
  return (
    <Dialog open={open} title={t("palette.title")} onClose={close}>
      {open && <PaletteBody close={close} />}
    </Dialog>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const version = useSyncExternalStore(subscribeCommands, getCommandsVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when commands are registered
  const results = useMemo(() => searchCommands(query), [query, version]);
  const active = Math.min(index, Math.max(0, results.length - 1));
  const optionId = (i: number) => `${listId}-${i}`;

  useEffect(() => {
    root.current?.querySelector(`[id="${optionId(active)}"]`)?.scrollIntoView({ block: "nearest" });
  });

  const run = (i: number) => {
    const c = results[i];
    if (!c) return;
    close();
    void runCommand(c.id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setIndex((active + step + results.length) % results.length);
    } else if (e.ctrlKey && e.key.toLowerCase() === "k") {
      close();
    } else {
      return;
    }
    e.preventDefault();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys from the search field bubble up to here
    <div ref={root} className="k-palette" data-palette onKeyDown={onKeyDown}>
      <TextField
        label={t("palette.search")}
        value={query}
        placeholder={t("palette.placeholder")}
        onChange={(v) => {
          setQuery(v);
          setIndex(0);
        }}
        onEnter={() => run(active)}
        combobox={{
          controls: listId,
          expanded: results.length > 0,
          activeDescendant: results.length > 0 ? optionId(active) : undefined,
        }}
      />
      {results.length === 0 ? (
        <p className="k-palette-empty">{t("palette.none", { query: userText(query) })}</p>
      ) : (
        <div id={listId} role="listbox" aria-label={t("palette.list")} className="k-palette-list">
          {results.map((c, i) => (
            <div
              key={c.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              aria-checked={c.checked ? isOn(c.checked) : undefined}
              tabIndex={-1}
              className={i === active ? "k-palette-item k-palette-item--active" : "k-palette-item"}
              onPointerMove={() => setIndex(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => run(i)}
              onKeyDown={() => {}}
            >
              <span className="k-palette-title">{c.title}</span>
              {c.checked && isOn(c.checked) && (
                <span className="k-palette-check" aria-hidden="true">
                  <IconSizeProvider size="sm">
                    <CheckIcon />
                  </IconSizeProvider>
                </span>
              )}
              {c.detail && <span className="k-palette-detail">{c.detail}</span>}
              <span className="k-palette-cat">{groupName(c.category)}</span>
              {c.shortcut && <Kbd className="k-palette-kbd">{formatShortcut(c.shortcut)}</Kbd>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
