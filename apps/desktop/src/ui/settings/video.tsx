/**
 * The Project tab's Video section (#107): project.json's `settings` (size, frame rate, duration,
 * background), which are not registry settings: they have no default to reset to, never travel
 * in an export, and live in project.json, not prefs. Size and Frame Rate are edited here; each
 * change is an `updateSettings` operation through the shared history (`ui/history.ts`), so it
 * is one entry that Ctrl+Z takes back: a typed value, a quick run of arrow steps (merged), or a
 * whole scrub (a gesture, written once at its end; cancelled, nothing). Length (#273) is a choice,
 * "Match Length to Final Clip" or "Set a Length", with a time box beside it that is greyed and
 * shows the length while it matches the final clip; each change is one entry. Background is shown
 * read-only for now (it will take the kit's ColorField).
 *
 * The fields are the kit's InlineNumber in its compact form (the field picked in Window 1: a
 * quiet box, click to type, drag to scrub), named by their row: the row's label is the name a
 * reader sees, so each box keeps its name only as its accessible name. Every box holds its room
 * for its widest value, so nothing moves while a value changes.
 */
import { FIT_TO_CLIPS } from "@kinetic/engine";
import { FPS_RANGE, type OperationCall } from "@kinetic/project";
import { useId, useRef } from "react";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { evenSize, SIZE_MAX, SIZE_MIN } from "../../shared/templates/sizes.js";
import { formatTime, parseTime, type TimeFormat } from "../../shared/time-format.js";
import {
  applyBatch,
  beginGesture,
  cancelGesture,
  canRedoEntry,
  commitGesture,
  historyClock,
  previewGesture,
  redoEntry,
  undoEntry,
} from "../history.js";
import { type CommitVia, InlineNumber } from "../look/kit/InlineNumber.js";
import { parseNumber } from "../look/kit/NumberField.js";
import { Select } from "../look/kit/Select.js";
import type { Text } from "../look/kit/text.js";
import { useStore } from "../store.js";
import { FactRow } from "./SettingRow.js";
import { matchesWords, parseQuery, textsOf } from "./search.js";
import { useTimeFormat } from "./time-format.js";
import { recordAction, registerUndoFact, type SettingSnap } from "./undo.js";
import { inSettings } from "./window-key.js";

/** A video setting edited in the Video section (`durationFrames`: a set length, #273). */
export type VideoValue = "width" | "height" | "fps" | "durationFrames";

/** The longest length the box takes, in seconds (an hour): the box keeps room for it. */
const LENGTH_MAX_SECONDS = 60 * 60;
/** That at the fastest frame rate: the bound a stored length is clamped to. */
const LENGTH_MAX = LENGTH_MAX_SECONDS * FPS_RANGE.max;

const BOUNDS: Record<VideoValue, { min: number; max: number }> = {
  width: { min: SIZE_MIN, max: SIZE_MAX },
  height: { min: SIZE_MIN, max: SIZE_MAX },
  fps: FPS_RANGE,
  durationFrames: { min: 1, max: LENGTH_MAX },
};

/**
 * What `n` is written as: a size as a new project's Custom size is (whole, even, in
 * SIZE_MIN–SIZE_MAX: H.264 needs even sizes), a frame rate whole, in the range `updateSettings`
 * takes.
 */
export function videoValueOf(name: VideoValue, n: number): number {
  if (name === "width" || name === "height") return evenSize(n);
  const { min, max } = BOUNDS[name];
  return Math.min(max, Math.max(min, Math.round(n)));
}

type Project = ReturnType<typeof useStore.getState>["project"];

/** The setting's value in the shown document, or undefined (no project, not a number). */
function valueIn(project: Project, name: VideoValue): number | undefined {
  const settings = (project?.load.project as { settings?: Record<string, unknown> } | undefined)
    ?.settings;
  const v = settings?.[name];
  return typeof v === "number" ? v : undefined;
}

/** A video setting's id in Settings' undo (it is no registry setting). */
export const videoUndoId = (name: VideoValue): string => `video.${name}`;

// Settings' undo reads them from the shown document (review I1)
const UNDO_NAMES: Record<VideoValue, () => string> = {
  width: () => t("settings.video.width"),
  height: () => t("settings.video.height"),
  fps: () => t("settings.video.fps.title"),
  durationFrames: () => t("settings.video.length.title"),
};
for (const name of Object.keys(UNDO_NAMES) as VideoValue[])
  registerUndoFact(videoUndoId(name), {
    read: () => {
      const settings = (
        useStore.getState().project?.load.project as
          | { settings?: Record<string, unknown> }
          | undefined
      )?.settings;
      return settings && name in settings ? { value: settings[name] } : undefined;
    },
    name: UNDO_NAMES[name],
    path: ["settings", name],
  });

/**
 * Runs a Video edit (`run`, given what tells the history's entry) as one entry of Settings' undo
 * too: Ctrl+Z in Settings' window takes it back with the history's undo of that entry, while the
 * value is still the one the edit left (review I1), and Ctrl+Shift+Z makes it again with the
 * history's redo of it while that is the history's next Redo. What each did is the entry's answer
 * (re-review I5: a declined or refused undo keeps it). A quick run of arrow steps the history
 * joined is one entry here as well. `from`: what it held before, for an edit that already shows its
 * value as it starts (a scrub). Resolves with `run`'s answer.
 */
function recordedEdit(
  name: VideoValue,
  run: (entry: (id: number) => void) => Promise<boolean>,
  from?: { snap: SettingSnap },
): Promise<boolean> {
  let linked: number | undefined;
  let since: number | undefined;
  const id = videoUndoId(name);
  return recordAction(
    [id],
    () =>
      run((entry) => {
        linked = entry;
        // the clock as the history records it: who changed it after is read from here (I7)
        since = historyClock();
      }),
    {
      ok: (ok) => ok && linked !== undefined,
      link: () => linked,
      since: () => since,
      undo: () => (linked === undefined ? Promise.resolve("gone") : undoEntry(linked)),
      redo: () => (linked === undefined ? Promise.resolve("gone") : redoEntry(linked)),
      canRedo: () => linked !== undefined && canRedoEntry(linked),
      ...(from ? { before: new Map([[id, from.snap]]) } : {}),
    },
  );
}

const callOf = (name: VideoValue, v: number): OperationCall => ({
  type: "updateSettings",
  payload: { [name]: v },
});

/** How the length is chosen: "fit" matches the final clip, "set" is a set length (#273). */
export type LengthMode = "fit" | "set";

/** The shown document's length mode, or undefined without a project. */
export function lengthModeIn(project: Project): LengthMode | undefined {
  const settings = (project?.load.project as { settings?: Record<string, unknown> } | undefined)
    ?.settings;
  if (!settings) return undefined;
  return settings.durationFrames === FIT_TO_CLIPS ? "fit" : "set";
}

/**
 * Chooses how the length is set: one `updateSettings` through the history, by you. "set" starts
 * from the length the project has now (at least 1 frame), so choosing it changes nothing on
 * screen. The mode it already has writes nothing.
 */
export function setLengthMode(mode: LengthMode): Promise<boolean> {
  const project = useStore.getState().project;
  if (!project || lengthModeIn(project) === mode) return Promise.resolve(true);
  const value = mode === "fit" ? FIT_TO_CLIPS : Math.max(1, project.length);
  return recordedEdit("durationFrames", (entry) =>
    applyBatch([{ type: "updateSettings", payload: { durationFrames: value } }], {
      by: "you",
      entry,
    }),
  );
}

/**
 * Sets one video setting from a typed value or a key step: one `updateSettings` through the
 * history, by you. Steps (`via: "step"`) on the same setting within the history's merge window
 * join one entry; a typed value is always its own. The value it already has writes nothing.
 * Resolves false when main refused it (the history says why and shows the value from before).
 */
export function setVideoValue(
  name: VideoValue,
  n: number,
  via: Exclude<CommitVia, "scrub"> = "typed",
): Promise<boolean> {
  const v = videoValueOf(name, n);
  if (valueIn(useStore.getState().project, name) === v) return Promise.resolve(true);
  return recordedEdit(name, (entry) =>
    applyBatch(
      [callOf(name, v)],
      via === "step" ? { by: "you", merge: `settings.video.${name}`, entry } : { by: "you", entry },
    ),
  );
}

/** A scrub of one video setting: each move shown at once, written once when it ends. */
export interface VideoScrub {
  move(n: number): void;
  /** Kept: one write and one entry (none when it ends where it started). Not kept: nothing is
      written and the value from before shows again. */
  end(kept: boolean): Promise<boolean>;
}

/** Starts a scrub of `name` (a gesture of the history: its moves show without writing). */
export function startVideoScrub(name: VideoValue): VideoScrub {
  const id = beginGesture();
  const from = valueIn(useStore.getState().project, name);
  let last = from;
  return {
    move(n) {
      last = videoValueOf(name, n);
      previewGesture(id, last === from ? [] : [callOf(name, last)]);
    },
    end(kept) {
      if (kept && last !== from) {
        // the moves already show, so Settings' undo is told the start value itself; recorded as
        // the commit starts, so a Ctrl+Z pressed while it lands waits for it (re-review minor 6)
        return recordedEdit(name, (entry) => commitGesture(id, { by: "you", entry }), {
          snap: from === undefined ? undefined : { value: from },
        });
      }
      cancelGesture(id);
      return Promise.resolve(kept);
    },
  };
}

/** One of the project's video facts: its label key, its label, its value in words (what search
    finds) and, for Size and Frame Rate, what edits it. */
export interface VideoFact {
  id: string;
  titleKey: string;
  label: UiText<"label">;
  value: string;
  /** A colour swatch before the value (the background). */
  swatch?: string;
  edit?: "size" | "fps" | "length";
}

/** The project's video facts; none without a project. */
export function videoFacts(project: Project, format: TimeFormat): VideoFact[] {
  const settings = (project?.load.project as { settings?: Record<string, unknown> } | undefined)
    ?.settings;
  if (!project || !settings) return [];
  const num = (k: string) => (typeof settings[k] === "number" ? (settings[k] as number) : 0);
  const background = typeof settings.background === "string" ? settings.background : "";
  return [
    {
      id: "size",
      titleKey: "settings.video.size.title",
      label: t("settings.video.size.title"),
      value: t("settings.video.size.value", {
        // sizes read as 1920 × 1080, never with a thousands separator
        width: String(num("width")),
        height: String(num("height")),
      }),
      edit: "size",
    },
    {
      id: "fps",
      titleKey: "settings.video.fps.title",
      label: t("settings.video.fps.title"),
      value: t("settings.video.fps.value", { fps: project.fps }),
      edit: "fps",
    },
    {
      id: "length",
      titleKey: "settings.video.length.title",
      label: t("settings.video.length.title"),
      // what search finds: the length in words (in frames as the time format, the time would
      // only repeat the count), and the chosen way
      value: `${
        format === "frames"
          ? t("settings.video.duration.alone", { frames: project.length })
          : t("settings.video.duration.value", {
              frames: project.length,
              time: formatTime(project.length, project.fps, format),
            })
      } ${
        settings.durationFrames === FIT_TO_CLIPS
          ? t("settings.video.length.fit")
          : t("settings.video.length.set")
      }`,
      edit: "length",
    },
    {
      id: "background",
      titleKey: "settings.video.background.title",
      label: t("settings.video.background.title"),
      value: userText(background),
      swatch: background,
    },
  ];
}

/** A video fact is found by its label (shown and English) and its value in words; no filter
    finds it (none is a registry setting: never "changed", never applied after a restart, never
    an extension's). */
export function factMatches(query: string, fact: VideoFact): boolean {
  const q = parseQuery(query);
  if (q.changed || q.restart || q.owners.length > 0) return false;
  return matchesWords(q.words, [fact.label, ...textsOf(fact.titleKey), fact.value]);
}

/** What a video setting's box (the kit's InlineNumber) calls, wired to the history. */
export interface VideoFieldHandlers {
  onGestureStart(): void;
  onCommit(n: number, via: CommitVia): Promise<boolean> | undefined;
  onGestureEnd(kept: boolean): Promise<boolean> | undefined;
}

/**
 * The box's three handlers, in the kit's order: a scrub is `onGestureStart`, one `onCommit` per
 * move, then `onGestureEnd` (a cancel commits the start value again first, then ends false); its
 * moves are shown and written once at its end. A commit outside a scrub is a typed value or a
 * key step (`setVideoValue`).
 */
export function videoFieldHandlers(name: VideoValue): VideoFieldHandlers {
  let scrub: VideoScrub | null = null;
  return {
    onGestureStart() {
      scrub = startVideoScrub(name);
    },
    onCommit(n, via) {
      if (scrub) {
        scrub.move(n);
        return undefined;
      }
      return setVideoValue(name, n, via === "step" ? "step" : "typed");
    },
    onGestureEnd(kept) {
      const s = scrub;
      scrub = null;
      return s?.end(kept);
    },
  };
}

/** One video setting's box: the value in the shown document, edited through the history. */
function VideoNumber({
  name,
  label,
  unit,
  error,
}: {
  name: VideoValue;
  label: Text<"label">;
  unit?: Text<"label">;
  error: Text<"errorWhat">;
}) {
  const value = useStore((s) => valueIn(s.project, name)) ?? 0;
  const handlers = useRef<VideoFieldHandlers | null>(null);
  handlers.current ??= videoFieldHandlers(name);
  const on = handlers.current;
  const { min, max } = BOUNDS[name];
  return (
    <InlineNumber
      name={label}
      compact
      unit={unit}
      value={value}
      min={min}
      max={max}
      // a size steps by 2, so it stays even
      step={name === "fps" ? 1 : 2}
      scrub
      parse={(text) => {
        const n = parseNumber(text);
        return n === undefined ? undefined : videoValueOf(name, n);
      }}
      error={{ what: error, fix: t("settings.video.error.fix", { min, max }) }}
      // an action of Settings' window: its refusal is said there (owner G2, review I2)
      onGestureStart={() => inSettings(on.onGestureStart)}
      onCommit={(n, via) => void inSettings(() => on.onCommit(n, via))}
      onGestureEnd={(kept) => void inSettings(() => on.onGestureEnd(kept))}
    />
  );
}

/** A length typed in the box: in the time format, where a bare number is what the box shows
    (seconds, or frames when the time format is frames); undefined when it is not a time. */
export function parseLength(text: string, fps: number, format: TimeFormat): number | undefined {
  const bare = text.trim();
  if (format !== "frames" && /^\d+(\.\d+)?$/.test(bare)) return Math.round(Number(bare) * fps);
  return parseTime(text, fps, LENGTH_MAX);
}

/**
 * The Length row (#273): the two ways as one choice (a select as wide as its longest choice, at
 * most the value column, so a change moves nothing), and under it the time box, both in the value
 * column: two rows at every width and Interface Size (the owner, 2026-12-06). While the length
 * matches the final clip the box is grayed and shows that length; a set length is edited in it (typed,
 * stepped by a frame, or scrubbed). The box keeps its place either way, so nothing moves.
 */
function LengthControl({ label, labelId }: { label: Text<"label">; labelId: string }) {
  const project = useStore((s) => s.project);
  const format = useTimeFormat();
  const handlers = useRef<VideoFieldHandlers | null>(null);
  handlers.current ??= videoFieldHandlers("durationFrames");
  const on = handlers.current;
  const mode = lengthModeIn(project) ?? "set";
  const fps = project?.fps ?? 30;
  const frames =
    mode === "fit" ? (project?.length ?? 0) : (valueIn(project, "durationFrames") ?? 1);
  // seconds unless the time format is frames (a box can't hold a timecode)
  const inFrames = format === "frames";
  const shown = (f: number) => (inFrames ? f : f / fps);
  const toFrames = (n: number) => (inFrames ? n : Math.round(n * fps));
  const min = BOUNDS.durationFrames.min;
  const max = LENGTH_MAX_SECONDS * fps;
  return (
    <div className="k-settings-length">
      <Select
        label={label}
        labelledBy={labelId}
        width="content"
        value={mode}
        options={[
          { value: "fit", label: t("settings.video.length.fit") },
          { value: "set", label: t("settings.video.length.set") },
        ]}
        onChange={(m) => void inSettings(() => setLengthMode(m))}
      />
      <InlineNumber
        name={label}
        compact
        unit={inFrames ? t("settings.video.unit.frames") : t("settings.video.unit.seconds")}
        value={shown(frames)}
        min={shown(min)}
        max={shown(max)}
        step={inFrames ? 1 : 1 / fps}
        decimals={inFrames ? 0 : 2}
        disabled={mode === "fit"}
        scrub
        parse={(text) => {
          const f = parseLength(text, fps, format);
          return f === undefined ? undefined : shown(f);
        }}
        error={{
          what: t("settings.video.length.error"),
          fix: t("settings.video.length.fix"),
        }}
        onGestureStart={() => inSettings(on.onGestureStart)}
        onCommit={(n, via) => void inSettings(() => on.onCommit(toFrames(n), via))}
        onGestureEnd={(kept) => void inSettings(() => on.onGestureEnd(kept))}
      />
    </div>
  );
}

/** The Length row: its label names the choice. */
function LengthRow({ label }: { label: Text<"label"> }) {
  const labelId = useId();
  return (
    <FactRow
      label={label}
      labelId={labelId}
      description={t("settings.video.length.description")}
      editable
    >
      <LengthControl label={label} labelId={labelId} />
    </FactRow>
  );
}

/** The Video section's rows: Size, Frame Rate and Length editable, Background read-only. */
export function VideoRows({ facts }: { facts: readonly VideoFact[] }) {
  return (
    <>
      {facts.map((f) =>
        f.edit === "size" ? (
          <FactRow key={f.id} label={f.label} editable>
            {/* no group of its own: the boxes' names (Width, Height) say what each is */}
            <div className="k-settings-size">
              <VideoNumber
                name="width"
                label={t("settings.video.width")}
                unit={t("settings.video.unit.px")}
                error={t("settings.video.size.error")}
              />
              <span className="k-settings-by" aria-hidden="true">
                ×
              </span>
              <VideoNumber
                name="height"
                label={t("settings.video.height")}
                unit={t("settings.video.unit.px")}
                error={t("settings.video.size.error")}
              />
            </div>
          </FactRow>
        ) : f.edit === "length" ? (
          <LengthRow key={f.id} label={f.label} />
        ) : f.edit === "fps" ? (
          <FactRow key={f.id} label={f.label} editable>
            <VideoNumber
              name="fps"
              label={f.label}
              unit={t("settings.video.unit.fps")}
              error={t("settings.video.fps.error")}
            />
          </FactRow>
        ) : (
          <FactRow key={f.id} label={f.label}>
            {f.swatch !== undefined && (
              <span className="k-settings-swatch" style={{ backgroundColor: f.swatch }} />
            )}
            {f.value}
          </FactRow>
        ),
      )}
    </>
  );
}
