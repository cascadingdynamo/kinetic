/** Toggle: an on/off setting that applies at once (role="switch"). Space or click flips it. */
import type { Text } from "./text.js";

export interface ToggleProps {
  label: Text<"label">;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function Toggle({ label, checked, onChange, disabled }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="k-toggle"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="k-toggle-track" aria-hidden="true">
        <span className="k-toggle-thumb" />
      </span>
      <span>{label}</span>
    </button>
  );
}
