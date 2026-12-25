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
import { CLIP_LABELS, type ClipLabel, type OperationCall, type Problem } from "@kinetic/project";
import {
  type CSSProperties,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { oneLine } from "../../../shared/one-line.js";
import { t, userText } from "../../../shared/strings/index.js";
import { type ClipMeta, labelCalls, labelState } from "../../editing/clip-meta.js";
import { editValue } from "../../editing/edit-value.js";
import { interpolationOf } from "../../editing/key-schema.js";
import { labelName } from "../../editing/label-names.js";
import type { ApiPropDef } from "../../extension-api/index.js";
import { type ChangeBy, historyClock, lastChangeAt } from "../../history.js";
import { agentNameOf } from "../../history-names.js";
import {
  AgentIcon,
  AlertIcon,
  ErrorIcon,
  HistoryIcon,
  MoreIcon,
  OutsideIcon,
  PlusIcon,
} from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { Button } from "../../look/kit/Button.js";
import { ColorField, type ColorPart } from "../../look/kit/ColorField.js";
import { type DraftWatch, useDraftGuard } from "../../look/kit/draft-guard.js";
import { Fieldset } from "../../look/kit/Fieldset.js";
import { hostWindow, isFocused } from "../../look/kit/host-window.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { InlineNumber } from "../../look/kit/InlineNumber.js";
import { idList } from "../../look/kit/ids.js";
import { Menu } from "../../look/kit/Menu.js";
import { Select, type SelectOption } from "../../look/kit/Select.js";
import { TextField, type TextFieldElement } from "../../look/kit/TextField.js";
import { Toggle } from "../../look/kit/Toggle.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import type { Text } from "../../look/kit/text.js";
import { useIsCut } from "../../look/kit/use-is-cut.js";
import { Announce, VisuallyHidden } from "../../look/kit/VisuallyHidden.js";
import {
  chooseStarterFont,
  useComingFonts,
  useStarterFonts,
  valueChosen,
} from "../../starter-fonts.js";
import { useStore } from "../../store.js";
import { FontPic } from "../assets/AssetPic.js";
import { commitCalls, type GestureEdit, gestureEdit, type NumberEdit } from "./inspector-edit.js";
import {
  colorMixed,
  controlOf,
  type FieldPath,
  fieldFindings,
  itemDefault,
  KEPT_PLACES,
  type ListChange,
  listEdit,
  mergeColor,
  mergeKey,
  NUMBER_CHARS,
  nextShown,
  shared,
  shownDecimals,
  shownUnit,
  typedWrite,
  UNIT_TEXT,
  valueAtFrame,
  withMember,
} from "./inspector-model.js";
import { KeyCell, KeySlot } from "./key-cell.js";
import { clipsOwner, useMenuFor } from "./menu-for.js";
import { indexPath } from "./modifiers-model.js";
import type { RowAsset, RowContext } from "./row-context.js";
import { takeTextFocus } from "./text-focus.js";

export type { RowContext } from "./row-context.js";

/** A typed value held over a write made meanwhile (#663): the value's text now, who wrote it, and
    whether that write was an undo (of `by`'s change). */
export interface StaleMark {
  newer: string;
  by: ChangeBy | undefined;
  undone: boolean;
}

/** What a row's typed field edits: the selected clips' value at `path` in each clip. */
export interface Edited {
  ids: readonly string[];
  path: readonly string[];
}

/** The words of a held value's mark: who set what, Enter keeps the typed one, Esc the newer. */
function staleWords({ newer, by, undone }: StaleMark) {
  const value = userText(newer);
  if (undone) return t("inspector.field.stale.undo", { value });
  const agent = by === undefined ? undefined : agentNameOf(by);
  if (agent === null) return t("inspector.field.stale.someAgent", { value });
  if (agent !== undefined) return t("inspector.field.stale.agent", { agent, value });
  if (by === "outside") return t("inspector.field.stale.outside", { value });
  if (by?.startsWith("extension:"))
    return t("inspector.field.stale.extension", {
      extension: by.slice("extension:".length),
      value,
    });
  // yours from elsewhere (another window, the History): no name to give
  return t("inspector.field.stale.unknown", { value });
}

/** The most characters of what was typed that a toast shows (a caption can be any length). */
const MAX_TYPED_SAID = 40;

/** A row's watch for its typed field (the kit's `DraftWatch`) and the mark it shows: whether
    someone wrote the value since typing began, and who, is the history's newest write to it. */
export function useStaleMark(
  { ids, path }: Edited,
  name: Text<"label">,
): [DraftWatch, StaleMark | null] {
  const [mark, setMark] = useState<StaleMark | null>(null);
  const since = useRef(0);
  const asked = useRef(0);
  const target = JSON.stringify([ids, path]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `target` is ids and path
  const watch = useMemo<DraftWatch>(() => {
    const at = ids.map((clip) => ({ clip, path: [...path] }));
    const last = () => lastChangeAt(at, since.current, asked.current);
    return {
      target,
      keeps: (was) => {
        const [had, at] = JSON.parse(was) as [string[], string[]];
        return String(at) === String(path) && ids.every((id) => had.includes(id));
      },
      began: () => {
        since.current = historyClock();
        asked.current = Date.now();
      },
      written: () => last() !== undefined,
      stale: (newer) => {
        const w = newer === null ? undefined : last();
        setMark(newer === null ? null : { newer, by: w?.by, undone: w?.undone ?? false });
      },
      dropped: (typed) =>
        useStore.getState().toast(
          t("inspector.field.stale.dropped", {
            name,
            // every line of it, on one
            typed: userText(oneLine(typed.replace(/\s+/g, " "), MAX_TYPED_SAID)),
          }),
          "warn",
        ),
    };
  }, [target, name]);
  return [watch, mark];
}

/** The badge slot at a row's end: a typed value held over a newer one (`stale`), else the worst
    finding at the value; its words the tooltip. */
export function FindingSlot({
  findings,
  stale = null,
}: {
  findings: readonly Problem[];
  stale?: StaleMark | null;
}) {
  const first = findings.find((p) => p.severity === "error") ?? findings[0];
  const words = stale
    ? staleWords(stale)
    : first
      ? t("inspector.field.finding", {
          severity:
            first.severity === "error" ? t("checks.severity.error") : t("checks.severity.warning"),
          message: userText(first.message),
        })
      : "";
  const badge = stale ? (
    <Badge
      name="stale"
      tone="warn"
      icon={
        stale.by?.startsWith("agent:") ? (
          <AgentIcon />
        ) : stale.by === "outside" ? (
          <OutsideIcon />
        ) : (
          <HistoryIcon />
        )
      }
    />
  ) : first ? (
    <Badge
      name="finding"
      tone={first.severity === "error" ? "bad" : "warn"}
      icon={first.severity === "error" ? <ErrorIcon /> : <AlertIcon />}
    />
  ) : null;
  return (
    <span
      className="k-insp-finding"
      data-insp-finding={stale ? "stale" : first ? first.severity : undefined}
    >
      <BadgeGroup place="inline" slots="icon" label={words} badges={[badge]} announce={false} />
      {/* a held value is said once (Enter wrote nothing); a finding is not */}
      <Announce>{stale ? words : ""}</Announce>
    </span>
  );
}

/** A row's classes: with a name column of its own or not, with the keyframe column or not; an
    on/off value (`toggle`) keeps one line in a narrow panel. */
const rowClass = (named: boolean, bare: boolean, toggle = false): string =>
  `k-insp-row${named ? " k-insp-row--named" : ""}${bare ? " k-insp-row--bare" : ""}${toggle ? " k-insp-row--switch" : ""}`;

/** A row's name: fixed width, an ellipsis when cut, its words and description in the tooltip,
    then `also` in brackets (what a key does in the row's field). */
function NameCell({
  id,
  name,
  tip,
  also,
}: {
  id: string;
  name: Text<"label">;
  tip?: Text<"tooltip"> | undefined;
  also?: Text<"tooltip"> | undefined;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(ref, [name]);
  const title = tip ?? (name as unknown as Text<"tooltip">);
  return (
    <span className="k-insp-namecell">
      <Tooltip
        title={title}
        shortcut={also}
        disabled={!cut && tip === undefined && also === undefined}
        describe={false}
      >
        <span ref={ref} id={id} className="k-insp-name">
          {name}
        </span>
      </Tooltip>
    </span>
  );
}

/** A group's depth for its rows' name column (inspector.css): a nested group's rows are
    indented, so their names are as much narrower and every value stays on the panel's column
    (review R7). */
const depthStyle = (depth: number): CSSProperties => ({ "--k-insp-depth": depth }) as CSSProperties;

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

/** A field's gesture handlers, made once, calling the row's latest `callsFor` and `merge`; a
    gesture keeps the `callsFor` of its start (`gestureEdit`, review N1). */
export function useGestureEdit<A extends unknown[]>(
  callsFor: (...change: A) => OperationCall[],
  /** The merge key, or how a change gives its own (a colour's part: review R9). */
  merge?: string | ((...change: A) => string),
): GestureEdit<A> {
  const latest = useRef({ callsFor, merge });
  latest.current = { callsFor, merge };
  const edit = useRef<GestureEdit<A> | null>(null);
  edit.current ??= gestureEdit<A>(
    () => latest.current.callsFor,
    (...change) => {
      const m = latest.current.merge;
      return typeof m === "function" ? m(...change) : m;
    },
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
  keys,
  bare = false,
  lit = false,
  onFocus,
  callsFor,
  edits,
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
  /** The row's keyframe control (`KeyCell`); none: its room, kept. */
  keys?: ReactNode;
  /** A member of an object or a list item (never keyframed on its own): no keyframe column. */
  bare?: boolean;
  /** A chosen keyframe is this value's (`RowContext.lit`). */
  lit?: boolean;
  /** The row took the focus. */
  onFocus?: () => void;
  /** The calls that give each clip its new shown value (`next`, in `values`' order). */
  callsFor: (next: readonly number[]) => OperationCall[];
  /** What a typed value writes: a write to it meanwhile holds the typed one (#663). */
  edits: Edited;
}) {
  // a typed value sets them all; a step or scrub on several moves each its own (review C1)
  const edit: NumberEdit = useGestureEdit(
    (n: number, by?: number) =>
      callsFor(nextShown(values, n, by, { min: min ?? -Infinity, max: max ?? Infinity })),
    merge,
  );
  const [watch, stale] = useStaleMark(edits, name);
  const s = shared(values);
  const value = s.mixed ? (values[0] ?? 0) : (s.value as number);
  const fix =
    min !== undefined && max !== undefined
      ? t("inspector.number.fix", { min, max })
      : t("inspector.number.fixOpen");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears its own controls' focus (focusin), adds no interaction
    <div className={rowClass(false, bare)} data-lit={lit || undefined} onFocus={onFocus}>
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
        onCommit={(n, _via, by) => edit.onCommit(n, by)}
        onGestureEnd={edit.onGestureEnd}
        watch={watch}
      />
      {bare ? null : (keys ?? <KeySlot />)}
      <FindingSlot findings={findings} stale={stale} />
    </div>
  );
}

/** A text row (never keyframed: the text takes the keyframe column's room too): the value is
    written when Enter is pressed or the focus leaves; a value someone else changed while it was
    typed is held (the mark), Enter again writes it, Esc takes theirs. Several clips with different
    texts show an empty box with the mixed mark; what is typed sets them all, and leaving it empty
    changes nothing. */
export function TextRow({
  name,
  values,
  multiline = false,
  description,
  disabled,
  findings,
  callsFor,
  edits,
}: {
  name: Text<"label">;
  /** Each selected clip's text. */
  values: readonly string[];
  /** The text may hold line breaks (the prop's `multiline`): Shift+Enter adds one. Without it a
      text that holds some anyway (an agent's, a hand-edited file's) keeps them. */
  multiline?: boolean;
  /** The value's description: the name's tooltip and the field's description. */
  description?: Text<"tooltip"> | undefined;
  disabled?: boolean;
  findings: readonly Problem[];
  callsFor: (v: string) => OperationCall[];
  /** What the typed text writes: a write to it meanwhile holds the typed text (#663). */
  edits: Edited;
}) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<TextFieldElement>(null);
  // a clip just added: its words take the keyboard, and Esc goes back to the clip
  // (only while the row still shows that clip: the selection may change with the focus in here)
  const back = useRef<{ clip: string | undefined; go: () => boolean } | undefined>(undefined);
  // after every draw: the row may already be here, for the text clip selected before
  useLayoutEffect(() => {
    const asked = takeTextFocus(edits.ids, edits.path);
    const el = input.current;
    if (!asked || !el) return;
    // a frame later: the menu or palette it was run from has given the focus back by then
    hostWindow(el).requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
      back.current = { clip: edits.ids[0], go: asked };
    });
  });
  const [draft, setDraft] = useState<string | null>(null);
  // as a text area gives them back, so typing and erasing a letter leaves "\r\n" as it was
  const texts = values.map((v) => v.replace(/\r\n?/g, "\n"));
  const value = texts[0] ?? "";
  const mixed = shared(texts).mixed;
  // an input drops line breaks, so any clip's text that has one needs a text area. An open draft
  // keeps the element it is typed in, and a text area stays one while it has the keyboard
  const area = useRef(false);
  const lines = multiline || texts.some((v) => v.includes("\n"));
  if (draft === null && (lines || !isFocused(input.current))) area.current = lines;
  const adds = multiline ? t("inspector.field.addsLine") : undefined;
  const [watch, stale] = useStaleMark(edits, name);
  const guard = useDraftGuard(
    watch,
    () => setDraft(null),
    row,
    () => draft ?? "",
  );
  const drop = () => {
    guard.end();
    setDraft(null);
  };
  const write = (leaving: boolean) => {
    const w = typedWrite(draft, value, mixed, () => guard.mayWrite(() => value, leaving));
    if (w === "held") return;
    if (w === "write" && draft !== null) commitCalls(callsFor(draft));
    drop();
  };
  return (
    <div ref={row} className={`${rowClass(true, true)}${area.current ? " k-insp-row--lines" : ""}`}>
      <NameCell id={id} name={name} tip={description} also={adds} />
      {description && (
        <VisuallyHidden id={`${id}-about`} describes>
          {description}
        </VisuallyHidden>
      )}
      {adds && (
        <VisuallyHidden id={`${id}-adds`} describes>
          {adds}
        </VisuallyHidden>
      )}
      <TextField
        inputRef={input}
        label={name}
        labelledBy={id}
        describedBy={idList(description && `${id}-about`, adds && `${id}-adds`)}
        value={draft ?? (mixed ? "" : value)}
        mixed={mixed}
        multiline={area.current && (multiline || "kept")}
        disabled={disabled === true}
        onChange={(v) => {
          if (draft === null) guard.begin();
          setDraft(v);
        }}
        onEnter={() => write(false)}
        onBlur={() => {
          back.current = undefined;
          write(true);
        }}
        onEscape={() => {
          const to = back.current;
          if (draft === null)
            return to !== undefined && String(edits.ids) === to.clip ? to.go() : false;
          drop();
          return true;
        }}
      />
      <FindingSlot findings={findings} stale={stale} />
    </div>
  );
}

/** Before a starter font's name in the font list's values, to tell it from an asset's id. */
const STARTER = "starter:";

/** An asset value's list, by file name; two with the same one are told apart by their paths, in
    the accessible names and the chosen one's tooltip. An id the list doesn't hold is still shown,
    as it is. With `onStarter` it is a font list: each font in its own letters, and after the
    project's own the starter fonts it doesn't have yet, by the bytes of their files, and the one
    that is chosen while it is copied. */
function AssetSelect({
  name,
  labelledBy,
  value,
  mixed,
  disabled,
  assets,
  onChange,
  onStarter,
}: {
  name: Text<"label">;
  labelledBy: string;
  value: string;
  mixed: boolean;
  disabled?: boolean;
  assets: readonly RowAsset[];
  onChange: (value: string) => void;
  onStarter?: (font: string) => void;
}) {
  const fonts = onStarter !== undefined;
  const loaded = useStore((s) => (fonts ? s.project?.load.assets : undefined));
  const starters = useStarterFonts(fonts);
  const fileOf = (id: string) => loaded?.find((f) => f.id === id && f.kind === "font");
  const options: SelectOption<string>[] = assets.map((a) => ({
    value: a.id,
    label: userText(a.name),
    ...(a.path === undefined ? {} : { fullName: userText(a.path) }),
    ...(fonts ? { picture: <FontPic asset={fileOf(a.id)} /> } : {}),
  }));
  const has = new Set(assets.map((a) => fileOf(a.id)?.contentHash));
  const isChosen = (f: { id: string }) => value === `${STARTER}${f.id}`;
  const offered = starters.filter((f) => isChosen(f) || !has.has(f.contentHash));
  const chosen = options.find((o) => o.value === value);
  if (!mixed && value !== "" && !chosen && !offered.some(isChosen))
    options.unshift({ value, label: userText(value) });
  offered.forEach((f, i) => {
    options.push({
      value: `${STARTER}${f.id}`,
      label: userText(f.id),
      picture: <FontPic asset={f} />,
      separated: i === 0 && options.length > 0,
    });
  });
  const full = mixed ? undefined : chosen?.fullName;
  return (
    <Tooltip
      title={full ?? name}
      disabled={full === undefined}
      describe={full !== undefined}
      shrink
    >
      <Select
        label={name}
        labelledBy={labelledBy}
        // an unset one is no choice: without this the first option would look chosen
        value={value === "" ? undefined : value}
        mixed={mixed}
        disabled={disabled === true}
        options={options}
        pictures={fonts}
        onChange={(v) => {
          const starter = offered.find((f) => v === `${STARTER}${f.id}`);
          if (starter) onStarter?.(starter.id);
          else onChange(v);
        }}
      />
    </Tooltip>
  );
}

/** A choice row of the host's own (the audio clip's asset): one of `options` for every clip,
    the mixed mark when they differ. */
export function ChoiceRow({
  name,
  values,
  options,
  findings,
  onPick,
}: {
  name: Text<"label">;
  /** Each selected clip's value. */
  values: readonly string[];
  options: readonly RowAsset[];
  findings: readonly Problem[];
  onPick: (value: string) => void;
}) {
  const id = useId();
  const s = shared(values);
  return (
    <div className="k-insp-row k-insp-row--named">
      <NameCell id={id} name={name} />
      <AssetSelect
        name={name}
        labelledBy={id}
        value={values[0] ?? ""}
        mixed={s.mixed}
        assets={options}
        onChange={onPick}
      />
      <KeySlot />
      <FindingSlot findings={findings} />
    </div>
  );
}

/**
 * The clip's colour label (Task 37): None or a label of the project's list, by name, then a
 * swatch of the chosen hue (the picture; the list holds the words). Several clips with different
 * labels show the mixed mark and an empty swatch; a choice sets them all.
 */
export function ColorLabelRow({
  name,
  clips,
}: {
  name: Text<"label">;
  clips: readonly ClipMeta[];
}) {
  const id = useId();
  const s = labelState(clips);
  const none = "none";
  const options = [
    { value: none, label: t("clip.color.none") },
    ...CLIP_LABELS.map((l) => ({ value: l as string, label: labelName(l) })),
  ];
  return (
    <div className="k-insp-row k-insp-row--named">
      <NameCell id={id} name={name} />
      <span className="k-insp-color">
        <Select
          label={name}
          labelledBy={id}
          value={s.label ?? none}
          mixed={s.mixed}
          options={options}
          onChange={(v) => commitCalls(labelCalls(clips, v === none ? null : (v as ClipLabel)))}
        />
        <span
          className="k-insp-swatch"
          aria-hidden="true"
          style={
            s.label
              ? ({ "--k-insp-swatch": `var(--k-label-${s.label})` } as CSSProperties)
              : undefined
          }
        />
      </span>
      <KeySlot />
      <FindingSlot findings={[]} />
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
  setStarterFont: (font: string) => void,
  colorEdit: ColorEdit,
  ctx: RowContext,
  watch: DraftWatch,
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
    case "asset":
      return (
        <AssetSelect
          name={name}
          labelledBy={nameId}
          value={String(value ?? "")}
          mixed={mixed}
          disabled={disabled}
          assets={ctx.assets.filter((a) => def.assetKind === undefined || a.type === def.assetKind)}
          onChange={set}
          {...(def.assetKind === "font" ? { onStarter: setStarterFont } : {})}
        />
      );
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
          watch={watch}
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
  const kind = interpolationOf(def.kind);
  const read = whole.map((w) => valueAtFrame(w, ctx.frame, kind));
  // a value that can be keyframed is edited at the playhead (`editValue`); one that can't, but
  // holds keys anyway (a hand-edited file), stays read-only
  const keyable = def.animatable && member.length === 0;
  const locked = !def.animatable && read.some((r) => r.animated);
  const values = read.map((r) => {
    const v = at(r.value, member);
    return v === undefined ? def.default : v;
  });
  /** Each clip's own new value (in the clips' order), written into its whole value: a static
      value set, an animated one keyed at the playhead (`editValue`, one rule for every editor).
      `clips`: as they are by now, when the edit waited for something. */
  const callsEach = (
    each: readonly unknown[],
    clips = ctx.clips,
    frame = ctx.playhead(),
  ): OperationCall[] =>
    clips.flatMap(({ clip }, i) => {
      const own = () => valueAtFrame(at(clip, indexPath(clip, prop)), ctx.frame, kind).value;
      return editValue({
        clip,
        path: prop,
        value: member.length === 0 ? each[i] : withMember(own() ?? def.default, member, each[i]),
        frame,
      });
    });
  const calls = (v: unknown): OperationCall[] => callsEach(ctx.clips.map(() => v));
  const kindOf = controlOf(def);
  const merge = mergeKey(ids, [...prop, ...member]);
  // a colour edit sets the part changed on each clip; the other stays its own (review C1), and
  // each part is its own run of edits in the history (R9)
  const colorEdit: ColorEdit = useGestureEdit(
    (next: string, part: ColorPart, by?: number) =>
      callsEach(colors(values).map((own) => mergeColor(own, next, part, by))),
    (_next: string, part: ColorPart) => mergeKey(ids, [...prop, ...member], part),
  );
  const edits: Edited = { ids, path: [...prop, ...member] };
  const [colorWatch, colorStale] = useStaleMark(edits, name);
  const coming = useComingFonts(ids, edits.path);

  // an object's member or a list's item is never keyframed on its own: its rows, indented
  // already, give the keyframe column's room to their names
  const bare = member.length > 0;
  const keys = bare ? null : keyable ? (
    <KeyCell ctx={ctx} path={prop} interp={kind} name={name} />
  ) : (
    <KeySlot />
  );
  const focus = () => ctx.focus(prop);
  const lit = !bare && ctx.lit(prop);

  if (kindOf === "list")
    return (
      <div className="k-insp-group" data-depth={depth} style={depthStyle(depth)}>
        <Fieldset stacked legend={name as unknown as Text<"title">}>
          <ListItems
            def={def}
            prop={prop}
            member={member}
            ctx={ctx}
            depth={depth}
            lists={values}
            // each clip's own list changes (a clip without that item keeps its list)
            change={(c) => commitCalls(callsEach(values.map((v) => listEdit(v, c))))}
          />
        </Fieldset>
      </div>
    );

  if (kindOf === "object")
    return (
      <div className="k-insp-group" data-depth={depth} style={depthStyle(depth)}>
        <Fieldset stacked legend={name as unknown as Text<"title">}>
          {Object.entries(def.shape ?? {}).map(([k, d]) => (
            <ValueRows
              key={k}
              def={d}
              prop={prop}
              member={[...member, k]}
              ctx={ctx}
              depth={depth + 1}
            />
          ))}
        </Fieldset>
      </div>
    );

  if (kindOf === "number") {
    const { unit, factor } = shownUnit(def.words.unit);
    const step = (def.step ?? 1) * factor;
    const shown = values.map((v) => (typeof v === "number" ? v * factor : 0));
    return (
      <NumberRow
        name={name}
        unit={unit === undefined ? undefined : UNIT_TEXT[unit]()}
        values={shown}
        disabled={locked}
        min={def.min === undefined ? undefined : def.min * factor}
        max={def.max === undefined ? undefined : def.max * factor}
        step={step}
        decimals={def.kind === "int" ? 0 : shownDecimals(shown, step)}
        keep={def.kind === "int" ? 0 : KEPT_PLACES}
        description={tip}
        merge={merge}
        findings={findings}
        keys={keys}
        bare={bare}
        lit={lit}
        onFocus={focus}
        callsFor={(next) =>
          callsEach(next.map((n) => (def.kind === "int" ? Math.round(n / factor) : n / factor)))
        }
        edits={edits}
      />
    );
  }

  if (kindOf === "string")
    return (
      <TextRow
        name={name}
        values={values.map((v) => String(v ?? ""))}
        multiline={def.multiline === true}
        description={tip}
        disabled={locked}
        findings={findings}
        callsFor={calls}
        edits={edits}
      />
    );

  const set = (v: unknown) => {
    valueChosen(ids, edits.path);
    commitCalls(calls(v));
  };
  const setStarterFont = (font: string) => {
    const frame = ctx.playhead();
    void chooseStarterFont(font, {
      ...edits,
      valueOf: ({ clip }) =>
        at(valueAtFrame(at(clip, indexPath(clip, prop)), frame, kind).value, member),
      callsFor: (asset, clips) =>
        callsEach(
          clips.map(() => asset),
          clips,
          frame,
        ),
    });
  };
  const body = control(
    def,
    name,
    nameId,
    values.map((v, i) => (coming[i] === undefined ? v : `${STARTER}${coming[i]}`)),
    locked,
    set,
    setStarterFont,
    colorEdit,
    ctx,
    colorWatch,
  );
  // a colour field has its own name column
  return kindOf === "color" ? (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears its own controls' focus (focusin), adds no interaction
    <div className={rowClass(false, bare)} data-lit={lit || undefined} onFocus={focus}>
      {body}
      {keys}
      <FindingSlot findings={findings} stale={colorStale} />
    </div>
  ) : (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears its own controls' focus (focusin), adds no interaction
    <div
      className={rowClass(true, bare, kindOf === "toggle")}
      data-lit={lit || undefined}
      onFocus={focus}
    >
      <NameCell id={nameId} name={name} {...(tip ? { tip } : {})} />
      {body}
      {keys}
      <FindingSlot findings={findings} />
    </div>
  );
}

/** Where a menu opened from a button goes: under it, its right edge at the button's. */
export const under = (el: Element): MenuAt => {
  const r = el.getBoundingClientRect();
  return { x: r.right, y: r.bottom };
};
export type MenuAt = { x: number; y: number };

/**
 * A list's items (review I3): each item's rows with a ⋯ menu (Move Up, Move Down, Remove), then
 * Add Item, which appends the item's default. Several clips show the first clip's items; an edit
 * changes each clip's own list (`listEdit`), one batch.
 */
function ListItems({
  def,
  prop,
  member,
  ctx,
  depth,
  lists,
  change,
}: {
  def: ApiPropDef;
  prop: FieldPath;
  member: readonly string[];
  ctx: RowContext;
  depth: number;
  /** Each clip's list. */
  lists: readonly unknown[];
  change: (c: ListChange) => void;
}) {
  const [menu, setMenu] = useMenuFor<{ at: MenuAt; i: number }>(clipsOwner(ctx.clips));
  const item = def.item;
  if (!item) return null;
  const first = Array.isArray(lists[0]) ? lists[0] : [];
  // an object's or a list's item is a group of its own already; a single value gets one
  const kind = controlOf(item);
  const grouped = kind === "object" || kind === "list";
  const listName = def.words.title as Text<"label">;
  const more = (i: number) => t("inspector.item.more", { list: listName, index: i + 1 });
  return (
    <>
      {first.map((_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an item is its place in the list
        <div key={i} className="k-insp-item">
          {/* every item is a group under its number: the ⋯ sits on that line, at its end, and
              the item's rows keep the panel's columns (review R7); it comes first, so the Tab
              order is the order on screen (m2) */}
          <span className="k-insp-itemmore">
            <IconButton
              icon={<MoreIcon />}
              size="sm"
              label={more(i)}
              aria-haspopup="menu"
              aria-expanded={menu?.i === i}
              onClick={(e) => setMenu({ at: under(e.currentTarget), i })}
            />
          </span>
          {grouped ? (
            <ValueRows
              def={{ ...item, words: { title: String(i + 1) } } as ApiPropDef}
              prop={prop}
              member={[...member, String(i)]}
              ctx={ctx}
              depth={depth + 1}
            />
          ) : (
            <div className="k-insp-group" data-depth={depth + 1} style={depthStyle(depth + 1)}>
              <Fieldset stacked legend={String(i + 1) as Text<"title">}>
                <ValueRows
                  def={item}
                  prop={prop}
                  member={[...member, String(i)]}
                  ctx={ctx}
                  depth={depth + 1}
                />
              </Fieldset>
            </div>
          )}
        </div>
      ))}
      <div className="k-insp-itemadd">
        <Button
          size="sm"
          variant="ghost"
          icon={<PlusIcon />}
          onClick={() => change({ add: itemDefault(item) })}
        >
          {t("inspector.item.add")}
        </Button>
      </div>
      {menu && (
        <Menu
          at={menu.at}
          align="end"
          label={more(menu.i)}
          onClose={() => setMenu(null)}
          items={[
            {
              label: t("inspector.item.moveUp"),
              disabled: menu.i === 0,
              onSelect: () => change({ move: menu.i, by: -1 }),
            },
            {
              label: t("inspector.item.moveDown"),
              disabled: menu.i === first.length - 1,
              onSelect: () => change({ move: menu.i, by: 1 }),
            },
            { label: t("inspector.item.remove"), onSelect: () => change({ remove: menu.i }) },
          ]}
        />
      )}
    </>
  );
}
