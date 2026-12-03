/**
 * One row of the Settings dialog, and the only copy of the row grid: the changed dot, the label,
 * the control (with its error line where a value can be wrong), the badges and the reset button.
 * Every column has a fixed width and every slot is always there (an empty dot, empty badge slots,
 * an empty reset place), so a change, an error or a reset never moves anything.
 * - The dot shows when the value differs from its default; its tooltip names the default.
 * - The label ends in an ellipsis when it doesn't fit (a long translation); its tooltip is then
 *   the label in full, else the setting's description, never a sentence on screen. The control
 *   is named by the label and described by the description and the changed state.
 * - Badges, one fixed slot per kind: applies after a restart; this computer only (machine) or in
 *   the project's undo history (a changed project setting); added by an extension.
 * - Reset puts the default back at once, with Undo in the dialog's footer (a project reset is an
 *   operation: Ctrl+Z works too). The focus moves to the control, since the button goes.
 * - While the keyboard is in the control, the label's tip shows (the description, or the whole
 *   label when it is cut), so a keyboard user sees what a pointer user sees on hover.
 */
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { ownerOf } from "../../shared/settings/define.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import {
  ChangedIcon,
  ComputerIcon,
  ExtensionIcon,
  HistoryIcon,
  ResetIcon,
  RestartIcon,
} from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { lastModality } from "../look/kit/focus-modality.js";
import { IconButton } from "../look/kit/IconButton.js";
import { idList } from "../look/kit/ids.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import type { NoText, Text } from "../look/kit/text.js";
import { useIsCut } from "../look/kit/use-is-cut.js";
import { VisuallyHidden } from "../look/kit/VisuallyHidden.js";
import { SettingControl } from "./controls.js";
import { resetWithUndo } from "./feedback.js";
import { isChanged } from "./registry.js";
import { fromExtension, keyText, valueText } from "./text.js";
import { useSetting } from "./use-setting.js";
import "./settings.css";

/** What a row's badge slots hold: words and an icon, or null for an empty slot. */
export interface RowBadges {
  restart: UiText<"status"> | null;
  place: { kind: "machine" | "history"; words: UiText<"status"> } | null;
  extension: UiText<"status"> | null;
}

/** The badges of a setting's row (`changed`: its value differs from the default). */
export function rowBadges(def: AnySettingDef, changed: boolean): RowBadges {
  return {
    restart: def.applies === "restart" ? t("settings.row.restart") : null,
    place:
      def.scope === "machine"
        ? { kind: "machine", words: t("settings.row.machine") }
        : def.scope === "project" && changed
          ? { kind: "history", words: t("settings.row.history") }
          : null,
    extension: fromExtension(def)
      ? t("settings.row.extension", { extension: userText(ownerOf(def.id)) })
      : null,
  };
}

/** One badge slot: a state badge with its words, or an empty slot of the same width. */
function BadgeSlotOf({
  words,
  icon,
  name,
}: {
  words: UiText<"status"> | null;
  icon: ReactNode;
  name: string;
}) {
  return (
    <BadgeGroup
      place="inline"
      slots="icon"
      announce={false}
      label={words ?? ""}
      badges={[words === null ? null : <Badge key={name} name={name} tone="dim" icon={icon} />]}
    />
  );
}

/** The label column: one line, cut with an ellipsis; its tooltip is the full label when cut,
    else the description. */
function RowLabel({
  id,
  text,
  description,
  shown = false,
  onCut,
}: {
  id: string;
  text: Text<"label">;
  description: Text<"description"> | NoText;
  /** The keyboard is in the row's control: the tip shows, so its words reach sighted users. */
  shown?: boolean;
  /** Hears whether the label is cut (then it has a tip even without a description). */
  onCut?: (cut: boolean) => void;
}) {
  const el = useRef<HTMLSpanElement>(null);
  // measured on the text, on resize (a narrower window, the dialog showing) and font loads
  const cut = useIsCut(el, [text]);
  useLayoutEffect(() => onCut?.(cut), [cut, onCut]);
  const label = (
    <span ref={el} id={id} className="k-settings-label">
      {text}
    </span>
  );
  const tip = cut ? text : description;
  const cell = <span className="k-settings-label-cell">{label}</span>;
  return tip ? (
    <Tooltip title={tip} describe={false} shown={shown}>
      {cell}
    </Tooltip>
  ) : (
    cell
  );
}

export function SettingRow({ def }: { def: AnySettingDef }) {
  const id = useId();
  const labelId = `${id}-label`;
  const descId = `${id}-desc`;
  const stateId = `${id}-state`;
  const row = useRef<HTMLDivElement>(null);
  // The keyboard (not a click) is in the control: the label's tip shows the description.
  const [keyed, setKeyed] = useState(false);
  // The control shows its error line: the tip stays off, so it never covers it.
  const [erring, setErring] = useState(false);
  // The label is cut: its tip is the whole label.
  const [cut, setCut] = useState(false);
  useSetting(def.id); // re-render when the value changes
  const changed = isChanged(def.id);
  const title = keyText(def.title);
  const description = def.description ? keyText(def.description) : "";
  const defaultText = valueText(def, def.default);
  const dotWords = t("settings.row.changed", { value: defaultText });
  const badges = rowBadges(def, changed);
  const describedBy = idList(description && descId, changed && stateId);
  // The tip shows while the keyboard is in the control, the field shows no error line and
  // there is a tip at all (a description, or a cut label); only then does Escape close it first.
  const tipOn = keyed && !erring && (description !== "" || cut);
  const reset = () => {
    void resetWithUndo([def], title);
    // the button goes with the change: the keyboard carries on in the control
    row.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  };
  return (
    <div
      ref={row}
      className="k-settings-row"
      data-setting={def.id}
      data-changed={changed || undefined}
    >
      <span className="k-settings-dot">
        {changed && (
          <Tooltip title={dotWords} describe={false}>
            <span className="k-settings-dot-mark" data-changed-dot>
              <ChangedIcon size="sm" />
            </span>
          </Tooltip>
        )}
      </span>
      <RowLabel id={labelId} text={title} description={description} shown={tipOn} onCut={setCut} />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it hears focus moving inside the control it holds */}
      <div
        className="k-settings-control"
        onFocus={() => setKeyed(lastModality() === "keyboard")}
        onKeyDown={(e) => {
          // Escape closes a tip the keyboard opened first; the next one closes the dialog
          if (e.key === "Escape" && tipOn && !e.defaultPrevented) {
            e.preventDefault();
            e.stopPropagation();
            setKeyed(false);
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyed(false);
        }}
      >
        <SettingControl def={def} labelId={labelId} describedBy={describedBy} onError={setErring} />
        {description && (
          <VisuallyHidden id={descId} describes>
            {description}
          </VisuallyHidden>
        )}
        {changed && (
          <VisuallyHidden id={stateId} describes>
            {dotWords}
          </VisuallyHidden>
        )}
      </div>
      <span className="k-settings-states">
        <BadgeSlotOf words={badges.restart} icon={<RestartIcon />} name="restart" />
        <BadgeSlotOf
          words={badges.place?.words ?? null}
          icon={badges.place?.kind === "history" ? <HistoryIcon /> : <ComputerIcon />}
          name={badges.place?.kind ?? "place"}
        />
        <BadgeSlotOf words={badges.extension} icon={<ExtensionIcon />} name="extension" />
      </span>
      <span className="k-settings-reset">
        {changed && (
          <IconButton
            size="sm"
            icon={<ResetIcon size="sm" />}
            label={t("settings.row.reset", { value: defaultText })}
            data-reset
            onClick={reset}
          />
        )}
      </span>
    </div>
  );
}

/** What gets the focus in a row: its control's first field, switch, select or chosen segment. */
export const FOCUSABLE =
  ".k-settings-control :is(input, select, button[role=switch], [role=radio][tabindex='0'])";

/** A read-only row (the Video section until M3): the label and a value, the same grid. */
export function ReadOnlyRow({ label, children }: { label: Text<"label">; children: ReactNode }) {
  const id = useId();
  return (
    <div className="k-settings-row" data-readonly>
      <span className="k-settings-dot" />
      <RowLabel id={id} text={label} description="" />
      <div className="k-settings-control k-settings-value">{children}</div>
      <span className="k-settings-states" />
      <span className="k-settings-reset" />
    </div>
  );
}
