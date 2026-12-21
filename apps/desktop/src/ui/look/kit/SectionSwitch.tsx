/**
 * SectionSwitch: the on/off switch in a section header's `extra` slot (the Inspector's Clip
 * section and each modifier's header; design §7), at the start of the value column. The section's title names it (a hidden copy,
 * so the switch shows only its track and the header's title isn't said twice), and its tooltip
 * says what on means ("Clip on: drawn and heard"), which a screen reader hears as its
 * description. `mixed`: several things, on and off (the kit Toggle's rule: a click turns them all
 * on). Same width on, off and mixed, so nothing in the header moves.
 */
import { useId } from "react";
import { Toggle } from "./Toggle.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { VisuallyHidden } from "./VisuallyHidden.js";

export interface SectionSwitchProps {
  /** The section's title, the switch's name. */
  title: Text<"title">;
  /** What on means, shown as the tooltip. */
  tip: Text<"tooltip">;
  checked: boolean;
  mixed?: boolean;
  onChange: (on: boolean) => void;
}

export function SectionSwitch({
  title,
  tip,
  checked,
  mixed = false,
  onChange,
}: SectionSwitchProps) {
  const nameId = useId();
  return (
    <>
      <VisuallyHidden id={nameId}>{title}</VisuallyHidden>
      <Tooltip title={tip}>
        <Toggle labelledBy={nameId} checked={checked} mixed={mixed} onChange={onChange} />
      </Tooltip>
    </>
  );
}
