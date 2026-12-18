/**
 * The control of a setting's row, chosen by its kind (spec §3.2): boolean → Toggle; enum of 2–4
 * options → SegmentedControl, 5 or more → Select; number → Slider and NumberField; string →
 * TextField, saved on Enter or when the focus leaves, only when the value is valid. Each applies
 * at once (no Save): every change goes through the settings runtime, and a failed save says so
 * (`feedback.ts`). The control is named by the row's label (`labelId`) and described by
 * `describedBy` (the setting's description and its changed state).
 * One setting has a control of its own (`CUSTOM`): Editor Command, a text field with a list of
 * known editors at its end.
 */
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { schemaOf } from "../../shared/settings/define.js";
import type { AnySettingDef, EnumSetting, NumberSetting } from "../../shared/settings/types.js";
import { t, userText } from "../../shared/strings/index.js";
import { ChevronDownIcon } from "../look/icons.js";
import { IconButton } from "../look/kit/IconButton.js";
import { Menu } from "../look/kit/Menu.js";
import { NumberField } from "../look/kit/NumberField.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { Select } from "../look/kit/Select.js";
import { Slider } from "../look/kit/Slider.js";
import { TextField } from "../look/kit/TextField.js";
import { Toggle } from "../look/kit/Toggle.js";
import type { Text } from "../look/kit/text.js";
import { onEndingInput } from "../shell/app-ending.js";
import { holdEndingInput } from "../shell/unsaved-ending.js";
import { focusAppWindow } from "../window-scope.js";
import { resetSetting, saveSetting } from "./feedback.js";
import { settingGuard } from "./guards.js";
import { previewInterfaceSize, UI_SCALE_ID } from "./interface-size.js";
import { getValue, onSettingReplacement } from "./registry.js";
import { useRestarting } from "./restart.js";
import { controlKind, keyText, numberText, percentUnit } from "./text.js";
import { recorded } from "./undo.js";
import { useBad, useSetting } from "./use-setting.js";
import { inSettings, SETTINGS_WINDOW } from "./window-key.js";

export interface ControlProps {
  def: AnySettingDef;
  /** The id of the row's label: the control's name. */
  labelId: string;
  /** Ids of the hidden words that describe the control. */
  describedBy?: string | undefined;
  /** Told whether the control shows an error line now (the row keeps its tip off it). */
  onError?: ((shown: boolean) => void) | undefined;
}

/** Saves `value`, or resets when it is the default (nothing stored, the same value in use). */
export function commitValue(def: AnySettingDef, value: unknown): Promise<boolean> {
  // Settings' Ctrl+Z undoes it (undo.ts); a failure is said in Settings' footer
  return inSettings(() =>
    recorded(def.id, () =>
      JSON.stringify(value) === JSON.stringify(def.default)
        ? resetSetting(def)
        : saveSetting(def, value),
    ),
  );
}

export function SettingControl(props: ControlProps) {
  const Custom = CUSTOM[props.def.id];
  if (Custom) return <Custom {...props} />;
  switch (controlKind(props.def)) {
    case "toggle":
      return <ToggleControl {...props} />;
    case "segmented":
    case "select":
      return <EnumControl {...props} />;
    case "number":
      return <NumberControl {...props} />;
    case "text":
      return <TextControl {...props} />;
    case "none":
      return null;
  }
}

function ToggleControl({ def, labelId, describedBy }: ControlProps) {
  const value = useSetting<boolean>(def.id);
  return (
    <div className="k-settings-fit">
      <Toggle
        label={keyText(def.title)}
        checked={value === true}
        labelledBy={labelId}
        describedBy={describedBy}
        onChange={(v) => void commitValue(def, v)}
      />
    </div>
  );
}

function EnumControl({ def, labelId, describedBy }: ControlProps) {
  const stored = useSetting<string>(def.id);
  // a stored value it can't use: none is chosen, so every choice is a change, the default too
  const value = useBad(def.id) ? undefined : stored;
  const options = (def as EnumSetting).kind.options.map((o) => ({
    value: o.value,
    // a language's own name is shown as is; any other option is a strings key
    title: o.name !== undefined ? userText(o.name) : keyText(o.title),
  }));
  const choose = (v: string) => void commitValue(def, v);
  if (controlKind(def) === "segmented")
    return (
      // a select in its place while the titles would be cut (a narrow window, a long
      // translation): every word stays readable
      <SegmentedControl
        label={keyText(def.title)}
        labelledBy={labelId}
        describedBy={describedBy}
        options={options}
        value={value}
        onChange={choose}
        whenCut="select"
      />
    );
  return (
    <Select
      label={keyText(def.title)}
      labelledBy={labelId}
      describedBy={describedBy}
      value={value}
      options={options.map((o) => ({ value: o.value, label: o.title }))}
      onChange={choose}
    />
  );
}

/** How a number setting is shown: a `%` value (a fraction) times 100, any other as it is. */
const shownScale = (def: NumberSetting) => (def.kind.unit === "%" ? 100 : 1);
/** A shown number back to the value, rounded onto the kind's step. */
function fromShown(def: NumberSetting, shown: number): number {
  const v = shown / shownScale(def);
  const { min, max, step } = def.kind;
  const snapped = min + Math.round((v - min) / step) * step;
  return Math.min(max, Math.max(min, Number(snapped.toFixed(10))));
}
const toShown = (def: NumberSetting, v: number) => Math.round(v * shownScale(def) * 1e6) / 1e6;

function NumberControl({ def: anyDef, labelId, describedBy }: ControlProps) {
  const def = anyDef as NumberSetting;
  const value = useSetting<number>(def.id);
  // While the slider is dragged: the value it shows, saved when it is let go.
  const [draft, setDraft] = useState<number | undefined>(undefined);
  const latest = useRef<number | undefined>(undefined);
  const shown = toShown(def, draft ?? value);
  const scale = shownScale(def);
  const live = def.id === UI_SCALE_ID;
  // a change that asks first (a guard) asks once per edit: arrow steps only move the value shown
  const guarded = settingGuard(def.id) !== undefined;

  const move = (s: number) => {
    const v = fromShown(def, s);
    latest.current = v;
    setDraft(v);
    if (live) previewInterfaceSize(v);
  };
  const commit = () => {
    const v = latest.current;
    latest.current = undefined;
    setDraft(undefined);
    if (v !== undefined && v !== value) void commitValue(def, v);
  };
  // Closing the dialog (Escape) while the slider is held still saves where it was.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);

  const unit =
    def.kind.unit === "%"
      ? percentUnit()
      : def.kind.unit === "MB"
        ? t("settings.unit.mb")
        : undefined;
  return (
    <div className="k-settings-number">
      <Slider
        label={keyText(def.title)}
        labelledBy={labelId}
        describedBy={describedBy}
        min={toShown(def, def.kind.min)}
        max={toShown(def, def.kind.max)}
        step={toShown(def, def.kind.step) || 1 / scale}
        value={shown}
        valueText={(s) => numberText(def, fromShown(def, s))}
        onChange={move}
        onCommit={commit}
        keysCommit={!guarded}
      />
      <div className="k-settings-number-field">
        <NumberField
          label={keyText(def.title)}
          labelledBy={labelId}
          describedBy={describedBy}
          value={shown}
          min={toShown(def, def.kind.min)}
          max={toShown(def, def.kind.max)}
          step={toShown(def, def.kind.step)}
          stepsCommit={!guarded}
          {...(unit !== undefined ? { unit } : {})}
          onChange={(s) => {
            const v = fromShown(def, s);
            if (live) previewInterfaceSize(v);
            return v !== value ? commitValue(def, v) : undefined;
          }}
        />
      </div>
    </div>
  );
}

/** The error line when no more precise message exists (a key, as a `message:` value). */
const INVALID = { message: "settings.row.invalid" };

/** The error key of a text value, or undefined when it can be saved. */
export function textError(def: AnySettingDef, text: string): string | undefined {
  const r = schemaOf(def).safeParse(text);
  if (r.success) return undefined;
  const key = r.error.issues[0]?.message;
  return key !== undefined && keyText(key) !== "" ? key : INVALID.message;
}

interface TextControlProps extends ControlProps {
  /** Something at the field's end, given a way to fill the field and save (the editor list). */
  end?: (fill: (text: string) => void) => ReactNode;
  placeholder?: Text<"placeholder">;
}

function TextControl({ def, labelId, describedBy, end, placeholder, onError }: TextControlProps) {
  const value = useSetting<string>(def.id);
  // The registry shows writes before they land. A rollback must not erase the edit that
  // failed or newer typing. With no edit the field follows resets and outside changes.
  const [draft, showDraft] = useState<{ text?: string }>({});
  const latest = useRef(draft);
  const pending = useRef<typeof draft | undefined>(undefined);
  const setDraft = useCallback((next: typeof draft) => {
    latest.current = next;
    showDraft(next);
  }, []);
  useLayoutEffect(
    () =>
      onSettingReplacement(def.id, () => {
        const edit = latest.current;
        const cleared = {};
        pending.current = cleared;
        setDraft(cleared);
        return (saved) => {
          if (pending.current !== cleared) return;
          pending.current = undefined;
          if (!saved && latest.current === cleared) setDraft(edit);
          else if (latest.current.text === getValue(def.id)) setDraft({});
        };
      }),
    [def.id, setDraft],
  );
  const text = draft.text ?? value;
  // The error shows once a save was tried (Enter, or leaving the field) and stays until fixed.
  const [tried, setTried] = useState(false);
  const error = textError(def, text);
  const invalid = error !== undefined;
  const restarting = useRestarting();
  // A late correction is valid but cannot be sent until main turns the restart back.
  const blocked = invalid || (restarting && text !== value);
  const input = useRef<HTMLInputElement>(null);
  // Quit can arrive before blur. Put the field's accessible description in place before focus.
  useLayoutEffect(() => {
    if (!blocked) return;
    return holdEndingInput(SETTINGS_WINDOW, () => {
      flushSync(() => setTried(invalid));
      focusAppWindow(SETTINGS_WINDOW);
      input.current?.focus();
    });
  }, [blocked, invalid]);
  const showsError = tried && invalid;
  const told = useRef(onError);
  told.current = onError;
  useEffect(() => told.current?.(showsError), [showsError]);
  // Only a reset or import can be pending without text of its own.
  const replacing = () => pending.current !== undefined && pending.current.text === undefined;
  const change = (next: string) => {
    // Retyping our pending value still depends on its write succeeding.
    if (pending.current?.text === next) setDraft(pending.current);
    else setDraft(next === value && !replacing() ? {} : { text: next });
    if (!invalid || textError(def, next) === undefined) setTried(false);
  };
  const save = () => {
    const edit = latest.current;
    if (edit.text === undefined || edit === pending.current) return;
    if (textError(def, edit.text) !== undefined) {
      setTried(true);
      return;
    }
    if (edit.text === getValue(def.id)) {
      if (!replacing()) setDraft({});
      return;
    }
    if (restarting) return;
    pending.current = edit;
    void commitValue(def, edit.text).then((saved) => {
      if (pending.current === edit) pending.current = undefined;
      if (saved && latest.current === edit) setDraft({});
    });
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // An unfocused document can clear its active field without dispatching blur. Settle it too.
  useLayoutEffect(() => onEndingInput(() => saveRef.current()), []);
  useEffect(() => () => saveRef.current(), []);
  const fill = (next: string) => {
    change(next);
    save();
  };
  return (
    <TextField
      inputRef={input}
      label={keyText(def.title)}
      labelledBy={labelId}
      describedBy={describedBy}
      value={text}
      {...(def.kind.type === "string" ? { maxLength: def.kind.maxLength } : {})}
      {...(placeholder !== undefined ? { placeholder } : {})}
      error={showsError && error !== undefined ? keyText(error) : undefined}
      reserveError
      onChange={change}
      onEnter={save}
      onBlur={() => {
        // A window losing focus can leave this field active, even as a restart returns to it.
        const field = input.current;
        if (field && field.ownerDocument.activeElement === field) return;
        save();
      }}
      {...(end ? { end: end(fill) } : {})}
    />
  );
}

/** Known editors: the command each fills in (Kinetic replaces {file} and {line}). */
export const EDITOR_PRESETS = [
  { id: "kate", command: "kate --line {line} {file}" },
  { id: "vscode", command: "code --goto {file}:{line}" },
] as const;

function EditorCommandControl(props: ControlProps) {
  return (
    <TextControl
      {...props}
      placeholder={t("settings.editing.editorCommand.placeholder")}
      end={(fill) => <EditorPresets onPick={fill} />}
    />
  );
}

function EditorPresets({ onPick }: { onPick: (command: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = (id: (typeof EDITOR_PRESETS)[number]["id"]) =>
    id === "kate"
      ? t("settings.editing.editorCommand.preset.kate")
      : t("settings.editing.editorCommand.preset.vscode");
  return (
    <>
      <IconButton
        size="sm"
        icon={<ChevronDownIcon size="sm" />}
        label={t("settings.editing.editorCommand.presets")}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        data-editor-presets
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.right, y: r.bottom });
        }}
      />
      {at && (
        <Menu
          at={at}
          align="end"
          label={t("settings.editing.editorCommand.presets")}
          items={EDITOR_PRESETS.map((p) => ({
            id: p.id,
            label: name(p.id),
            onSelect: () => onPick(p.command),
          }))}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

const CUSTOM: Partial<Record<string, (props: ControlProps) => ReactNode>> = {
  "kinetic.editing.editorCommand": EditorCommandControl,
};
