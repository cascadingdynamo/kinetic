/**
 * `errorTip(...)`: the one way the kit's inline fields (InlineNumber, ColorField) show an entry that is
 * not a value. It floats, so showing or clearing it moves nothing. Text slots as TextField's
 * error: what is wrong and what to type.
 */
import { type ReactNode, type RefObject, useRef } from "react";
import { createPortal } from "react-dom";
import { ErrorIcon } from "../icons.js";
import { tipLayer } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useAnchored } from "./use-anchored.js";

/** What is wrong, and what to type. */
export interface FieldError {
  what: Text<"errorWhat">;
  fix: Text<"errorFix">;
}

/**
 * The error tip under an entry that is not a value: the icon beside two lines, what is wrong and
 * what to type. A portal, as the tooltip's (Tooltip.tsx): a transformed or clipping ancestor (a
 * sliding dock group, the timecode's clip) must neither move nor clip it. The input's
 * aria-describedby still reaches it by id.
 */
function ErrorTip({
  id,
  anchor,
  error,
}: {
  id: string;
  anchor: RefObject<HTMLElement | null>;
  error: FieldError;
}) {
  const bubble = useRef<HTMLSpanElement>(null);
  // kept under the field while the page scrolls (a held error stays with its field)
  const at = useAnchored(anchor, bubble, true);
  return createPortal(
    <span
      ref={bubble}
      id={id}
      role="alert"
      className="k-tip k-inline-num-error"
      style={at ?? { left: 0, top: 0, visibility: "hidden" }}
    >
      <span className="k-inline-num-error-icon">
        <ErrorIcon size="sm" />
      </span>
      <span className="k-inline-num-error-text">
        <span>{error.what}</span>
        <span>{error.fix}</span>
      </span>
    </span>,
    tipLayer(anchor.current),
  );
}

/**
 * The error tip for `anchor` (the field's box or input) when `error` is set, else nothing.
 * `id` is what the field's `aria-describedby` names.
 */
export function errorTip(
  id: string,
  anchor: RefObject<HTMLElement | null>,
  error: FieldError | null,
): ReactNode {
  return error ? <ErrorTip id={id} anchor={anchor} error={error} /> : null;
}
