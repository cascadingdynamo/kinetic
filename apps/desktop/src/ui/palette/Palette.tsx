/**
 * The command palette (Ctrl+K): type to filter every entry (`entries.ts`: commands, and what other
 * providers add) by title, Up/Down to choose, Enter to run, Esc to close. Focus stays in the text
 * field; the highlighted result is announced through aria-activedescendant.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import { setOverlay } from "../commands/overlays.js";
import { CheckIcon, IconSizeProvider } from "../look/icons.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Kbd } from "../look/kit/Kbd.js";
import { TextField } from "../look/kit/TextField.js";
import {
  getEntriesVersion,
  type PaletteEntry,
  searchEntries,
  subscribeEntries,
} from "./entries.js";
import "./palette.css";

/** An entry's check state, when Enter toggles or chooses it; undefined otherwise. */
const checkOf = (gutter: PaletteEntry["gutter"]): boolean | undefined =>
  gutter && "check" in gutter ? gutter.check : undefined;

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
  const version = useSyncExternalStore(subscribeEntries, getEntriesVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the entries change
  const results = useMemo(() => searchEntries(query), [query, version]);
  const active = Math.min(index, Math.max(0, results.length - 1));
  const optionId = (i: number) => `${listId}-${i}`;

  useEffect(() => {
    root.current?.querySelector(`[id="${optionId(active)}"]`)?.scrollIntoView({ block: "nearest" });
  });

  const run = (i: number) => {
    const entry = results[i];
    if (!entry) return;
    close();
    entry.run("palette");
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
          {results.map((entry, i) => (
            <div
              key={entry.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              aria-checked={checkOf(entry.gutter)}
              tabIndex={-1}
              className={i === active ? "k-palette-item k-palette-item--active" : "k-palette-item"}
              onPointerMove={() => setIndex(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => run(i)}
              onKeyDown={() => {}}
            >
              <span className="k-palette-title">{entry.title}</span>
              {checkOf(entry.gutter) && (
                <span className="k-palette-check" aria-hidden="true">
                  <IconSizeProvider size="sm">
                    <CheckIcon />
                  </IconSizeProvider>
                </span>
              )}
              {entry.value && <span className="k-palette-value">{entry.value}</span>}
              {entry.source && <span className="k-palette-detail">{entry.source}</span>}
              <span className="k-palette-cat">{entry.section}</span>
              {entry.shortcut && (
                <Kbd className="k-palette-kbd">{formatShortcut(entry.shortcut)}</Kbd>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
