/** Fieldset: a few related controls under one name ("Presets"). The legend is the group's accessible name. */
import type { ReactNode } from "react";
import type { Text } from "./text.js";

export function Fieldset({ legend, children }: { legend: Text<"title">; children: ReactNode }) {
  return (
    <fieldset className="k-fieldset">
      <legend className="k-field-label">{legend}</legend>
      {children}
    </fieldset>
  );
}
