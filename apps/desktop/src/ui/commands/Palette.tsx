/**
 * The command palette (Ctrl+K): type to filter every available command by title, Up/Down to
 * choose, Enter to run, Esc to close. Focus stays in the text field; the highlighted result is
 * announced through aria-activedescendant.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../look/kit/Dialog.js";
import { TextField } from "../look/kit/TextField.js";
import { formatShortcut } from "./keys.js";
import { setOverlay } from "./overlays.js";
import { getCommandsVersion, runCommand, searchCommands, subscribeCommands } from "./registry.js";

export function Palette({ open }: { open: boolean }) {
  const close = () => setOverlay(null);
  // The dialog focuses its close button when it opens (its effect runs first); the field wants it.
  useEffect(() => {
    if (open) document.querySelector<HTMLInputElement>("[data-palette] input")?.focus();
  }, [open]);
  return (
    <Dialog open={open} title="Command palette" onClose={close}>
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
    const input = root.current?.querySelector("input");
    input?.setAttribute("role", "combobox");
    input?.setAttribute("aria-expanded", "true");
    input?.setAttribute("aria-controls", listId);
  }, [listId]);
  useEffect(() => {
    const input = root.current?.querySelector("input");
    if (results.length > 0) input?.setAttribute("aria-activedescendant", optionId(active));
    else input?.removeAttribute("aria-activedescendant");
    root.current?.querySelector(`[id="${optionId(active)}"]`)?.scrollIntoView({ block: "nearest" });
  });

  const run = (i: number) => {
    const c = results[i];
    if (!c) return;
    close();
    void runCommand(c.id).catch((err) => console.error(`Command "${c.id}" failed`, err));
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
        label="Search commands"
        value={query}
        placeholder="Type a command…"
        onChange={(v) => {
          setQuery(v);
          setIndex(0);
        }}
        onEnter={() => run(active)}
      />
      {results.length === 0 ? (
        <p className="k-palette-empty">No command matches “{query}”. Try fewer letters.</p>
      ) : (
        <div id={listId} role="listbox" aria-label="Commands" className="k-palette-list">
          {results.map((c, i) => (
            <div
              key={c.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              className={i === active ? "k-palette-item k-palette-item--active" : "k-palette-item"}
              onPointerMove={() => setIndex(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => run(i)}
              onKeyDown={() => {}}
            >
              <span className="k-palette-title">{c.title}</span>
              <span className="k-palette-cat">{c.category}</span>
              {c.shortcut && (
                <span className="k-kbd k-palette-kbd">{formatShortcut(c.shortcut)}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
