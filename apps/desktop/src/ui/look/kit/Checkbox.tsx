/**
 * Checkbox: a yes/no option that is read when something else is done (copy a report, export),
 * unlike `Toggle`, which applies at once. A native checkbox in its label, so Space, the label
 * click and screen readers work. The row is at least 24 px tall (WCAG 2.5.8) and the box never
 * changes size, so ticking it moves nothing. `title` is the hover text (for a disabled box: why).
 */
import type { Text } from "./text.js";

export interface CheckboxProps {
  label: Text<"label">;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: Text<"tooltip">;
}

export function Checkbox({ label, checked, onChange, disabled, title }: CheckboxProps) {
  return (
    <label className="k-checkbox" title={title}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      {label}
    </label>
  );
}
