/**
 * The page's one Code viewer controller (`follow.ts`), wired to the app: main finds a component's
 * file (`locateClip`) and reads it (`code.read`); the store's selection, document and component
 * builds drive it while a Code panel is mounted (`followWhileMounted`). The pin lives here, not
 * in the panel, so a dock rebuild keeps it; it is page memory, so a restart starts unpinned, and
 * another project (or none) drops it, watched all along (`trackProject`, started with the
 * panel's commands), so it goes also while no Code panel is mounted. Reopening the same project
 * folder keeps the pin, on purpose: the files are the same ones (a restart still starts unpinned,
 * as the plan asks). The scroll a panel had is
 * kept here too, for the next panel on the same text (every layout change remounts the panel).
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { CODE_FOLDER } from "../../../shared/code-files.js";
import type { ScrollMark } from "../../code/load.js";
import { onCodeApplied } from "../../history.js";
import { type StoreState, useStore } from "../../store.js";
import { type CodeViewer, createCodeViewer, followedClip } from "./follow.js";

/** The store as the wiring reads it (zustand's `getState` and `subscribe`). */
export interface WiringStore {
  getState(): StoreState;
  subscribe(fn: (now: StoreState, prev: StoreState) => void): () => void;
}

export interface ViewerWiring {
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
        stop = () => {
          offStore();
          offCode();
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

export const codeViewer: CodeViewer = createCodeViewer({
  async locate(clip) {
    const at = await window.kinetic.project.locateClip({ ...clip, kind: "component" });
    // not a code file: main points at the clip in project.json when no file defines it
    return at?.file.startsWith(`${CODE_FOLDER}/`) ? at.file : null;
  },
  read: (file) => window.kinetic.code.read(file),
  isBuiltIn: (name) => BUILTIN_COMPONENTS.has(name),
});

/** The page's wiring of `codeViewer`. */
export const codeViewerWiring: ViewerWiring = createViewerWiring({
  viewer: codeViewer,
  store: useStore,
  onCodeApplied,
});
