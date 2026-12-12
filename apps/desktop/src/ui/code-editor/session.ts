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
 *   written). A refused save keeps the typing (the tab stays dirty, its state `failed`, the
 *   refusal's code in `refusal`), says so once (`say`) until a save of it succeeds again, and the
 *   next save tries again; so do `settled`, closing a tab and deleting its file, once each.
 * - **Another program changed the file** (`code.changed`): every save is refused until the user
 *   picks one side, `keepMine` (the typing written over the file now on the disk) or `takeDisk`
 *   (the typing dropped, the disk's text shown).
 * - **Typing a save can't keep**: closing its tab or deleting its file answers `{ unsaved }` and
 *   changes nothing, unless asked with `drop` (the window asks the user first). `unsavedFiles`
 *   lists all pending or failed writes for the quit's question (Task 20's held close); `acceptLoss` stops counting
 *   them once the user chose to quit without them.
 * - **What the history changes** (Undo, Redo of a code entry: `onApplied`): a file a tab shows is
 *   read again and its text put there in place (`onShown`: the view keeps the cursor); a file
 *   gone marks its tab `gone`, a rename moves the tab to the new name. The editor's own saves are
 *   not read back, so typing that came while one was in flight is never replaced. A tab with
 *   typing not saved yet keeps it and the bytes it last read, so its next save is refused as
 *   another program's change is (`code.changed`), never written over the history's text unseen.
 * - **settled** asks the mounted view for its typing (`setFlusher`), saves once more each tab a
 *   save refused, waits for every save, and answers whether all typing is saved: the window's
 *   close, leaving the project and the app's ending use it.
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
  /** The code of the last save's refusal (`code.changed`: another program changed the file);
      null once a save succeeds. */
  refusal: string | null;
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
/** A tab not closed (nor its file deleted): a refused save holds typing; ask with `drop`. */
export type Unsaved = { unsaved: true };

export interface EditorSession {
  get(): EditorState;
  subscribe(fn: () => void): () => void;
  /** Opens `file` as the active tab (already open: makes it active). */
  open(file: string): Promise<Done>;
  activate(file: string): void;
  /** Closes a tab; its typing is saved first (the view's flush, a refused save tried once more).
      Typing still not saved keeps the tab open (`unsaved`) unless `drop`. */
  close(file: string, opts?: { drop?: boolean }): Promise<{ closed: true } | Unsaved>;
  /** The view's text changed (typing, the editor's own undo). */
  typed(file: string, text: string): void;
  /** Writes `text` to `file` (the view's save). */
  save(file: string, text: string): Promise<void>;
  /** The mounted view's flush (hands over the typing of its pause now); null when none. */
  setFlusher(fn: (() => void) | null): void;
  /** Flushes, saves each refused tab once more, waits for every save; true when no typing is
      left unsaved. */
  settled(): Promise<boolean>;
  /** Pending or refused writes hold quit until saved or explicitly discarded. */
  unsavedFiles(): string[];
  /** The user chose to go on without that typing (the quit's question): it no longer counts
      during the final retry. Return the release in case the app runs on. */
  acceptLoss(): () => void;
  /** Another program changed the file: writes the tab's text over what the disk holds now. */
  keepMine(file: string): Promise<Done>;
  /** Another program changed the file: drops the typing and shows the disk's text. */
  takeDisk(file: string): Promise<Done>;
  /** Calls `fn(file, text)` when the history put a new text in a tab (the view shows it). */
  onShown(fn: (file: string, text: string) => void): () => void;
  create(file: string): Promise<Done>;
  rename(file: string, to: string): Promise<Done>;
  /** Deletes the file (its typing saved first); typing a refused save holds keeps it (`unsaved`)
      unless `drop`. */
  remove(file: string, opts?: { drop?: boolean }): Promise<Done | Unsaved>;
  /** Closes every tab, saving nothing (the window closed, another project). */
  reset(): void;
}

/** What a tab holds beyond what it shows. */
interface Held extends EditorTab {
  /** The hash of the bytes last read or written: the next change's `expect`. */
  hash: string;
  /** The text those bytes hold. */
  saved: string | undefined;
  /** Only typing changes this, including typing that returns to the same text. */
  revision: number;
  /** The write in flight, and the text asked after it (only the latest). */
  inflight?: Promise<void>;
  next?: string;
  /** A refusal was said since the last save that succeeded. */
  said?: boolean;
  /** The user chose to go on without its typing (`acceptLoss`). */
  accepted?: boolean;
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
      tabs: tabs.map(({ id, file, text, dirty, save, gone, refusal }) => ({
        id,
        file,
        text,
        dirty,
        save,
        gone,
        refusal,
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

  /** A write succeeded or a fresh disk read confirmed these bytes. */
  function saved(tab: Held, text: string, hash: string) {
    tab.hash = hash;
    tab.saved = text;
    tab.save = "saved";
    tab.refusal = null;
    tab.said = false;
    tab.gone = false;
    tab.dirty = tab.text !== text;
  }

  // Hold quit from the first keystroke. Waiting for a refusal leaves a gap while
  // the save timer or the first write is still pending (#345).
  const holdsQuit = (tab: Held) => (tab.dirty || tab.save === "saving") && !tab.accepted;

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
      // The ending retries even a draft the user agreed to lose. A refusal
      // of that same retry must not cancel their quit. New typing clears
      // acceptance immediately, including while this write is in flight.
      const retryAfterDiscard = tab.accepted;
      tab.save = "saving";
      changed();
      const r = await apply({ kind: "write", file: tab.file, text, expect: tab.hash });
      if (mark !== epoch) return;
      if ("refusal" in r) {
        tab.save = "failed";
        tab.dirty = tab.text !== tab.saved;
        tab.refusal = r.refusal.code;
        if (!retryAfterDiscard) tab.accepted = false;
        if (!tab.said) {
          tab.said = true;
          deps.say(tab.file, r.refusal);
        }
      } else {
        saved(tab, text, r.hash ?? tab.hash);
      }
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
    // typing not saved yet stays, on the bytes it last read: its next save is refused
    // (code.changed) and the user picks a side, never written over this text unseen
    if (tab.dirty) return changed();
    tab.text = r.text;
    saved(tab, r.text, r.hash);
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

  /** Waits until no save of `of` is in flight (a save may ask for another while it runs). */
  async function idle(of: () => Held[]): Promise<void> {
    for (;;) {
      const busy = of().flatMap((t) => (t.inflight ? [t.inflight] : []));
      if (busy.length === 0) return;
      await Promise.all(busy);
    }
  }

  /** Hands over the view's typing, saves once more each of `of` a save refused (typing not in
      flight), then waits for them. */
  async function saveNow(of: () => Held[]): Promise<void> {
    flusher?.();
    for (const t of of()) if (t.dirty && !t.inflight) void save(t.file, t.text);
    // New typing can arrive while a write is pending. Drain it too, without
    // retrying a refused write in a loop. The next explicit save can retry it.
    for (;;) {
      await idle(of);
      const pending = of().filter((t) => t.dirty && t.save === "saved");
      if (!pending.length) return;
      for (const t of pending) void save(t.file, t.text);
    }
  }

  function drop(tab: Held): void {
    const i = tabs.indexOf(tab);
    if (i < 0) return;
    tabs = tabs.filter((t) => t !== tab);
    if (active === tab.file) active = neighbour(i);
    changed();
  }

  async function close(
    file: string,
    opts: { drop?: boolean } = {},
  ): Promise<{ closed: true } | Unsaved> {
    const tab = tabOf(file);
    if (!tab) return { closed: true };
    if (opts.drop) {
      // its pending typing is handed over (and dropped with the tab); a save in flight ends
      const revision = tab.revision;
      if (active === file) flusher?.();
      await idle(() => [tab]);
      if (revision !== tab.revision) return { unsaved: true };
    } else {
      await saveNow(() => (tabs.includes(tab) ? [tab] : []));
      if (tab.dirty && tabs.includes(tab)) return { unsaved: true };
    }
    drop(tab);
    return { closed: true };
  }

  async function settled(): Promise<boolean> {
    await saveNow(() => tabs);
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
        refusal: null,
        hash: f.hash,
        saved: f.text,
        revision: 0,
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
      tab.revision++;
      tab.accepted = false;
      tab.dirty = text !== tab.saved;
      changed();
    },
    save,
    setFlusher(fn) {
      flusher = fn;
    },
    settled,
    unsavedFiles: () => tabs.filter(holdsQuit).map((t) => t.file),
    acceptLoss() {
      const drafts = tabs.filter(holdsQuit);
      for (const t of drafts) t.accepted = true;
      changed();
      return () => {
        for (const t of drafts) t.accepted = false;
        changed();
      };
    },
    async keepMine(file) {
      const tab = tabOf(file);
      if (!tab) return { ok: true };
      await idle(() => [tab]);
      const r = await deps.read(file);
      if ("refusal" in r) return r;
      if (!tabs.includes(tab)) return { ok: true };
      if (tab.text === r.text) {
        saved(tab, r.text, r.hash);
        changed();
        return { ok: true };
      }
      // the bytes on the disk now are the ones the write replaces (one write, one entry)
      tab.hash = r.hash;
      tab.saved = r.text;
      await save(file, tab.text);
      return tab.save === "failed" && tab.refusal
        ? { refusal: { code: tab.refusal, message: tab.refusal } }
        : { ok: true };
    },
    async takeDisk(file) {
      const tab = tabOf(file);
      if (!tab) return { ok: true };
      const revision = tab.revision;
      await idle(() => [tab]);
      const r = await deps.read(file);
      if ("refusal" in r) return r;
      // Confirmation was for the text the user saw, never later typing.
      if (tabOf(file) !== tab || tab.revision !== revision) return { ok: true };
      tab.text = r.text;
      saved(tab, r.text, r.hash);
      changed();
      for (const fn of [...shownListeners]) fn(tab.file, r.text);
      return { ok: true };
    },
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
    async remove(file, opts = {}) {
      // its typing saved first, so the delete's Undo brings back what was typed; typing a refused
      // save holds is deleted only when the user said so (`drop`), the disk's bytes then
      const mark = epoch;
      const held = tabOf(file);
      const revision = held?.revision;
      if (held && !opts.drop) {
        await saveNow(() => (tabs.includes(held) ? [held] : []));
        if (held.dirty && tabs.includes(held)) return { unsaved: true };
      }
      if (held && opts.drop) await idle(() => [held]);
      const disk = opts.drop ? await deps.read(file) : null;
      const expect = disk ? ("refusal" in disk ? disk : disk.hash) : await hashOf(file);
      if (typeof expect !== "string") return expect;
      if (mark !== epoch || tabOf(file) !== held || held?.revision !== revision)
        return { ok: true };
      const r = await apply({ kind: "delete", file, expect });
      if ("refusal" in r) return r;
      if (mark !== epoch || !held || held !== tabOf(file)) return { ok: true };
      if (held.revision === revision) drop(held);
      else {
        // The delete already reached disk. Its Undo restores those bytes, not the
        // later draft. Leave that draft visible, editable and protected on quit.
        held.saved = undefined;
        held.dirty = true;
        held.save = "failed";
        held.refusal = "code.missing";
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
