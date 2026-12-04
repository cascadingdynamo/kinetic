/**
 * The command palette (Ctrl+K): type to filter every entry (`entries.ts`: commands, and what other
 * providers add) by title, Up/Down to choose, Enter to run, Esc to close. Focus stays in the text
 * field; the highlighted result is announced through aria-activedescendant.
 *
 * Each entry is a kit `MenuRow` (`row.ts`), so titles and key slots line up down the list (the
 * zig-zag of the old row is gone). The area shows only as quiet section headers in the unfiltered
 * list, and in each row's tooltip when filtered. An unavailable row is dimmed with its reason:
 * the arrows reach it, Enter on it does nothing and the palette stays open.
 *
 * The highlight follows the entry's id, not its place: when the list is rebuilt while open (a
 * check flips, a recent project moves), the same entry stays highlighted; if it is gone, the
 * highlight stays at its place, on a live row.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { setOverlay } from "../commands/overlays.js";
import { Dialog } from "../look/kit/Dialog.js";
import { MenuRow } from "../look/kit/MenuRow.js";
import { TextField } from "../look/kit/TextField.js";
import { searchEntries } from "./entries.js";
import { getLiveEntriesVersion, subscribeLiveEntries } from "./live.js";
import { rowLook } from "./row.js";
import "./palette.css";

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

/** The highlighted entry: its id, and its place when last seen (where the highlight stays if it goes). */
interface Highlight {
  id: string | null;
  index: number;
}

function PaletteBody({ close }: { close: () => void }) {
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<Highlight>({ id: null, index: 0 });
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const version = useSyncExternalStore(subscribeLiveEntries, getLiveEntriesVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the entries change
  const results = useMemo(() => searchEntries(query), [query, version]);
  const filtered = query.trim() !== "";
  const byId = lit.id === null ? -1 : results.findIndex((e) => e.id === lit.id);
  const active = byId >= 0 ? byId : Math.min(lit.index, Math.max(0, results.length - 1));
  const activeId = results[active]?.id ?? null;
  const optionId = (i: number) => `${listId}-${i}`;
  const headId = (i: number) => `${listId}-head-${i}`;

  // keep the highlight's id and place current (a gone entry's place is taken by a live one)
  useEffect(() => {
    if (activeId !== lit.id || active !== lit.index) setLit({ id: activeId, index: active });
  }, [activeId, active, lit]);

  // the highlighted row in view, with its section's header when it is the section's first row
  useEffect(() => {
    const at = (id: string) => root.current?.querySelector(`[id="${id}"]`);
    at(headId(active))?.scrollIntoView({ block: "nearest" });
    at(optionId(active))?.scrollIntoView({ block: "nearest" });
  });

  const run = (i: number) => {
    const entry = results[i];
    if (!entry || entry.unavailable !== undefined) return;
    close();
    entry.run("palette");
  };
  const highlight = (i: number) => setLit({ id: results[i]?.id ?? null, index: i });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      highlight((active + step + results.length) % results.length);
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
          setLit({ id: null, index: 0 });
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
            <PaletteRow
              key={entry.id}
              head={
                !filtered && entry.section !== results[i - 1]?.section ? entry.section : undefined
              }
              headId={headId(i)}
            >
              <MenuRow
                {...rowLook(entry, filtered)}
                id={optionId(i)}
                active={i === active}
                onPick={() => run(i)}
                onHover={() => {
                  if (i !== active) highlight(i);
                }}
              />
            </PaletteRow>
          ))}
        </div>
      )}
    </div>
  );
}

/** A row, after its section's header when it starts a section (unfiltered list only). */
function PaletteRow({
  head,
  headId,
  children,
}: {
  head: string | undefined;
  headId: string;
  children: React.ReactNode;
}) {
  return (
    <>
      {head !== undefined && (
        // the area: a quiet header, not an option (the arrows skip it)
        <div id={headId} role="presentation" className="k-palette-head">
          {head}
        </div>
      )}
      {children}
    </>
  );
}
