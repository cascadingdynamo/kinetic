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
import type { OperationCall, Problem } from "@kinetic/project";
import { type ReactNode, useId, useRef, useState } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import type { ApiPropDef } from "../../extension-api/index.js";
import { AlertIcon, ErrorIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { ColorField, type ColorPart } from "../../look/kit/ColorField.js";
import { Fieldset } from "../../look/kit/Fieldset.js";
import { InlineNumber } from "../../look/kit/InlineNumber.js";
import { Select } from "../../look/kit/Select.js";
import { TextField } from "../../look/kit/TextField.js";
import { Toggle } from "../../look/kit/Toggle.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import type { Text } from "../../look/kit/text.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { commitCalls, type GestureEdit, gestureEdit, type NumberEdit } from "./inspector-edit.js";
import {
  colorMixed,
  controlOf,
  type FieldPath,
  fieldFindings,
  KEPT_PLACES,
  mergeColor,
  mergeKey,
  NUMBER_CHARS,
  nextShown,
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

/** Each value as colour text ("" when it holds none: the field reads that as black). */
/** A colour field's edit: the new colour, the part changed, mixed alphas' move. */
type ColorEdit = GestureEdit<[next: string, part: ColorPart, by?: number]>;

const colors = (values: readonly unknown[]): string[] =>
  values.map((v) => (typeof v === "string" ? v : ""));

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

/** A field's gesture handlers, made once, calling the row's latest `callsFor` and `merge`. */
export function useGestureEdit<A extends unknown[]>(
  callsFor: (...change: A) => OperationCall[],
  merge?: string,
): GestureEdit<A> {
  const latest = useRef({ callsFor, merge });
  latest.current = { callsFor, merge };
  const edit = useRef<GestureEdit<A> | null>(null);
  edit.current ??= gestureEdit<A>(
    (...change) => latest.current.callsFor(...change),
    () => latest.current.merge,
  );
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
  keep = KEPT_PLACES,
  chars = NUMBER_CHARS,
  description,
  merge,
  format,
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
  /** Places shown. */
  decimals: number;
  /** Places a typed value keeps (default KEPT_PLACES; 0 for whole numbers). */
  keep?: number;
  /** Room the box holds (default NUMBER_CHARS, one width down the column). */
  chars?: number;
  /** The value's description: the name's tooltip. */
  description?: Text<"tooltip"> | undefined;
  /** The history's merge key for this value (`mergeKey`). */
  merge?: string;
  /** How the value is written, when not as a plain number (a timecode). */
  format?: (value: number) => string;
  parse?: (text: string) => number | undefined;
  error?: { what: Text<"errorWhat">; fix: Text<"errorFix"> };
  findings: readonly Problem[];
  /** The calls that give each clip its new shown value (`next`, in `values`' order). */
  callsFor: (next: readonly number[]) => OperationCall[];
}) {
  // a typed value sets them all; a step or scrub on several moves each its own (review C1)
  const edit: NumberEdit = useGestureEdit(
    (n: number, by?: number) =>
      callsFor(nextShown(values, n, by, { min: min ?? -Infinity, max: max ?? Infinity })),
    merge,
  );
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
        keep={keep}
        chars={chars}
        {...(description !== undefined ? { description } : {})}
        disabled={disabled}
        scrub
        {...(parse ? { parse } : {})}
        {...(format ? { format } : {})}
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
  mixed = false,
  disabled,
  findings,
  callsFor,
}: {
  name: Text<"label">;
  value: string;
  /** Several clips with different text: an empty box with the mixed mark; what is typed sets
      them all, and leaving it empty changes nothing. */
  mixed?: boolean;
  disabled?: boolean;
  findings: readonly Problem[];
  callsFor: (v: string) => OperationCall[];
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const write = () => {
    if (draft !== null && (mixed ? draft !== "" : draft !== value)) commitCalls(callsFor(draft));
    setDraft(null);
  };
  return (
    <div className="k-insp-row k-insp-row--named">
      <NameCell id={id} name={name} />
      <TextField
        label={name}
        labelledBy={id}
        value={draft ?? (mixed ? "" : value)}
        mixed={mixed}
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
  values: readonly unknown[],
  disabled: boolean,
  set: (v: unknown) => void,
  colorEdit: ColorEdit,
  ctx: RowContext,
): ReactNode {
  const value = values[0];
  const mixed = shared(values).mixed;
  switch (controlOf(def)) {
    case "toggle":
      return (
        <Toggle
          label={name}
          labelledBy={nameId}
          checked={value === true}
          mixed={mixed}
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
          mixed={mixed}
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
      if (!mixed && v !== "" && !options.some((o) => o.value === v))
        options.unshift({ value: v, label: userText(v) });
      return (
        <Select
          label={name}
          labelledBy={nameId}
          value={v}
          mixed={mixed}
          disabled={disabled}
          options={options}
          onChange={set}
        />
      );
    }
    case "color": {
      const shownColors = colors(values);
      const parts = colorMixed(shownColors);
      return (
        <ColorField
          name={name}
          value={shownColors[0] ?? ""}
          mixed={parts.rgb}
          alphaMixed={parts.alpha}
          disabled={disabled}
          onChange={colorEdit.onCommit}
          onGestureStart={colorEdit.onGestureStart}
          onGestureEnd={colorEdit.onGestureEnd}
        />
      );
    }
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
  /** Each clip's own new value (in the clips' order), written into its whole value. */
  const callsEach = (each: readonly unknown[]): OperationCall[] =>
    ctx.clips.map((c, i) => ({
      type: "setProp",
      payload: {
        clip: c.clip.id,
        path: [...prop],
        value: member.length === 0 ? each[i] : withMember(whole[i] ?? def.default, member, each[i]),
      },
    }));
  const calls = (v: unknown): OperationCall[] => callsEach(ctx.clips.map(() => v));
  const kindOf = controlOf(def);
  const merge = mergeKey(ids, [...prop, ...member]);
  // a colour edit sets the part changed on each clip; the other stays its own (review C1)
  const colorEdit: ColorEdit = useGestureEdit(
    (next: string, part: ColorPart, by?: number) =>
      callsEach(colors(values).map((own) => mergeColor(own, next, part, by))),
    merge,
  );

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
        keep={def.kind === "int" ? 0 : KEPT_PLACES}
        description={tip}
        merge={merge}
        findings={findings}
        callsFor={(next) =>
          callsEach(next.map((n) => (def.kind === "int" ? Math.round(n / factor) : n / factor)))
        }
      />
    );
  }

  if (kindOf === "string")
    return (
      <TextRow
        name={name}
        value={String(values[0] ?? "")}
        mixed={shared(values).mixed}
        disabled={animated}
        findings={findings}
        callsFor={calls}
      />
    );

  const set = (v: unknown) => commitCalls(calls(v));
  const body = control(def, name, nameId, values, animated, set, colorEdit, ctx);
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
