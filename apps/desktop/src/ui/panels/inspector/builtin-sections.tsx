/**
 * Kinetic's own Inspector sections (plan Tasks 31, 32, 37): Clip (name, colour label, start,
 * duration, and its on/off switch in the header), Transform,
 * Modifiers, and the clip's content (its component's props, from `clipContentSections` through the same
 * `clipSectionsOf` the API gives extensions: ADR 0015, the Inspector never asks the component).
 * They are host code registered into the one section registry (`ui/inspector/sections.ts`), so
 * extensions' sections sit among them by `order` and fold the same way.
 *
 * - Clip shows for any selection; Transform for visual clips only; content when every selected
 *   clip is visual with one component (several components have no values in common); Modifiers
 *   (Task 32, `modifiers-section.tsx`) for one visual clip.
 * - Every edit is one batch through the history, as yours (`inspector-edit.ts`).
 */
import type { OperationCall } from "@kinetic/project";
import { useSyncExternalStore } from "react";
import { assetName, textOf } from "../../../shared/clip-name.js";
import type { ProjectSelection } from "../../../shared/selection.js";
import { t } from "../../../shared/strings/index.js";
import { clipMetaOf, enabledCalls, enabledState } from "../../editing/clip-meta.js";
import { editValue } from "../../editing/edit-value.js";
import type { ApiClipSections, KineticApi } from "../../extension-api/index.js";
import { registerInspectorSection, type SectionBadges } from "../../inspector/sections.js";
import { SectionSwitch } from "../../look/kit/SectionSwitch.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useTimeFormat } from "../../settings/time-format.js";
import { allProblems, useStore } from "../../store.js";
import { shownSections } from "./clip-values.js";
import {
  ChoiceRow,
  ColorLabelRow,
  NumberRow,
  type RowContext,
  TextRow,
  ValueRows,
} from "./fields.js";
import { commitCalls } from "./inspector-edit.js";
import {
  animatedCount,
  clipTime,
  durationCalls,
  fieldFindings,
  hasKeys,
  mergeKey,
  pathKey,
  type SectionField,
  type SelectedClip,
  selectedClips,
  shownDecimals,
  startCalls,
  TRANSFORM_FIELDS,
  transformValue,
  valueAtFrame,
} from "./inspector-model.js";
import { KeyCell } from "./key-cell.js";
import { indexPath } from "./modifiers-model.js";
import { ModifiersBody } from "./modifiers-section.js";
import { litBy } from "./row-context.js";

/** Section ids, also each one's fold memory. */
export const BUILTIN_SECTIONS = {
  clip: "inspector.clip",
  transform: "inspector.transform",
  content: "inspector.content",
  modifiers: "inspector.modifiers",
  audio: "inspector.audio",
} as const;

type Doc = Record<string, unknown> | null | undefined;
const docOf = (): Doc => useStore.getState().project?.load.project as Doc;

const clipsNow = (s: ProjectSelection) => selectedClips(docOf(), s.clips);
const allVisual = (c: readonly SelectedClip[]) => c.length > 0 && c.every((x) => x.visual);
const allAudio = (c: readonly SelectedClip[]) => c.length > 0 && c.every((x) => !x.visual);
const numberOr = (v: unknown, d: number) => (typeof v === "number" ? v : d);

/** The one component every selected clip draws, or undefined. */
function oneComponent(c: readonly SelectedClip[]): string | undefined {
  const names = new Set(c.map((x) => x.clip.component));
  const [only] = names;
  return allVisual(c) && names.size === 1 && typeof only === "string" ? only : undefined;
}

/** The content section's fields of the first selected clip (all share one component). */
function contentOf(c: readonly SelectedClip[]): ApiClipSections["content"] {
  const first = c[0];
  return first ? shownSections(first.clip, pageComponents()).content : [];
}

/** The modifier sections of one clip (its modifiers' values, by modifier id). */
const modifierSectionsOf = (c: SelectedClip): ApiClipSections["modifiers"] =>
  shownSections(c.clip, pageComponents()).modifiers;

const playhead = () => useStore.getState().playback.frame;

/** A row's value becomes the focused value, on the primary clip (the selection's last). */
function focusValue(path: readonly string[]): void {
  const s = getProjectSelection();
  const clip = s.clips.at(-1);
  if (clip !== undefined) setProjectSelection({ ...s, focusedValue: { clip, path: [...path] } });
}

/** What every row reads, from the store. */
function useRowContext(selection: ProjectSelection): RowContext {
  const doc = useStore((s) => s.project?.load.project) as Doc;
  const problems = useStore(allProblems);
  const clips = selectedClips(doc, selection.clips);
  // the playhead only for a value that moves with it: still clips don't redraw in playback (M9)
  const keyed = hasKeys(clips.map((c) => c.clip));
  const frame = useStore((s) => (keyed ? s.playback.frame : 0));
  const listed = (Array.isArray(doc?.assets) ? doc.assets : [])
    .filter((a) => typeof a?.id === "string")
    .map((a) => ({
      id: a.id as string,
      type: String(a.type ?? ""),
      name: assetName(a),
      at: a.path,
    }));
  const assets = listed.map(({ at, ...a }) => ({
    ...a,
    path: listed.some((b) => b.id !== a.id && b.name === a.name) ? textOf(at) : undefined,
  }));
  const length = useStore((s) => s.project?.length ?? 0);
  const lit = litBy(clips, selection.keyframes);
  return { clips, frame, length, problems, assets, playhead, focus: focusValue, lit };
}

/** The live selection: a section's own prop is the API's frozen copy, the store's is the same. */
const useSelection = () => useStore((s) => s.selection);

function ClipSection() {
  const ctx = useRowContext(useSelection());
  const format = useTimeFormat();
  const fps = useStore((s) => s.project?.fps ?? 30);
  const time = clipTime(format, fps);
  const timed = ctx.clips.map((c) => ({
    id: c.clip.id,
    from: numberOr(c.clip.from, 0),
    duration: numberOr(c.clip.duration, 1),
  }));
  const ids = timed.map((c) => c.id);
  const unit = time.unit === "s" ? t("inspector.unit.seconds") : undefined;
  const error = { what: t("inspector.time.what"), fix: time.fix() };
  const written = {
    ...(time.format ? { format: time.format } : {}),
    ...(time.chars ? { chars: time.chars } : {}),
  };
  const only = ctx.clips.length === 1 ? ctx.clips[0] : undefined;
  const meta = ctx.clips.map((c) => clipMetaOf(c.clip));
  return (
    <>
      {/* a name is one clip's own: several clips show none */}
      {only && (
        <TextRow
          name={t("inspector.clip.name")}
          values={[typeof only.clip.name === "string" ? only.clip.name : ""]}
          findings={fieldFindings(ctx.problems, ids, ["name"])}
          edits={{ ids, path: ["name"] }}
          callsFor={(name): OperationCall[] => [
            {
              type: "setClipMeta",
              payload: { clip: only.clip.id, name: name === "" ? null : name },
            },
          ]}
        />
      )}
      <ColorLabelRow name={t("inspector.clip.color")} clips={meta} />
      <NumberRow
        name={t("inspector.clip.start")}
        unit={unit}
        values={timed.map((c) => time.shown(c.from))}
        min={0}
        step={time.step}
        decimals={time.decimals}
        keep={time.decimals}
        {...written}
        parse={time.parse}
        error={error}
        merge={mergeKey(ids, ["from"])}
        findings={fieldFindings(ctx.problems, ids, ["from"])}
        edits={{ ids, path: ["from"] }}
        callsFor={(next) => startCalls(timed, next.map(time.frames))}
      />
      <NumberRow
        name={t("inspector.clip.duration")}
        unit={unit}
        values={timed.map((c) => time.shown(c.duration))}
        min={time.shown(1)}
        step={time.step}
        decimals={time.decimals}
        keep={time.decimals}
        {...written}
        parse={time.parse}
        error={error}
        merge={mergeKey(ids, ["duration"])}
        findings={fieldFindings(ctx.problems, ids, ["duration"])}
        edits={{ ids, path: ["duration"] }}
        callsFor={(next) =>
          durationCalls(
            timed,
            next.map((n) => Math.max(1, time.frames(n))),
          )
        }
      />
    </>
  );
}

/** The Clip section's header switch: the selected clips on or off (design §7), named by the
    section's title; mixed when some are off. */
function ClipOnOff({ selection }: { selection: ProjectSelection }) {
  const doc = useStore((s) => s.project?.load.project) as Doc;
  const meta = selectedClips(doc, selection.clips).map((c) => clipMetaOf(c.clip));
  if (meta.length === 0) return null;
  const s = enabledState(meta);
  return (
    <SectionSwitch
      title={t("inspector.section.clip")}
      tip={t("inspector.clip.onOff.tip")}
      checked={s.on}
      mixed={s.mixed}
      onChange={(on) => commitCalls(enabledCalls(meta, on))}
    />
  );
}

function TransformSection() {
  const ctx = useRowContext(useSelection());
  const settings = useStore((s) => (s.project?.load.project as Doc)?.settings) as Doc;
  const size = {
    width: numberOr(settings?.width, 1920),
    height: numberOr(settings?.height, 1080),
  };
  const ids = ctx.clips.map((c) => c.clip.id);
  return (
    <>
      {TRANSFORM_FIELDS.map((f) => {
        const read = ctx.clips.map((c) =>
          valueAtFrame(
            transformValue((c.clip.transform as Doc) ?? undefined, f.key, size),
            ctx.frame,
            "number",
          ),
        );
        const shown = read.map((r) => numberOr(r.value, 0) * f.factor);
        return (
          <NumberRow
            key={f.key}
            name={f.title()}
            unit={f.unit()}
            values={shown}
            min={f.min}
            max={f.max}
            step={f.step}
            decimals={shownDecimals(shown, f.step)}
            merge={mergeKey(ids, ["transform", f.key])}
            findings={fieldFindings(ctx.problems, ids, ["transform", f.key])}
            edits={{ ids, path: ["transform", f.key] }}
            keys={
              <KeyCell ctx={ctx} path={["transform", f.key]} interp="number" name={f.title()} />
            }
            lit={ctx.lit(["transform", f.key])}
            onFocus={() => ctx.focus(["transform", f.key])}
            callsFor={(next) => {
              const frame = ctx.playhead();
              return ctx.clips.flatMap((c, i) =>
                editValue({
                  clip: c.clip,
                  path: ["transform", f.key],
                  value: (next[i] ?? 0) / f.factor,
                  frame,
                }),
              );
            }}
          />
        );
      })}
    </>
  );
}

function ContentSection() {
  const ctx = useRowContext(useSelection());
  // the page's components table: a project component's fields once the worker described it
  useSyncExternalStore(subscribePageComponents, pageComponents);
  const [section] = contentOf(ctx.clips);
  if (!section) return null;
  return (
    <>
      {section.fields.map((f) => (
        <ValueRows key={pathKey(f.path)} def={f} prop={f.path} ctx={ctx} />
      ))}
    </>
  );
}

/** An audio clip's own values (review I3): its volume (a multiplier shown as a percentage, up to
    200%) and the audio asset it plays, each through `setAudioClip`. */
function AudioSection() {
  const ctx = useRowContext(useSelection());
  const ids = ctx.clips.map((c) => c.clip.id);
  const volumes = ctx.clips.map((c) => numberOr(c.clip.volume, 1) * 100);
  const sounds = ctx.clips.map((c) => String(c.clip.asset ?? ""));
  return (
    <>
      <NumberRow
        name={t("inspector.audio.volume")}
        unit={t("inspector.unit.percent")}
        values={volumes}
        min={0}
        max={200}
        step={1}
        decimals={shownDecimals(volumes, 1)}
        merge={mergeKey(ids, ["volume"])}
        findings={fieldFindings(ctx.problems, ids, ["volume"])}
        edits={{ ids, path: ["volume"] }}
        callsFor={(next) =>
          ids.map((clip, i) => ({
            type: "setAudioClip",
            payload: { clip, volume: (next[i] ?? 100) / 100 },
          }))
        }
      />
      <ChoiceRow
        name={t("inspector.audio.asset")}
        values={sounds}
        options={ctx.assets.filter((a) => a.type === "audio")}
        findings={fieldFindings(ctx.problems, ids, ["asset"])}
        onPick={(asset) =>
          commitCalls(ids.map((clip) => ({ type: "setAudioClip", payload: { clip, asset } })))
        }
      />
    </>
  );
}

function ModifiersSection() {
  const ctx = useRowContext(useSelection());
  const only = ctx.clips[0];
  if (!only) return null;
  return <ModifiersBody ctx={ctx} sections={modifierSectionsOf(only)} />;
}

/** A section's header badges: the findings at its values, and how many of them are animated. */
function badges(s: ProjectSelection, paths: (c: SelectedClip) => SectionField[]): SectionBadges {
  const c = clipsNow(s);
  const problems = allProblems(useStore.getState());
  const ids = c.map((x) => x.clip.id);
  const values = c.flatMap(paths);
  const places = new Map(values.map((v) => [pathKey(v.path), v.path]));
  const found = new Set([...places.values()].flatMap((p) => fieldFindings(problems, ids, p)));
  const animated = animatedCount(values);
  const all = [...found];
  const worst = all.some((p) => p.severity === "error")
    ? "error"
    : all.length > 0
      ? "warning"
      : undefined;
  return { findings: all.length, animated, ...(worst ? { worst } : {}) };
}

const memberOf = (root: unknown, k: string): unknown =>
  typeof root === "object" && root !== null ? (root as Record<string, unknown>)[k] : undefined;

/** Registers the five; returns the function that removes them. Each title is read when the
    section is drawn (`titleOf`), so it follows the language shown then (#277 M11). */
export function registerBuiltInInspectorSections(api: KineticApi): () => void {
  const offs = [
    registerInspectorSection({
      id: BUILTIN_SECTIONS.clip,
      owner: "inspector",
      title: t("inspector.section.clip"),
      order: 100,
      appliesTo: (s) => clipsNow(s).length > 0,
      component: ClipSection,
      api,
      host: {
        titleOf: () => t("inspector.section.clip"),
        badgesOf: (s) =>
          badges(s, () => ["name", "from", "duration"].map((k) => ({ path: [k], raw: null }))),
        Extra: ClipOnOff,
      },
    }),
    registerInspectorSection({
      id: BUILTIN_SECTIONS.transform,
      owner: "inspector",
      title: t("inspector.section.transform"),
      order: 200,
      appliesTo: (s) => allVisual(clipsNow(s)),
      component: TransformSection,
      api,
      host: {
        titleOf: () => t("inspector.section.transform"),
        badgesOf: (s) =>
          badges(s, (x) =>
            TRANSFORM_FIELDS.map((f) => ({
              path: ["transform", f.key],
              kind: "number" as const,
              raw: memberOf(x.clip.transform, f.key),
            })),
          ),
      },
    }),
    registerInspectorSection({
      id: BUILTIN_SECTIONS.content,
      owner: "inspector",
      title: t("inspector.section.clip"),
      order: 300,
      appliesTo: (s) => oneComponent(clipsNow(s)) !== undefined,
      component: ContentSection,
      api,
      host: {
        titleOf: (s) => contentOf(clipsNow(s))[0]?.words.title ?? "",
        badgesOf: (s) =>
          badges(s, (x) =>
            (contentOf([x])[0]?.fields ?? []).map((f) => ({
              path: [...f.path],
              kind: f.kind,
              raw: memberOf(x.clip.props, f.path[1] ?? ""),
            })),
          ),
      },
    }),
    registerInspectorSection({
      id: BUILTIN_SECTIONS.audio,
      owner: "inspector",
      title: t("inspector.section.audio"),
      // where a visual clip's content is: what the clip plays
      order: 300,
      appliesTo: (s) => allAudio(clipsNow(s)),
      component: AudioSection,
      api,
      host: {
        titleOf: () => t("inspector.section.audio"),
        badgesOf: (s) =>
          badges(s, () => ["volume", "asset"].map((k) => ({ path: [k], raw: null }))),
      },
    }),
    registerInspectorSection({
      id: BUILTIN_SECTIONS.modifiers,
      owner: "inspector",
      title: t("inspector.section.modifiers"),
      order: 400,
      // one clip: modifiers are each clip's own list
      appliesTo: (s) => {
        const c = clipsNow(s);
        return c.length === 1 && allVisual(c);
      },
      component: ModifiersSection,
      api,
      host: {
        titleOf: () => t("inspector.section.modifiers"),
        badgesOf: (s) =>
          badges(s, (x) =>
            modifierSectionsOf(x).flatMap((m) =>
              m.fields.map((f) => {
                // findings name a modifier by its place in the list
                const path = indexPath(x.clip, f.path);
                return { path, kind: f.kind, raw: path.reduce<unknown>(memberOf, x.clip) };
              }),
            ),
          ),
      },
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
