/**
 * The page's one Code viewer controller (`follow.ts`), wired to the app: the worker supplies a
 * component’s entry file and main reads it (`code.read`); the store's selection, document and component
 * builds drive it while a Code panel is mounted (`followWhileMounted`). The pin lives here, not
 * in the panel, so a dock rebuild keeps it; it is page memory, so a restart starts unpinned, and
 * another project (or none) drops it, watched all along (`trackProject`, started with the
 * panel's commands), so it goes also while no Code panel is mounted. Reopening the same project
 * folder keeps the pin, on purpose: the files are the same ones (a restart still starts unpinned,
 * as the plan asks). The scroll a panel had is
 * kept here too, for the next panel on the same text (every layout change remounts the panel).
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import type { ScrollMark } from "../../code/load.js";
import { onCodeApplied } from "../../history.js";
import { pageComponentFiles, subscribePageComponents } from "../../page-components.js";
import { type StoreState, useStore } from "../../store.js";
import { type CodeViewer, createCodeViewer, type FollowedClip, followedClip } from "./follow.js";

/** The store as the wiring reads it (zustand's `getState` and `subscribe`). */
export interface WiringStore {
  getState(): StoreState;
  subscribe(fn: (now: StoreState, prev: StoreState) => void): () => void;
}

export interface ViewerWiring {
  /** A deliberate pin wins. An unmounted viewer can still show an older selection. */
  fileToEdit(): Promise<string | null | undefined>;
  /** Follows the selection while a Code panel is mounted (any number of them; returns the
      stop). Off screen it does nothing, but the pin stays. */
  followWhileMounted(): () => void;
  /** Drops the pin and the kept scroll when the open project changes, mounted or not. */
  trackProject(): () => void;
  /** Keeps where a code view was scrolled to on `file` showing `text` (its last unmount). */
  rememberScroll(file: string, text: string, mark: ScrollMark): void;
  /** The kept scroll, if it was on this file and this very text (else the view starts at top). */
  scrollFor(file: string, text: string): ScrollMark | undefined;
}

/** What makes the shown file worth reading again: the component build (a component file
    changed on disk) and what main found wrong with it. */
const builtFrom = (s: StoreState) => [s.project?.load.componentCode, s.problems] as const;

export function createViewerWiring(deps: {
  viewer: CodeViewer;
  store: WiringStore;
  onCodeApplied(fn: () => void): () => void;
}): ViewerWiring {
  const { viewer, store } = deps;
  /** The project the pin belongs to (undefined: none seen yet). */
  let projectDir: string | null | undefined;
  let mounted = 0;
  let stop: (() => void) | undefined;
  let scroll: { file: string; text: string; mark: ScrollMark } | undefined;

  /** Notes the open project; another one (or none) drops the pin and the kept scroll. */
  const noteProject = (s: StoreState) => {
    const dir = s.project?.dir ?? null;
    if (dir === projectDir) return;
    if (projectDir !== undefined) {
      viewer.reset();
      scroll = undefined;
    }
    projectDir = dir;
  };
  /** Tells the viewer the clip followed now; true when that asked for it. */
  const sync = (s: StoreState): boolean => {
    noteProject(s);
    return viewer.follow(s.project ? followedClip(s.selection, s.project.load.project) : null);
  };

  return {
    async fileToEdit() {
      const { pinned } = viewer.get();
      if (pinned) return pinned;
      const { project, selection, checksSettled } = store.getState();
      if (!project) return;
      const clip = followedClip(selection, project.load.project);
      if (!clip) return null;
      // A cold open can accept Edit before its first worker report. A changed selection
      // cancels that request instead of opening a different file or an empty window.
      if (checksSettled === false && !pageComponentFiles()) {
        const stale = (s: StoreState) =>
          s.project?.sessionId !== project.sessionId ||
          s.project?.dir !== project.dir ||
          s.selection !== selection;
        await new Promise<void>((resolve) => {
          const off = store.subscribe((s) => {
            if (!s.checksSettled && !stale(s)) return;
            off();
            resolve();
          });
        });
        if (stale(store.getState())) return;
      }
      return locate(clip);
    },
    followWhileMounted() {
      if (mounted++ === 0) {
        // one read: a new clip is asked for by `follow`; else the shown file (or the pin) is read
        // again, since it may have changed while no panel was there
        if (!sync(store.getState())) viewer.refresh();
        const offStore = store.subscribe((now, prev) => {
          // the store changes every frame while playing: only these matter here
          if (now.selection !== prev.selection || now.project !== prev.project) sync(now);
          const [code, problems] = builtFrom(now);
          const [codeBefore, problemsBefore] = builtFrom(prev);
          if (
            now.project?.dir === prev.project?.dir &&
            (code !== codeBefore || problems !== problemsBefore)
          )
            viewer.refresh();
        });
        const offCode = deps.onCodeApplied(() => viewer.refresh());
        let previous = pageComponentFiles();
        const offComponents = subscribePageComponents(() => {
          const old = previous;
          previous = pageComponentFiles();
          const s = store.getState();
          const clip = s.project && followedClip(s.selection, s.project.load.project);
          if (
            clip &&
            !viewer.get().pinned &&
            old?.get(clip.component) !== previous?.get(clip.component)
          )
            viewer.refresh();
        });
        stop = () => {
          offStore();
          offCode();
          offComponents();
        };
      }
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (--mounted === 0) {
          stop?.();
          stop = undefined;
        }
      };
    },
    trackProject() {
      noteProject(store.getState());
      return store.subscribe((now, prev) => {
        if (now.project !== prev.project) noteProject(now);
      });
    },
    rememberScroll(file, text, mark) {
      scroll = { file, text, mark };
    },
    scrollFor(file, text) {
      return scroll?.file === file && scroll.text === text ? scroll.mark : undefined;
    },
  };
}

function locate(clip: FollowedClip): string | null {
  return pageComponentFiles()?.get(clip.component) ?? null;
}

export const codeViewer: CodeViewer = createCodeViewer({
  locate: async (clip) => locate(clip),
  read: (file) => window.kinetic.code.read(file),
  isBuiltIn: (name) => BUILTIN_COMPONENTS.has(name),
});

/** The page's wiring of `codeViewer`. */
export const codeViewerWiring: ViewerWiring = createViewerWiring({
  viewer: codeViewer,
  store: useStore,
  onCodeApplied,
});
