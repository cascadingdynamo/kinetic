/**
 * The Inspector's rows (plan Task 31): one per value, generated from its def (`ApiPropDef`, the
 * same data `api.project.clipSections` gives extensions), so a component's props need no
 * Inspector code. Each row is the kind's kit control after a fixed name column, then one badge
 * slot, always there, for a Live Checks finding at the value (so a finding coming or going moves
 * nothing).
 *
 * A row edits every selected clip as one batch. Several clips with different values show the
 * kit's mixed mark (I2 A: a dash). An animated value shows its value at the playhead, greyed,
 * until the keyframe control (Task 33). An object's members and a list's items are rows of their
 * own, indented under the value's name; each edits the whole value with the member changed.
 */
import { formatColor } from "@kinetic/engine";
import type { OperationCall, Problem } from "@kinetic/project";
import { type ReactNode, useId, useRef, useState } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import type { ApiPropDef } from "../../extension-api/index.js";
import { AlertIcon, ErrorIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { ColorField } from "../../look/kit/ColorField.js";
import { Fieldset } from "../../look/kit/Fieldset.js";
import { InlineNumber } from "../../look/kit/InlineNumber.js";
import { Select } from "../../look/kit/Select.js";
import { TextField } from "../../look/kit/TextField.js";
import { Toggle } from "../../look/kit/Toggle.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import type { Text } from "../../look/kit/text.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { commitCalls, type NumberEdit, numberEdit } from "./inspector-edit.js";
import {
  controlOf,
  type FieldPath,
  fieldFindings,
  type SelectedClip,
  shared,
  shownDecimals,
  shownUnit,
  valueAtFrame,
  withMember,
} from "./inspector-model.js";
import { indexPath } from "./modifiers-model.js";

/** What every row reads: the selected clips, the playhead and the project's findings. */
export interface RowContext {
  clips: readonly SelectedClip[];
  frame: number;
  problems: readonly Problem[];
  /** The project's assets, for an asset value's list. */
  assets: readonly { id: string; type: string }[];
}

/** The badge slot at a row's end: the worst finding at the value, its words the tooltip. */
export function FindingSlot({ findings }: { findings: readonly Problem[] }) {
  const first = findings.find((p) => p.severity === "error") ?? findings[0];
  const words = first
    ? t("inspector.field.finding", {
        severity:
          first.severity === "error" ? t("checks.severity.error") : t("checks.severity.warning"),
        message: userText(first.message),
      })
    : "";
  const badge = first ? (
    <Badge
      name="finding"
      tone={first.severity === "error" ? "bad" : "warn"}
      icon={first.severity === "error" ? <ErrorIcon /> : <AlertIcon />}
    />
  ) : null;
  return (
    <span className="k-insp-finding" data-insp-finding={first ? first.severity : undefined}>
      <BadgeGroup place="inline" slots="icon" label={words} badges={[badge]} announce={false} />
    </span>
  );
}

/** A row's name: fixed width, an ellipsis when cut, its words and description in the tooltip. */
function NameCell({ id, name, tip }: { id: string; name: Text<"label">; tip?: Text<"tooltip"> }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(ref, [name]);
  const title = tip ?? (name as unknown as Text<"tooltip">);
  return (
    <Tooltip title={title} disabled={!cut && tip === undefined} describe={false}>
      <span ref={ref} id={id} className="k-insp-name">
        {name}
      </span>
    </Tooltip>
  );
}

/** The value at `path` inside `root` (object keys, list indexes as text). */
function at(root: unknown, path: readonly string[]): unknown {
  let v = root;
  for (const k of path) {
    if (Array.isArray(v)) v = v[Number(k)];
    else if (typeof v === "object" && v !== null) v = (v as Record<string, unknown>)[k];
    else return undefined;
  }
  return v;
}

/** A number field's handlers, made once, calling the row's latest `callsFor`. */
export function useNumberEdit(callsFor: (n: number) => OperationCall[]): NumberEdit {
  const latest = useRef(callsFor);
  latest.current = callsFor;
  const edit = useRef<NumberEdit | null>(null);
  edit.current ??= numberEdit((n) => latest.current(n));
  return edit.current;
}

/** A number row: the kit's InlineNumber field (name, box, unit), scrubbed or typed. */
export function NumberRow({
  name,
  unit,
  values,
  disabled = false,
  min,
  max,
  step,
  decimals,
  parse,
  error,
  findings,
  callsFor,
}: {
  name: Text<"label">;
  unit?: Text<"label"> | undefined;
  /** Each selected clip's shown value. */
  values: readonly number[];
  disabled?: boolean;
  min?: number | undefined;
  max?: number | undefined;
  step: number;
  decimals: number;
  parse?: (text: string) => number | undefined;
  error?: { what: Text<"errorWhat">; fix: Text<"errorFix"> };
  findings: readonly Problem[];
  /** The calls that set the shown value `n` on every clip. */
  callsFor: (n: number) => OperationCall[];
}) {
  const edit = useNumberEdit(callsFor);
  const s = shared(values);
  const value = s.mixed ? (values[0] ?? 0) : (s.value as number);
  const fix =
    min !== undefined && max !== undefined
      ? t("inspector.number.fix", { min, max })
      : t("inspector.number.fixOpen");
  return (
    <div className="k-insp-row">
      <InlineNumber
        className="k-insp-number"
        name={name}
        unit={unit}
        value={value}
        mixed={s.mixed}
        min={min}
        max={max}
        step={step}
        decimals={decimals}
        disabled={disabled}
        scrub
        {...(parse ? { parse } : {})}
        error={error ?? { what: t("inspector.number.what"), fix }}
        onGestureStart={edit.onGestureStart}
        onCommit={edit.onCommit}
        onGestureEnd={edit.onGestureEnd}
      />
      <FindingSlot findings={findings} />
    </div>
  );
}

/** A text row: the value is written when Enter is pressed or the focus leaves. */
export function TextRow({
  name,
  value,
  disabled,
  findings,
  callsFor,
}: {
  name: Text<"label">;
  value: string;
  disabled?: boolean;
  findings: readonly Problem[];
  callsFor: (v: string) => OperationCall[];
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const write = () => {
    if (draft !== null && draft !== value) commitCalls(callsFor(draft));
    setDraft(null);
  };
  return (
    <div className="k-insp-row k-insp-row--named">
      <NameCell id={id} name={name} />
      <TextField
        label={name}
        labelledBy={id}
        value={draft ?? value}
        disabled={disabled === true}
        onChange={setDraft}
        onEnter={write}
        onBlur={write}
      />
      <FindingSlot findings={findings} />
    </div>
  );
}

/** The kit control a row of `def`'s kind gets, or null for an object or a list (members). */
function control(
  def: ApiPropDef,
  name: Text<"label">,
  nameId: string,
  value: unknown,
  mixed: boolean,
  disabled: boolean,
  set: (v: unknown) => void,
  ctx: RowContext,
): ReactNode {
  switch (controlOf(def)) {
    case "toggle":
      return (
        <Toggle
          label={name}
          labelledBy={nameId}
          checked={value === true}
          disabled={disabled}
          onChange={set}
        />
      );
    case "select":
      return (
        <Select
          label={name}
          labelledBy={nameId}
          value={String(value ?? "")}
          disabled={disabled}
          options={(def.options ?? []).map((o) => ({ value: o, label: userText(o) }))}
          onChange={set}
        />
      );
    case "asset": {
      const options = ctx.assets
        .filter((a) => def.assetKind === undefined || a.type === def.assetKind)
        .map((a) => ({ value: a.id, label: userText(a.id) }));
      const v = String(value ?? "");
      // an id the project doesn't hold is still shown, as it is
      if (v !== "" && !options.some((o) => o.value === v))
        options.unshift({ value: v, label: userText(v) });
      return (
        <Select
          label={name}
          labelledBy={nameId}
          value={v}
          disabled={disabled}
          options={options}
          onChange={set}
        />
      );
    }
    case "color":
      return (
        <ColorField
          name={name}
          value={typeof value === "string" ? value : formatColor([0, 0, 0, 255])}
          mixed={mixed}
          disabled={disabled}
          onChange={set}
        />
      );
    default:
      return null;
  }
}

/**
 * The row (or rows) of one value: `prop` is the value path in the clip (what `setProp` writes),
 * `member` the place inside it of the part this row shows (an object's member, a list's item).
 */
export function ValueRows({
  def,
  prop,
  member = [],
  ctx,
  depth = 0,
}: {
  def: ApiPropDef;
  prop: FieldPath;
  member?: readonly string[];
  ctx: RowContext;
  depth?: number;
}) {
  const nameId = useId();
  const name = def.words.title as Text<"label">;
  const tip = def.words.description as Text<"tooltip"> | undefined;
  const ids = ctx.clips.map((c) => c.clip.id);
  // a modifier's values are found by its place in the list (`indexPath`)
  const first = ctx.clips[0]?.clip ?? {};
  const findings = fieldFindings(ctx.problems, ids, [...indexPath(first, prop), ...member]);
  // each clip's whole value, its default when it has none
  const whole = ctx.clips.map((c) => at(c.clip, indexPath(c.clip, prop)));
  const kind =
    def.kind === "color"
      ? "color"
      : def.kind === "int"
        ? "int"
        : def.kind === "number"
          ? "number"
          : "discrete";
  const read = whole.map((w) => valueAtFrame(w, ctx.frame, kind));
  const animated = read.some((r) => r.animated);
  const values = read.map((r) => {
    const v = at(r.value, member);
    return v === undefined ? def.default : v;
  });
  const calls = (v: unknown): OperationCall[] =>
    ctx.clips.map((c, i) => ({
      type: "setProp",
      payload: {
        clip: c.clip.id,
        path: [...prop],
        value: member.length === 0 ? v : withMember(whole[i] ?? def.default, member, v),
      },
    }));
  const kindOf = controlOf(def);

  if (kindOf === "object" || kindOf === "list") {
    const first = values[0];
    const parts =
      kindOf === "object"
        ? Object.entries(def.shape ?? {}).map(([k, d]) => ({ key: k, def: d }))
        : def.item
          ? (Array.isArray(first) ? first : []).map((_, i) => ({
              key: String(i),
              def: { ...(def.item as ApiPropDef), words: { title: String(i + 1) } } as ApiPropDef,
            }))
          : [];
    return (
      <div className="k-insp-group" data-depth={depth}>
        <Fieldset legend={name as unknown as Text<"title">}>
          {parts.map((p) => (
            <ValueRows
              key={p.key}
              def={p.def as ApiPropDef}
              prop={prop}
              member={[...member, p.key]}
              ctx={ctx}
              depth={depth + 1}
            />
          ))}
        </Fieldset>
      </div>
    );
  }

  if (kindOf === "number") {
    const { unit, factor } = shownUnit(def.words.unit);
    const step = (def.step ?? 1) * factor;
    const shown = values.map((v) => (typeof v === "number" ? v * factor : 0));
    return (
      <NumberRow
        name={name}
        unit={unit === undefined ? undefined : UNIT_TEXT[unit]()}
        values={shown}
        disabled={animated}
        min={def.min === undefined ? undefined : def.min * factor}
        max={def.max === undefined ? undefined : def.max * factor}
        step={step}
        decimals={def.kind === "int" ? 0 : shownDecimals(shown, step)}
        findings={findings}
        callsFor={(n) => {
          const v = def.kind === "int" ? Math.round(n / factor) : n / factor;
          return calls(v);
        }}
      />
    );
  }

  if (kindOf === "string")
    return (
      <TextRow
        name={name}
        value={String(values[0] ?? "")}
        disabled={animated}
        findings={findings}
        callsFor={calls}
      />
    );

  const s = shared(values);
  const set = (v: unknown) => commitCalls(calls(v));
  const body = control(def, name, nameId, values[0], s.mixed, animated, set, ctx);
  // a colour field has its own name column
  return kindOf === "color" ? (
    <div className="k-insp-row">
      {body}
      <FindingSlot findings={findings} />
    </div>
  ) : (
    <div className="k-insp-row k-insp-row--named">
      <NameCell id={nameId} name={name} {...(tip ? { tip } : {})} />
      {body}
      <FindingSlot findings={findings} />
    </div>
  );
}

/** A unit mark's text. */
const UNIT_TEXT = {
  px: () => t("inspector.unit.px"),
  "°": () => t("inspector.unit.deg"),
  "%": () => t("inspector.unit.percent"),
  fr: () => t("inspector.unit.frames"),
  fps: () => t("inspector.unit.fps"),
} as const;
