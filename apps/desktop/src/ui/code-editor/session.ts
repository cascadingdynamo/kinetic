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
 * - **Another program changed the file**: when outside history is available, reconcile
 *   against the last saved text. A failed reconciliation leaves the draft for manual resolution.
 * - **Typing a save can't keep**: closing its tab or deleting its file answers `{ unsaved }` and
 *   changes nothing, unless asked with `drop` (the window asks the user first). `unsavedFiles`
 *   lists all pending or failed writes for the quit's question (Task 20's held close); once the user
 *   chose to quit without them, `acceptLoss` stops counting them and nothing writes them.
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

import type { ShownRefusal } from "../../shared/bridge.js";
import type { CodeAnswer, CodeChange, CodeFile } from "../../shared/code-files.js";
import { t } from "../../shared/strings/index.js";
import { nameRefusedError } from "./words.js";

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
  read(file: string): Promise<CodeFile | { refusal: ShownRefusal }>;
  /** A change through the shared history, by you (`applyCodeChange`). */
  apply(change: CodeChange, current?: () => boolean): Promise<CodeAnswer>;
  merge?(base: string, typed: string, disk: string): Promise<string | null>;
  outside?(
    disk: CodeFile,
    previous: string,
    current: () => boolean,
    recovery?: string,
  ): Promise<boolean>;
  notice?(file: string): void;
  /** Every code change written (`onCodeApplied`): the editor's own and the history's. */
  onApplied(fn: (change: CodeChange, restoredDraft?: string) => void): () => void;
  /** A save of `file` was refused (once until one succeeds): the window's one notice. */
  say(file: string, refusal: ShownRefusal): void;
}

export type Done = { ok: true } | { refusal: ShownRefusal };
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
  reload(): Promise<void>;
  composing(file: string, on: boolean): void;
  /** The mounted view's flush (hands over the typing of its pause now); null when none. */
  setFlusher(fn: (() => void) | null): void;
  /** Flushes, saves each refused tab once more, waits for every save; true when no typing is
      left unsaved. */
  settled(): Promise<boolean>;
  /** Pending or refused writes hold quit until saved or explicitly discarded. */
  unsavedFiles(): string[];
  /** The user chose to go on without that typing (the quit's question): it no longer counts, and
      no save, retry or merge writes it. Return the release in case the app runs on. */
  acceptLoss(): () => void;
  /** Another program changed the file: writes the tab's text over what the disk holds now. */
  keepMine(file: string): Promise<Done>;
  /** Another program changed the file: drops the typing and shows the disk's text. */
  takeDisk(file: string): Promise<Done>;
  /** Calls `fn(file, text)` when the history put a new text in a tab (the view shows it). */
  onShown(fn: (file: string, text: string, recovery?: boolean) => void): () => void;
  create(file: string): Promise<Done>;
  rename(file: string, to: string): Promise<Done>;
  /** Deletes the file (its typing saved first); typing a refused save holds keeps it (`unsaved`)
      unless `drop`. */
  remove(file: string, opts?: { drop?: boolean }): Promise<Done | Unsaved>;
  /** Closing just the window leaves the project's Undo recoveries available. */
  reset(options?: { keepRecoveries?: boolean }): void;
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
  composing?: boolean;
  reload?: boolean;
  /** Most recent bytes in history, even if the tab still has a draft
      based on an older version (a merge write may have been refused). */
  historyText?: string;
  /** A merge reached disk after more typing on this draft. */
  draftBase?: string;
  /** A refusal was said since the last save that succeeded. */
  said?: boolean;
  /** The user chose to go on without its typing (`acceptLoss`). */
  accepted?: symbol;
}

export function createEditorSession(deps: SessionDeps): EditorSession {
  let tabs: Held[] = [];
  // The only copy of a displaced draft can be the project's Undo entry.
  // Keep its quit hold even after the tab or the editor window closes.
  const recoveries = new Set<{ file: string; text: string; accepted?: symbol }>();
  function recovered(file: string, text?: string) {
    for (const r of recoveries) {
      if (r.file === file && (text === undefined || r.text === text)) recoveries.delete(r);
    }
  }
  function moveRecoveries(file: string, to: string) {
    for (const r of recoveries) if (r.file === file) r.file = to;
  }
  let active: string | null = null;
  let state: EditorState = { tabs: [], active: null };
  let flusher: (() => void) | null = null;
  let nextId = 1;
  const listeners = new Set<() => void>();
  const shownListeners = new Set<(file: string, text: string, recovery?: boolean) => void>();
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
  /** Nothing of this tab is written for now: a composition is open, or the user gave its typing up. */
  const paused = (tab: Held) => tab.composing || tab.accepted !== undefined;
  const tabOf = (file: string) => tabs.find((t) => t.file === file);
  const apply = (change: CodeChange, current?: () => boolean) => {
    mine.add(change);
    return deps.apply(change, current);
  };

  /** A write succeeded or a fresh disk read confirmed these bytes. */
  function saved(tab: Held, text: string, hash: string) {
    delete tab.draftBase;
    delete tab.historyText;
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
  const holdsQuit = (tab: Held) =>
    (tab.dirty || tab.composing || tab.save === "saving") && !tab.accepted;

  function failed(tab: Held, refusal: ShownRefusal) {
    tab.save = "failed";
    tab.dirty = tab.text !== tab.saved || tab.draftBase !== undefined;
    tab.refusal = refusal.code;
    if (!tab.said) {
      tab.said = true;
      deps.say(tab.file, refusal);
    }
    changed();
  }

  /** The watcher and an expect mismatch enter the same per-tab queue. Do not
      publish a disk read until history has verified the bytes and, for an
      overlap, guaranteed an Undo of precisely the typing we would replace. */
  async function reconcile(tab: Held) {
    const { outside, merge } = deps;
    const { file, revision, hash, text, saved: previous } = tab;
    if (!outside || !merge || previous === undefined) return;
    const current = () =>
      tabOf(file) === tab &&
      tab.hash === hash &&
      tab.revision === revision &&
      !paused(tab) &&
      !tab.reload;
    const stale = () => {
      if (current()) return false;
      if (tabOf(file) === tab) tab.reload = true;
      return true;
    };
    try {
      const disk = await deps.read(file);
      if (stale()) return;
      if ("refusal" in disk) {
        if (disk.refusal.code === "code.missing") missing(tab);
        if (tab.dirty) failed(tab, disk.refusal);
        else changed();
        return;
      }
      if (disk.file !== file) return;
      if (disk.text === previous && tab.historyText === undefined) {
        if (tab.gone || disk.hash !== hash) {
          tab.gone = false;
          tab.hash = disk.hash;
          changed();
        }
        return;
      }

      // While our merge write was on its way to disk, new typing was
      // still relative to the draft, not to the combined text.
      const base = tab.draftBase ?? previous;
      const recorded = tab.historyText ?? previous;
      const merged =
        text === base || text === disk.text ? disk.text : await merge(base, text, disk.text);
      if (stale()) return;
      if (disk.text !== recorded || merged === null) {
        const observed = tab.historyText;
        const ok = await outside(disk, recorded, current, merged === null ? text : undefined);
        // The entry may already be committed even if typing or another
        // watcher event superseded this attempt on its way back.
        if (ok && tabOf(file) === tab && tab.hash === hash && tab.historyText === observed)
          tab.historyText = disk.text;
        if (stale()) return;
        if (!ok) {
          if (tab.dirty)
            failed(tab, { code: "code.changed", message: t("codeEditor.reload.changed") });
          return;
        }
      }

      let result = disk;
      if (merged !== null && merged !== disk.text) {
        const r = await apply({ kind: "write", file, text: merged, expect: disk.hash }, current);
        if ("refusal" in r) {
          if (stale()) return;
          // Retry a lost race once per distinct disk version. A persistent
          // refusal on the same version leaves the draft for manual retry.
          if (r.refusal.code === "code.changed" && recorded !== disk.text) tab.reload = true;
          else failed(tab, r.refusal);
          return;
        }
        if (tabOf(file) !== tab || tab.hash !== hash) return;
        recovered(file);
        result = { file, text: merged, hash: r.hash ?? disk.hash };
        if (tab.revision !== revision) {
          tab.historyText = merged;
          tab.draftBase = text;
          tab.dirty = true;
          tab.reload = true;
          changed();
          return;
        }
      }
      recovered(file, result.text);
      if (merged === null) {
        recoveries.add({ file, text });
      }
      delete tab.next;
      tab.text = result.text;
      saved(tab, result.text, result.hash);
      changed();
      if (text !== result.text) {
        for (const fn of [...shownListeners]) {
          if (merged === null) fn(file, result.text, true);
          else fn(file, result.text);
        }
        if (merged === null) deps.notice?.(file);
      }
    } catch {
      if (!stale() && tab.dirty)
        failed(tab, { code: "code.io", message: t("codeEditor.reload.failed") });
    }
  }

  /** Writes the tab's latest asked text, one write at a time. */
  async function drain(tab: Held, mark: number): Promise<void> {
    while (mark === epoch && tabs.includes(tab) && !paused(tab)) {
      if (tab.reload) {
        delete tab.reload;
        await reconcile(tab);
        continue;
      }
      const text = tab.next;
      if (text === undefined) return;
      delete tab.next;
      if (tab.historyText !== undefined) {
        tab.reload = true;
        continue;
      }
      if (text === tab.saved) {
        tab.dirty = tab.text !== tab.saved;
        if (tab.save === "saving") tab.save = "saved";
        changed();
        continue;
      }
      tab.save = "saving";
      changed();
      const { file, hash } = tab;
      const current = () => tabOf(file) === tab && tab.hash === hash && !tab.composing;
      const r = await apply({ kind: "write", file, text, expect: hash }, current);
      if (tabOf(file) !== tab || tab.hash !== hash) return;
      if ("refusal" in r) {
        // This write began before the user gave the typing up: its refusal is asked about again.
        delete tab.accepted;
        if (
          r.refusal.code === "code.changed" &&
          deps.merge &&
          deps.outside &&
          tab.saved !== undefined
        ) {
          tab.save = "failed";
          tab.refusal = r.refusal.code;
          tab.reload = true;
          changed();
        } else failed(tab, r.refusal);
      } else {
        recovered(file);
        saved(tab, text, r.hash ?? tab.hash);
        changed();
      }
    }
  }

  function run(tab: Held): Promise<void> {
    if (tab.inflight) return tab.inflight;
    if (paused(tab) || !tabs.includes(tab)) return Promise.resolve();
    // A subscriber can request a reload synchronously as a save starts.
    // Install the queue before either the subscriber or the writer runs.
    const work = Promise.withResolvers<void>();
    tab.inflight = work.promise;
    const mark = epoch;
    async function finish() {
      try {
        do {
          await drain(tab, mark);
          // Another request can arrive between drain returning and this continuation.
        } while (
          mark === epoch &&
          tabs.includes(tab) &&
          !paused(tab) &&
          (tab.reload || tab.next !== undefined)
        );
        work.resolve();
      } catch (error) {
        work.reject(error);
      } finally {
        delete tab.inflight;
      }
    }
    void finish();
    return work.promise;
  }

  function save(file: string, text: string): Promise<void> {
    const tab = tabOf(file);
    if (!tab) return Promise.resolve();
    tab.next = text;
    return run(tab);
  }

  // Missing files no longer have a disk view. Keep a draft visible for copying or recovery.
  function missing(tab: Held) {
    tab.gone = !tab.dirty && !tab.composing;
  }

  /** Reads `file` again into its tab (the history changed it). */
  async function reread(file: string, mark: number): Promise<void> {
    const tab = tabOf(file);
    if (!tab) return;
    const { hash, revision } = tab;
    const r = await deps.read(file);
    if (
      tabOf(file) !== tab ||
      mark !== epoch ||
      tab.hash !== hash ||
      tab.revision !== revision ||
      tab.composing
    )
      return;
    if ("refusal" in r) {
      if (r.refusal.code === "code.missing") {
        missing(tab);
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

  // Undo may move a file onto a name still held by a missing tab. Keep both
  // drafts addressable and let the destination reconcile with its new bytes.
  function moveTab(file: string, to: string, hash?: string) {
    moveRecoveries(file, to);
    const tab = tabOf(file);
    if (tab && file !== to) {
      if (tabOf(to)) missing(tab);
      else {
        tab.file = to;
        tab.hash = hash ?? tab.hash;
        if (active === file) active = to;
      }
    }
    changed();
  }

  // An open can still be reading when history or a project reload changes the
  // file. It has no tab yet for those events to refresh, so retry its read.
  const naming = new Map<string, Promise<CodeAnswer>>();
  let openRevision = 0;
  deps.onApplied((change, restoredDraft) => {
    const own = mine.has(change);
    // Our own typing can only update a file that already has a tab.
    if (!own || change.kind !== "write") openRevision++;
    if (own) return;
    if (restoredDraft !== undefined) {
      recovered(change.file, restoredDraft);
      recoveries.add({ file: change.file, text: restoredDraft });
    }
    if ("text" in change && recoveries.size) {
      recovered(change.file, change.text);
      changed();
    }
    if (change.kind === "rename") moveTab(change.file, change.to);
    const tab = tabOf(change.kind === "rename" ? change.to : change.file);
    if (!tab) return;
    if (!deps.outside || !deps.merge || tab.saved === undefined) {
      void reread(tab.file, epoch);
      return;
    }
    if ("text" in change) tab.historyText = change.text;
    tab.reload = true;
    void run(tab);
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
    for (const t of of()) if (t.dirty && !t.inflight && !t.accepted) void save(t.file, t.text);
    // New typing can arrive while a write is pending. Drain it too, without
    // retrying a refused write in a loop. The next explicit save can retry it.
    for (;;) {
      await idle(of);
      const pending = of().filter((t) => !paused(t) && t.dirty && t.save === "saved");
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
      if ((tab.dirty || tab.composing) && tabs.includes(tab)) return { unsaved: true };
    }
    drop(tab);
    return { closed: true };
  }

  async function settled(): Promise<boolean> {
    const mark = epoch;
    await saveNow(() => (mark === epoch ? tabs : []));
    return tabs.every((t) => !t.dirty && !t.composing);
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
  async function hashOf(file: string): Promise<string | { refusal: ShownRefusal }> {
    const tab = tabOf(file);
    if (tab) return tab.hash;
    const f = await deps.read(file);
    return "refusal" in f ? f : f.hash;
  }

  /** An open tab owns its path even when another program removed the file.
      Reserve the new name through the history queue and the disk write. */
  async function nameFile(
    change: Extract<CodeChange, { kind: "create" | "rename" }>,
  ): Promise<Done> {
    const mark = epoch;
    const name = change.kind === "rename" ? change.to : change.file;
    const taken = () =>
      tabOf(name) !== undefined && !(change.kind === "rename" && name === change.file);
    if (taken() || naming.has(name)) {
      const code = "code.exists";
      return { refusal: { code, message: nameRefusedError(code, name)?.what ?? code } };
    }
    const pending = apply(change, () => mark === epoch && !taken());
    naming.set(name, pending);
    try {
      const r = await pending;
      if (mark !== epoch) return { ok: true };
      if ("refusal" in r) return r;
      if (change.kind === "rename") moveTab(change.file, change.to, r.hash);
      else addTab({ file: name, text: change.text, hash: r.hash ?? "" });
      return { ok: true };
    } finally {
      if (naming.get(name) === pending) naming.delete(name);
    }
  }

  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async open(file) {
      const mark = epoch;
      while (mark === epoch) {
        if (tabOf(file)) {
          active = file;
          changed();
          break;
        }
        const pending = naming.get(file);
        if (pending) {
          await pending;
          continue;
        }
        const revision = openRevision;
        const r = await deps.read(file);
        if (mark !== epoch) break;
        if (revision !== openRevision || naming.has(file) || tabOf(file)) continue;
        if ("refusal" in r) return r;
        addTab(r);
        break;
      }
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
      delete tab.accepted;
      tab.dirty = text !== tab.saved || tab.draftBase !== undefined;
      changed();
    },
    save,
    async reload() {
      openRevision++;
      await Promise.all(
        tabs.map((tab) => {
          tab.reload = true;
          return run(tab);
        }),
      );
    },
    composing(file, on) {
      const tab = tabOf(file);
      if (!tab || !!tab.composing === on) return;
      tab.composing = on;
      tab.revision++;
      if (on) delete tab.accepted;
      else if (tab.reload || tab.next !== undefined) {
        if (tab.next !== undefined) tab.next = tab.text;
        void run(tab);
      }
      changed();
    },
    setFlusher(fn) {
      flusher = fn;
    },
    settled,
    unsavedFiles() {
      const files = new Set(tabs.filter(holdsQuit).map((t) => t.file));
      for (const r of recoveries) if (!r.accepted) files.add(r.file);
      return [...files];
    },
    acceptLoss() {
      // The release undoes only this quit's decision.
      const decision = Symbol();
      for (const t of tabs.filter(holdsQuit)) t.accepted = decision;
      for (const r of recoveries) if (!r.accepted) r.accepted = decision;
      changed();
      return () => {
        for (const t of [...tabs, ...recoveries]) if (t.accepted === decision) delete t.accepted;
        changed();
        // what was asked meanwhile, now that the typing is kept
        for (const t of tabs) if (t.reload || t.next !== undefined) void run(t);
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
      delete tab.historyText;
      delete tab.draftBase;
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
    create(file) {
      return nameFile({ kind: "create", file, text: "" });
    },
    async rename(file, to) {
      const mark = epoch;
      // its typing saved first (a refused save stays typed, and goes on under the new name)
      await settled();
      if (mark !== epoch) return { ok: true };
      const expect = await hashOf(file);
      if (mark !== epoch) return { ok: true };
      if (typeof expect !== "string") return expect;
      return nameFile({ kind: "rename", file, to, expect });
    },
    async remove(file, opts = {}) {
      // its typing saved first, so the delete's Undo brings back what was typed; typing a refused
      // save holds is deleted only when the user said so (`drop`), the disk's bytes then
      const mark = epoch;
      const held = tabOf(file);
      const revision = held?.revision;
      if (held && !opts.drop) {
        await saveNow(() => (tabs.includes(held) ? [held] : []));
        if ((held.dirty || held.composing) && tabs.includes(held)) return { unsaved: true };
      }
      if (held && opts.drop) await idle(() => [held]);
      if (mark !== epoch) return { ok: true };
      const disk = opts.drop ? await deps.read(file) : null;
      const expect = disk ? ("refusal" in disk ? disk : disk.hash) : await hashOf(file);
      if (typeof expect !== "string") return expect;
      const current = () => mark === epoch && tabOf(file) === held && held?.revision === revision;
      if (!current()) return { ok: true };
      const r = await apply({ kind: "delete", file, expect }, current);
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
    reset(options) {
      if (!options?.keepRecoveries) recoveries.clear();
      epoch++;
      naming.clear();
      tabs = [];
      active = null;
      changed();
    },
  };
}
