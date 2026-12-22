/**
 * Checkbox: a yes/no option that is read when something else is done (copy a report, export),
 * unlike `Toggle`, which applies at once. A native checkbox in its label, so Space, the label
 * click and screen readers work. The row is at least 24 px tall (WCAG 2.5.8) and the box never
 * changes size, so ticking it moves nothing. `title` is its tooltip (for a disabled box: why).
 * `disabled` uses `aria-disabled`: a box that turns off under the keyboard keeps the focus, and its
 * reason can be read there. `shrink` fills a flex row's free room; a label that doesn't fit ends in
 * an ellipsis, and its whole words are its tooltip when it has no `title`.
 */
import { useRef } from "react";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

export interface CheckboxProps {
  label: Text<"label">;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: Text<"tooltip">;
  shrink?: boolean;
}

export function Checkbox({ label, checked, onChange, disabled, title, shrink }: CheckboxProps) {
  const words = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(words, [label]);
  return (
    // always there, so that a box that gets or loses a tip isn't mounted anew
    <Tooltip title={title ?? label} disabled={title === undefined && !cut} shrink={shrink === true}>
      <label className={shrink ? "k-checkbox k-checkbox--shrink" : "k-checkbox"}>
        <input
          type="checkbox"
          checked={checked}
          aria-disabled={disabled ? true : undefined}
          onChange={(e) => {
            if (!disabled) onChange(e.currentTarget.checked);
          }}
        />
        <span ref={words} className="k-checkbox-label">
          {label}
        </span>
      </label>
    </Tooltip>
  );
}
