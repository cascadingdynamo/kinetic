/**
 * The workers behind the draft review's picture (#401), apart from React: one for each version of
 * the draft on screen, the one shown first. Both are asked for, as the ruler is as long as the
 * longer one. A version is asked for once for all it is made of, never for each frame. Whatever
 * ends a worker also ends its render in main. What is on the canvas stays until another picture
 * is drawn, so `shown` may be of a version that has ended.
 */
import type { ClipError } from "@kinetic/engine";
import { rescaleFrame } from "@kinetic/project";
import type { DraftChoice, DraftReview, DraftVersion } from "../../shared/bridge.js";
import { editorTiming } from "../../shared/editor-timing.js";
import { isSuperseded, PreviewWorker } from "../preview/worker-client.js";
import { clampFrame } from "../store.js";
import { madeOf } from "./review-model.js";
import type { Undrawn } from "./review-session.js";

/** A version as far as it is known: none before main has answered. */
export interface Side {
  /** What it is made of: another key is another picture. */
  key: string;
  fps?: number;
  length?: number;
  /** Its frames can be asked for. */
  ready: boolean;
  failed?: Undrawn;
}
export interface PicturesState {
  current?: Side;
  draft?: Side;
  /** The last length known of each, in frames of its own rate, also while it is asked for again. */
  timings: { [v in DraftVersion]?: { fps: number; length: number } };
  /** What is on the canvas. `errors`: its clips that failed to draw, a plain box each. */
  shown?: {
    key: string;
    version: DraftVersion;
    frame: number;
    width: number;
    height: number;
    errors: ClipError[];
  };
  /** The version whose first picture came last, and how many came: what a screen reader hears. */
  arrived?: { version: DraftVersion; nth: number };
}
export interface Wanted {
  review: DraftReview;
  /** Which read of the project's files (`reads` in the store): the review says nothing of them. */
  files: number;
  choices: DraftChoice[];
  version: DraftVersion;
  /** Counted at `fps`: each version is drawn at that time, whatever its own rate. */
  frame: number;
  fps: number;
  /** False while the draft can't be drawn or a choice is still being reviewed. */
  draft: boolean;
}
interface Source extends Side {
  version: DraftVersion;
  review: DraftReview;
  over?: true;
  /** Main answered for something else than its review: the next review starts it again. */
  stale?: true;
  /** Its picture has been on the canvas. */
  drawn?: true;
  /** Held by main until `endSnapshot`. */
  previewId?: number | undefined;
  worker?: PreviewWorker;
}

/** `undrawable`: the draft as that review shows it failed to draw. `stale`: main has another draft,
    project or component table than the review on screen. */
export function draftPictures(
  key: { agent: string; id: string },
  on: { undrawable(review: DraftReview, code: string, detail: string): void; stale(): void },
) {
  const bridge = window.kinetic.project;
  const listeners = new Set<() => void>();
  const sides: { [v in DraftVersion]?: Source } = {};
  let state: PicturesState = { timings: {} };
  let canvas: HTMLCanvasElement | null = null;
  let want: Wanted | undefined;
  /** What the review last found stale was made of: once more is a failure, never a loop. */
  let stale = "";

  function set(part: Partial<PicturesState> = {}) {
    const { current, draft, ...kept } = state;
    state = {
      ...kept,
      ...part,
      ...(sides.current && { current: { ...sides.current } }),
      ...(sides.draft && { draft: { ...sides.draft } }),
    };
    for (const listener of listeners) listener();
  }
  function release(s: Source) {
    s.worker?.dispose();
    if (s.previewId !== undefined) bridge.endSnapshot(s.previewId);
    s.previewId = undefined;
  }
  function stop(v: DraftVersion) {
    const s = sides[v];
    if (!s) return;
    s.over = true;
    release(s);
    delete sides[v];
  }
  function fail(s: Source, code: string, detail = "") {
    if (s.over || s.failed) return;
    s.failed = { code, detail };
    s.ready = false;
    release(s);
    const { [s.version]: _, ...timings } = state.timings;
    set({ timings });
    if (s.version === "draft") on.undrawable(s.review, code, detail);
    fill();
  }

  /** The frame wanted, in frames of a version. */
  const frameIn = (v: { fps?: number }) =>
    want ? rescaleFrame(want.frame, want.fps, v.fps ?? want.fps) : 0;

  async function load(s: Source, choices: DraftChoice[]) {
    // a second time only when a crash was recorded between main's answer and the start
    for (let again = true; ; again = false) {
      const a = await bridge
        .previewDraft(key.agent, key.id, s.review.revision, choices, s.version)
        .catch(() => ({ refusal: { code: "drafts.unloaded" } }));
      const id = "load" in a ? a.load?.previewId : undefined;
      if (s.over) {
        if (id !== undefined) bridge.endSnapshot(id);
        return;
      }
      if (id !== undefined) s.previewId = id;
      if ("superseded" in a) return;
      const code = "refusal" in a ? a.refusal.code : "";
      if (
        ["draft.changed", "draft.missing", "draft.reviewChanged"].includes(code) ||
        (!("refusal" in a) && madeOf(a) !== madeOf(s.review))
      ) {
        if (stale === madeOf(s.review)) return fail(s, "draft.changed");
        stale = madeOf(s.review);
        s.stale = true;
        release(s);
        return on.stale();
      }
      if ("refusal" in a) return fail(s, code);
      if (a.crashed) return fail(s, "drafts.crashed");
      const timing = a.load && editorTiming(a.load);
      if (!a.load || !timing || id === undefined)
        return fail(s, "drafts.undrawable", a.problem ?? "");
      Object.assign(s, timing);
      set({ timings: { ...state.timings, [s.version]: timing } });
      if (timing.length > 0) {
        if (a.load.recovery?.unknown === 2) return fail(s, "drafts.paused");
        const began = await bridge.beginSnapshot(id, clampFrame(frameIn(timing), timing.length));
        if (s.over) return;
        if (!began) {
          release(s);
          if (again) continue;
          return fail(s, "drafts.paused");
        }
        s.worker = new PreviewWorker({ snapshotId: id });
        await s.worker.load(a.load);
        if (s.over) return;
      }
      s.ready = true;
      set();
      if (want?.version === s.version) draw();
      fill();
      return;
    }
  }
  /** Asks for what is missing: the version not shown once the other one is there. */
  function fill() {
    if (!want) return;
    const { review, choices } = want;
    for (const v of want.version === "draft"
      ? (["draft", "current"] as const)
      : (["current", "draft"] as const)) {
      const s = sides[v];
      if (!s) {
        if (v === "draft" && !want.draft) continue;
        const next: Source = { key: keyOf(v, want), version: v, review, ready: false };
        sides[v] = next;
        set();
        load(next, choices).catch((e) => fail(next, "drafts.undrawable", messageOf(e)));
        return;
      }
      if (!s.ready && !s.failed) return;
    }
  }
  /** Draws the frame wanted of the version wanted; the worker drops all but the newest ask. */
  function draw() {
    const s = want && sides[want.version];
    if (!want || !s?.ready || !s.worker) return;
    const { version } = want;
    const frame = frameIn(s);
    if (frame >= (s.length ?? 0)) return;
    s.worker.frame(frame).then(
      ({ bitmap, clipErrors: errors }) => {
        try {
          if (s.over || want?.version !== version || !canvas) return;
          const context = canvas.getContext("bitmaprenderer");
          if (!context) return;
          const { width, height } = bitmap;
          canvas.width = width;
          canvas.height = height;
          context.transferFromImageBitmap(bitmap);
          const first = !s.drawn;
          s.drawn = true;
          set({
            shown: { key: s.key, version, frame, width, height, errors },
            ...(first ? { arrived: { version, nth: (state.arrived?.nth ?? 0) + 1 } } : {}),
          });
        } finally {
          bitmap.close();
        }
      },
      (e: unknown) => {
        if (!isSuperseded(e)) fail(s, "drafts.undrawable", messageOf(e));
      },
    );
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attach(c: HTMLCanvasElement | null) {
      canvas = c;
    },
    /** What the review shows now. A version made of something else than before starts anew. */
    show(next: Wanted) {
      const same =
        want?.version === next.version &&
        want.frame === next.frame &&
        want.fps === next.fps &&
        want.review === next.review;
      want = next;
      let ended = false;
      for (const v of ["current", "draft"] as const) {
        const s = sides[v];
        if (!s) continue;
        if (
          s.key !== keyOf(v, next) ||
          (v === "draft" && !next.draft) ||
          ((s.failed || s.stale) && s.review !== next.review)
        ) {
          stop(v);
          ended = true;
        } else s.review = next.review;
      }
      if (ended) set();
      fill();
      if (!same) draw();
    },
    /** Ends both workers and what main holds for them. */
    end() {
      stop("current");
      stop("draft");
      bridge.endDraftPreview();
      want = undefined;
    },
  };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** All a version is made of: the choices change only the draft. */
const keyOf = (v: DraftVersion, { review, files, choices }: Wanted) =>
  v === "current"
    ? `current/${files}/${madeOf(review)}`
    : `draft/${files}/${madeOf(review)}/${JSON.stringify(choices)}`;
