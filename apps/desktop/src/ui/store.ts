/**
 * The single app store every panel reads. Project data changes through `applyPayload` (what main
 * read) and `showDocument` (the history's optimistic view, `ui/history.ts`: a change shows at
 * once, before main has written it; a refusal shows the document before it again).
 */
import type { ClipError } from "@kinetic/engine";
import { type Problem, rescaleFrame } from "@kinetic/project";
import { create } from "zustand";
import type { ProjectPayload, SoundAnswer } from "../shared/bridge.js";
import { editorTiming } from "../shared/editor-timing.js";
import {
  crashProblems,
  disabledClips,
  type RenderState,
  withCrashes,
} from "../shared/render-recovery.js";
import { EMPTY_SELECTION, type ProjectSelection, pruneSelection } from "../shared/selection.js";
import { ownText } from "../shared/strings/index.js";
import type { LoadPayload } from "../worker/protocol.js";
import { type ChecksFilter, DEFAULT_CHECKS } from "./checks/filter.js";
import type { ToastAction, ToastTone } from "./look/kit/Toast.js";
import type { Text } from "./look/kit/text.js";
import { followSplits } from "./split-selection.js";
import { MAIN_WINDOW, onWindowClosed, runningInWindow, uiWindowOf } from "./window-scope.js";

export type Speed = 1 | 2 | 4 | -1 | -2 | -4;
/**
 * The Preview's safe-zone choice (project view state, design §8.1): the chosen entry ("reels", a
 * user set's id, or null for None), the viewer of a user entry that has several (null: its first),
 * and the crop marks. No phone: every entry draws the worst case over its phones. A choice that no
 * longer exists or doesn't fit the video becomes None (`panels/preview/safe-zones.ts`). The entry
 * is remembered per project (the setting `kinetic.preview.safeZones.lastSet`): a newly opened
 * project starts at None, and its remembered entry is chosen in the same update (its prefs come
 * with the open payload, so no frame shows None first).
 */
export interface SafeZonesView {
  set: string | null;
  viewer: string | null;
  crop: boolean;
}

export interface ProjectState {
  /** Files behind the last reload. A local document preview keeps its existing assets. */
  reloadedFiles?: ProjectPayload["changed"];
  sessionId?: number | undefined;
  waveSources?: ProjectPayload["waveSources"];
  dir: string;
  name: string;
  load: LoadPayload;
  fps: number;
  /** The project's length in frames, from the engine's `projectLength` (#273): 0 for a project
      whose length matches its final clip and that has no clips (nothing to play). */
  length: number;
}

export interface PlaybackState {
  frame: number;
  playing: boolean;
  speed: Speed;
  loop: boolean;
  /** where playback started, so Stop can return there */
  playStart: number | null;
  dropping: boolean;
  /** Set by a frame rate change: the frames as they were last set, the rate they counted at, and
      what they show as now (`followProject`). It holds until either moves. `onOut`: the frame
      was the play range's out point. */
  placed?: Places & { fps: number; onOut: boolean; shown: Places };
}
type Places = Pick<PlaybackState, "frame" | "playStart">;

export interface ToastItem {
  id: number;
  /** The app window it was raised in (the current one then): it shows there only, and goes
      when that window closes (ADR 0016). */
  in: string;
  text: Text<"toast">;
  tone?: ToastTone;
  actions?: ToastAction[];
  /** What event it says (a write problem's key, say), for code that asks whether it is up:
      never matched by its words, which a translation or a reword changes. */
  key?: string;
}

export interface StoreState {
  project: ProjectState | null;
  /** Problems main found (JSON syntax, bundling, asset files). */
  problems: Problem[];
  /** Problems the preview worker found loading the current project (schema, props, unknown
      components, fonts/images that don't decode). Every payload clears them but those of a file with
      the same bytes (`stillSo`). Show `allProblems(state)`, not either list alone. */
  workerProblems: Problem[];
  /** Sounds the Preview can't play (`ui/preview/sound/preview-sound.ts`), kept over a reload until
      it has looked again. */
  soundProblems: Problem[];
  /** The Sound panel's last reading stays while another one is measured, even across a re-dock. */
  sound: {
    run: number;
    status: "running" | "done" | "canceled";
    percent: number;
    answer: SoundAnswer;
  } | null;
  /** The open project's first full check pass is in: the preview worker answered its first load
      (or failed to), or it is never drawn (a newer Kinetic's). Until then an entry of the muted
      checks that nothing reports is not yet known to be idle. Reset by open and close only, so a
      reload keeps what is known. */
  checksSettled: boolean;
  clipErrors: ClipError[];
  playback: PlaybackState;
  /** The asset whose own sound plays, from the Assets panel; never while the Preview plays. */
  playingAsset: string | null;
  /** The Preview's view: the zoom ("fit", or 1 = one video pixel per device pixel) and the pan,
      as the video point at the centre of the picture's box (null: the video's centre). */
  view: { zoom: "fit" | number; center: { x: number; y: number } | null; safeZones: SafeZonesView };
  toasts: ToastItem[];
  /** Live Checks' filters (view state, `checks/filter.ts`): which rows it lists. */
  checksFilter: ChecksFilter;
  /** What is selected (`ui/selection.ts` reads and sets it): never an id the shown document
      lacks. Every document change drops the ids it removed; open and close empty it. */
  selection: ProjectSelection;
  /** How many answers main gave about the open project's files: a component's code or an asset can
      be another one while project.json stays the same, or not build any more. */
  reads: number;
  /** How many projects this window has opened (a payload with reason "open"; a reload doesn't
      count): a view keyed on it starts afresh with each, as the Timeline's zoom and extent do. */
  opens: number;
  applyPayload(p: ProjectPayload): void;
  setRenderState(previewId: number, state: RenderState | undefined): void;
  /** Shows `doc` as the open project's project.json (the history's view of it); nothing when no
      project is open or it is already shown. fps and duration follow its settings. */
  showDocument(doc: unknown): void;
  /** The worker's problems for `load`; dropped if `load` is no longer the current project's. */
  setWorkerProblems(load: LoadPayload, problems: Problem[]): void;
  setSoundProblems(problems: Problem[]): void;
  /** The worker couldn't load `load`: its check pass is over all the same (`checksSettled`). */
  settleChecks(load: LoadPayload): void;
  /** Back to no project open (the user closed it). */
  closeProject(): void;
  setFrame(n: number): void;
  play(): void;
  pause(): void;
  /** Plays an asset's own sound once and pauses the Preview; null stops it. */
  playAsset(id: string | null): void;
  togglePlay(): void;
  shuttle(dir: -1 | 0 | 1): void;
  setLoop(b: boolean): void;
  /** Fit also drops the pan, so the next zoom starts from the centre. */
  setZoom(z: "fit" | number): void;
  setCenter(c: { x: number; y: number } | null): void;
  setSafeZones(patch: Partial<SafeZonesView>): void;
  setChecksFilter(patch: Partial<ChecksFilter>): void;
  setClipErrors(e: ClipError[]): void;
  setDropping(b: boolean): void;
  toast(text: Text<"toast">, tone?: ToastTone, actions?: ToastAction[], key?: string): void;
  dismissToast(id: number): void;
  stopAndReturn(): void;
}

/** Read when raised: the language loads after this module. */
const gone = (): Problem => ({
  severity: "error",
  code: "project-folder-gone",
  message: ownText("project.problem.gone"),
  path: [],
});

/** The speed a shuttle key gives playback at `now` (0: paused): faster each time, up to 4×, or
    1× the other way. */
export const shuttleSpeed = (now: Speed | 0, dir: 1 | -1): Speed =>
  now * dir > 0 ? ((Math.min(4, Math.abs(now) * 2) * dir) as Speed) : dir;

/** A play range (Task 38): the first and last frame playback keeps to. */
export interface PlayBounds {
  in: number;
  out: number;
}

/**
 * Where playback starts (Task 38, I2): the one rule for Play, the shuttle keys and Loop. From
 * outside the range it starts at the end it heads away from (forward: the in point; backward: the
 * out point); not looping, from the end it heads to it starts again from the other. Inside, it
 * starts where it is. With no range the project's first and last frames stand for it.
 */
export function playStartFrame(
  frame: number,
  dir: 1 | -1,
  loop: boolean,
  range: PlayBounds | null,
  last: number,
): number {
  const lo = range ? Math.min(Math.max(0, range.in), last) : 0;
  const hi = range ? Math.min(Math.max(lo, range.out), last) : last;
  if (frame < lo || frame > hi) return dir > 0 ? lo : hi;
  if (!loop && dir > 0 && frame >= hi) return lo;
  if (!loop && dir < 0 && frame <= lo) return hi;
  return frame;
}

type PlayRangeSource = (project?: { fps: number; length: number }) => PlayBounds | null;
/** The play range playback keeps to: none until the play range's commands give theirs. */
let playRange: PlayRangeSource = () => null;
/** Gives the store the play range to start playback in (`playStartFrame`), or as it would be on
    `project`; returns a function that takes it back. */
export function setPlayRangeSource(source: PlayRangeSource): () => void {
  playRange = source;
  return () => {
    if (playRange === source) playRange = () => null;
  };
}

/** Where playback starting now in direction `dir` starts (`playStartFrame`). */
function startFrameOf(s: StoreState, dir: 1 | -1): number {
  const last = Math.max(0, (s.project?.length ?? 1) - 1);
  return playStartFrame(s.playback.frame, dir, s.playback.loop, playRange(), last);
}

export function clampFrame(n: number, duration: number): number {
  return Math.max(0, Math.min(Math.max(0, duration - 1), Math.round(n)));
}

const INITIAL_PLAYBACK: PlaybackState = {
  frame: 0,
  playing: false,
  speed: 1,
  loop: false,
  playStart: null,
  dropping: false,
};

let nextToastId = 1;

/** A frame changes many times per second. Recheck the document only when the load changes. */
const holds = new WeakMap<LoadPayload, ReturnType<typeof disabledClips>>();
function heldClips(load: LoadPayload) {
  let clips = holds.get(load);
  if (!clips) {
    clips = disabledClips(load.project, load.recovery);
    holds.set(load, clips);
  }
  return clips;
}

const problemKey = (p: Problem) => JSON.stringify([p.severity, p.code, p.message, p.path]);
let merged:
  | { problems: Problem[]; worker: Problem[]; sound: Problem[]; all: Problem[] }
  | undefined;

/**
 * Every problem of the open project: main's, the worker's, then the sounds', each listed once. Returns the
 * same array while no list changes, so it is safe as a store selector.
 */
export function allProblems(
  s: Pick<StoreState, "problems" | "workerProblems" | "soundProblems">,
): Problem[] {
  if (
    merged?.problems === s.problems &&
    merged.worker === s.workerProblems &&
    merged.sound === s.soundProblems
  )
    return merged.all;
  let all = s.problems;
  if (s.workerProblems.length + s.soundProblems.length > 0) {
    const seen = new Set(s.problems.map(problemKey));
    const extra = [...s.workerProblems, ...s.soundProblems].filter((p) => {
      const k = problemKey(p);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (extra.length > 0) all = [...s.problems, ...extra];
  }
  merged = { problems: s.problems, worker: s.workerProblems, sound: s.soundProblems, all };
  return all;
}

/** What the worker found of the files that are the same in `load`: true until it answers again, so
    their badges don't blink at each edit. */
function stillSo({ project, workerProblems }: StoreState, load: LoadPayload): Problem[] {
  const files = ({ assets }: LoadPayload) =>
    new Map(assets.map((a) => [a.id, `${a.kind} ${a.contentHash}`]));
  if (!project || !workerProblems.some((p) => p.asset !== undefined)) return [];
  const [was, now] = [files(project.load), files(load)];
  return workerProblems.filter(
    ({ asset }) => asset !== undefined && was.has(asset) && was.get(asset) === now.get(asset),
  );
}

/** Whether there is anything to play: an open project longer than 0 frames (#273). The Play
    button, Space and the Play commands all ask this. */
export const canPlay = (s: Pick<StoreState, "project">): boolean =>
  (s.project?.length ?? 0) > 0 && s.project?.load?.recovery?.unknown !== 2;

/** `pb` at the frame rate `to`, at the same time. Counted from the frames last set, so a scrub
    of the rate, its Esc and an Undo never add up roundings. On the out point it stays on it: the
    range's last frame stays its last. */
function atRate(pb: PlaybackState, length: number, from: number, to: number): PlaybackState {
  if (from === to) return pb;
  const { frame, playStart, placed: was } = pb;
  const onOut = playRange()?.out === frame;
  const placed =
    was && was.shown.frame === frame && was.shown.playStart === playStart
      ? was
      : { frame, playStart, fps: from, onOut };
  const at = (f: number) => clampFrame(rescaleFrame(f, placed.fps, to), length);
  const range = placed.onOut && onOut ? playRange({ fps: to, length }) : null;
  const shown = {
    frame: range?.out ?? at(placed.frame),
    playStart: placed.playStart === null ? null : at(placed.playStart),
  };
  return { ...pb, ...shown, placed: { ...placed, shown } };
}

/** The playback once the project is `length` frames long at the frame rate `to` (`from` before):
    its frames keep their time (`atRate`) and stay inside it, and it is paused when there is
    nothing to play (#273: a length of 0 never keeps playing, looping or not). */
function followProject(pb: PlaybackState, length: number, from: number, to: number): PlaybackState {
  const now = atRate(pb, length, from, to);
  return {
    ...now,
    frame: clampFrame(now.frame, length),
    ...(length === 0 ? { playing: false, speed: 1 } : {}),
  };
}

export const useStore = create<StoreState>()((set, get) => ({
  project: null,
  problems: [],
  workerProblems: [],
  soundProblems: [],
  sound: null,
  checksSettled: false,
  clipErrors: [],
  playback: INITIAL_PLAYBACK,
  playingAsset: null,
  view: { zoom: "fit", center: null, safeZones: { set: null, viewer: null, crop: true } },
  toasts: [],
  checksFilter: DEFAULT_CHECKS,
  selection: EMPTY_SELECTION,
  opens: 0,
  reads: 0,

  applyPayload(p) {
    set((s) => ({ reads: s.reads + 1 }));
    const load = p.load;
    const settings = load ? editorTiming(load) : null;
    if (load && settings) {
      const { fps, length } = settings;
      set((s) => ({
        project: {
          dir: p.dir,
          name: p.name,
          load,
          fps,
          length,
          sessionId: p.sessionId,
          ...(p.reason === "reload" ? { reloadedFiles: p.changed } : {}),
          waveSources: p.waveSources,
        },
        opens: p.reason === "open" ? s.opens + 1 : s.opens,
        ...(p.reason === "open" ? { soundProblems: [], sound: null, playingAsset: null } : {}),
        problems: p.problems,
        workerProblems: [
          ...crashProblems(load.recovery, []),
          ...(p.reason === "open" ? [] : stillSo(s, load)),
        ],
        clipErrors: withCrashes([], heldClips(load)),
        checksSettled:
          load.readOnly !== undefined ||
          load.recovery?.unknown === 2 ||
          (p.reason !== "open" && s.checksSettled),
        playback:
          p.reason === "open"
            ? { ...INITIAL_PLAYBACK, loop: s.playback.loop }
            : followProject(
                load.recovery?.unknown === 2 ? { ...s.playback, playing: false } : s.playback,
                length,
                s.project?.fps ?? fps,
                fps,
              ),
        selection:
          p.reason === "open"
            ? EMPTY_SELECTION
            : pruneSelection(
                followSplits(s.selection, s.project?.load.project, load.project),
                load.project,
              ),
        // a newly opened project shows its own remembered set (safe-zones.ts fills it at once)
        ...(p.reason === "open"
          ? { view: { ...s.view, safeZones: { ...s.view.safeZones, set: null, viewer: null } } }
          : {}),
      }));
      return;
    }
    // Not renderable (or settings missing): keep the last good project, replace problems.
    const extra: Problem[] = [];
    if (load) {
      extra.push({
        severity: "error",
        code: "schema",
        // E17: what failed, then what to do, as one line of Live Checks
        message: ownText("app.error.toast", {
          what: ownText("project.problem.settings.what"),
          fix: ownText("project.problem.settings.fix"),
        }),
        path: ["settings"],
      });
    }
    if (p.reason === "gone") extra.push(gone());
    set((s) => ({
      problems: [...p.problems, ...extra],
      workerProblems: [
        ...crashProblems(s.project?.load.recovery, []),
        ...(s.project ? stillSo(s, s.project.load) : []),
      ],
    }));
  },

  setRenderState(previewId, recovery) {
    const { project, playback, clipErrors } = get();
    if (!project || project.load.previewId !== previewId) return;
    const load = { ...project.load, recovery };
    set({
      project: { ...project, load },
      workerProblems: [...crashProblems(recovery, []), ...stillSo(get(), load)],
      clipErrors: withCrashes(
        clipErrors.filter((e) => e.kind !== "crashed"),
        heldClips(load),
      ),
      ...(recovery?.unknown === 2
        ? {
            playback: { ...playback, playing: false },
            checksSettled: true,
          }
        : {}),
    });
  },

  showDocument(doc) {
    const project = get().project;
    if (!project || project.load.readOnly || project.load.project === doc) return;
    const load = { ...project.load, project: doc };
    const settings = editorTiming(load);
    if (!settings) return;
    set((s) => ({
      project: {
        ...project,
        load,
        fps: settings.fps,
        length: settings.length,
      },
      playback: followProject(s.playback, settings.length, project.fps, settings.fps),
      ...(load.recovery?.crashes.length
        ? {
            clipErrors: withCrashes(
              s.clipErrors.filter((e) => e.kind !== "crashed"),
              heldClips(load),
            ),
          }
        : {}),
      selection: pruneSelection(followSplits(s.selection, project.load.project, doc), doc),
    }));
  },

  setWorkerProblems(load, problems) {
    if (get().project?.load !== load) return;
    set({ workerProblems: problems, checksSettled: true });
  },

  setSoundProblems(soundProblems) {
    if (soundProblems.length + get().soundProblems.length > 0) set({ soundProblems });
  },

  settleChecks(load) {
    if (get().project?.load !== load || get().checksSettled) return;
    set({ checksSettled: true });
  },

  closeProject() {
    set({
      project: null,
      problems: [],
      workerProblems: [],
      soundProblems: [],
      sound: null,
      checksSettled: false,
      clipErrors: [],
      playback: { ...INITIAL_PLAYBACK },
      playingAsset: null,
      selection: EMPTY_SELECTION,
    });
  },

  setFrame(n) {
    set((s) => ({
      playback: { ...s.playback, frame: clampFrame(n, s.project?.length ?? 1) },
    }));
  },

  play() {
    // a project 0 frames long has nothing to play (#273)
    if (!canPlay(get())) return;
    set((s) =>
      s.playback.playing
        ? s
        : (() => {
            const frame = startFrameOf(s, 1);
            return {
              playback: { ...s.playback, playing: true, frame, playStart: frame },
              playingAsset: null,
            };
          })(),
    );
  },
  pause() {
    set((s) => ({
      playback: { ...s.playback, playing: false, speed: 1 },
      playingAsset: null,
    }));
  },
  playAsset(playingAsset) {
    if (playingAsset === get().playingAsset) return;
    if (playingAsset === null) set({ playingAsset });
    else set((s) => ({ playingAsset, playback: { ...s.playback, playing: false, speed: 1 } }));
  },
  togglePlay() {
    if (get().playback.playing) get().pause();
    else get().play();
  },
  shuttle(dir) {
    if (dir === 0) return get().pause();
    if (!canPlay(get())) return;
    set((s) => {
      const { playing, speed } = s.playback;
      const next = shuttleSpeed(playing ? speed : 0, dir);
      // starting: where the one rule says (`playStartFrame`); already playing: where it is
      const frame = playing ? s.playback.frame : startFrameOf(s, dir);
      return {
        playback: {
          ...s.playback,
          playing: true,
          speed: next,
          frame,
          playStart: playing ? s.playback.playStart : frame,
        },
        playingAsset: null,
      };
    });
  },

  setLoop(loop) {
    set((s) => ({ playback: { ...s.playback, loop } }));
  },
  setZoom(zoom) {
    set((s) => ({ view: { ...s.view, zoom, ...(zoom === "fit" ? { center: null } : {}) } }));
  },
  setCenter(center) {
    set((s) => ({ view: { ...s.view, center } }));
  },
  setChecksFilter(patch) {
    set((s) => ({ checksFilter: { ...s.checksFilter, ...patch } }));
  },

  setSafeZones(patch) {
    set((s) => ({ view: { ...s.view, safeZones: { ...s.view.safeZones, ...patch } } }));
  },
  setClipErrors(clipErrors) {
    const load = get().project?.load;
    if (load?.recovery?.crashes.length) clipErrors = withCrashes(clipErrors, heldClips(load));
    // A reload clears the displayed errors. Compare against what is still visible,
    // so the next frame can report the same failure again after a second reload.
    const shown = get().clipErrors;
    if (
      shown.length === clipErrors.length &&
      (shown.length === 0 || JSON.stringify(shown) === JSON.stringify(clipErrors))
    )
      return;
    set({ clipErrors });
  },
  setDropping(dropping) {
    set((s) => ({ playback: { ...s.playback, dropping } }));
  },

  toast(text, tone, actions, key) {
    // A command run from a window's keys or palette toasts in that window; anything else
    // (an autosave, an agent, background work) in main (owner, review G2). A bare window (the
    // clean preview) draws no toasts: they show in main then.
    const ran = runningInWindow();
    const at = ran === undefined ? MAIN_WINDOW : uiWindowOf(ran);
    set((s) => ({
      // The same words again in the same window replace the old toast (a burst of saves shows
      // one, not a stack).
      toasts: [
        ...s.toasts.filter((t) => t.text !== text || t.in !== at || t.actions),
        {
          id: nextToastId++,
          in: at,
          text,
          ...(tone ? { tone } : {}),
          ...(actions ? { actions } : {}),
          ...(key ? { key } : {}),
        },
      ],
    }));
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  stopAndReturn() {
    set((s) => ({
      playback: {
        ...s.playback,
        playing: false,
        speed: 1,
        frame: s.playback.playStart ?? s.playback.frame,
        playStart: null,
      },
      playingAsset: null,
    }));
  },
}));

// a window that closed takes its toasts with it; none moves to another window
onWindowClosed((key) => {
  if (useStore.getState().toasts.some((t) => t.in === key))
    useStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.in !== key) }));
});
