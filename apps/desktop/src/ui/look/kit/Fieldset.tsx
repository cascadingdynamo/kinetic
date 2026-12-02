/** Fieldset: a few related controls under one name ("Presets"). The legend is the group's accessible name. */
import type { ReactNode } from "react";

export function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="k-fieldset">
      <legend className="k-field-label">{legend}</legend>
      {children}
    </fieldset>
  );
}
