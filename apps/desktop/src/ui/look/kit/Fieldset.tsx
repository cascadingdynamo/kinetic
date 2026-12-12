/** Fieldset: a few related controls under one name ("Presets"). The legend is the group's accessible name. */
import type { ReactNode } from "react";
import type { Text } from "./text.js";

export function Fieldset({
  legend,
  children,
  stacked = false,
}: {
  legend: Text<"title">;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <fieldset className={stacked ? "k-fieldset k-fieldset--stacked" : "k-fieldset"}>
      <legend className="k-field-label">{legend}</legend>
      {children}
    </fieldset>
  );
}
