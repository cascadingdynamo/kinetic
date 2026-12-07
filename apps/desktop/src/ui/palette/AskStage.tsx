/**
 * The palette's ask stage (#132, the owner's look A): where a command asks for an app value, run
 * from the palette's list or with the value's home panel off screen (`requestValue`,
 * values/registry.ts). The search field becomes the value field in the same place: the command's
 * name as a chip at its start, the value typed in figures after it, the type's range and the
 * Enter key at its end. Under it one line says what the type takes (`type.hint()`); on text that
 * is not a value the type's error words take that line's place (its room is held, so nothing
 * moves) and are announced. There is no action line.
 *
 * The field is a new input (so the change is heard), named "<title>, editing" as the home field
 * is, and opens with the value formatted and all selected; a request while it asks selects all
 * again (the palette does the focus and the selecting, after the sheet shows). Enter (or a press
 * on the Enter key, for touch) applies the value, read by the type and clamped to its bounds read
 * at that moment, and closes; empty, it closes with nothing applied. Esc, Ctrl+K and a press
 * outside close with nothing applied. Back is Backspace on a field that was already empty before
 * that keydown (a new press, never a held key's repeat: holding Backspace to clear "120" stays
 * here), or a click on the chip. Tab stays in the field. The value is followed while it asks (the
 * typed text is not touched), and the palette closes when it goes away (the project closed).
 * Nothing here knows any one type: the type supplies the words, bounds, parse and format.
 */
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { setOverlay } from "../commands/overlays.js";
import { clampNumber } from "../look/kit/NumberField.js";
import { TextField } from "../look/kit/TextField.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { useStore } from "../store.js";
import {
  currentOf,
  fieldParse,
  isOpenRequest,
  type NumberValueField,
  type ValueRequest,
} from "../values/registry.js";
import { editingName, requestName } from "../values/words.js";
import { isCloseKey, isTabKey } from "./keys.js";

export function AskStage({
  req,
  back,
  windowKey,
}: {
  req: ValueRequest<number>;
  back: () => void;
  /** The window whose palette asks. */
  windowKey: string;
}) {
  const { kind, type, title } = req;
  const rangeId = useId();
  // The value now, followed while it asks (playback, an agent): Enter compares against it, so
  // typing the value it opened with still applies it. The typed text stays.
  const live = useSyncExternalStore(useStore.subscribe, () => currentOf(kind));
  // Opens with the value formatted; asked again for the same kind, the typed text stays.
  const [text, setText] = useState(() => {
    const now = currentOf(kind);
    return now === null ? "" : type.format(now);
  });
  const [invalid, setInvalid] = useState(0);
  const close = () => {
    if (isOpenRequest(req, windowKey)) setOverlay(null, { in: windowKey });
  };

  // No value left to edit (the project closed): the palette goes.
  useEffect(() => {
    if (live === null) close();
  });

  const enter = () => {
    if (text.trim() === "") return close();
    const v = fieldParse(type)(text);
    if (v === undefined) return setInvalid((n) => n + 1);
    // The bounds are read again now: the project may have changed while it asked.
    const f = type.field() as NumberValueField;
    const value = clampNumber(v, f.min, f.max);
    if (isOpenRequest(req, windowKey) && live !== null && value !== live) req.apply(value);
    close();
  };
  const f = type.field() as NumberValueField;
  const range = type.range?.();
  return (
    // Tab and Shift+Tab stay in the one field; Ctrl+K closes, Backspace on the empty field goes
    // back; Esc is the dialog's.
    // biome-ignore lint/a11y/noStaticElementInteractions: keys from the field bubble up to here
    <div
      className="k-palette"
      data-palette
      data-palette-ask
      onKeyDown={(e) => {
        if (isTabKey(e)) {
          e.preventDefault();
        } else if (isCloseKey(e)) {
          e.preventDefault();
          setOverlay(null);
        } else if (
          e.key === "Backspace" &&
          !e.repeat &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey &&
          // empty before this keydown: the press that cleared the field is not a Back
          text === ""
        ) {
          e.preventDefault();
          back();
        }
      }}
    >
      <TextField
        label={editingName(title)}
        prefix={requestName(title)}
        onPrefix={back}
        figures
        value={text}
        onChange={(v) => {
          setText(v);
          setInvalid(0);
        }}
        onEnter={enter}
        enterButton
        hint={type.hint()}
        error={invalid > 0 ? f.error : undefined}
        reserveError
        describedBy={range === undefined ? undefined : rangeId}
        end={
          range === undefined ? undefined : (
            <span id={rangeId} className="k-palette-range">
              {range}
            </span>
          )
        }
      />
      <Announce urgent nth={invalid}>
        {invalid > 0 ? `${f.error.what} ${f.error.fix}` : ""}
      </Announce>
    </div>
  );
}
