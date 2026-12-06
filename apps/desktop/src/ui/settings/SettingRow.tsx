/**
 * One row of the Settings dialog, and the only copy of the row grid: the label, the control (with
 * its error line where a value can be wrong), the badges and the reset button. Every column has a
 * fixed width and every slot is always there (empty badge slots, an empty reset place), so a
 * change, an error or a reset never moves anything.
 * - Nothing marks a value as changed from its default (owner, 2026-12-03: settings are personal;
 *   a mark reads as "not the intended use"). The `@changed` search filter still finds them.
 * - The label ends in an ellipsis when it doesn't fit (a long translation); its tooltip is then
 *   the label in full, else the setting's description, never a sentence on screen. The control
 *   is named by the label and described by the description.
 * - Badges, one fixed slot per kind, each saying what the setting is, never what its value is:
 *   applies after a restart; this computer only (machine) or in the project's undo history (any
 *   project setting); added by an extension.
 * - Reset is there only while the value differs from its default, and shows only while the
 *   pointer is over the row or the focus is in it (settings.css), so it stays reachable (Tab from
 *   the control) without marking the row. It puts the default back at once, with Undo in the
 *   dialog's footer (a project reset is an operation: Ctrl+Z works too). The focus moves to the
 *   control, since the button goes.
 * - While the keyboard is in the control, the label's tip shows (the description, or the whole
 *   label when it is cut), so a keyboard user sees what a pointer user sees on hover.
 */
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { hasRowReset, ownerOf } from "../../shared/settings/define.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { ComputerIcon, ExtensionIcon, HistoryIcon, ResetIcon, RestartIcon } from "../look/icons.js";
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

/** The badges of a setting's row: what the setting is, whatever its value. */
export function rowBadges(def: AnySettingDef): RowBadges {
  return {
    restart: def.applies === "restart" ? t("settings.row.restart") : null,
    place:
      def.scope === "machine"
        ? { kind: "machine", words: t("settings.row.machine") }
        : def.scope === "project"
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
  const badges = rowBadges(def);
  const describedBy = idList(description && descId);
  // The tip shows while the keyboard is in the control, the field shows no error line and
  // there is a tip at all (a description, or a cut label); only then does Escape close it first.
  const tipOn = keyed && !erring && (description !== "" || cut);
  const reset = () => {
    void resetWithUndo([def], title);
    // the button goes with the change: the keyboard carries on in the control
    row.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  };
  return (
    <div ref={row} className="k-settings-row" data-setting={def.id}>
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
        {changed && hasRowReset(def) && (
          <ResetButton
            label={t("settings.row.reset", { value: defaultText })}
            onReset={reset}
            onGone={() => {
              // only when it is this row's button that has the focus
              const at = document.activeElement;
              if (at?.matches("[data-reset]") && row.current?.contains(at))
                row.current.querySelector<HTMLElement>(FOCUSABLE)?.focus();
            }}
          />
        )}
      </span>
    </div>
  );
}

/**
 * The row's reset button. It goes when the value is back at its default, by its own click or by
 * another route (Ctrl+Z on a project setting, the settings file changed, another window).
 * `onGone` runs just before it leaves the page: if it has the focus then, the row moves it to its
 * control, so it never falls to the page.
 */
function ResetButton({
  label,
  onReset,
  onGone,
}: {
  label: Text<"aria">;
  onReset: () => void;
  onGone: () => void;
}) {
  const gone = useRef(onGone);
  gone.current = onGone;
  // a layout effect's cleanup runs while the button is still in the page, so it still has the focus
  useLayoutEffect(() => () => gone.current(), []);
  return (
    <IconButton
      size="sm"
      icon={<ResetIcon size="sm" />}
      label={label}
      data-reset
      onClick={onReset}
    />
  );
}

/** What gets the focus in a row: its control's first field, switch, select or chosen segment. */
export const FOCUSABLE =
  ".k-settings-control :is(input, select, button[role=switch], [role=radio][tabindex='0'])";

/**
 * Whether a row's controls go below its label: when they are wider than the control column at
 * their natural width (FactRow holds them in a `width: max-content` box, see settings.css). The
 * column's width comes from the row's grid tracks, which are the same either way, so going below
 * never changes the answer. Measured at the first layout, when the row or the controls change
 * size (a resized window, Interface Size) and when the fonts finish loading.
 */
function useBelowLabel(
  row: RefObject<HTMLElement | null>,
  control: RefObject<HTMLElement | null>,
  on: boolean,
): boolean {
  const [below, setBelow] = useState(false);
  const measure = useRef(() => {});
  measure.current = () => {
    const r = row.current;
    const c = control.current?.firstElementChild;
    if (!on || !r || !c) return setBelow(false);
    const column = Number.parseFloat(getComputedStyle(r).gridTemplateColumns.split(" ")[1] ?? "");
    const need = c.getBoundingClientRect().width;
    const now = Number.isFinite(column) && need > column + 0.5;
    setBelow((was) => (was === now ? was : now));
  };
  useLayoutEffect(() => {
    measure.current();
    const r = row.current;
    const c = control.current?.firstElementChild;
    if (!on || !r || !c) return;
    const again = () => measure.current();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    observer?.observe(r);
    observer?.observe(c);
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    fonts?.addEventListener("loadingdone", again);
    return () => {
      observer?.disconnect();
      fonts?.removeEventListener("loadingdone", again);
    };
  }, [on, row, control]);
  return below;
}

/**
 * A row of the Project tab's Video section (project.json's `settings`, not registry settings):
 * the label, then a value (read-only, `data-readonly`) or controls. An editable one shows the
 * history badge, as a project setting's row does: its change is an operation that Ctrl+Z takes
 * back. The same grid, every slot there. `belowWhenNarrow`: controls that must show whole (a
 * select as wide as its longest choice) go below the label, across the label and control
 * columns, while the control column is too narrow for them; what they show never decides it.
 */
export function FactRow({
  label,
  labelId,
  description = "",
  editable = false,
  belowWhenNarrow = false,
  children,
}: {
  label: Text<"label">;
  /** The label's id, for a control it names (`labelledBy`). */
  labelId?: string;
  /** One sentence: the label's tooltip (the Length row's rule). */
  description?: Text<"description"> | NoText;
  editable?: boolean;
  belowWhenNarrow?: boolean;
  children: ReactNode;
}) {
  const own = useId();
  const id = labelId ?? own;
  const row = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const below = useBelowLabel(row, control, belowWhenNarrow);
  return (
    <div
      ref={row}
      className={below ? "k-settings-row k-settings-row--below" : "k-settings-row"}
      data-readonly={editable ? undefined : true}
    >
      <RowLabel id={id} text={label} description={description} />
      <div
        ref={control}
        className={
          editable ? "k-settings-control k-settings-facts" : "k-settings-control k-settings-value"
        }
      >
        {belowWhenNarrow ? <div className="k-settings-natural">{children}</div> : children}
      </div>
      <span className="k-settings-states">
        <BadgeSlotOf words={null} icon={<RestartIcon />} name="restart" />
        <BadgeSlotOf
          words={editable ? t("settings.row.history") : null}
          icon={<HistoryIcon />}
          name="history"
        />
        <BadgeSlotOf words={null} icon={<ExtensionIcon />} name="extension" />
      </span>
      <span className="k-settings-reset" />
    </div>
  );
}
