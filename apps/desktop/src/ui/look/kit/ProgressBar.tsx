/**
 * ProgressBar: how far something is, 0 to 100. With a `label` it is a `progressbar` of that name;
 * without one it is a picture only, for a place whose words already say the number. It fills the
 * width it is given and never moves on its own.
 */
import type { Text } from "./text.js";

export interface ProgressBarProps {
  percent: number;
  label?: Text<"aria" | "status">;
}

export function ProgressBar({ percent, label }: ProgressBarProps) {
  const fill = <span className="k-progress-fill" style={{ inlineSize: `${percent}%` }} />;
  if (label === undefined)
    return (
      <span className="k-progress" aria-hidden="true">
        {fill}
      </span>
    );
  return (
    <span
      className="k-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      {fill}
    </span>
  );
}
