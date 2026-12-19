import { DEVICES, type Device, screensOf, ZONE_LIMITS, zoneText } from "@kinetic/project";
import { Fragment, useId, useLayoutEffect, useRef } from "react";
import { t, type UiText, userText } from "../../../shared/strings/index.js";
import { CheckIcon, CloseIcon, PlusIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { InlineNumber } from "../../look/kit/InlineNumber.js";
import { RowButton } from "../../look/kit/RowButton.js";
import { SegmentedControl } from "../../look/kit/SegmentedControl.js";
import { Select } from "../../look/kit/Select.js";
import { TextField } from "../../look/kit/TextField.js";
import {
  type Area,
  addArea,
  addScreen,
  anchor,
  areaOf,
  type Draft,
  editArea,
  editScreen,
  removeArea,
  removeScreen,
  screenActions,
  screenOf,
} from "./draft.js";
import type { EditorSession } from "./session.js";

type Editable = { editor: EditorSession };

export function NameField({
  editor,
  label,
  value,
  edit,
  disabled = false,
  autoFocus = false,
}: Editable & {
  label: UiText<"label">;
  value: string;
  edit: (d: Draft, text: string) => Draft;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const commit = () => editor.change("commit");
  return (
    <TextField
      autoFocus={autoFocus}
      label={label}
      reserveError
      prefix={label}
      value={value}
      disabled={disabled}
      maxLength={ZONE_LIMITS.name}
      error={!value.trim() || zoneText(value) !== value ? t("zoneEditor.invalidName") : undefined}
      onChange={(name) => editor.change((d) => edit(d, name), "preview")}
      onEnter={commit}
      onBlur={commit}
    />
  );
}

/** A field scrub previews continuously and commits one undoable change on release. */
function Points({
  editor,
  label,
  value,
  min = 0,
  max = ZONE_LIMITS.points,
  edit,
  disabled = false,
}: Editable & {
  label: UiText<"label">;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  edit: (d: Draft, value: number) => Draft;
}) {
  const scrub = useRef<ReturnType<EditorSession["beginDrag"]>>(undefined);
  return (
    <InlineNumber
      name={label}
      unit={t("zoneEditor.pt")}
      chars={7}
      value={value}
      min={min}
      max={max}
      decimals={4}
      scrub
      format={String}
      disabled={disabled}
      error={{ what: t("zoneEditor.number"), fix: t("zoneEditor.range", { min, max }) }}
      onDraftChange={editor.typing}
      gestureStart="press"
      onGestureStart={(cancel) => {
        scrub.current = editor.beginDrag(cancel);
        if (!scrub.current) cancel();
      }}
      onCommit={(n, via) => {
        if (via === "scrub") scrub.current?.(edit(editor.draft(), n));
        else editor.change((d) => edit(d, n));
      }}
      onGestureEnd={(keep) => scrub.current?.(keep ? "commit" : "cancel")}
    />
  );
}

function Axis({ editor, axis, area }: Editable & { axis: "h" | "v"; area: Area }) {
  const horizontal = axis === "h";
  // The canvas and scrubbed field draw their own previews. A competing step uses committed bounds.
  const committed = editor.read().edits.now;
  const base = committed.selected === area.id ? committed : editor.draft();
  const a = areaOf(base)?.[axis];
  const offset = a?.near ?? 0;
  const length = a ? a.far - offset : horizontal ? screenOf(base).w : screenOf(base).h;

  function change(d: Draft, field: "offset" | "length", value: number) {
    const current = areaOf(d)?.[axis];
    if (!current || d.selected !== area.id) return d;
    const near = field === "offset" ? value : current.near;
    const size = field === "length" ? value : current.far - current.near;
    return editArea(d, { [axis]: { ...current, near, far: near + size } });
  }
  function edge(value: NonNullable<typeof a>["edge"], title: UiText<"label">) {
    const disabled = a?.edge !== value && areaOf(anchor(base, value))?.[axis]?.edge !== value;
    return disabled
      ? { value, title, disabled, disabledReason: t("zoneEditor.anchorInset") }
      : { value, title };
  }
  return (
    <div className="k-zone-axis">
      <SegmentedControl
        label={horizontal ? t("zoneEditor.horizontal") : t("zoneEditor.vertical")}
        value={a?.edge ?? (horizontal ? "width" : "height")}
        options={
          horizontal
            ? [
                edge("left", t("zoneEditor.left")),
                { value: "width", title: t("zoneEditor.full") },
                edge("right", t("zoneEditor.right")),
              ]
            : [
                edge("top", t("zoneEditor.top")),
                { value: "height", title: t("zoneEditor.full") },
                edge("bottom", t("zoneEditor.bottom")),
              ]
        }
        onChange={(edge) => editor.change((d) => anchor(d, edge))}
      />
      <Points
        editor={editor}
        label={horizontal ? t("zoneEditor.x") : t("zoneEditor.y")}
        value={offset}
        max={ZONE_LIMITS.points - length}
        disabled={!a}
        edit={(d, n) => change(d, "offset", n)}
      />
      <Points
        editor={editor}
        label={horizontal ? t("zoneEditor.areaWidth") : t("zoneEditor.areaHeight")}
        value={length}
        max={ZONE_LIMITS.points - offset}
        disabled={!a}
        edit={(d, n) => change(d, "length", n)}
      />
    </div>
  );
}

export function Areas({ editor, activate }: Editable & { activate: () => void }) {
  const d = editor.draft();
  const area = areaOf(d);
  const covers = useId();
  const rows = useRef<HTMLDivElement>(null);
  const { regions } = d.set;
  useLayoutEffect(() => {
    const list = rows.current;
    const item = d.selected ? list?.querySelector<HTMLElement>("[data-chosen=true]") : null;
    if (!list || !item) return;
    const top = item.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top + item.offsetHeight - list.clientHeight;
  }, [d.selected]);

  return (
    <>
      <div className="k-zone-actions">
        <Button
          size="row"
          variant="ghost"
          icon={<PlusIcon />}
          disabled={regions.length >= ZONE_LIMITS.regions}
          onClick={() => {
            editor.change(addArea);
            activate();
          }}
        >
          {t("zoneEditor.addArea")}
        </Button>
        <Button
          size="row"
          variant="ghost"
          icon={<CloseIcon />}
          disabled={!area}
          onClick={() => {
            editor.change(removeArea);
            activate();
          }}
        >
          {t("zoneEditor.deleteArea")}
        </Button>
      </div>
      <div className="k-zone-rows">
        <div ref={rows} className="k-zone-list">
          {regions.map((a) => {
            const current = a.id === d.selected;
            const when = a.sometimes ? t("zoneEditor.sometimes") : t("zoneEditor.always");
            const values = { name: a.label, when };
            const name = current
              ? t("zoneEditor.selectedRow", values)
              : t("zoneEditor.row", values);
            return (
              <div key={a.id} className="k-zone-item" data-zone-row={a.id} data-chosen={current}>
                <RowButton
                  label={name}
                  title={userText(a.label)}
                  onClick={() => {
                    editor.change((d) => ({ ...d, selected: a.id }));
                    activate();
                  }}
                >
                  <span className="k-zone-row">
                    <span className="k-zone-key" aria-hidden="true" data-optional={!!a.sometimes} />
                    <span className="k-zone-label">{userText(a.label)}</span>
                    <span aria-hidden="true">{current && <CheckIcon />}</span>
                  </span>
                </RowButton>
              </div>
            );
          })}
          {!area && <EmptyState title={t("zoneEditor.empty")} />}
        </div>
      </div>
      {area && (
        <Fragment key={area.id}>
          <NameField
            editor={editor}
            label={t("zoneEditor.areaLabel")}
            value={area.label}
            edit={(draft, label) => editArea(draft, { label })}
          />
          <div className="k-zone-frequency">
            <span id={covers}>{t("zoneEditor.covers")}</span>
            <SegmentedControl
              label={t("zoneEditor.covers")}
              labelledBy={covers}
              whenCut="select"
              value={area.sometimes ? "sometimes" : "always"}
              options={[
                { value: "always", title: t("zoneEditor.always") },
                { value: "sometimes", title: t("zoneEditor.sometimes") },
              ]}
              onChange={(v) => editor.change((d) => editArea(d, { sometimes: v === "sometimes" }))}
            />
          </div>
          <Axis editor={editor} axis="h" area={area} />
          <Axis editor={editor} axis="v" area={area} />
        </Fragment>
      )}
    </>
  );
}

export function ScreenChoice({ editor }: Editable) {
  const { set, screen } = editor.draft();
  const label = useId();
  return (
    <div className="k-zone-choice">
      <span id={label}>{t("zoneEditor.screen")}</span>
      <Select
        label={t("zoneEditor.screen")}
        labelledBy={label}
        value={screen}
        options={screensOf(set, DEVICES).map((d) => ({ value: d.id, label: userText(d.name) }))}
        onChange={(id) => editor.change((d) => ({ ...d, screen: id }))}
      />
    </div>
  );
}

export function Screens({ editor }: Editable) {
  const d = editor.draft();
  const device = screenOf(d);
  const { add, edit } = screenActions(d);
  const sides: [keyof Device["insets"], UiText<"label">][] = [
    ["top", t("zoneEditor.top")],
    ["right", t("zoneEditor.right")],
    ["bottom", t("zoneEditor.bottom")],
    ["left", t("zoneEditor.left")],
  ];
  return (
    <>
      <div className="k-zone-actions">
        <Button
          variant="ghost"
          size="row"
          icon={<PlusIcon />}
          disabled={!add}
          onClick={() => editor.change(addScreen)}
        >
          {t("zoneEditor.addScreen")}
        </Button>
        <IconButton
          label={t("zoneEditor.deleteScreen")}
          icon={<CloseIcon />}
          disabled={d.set.screens.length === 1}
          onClick={() => editor.change(removeScreen)}
        />
      </div>
      <NameField
        key={device.id}
        editor={editor}
        label={t("zoneEditor.deviceName")}
        disabled={!edit}
        value={device.name}
        edit={(d, name) => editScreen(d, { name })}
      />
      <Points
        editor={editor}
        label={t("zoneEditor.screenWidth")}
        disabled={!edit}
        value={device.w}
        min={1}
        edit={(d, w) => editScreen(d, { w })}
      />
      <Points
        editor={editor}
        label={t("zoneEditor.screenHeight")}
        disabled={!edit}
        value={device.h}
        min={1}
        edit={(d, h) => editScreen(d, { h })}
      />
      <h3 className="k-zone-heading">{t("zoneEditor.insets")}</h3>
      {sides.map(([edge, title]) => (
        <Points
          key={edge}
          editor={editor}
          label={title}
          disabled={!edit}
          value={device.insets[edge]}
          edit={(d, n) => editScreen(d, { insets: { ...screenOf(d).insets, [edge]: n } })}
        />
      ))}
    </>
  );
}
