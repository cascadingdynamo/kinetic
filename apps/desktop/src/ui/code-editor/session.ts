/**
 * The Code Editor window's files (plan Task 48): its tabs, which one is active, the dirty mark,
 * and every change it makes to the files, through the shared history (`applyCodeChange`): each
 * save is one write on your track (saves of one file close together join one entry there), and a
 * create, rename or delete is one entry each. Plain state with `subscribe`, no React and no
 * window: the window (`CodeEditorView.tsx`) draws it, `window.ts` wires it to the app.
 *
 * - **Saving.** The code view says when to save (a 500 ms pause, its blur, a flush, its removal:
 *   `ui/code/view/`); `save` writes the text on the bytes the tab last read or wrote (`expect`),
 *   so another program's save is never written over unseen. One write of a file at a time: a
 *   text asked while one is in flight waits, and a later one takes its place (only the latest is
 *   written). A refused save keeps the typing (the tab stays dirty, its state `failed`), says so
 *   once (`say`) until a save of it succeeds again, and the next save tries again.
 * - **What the history changes** (Undo, Redo of a code entry: `onApplied`): a file a tab shows is
 *   read again and its text put there in place (`onShown`: the view keeps the cursor); a file
 *   gone marks its tab `gone`, a rename moves the tab to the new name. The editor's own saves are
 *   not read back, so typing that came while one was in flight is never replaced. A tab with
 *   typing not saved yet keeps it (Task 26 decides between the two texts).
 * - **settled** asks the mounted view for its typing (`setFlusher`), waits for every save, and
 *   answers whether all typing is saved: the window's close and the app's ending use it.
 */
import type { Refusal } from "@kinetic/project";
import type { CodeAnswer, CodeChange, CodeFile } from "../../shared/code-files.js";

export interface EditorTab {
  /** The tab's own id: it stays when its file is renamed. */
  id: number;
  file: string;
  /** The text the tab holds now (typed or read). */
  text: string;
  /** Typing not written yet. */
  dirty: boolean;
  /** "saving": a write in flight; "failed": the last write was refused (the typing is kept). */
  save: "saved" | "saving" | "failed";
  /** The file is no longer there (deleted, or renamed by another program). */
  gone: boolean;
}

export interface EditorState {
  tabs: readonly EditorTab[];
  active: string | null;
}

export interface SessionDeps {
  read(file: string): Promise<CodeFile | { refusal: Refusal }>;
  /** A change through the shared history, by you (`applyCodeChange`). */
  apply(change: CodeChange): Promise<CodeAnswer>;
  /** Every code change written (`onCodeApplied`): the editor's own and the history's. */
  onApplied(fn: (change: CodeChange) => void): () => void;
  /** A save of `file` was refused (once until one succeeds): the window's one notice. */
  say(file: string, refusal: Refusal): void;
}

export type Done = { ok: true } | { refusal: Refusal };

export interface EditorSession {
  get(): EditorState;
  subscribe(fn: () => void): () => void;
  /** Opens `file` as the active tab (already open: makes it active). */
  open(file: string): Promise<Done>;
  activate(file: string): void;
  /** Closes a tab; its typing is saved first (the view's flush), and a save in flight ends. */
  close(file: string): Promise<void>;
  /** The view's text changed (typing, the editor's own undo). */
  typed(file: string, text: string): void;
  /** Writes `text` to `file` (the view's save). */
  save(file: string, text: string): Promise<void>;
  /** The mounted view's flush (hands over the typing of its pause now); null when none. */
  setFlusher(fn: (() => void) | null): void;
  /** Flushes, waits for every save; true when no typing is left unsaved. */
  settled(): Promise<boolean>;
  /** Calls `fn(file, text)` when the history put a new text in a tab (the view shows it). */
  onShown(fn: (file: string, text: string) => void): () => void;
  create(file: string): Promise<Done>;
  rename(file: string, to: string): Promise<Done>;
  remove(file: string): Promise<Done>;
  /** Closes every tab, saving nothing (the window closed, another project). */
  reset(): void;
}

/** What a tab holds beyond what it shows. */
interface Held extends EditorTab {
  /** The hash of the bytes last read or written: the next change's `expect`. */
  hash: string;
  /** The text those bytes hold. */
  saved: string;
  /** The write in flight, and the text asked after it (only the latest). */
  inflight?: Promise<void>;
  next?: string;
  /** A refusal was said since the last save that succeeded. */
  said?: boolean;
}

export function createEditorSession(deps: SessionDeps): EditorSession {
  let tabs: Held[] = [];
  let active: string | null = null;
  let state: EditorState = { tabs: [], active: null };
  let flusher: (() => void) | null = null;
  let nextId = 1;
  const listeners = new Set<() => void>();
  const shownListeners = new Set<(file: string, text: string) => void>();
  /** The changes this session asked for (its own saves are not read back). */
  const mine = new WeakSet<CodeChange>();
  /** Bumped by `reset`: answers from before it are dropped. */
  let epoch = 0;

  const changed = () => {
    state = {
      tabs: tabs.map(({ id, file, text, dirty, save, gone }) => ({
        id,
        file,
        text,
        dirty,
        save,
        gone,
      })),
      active,
    };
    for (const fn of [...listeners]) fn();
  };
  const tabOf = (file: string) => tabs.find((t) => t.file === file);
  const apply = (change: CodeChange) => {
    mine.add(change);
    return deps.apply(change);
  };

  /** Writes the tab's latest asked text, one write at a time. */
  async function drain(tab: Held, mark: number): Promise<void> {
    while (tab.next !== undefined && mark === epoch && tabs.includes(tab)) {
      const text = tab.next;
      delete tab.next;
      if (text === tab.saved) {
        tab.dirty = tab.text !== tab.saved;
        if (tab.save === "saving") tab.save = "saved";
        changed();
        continue;
      }
      tab.save = "saving";
      changed();
      const r = await apply({ kind: "write", file: tab.file, text, expect: tab.hash });
      if (mark !== epoch) return;
      if ("refusal" in r) {
        tab.save = "failed";
        if (!tab.said) {
          tab.said = true;
          deps.say(tab.file, r.refusal);
        }
      } else {
        tab.hash = r.hash ?? tab.hash;
        tab.saved = text;
        tab.save = "saved";
        tab.said = false;
      }
      tab.dirty = tab.text !== tab.saved;
      changed();
    }
  }

  function save(file: string, text: string): Promise<void> {
    const tab = tabOf(file);
    if (!tab) return Promise.resolve();
    tab.next = text;
    if (!tab.inflight) {
      const run = drain(tab, epoch).finally(() => {
        if (tab.inflight === run) delete tab.inflight;
      });
      tab.inflight = run;
    }
    return tab.inflight;
  }

  /** Reads `file` again into its tab (the history changed it). */
  async function reread(file: string, mark: number): Promise<void> {
    const r = await deps.read(file);
    const tab = tabOf(file);
    if (!tab || mark !== epoch) return;
    if ("refusal" in r) {
      if (r.refusal.code === "code.missing") {
        tab.gone = true;
        changed();
      }
      return;
    }
    tab.gone = false;
    tab.hash = r.hash;
    tab.saved = r.text;
    // typing not saved yet stays (Task 26 decides between the two)
    if (tab.dirty) return changed();
    tab.text = r.text;
    changed();
    for (const fn of [...shownListeners]) fn(file, r.text);
  }

  deps.onApplied((change) => {
    if (mine.has(change)) return;
    const mark = epoch;
    if (change.kind === "rename") {
      const tab = tabOf(change.file);
      if (tab && !tabOf(change.to)) {
        tab.file = change.to;
        if (active === change.file) active = change.to;
        changed();
      }
      void reread(change.to, mark);
      return;
    }
    if (tabOf(change.file)) void reread(change.file, mark);
  });

  const neighbour = (i: number) => (tabs[i] ?? tabs[i - 1])?.file ?? null;

  async function close(file: string): Promise<void> {
    if (active === file) flusher?.();
    const tab = tabOf(file);
    if (!tab) return;
    await tab.inflight;
    const i = tabs.indexOf(tab);
    if (i < 0) return;
    tabs = tabs.filter((t) => t !== tab);
    if (active === file) active = neighbour(i);
    changed();
  }

  async function settled(): Promise<boolean> {
    flusher?.();
    // a save may ask for another while it runs: wait until none is in flight
    for (;;) {
      const busy = tabs.flatMap((t) => (t.inflight ? [t.inflight] : []));
      if (busy.length === 0) break;
      await Promise.all(busy);
    }
    return tabs.every((t) => !t.dirty);
  }

  function addTab(f: CodeFile): void {
    tabs = [
      ...tabs,
      {
        id: nextId++,
        file: f.file,
        text: f.text,
        dirty: false,
        save: "saved",
        gone: false,
        hash: f.hash,
        saved: f.text,
      },
    ];
    active = f.file;
    changed();
  }

  /** The hash a change of `file` expects: its open tab's, else the disk's (a refusal when it
      can't be read). */
  async function hashOf(file: string): Promise<string | { refusal: Refusal }> {
    const tab = tabOf(file);
    if (tab) return tab.hash;
    const f = await deps.read(file);
    return "refusal" in f ? f : f.hash;
  }

  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async open(file) {
      if (tabOf(file)) {
        active = file;
        changed();
        return { ok: true };
      }
      const mark = epoch;
      const r = await deps.read(file);
      if ("refusal" in r) return r;
      if (mark !== epoch) return { ok: true };
      if (tabOf(file)) active = file;
      else addTab(r);
      changed();
      return { ok: true };
    },
    activate(file) {
      if (!tabOf(file) || active === file) return;
      active = file;
      changed();
    },
    close,
    typed(file, text) {
      const tab = tabOf(file);
      if (!tab || tab.text === text) return;
      tab.text = text;
      tab.dirty = text !== tab.saved;
      changed();
    },
    save,
    setFlusher(fn) {
      flusher = fn;
    },
    settled,
    onShown(fn) {
      shownListeners.add(fn);
      return () => shownListeners.delete(fn);
    },
    async create(file) {
      const r = await apply({ kind: "create", file, text: "" });
      if ("refusal" in r) return r;
      if (!tabOf(file)) addTab({ file, text: "", hash: r.hash ?? "" });
      else {
        active = file;
        changed();
      }
      return { ok: true };
    },
    async rename(file, to) {
      // its typing saved first (a refused save stays typed, and goes on under the new name)
      await settled();
      const expect = await hashOf(file);
      if (typeof expect !== "string") return expect;
      const r = await apply({ kind: "rename", file, to, expect });
      if ("refusal" in r) return r;
      const tab = tabOf(file);
      if (tab) {
        tab.file = to;
        tab.hash = r.hash ?? tab.hash;
        if (active === file) active = to;
        changed();
      }
      return { ok: true };
    },
    async remove(file) {
      // its typing saved first: the delete's Undo brings back what was typed
      await settled();
      const expect = await hashOf(file);
      if (typeof expect !== "string") return expect;
      const r = await apply({ kind: "delete", file, expect });
      if ("refusal" in r) return r;
      const tab = tabOf(file);
      if (tab) {
        const i = tabs.indexOf(tab);
        tabs = tabs.filter((t) => t !== tab);
        if (active === file) active = neighbour(i);
        changed();
      }
      return { ok: true };
    },
    reset() {
      epoch++;
      tabs = [];
      active = null;
      changed();
    },
  };
}
