/**
 * The quick value box: where a command asks for a value whose home panel is not on screen
 * (`requestValue`, registry.ts). It is the palette's Dialog in the palette's place, titled with
 * the command's name, holding one field: the value type's own `InlineNumber`, opened in edit mode
 * with the value formatted and all selected, named "<title>, editing" as the home field is. Enter
 * applies the value (read again against the type's bounds at that moment) and closes; Esc, a
 * press outside or the close X apply nothing. Text that is not a value shows the field's own
 * error and the box stays. Tab stays in the field. The value is followed while the box is open
 * (the typed text is not touched), and the box closes by itself when it goes away (the project
 * closed).
 * Focus goes back where it was, as from the palette. It overlays: nothing on the page moves.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { setOverlay } from "../commands/overlays.js";
import { Dialog } from "../look/kit/Dialog.js";
import { InlineNumber, type InlineNumberHandle, reservedDigits } from "../look/kit/InlineNumber.js";
import { clampNumber } from "../look/kit/NumberField.js";
import { shownTip } from "../look/kit/text.js";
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

/** Room the field holds, in figures, at least: a time as typed (00:00:01:15) fits unmoved. */
const BOX_DIGITS = 12;

export function QuickValue() {
  const req = useValueRequest() as ValueRequest<number> | null;
  const field = useRef<InlineNumberHandle>(null);
  // The last request: the closed dialog keeps its words (and stays mounted).
  const last = useRef(req);
  if (req) last.current = req;

  // After the dialog's own effect has shown it, and again for each new request: the field opens
  // (or, already open, selects all again).
  useEffect(() => {
    if (req) field.current?.edit();
  }, [req]);

  const shown = req ?? last.current;
  // Mounted from the first request on: closing it must run the dialog's own close (focus back).
  return shown ? (
    <Dialog
      open={req !== null}
      title={requestName(shown.title)}
      onClose={() => setOverlay(null)}
      lightDismiss
    >
      {req && <QuickValueField key={req.kind.id} req={req} handle={field} />}
    </Dialog>
  ) : null;
}

function QuickValueField({
  req,
  handle,
}: {
  req: ValueRequest<number>;
  handle: React.RefObject<InlineNumberHandle | null>;
}) {
  const { kind, type, title } = req;
  // The value now, followed while the box is open (playback, an agent): a commit compares
  // against it, so typing the value the box opened with still applies it. The typed text stays.
  const live = useSyncExternalStore(useStore.subscribe, () => currentOf(kind));
  // No value left to edit (the project closed): the box goes.
  useEffect(() => {
    if (live === null && isOpenRequest(req)) setOverlay(null);
  }, [live, req]);
  const value = live ?? 0;
  const f = type.field() as NumberValueField;
  const read = fieldParse(type);
  const name = editingName(title);
  return (
    // Tab and Shift+Tab stay in the one field (focus moving away would close the box); Esc is
    // the keyboard's way out.
    // biome-ignore lint/a11y/noStaticElementInteractions: Tab from the field bubbles up to here
    <div
      className="k-quick-value"
      data-quick-value
      onKeyDown={(e) => {
        if (e.key === "Tab") e.preventDefault();
      }}
    >
      <InlineNumber
        ref={handle}
        value={value}
        format={(v) => type.format(v)}
        // The bounds are read again at Enter: the project may have changed while the box was open.
        parse={(text) => {
          const v = read(text);
          if (v === undefined) return undefined;
          const now = type.field() as NumberValueField;
          return clampNumber(v, now.min, now.max);
        }}
        digits={Math.max(
          f.digits ?? reservedDigits(f.min ?? 0, f.max ?? 0, value, type.format),
          BOX_DIGITS,
        )}
        error={f.error}
        label={name}
        valueLabel={name}
        hint={shownTip(requestName(title))}
        onCommit={(v) => {
          if (isOpenRequest(req) && live !== null) req.apply(v);
        }}
        onEditingChange={(editing) => {
          if (!editing && isOpenRequest(req)) setOverlay(null);
        }}
      />
    </div>
  );
}
