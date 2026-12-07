/**
 * The command palette (Ctrl+K): type to filter every entry (`entries.ts`: commands, and what other
 * providers add) by title, Up/Down to choose, Enter to run, Esc to close. Focus stays in the text
 * field; the highlighted result is announced through aria-activedescendant.
 *
 * Each entry is a kit `MenuRow` (`row.ts`), so titles and key slots line up down the list (the
 * zig-zag of the old row is gone). The area shows only as quiet section headers in the unfiltered
 * list (each area a `group` of options named by its header), and in each row's tooltip when
 * filtered (a flat list). An unavailable row is dimmed with its reason:
 * the arrows reach it, Enter on it does nothing and the palette stays open.
 *
 * The highlight follows the entry's id, not its place: when the list is rebuilt while open (a
 * check flips, a recent project moves), the same entry stays highlighted; if it is gone, the
 * highlight stays at its place, on a live row.
 *
 * The sheet hangs from one place under the menu bar (the kit Dialog's `place="top"`) and grows
 * downward over the app, so filtering never moves the field and nothing behind it moves. It has
 * no title bar or X: Esc or a press outside closes it. The list is capped at the Palette Rows
 * setting's rows (section headers count against it, it is a height) and, in a short window, at
 * the room left: the cap is CSS against the window, so a resize re-caps it with no listener.
 *
 * One sheet, two stages (`usePaletteStage`): the list, and asking for a value in place
 * (`AskStage.tsx`), its field where the search field was. A row that asks turns the list into the
 * ask; Back returns to the list as it was (its query and highlighted row), or to a fresh list when
 * the ask opened straight away (G with the Preview off screen). Either way the rest of the
 * keystroke that moved it (a held Enter, a held Backspace) ends there, so only a new press acts
 * in the new stage. The dialog keeps its name, Command Palette, in both.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PALETTE_ROWS_ID } from "../../shared/settings/core.js";
import { t, userText } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import {
  getPaletteStage,
  type PaletteListPlace,
  paletteBack,
  runFromPaletteList,
  setOverlay,
  usePaletteStage,
} from "../commands/overlays.js";
import { Dialog } from "../look/kit/Dialog.js";
import { useHostDocument } from "../look/kit/host-window.js";
import { Kbd } from "../look/kit/Kbd.js";
import { endHeldKeystrokes } from "../look/kit/keystroke.js";
import { MenuRow } from "../look/kit/MenuRow.js";
import { TextField } from "../look/kit/TextField.js";
import { cutFade, useIsCut } from "../look/kit/use-is-cut.js";
import { useSetting } from "../settings/use-setting.js";
import { isDeadAsk, useValueRequest, type ValueRequest } from "../values/registry.js";
import { runInWindow } from "../window-scope.js";
import { AskStage } from "./AskStage.js";
import { type ListedEntry, searchEntries } from "./entries.js";
import { isCloseKey, isTabKey } from "./keys.js";
import { getLiveEntriesVersion, subscribeLiveEntries } from "./live.js";
import { rowLook } from "./row.js";
import "./palette.css";

export function Palette({ open, windowKey }: { open: boolean; windowKey: string }) {
  const close = () => setOverlay(null, { in: windowKey });
  const stage = usePaletteStage(windowKey);
  const req = useValueRequest(windowKey) as ValueRequest<number> | null;
  const doc = useHostDocument();
  // The stage's field takes the keyboard when the sheet opens and whenever the stage changes;
  // an ask's value all selected, again for each request. After the dialog's own effect has shown
  // the sheet (this parent's effect runs after it).
  useEffect(() => {
    if (!open) return;
    const input = doc.querySelector<HTMLInputElement>("[data-palette] input");
    input?.focus();
    if (stage.stage === "ask") input?.select();
  }, [open, stage, doc]);
  // an ask with nothing left to ask for (its kind or type gone) closes: never an empty sheet
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checked whenever the request changes
  useEffect(() => {
    if (open && isDeadAsk(windowKey)) close();
  }, [open, stage, req]);
  const back = () => {
    paletteBack(windowKey);
    // a held Backspace's repeats must not eat the query it returns to
    endHeldKeystrokes();
  };
  return (
    <Dialog open={open} title={t("palette.title")} onClose={close} bare lightDismiss place="top">
      {open &&
        (stage.stage === "ask" ? (
          // keyed by the kind: the same kind asked again keeps its field (and its typed text)
          req && <AskStage key={req.kind.id} req={req} back={back} windowKey={windowKey} />
        ) : (
          <PaletteBody close={close} at={stage.at} windowKey={windowKey} />
        ))}
    </Dialog>
  );
}

/** The highlighted entry: its id, and its place when last seen (where the highlight stays if it goes). */
interface Highlight {
  id: string | null;
  index: number;
}

function PaletteBody({
  close,
  at,
  windowKey,
}: {
  close: () => void;
  at: PaletteListPlace | null;
  windowKey: string;
}) {
  // a fresh list, or the one an ask came from (Back), as it was
  const [query, setQuery] = useState(at?.query ?? "");
  const [lit, setLit] = useState<Highlight>({ id: null, index: at?.index ?? 0 });
  const root = useRef<HTMLDivElement>(null);
  const rows = useSetting<number>(PALETTE_ROWS_ID);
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

  // the highlighted row in view, with its section's header when it is the section's first row;
  // only when the highlight moves or its place in the list does (rows came or went above it: a
  // project opening), so a row that changes under it (a check flips) never scrolls the list
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the highlighted entry or its place changes
  useEffect(() => {
    const at = (id: string) => root.current?.querySelector(`[id="${id}"]`);
    at(headId(active))?.scrollIntoView({ block: "nearest" });
    at(optionId(active))?.scrollIntoView({ block: "nearest" });
  }, [activeId, active]);

  const run = (i: number) => {
    const entry = results[i];
    if (!entry || entry.unavailable !== undefined) return;
    close();
    // a command that asks in place gets this list as the place Back returns to
    // in this window: what it opens opens here
    runInWindow(windowKey, () =>
      runFromPaletteList({ query, index: i }, () => entry.run("palette")),
    );
    // the list turned into the ask in the same open sheet: the rest of the Enter that did it (a
    // held Enter's repeats) ends here, or it would apply at once
    if (getPaletteStage(windowKey).stage === "ask") endHeldKeystrokes();
  };
  const highlight = (i: number) => setLit({ id: results[i]?.id ?? null, index: i });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      highlight((active + step + results.length) % results.length);
    } else if (isTabKey(e)) {
      // Tab and Shift+Tab stay in the field
    } else if (isCloseKey(e)) {
      close();
    } else {
      return;
    }
    e.preventDefault();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys from the search field bubble up to here
    <div
      ref={root}
      className="k-palette"
      data-palette
      onKeyDown={onKeyDown}
      style={{ "--k-palette-rows": rows } as React.CSSProperties}
    >
      <TextField
        label={t("palette.search")}
        // owner: no visible "Search Commands" over the field; it stays the field's name
        labelHidden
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
          {sections(results, filtered).map(({ head, from, rows }) => {
            const drawn = rows.map((entry, k) => {
              const i = from + k;
              return (
                <MenuRow
                  key={entry.id}
                  {...rowLook(entry, filtered)}
                  id={optionId(i)}
                  active={i === active}
                  onPick={() => run(i)}
                  onHover={() => {
                    if (i !== active) highlight(i);
                  }}
                />
              );
            });
            // filtered: one flat list; the area is in each row's tooltip
            if (head === undefined) return drawn;
            // unfiltered: each area a group of options named by its header (APG "Listbox with
            // grouped options"); the arrows skip the header
            return (
              // biome-ignore lint/a11y/useSemanticElements: a group of options inside a listbox (APG), not a form's fieldset
              <div
                // by its header alone: a row added above it shifts `from`, not the group
                key={head}
                role="group"
                aria-labelledby={headId(from)}
                className="k-palette-group"
              >
                <div id={headId(from)} role="presentation" className="k-palette-head">
                  {head}
                </div>
                {drawn}
              </div>
            );
          })}
        </div>
      )}
      <ActionLine entry={results[active]} />
    </div>
  );
}

/**
 * The action line (owner: "a fixed-height line under the list says what Enter does for the
 * highlighted row, in plain words. For an unavailable row it gives the reason."): the same words
 * the highlighted option carries as its description, so the line is `aria-hidden` (one voice per
 * fact). The Enter key shows only where Enter acts; it is hidden, its box kept, on an unavailable
 * row and with no row, so the line never changes its size.
 */
function ActionLine({ entry }: { entry: ListedEntry | undefined }) {
  const words = entry === undefined ? "" : (entry.unavailable ?? entry.does());
  const acts = entry !== undefined && entry.unavailable === undefined;
  // its end fades only when the words are cut (the kit's shared rule)
  const wordsEl = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(wordsEl, [words]);
  return (
    <div className="k-palette-action" aria-hidden="true">
      <span ref={wordsEl} className="k-palette-action-words" {...cutFade(cut)}>
        {words}
      </span>
      <span
        className={acts ? "k-palette-action-key" : "k-palette-action-key k-palette-action-key--off"}
      >
        <Kbd>{formatShortcut("Enter")}</Kbd>
      </span>
    </div>
  );
}

/** The rows by area, in list order: unfiltered, one part per area with its header; filtered,
    one part with none. `from` is the part's first row's place in the list. */
function sections(
  rows: readonly ListedEntry[],
  filtered: boolean,
): { head: string | undefined; from: number; rows: ListedEntry[] }[] {
  if (filtered) return [{ head: undefined, from: 0, rows: [...rows] }];
  const out: { head: string; from: number; rows: ListedEntry[] }[] = [];
  rows.forEach((e, i) => {
    const last = out[out.length - 1];
    if (last && last.head === e.section) last.rows.push(e);
    else out.push({ head: e.section, from: i, rows: [e] });
  });
  return out;
}

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    palette: true;
  }
}
/** Registers the palette (Ctrl+K) as the overlay "palette" (at startup: `registerBuiltInOverlays`). */
export function registerPaletteOverlay(): () => void {
  return registerOverlay({ id: "palette", component: Palette });
}
