/**
 * The quick value box: it draws the palette's ask stage (`usePaletteStage`, overlays.ts), where a
 * command asks for an app value whose home panel is not on screen, or that it was run for from the
 * palette (`requestValue`, registry.ts); the palette's own sheet takes it over later. It reads as
 * the command palette asking a question: the palette's
 * place and width, no header, and one line in the palette's field style, the command's name as a
 * prefix inside its left end, the value typed in figures after it, the type's range and the Enter
 * key quietly at its end. Under it, one line says what the type takes (`type.hint()`); on text
 * that is not a value the type's error words take that line's place (its room is held, so
 * nothing moves) and are announced. The field is named "<title>, editing", as the home field is,
 * and opens with the value formatted and all selected; a request while it is open selects all
 * again. Enter applies the value (read by the type, clamped to its bounds read at that moment)
 * and closes; Esc or a press outside apply nothing. Tab stays in the field. The value is followed
 * while the box is open (the typed text is not touched), and the box closes by itself when it goes
 * away (the project closed). Focus goes back where it was, as from the palette. Nothing here
 * knows any one type: the type supplies the words, bounds, parse and format.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { formatShortcut } from "../commands/keys.js";
import { setOverlay } from "../commands/overlays.js";
import { Dialog } from "../look/kit/Dialog.js";
import { Kbd } from "../look/kit/Kbd.js";
import { clampNumber } from "../look/kit/NumberField.js";
import { TextField } from "../look/kit/TextField.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { useStore } from "../store.js";
import {
  currentOf,
  fieldParse,
  isOpenRequest,
  type NumberValueField,
  useValueRequest,
  type ValueRequest,
} from "./registry.js";
import { editingName, requestName } from "./words.js";
import "./values.css";

export function QuickValue() {
  const req = useValueRequest() as ValueRequest<number> | null;
  // The last request: the closed dialog keeps its words (and stays mounted).
  const last = useRef(req);
  if (req) last.current = req;
  const shown = req ?? last.current;
  // Mounted from the first request on: closing it must run the dialog's own close (focus back).
  return shown ? (
    <Dialog
      open={req !== null}
      title={requestName(shown.title)}
      onClose={() => setOverlay(null)}
      lightDismiss
      bare
    >
      {req && <QuickValueField key={req.kind.id} req={req} />}
    </Dialog>
  ) : null;
}

function QuickValueField({ req }: { req: ValueRequest<number> }) {
  const { kind, type, title } = req;
  const root = useRef<HTMLDivElement>(null);
  const rangeId = useId();
  // The value now, followed while the box is open (playback, an agent): Enter compares against
  // it, so typing the value the box opened with still applies it. The typed text stays.
  const live = useSyncExternalStore(useStore.subscribe, () => currentOf(kind));
  // Opens with the value formatted; asked again while open, the typed text stays.
  const [text, setText] = useState(() => {
    const now = currentOf(kind);
    return now === null ? "" : type.format(now);
  });
  const [invalid, setInvalid] = useState(0);
  const close = () => {
    if (isOpenRequest(req)) setOverlay(null);
  };

  // For each request (the first, or the same kind asked again): the focus in the field and all
  // its text selected. After the dialog's own effect has shown it, as the palette's field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again for each request (a second G reselects)
  useEffect(() => {
    const input = root.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, [req]);
  // No value left to edit (the project closed): the box goes.
  useEffect(() => {
    if (live === null) close();
  });

  const enter = () => {
    if (text.trim() === "") return close();
    const v = fieldParse(type)(text);
    if (v === undefined) return setInvalid((n) => n + 1);
    // The bounds are read again now: the project may have changed while the box was open.
    const f = type.field() as NumberValueField;
    const value = clampNumber(v, f.min, f.max);
    if (isOpenRequest(req) && live !== null && value !== live) req.apply(value);
    close();
  };
  const f = type.field() as NumberValueField;
  const range = type.range?.();
  return (
    // Tab and Shift+Tab stay in the one field; Esc is the keyboard's way out.
    // biome-ignore lint/a11y/noStaticElementInteractions: Tab from the field bubbles up to here
    <div
      ref={root}
      className="k-quick-value"
      data-quick-value
      onKeyDown={(e) => {
        if (e.key === "Tab") e.preventDefault();
      }}
    >
      <TextField
        label={editingName(title)}
        prefix={requestName(title)}
        figures
        value={text}
        onChange={(v) => {
          setText(v);
          setInvalid(0);
        }}
        onEnter={enter}
        hint={type.hint()}
        error={invalid > 0 ? f.error : undefined}
        reserveError
        describedBy={range === undefined ? undefined : rangeId}
        end={
          <>
            {range !== undefined && (
              <span id={rangeId} className="k-quick-value-range">
                {range}
              </span>
            )}
            <span aria-hidden="true">
              <Kbd>{formatShortcut("Enter")}</Kbd>
            </span>
          </>
        }
      />
      <Announce urgent nth={invalid}>
        {invalid > 0 ? `${f.error.what} ${f.error.fix}` : ""}
      </Announce>
    </div>
  );
}
